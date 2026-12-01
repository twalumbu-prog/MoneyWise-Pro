import { supabase } from '../lib/supabase';
import { findWalletAssetAccountId, ensureWalletAssetAccount, ensureTransferClearingAccount } from './walletAccount.service';

/**
 * Double-Entry General Ledger posting engine.
 *
 * This is the single source of truth for HOW a cash/wallet movement is translated
 * into a balanced journal entry (Sum debit = Sum credit). The existing
 * `cashbook_entries` table remains the single-sided cash book / source document;
 * for each non-PENDING, non-zero entry we derive one balanced `journal_entries`
 * row with its `journal_lines`.
 *
 * Design notes:
 * - The CASH leg is exact (the real wallet/cash movement). The CONTRA side is
 *   derived from categorization (requisition line items, or the entry's account_id,
 *   or the entry_type). Any residual that does not tie out is forced into a per-org
 *   "Uncategorised / Suspense" equity account so the entry always balances AND the
 *   gap is surfaced as a categorization worklist rather than silently corrupting totals.
 * - Only entries explicitly tagged to an income/expense account (via account_id or a
 *   line item) hit the P&L. Uncategorised cash lands in Suspense (equity), which keeps
 *   the balance sheet balanced and preserves parity with the existing P&L view.
 * - Idempotent: a journal entry is keyed by (organization_id, 'CASHBOOK', source_id),
 *   so re-posting deletes and rebuilds. Reclassifying a transaction later simply moves
 *   the contra off Suspense onto the real account.
 */

const TOLERANCE = 0.005;
const repostChains = new Map<string, Promise<void>>();

// account-code → id cache, per org (codes are effectively static)
const accountCodeCache = new Map<string, string | null>(); // key: `${org}:${code}`
const suspenseCache = new Map<string, string>(); // org → suspense account id

// System account codes used for contra routing.
const CODE_MAIN_WALLET = 'QB-1150040000';
const CODE_UNCATEGORISED_ASSET = 'QB-1';
/** An org's own Airtel Money / mobile-money asset account. Only orgs that have created it use it; the rest keep the Uncategorised Asset fallback. */
const CODE_AIRTEL_MONEY = 'AIRTEL-MONEY';
// Master Fees payments collected into a Lenco account separate from the
// MoneyWise wallet (see services/masterfees.service.ts) land here.
const CODE_MASTERFEES_COLLECTIONS = 'QB-MF-CASH';
// Master Fees payments entered manually (staff-recorded, no Lenco/processor
// involved) land here when we can't determine which channel collected them —
// i.e. pre-existing rows synced before per-channel routing existed.
const CODE_MASTERFEES_MANUAL_COLLECTIONS = 'QB-MF-MANUAL';
// Channel-specific manual collection accounts, keyed by the `mf_payment_channel`
// tag masterfees.service.ts derives from Master Fees' own `payment_method` field
// (which does carry real channel granularity — 'bank' | 'mobile_money' | 'manual'
// observed live). Lets the accounts payable/receivable view — and the balance
// sheet — show exactly which channel staff recorded each manual fee payment
// into, instead of one undifferentiated bucket.
const CODE_MASTERFEES_MANUAL_BANK = 'QB-MF-MANUAL-BANK';
const CODE_MASTERFEES_MANUAL_MOBILE = 'QB-MF-MANUAL-MOBILE';
const CODE_MASTERFEES_MANUAL_OTHER = 'QB-MF-MANUAL-OTHER';
const CODE_OPENING_BALANCE_EQUITY = 'QB-76';
const CODE_SUSPENSE = 'QB-SUSPENSE';

export interface CashbookRow {
    id: string;
    organization_id: string;
    date: string;
    description: string | null;
    reference_number: string | null;
    debit: number | string | null;
    credit: number | string | null;
    account_type: string | null;
    wallet_id: string | null;
    account_id: string | null;
    requisition_id: string | null;
    entry_type: string | null;
    status: string | null;
    created_by: string | null;
    mf_payment_channel: string | null;
}

async function getAccountIdByCode(orgId: string, code: string): Promise<string | null> {
    const key = `${orgId}:${code}`;
    if (accountCodeCache.has(key)) return accountCodeCache.get(key)!;
    const { data } = await supabase
        .from('accounts')
        .select('id')
        .eq('organization_id', orgId)
        .eq('code', code)
        .limit(1)
        .maybeSingle();
    const id = data?.id ?? null;
    accountCodeCache.set(key, id);
    return id;
}

/**
 * Like getAccountIdByCode, but only returns an ASSET account. QuickBooks-imported charts number accounts QB-<qbId>, so a
 * fixed code such as QB-1 means a different account in every org (in Twalumbu QB-1 is the "Bus Fares" INCOME account) —
 * a cash/wallet lookup that trusts the code alone posts wallet money into whatever account owns that number.
 */
async function getAssetAccountIdByCode(orgId: string, code: string): Promise<string | null> {
    const key = `${orgId}:asset:${code}`;
    if (accountCodeCache.has(key)) return accountCodeCache.get(key)!;
    const { data } = await supabase
        .from('accounts')
        .select('id')
        .eq('organization_id', orgId)
        .eq('code', code)
        .eq('type', 'ASSET')
        .limit(1)
        .maybeSingle();
    const id = data?.id ?? null;
    if (id) accountCodeCache.set(key, id); // a miss is not cached: the account may be created next
    return id;
}

/** The org's main-wallet ASSET account: by the standard code, else by name (QuickBooks-imported orgs have an empty code). */
async function getMainWalletAccountId(orgId: string): Promise<string | null> {
    const byCode = await getAssetAccountIdByCode(orgId, CODE_MAIN_WALLET);
    if (byCode) return byCode;
    const { data } = await supabase
        .from('accounts')
        .select('id')
        .eq('organization_id', orgId)
        .eq('type', 'ASSET')
        .ilike('name', 'MoneyWise Wallet')
        .limit(1)
        .maybeSingle();
    return data?.id ?? null;
}

/**
 * The per-org "Uncategorised / Suspense" equity account — a holding bucket for cash
 * that has not yet been classified as income, expense, capital or a liability. Created
 * on first use so the balance sheet always balances and the residual is visible.
 */
async function getOrCreateSuspenseAccount(orgId: string): Promise<string | null> {
    if (suspenseCache.has(orgId)) return suspenseCache.get(orgId)!;

    const existing = await getAccountIdByCode(orgId, CODE_SUSPENSE);
    if (existing) {
        suspenseCache.set(orgId, existing);
        return existing;
    }

    const { data, error } = await supabase
        .from('accounts')
        .insert({
            organization_id: orgId,
            code: CODE_SUSPENSE,
            name: 'Uncategorised / Suspense',
            type: 'EQUITY',
            subtype: 'Equity',
            description: 'Holding account for unclassified cash movements pending categorization.'
        })
        .select('id')
        .single();

    if (error || !data) {
        console.error(`[Ledger] Failed to create Suspense account for org ${orgId}:`, error?.message);
        return null;
    }
    accountCodeCache.set(`${orgId}:${CODE_SUSPENSE}`, data.id);
    suspenseCache.set(orgId, data.id);
    return data.id;
}

const CODE_SAVINGS_TRANSFER = 'SYS-SAVINGS-TRANSFER';

/**
 * The per-org "Savings Transfers" equity account: the deterministic classification of every
 * movement in or out of a savings pot. A wallet→savings transfer posts as two independent entries
 * (cash leg + contra each), so their contras cancel in this one account — exactly what Suspense
 * did before, but named and classified so the transaction shows a real line item instead of
 * "Assign…". Created on first use.
 */
export async function ensureSavingsTransferAccount(orgId: string): Promise<string | null> {
    const existing = await getAccountIdByCode(orgId, CODE_SAVINGS_TRANSFER);
    if (existing) return existing;
    const { data, error } = await supabase
        .from('accounts')
        .insert({
            organization_id: orgId,
            code: CODE_SAVINGS_TRANSFER,
            name: 'Savings Transfers',
            type: 'EQUITY',
            subtype: 'Equity',
            description: 'Money moved into and out of savings pots (wishlist, goals, group savings). Nets to zero between wallets.',
        })
        .select('id')
        .single();
    if (error || !data) {
        // A concurrent request may have created it a moment ago.
        accountCodeCache.delete(`${orgId}:${CODE_SAVINGS_TRANSFER}`);
        const again = await getAccountIdByCode(orgId, CODE_SAVINGS_TRANSFER);
        if (!again) console.error(`[Ledger] Failed to create Savings Transfers account for org ${orgId}:`, error?.message);
        return again;
    }
    accountCodeCache.set(`${orgId}:${CODE_SAVINGS_TRANSFER}`, data.id);
    return data.id;
}

/** A withdrawal / transfer / bank fee or charge line ("Withdrawal Fee (MoneyWise)", "Airtel money Withdraw charge") — not a payee's "Entry fee". */
function isBankFeeLine(description?: string | null): boolean {
    const d = String(description || '');
    return /(withdraw\w*|transaction|transfer|bank|airtel|mtn|mobile)[^a-z]*(\w+\s+){0,2}(fee|charge)s?\b/i.test(d) || /\b(fee|charge)s?\b[^a-z]*\(?(withdraw|transaction|transfer|bank|airtel|mtn|moneywise|payroll)/i.test(d);
}

/** Resolve the ASSET account that represents the wallet/cash this entry moved. */
export async function resolveCashAccountForEntry(ce: CashbookRow, opts: { create?: boolean } = {}): Promise<string | null> {
    return resolveCashAccount(ce, opts.create !== false);
}

/** Creates a system ASSET account if the org doesn't have it (some organizations were set up without them). */
async function ensureAssetAccount(orgId: string, code: string, name: string, subtype: string): Promise<string | null> {
    const existing = await getAssetAccountIdByCode(orgId, code);
    if (existing) return existing;
    // The code may be taken by a non-asset account (QB-1 = Bus Fares in Twalumbu): never reuse it, use a system code instead.
    if (await getAccountIdByCode(orgId, code)) {
        code = `SYS-${code}`;
        const sys = await getAssetAccountIdByCode(orgId, code);
        if (sys) return sys;
    }
    const { data, error } = await supabase.from('accounts')
        .insert({ organization_id: orgId, code, name, type: 'ASSET', subtype, description: 'Created automatically so wallet and cash movements can be posted to the ledger.' })
        .select('id').single();
    if (data) { accountCodeCache.set(`${orgId}:${code}`, data.id); return data.id; }
    accountCodeCache.delete(`${orgId}:${code}`);
    const again = await getAccountIdByCode(orgId, code); // a concurrent request may have created it
    if (!again) console.error(`[Ledger] could not create ${name} (${code}) for org ${orgId}:`, error?.message);
    return again;
}

/**
 * Resolves the wallet/cash ASSET account an entry moved. If the organization has none of the accounts it needs,
 * the right one is created — an entry used to be silently left out of the ledger (and Reports) forever.
 */
async function resolveCashAccount(ce: CashbookRow, create = true): Promise<string | null> {
    const id = await resolveCashAccountInner(ce, create);
    if (id) return id;
    if (!create) return `__WILL_CREATE__:SYSTEM-${ce.account_type || 'CASH'}`;
    const orgId = ce.organization_id;
    if (ce.account_type === 'CASH') return ensureAssetAccount(orgId, 'CASH-ON-HAND', 'Cash on Hand', 'Cash');
    if (ce.account_type === 'MONEYWISE_WALLET') return ensureAssetAccount(orgId, CODE_MAIN_WALLET, 'MoneyWise Wallet', 'Bank');
    return ensureAssetAccount(orgId, CODE_UNCATEGORISED_ASSET, 'Uncategorised Asset', 'Other Asset');
}

async function resolveCashAccountInner(ce: CashbookRow, create = true): Promise<string | null> {
    const orgId = ce.organization_id;

    if (ce.account_type === 'MONEYWISE_WALLET') {
        if (ce.wallet_id) {
            const { data: wallet } = await supabase
                .from('organization_wallets')
                .select('name, qb_account_id, is_main')
                .eq('id', ce.wallet_id)
                .maybeSingle();

            if (wallet && !wallet.is_main) {
                // A sub-wallet maps to its own asset account by name / qb id.
                let q = supabase
                    .from('accounts')
                    .select('id')
                    .eq('organization_id', orgId)
                    .eq('type', 'ASSET');
                q = wallet.qb_account_id
                    ? q.or(`name.eq.${wallet.name},qb_account_id.eq.${wallet.qb_account_id}`)
                    : q.eq('name', wallet.name);
                const { data: assetAcct } = await q.limit(1).maybeSingle();
                if (assetAcct) return assetAcct.id;

                // A sub-wallet with no account of its own used to fall back to the MAIN wallet's account, so the
                // main wallet's ledger balance silently absorbed that sub-wallet's money. Give it its own asset
                // account so every wallet's ledger balance equals the wallet's own balance.
                const code = `WAL-${String(ce.wallet_id).slice(0, 8).toUpperCase()}`;
                const existingByCode = await getAccountIdByCode(orgId, code);
                if (existingByCode) return existingByCode;
                if (!create) return `__WILL_CREATE__:${code}`; // read-only callers (the audit) never create accounts
                const { data: created, error: createErr } = await supabase
                    .from('accounts')
                    .insert({ organization_id: orgId, code, name: wallet.name, type: 'ASSET', subtype: 'Wallet', description: 'Sub-wallet balance (created automatically so it is tracked separately from the main wallet).' })
                    .select('id')
                    .single();
                if (created) { accountCodeCache.set(`${orgId}:${code}`, created.id); return created.id; }
                if (createErr) console.error(`[Ledger] could not create the account for wallet ${wallet.name}:`, createErr.message);
            }
        }
        // Main wallet (or a wallet whose account could not be created) → the Main Wallet asset account.
        return (await getMainWalletAccountId(orgId))
            ?? (await getAssetAccountIdByCode(orgId, CODE_UNCATEGORISED_ASSET));
    }

    if (ce.account_type === 'MASTERFEES') {
        return (await getAccountIdByCode(orgId, CODE_MASTERFEES_COLLECTIONS))
            ?? (await getAssetAccountIdByCode(orgId, CODE_UNCATEGORISED_ASSET));
    }

    if (ce.account_type === 'MASTERFEES_MANUAL') {
        // Route to the most specific collections account we have for this
        // payment: a named bank (mf_payment_channel = 'BANK:<slug>', e.g.
        // 'BANK:zanaco' — must match masterfees.service.ts's codeForBank()
        // exactly) > channel bucket (BANK / MOBILE / OTHER) > the single
        // generic account for rows synced before any of this existed.
        const raw = ce.mf_payment_channel;
        let channelCode: string | null = null;
        if (raw?.startsWith('BANK:')) {
            const slug = raw.slice('BANK:'.length);
            channelCode = `QB-MF-MANUAL-BANK-${slug.replace(/[^a-z0-9]/g, '').slice(0, 24).toUpperCase()}`;
        } else if (raw === 'BANK') channelCode = CODE_MASTERFEES_MANUAL_BANK;
        else if (raw === 'MOBILE') channelCode = CODE_MASTERFEES_MANUAL_MOBILE;
        else if (raw === 'OTHER') channelCode = CODE_MASTERFEES_MANUAL_OTHER;

        if (channelCode) {
            const acct = await getAccountIdByCode(orgId, channelCode);
            if (acct) return acct;
        }
        if (raw?.startsWith('BANK:')) {
            // Named-bank account missing (shouldn't happen — provisioned before
            // insert) → fall back to the generic bank bucket before Uncategorised.
            const acct = await getAccountIdByCode(orgId, CODE_MASTERFEES_MANUAL_BANK);
            if (acct) return acct;
        }
        return (await getAccountIdByCode(orgId, CODE_MASTERFEES_MANUAL_COLLECTIONS))
            ?? (await getAssetAccountIdByCode(orgId, CODE_UNCATEGORISED_ASSET));
    }

    // If it's a custom external wallet (where account_type is a UUID)
    if (ce.account_type && ce.account_type.match(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)) {
        const { data: extWallet } = await supabase
            .from('external_wallets')
            .select('id, name, qb_account_id, provider_type')
            .eq('id', ce.account_type)
            .maybeSingle();

        if (extWallet) {
            // The wallet's own asset account: its link (a UUID set from the app's account picker, or a QuickBooks number)
            // or one of the same name. A wallet that has none gets one made here, so what is booked to it is posted to it
            // (and shows in Net worth) instead of falling through to Uncategorised Asset / QB-1 (which once landed in
            // Twalumbu's "Bus Fares" income account).
            const found = await findWalletAssetAccountId(orgId, extWallet as any);
            if (found) return found;
            if (create) {
                try { return await ensureWalletAssetAccount(orgId, extWallet as any); }
                catch (e: any) { console.error(`[Ledger] could not create an account for wallet ${extWallet.name}:`, e.message); }
            }
        }
    }

    if (ce.account_type === 'CASH') {
        const { data: cashAcct } = await supabase
            .from('accounts')
            .select('id')
            .eq('organization_id', orgId)
            .eq('type', 'ASSET')
            .ilike('name', '%cash%')
            .limit(1)
            .maybeSingle();
        return cashAcct?.id ?? (await getAssetAccountIdByCode(orgId, CODE_UNCATEGORISED_ASSET));
    }

    if (ce.account_type === 'AIRTEL_MONEY') {
        const airtel = await getAssetAccountIdByCode(orgId, CODE_AIRTEL_MONEY);
        if (airtel) return airtel;
    }

    return getAssetAccountIdByCode(orgId, CODE_UNCATEGORISED_ASSET);
}

/** Resolve the account a requisition line item points at (account_id or qb_account_id). */
async function resolveLineItemAccount(orgId: string, li: any): Promise<string | null> {
    if (li.account_id) return li.account_id;
    if (li.qb_account_id) {
        const { data } = await supabase
            .from('accounts')
            .select('id')
            .eq('organization_id', orgId)
            .eq('qb_account_id', li.qb_account_id)
            .limit(1)
            .maybeSingle();
        if (data) return data.id;
    }
    return null;
}

/** Entries the sweep recently attempted (see runSweep) — per warm instance, best effort. */
const sweepAttempts = new Map<string, number>();
const SWEEP_RETRY_COOLDOWN_MS = 10 * 60 * 1000;

/**
 * A "Transfer to MoneyWise" is two cashbook rows: the external account's `<deposit ref>-CASHOUT` ADJUSTMENT and the
 * wallet deposit itself (which arrives from Lenco unclassified, on whichever path completes it). When either row is
 * posted with no account and its partner exists, return the transfers clearing account and stamp it on the row, so
 * the deposit shows a real account instead of "Select Credit Account…" and can't be re-categorised as income.
 */
async function transferClearingAccountFor(ce: { id: string; organization_id: string; entry_type: string; account_type: string; account_id: string | null; requisition_id: string | null; reference_number: string | null; external_reference?: string | null }): Promise<string | null> {
    if (ce.account_id || ce.requisition_id) return null;
    let isTransfer = false;
    if (ce.entry_type === 'ADJUSTMENT' && /-CASHOUT$/.test(ce.external_reference ?? '')) isTransfer = true;
    else if (ce.entry_type === 'INFLOW' && ce.account_type === 'MONEYWISE_WALLET') {
        const refs = [ce.external_reference, ce.reference_number].filter(Boolean).map(r => `${r}-CASHOUT`);
        if (refs.length) {
            const { data } = await supabase.from('cashbook_entries').select('id').eq('organization_id', ce.organization_id).in('external_reference', refs).limit(1);
            isTransfer = !!data?.length;
        }
    }
    if (!isTransfer) return null;
    const clearing = await ensureTransferClearingAccount(ce.organization_id);
    await supabase.from('cashbook_entries').update({ account_id: clearing }).eq('id', ce.id).is('account_id', null);
    return clearing;
}

export const ledgerService = {
    /** Delete the journal entry (and its lines) derived from a cashbook entry. */
    async removeForCashbookEntry(entryId: string, organizationId?: string): Promise<void> {
        let q = supabase
            .from('journal_entries')
            .delete()
            .eq('source_type', 'CASHBOOK')
            .eq('source_id', entryId);
        if (organizationId) q = q.eq('organization_id', organizationId);
        await q;
    },

    /**
     * Post (or re-post) the balanced journal entry for one cashbook entry.
     * Skips PENDING and zero-amount marker rows. Always idempotent.
     */
    async repostForCashbookEntry(entryId: string): Promise<void> {
        // Serialise per entry within this process, so two callers (a sync, a report self-heal, a request) never
        // interleave their delete-then-insert and leave the entry posted twice.
        const prev = repostChains.get(entryId) ?? Promise.resolve();
        const run = prev.catch(() => undefined).then(async () => {
            await this.repostForCashbookEntryUnlocked(entryId);
            await this.collapseDuplicateJournals(entryId);
        });
        repostChains.set(entryId, run);
        try { await run; } finally { if (repostChains.get(entryId) === run) repostChains.delete(entryId); }
    },

    /** Across processes the in-memory lock can't help: after posting, keep only the newest journal for this entry. */
    async collapseDuplicateJournals(entryId: string): Promise<void> {
        const { data } = await supabase.from('journal_entries').select('id, created_at')
            .eq('source_type', 'CASHBOOK').eq('source_id', entryId).order('created_at', { ascending: false });
        if (!data || data.length < 2) return;
        const extra = data.slice(1).map((j: any) => j.id);
        await supabase.from('journal_lines').delete().in('journal_entry_id', extra);
        await supabase.from('journal_entries').delete().in('id', extra);
    },

    async repostForCashbookEntryUnlocked(entryId: string): Promise<void> {
        const { data: ce } = await supabase
            .from('cashbook_entries')
            .select('id, organization_id, date, description, reference_number, debit, credit, account_type, wallet_id, account_id, requisition_id, entry_type, status, created_by, mf_payment_channel, external_reference')
            .eq('id', entryId)
            .maybeSingle();

        if (!ce) return;
        const orgId = ce.organization_id;

        // Idempotent rebuild.
        await this.removeForCashbookEntry(entryId, orgId);

        if (ce.status === 'PENDING') return; // not real money yet
        const debit = Number(ce.debit || 0);
        const credit = Number(ce.credit || 0);
        const amount = Math.abs(debit - credit);
        if (amount < TOLERANCE) return; // OPENING/CLOSING markers, no movement

        const cashAcct = await resolveCashAccount(ce as CashbookRow);
        if (!cashAcct) {
            console.error(`[Ledger] No cash account resolved for entry ${entryId}; skipping.`);
            return;
        }

        const cashIsDebit = debit >= credit; // money in → debit cash
        const contraSign = cashIsDebit ? -1 : +1; // contra is the opposite side

        // Signed accumulator: positive = net debit, negative = net credit.
        const net = new Map<string, number>();
        const add = (acct: string | null, signedDebit: number) => {
            if (!acct) acct = '__SUSPENSE__';
            net.set(acct, (net.get(acct) || 0) + signedDebit);
        };

        // Cash leg (exact).
        add(cashAcct, cashIsDebit ? amount : -amount);

        // Contra leg(s).
        if (ce.requisition_id) {
            // Batch payouts (e.g. payroll) create one cashbook_entries row per
            // recipient, each tied to a specific line item via disbursements
            // (external_reference == this entry's reference_number). When that
            // link exists, use ONLY that one line item — not every line item on
            // the requisition — otherwise every entry in the batch double-(or
            // n-times-)counts the full requisition and dumps a huge residual
            // into Suspense.
            let scopedLineItemIds: Set<string> | null = null;
            if (ce.reference_number) {
                const { data: disb } = await supabase
                    .from('disbursements')
                    .select('line_item_id')
                    .eq('requisition_id', ce.requisition_id)
                    .eq('external_reference', ce.reference_number)
                    .not('line_item_id', 'is', null);
                if (disb && disb.length > 0) {
                    scopedLineItemIds = new Set(disb.map((d: any) => d.line_item_id as string));
                }
            }

            let liQuery = supabase
                .from('line_items')
                .select('id, description, account_id, qb_account_id, actual_amount, estimated_amount')
                .eq('requisition_id', ce.requisition_id);
            if (scopedLineItemIds) liQuery = liQuery.in('id', Array.from(scopedLineItemIds));
            const { data: lis } = await liQuery;
            // Requisitions raised in March-April 2026 often carry the same withdrawal fee twice (client- and server-added lines,
            // sometimes in two different fee accounts) while the wallet was only charged one fee. Posting every line overshoots
            // the cash that actually left and the difference used to be forced into Suspense (and Bank charges overstated).
            // When the overshoot is fully covered by fee/charge lines, trim those lines instead — never a payee line.
            const lineAmt = new Map<string, number>();
            for (const li of lis || []) lineAmt.set(li.id, Math.max(0, Number(li.actual_amount ?? li.estimated_amount ?? 0)));
            if (!scopedLineItemIds && !cashIsDebit) {
                const total = Array.from(lineAmt.values()).reduce((a, b) => a + b, 0);
                const overshoot = Number((total - amount).toFixed(2));
                if (overshoot > TOLERANCE) {
                    const feeLis = (lis || []).filter((li: any) => isBankFeeLine(li.description) && (lineAmt.get(li.id) || 0) > 0);
                    const feeTotal = feeLis.reduce((a, li: any) => a + (lineAmt.get(li.id) || 0), 0);
                    if (feeLis.length > 0 && feeTotal + TOLERANCE >= overshoot) {
                        const acctIds = await Promise.all(feeLis.map((li: any) => resolveLineItemAccount(orgId, li)));
                        const ids = acctIds.filter(Boolean) as string[];
                        const { data: accRows } = ids.length ? await supabase.from('accounts').select('id, name').in('id', ids) : { data: [] as any[] };
                        const nameOf = new Map((accRows || []).map((a: any) => [a.id, String(a.name || '')]));
                        const ordered = feeLis
                            .map((li: any, i: number) => ({ li, i, name: nameOf.get(acctIds[i] || '') || '', keep: /^bank charges$/i.test(nameOf.get(acctIds[i] || '') || '') ? 1 : 0 }))
                            .filter(x => /charge|fee|bank/i.test(x.name)) // never trim a line booked to a payee/expense account
                            .sort((a, b) => a.keep - b.keep || b.i - a.i); // trim non-"Bank charges" duplicates first, last-added first
                        let left = overshoot;
                        if (ordered.reduce((a, x) => a + (lineAmt.get(x.li.id) || 0), 0) + TOLERANCE < overshoot) left = 0; // fee accounts cannot absorb it: leave to Suspense
                        for (const { li } of ordered) {
                            if (left <= TOLERANCE) break;
                            const cur = lineAmt.get(li.id) || 0;
                            const cut = Math.min(cur, left);
                            lineAmt.set(li.id, Number((cur - cut).toFixed(2)));
                            left = Number((left - cut).toFixed(2));
                        }
                    }
                }
            }
            for (const li of lis || []) {
                const amt = lineAmt.get(li.id) ?? 0;
                if (amt <= 0) continue;
                let acct = await resolveLineItemAccount(orgId, li);
                if (acct && acct === cashAcct) acct = null; // an item pointing at the wallet's own account would net the cash leg to nothing: treat as unclassified
                add(acct, contraSign * amt);
            }

            // A batch payout row's cash out is its own line item PLUS its share of the batch's withdrawal fee. Scoping to the one
            // line item leaves that fee share as a residual, which used to fall into Suspense; every other disbursement books its
            // fee to the requisition's fee line item (Bank charges), so do the same here. Only a plausible fee is treated this way.
            if (scopedLineItemIds && !cashIsDebit) {
                const scoped = (lis || []).reduce((sum, li: any) => sum + (Number(li.actual_amount ?? li.estimated_amount ?? 0) > 0 ? Number(li.actual_amount ?? li.estimated_amount) : 0), 0);
                const feeShare = Number((amount - scoped).toFixed(2));
                if (feeShare > TOLERANCE && feeShare <= 100) {
                    const { data: feeItems } = await supabase
                        .from('line_items')
                        .select('id, description, account_id, qb_account_id')
                        .eq('requisition_id', ce.requisition_id)
                        ;
                    const feeItem = (feeItems || []).find((f: any) => !scopedLineItemIds!.has(f.id) && isBankFeeLine(f.description));
                    const feeAcct = feeItem ? await resolveLineItemAccount(orgId, feeItem) : null;
                    if (feeAcct && feeAcct !== cashAcct) add(feeAcct, contraSign * feeShare);
                }
            }
        } else if (ce.account_id && ce.account_id !== cashAcct) {
            // (A category equal to the wallet's own account would cancel the cash leg to nothing and the entry would never post —
            // treat it as unclassified instead.)
            add(ce.account_id, contraSign * amount);
        } else if (ce.entry_type === 'OPENING_BALANCE') {
            add(await getAccountIdByCode(orgId, CODE_OPENING_BALANCE_EQUITY), contraSign * amount);
        } else {
            // Money moved in from one of the org's own external accounts (cash / mobile money / bank → wallet) is a
            // transfer, not income: both sides post against the transfers account (nets to zero) and get it as their
            // account, so neither is left unclassified. Anything else uncategorised → Suspense.
            const clearing = await transferClearingAccountFor(ce as any);
            add(clearing ?? '__SUSPENSE__', contraSign * amount);
        }

        // Force balance: any residual (cash vs contra mismatch) lands in Suspense.
        const residual = -Array.from(net.values()).reduce((a, b) => a + b, 0);
        if (Math.abs(residual) > TOLERANCE) add('__SUSPENSE__', residual);

        // Resolve the Suspense placeholder to a real account id.
        if (net.has('__SUSPENSE__')) {
            const suspenseId = await getOrCreateSuspenseAccount(orgId);
            if (!suspenseId) {
                console.error(`[Ledger] No suspense account for org ${orgId}; cannot post entry ${entryId}.`);
                return;
            }
            const v = net.get('__SUSPENSE__')!;
            net.delete('__SUSPENSE__');
            net.set(suspenseId, (net.get(suspenseId) || 0) + v);
        }

        // Build the lines, dropping anything that nets to ~zero.
        const linesNet: { account_id: string; debit: number; credit: number }[] = [];
        for (const [acct, signed] of net.entries()) {
            if (Math.abs(signed) < TOLERANCE) continue;
            linesNet.push({
                account_id: acct,
                debit: signed > 0 ? Number(signed.toFixed(2)) : 0,
                credit: signed < 0 ? Number((-signed).toFixed(2)) : 0
            });
        }

        const totalDebit = linesNet.reduce((s, l) => s + l.debit, 0);
        const totalCredit = linesNet.reduce((s, l) => s + l.credit, 0);
        if (linesNet.length < 2 || Math.abs(totalDebit - totalCredit) > TOLERANCE) {
            console.error(`[Ledger] Refusing to post unbalanced/degenerate entry ${entryId} (Dr ${totalDebit} Cr ${totalCredit}).`);
            return;
        }

        // Insert header, then lines. On failure, roll back the header to avoid orphans.
        const { data: je, error: jeErr } = await supabase
            .from('journal_entries')
            .insert({
                organization_id: orgId,
                entry_date: ce.date,
                description: ce.description,
                reference_number: ce.reference_number,
                source_type: 'CASHBOOK',
                source_id: ce.id,
                created_by: ce.created_by
            })
            .select('id')
            .single();

        if (jeErr || !je) {
            console.error(`[Ledger] Failed to insert journal header for ${entryId}:`, jeErr?.message);
            return;
        }

        const { error: lineErr } = await supabase
            .from('journal_lines')
            .insert(linesNet.map(l => ({ journal_entry_id: je.id, ...l })));

        if (lineErr) {
            console.error(`[Ledger] Failed to insert journal lines for ${entryId}:`, lineErr.message);
            try {
                await supabase.from('journal_entries').delete().eq('id', je.id);
            } catch (err: any) {
                console.error(`[Ledger] FATAL: Failed to rollback orphaned journal header ${je.id} for entry ${entryId}:`, err.message);
            }
        }
    },

    /** Re-post every cashbook entry linked to a requisition (after categorization changes). */
    async repostForRequisition(requisitionId: string): Promise<void> {
        const { data: entries } = await supabase
            .from('cashbook_entries')
            .select('id')
            .eq('requisition_id', requisitionId);
        for (const e of entries || []) {
            await this.repostForCashbookEntry(e.id);
        }
    },

    /**
     * Reconciliation safety net: re-post every cashbook entry whose journal is missing
     * or stale for one org. Idempotent; safe to run on a schedule. Returns the count
     * repaired so callers can log/no-op quietly when there is nothing to do.
     *
     * The detector RPC is capped at 50 rows/call (migration 20260710070000), but an
     * org can still have entries that NEVER succeed — e.g. missing both a Main
     * Wallet and Uncategorised Asset account, so resolveCashAccount() returns null
     * forever. Those get rediscovered every call; `deadlineMs` bounds how long this
     * loop can run regardless, so one pathological org can't consume a caller's
     * whole time budget (this is what caused POST /lenco/sync to 504 on 2026-07-10 —
     * see [[vercel-cost-pause]] / the cron's own SYNC_TIME_BUDGET_MS for context).
     */
    async runSweep(organizationId: string, deadlineMs: number = Date.now() + 8_000): Promise<number> {
        const { data, error } = await supabase.rpc('cashbook_entries_needing_repost', {
            p_organization_id: organizationId
        });
        if (error) {
            console.error(`[Ledger] sweep detector failed for org ${organizationId}:`, error.message);
            return 0;
        }
        const now = Date.now();
        // An entry that was just attempted and is STILL reported as needing a repost can't be posted
        // (e.g. a zero-value "Dr 0 Cr 0" row). Left alone it sits at the head of the queue and eats
        // the whole time budget on every run, starving every other entry and organisation — so give
        // it a cooldown and let the rest of the queue through.
        const rows = ((data as { id: string }[]) || []).filter((r) => {
            const last = sweepAttempts.get(r.id);
            return !last || now - last > SWEEP_RETRY_COOLDOWN_MS;
        });
        let repaired = 0;
        for (const row of rows) {
            if (Date.now() > deadlineMs) {
                console.warn(`[Ledger] sweep time budget exceeded for org ${organizationId} — deferring remaining ${rows.length - repaired} entr(y/ies) to the next run.`);
                break;
            }
            sweepAttempts.set(row.id, Date.now());
            await this.repostForCashbookEntry(row.id);
            repaired++;
        }
        if (sweepAttempts.size > 5000) sweepAttempts.clear();
        if (repaired > 0) console.log(`[Ledger] sweep processed ${repaired} entries for org ${organizationId}.`);
        return repaired;
    },

    /** Run the reconciliation sweep across all organizations. */
    async runSweepAllOrgs(): Promise<number> {
        const { data: orgs } = await supabase.from('organizations').select('id');
        let total = 0;
        for (const o of orgs || []) {
            total += await this.runSweep(o.id);
        }
        return total;
    }
};
