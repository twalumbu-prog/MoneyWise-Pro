/**
 * ownTransfer.service.ts — money moving between two of the organisation's OWN accounts (Airtel → MoneyWise wallet,
 * wallet → bank, …) is one transfer, however many records it arrives as.
 *
 * Booked as: the money-out row and the money-in row both against "Transfers between accounts" (so the two net to
 * Dr receiving account / Cr paying account, with no income and no expense), and whatever left but never arrived is the
 * charge, on its own row under Transaction Charges. Both account balances stay exactly as they were.
 *
 * Linked automatically when a wallet deposit and a phone message describe the same payment, or by the person choosing
 * "Transfer" while classifying. Every link remembers what the rows looked like before, so it can be undone.
 * The link is kept in app_settings (`xfer:<entry id>`), whose primary key also stops one row being used twice.
 */
import { supabase } from '../lib/supabase';
import { cashbookService } from './cashbook.service';
import { ledgerService } from './ledger.service';
import { recordManualEntry, listExternalWallets } from './manualEntry.service';
import { ensureTransferClearingAccount, ensureWalletAssetAccount, findWalletAssetAccountId } from './walletAccount.service';
import { transferFee, rankPartners, pickPartner, isLencoCollectionMessage, AUTO_WINDOW_MS, MANUAL_WINDOW_DAYS } from './ownTransferRules';

export class OwnTransferError extends Error {
    constructor(message: string, public httpStatus = 400) { super(message); }
}

const MAIN_WALLET_CODE = 'QB-1150040000';
const SUSPENSE_CODE = 'QB-SUSPENSE';
const KEY = (entryId: string) => `xfer:${entryId}`;
const round2 = (n: number) => Math.round(n * 100) / 100;
const COLUMNS = 'id, organization_id, date, created_at, entry_type, status, account_type, wallet_id, account_id, requisition_id, description, debit, credit, external_reference, reference_number';

export interface OwnAccount { key: string; kind: 'WALLET' | 'EXTERNAL'; id: string; name: string; isMain?: boolean; qbAccountId?: string | null }

type Row = any;
interface Marker {
    partnerId: string | null;
    side: 'OUT' | 'IN';
    before: { credit: number; entry_type: string; account_id: string | null; status: string };
    feeId?: string | null;
    createdHere?: boolean;
    /** Marked as a transfer while the other side had not arrived yet. */
    waiting?: boolean;
}

export async function ownAccounts(orgId: string): Promise<OwnAccount[]> {
    const [{ data: wallets }, external] = await Promise.all([
        supabase.from('organization_wallets').select('id, name, is_main, qb_account_id').eq('organization_id', orgId),
        listExternalWallets(orgId),
    ]);
    return [
        ...(wallets ?? []).map((w: any) => ({ key: w.id as string, kind: 'WALLET' as const, id: w.id as string, name: w.name as string, isMain: !!w.is_main, qbAccountId: w.qb_account_id ?? null })),
        ...external.map((w) => ({ key: w.id, kind: 'EXTERNAL' as const, id: w.id, name: w.name })),
    ];
}

/** Which of the org's own accounts an entry sits in. */
function accountOfEntry(e: Row, accounts: OwnAccount[]): OwnAccount | null {
    if (e.account_type === 'MONEYWISE_WALLET') {
        return accounts.find((a) => a.kind === 'WALLET' && (e.wallet_id ? a.id === e.wallet_id : a.isMain)) ?? null;
    }
    return accounts.find((a) => a.kind === 'EXTERNAL' && a.id === e.account_type) ?? null;
}

/** When a chosen "category" is really another of the org's own accounts, which one. */
export async function ownAccountForLedgerAccount(orgId: string, accountId: string): Promise<OwnAccount | null> {
    const { data: acct } = await supabase.from('accounts').select('id, code, name, type, qb_account_id').eq('organization_id', orgId).eq('id', accountId).maybeSingle();
    if (!acct || (acct as any).type !== 'ASSET') return null;
    const accounts = await ownAccounts(orgId);
    const a = acct as any;
    for (const w of accounts) {
        if (w.kind === 'WALLET') {
            if (w.isMain ? a.code === MAIN_WALLET_CODE || a.name.trim().toLowerCase() === 'moneywise wallet'
                : a.code === `WAL-${w.id.slice(0, 8).toUpperCase()}` || a.name.trim().toLowerCase() === w.name.trim().toLowerCase()
                    || (!!w.qbAccountId && (a.qb_account_id === w.qbAccountId || a.id === w.qbAccountId))) return w;
        } else if ((await findWalletAssetAccountId(orgId, { id: w.id, name: w.name })) === a.id) return w;
    }
    return null;
}

async function loadEntry(orgId: string, id: string): Promise<Row> {
    const { data, error } = await supabase.from('cashbook_entries').select(COLUMNS).eq('organization_id', orgId).eq('id', id).maybeSingle();
    if (error) throw new OwnTransferError(error.message, 500);
    if (!data) throw new OwnTransferError('Transaction not found', 404);
    return data;
}

async function markers(ids: string[]): Promise<Map<string, Marker>> {
    const out = new Map<string, Marker>();
    for (let i = 0; i < ids.length; i += 200) {
        const { data } = await supabase.from('app_settings').select('key, value').in('key', ids.slice(i, i + 200).map(KEY));
        for (const r of data ?? []) out.set((r as any).key.slice(5), (r as any).value as Marker);
    }
    return out;
}

export async function transferOf(entryId: string): Promise<Marker | null> {
    return (await markers([entryId])).get(entryId) ?? null;
}

const snapshot = (e: Row): Marker['before'] => ({ credit: Number(e.credit), entry_type: e.entry_type, account_id: e.account_id ?? null, status: e.status });

const repost = (id: string) => ledgerService.repostForCashbookEntry(id).catch((err: any) => console.error('[Own transfer] repost failed', id, err?.message));

/** A requisition's own spending lines (its fee line stays a fee). */
async function paymentLines(requisitionId: string) {
    const { data } = await supabase.from('line_items').select('id, description, account_id, actual_amount, estimated_amount').eq('requisition_id', requisitionId);
    return (data ?? []).filter((l: any) => !/\b(fee|charge)s?\b/i.test(String(l.description ?? '')));
}

/**
 * Joins a money-out row and a money-in row into one transfer. Safe to repeat: a pair already joined is left alone,
 * and a row already used by another transfer is refused.
 */
export async function linkTransfer(orgId: string, outId: string, inId: string, opts: { mode: 'AUTO' | 'MANUAL'; createdHere?: string } = { mode: 'MANUAL' }) {
    const [out, into, accounts] = await Promise.all([loadEntry(orgId, outId), loadEntry(orgId, inId), ownAccounts(orgId)]);
    const have = await markers([out.id, into.id]);
    if (have.get(out.id)?.partnerId === into.id) return { linked: true, already: true, fee: 0 };
    for (const [id, m] of have) {
        if (!m.waiting) throw new OwnTransferError(`That ${id === out.id ? 'payment' : 'deposit'} is already part of another transfer`, 409);
    }
    if (!(Number(out.credit) > 0) || !(Number(into.debit) > 0)) throw new OwnTransferError('A transfer needs money out of one account and into another');
    if (out.status === 'PENDING' || into.status === 'PENDING') throw new OwnTransferError('That payment has not completed yet', 409);
    const from = accountOfEntry(out, accounts), to = accountOfEntry(into, accounts);
    if (from && to && from.key === to.key) throw new OwnTransferError('A transfer has to be between two different accounts');

    // A MoneyWise payout is a request with its own lines and fee line; anything else is split into transfer + charge.
    let fee = 0;
    let lines: any[] = [];
    if (out.requisition_id) {
        lines = await paymentLines(out.requisition_id);
        const sum = round2(lines.reduce((t, l) => t + Number(l.actual_amount ?? l.estimated_amount ?? 0), 0));
        if (lines.length !== 1 || Math.abs(sum - Number(into.debit)) > 0.01) {
            throw new OwnTransferError('That payout does not match this amount as a single payment, so it cannot be marked as the same transfer', 409);
        }
    } else {
        const f = transferFee(Number(out.credit), Number(into.debit), opts.mode);
        if (f === null) throw new OwnTransferError(`K${Number(out.credit).toFixed(2)} out and K${Number(into.debit).toFixed(2)} in do not look like the same transfer`, 409);
        fee = f;
        if (fee > 0 && out.account_type === 'MONEYWISE_WALLET') {
            throw new OwnTransferError('The amounts differ and this wallet payment cannot be split into transfer and charge', 409);
        }
    }

    // Claim both rows first, so two requests (the deposit finishing and the message arriving) book it once.
    if (have.size) await supabase.from('app_settings').delete().in('key', [...have.keys()].map(KEY));
    const now = new Date().toISOString();
    const feeRef = `XFER-FEE-${out.id}`;
    const outMarker: Marker = { partnerId: into.id, side: 'OUT', before: have.get(out.id)?.before ?? snapshot(out), createdHere: opts.createdHere === out.id };
    const inMarker: Marker = { partnerId: out.id, side: 'IN', before: have.get(into.id)?.before ?? snapshot(into), createdHere: opts.createdHere === into.id };
    const { error: claim } = await supabase.from('app_settings').insert([
        { key: KEY(out.id), value: outMarker, description: 'One side of a transfer between own accounts.', updated_at: now },
        { key: KEY(into.id), value: inMarker, description: 'One side of a transfer between own accounts.', updated_at: now },
    ]);
    if (claim) {
        if ((claim as any).code === '23505') return { linked: true, already: true, fee: 0 };
        throw new OwnTransferError(claim.message, 500);
    }

    try {
        const clearing = await ensureTransferClearingAccount(orgId);
        if (out.requisition_id) {
            await supabase.from('line_items').update({ account_id: clearing }).in('id', lines.map((l) => l.id));
        } else {
            const { error } = await supabase.from('cashbook_entries')
                .update({ credit: Number(into.debit), entry_type: 'ADJUSTMENT', account_id: clearing, status: 'ACCOUNTED' })
                .eq('id', out.id).eq('organization_id', orgId);
            if (error) throw error;
            if (fee > 0) {
                const charges = await cashbookService.getOrCreateTransactionChargesAccount(orgId);
                const feeEntry: any = await cashbookService.createEntry(orgId, {
                    entry_type: 'EXPENSE', description: `${out.description} · transfer charge`.slice(0, 300), debit: 0, credit: fee, date: out.date,
                    account_type: out.account_type, wallet_id: out.wallet_id ?? null, account_id: charges, status: 'ACCOUNTED', external_reference: feeRef,
                    // Just after the transfer itself, so running balances read in order.
                    transaction_at: new Date(Date.parse(out.created_at) + 1).toISOString(),
                } as any);
                outMarker.feeId = feeEntry.id;
                await supabase.from('app_settings').update({ value: outMarker }).eq('key', KEY(out.id));
            }
        }
        const { error: inErr } = await supabase.from('cashbook_entries').update({ account_id: clearing, status: 'ACCOUNTED' }).eq('id', into.id).eq('organization_id', orgId);
        if (inErr) throw inErr;
        if (!out.requisition_id) await cashbookService.recalculateBalancesFrom(orgId, out.date, out.created_at, out.account_type, out.wallet_id ?? undefined);
        for (const id of [out.id, into.id, outMarker.feeId].filter(Boolean) as string[]) await repost(id);
    } catch (e: any) {
        console.error('[Own transfer] linking failed, putting both rows back', outId, inId, e?.message);
        await unlinkTransfer(orgId, outId).catch((u: any) => console.error('[Own transfer] could not put the rows back', u?.message));
        throw e;
    }
    return { linked: true, already: false, fee };
}

/** Undoes a transfer: both rows go back to what they were, and rows made for it are removed. */
export async function unlinkTransfer(orgId: string, entryId: string) {
    const mine = await transferOf(entryId);
    if (!mine) return { unlinked: false };
    const ids = [entryId, mine.partnerId].filter(Boolean) as string[];
    const all = await markers(ids);
    const recalc: Row[] = [];
    for (const [id, m] of all) {
        const row = await loadEntry(orgId, id).catch(() => null);
        if (m.feeId) {
            await ledgerService.removeForCashbookEntry(m.feeId, orgId);
            await supabase.from('cashbook_entries').delete().eq('id', m.feeId).eq('organization_id', orgId);
        }
        if (!row) continue;
        if (m.createdHere) {
            await ledgerService.removeForCashbookEntry(id, orgId);
            await supabase.from('cashbook_entries').delete().eq('id', id).eq('organization_id', orgId);
        } else {
            if (row.requisition_id) {
                const clearing = await ensureTransferClearingAccount(orgId);
                await supabase.from('line_items').update({ account_id: null }).eq('requisition_id', row.requisition_id).eq('account_id', clearing);
            }
            await supabase.from('cashbook_entries').update(m.before).eq('id', id).eq('organization_id', orgId);
            await repost(id);
        }
        recalc.push(row);
    }
    await supabase.from('app_settings').delete().in('key', ids.map(KEY));
    for (const r of recalc) await cashbookService.recalculateBalancesFrom(orgId, r.date, r.created_at, r.account_type, r.wallet_id ?? undefined);
    return { unlinked: true };
}

/** Rows in one account that could be the other side of this entry, best first. */
async function candidatesIn(orgId: string, entry: Row, account: OwnAccount): Promise<Row[]> {
    const side: 'OUT' | 'IN' = Number(entry.credit) > 0 ? 'OUT' : 'IN';
    const span = MANUAL_WINDOW_DAYS * 86_400_000;
    const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    const t = Date.parse(`${entry.date}T00:00:00Z`);
    let q = supabase.from('cashbook_entries').select(COLUMNS).eq('organization_id', orgId).neq('status', 'PENDING').neq('id', entry.id)
        .gte('date', day(t - span)).lte('date', day(t + span))
        .gt(side === 'OUT' ? 'debit' : 'credit', 0)
        .in('entry_type', side === 'OUT' ? ['INFLOW', 'ADJUSTMENT'] : ['EXPENSE', 'DISBURSEMENT', 'ADJUSTMENT']);
    q = account.kind === 'EXTERNAL' ? q.eq('account_type', account.id) : q.eq('account_type', 'MONEYWISE_WALLET');
    const { data } = await q.limit(300);
    let rows = (data ?? []) as Row[];
    if (account.kind === 'WALLET') rows = rows.filter((r) => (r.wallet_id ? r.wallet_id === account.id : !!account.isMain));
    // Balance corrections are not payments.
    rows = rows.filter((r) => !/^(CHG|GAP|BALSYNC)-/.test(String(r.reference_number ?? '')));
    const used = await markers(rows.map((r) => r.id));
    rows = rows.filter((r) => !used.has(r.id) || used.get(r.id)!.waiting);
    const legs = rows.map((r) => ({ id: r.id as string, amount: Number(side === 'OUT' ? r.debit : r.credit), at: Date.parse(r.created_at), row: r }));
    return rankPartners(side, { id: entry.id, amount: Number(side === 'OUT' ? entry.credit : entry.debit), at: Date.parse(entry.created_at) }, legs, 'MANUAL').map((l) => l.row);
}

const brief = (r: Row) => ({ id: r.id as string, date: r.date as string, description: String(r.description ?? '').split(' | Ref:')[0], amount: Number(r.debit) || Number(r.credit) });

/** What the "Transfer" choice shows: the other accounts, each with the records that look like the other side. */
export async function transferOptions(orgId: string, entryId: string) {
    const entry = await loadEntry(orgId, entryId);
    const accounts = await ownAccounts(orgId);
    const own = accountOfEntry(entry, accounts);
    const current = await transferOf(entry.id);
    const others = accounts.filter((a) => a.key !== own?.key);
    return {
        direction: (Number(entry.credit) > 0 ? 'OUT' : 'IN') as 'OUT' | 'IN',
        linked: !!current && !current.waiting,
        waiting: !!current?.waiting,
        accounts: await Promise.all(others.map(async (a) => ({ id: a.id, name: a.name, kind: a.kind, matches: (await candidatesIn(orgId, entry, a)).slice(0, 3).map(brief) }))),
    };
}

/**
 * The person says this entry is a transfer to / from `otherId`. The other side is, in order: the record they picked;
 * the one record that fits; else, for an external account, one made now; else (a MoneyWise wallet, whose rows only come
 * from real payments) the entry is held as a transfer until that payment arrives.
 */
export async function markAsTransfer(orgId: string, userId: string, entryId: string, otherId: string, counterpartId?: string | null) {
    let entry = await loadEntry(orgId, entryId);
    const current = await transferOf(entry.id);
    if (current && !current.waiting) {
        if (counterpartId && current.partnerId === counterpartId) return { status: 'LINKED' as const, fee: 0 };
        await unlinkTransfer(orgId, entry.id);
        entry = await loadEntry(orgId, entryId);
    }
    if (entry.status === 'PENDING') throw new OwnTransferError('This payment has not completed yet', 409);
    if (!['INFLOW', 'EXPENSE', 'DISBURSEMENT'].includes(entry.entry_type) && !current) throw new OwnTransferError('Only money received or paid can be marked as a transfer');
    const accounts = await ownAccounts(orgId);
    const other = accounts.find((a) => a.id === otherId);
    if (!other) throw new OwnTransferError('Choose one of your own accounts', 404);
    if (accountOfEntry(entry, accounts)?.key === other.key) throw new OwnTransferError('A transfer has to be to a different account');

    const side: 'OUT' | 'IN' = Number(entry.credit) > 0 ? 'OUT' : 'IN';
    const pair = (partnerId: string, createdHere?: string) =>
        side === 'OUT' ? linkTransfer(orgId, entry.id, partnerId, { mode: 'MANUAL', createdHere }) : linkTransfer(orgId, partnerId, entry.id, { mode: 'MANUAL', createdHere });

    const matches = await candidatesIn(orgId, entry, other);
    const chosen = counterpartId ? matches.find((m) => m.id === counterpartId) : matches[0];
    if (counterpartId && !chosen) throw new OwnTransferError('That record no longer fits this transfer', 409);
    if (chosen) return { status: 'LINKED' as const, fee: (await pair(chosen.id)).fee };

    if (other.kind === 'EXTERNAL') {
        const accountName = accountOfEntry(entry, accounts)?.name ?? 'another account';
        const { data: w } = await supabase.from('external_wallets').select('id, name').eq('id', other.id).maybeSingle();
        await ensureWalletAssetAccount(orgId, w as any);
        const clearing = await ensureTransferClearingAccount(orgId);
        const made = await recordManualEntry({
            orgId, userId, direction: side === 'OUT' ? 'IN' : 'OUT', amount: Number(side === 'OUT' ? entry.credit : entry.debit), date: entry.date,
            externalWalletId: other.id, accountId: clearing, anyAccount: true, transactionAt: entry.created_at,
            description: side === 'OUT' ? `Transfer from ${accountName}` : `Transfer to ${accountName}`, externalReference: `XFER-CP-${entry.id}`,
        });
        await pair(made.entryId, made.entryId);
        return { status: 'CREATED' as const, fee: 0 };
    }

    const clearing = await ensureTransferClearingAccount(orgId);
    const marker: Marker = { partnerId: null, side, before: current?.before ?? snapshot(entry), waiting: true };
    await supabase.from('app_settings').upsert({ key: KEY(entry.id), value: marker, description: 'A transfer waiting for its other side.', updated_at: new Date().toISOString() });
    if (entry.requisition_id) {
        await supabase.from('line_items').update({ account_id: clearing }).in('id', (await paymentLines(entry.requisition_id)).map((l: any) => l.id));
    }
    await supabase.from('cashbook_entries').update({ account_id: clearing, status: 'ACCOUNTED' }).eq('id', entry.id).eq('organization_id', orgId);
    await repost(entry.id);
    return { status: 'WAITING' as const, fee: 0 };
}

/**
 * Categories a phone payment into a wallet may still carry and be taken over automatically: none, Suspense, a transfer,
 * or the wallet's own asset account. A real category the person chose is never overridden without them.
 */
async function undecided(orgId: string, accountId: string | null): Promise<boolean> {
    if (!accountId) return true;
    const { data } = await supabase.from('accounts').select('code, type').eq('organization_id', orgId).eq('id', accountId).maybeSingle();
    const a = data as any;
    if (!a) return true;
    if (a.code === SUSPENSE_CODE || a.code === 'SYS-WALLET-TRANSFER') return true;
    return a.type === 'ASSET' && (await ownAccountForLedgerAccount(orgId, accountId))?.kind === 'WALLET';
}

const DEPOSIT = (r: Row) => r?.entry_type === 'INFLOW' && r.account_type === 'MONEYWISE_WALLET' && r.status !== 'PENDING' && Number(r.debit) > 0
    && /^DEP-/.test(String(r.external_reference ?? ''));

/** A wallet deposit just completed: was it paid from a phone whose message we already have? */
export async function autoLinkDeposit(orgId: string, depositId: string): Promise<boolean> {
    try {
        const dep = await loadEntry(orgId, depositId);
        if (!DEPOSIT(dep)) return false;
        const used = await transferOf(dep.id);
        if (used && !used.waiting) return false;
        const at = Date.parse(dep.created_at);
        const { data: caps } = await supabase.from('momo_captures').select('id, amount, occurred_at, raw_text, cashbook_entry_id')
            .eq('organization_id', orgId).eq('direction', 'OUT').eq('status', 'POSTED').not('cashbook_entry_id', 'is', null)
            .gte('occurred_at', new Date(at - AUTO_WINDOW_MS).toISOString()).lte('occurred_at', new Date(at + AUTO_WINDOW_MS).toISOString()).limit(50);
        const mine = (caps ?? []).filter((c: any) => isLencoCollectionMessage(c.raw_text));
        if (!mine.length) return false;
        const taken = await markers(mine.map((c: any) => c.cashbook_entry_id));
        const legs = mine.filter((c: any) => !taken.has(c.cashbook_entry_id) || taken.get(c.cashbook_entry_id)!.waiting)
            .map((c: any) => ({ id: c.cashbook_entry_id as string, amount: Number(c.amount), at: Date.parse(c.occurred_at) }));
        const best = pickPartner('IN', { id: dep.id, amount: Number(dep.debit), at }, legs, 'AUTO');
        if (!best) return false;
        const out = await loadEntry(orgId, best.id);
        if (out.entry_type !== 'EXPENSE' && !taken.has(out.id)) return false;
        if (!taken.has(out.id) && !(await undecided(orgId, out.account_id))) return false;
        await linkTransfer(orgId, out.id, dep.id, { mode: 'AUTO' });
        console.log(`[Own transfer] deposit ${dep.id} is the money paid from the phone as ${out.id}`);
        return true;
    } catch (e: any) {
        console.error('[Own transfer] deposit auto-link failed:', e?.message);
        return false;
    }
}

/** A payment message was just booked: is it a deposit that has already reached one of the wallets? */
export async function autoLinkCapture(orgId: string, captureId: string): Promise<boolean> {
    try {
        const { data: c } = await supabase.from('momo_captures').select('direction, status, amount, occurred_at, raw_text, cashbook_entry_id')
            .eq('organization_id', orgId).eq('id', captureId).maybeSingle();
        const cap = c as any;
        if (!cap || cap.direction !== 'OUT' || cap.status !== 'POSTED' || !cap.cashbook_entry_id || !isLencoCollectionMessage(cap.raw_text)) return false;
        const at = Date.parse(cap.occurred_at);
        const { data } = await supabase.from('cashbook_entries').select(COLUMNS).eq('organization_id', orgId)
            .eq('account_type', 'MONEYWISE_WALLET').eq('entry_type', 'INFLOW').neq('status', 'PENDING').like('external_reference', 'DEP-%')
            .gte('created_at', new Date(at - AUTO_WINDOW_MS).toISOString()).lte('created_at', new Date(at + AUTO_WINDOW_MS).toISOString()).limit(50);
        const deposits = (data ?? []) as Row[];
        const used = await markers(deposits.map((d) => d.id));
        const legs = deposits.filter((d) => !used.has(d.id) || used.get(d.id)!.waiting).map((d) => ({ id: d.id as string, amount: Number(d.debit), at: Date.parse(d.created_at) }));
        const best = pickPartner('OUT', { id: cap.cashbook_entry_id, amount: Number(cap.amount), at }, legs, 'AUTO');
        return best ? autoLinkDeposit(orgId, best.id) : false;
    } catch (e: any) {
        console.error('[Own transfer] capture auto-link failed:', e?.message);
        return false;
    }
}
