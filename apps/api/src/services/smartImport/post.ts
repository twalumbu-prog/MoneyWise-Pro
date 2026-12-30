import { randomUUID } from 'crypto';
import { supabase } from '../../lib/supabase';
import { cashbookService } from '../cashbook.service';
import { ledgerService, resolveCashAccountForEntry } from '../ledger.service';
import { importRecords, undoImport, RecordKind } from '../businessOnboarding/recordsImport';
import type { BalanceRecord, ImportRecord, JournalRecord, MovementRecord, OrgContext, PartyRecord, PeriodTotalRecord, ProductRecord, SessionState } from './types';
import { DEBIT_NORMAL, fingerprint, r2 } from './parse';
import { walletTarget } from './context';

/**
 * Writes the ready records of a session as one undoable batch (SI-xxxxxxxx). Everything it writes carries the batch id:
 *   wallet entries   cashbook_entries.external_reference = "SI-xxxxxxxx|<record key>", reference_number "SI-xxxxxxxx-n"
 *   journals         journal_entries source_type IMPORT, reference "SI-xxxxxxxx-J<n>" / "-OB"
 *   history          historical_figures.batch_id
 *   accounts/wallets created on the way, people and products: listed in import_batches.refs
 * Posting is resumable: each call posts what fits in its time budget and records which keys are done, so a large file
 * finishes over several calls without ever posting a record twice.
 */

export interface BatchRefs {
    seq?: number;
    fingerprints?: string[];
    accounts?: string[];
    wallets?: string[];
    journals?: string[];
    figures?: number;
    records?: { kind: RecordKind; batchId: string }[];
    entries?: number;
    openingNotes?: string[];
}
export interface BatchRow { id: string; session_id: string; organization_id: string; refs: BatchRefs; record_keys: string[]; summary: any; undone_at: string | null }

const TIME_BUDGET_MS = 18_000;
export const newBatchId = () => `SI-${randomUUID().replace(/-/g, '').slice(0, 8)}`;

async function saveBatch(b: BatchRow) {
    await supabase.from('import_batches').update({ refs: b.refs, record_keys: b.record_keys, summary: b.summary }).eq('id', b.id);
}

export async function ensureOpeningEquity(orgId: string, batch: BatchRow): Promise<string> {
    const { data } = await supabase.from('accounts').select('id').eq('organization_id', orgId).ilike('name', 'opening balance equity').limit(1);
    if (data?.[0]) return data[0].id;
    const { data: codeTaken } = await supabase.from('accounts').select('id').eq('organization_id', orgId).eq('code', 'OBE').limit(1);
    const { data: made, error } = await supabase.from('accounts').insert({ organization_id: orgId, code: codeTaken?.length ? `OBE-${batch.id.slice(3)}` : 'OBE', name: 'Opening Balance Equity', type: 'EQUITY', subtype: 'Equity', is_active: true, description: `Created by Smart Import (${batch.id})` }).select('id').single();
    if (error || !made) throw new Error(`Couldn't create Opening Balance Equity: ${error?.message}`);
    (batch.refs.accounts ??= []).push(made.id);
    return made.id;
}

const SUBTYPE: Record<string, string> = { ASSET: 'Other Asset', LIABILITY: 'Other Liability', EQUITY: 'Equity', INCOME: 'Income', EXPENSE: 'Expense' };

/** Creates the accounts the person chose to create and points the state at them (so a retry never creates them twice). */
export async function createChosenAccounts(orgId: string, state: SessionState, records: ImportRecord[], batch: BatchRow): Promise<boolean> {
    const pending = Object.entries(state.accounts).filter(([, m]) => m.create && !m.accountId);
    if (!pending.length) return false;
    const display = new Map<string, string>();
    for (const r of records) {
        if (r.type === 'balance' || r.type === 'period_total') display.set(r.account.toLowerCase(), r.account);
        if (r.type === 'journal') for (const l of r.lines) display.set(l.account.toLowerCase(), l.account);
    }
    const { data: codes } = await supabase.from('accounts').select('code').eq('organization_id', orgId).range(0, 9999);
    const used = new Set((codes ?? []).map((c: any) => String(c.code || '').toLowerCase()));
    let n = 9100;
    for (const [key, m] of pending) {
        const type = String(m.create!.type).toUpperCase();
        if (!SUBTYPE[type]) continue;
        const name = (display.get(key) || key).slice(0, 120);
        const { data: existing } = await supabase.from('accounts').select('id').eq('organization_id', orgId).ilike('name', name).limit(1);
        let id = existing?.[0]?.id as string | undefined;
        if (!id) {
            let code: string; do { code = `SI${++n}`; } while (used.has(code.toLowerCase())); used.add(code.toLowerCase());
            const { data: made, error } = await supabase.from('accounts').insert({ organization_id: orgId, code, name, type, subtype: SUBTYPE[type], is_active: true, description: `Created by Smart Import (${batch.id})` }).select('id').single();
            if (error || !made) throw new Error(`Couldn't create the account “${name}”: ${error?.message}`);
            id = made.id; (batch.refs.accounts ??= []).push(made.id);
        }
        state.accounts[key] = { accountId: id };
    }
    return true;
}

/** Creates wallets the person asked for ("A new wallet") as external wallets. */
export async function createChosenWallets(orgId: string, state: SessionState, batch: BatchRow): Promise<boolean> {
    let changed = false;
    for (const [label, key] of Object.entries(state.wallets)) {
        if (!key.startsWith('NEW:')) continue;
        const [, kind, ...rest] = key.split(':');
        const name = (rest.join(':') || label).replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 80);
        const { data: existing } = await supabase.from('external_wallets').select('id').eq('organization_id', orgId).ilike('name', name).limit(1);
        let id = existing?.[0]?.id as string | undefined;
        if (!id) {
            const { data: made, error } = await supabase.from('external_wallets').insert({ organization_id: orgId, name, provider_type: kind === 'bank' ? 'BANK' : kind === 'mobile' ? 'MOBILE_MONEY' : 'CUSTOM' }).select('id').single();
            if (error || !made) throw new Error(`Couldn't create the wallet “${name}”: ${error?.message}`);
            id = made.id; (batch.refs.wallets ??= []).push(made.id);
        }
        state.wallets[label] = `EXT:${id}`;
        changed = true;
    }
    return changed;
}

const isReady = (r: ImportRecord, done: Set<string>) => r.status === 'ready' && !done.has(r.key);

/** Posts what fits in the time budget. Returns how many records it posted and whether anything ready is left. */
export async function postSome(orgId: string, userId: string, state: SessionState, records: ImportRecord[], ctx: OrgContext, batch: BatchRow): Promise<{ posted: number; left: number }> {
    const started = Date.now();
    const done = new Set(batch.record_keys);
    const timeLeft = () => Date.now() - started < TIME_BUDGET_MS;
    let posted = 0;
    const mark = async (keys: string[], fps: string[] = []) => {
        batch.record_keys.push(...keys); keys.forEach((k) => done.add(k));
        if (fps.length) (batch.refs.fingerprints ??= []).push(...fps);
        posted += keys.length;
        await saveBatch(batch);
    };

    // 1. Opening balances (one unit, posted first so wallet openings come before the movements).
    const opening = records.filter((r): r is BalanceRecord => r.type === 'balance' && r.use === 'opening' && isReady(r, done));
    if (opening.length && timeLeft()) { await postOpening(orgId, userId, state, opening, ctx, batch); await mark(opening.map((r) => r.key)); }

    // 2. Wallet movements, per wallet, in chunks (one balance recalculation per chunk).
    const moves = records.filter((r): r is MovementRecord => r.type === 'movement' && isReady(r, done)).sort((a, b) => a.date.localeCompare(b.date) || a.src.row - b.src.row);
    const byWallet = new Map<string, MovementRecord[]>();
    for (const m of moves) { const a = byWallet.get(m.wallet!) ?? []; a.push(m); byWallet.set(m.wallet!, a); }
    let obe: string | null = null;
    for (const [wallet, list] of byWallet) {
        const target = walletTarget(wallet);
        for (let i = 0; i < list.length && timeLeft(); i += 40) {
            const chunk = list.slice(i, i + 40);
            if (chunk.some((m) => m.opening) && !obe) obe = await ensureOpeningEquity(orgId, batch);
            const rows = chunk.map((m) => {
                const seq = (batch.refs.seq = (batch.refs.seq ?? 0) + 1);
                const accountId = m.opening ? obe : (m.accountId && !m.accountId.startsWith('new:') ? m.accountId : null);
                return {
                    entry_type: m.direction === 'in' ? 'INFLOW' : 'EXPENSE',
                    description: (m.party && !m.description.includes(m.party) ? `${m.description} · ${m.party}` : m.description).slice(0, 500),
                    debit: m.direction === 'in' ? m.amount : 0,
                    credit: m.direction === 'out' ? m.amount : 0,
                    date: m.date,
                    created_by: userId,
                    account_type: target.account_type,
                    wallet_id: target.wallet_id,
                    account_id: accountId,
                    // A chosen category is final, so the classification sweep leaves it alone; the rest go to Suspense to classify later.
                    status: accountId ? 'ACCOUNTED' : 'COMPLETED',
                    reference_number: `${batch.id}-${seq}`,
                    external_reference: `${batch.id}|${m.key}`.slice(0, 250),
                } as any;
            });
            await cashbookService.createEntriesBulk(orgId, rows);
            batch.refs.entries = (batch.refs.entries ?? 0) + rows.length;
            await mark(chunk.map((m) => m.key), chunk.map((m) => fingerprint(m.wallet!, m.date, m.amount, m.direction, m.reference || m.description)));
        }
    }

    // 3. Historical figures (earlier balances and every P&L period): beside the ledger, never posted to it.
    const figures = records.filter((r): r is BalanceRecord | PeriodTotalRecord => ((r.type === 'balance' && r.use === 'history') || r.type === 'period_total') && isReady(r, done));
    for (let i = 0; i < figures.length && timeLeft(); i += 500) {
        const chunk = figures.slice(i, i + 500);
        const { error } = await supabase.from('historical_figures').insert(chunk.map((f) => ({
            organization_id: orgId,
            account_id: f.accountId && !f.accountId.startsWith('new:') ? f.accountId : (state.accounts[f.account.toLowerCase()]?.accountId ?? null),
            source_account: f.account.slice(0, 200), account_type: f.accountType,
            kind: f.type === 'balance' ? 'BALANCE' : 'PERIOD_TOTAL',
            period_start: f.type === 'period_total' ? f.start : null, period_end: f.type === 'balance' ? f.date : f.end,
            amount: f.amount, session_id: batch.session_id, batch_id: batch.id,
        })));
        if (error) throw new Error(`Couldn't save the earlier figures: ${error.message}`);
        batch.refs.figures = (batch.refs.figures ?? 0) + chunk.length;
        await mark(chunk.map((f) => f.key));
    }

    // 4. Journal entries.
    const journals = records.filter((r): r is JournalRecord => r.type === 'journal' && isReady(r, done));
    for (const j of journals) {
        if (!timeLeft()) break;
        const lines = j.lines.map((l) => ({ account_id: l.accountId && !l.accountId.startsWith('new:') ? l.accountId : state.accounts[l.account.toLowerCase()]?.accountId, debit: l.debit, credit: l.credit, description: l.memo || null }));
        if (lines.some((l) => !l.account_id)) continue;
        const seq = (batch.refs.seq = (batch.refs.seq ?? 0) + 1);
        const id = await insertJournal(orgId, userId, j.date, (j.memo || (j.reference ? `Imported entry ${j.reference}` : 'Imported entry')).slice(0, 500), `${batch.id}-J${seq}`, lines as any);
        (batch.refs.journals ??= []).push(id);
        await mark([j.key]);
    }

    // 5. People and products, through the same importer as onboarding (it skips ones already in MoneyWise).
    const groups: { kind: RecordKind; recs: (PartyRecord | ProductRecord)[] }[] = [];
    for (const r of records) {
        if ((r.type !== 'party' && r.type !== 'product') || !isReady(r, done)) continue;
        const kind: RecordKind = r.type === 'product' ? 'products' : r.partyKind;
        let g = groups.find((x) => x.kind === kind); if (!g) groups.push((g = { kind, recs: [] }));
        g.recs.push(r);
    }
    for (const g of groups) {
        if (!timeLeft()) break;
        const fields = FIELD_MAP[g.kind];
        const header = Object.keys(fields);
        const rows = [header, ...g.recs.map((r) => header.map((k) => fields[k].map((f) => r.fields[f]).find(Boolean) || ''))];
        const res = await importRecords(orgId, userId, { kind: g.kind, rows, mapping: Object.fromEntries(header.map((k, i) => [k, i])), commit: true });
        if (!res.ok && !res.committed) throw new Error(res.errors[0] || `Couldn't import the ${g.kind}.`);
        if (res.batchId) (batch.refs.records ??= []).push({ kind: g.kind, batchId: res.batchId });
        await mark(g.recs.map((r) => r.key));
    }

    const left = records.filter((r) => isReady(r, done)).length;
    return { posted, left };
}

/** Our field names → the onboarding importer's, per kind. */
const FIELD_MAP: Record<RecordKind, Record<string, string[]>> = {
    customers: { name: ['name'], email: ['email'], phone: ['phone'], notes: ['address', 'note', 'tax_id'] },
    suppliers: { name: ['name'], phone: ['phone'], email: ['email'], address: ['address'], tax_number: ['tax_id'] },
    employees: { full_name: ['name'], phone: ['phone'], email: ['email'], id_number: ['tax_id'] },
    products: { name: ['name'], price: ['price'], description: ['description', 'sku', 'unit'], category: ['category'] },
};

async function insertJournal(orgId: string, userId: string, date: string, description: string, ref: string, lines: { account_id: string; debit: number; credit: number; description?: string | null }[]): Promise<string> {
    const { data: head, error } = await supabase.from('journal_entries').insert({ organization_id: orgId, entry_date: date, description, reference_number: ref, source_type: 'IMPORT', source_id: randomUUID(), created_by: userId }).select('id').single();
    if (error || !head) throw new Error(`Couldn't save the entry ${ref}: ${error?.message}`);
    const { error: le } = await supabase.from('journal_lines').insert(lines.map((l) => ({ journal_entry_id: head.id, account_id: l.account_id, debit: r2(l.debit), credit: r2(l.credit), description: l.description ?? null })));
    if (le) { await supabase.from('journal_entries').delete().eq('id', head.id); throw new Error(`The entry ${ref} was refused: ${le.message}`); }
    return head.id;
}

/**
 * Opening balances: one journal on the as-at date. A balance on a wallet's own cash account becomes an opening entry in
 * that wallet instead (so the wallet and the ledger agree), with Opening Balance Equity carrying its other side; a wallet
 * that already has entries by then keeps its own balance and that line is not posted.
 */
async function postOpening(orgId: string, userId: string, state: SessionState, lines: BalanceRecord[], ctx: OrgContext, batch: BatchRow) {
    const date = lines[0].date;
    const obe = await ensureOpeningEquity(orgId, batch);
    const net = new Map<string, number>(); // account → signed debit
    const add = (acct: string, signedDebit: number) => net.set(acct, r2((net.get(acct) ?? 0) + signedDebit));
    const cashOf = new Map<string, string>();
    for (const w of ctx.wallets) {
        try {
            const t = walletTarget(w.key);
            const id = await resolveCashAccountForEntry({ organization_id: orgId, account_type: t.account_type, wallet_id: t.wallet_id } as any, { create: false });
            if (id && !id.startsWith('__')) cashOf.set(id, w.key);
        } catch { /* unknown wallet kind */ }
    }
    const notes: string[] = [];
    for (const l of lines) {
        const acct = l.accountId && !l.accountId.startsWith('new:') ? l.accountId : state.accounts[l.account.toLowerCase()]?.accountId;
        if (!acct) throw new Error(`No account for “${l.account}”.`);
        const signed = DEBIT_NORMAL(l.accountType) ? l.amount : -l.amount;
        const wallet = cashOf.get(acct);
        if (wallet) {
            const hasEarlier = ctx.existing.some((e) => e.wallet === wallet && e.date <= date) || !!(await supabase.from('cashbook_entries').select('id').eq('organization_id', orgId).match(walletFilter(wallet)).lte('date', date).limit(1)).data?.length;
            add(obe, signed); // the wallet entry posts Dr wallet / Cr OBE; this nets OBE back
            if (hasEarlier) { notes.push(`${l.account} ${l.amount}: the wallet already has its own balance, not changed`); add(obe, -signed); continue; }
            const t = walletTarget(wallet);
            const seq = (batch.refs.seq = (batch.refs.seq ?? 0) + 1);
            await cashbookService.createEntriesBulk(orgId, [{
                entry_type: signed >= 0 ? 'INFLOW' : 'EXPENSE', description: 'Opening balance', debit: signed >= 0 ? Math.abs(signed) : 0, credit: signed < 0 ? Math.abs(signed) : 0,
                date, created_by: userId, account_type: t.account_type, wallet_id: t.wallet_id, account_id: obe, status: 'ACCOUNTED',
                reference_number: `${batch.id}-${seq}`, external_reference: `${batch.id}|${l.key}`,
            } as any]);
            batch.refs.entries = (batch.refs.entries ?? 0) + 1;
            continue;
        }
        add(acct, signed);
    }
    const diff = r2([...net.values()].reduce((s, v) => s + v, 0));
    if (Math.abs(diff) >= 0.01) add(obe, -diff);
    const jl = [...net.entries()].filter(([, v]) => Math.abs(v) >= 0.005).map(([account_id, v]) => ({ account_id, debit: v > 0 ? v : 0, credit: v < 0 ? -v : 0, description: 'Opening balance' }));
    if (jl.length >= 2) (batch.refs.journals ??= []).push(await insertJournal(orgId, userId, date, `Opening balances at ${date} (Smart Import)`, `${batch.id}-OB`, jl));
    if (notes.length) batch.refs.openingNotes = notes;
}

function walletFilter(key: string) { const t = walletTarget(key); return t.wallet_id ? { account_type: t.account_type, wallet_id: t.wallet_id } : { account_type: t.account_type }; }

/** Removes everything a batch wrote. Wallet balances are recalculated; accounts and wallets it created go if nothing else uses them. */
/** What an undo deleted, by id, with the choice that would create it again, so the draft can go back to that choice. */
export interface UndoneCreations { accounts: Map<string, { type: string }>; wallets: Map<string, string> }

/** Learned categories ("ZESCO units" → Electricity) hold on to their account. With the account going, they go too. */
async function deleteCreatedAccount(orgId: string, id: string): Promise<boolean> {
    const remove = () => supabase.from('accounts').delete().eq('id', id).eq('organization_id', orgId);
    let { error } = await remove();
    if (error?.message.includes('ai_transaction_memory')) {
        await supabase.from('ai_transaction_memory').delete().eq('organization_id', orgId).eq('system_account_id', id);
        ({ error } = await remove());
    }
    if (error) console.warn(`[SmartImport] undo kept account ${id}: ${error.message}`);
    return !error;
}

/** Points a draft back at "create it" for everything an undo deleted, so the same draft can be imported again. */
export function forgetUndone(state: SessionState, gone: UndoneCreations) {
    for (const [key, m] of Object.entries(state.accounts)) {
        const a = m.accountId ? gone.accounts.get(m.accountId) : undefined;
        if (a) state.accounts[key] = { create: { type: a.type } };
    }
    for (const [label, key] of Object.entries(state.wallets)) {
        const again = key.startsWith('EXT:') ? gone.wallets.get(key.slice(4)) : undefined;
        if (again) state.wallets[label] = again;
    }
    state.rules = state.rules.filter((r) => !gone.accounts.has(r.accountId));
    for (const e of Object.values(state.recordEdits)) if (e.accountId && gone.accounts.has(e.accountId)) delete e.accountId;
    for (const [key, s] of Object.entries(state.suggestions)) if (gone.accounts.has(s.accountId)) delete state.suggestions[key];
}

export async function undoBatchWrites(orgId: string, batch: BatchRow) {
    const gone: UndoneCreations = { accounts: new Map(), wallets: new Map() };
    const out = { entries: 0, journals: 0, figures: 0, records: 0, accounts: 0, wallets: 0 };
    // Wallet entries (and their ledger journals).
    const touched = new Map<string, { date: string; wallet_id: string | null; account_type: string }>();
    for (;;) {
        const { data } = await supabase.from('cashbook_entries').select('id, date, account_type, wallet_id').eq('organization_id', orgId).like('external_reference', `${batch.id}|%`).limit(500);
        if (!data?.length) break;
        for (const e of data as any[]) {
            await ledgerService.removeForCashbookEntry(e.id, orgId);
            const k = `${e.account_type}|${e.wallet_id || ''}`;
            const t = touched.get(k);
            if (!t || e.date < t.date) touched.set(k, { date: e.date, wallet_id: e.wallet_id, account_type: e.account_type });
        }
        await supabase.from('cashbook_entries').delete().in('id', data.map((e: any) => e.id));
        out.entries += data.length;
        if (data.length < 500) break;
    }
    for (const t of touched.values()) await cashbookService.recalculateBalancesFrom(orgId, t.date, '1970-01-01T00:00:00Z', t.account_type, t.wallet_id || undefined);
    // Journals.
    const { data: heads } = await supabase.from('journal_entries').select('id').eq('organization_id', orgId).eq('source_type', 'IMPORT').like('reference_number', `${batch.id}-%`).range(0, 49999);
    const ids = (heads ?? []).map((h: any) => h.id);
    for (let i = 0; i < ids.length; i += 200) {
        await supabase.from('journal_lines').delete().in('journal_entry_id', ids.slice(i, i + 200));
        await supabase.from('journal_entries').delete().in('id', ids.slice(i, i + 200));
    }
    out.journals = ids.length;
    // Historical figures.
    const { count } = await supabase.from('historical_figures').delete({ count: 'exact' }).eq('organization_id', orgId).eq('batch_id', batch.id);
    out.figures = count ?? 0;
    // People and products.
    for (const r of batch.refs.records ?? []) { try { out.records += (await undoImport(orgId, r.batchId)).removed; } catch { /* already gone */ } }
    // Accounts and wallets it created, if nothing uses them now.
    for (const id of batch.refs.accounts ?? []) {
        const [{ count: lines }, { count: entries }] = await Promise.all([
            supabase.from('journal_lines').select('id', { count: 'exact', head: true }).eq('account_id', id),
            supabase.from('cashbook_entries').select('id', { count: 'exact', head: true }).eq('account_id', id),
        ]);
        if (lines || entries) continue;
        const { data: acct } = await supabase.from('accounts').select('type').eq('id', id).eq('organization_id', orgId).maybeSingle();
        if (acct && await deleteCreatedAccount(orgId, id)) { out.accounts++; gone.accounts.set(id, { type: (acct as any).type }); }
    }
    for (const id of batch.refs.wallets ?? []) {
        const { count: n } = await supabase.from('cashbook_entries').select('id', { count: 'exact', head: true }).eq('organization_id', orgId).eq('account_type', id);
        if (n) continue;
        const { data: w } = await supabase.from('external_wallets').select('name, provider_type').eq('id', id).eq('organization_id', orgId).maybeSingle();
        if (!w) continue;
        const { error } = await supabase.from('external_wallets').delete().eq('id', id).eq('organization_id', orgId);
        const kind = (w as any).provider_type === 'BANK' ? 'bank' : (w as any).provider_type === 'MOBILE_MONEY' ? 'mobile' : 'other';
        if (!error) { out.wallets++; gone.wallets.set(id, `NEW:${kind}:${(w as any).name}`); }
    }
    return { removed: out, gone };
}
