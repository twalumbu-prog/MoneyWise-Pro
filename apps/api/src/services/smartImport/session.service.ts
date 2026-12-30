import { createHash, randomUUID } from 'crypto';
import { supabase } from '../../lib/supabase';
import { memoryService } from '../ai/memory.service';
import type { Grid, GridSheet, ImportRecord, MovementRecord, Normalised, Op, OrgContext, SessionState } from './types';
import { initialState, upgradeState, applyOp, describeOp, OpError } from './state';
import { normalise, summarise } from './normalise';
import { loadContext } from './context';
import { aiLabelSheet, aiSuggestCategories, aiAssistant, readDocument, aiAvailable } from './ai';
import { createChosenAccounts, createChosenWallets, newBatchId, forgetUndone, postSome, undoBatchWrites, BatchRow } from './post';
import { clean, r2 } from './parse';
import { prepareGrid } from './prepare';
import { readLocally } from './readDocument';
import { balances as ledgerBalances } from '../accounting.service';

/**
 * Smart Import sessions: one uploaded file under review. The draft (grid + state + change log + chat) is saved on every
 * change, so the person can leave and come back. Anyone in the organisation may import (no approver, every plan).
 */

export class SmartImportError extends Error { constructor(m: string, public status = 400) { super(m); } }

const MAX_CELLS = 400_000, MAX_COLS = 80, MAX_ROWS = 25_000;
const KINDS_OF_FILE = ['xlsx', 'xls', 'csv', 'pdf', 'image', 'docx'] as const;

interface LogEntry { id: string; at: string; by: 'you' | 'assistant' | 'ai'; label: string; ops: Op[]; prev: SessionState }
interface ChatEntry { id: string; role: 'user' | 'assistant'; text: string; at: string; ops?: Op[]; label?: string | null; status?: 'proposed' | 'applied' | 'dismissed' }

interface SessionRow {
    id: string; organization_id: string; created_by: string | null; file_name: string; file_type: string; file_hash: string | null;
    hint: string | null; entry_point: string | null; status: string; grid: Grid; state: any; log: LogEntry[]; chat: ChatEntry[]; created_at: string; updated_at: string;
}

function cleanGrid(g: any): Grid {
    const given: any[] = Array.isArray(g?.sheets) ? g.sheets : [];
    // Never drop part of a file without a word: too much is refused, with what to do.
    if (given.length > 40) throw new SmartImportError(`That workbook has ${given.length} sheets. Import up to 40 at a time.`);
    for (const s of given) if (Array.isArray(s?.rows) && s.rows.length > MAX_ROWS) throw new SmartImportError(`“${clean(s.name)}” has ${s.rows.length.toLocaleString('en-US')} rows. Split it (by year, for example) and import up to ${MAX_ROWS.toLocaleString('en-US')} at a time.`);
    for (const s of given) if (Array.isArray(s?.rows) && s.rows.some((r: any) => Array.isArray(r) && r.slice(MAX_COLS).some((c: any) => String(c ?? '').trim()))) throw new SmartImportError(`“${clean(s.name)}” has more than ${MAX_COLS} columns. Remove the ones you don't need and try again.`);
    const sheets: GridSheet[] = given.map((s: any, i: number) => {
        let rows: string[][] = (Array.isArray(s?.rows) ? s.rows : []).slice(0, MAX_ROWS).map((r: any) => (Array.isArray(r) ? r.slice(0, MAX_COLS).map((c: any) => String(c ?? '').slice(0, 500)) : []));
        // Trailing empty rows and columns are noise from spreadsheet formatting.
        while (rows.length && !rows[rows.length - 1].some((c) => c.trim())) rows.pop();
        const width = Math.max(0, ...rows.map((r) => { let w = r.length; while (w && !String(r[w - 1]).trim()) w--; return w; }));
        rows = rows.map((r) => { const x = r.slice(0, width); while (x.length < width) x.push(''); return x; });
        return { name: clean(s?.name).slice(0, 60) || `Sheet ${i + 1}`, rows, ...(s?.hidden ? { hidden: true } : {}) };
    }).filter((s: GridSheet) => s.rows.length);
    const cells = sheets.reduce((n, s) => n + s.rows.length * (s.rows[0]?.length ?? 0), 0);
    if (cells > MAX_CELLS) throw new SmartImportError('That file is too big to review in one go. Split it (by year, for example) and import each part.');
    return prepareGrid({ sheets });
}

async function load(orgId: string, id: string): Promise<SessionRow> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new SmartImportError('Unknown import.', 404);
    const { data, error } = await supabase.from('import_sessions').select('*').eq('id', id).eq('organization_id', orgId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new SmartImportError('Unknown import.', 404);
    const row = data as SessionRow;
    row.state = upgradeState(row.state);
    return row;
}

async function save(row: SessionRow, patch: Partial<SessionRow>) {
    const { error } = await supabase.from('import_sessions').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', row.id);
    if (error) throw new Error(error.message);
    Object.assign(row, patch);
}

/** Two passes: a first read gives the file's dates, which decide which existing entries to load for duplicate checks. */
async function evaluate(orgId: string, row: SessionRow): Promise<{ n: Normalised; ctx: OrgContext }> {
    const bare: OrgContext = { accounts: [], wallets: [], existing: [], importedFingerprints: new Set() };
    const first = normalise(row.grid, row.state, bare);
    const [ctx, { data: batches }] = await Promise.all([
        loadContext(orgId, { from: first.summary.from, to: first.summary.to }),
        supabase.from('import_batches').select('id, record_keys').eq('session_id', row.id).is('undone_at', null),
    ]);
    const n = normalise(row.grid, row.state, ctx);
    // Records an earlier run of this file already posted (a partial import) are shown as imported and never posted again.
    const posted = new Map<string, string>();
    for (const b of batches ?? []) for (const k of ((b as any).record_keys ?? []) as string[]) posted.set(k, (b as any).id);
    if (posted.size) {
        for (const r of n.records) if (posted.has(r.key)) { r.status = 'imported'; r.reason = `Imported (${posted.get(r.key)})`; }
        n.issues = n.issues.filter((i) => !i.keys?.length || i.keys.some((k) => !posted.has(k)));
        n.summary = summarise(n.records);
    }
    return { n, ctx };
}

function view(row: SessionRow, n: Normalised, ctx: OrgContext, extra: Record<string, any> = {}) {
    return {
        session: { id: row.id, fileName: row.file_name, fileType: row.file_type, status: row.status, hint: row.hint, entryPoint: row.entry_point, createdAt: row.created_at, updatedAt: row.updated_at },
        grid: row.grid,
        state: row.state,
        normalised: n,
        log: (row.log ?? []).map(({ prev: _p, ...e }) => e),
        chat: row.chat ?? [],
        accounts: ctx.accounts,
        wallets: ctx.wallets,
        aiAvailable: aiAvailable(),
        ...extra,
    };
}

export interface CreateInput { fileName: string; fileType: string; sheets?: GridSheet[]; base64?: string; mime?: string; hint?: string | null; entryPoint?: string | null; defaultWallet?: string | null }

export async function createSession(orgId: string, userId: string, input: CreateInput) {
    const fileName = clean(input.fileName).slice(0, 200) || 'Imported file';
    const fileType = (KINDS_OF_FILE as readonly string[]).includes(input.fileType) ? input.fileType : 'xlsx';
    let grid: Grid;
    if (input.base64) {
        const mime = String(input.mime || (fileType === 'pdf' ? 'application/pdf' : 'image/jpeg'));
        const word = fileType === 'docx' || /wordprocessingml/.test(mime);
        if (!word && !/^(application\/pdf|image\/(png|jpe?g|webp|heic|heif))$/.test(mime)) throw new SmartImportError('Use a PDF or a photo (JPG or PNG), or an Excel, CSV or Word (.docx) file.');
        if (input.base64.length > 20_000_000) throw new SmartImportError('That document is too large. Try a smaller PDF or one page at a time.');
        // Word files and digital PDFs carry their own text: exact, free and quick. Only scans and photos need the AI reader.
        const local = word || mime === 'application/pdf' ? await readLocally(Buffer.from(input.base64, 'base64'), word ? 'docx' : 'pdf').catch((e) => { throw new SmartImportError(e.message); }) : null;
        grid = cleanGrid(local ?? await readDocument(input.base64, mime).catch((e) => { throw new SmartImportError(e.message); }));
    } else grid = cleanGrid({ sheets: input.sheets });
    if (!grid.sheets.length) throw new SmartImportError('The file looks empty.');

    const hash = createHash('sha256').update(JSON.stringify(grid)).digest('hex');
    const hint = input.hint ? clean(input.hint).slice(0, 300) : null;
    const state = initialState(grid, hint);
    // AI second reading of each sheet (in parallel, each falls back to the rules on its own).
    state.map.sheets = await Promise.all(state.map.sheets.map((m, i) => aiLabelSheet(grid.sheets[i], m, hint)));
    // Opened from a wallet: money columns that don't name a wallet are that wallet.
    if (input.defaultWallet && /^(CASH|BANK|AIRTEL_MONEY|EXT:[0-9a-f-]{36}|MW:[0-9a-f-]{36})$/i.test(input.defaultWallet)) {
        for (const m of state.map.sheets) { state.wallets[m.sheet.toLowerCase()] = input.defaultWallet; if (m.walletLabel) state.wallets[m.walletLabel.toLowerCase()] = input.defaultWallet; }
    }

    const { data: earlier } = await supabase.from('import_sessions').select('id, created_at, status').eq('organization_id', orgId).eq('file_hash', hash).in('status', ['IMPORTED', 'PARTIAL']).order('created_at', { ascending: false }).limit(1);
    const row = {
        id: randomUUID(), organization_id: orgId, created_by: userId, file_name: fileName, file_type: fileType, file_hash: hash, hint,
        entry_point: input.entryPoint ? clean(input.entryPoint).slice(0, 30) : null, status: 'DRAFT', grid, state, log: [], chat: [],
    };
    const { data, error } = await supabase.from('import_sessions').insert(row).select('*').single();
    if (error || !data) throw new Error(error?.message || 'Could not save the import');
    const saved = data as SessionRow; saved.state = upgradeState(saved.state);
    await suggestCategories(orgId, saved).catch((e) => console.warn('[SmartImport] suggestions failed:', e?.message));
    const { n, ctx } = await evaluate(orgId, saved);
    return view(saved, n, ctx, earlier?.[0] ? { importedBefore: { sessionId: earlier[0].id, at: earlier[0].created_at } } : {});
}

/** Memory first (how this business categorised the same words before), then the AI for the rest. Suggestions only. */
async function suggestCategories(orgId: string, row: SessionRow) {
    const { n, ctx } = await evaluate(orgId, row);
    const open = n.records.filter((r): r is MovementRecord => r.type === 'movement' && !r.opening && !r.accountId);
    if (!open.length) return;
    const descs = [...new Set(open.map((r) => r.description.toLowerCase()))].slice(0, 400);
    const suggestions: SessionState['suggestions'] = { ...row.state.suggestions };
    // Past entries with the same description that already had a category.
    const memory = new Map<string, string>();
    for (let i = 0; i < descs.length; i += 100) {
        const { data } = await supabase.from('cashbook_entries').select('description, account_id').eq('organization_id', orgId).not('account_id', 'is', null).in('description', open.filter((r) => descs.slice(i, i + 100).includes(r.description.toLowerCase())).map((r) => r.description)).limit(1000);
        for (const e of data ?? []) memory.set(String((e as any).description).toLowerCase(), (e as any).account_id);
    }
    const valid = new Set(ctx.accounts.map((a) => a.id));
    const rest: { description: string; direction: 'in' | 'out'; amount: number }[] = [];
    for (const d of descs) {
        const m = memory.get(d);
        if (m && valid.has(m)) { for (const r of open) if (r.description.toLowerCase() === d) suggestions[r.key] = { accountId: m, confidence: 0.9, by: 'memory' }; }
        else { const r = open.find((x) => x.description.toLowerCase() === d)!; rest.push({ description: r.description, direction: r.direction, amount: r.amount }); }
    }
    const ai = await aiSuggestCategories(rest, ctx.accounts);
    for (const r of open) { const s = ai.get(r.description.toLowerCase()); if (s && !suggestions[r.key]) suggestions[r.key] = { ...s, by: 'ai' }; }
    row.state = { ...row.state, suggestions };
    await save(row, { state: row.state });
}

export async function getSession(orgId: string, id: string) {
    const row = await load(orgId, id);
    const { n, ctx } = await evaluate(orgId, row);
    return view(row, n, ctx);
}

export async function listSessions(orgId: string) {
    const [{ data: sessions }, { data: batches }] = await Promise.all([
        supabase.from('import_sessions').select('id, file_name, file_type, status, entry_point, created_at, updated_at, created_by').eq('organization_id', orgId).neq('status', 'DISCARDED').order('updated_at', { ascending: false }).limit(100),
        supabase.from('import_batches').select('id, session_id, created_at, undone_at, summary').eq('organization_id', orgId).order('created_at', { ascending: false }).limit(200),
    ]);
    return { sessions: sessions ?? [], batches: batches ?? [] };
}

const namer = (ctx: OrgContext) => ({
    account: (id: string) => ctx.accounts.find((a) => a.id === id)?.name || (id.startsWith('new:') ? 'a new account' : 'an account'),
    wallet: (key: string) => ctx.wallets.find((w) => w.key === key)?.name || (key.startsWith('NEW:') ? `new wallet “${key.split(':').slice(2).join(':')}”` : key),
});

function editable(row: SessionRow) {
    if (row.status === 'IMPORTED') throw new SmartImportError('This file has been imported. Undo the import to change it.', 409);
    if (row.status === 'DISCARDED') throw new SmartImportError('This draft was discarded.', 409);
}

export async function applyChanges(orgId: string, id: string, ops: Op[], opts: { label?: string | null; by?: 'you' | 'assistant'; chatId?: string | null } = {}) {
    const row = await load(orgId, id);
    editable(row);
    if (!Array.isArray(ops) || !ops.length) throw new SmartImportError('Nothing to change.');
    if (ops.length > 500) throw new SmartImportError('Too many changes at once.');
    let state = row.state;
    try { for (const op of ops) state = applyOp(state, op); }
    catch (e: any) { if (e instanceof OpError) throw new SmartImportError(e.message); throw e; }
    const ctxForNames = await loadContext(orgId, { from: null, to: null });
    const label = opts.label || (ops.length === 1 ? describeOp(ops[0], namer(ctxForNames)) : `${describeOp(ops[0], namer(ctxForNames))} and ${ops.length - 1} more`);
    const log = [...(row.log ?? []), { id: randomUUID(), at: new Date().toISOString(), by: opts.by ?? 'you', label, ops, prev: row.state }].slice(-200);
    const chat = opts.chatId ? (row.chat ?? []).map((c) => (c.id === opts.chatId ? { ...c, status: 'applied' as const } : c)) : row.chat;
    await save(row, { state, log, chat });
    const { n, ctx } = await evaluate(orgId, row);
    return view(row, n, ctx);
}

/** Undo a change and every change after it (the state goes back to just before it). */
export async function undoChange(orgId: string, id: string, logId: string) {
    const row = await load(orgId, id);
    editable(row);
    const i = (row.log ?? []).findIndex((e) => e.id === logId);
    if (i < 0) throw new SmartImportError('That change is no longer in the list.', 404);
    const undone = row.log.length - i;
    await save(row, { state: upgradeState(row.log[i].prev as any), log: row.log.slice(0, i) });
    const { n, ctx } = await evaluate(orgId, row);
    return view(row, n, ctx, { undone });
}

export async function chat(orgId: string, id: string, message: string) {
    const row = await load(orgId, id);
    editable(row);
    const text = clean(message).slice(0, 2000);
    if (!text) throw new SmartImportError('Type a question or what you want changed.');
    const { n, ctx } = await evaluate(orgId, row);
    const history = (row.chat ?? []).map((c) => ({ role: c.role, text: c.text }));
    const ans = await aiAssistant(text, { grid: row.grid, state: row.state, summary: n.summary, issues: n.issues, accounts: ctx.accounts, wallets: ctx.wallets, history });
    const now = new Date().toISOString();
    const chatLog: ChatEntry[] = [...(row.chat ?? []),
        { id: randomUUID(), role: 'user' as const, text, at: now },
        { id: randomUUID(), role: 'assistant' as const, text: ans.reply, at: now, ...(ans.ops.length ? { ops: ans.ops, label: ans.label, status: 'proposed' as const } : {}) },
    ].slice(-100);
    await save(row, { chat: chatLog });
    return view(row, n, ctx);
}

export async function dismissProposal(orgId: string, id: string, chatId: string) {
    const row = await load(orgId, id);
    await save(row, { chat: (row.chat ?? []).map((c) => (c.id === chatId ? { ...c, status: 'dismissed' as const } : c)) });
    const { n, ctx } = await evaluate(orgId, row);
    return view(row, n, ctx);
}

export async function refreshSuggestions(orgId: string, id: string) {
    const row = await load(orgId, id);
    editable(row);
    await suggestCategories(orgId, row);
    const { n, ctx } = await evaluate(orgId, row);
    return view(row, n, ctx);
}

export async function discard(orgId: string, id: string) {
    const row = await load(orgId, id);
    if (row.status === 'IMPORTED' || row.status === 'PARTIAL') throw new SmartImportError('Undo the import first, then discard the draft.', 409);
    await save(row, { status: 'DISCARDED' });
    return { ok: true };
}

/**
 * Posts the ready records. mode "all" refuses while anything is left to check; "ready" imports what is ready and keeps the
 * rest in the draft (a partial import, whole entries / whole periods only). Resumable: call again with the batch id until done.
 */
export async function commit(orgId: string, userId: string, id: string, opts: { mode: 'all' | 'ready'; batchId?: string | null }) {
    const row = await load(orgId, id);
    editable(row);
    let batch: BatchRow;
    if (opts.batchId) {
        const { data } = await supabase.from('import_batches').select('*').eq('id', opts.batchId).eq('session_id', row.id).maybeSingle();
        if (!data || (data as any).undone_at) throw new SmartImportError('That import run is no longer open.', 409);
        batch = data as BatchRow;
        if ((batch.summary as any)?.posted !== undefined) throw new SmartImportError('That import run has finished.', 409);
    } else {
        let { n } = await evaluate(orgId, row);
        if (!n.summary.ready) throw new SmartImportError('Nothing is ready to import yet.');
        if (opts.mode === 'all' && n.summary.check) throw new SmartImportError(`${n.summary.check} row${n.summary.check === 1 ? ' needs' : 's need'} checking first, or import only what is ready.`);
        const { data, error } = await supabase.from('import_batches').insert({ id: newBatchId(), session_id: row.id, organization_id: orgId, created_by: userId, refs: {}, record_keys: [], summary: {} }).select('*').single();
        if (error || !data) throw new Error(error?.message || 'Could not start the import');
        batch = data as BatchRow;
        void n;
    }

    // Accounts and wallets the person chose to create are made first; the state then points at them.
    const pre = await evaluate(orgId, row);
    const a = await createChosenAccounts(orgId, row.state, pre.n.records, batch);
    const w = await createChosenWallets(orgId, row.state, batch);
    if (a || w) { await save(row, { state: row.state }); await supabase.from('import_batches').update({ refs: batch.refs }).eq('id', batch.id); }
    const { n, ctx } = a || w ? await evaluate(orgId, row) : pre;

    const { posted, left } = await postSome(orgId, userId, row.state, n.records, ctx, batch);
    if (left > 0) return { done: false, batchId: batch.id, posted, left };

    // Finished: the tie-out the person saw, kept with the batch, and the session's new status.
    const done = new Set(batch.record_keys);
    const mine = n.records.filter((r) => done.has(r.key));
    // (Records this run posted were 'ready' when posting began; evaluate() reports them as 'imported' from now on.)
    const remaining = n.records.filter((r) => r.status === 'check').length;
    const summary = {
        fileName: row.file_name, posted: mine.length,
        byType: mine.reduce<Record<string, number>>((m, r) => { m[r.type] = (m[r.type] ?? 0) + 1; return m; }, {}),
        moneyIn: n.summary.moneyIn, moneyOut: n.summary.moneyOut, from: n.summary.from, to: n.summary.to,
        leftOut: n.summary.leftOut + n.summary.duplicates + n.summary.alreadyRecorded, toCheck: remaining,
        includedAlreadyRecorded: row.state.includeAlreadyRecorded, openingNotes: batch.refs.openingNotes ?? [],
    };
    await supabase.from('import_batches').update({ summary }).eq('id', batch.id);
    await save(row, { status: remaining ? 'PARTIAL' : 'IMPORTED' });
    await learn(orgId, row.state, mine).catch(() => undefined);
    return { done: true, batchId: batch.id, posted, left: 0, summary };
}

/** Categories the person chose (by hand or with a rule) teach the categoriser, as a confirm in the app does. */
async function learn(orgId: string, state: SessionState, posted: ImportRecord[]) {
    const seen = new Set<string>();
    for (const r of posted) {
        if (r.type !== 'movement' || !r.accountId || r.opening) continue;
        const chosen = state.recordEdits[r.key]?.accountId || state.rules.some((x) => r.description.toLowerCase().includes(x.match.toLowerCase()));
        if (!chosen) continue;
        const k = r.description.toLowerCase();
        if (seen.has(k) || seen.size >= 40) continue;
        seen.add(k);
        await memoryService.learn({ organizationId: orgId, description: r.description, accountId: r.accountId, authoritative: true, source: 'smart_import' });
    }
}

export async function undoImport(orgId: string, userId: string, batchId: string) {
    if (!/^SI-[0-9a-f]{8}$/.test(batchId)) throw new SmartImportError('Unknown import.', 404);
    const { data } = await supabase.from('import_batches').select('*').eq('id', batchId).eq('organization_id', orgId).maybeSingle();
    if (!data) throw new SmartImportError('Unknown import.', 404);
    const batch = data as BatchRow;
    if (batch.undone_at) throw new SmartImportError('That import was already undone.', 409);
    const { removed, gone } = await undoBatchWrites(orgId, batch);
    if (gone.accounts.size || gone.wallets.size) {
        const row = await load(orgId, batch.session_id);
        forgetUndone(row.state, gone);
        await save(row, { state: row.state });
    }
    await supabase.from('import_batches').update({ undone_at: new Date().toISOString(), undone_by: userId }).eq('id', batchId);
    const { data: others } = await supabase.from('import_batches').select('id').eq('session_id', batch.session_id).is('undone_at', null).limit(1);
    // Another run of the same file may still stand: then it is partly imported, and what was undone can be imported again.
    await supabase.from('import_sessions').update({ status: others?.length ? 'PARTIAL' : 'DRAFT', updated_at: new Date().toISOString() }).eq('id', batch.session_id);
    return { removed, sessionId: batch.session_id };
}

/** Historical figures for reports, net worth and Grow. */
export async function listFigures(orgId: string, opts: { from?: string | null; to?: string | null } = {}) {
    let q = supabase.from('historical_figures').select('id, account_id, source_account, account_type, kind, period_start, period_end, amount, batch_id').eq('organization_id', orgId).order('period_end');
    if (opts.from) q = q.gte('period_end', opts.from);
    if (opts.to) q = q.lte('period_end', opts.to);
    const { data, error } = await q.range(0, 9999);
    if (error) throw new Error(error.message);
    return data ?? [];
}

/**
 * Historical figures grouped by period for reports, net worth and Grow, with totals (net profit; assets − liabilities = net
 * worth). Where the books themselves also cover a period (real transactions imported later), each line carries the books'
 * figure too, so the statement figure becomes a check instead of the source.
 */
export async function figuresSummary(orgId: string) {
    const rows = await listFigures(orgId);
    const groups = new Map<string, { kind: 'BALANCE' | 'PERIOD_TOTAL'; start: string | null; end: string; lines: { account: string; accountId: string | null; type: string; amount: number; books: number | null }[] }>();
    for (const f of rows as any[]) {
        const k = `${f.kind}|${f.period_start || ''}|${f.period_end}`;
        type G = typeof groups extends Map<string, infer V> ? V : never;
        const g: G = groups.get(k) ?? { kind: f.kind, start: f.period_start, end: f.period_end, lines: [] };
        g.lines.push({ account: f.source_account, accountId: f.account_id, type: f.account_type, amount: Number(f.amount), books: null });
        groups.set(k, g);
    }
    const out: any[] = [];
    for (const g of [...groups.values()].sort((a, b) => a.end.localeCompare(b.end))) {
        // The books' own figure for the same period, when the ledger has anything in it.
        try {
            const bal = await ledgerBalances(orgId, g.kind === 'PERIOD_TOTAL' ? g.start : null, g.end);
            if (bal.size) for (const l of g.lines) {
                if (!l.accountId) continue;
                const b = bal.get(l.accountId);
                if (!b) continue;
                const debitNormal = l.type === 'ASSET' || l.type === 'EXPENSE';
                l.books = r2(debitNormal ? b.debit - b.credit : b.credit - b.debit);
            }
        } catch { /* the ledger report isn't available for this organisation: figures only */ }
        const sum = (t: string) => r2(g.lines.filter((l) => l.type === t).reduce((s, l) => s + l.amount, 0));
        const totals = g.kind === 'PERIOD_TOTAL'
            ? { income: sum('INCOME'), expense: sum('EXPENSE'), netProfit: r2(sum('INCOME') - sum('EXPENSE')) }
            : { assets: sum('ASSET'), liabilities: sum('LIABILITY'), equity: sum('EQUITY'), netWorth: r2(sum('ASSET') - sum('LIABILITY')) };
        const compared = g.lines.filter((l) => l.books !== null);
        out.push({ ...g, totals, check: compared.length ? { lines: compared.length, differences: compared.filter((l) => Math.abs((l.books ?? 0) - l.amount) >= 0.01).length } : null });
    }
    return out;
}
