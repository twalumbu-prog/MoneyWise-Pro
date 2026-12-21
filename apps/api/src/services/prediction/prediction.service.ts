/**
 * Suggestions for captured transactions (SMS, WhatsApp, email), learned from each person's own choices.
 *
 * predictor.ts decides from history; aiReason.ts helps with the ones history can't settle; this file reads the data,
 * keeps the log of what was suggested and what was chosen (category_predictions), and turns an answer into something the
 * app can show and apply. If the log table is missing everything still works, only without the log and the AI cache.
 */
import { supabase } from '../../lib/supabase';
import { CODE_PASS_THROUGH } from '../walletAccount.service';
import { ownAccounts, transferOf } from '../ownTransfer.service';
import { DEBT_TAGS } from '../debts.service';
import { ledgerService } from '../ledger.service';
import { isCashWithdrawal } from '../momoCapture/parser';
import { predict, autoFileRecord, alwaysAsk, SUGGEST_AT, SURE_AT, type Answer, type Context, type OpenDebt, type Past, type Prediction, type Tx } from './predictor';
import { askAi, withAi, ASK_AI_BELOW, type AiPick, type Option } from './aiReason';

export interface SuggestedAnswer {
    answer: Answer; label: string; confidence: number;
    kind: 'ACCOUNT' | 'PASS_THROUGH' | 'TRANSFER' | 'LOAN';
    accountId: string | null; accountType: string | null; walletId: string | null; debtTag: string | null;
}
export interface Suggestion {
    captureId: string; entryId: string | null;
    /** Null when nothing is likely enough to suggest; `options` may still hold a few to choose from. */
    best: SuggestedAnswer | null; options: SuggestedAnswer[];
    reason: string; source: Prediction['source']; sure: boolean;
}

interface Person {
    orgId: string; userId: string | null; ctx: Context; options: Option[]; names: Map<Answer, SuggestedAnswer>;
    history: Past[]; movements: Tx[]; captures: any[]; answers: Map<string, Answer>; log: Map<string, any>; logged: boolean;
}

const HISTORY_LIMIT = 600;
const SUSPENSE = 'QB-SUSPENSE';
const AI_PER_REQUEST = 8;

async function inChunks(table: string, columns: string, column: string, ids: string[]): Promise<any[]> {
    const chunks = Array.from({ length: Math.ceil(ids.length / 150) }, (_, i) => ids.slice(i * 150, (i + 1) * 150));
    const read = await Promise.all(chunks.map((c) => supabase.from(table).select(columns).in(column, c)));
    const bad = read.find((r) => r.error);
    if (bad?.error) throw new Error(`${table}: ${bad.error.message}`);
    return read.flatMap((r) => (r.data ?? []) as any[]);
}

export const toTx = (c: any): Tx => ({
    id: String(c.id), at: Date.parse(c.occurred_at), direction: c.direction === 'IN' ? 'IN' : 'OUT', amount: Number(c.amount) || 0,
    counterparty: c.counterparty ?? null, text: c.raw_text ?? null, withdrawal: isCashWithdrawal(c.raw_text, c.direction),
});

/** What an entry is classified as, or null when it isn't yet. `other` is the account on the far side of a transfer. */
export function answerOf(entry: any, accounts: Map<string, any>, marker: any, other: string | null): Answer | null {
    if (!entry) return null;
    if (entry.debt_tag) return `loan:${entry.debt_tag}`;
    if (marker) return other ? `xfer:${other}` : null;
    const a = entry.account_id ? accounts.get(entry.account_id) : null;
    if (!a || a.code === SUSPENSE) return null;
    return a.code === CODE_PASS_THROUGH ? 'pass' : `acct:${a.id}`;
}

/** Loans still open: what was lent or borrowed less what has been paid back. */
async function loadOpenDebts(orgId: string): Promise<OpenDebt[]> {
    const { data: debts, error } = await supabase.from('debts').select('id, side, counterparty_name').eq('organization_id', orgId).limit(500);
    if (error) throw new Error(error.message);
    if (!debts?.length) return [];
    const entries = await inChunks('cashbook_entries', 'debt_id, debt_tag, debit, credit', 'debt_id', debts.map((d: any) => d.id));
    return openDebtsFrom(debts as any[], entries);
}

export function openDebtsFrom(debts: { id: string; side: string; counterparty_name: string }[], entries: { debt_id: string; debt_tag: string | null; debit: unknown; credit: unknown }[]): OpenDebt[] {
    return debts.map((d) => ({
        side: d.side === 'OWE' ? 'OWE' as const : 'OWED' as const, name: d.counterparty_name,
        owed: entries.filter((e) => e.debt_id === d.id).reduce((s, e) => s + (/^(REPAID|REPAYMENT_RECEIVED|REIMBURSEMENT_RECEIVED)$/.test(e.debt_tag ?? '') ? -1 : 1) * (Number(e.debit) || Number(e.credit) || 0), 0),
    })).filter((d) => d.owed > 0.5);
}

async function loadPerson(orgId: string, userId: string | null): Promise<Person> {
    const [caps, chats, accounts, wallets, user, org, log] = await Promise.all([
        supabase.from('momo_captures').select('id, user_id, direction, amount, counterparty, raw_text, occurred_at, created_at, updated_at, status, cashbook_entry_id, matched_entry_id')
            .eq('organization_id', orgId).neq('status', 'DISMISSED').order('occurred_at', { ascending: false }).limit(HISTORY_LIMIT),
        supabase.from('transaction_captures').select('id, created_by, reviewed_by, direction, zmw_amount, counterparty_name, counterparty_phone, evidence_summary, occurred_at, status, cashbook_entry_id')
            .eq('organization_id', orgId).is('momo_capture_id', null).not('cashbook_entry_id', 'is', null).order('occurred_at', { ascending: false }).limit(HISTORY_LIMIT),
        supabase.from('accounts').select('id, code, name, type, is_active, description').eq('organization_id', orgId),
        ownAccounts(orgId),
        userId ? supabase.from('users').select('name').eq('id', userId).maybeSingle() : Promise.resolve({ data: null }),
        supabase.from('organizations').select('is_personal').eq('id', orgId).maybeSingle(),
        supabase.from('category_predictions').select('*').eq('organization_id', orgId).order('created_at', { ascending: false }).limit(1000),
    ]);
    if (caps.error) throw new Error(caps.error.message);
    if (accounts.error) throw new Error(accounts.error.message);
    const captures = [
        ...(caps.data ?? []),
        ...((chats.data ?? []) as any[]).map((c) => ({
            id: c.id, user_id: c.reviewed_by ?? c.created_by, direction: c.direction, amount: c.zmw_amount, occurred_at: c.occurred_at, status: 'POSTED',
            counterparty: [c.counterparty_phone, c.counterparty_name].filter(Boolean).join(' '), raw_text: c.evidence_summary, cashbook_entry_id: c.cashbook_entry_id,
        })),
    ] as any[];

    const entryIds = captures.map((c) => c.cashbook_entry_id).filter(Boolean);
    const [entryRows, markerRows, swept] = await Promise.all([
        inChunks('cashbook_entries', 'id, account_id, status, debt_tag, entry_type, debit, credit', 'id', entryIds),
        inChunks('app_settings', 'key, value', 'key', entryIds.map((id) => `xfer:${id}`)),
        inChunks('categorization_sweep_log', 'entry_id, to_account_id, status', 'entry_id', entryIds).catch(() => [] as any[]),
    ]);
    const moved = new Map(swept.filter((s) => s.status === 'APPLIED').map((s) => [s.entry_id, `acct:${s.to_account_id}`]));
    const entries = new Map(entryRows.map((e) => [e.id, e]));
    const markers = new Map(markerRows.map((m) => [String(m.key).slice(5), m.value]));
    const partners = new Map((await inChunks('cashbook_entries', 'id, account_type, wallet_id', 'id', [...markers.values()].map((m: any) => m?.partnerId).filter(Boolean)))
        .map((e) => [e.id, e.account_type === 'MONEYWISE_WALLET' ? (e.wallet_id ?? wallets.find((w) => w.isMain)?.id ?? null) : e.account_type]));

    const chart = ((accounts.data ?? []) as any[]).filter((a) => a.code !== SUSPENSE);
    const byId = new Map(((accounts.data ?? []) as any[]).map((a) => [a.id, a]));
    const answers = new Map<string, Answer>();
    for (const c of captures) {
        const e = entries.get(c.cashbook_entry_id);
        const m: any = markers.get(c.cashbook_entry_id);
        const a = answerOf(e, byId, m, m?.partnerId ? partners.get(m.partnerId) ?? null : null);
        if (a) answers.set(c.id, a);
        c.entry = e ?? null;
        c.isTransfer = !!m;
    }

    // Filed without asking and never touched since is not something the person chose, so it teaches nothing.
    const logRows = new Map(((log.data ?? []) as any[]).map((r) => [r.subject_id, r]));
    const history: Past[] = [];
    for (const c of captures) {
        const answer = answers.get(c.id);
        const row = logRows.get(c.id);
        if (!answer || (row?.auto_filed && row.answer === answer)) continue;
        if (moved.get(c.cashbook_entry_id) === answer) continue;      // the nightly sweep's choice, not theirs
        // Before the log existed, a category given within seconds of the message arriving was most likely a guess booked
        // automatically: weak evidence, and never enough to file on.
        const guessed = !row && !c.isTransfer && !c.entry?.debt_tag && c.entry?.status === 'ACCOUNTED' && Date.parse(c.updated_at) - Date.parse(c.created_at) < 20_000;
        history.push({ ...toTx(c), answer, weight: guessed ? 0.3 : !userId || c.user_id === userId ? 1 : 0.4 });
    }

    const personal = (org.data as any)?.is_personal === true;
    const openDebts = personal ? await loadOpenDebts(orgId).catch((e: any) => { console.error('[Prediction] open loans not read:', e?.message); return []; }) : [];
    const names = new Map<Answer, SuggestedAnswer>();
    const put = (x: Partial<SuggestedAnswer> & Pick<SuggestedAnswer, 'answer' | 'label' | 'kind'>) =>
        names.set(x.answer, { confidence: 0, accountId: null, accountType: null, walletId: null, debtTag: null, ...x });
    for (const a of chart) if (a.code !== CODE_PASS_THROUGH) put({ answer: `acct:${a.id}`, label: a.name, kind: 'ACCOUNT', accountId: a.id, accountType: a.type });
    put({ answer: 'pass', label: 'Passing through', kind: 'PASS_THROUGH' });
    for (const w of wallets) put({ answer: `xfer:${w.id}`, label: `Transfer · ${w.name}`, kind: 'TRANSFER', walletId: w.id });
    if (personal) for (const t of DEBT_TAGS) put({ answer: `loan:${t.key}`, label: t.label, kind: 'LOAN', debtTag: t.key });

    const options: Option[] = [
        ...chart.filter((a) => a.is_active !== false && (a.type === 'INCOME' || a.type === 'EXPENSE')).map((a) => ({ answer: `acct:${a.id}`, label: a.name, hint: a.description })),
        { answer: 'pass', label: 'Passing through', hint: 'money held for someone else and paid on' },
        ...wallets.map((w) => ({ answer: `xfer:${w.id}`, label: `Transfer with own account ${w.name}` })),
        ...(personal ? DEBT_TAGS.map((t) => ({ answer: `loan:${t.key}`, label: t.label, hint: t.hint })) : []),
    ];
    return {
        orgId, userId, ctx: { chart, openDebts, ownName: (user.data as any)?.name ?? null }, options, names, history, captures, answers,
        movements: captures.map(toTx), log: logRows, logged: !log.error,
    };
}

/** Only the options that make sense for money going this way. */
export function optionsFor(p: { options: Option[]; ctx: Context }, tx: Tx): Option[] {
    const type = new Map(p.ctx.chart.map((a) => [`acct:${a.id}`, a.type]));
    const inTags = new Set(DEBT_TAGS.filter((t) => t.flow === 'IN').map((t) => `loan:${t.key}`));
    return p.options.filter((o) => o.answer.startsWith('acct:') ? type.get(o.answer) === (tx.direction === 'IN' ? 'INCOME' : 'EXPENSE')
        : o.answer.startsWith('loan:') ? inTags.has(o.answer) === (tx.direction === 'IN') : true);
}

const view = (p: Person, c: any, pred: Prediction): Suggestion => {
    const named = (a: { answer: Answer; confidence: number }) => { const n = p.names.get(a.answer); return n ? { ...n, confidence: Math.round(a.confidence * 100) / 100 } : null; };
    const first = pred.answer ? named({ answer: pred.answer, confidence: pred.confidence }) : null;
    const rest = pred.alternatives.map(named).filter((x): x is SuggestedAnswer => !!x);
    const likely = !!first && pred.confidence >= SUGGEST_AT;
    return {
        captureId: c.id, entryId: c.cashbook_entry_id ?? null, best: likely ? first : null, options: likely ? rest : [first, ...rest].filter((x): x is SuggestedAnswer => !!x).slice(0, 3),
        reason: likely ? pred.reason : 'Not sure about this one', source: pred.source, sure: likely && pred.confidence >= SURE_AT && !alwaysAsk(pred.answer!, p.ctx.chart),
    };
};

const logRow = (p: Person, c: any, pred: Prediction, extra: Record<string, unknown> = {}) => ({
    subject_id: c.id, organization_id: p.orgId, user_id: c.user_id ?? p.userId, entry_id: c.cashbook_entry_id ?? null, answer: pred.answer,
    confidence: Math.round(pred.confidence * 1000) / 1000, source: pred.source, reason: pred.reason.slice(0, 200), updated_at: new Date().toISOString(), ...extra,
});

/** Fills in what the person chose for suggestions they have since decided on. */
async function settleLog(p: Person) {
    if (!p.logged) return;
    const now = new Date().toISOString();
    for (const row of p.log.values()) {
        const chosen = p.answers.get(row.subject_id);
        if (!chosen || row.chosen_answer === chosen || (row.auto_filed && chosen === row.answer && !row.chosen_answer)) continue;
        await supabase.from('category_predictions').update({ chosen_answer: chosen, chosen_at: now, updated_at: now }).eq('subject_id', row.subject_id);
    }
}

const needsAnswer = (p: Person, c: any) => {
    if (p.answers.has(c.id) || c.isTransfer) return false;
    if (c.status === 'PENDING') return true;
    // Neutralised rows (both sides zero) are not money.
    return c.status === 'POSTED' && !!c.entry && ['INFLOW', 'EXPENSE'].includes(c.entry.entry_type) && (Number(c.entry.debit) > 0 || Number(c.entry.credit) > 0);
};

/**
 * Suggestions for everything this person still has to classify, booked or waiting. The AI is asked about a few at a time
 * (newest first) and its answers are kept, so opening the list again costs nothing.
 */
export async function suggestions(userId: string, orgId: string, opts: { ai?: boolean } = {}): Promise<Suggestion[]> {
    const p = await loadPerson(orgId, userId);
    await settleLog(p).catch((e) => console.error('[Prediction] settling the log failed:', e?.message));
    const todo = p.captures.filter((c) => c.user_id === userId && needsAnswer(p, c));
    const local = new Map(todo.map((c) => [c.id, predict(toTx(c), p.history, p.movements, p.ctx)]));
    const answers = new Map<string, AiPick | null>();
    if (opts.ai !== false) {
        const wants = todo.filter((c) => {
            const pred = local.get(c.id)!;
            if (p.log.get(c.id)?.ai) { answers.set(c.id, p.log.get(c.id).ai); return false; }
            return pred.confidence < ASK_AI_BELOW && !toTx(c).withdrawal && !/^This looks like a reversal/.test(pred.reason);
        }).slice(0, AI_PER_REQUEST);
        await Promise.all(wants.map(async (c) => { answers.set(c.id, await askAi(toTx(c), optionsFor(p, toTx(c)), p.history)); }));
    }
    const out: Suggestion[] = [], rows: any[] = [];
    for (const c of todo) {
        const ai = answers.get(c.id) ?? null;
        // A kept AI answer may name an account that has since been switched off.
        const fits = ai && (!ai.answer || optionsFor(p, toTx(c)).some((o) => o.answer === ai.answer)) ? ai : null;
        const pred = withAi(local.get(c.id)!, fits, toTx(c));
        out.push(view(p, c, pred));
        rows.push(logRow(p, c, pred, { ai: ai ?? null }));
    }
    if (p.logged && rows.length) {
        const { error } = await supabase.from('category_predictions').upsert(rows, { onConflict: 'subject_id' });
        if (error) console.error('[Prediction] log failed:', error.message);
    }
    return out;
}

/** A newly arrived message (not booked yet): what to do with it, using history only so arrival stays quick. */
export async function forArrival(userId: string, orgId: string, capture: any): Promise<{ suggestion: Suggestion; autoFile: boolean; ready: boolean }> {
    const p = await loadPerson(orgId, userId);
    const pred = predict(toTx(capture), p.history, p.movements, p.ctx);
    const mine = p.history.filter((h) => h.weight === 1);
    const autoFile = pred.autoFile && p.logged && autoFileRecord(mine, p.movements, p.ctx).trusted;
    if (p.logged) {
        const { error } = await supabase.from('category_predictions').upsert([logRow(p, capture, pred)], { onConflict: 'subject_id' });
        if (error) console.error('[Prediction] log failed:', error.message);
    }
    // `ready` is false until the log table exists: without it an automatic choice can't be told from the person's own.
    return { suggestion: view(p, capture, pred), autoFile, ready: p.logged };
}

/**
 * A capture was booked without the person choosing the category. Records what it was filed as, so it is not later
 * mistaken for their own choice.
 */
export async function recordFiled(userId: string, orgId: string, captureId: string, entryId: string, accountId: string | null, reason: string) {
    const { data: a } = accountId ? await supabase.from('accounts').select('id, code').eq('id', accountId).maybeSingle() : { data: null };
    if (!a) return;
    const { error } = await supabase.from('category_predictions').upsert([{
        subject_id: captureId, organization_id: orgId, user_id: userId, entry_id: entryId, auto_filed: true, reason,
        answer: (a as any).code === CODE_PASS_THROUGH ? 'pass' : `acct:${(a as any).id}`, updated_at: new Date().toISOString(),
    }], { onConflict: 'subject_id' });
    if (error) console.error('[Prediction] recording an automatic category failed:', error.message);
}

/** A payment read from a chat or an email, which has its own review screen: the same prediction, before the AI. */
export async function forDraft(orgId: string, userId: string | null, d: { id: string; direction: string; amount: number; counterparty: string | null; text: string | null; occurredAt: string }): Promise<SuggestedAnswer & { reason: string } | null> {
    const p = await loadPerson(orgId, userId);
    const pred = predict(toTx({ ...d, raw_text: d.text, occurred_at: d.occurredAt }), p.history, p.movements, p.ctx);
    if (p.logged) await supabase.from('category_predictions').upsert([logRow(p, { id: d.id, user_id: userId }, pred)], { onConflict: 'subject_id' });
    const best = pred.answer && pred.confidence >= SUGGEST_AT ? p.names.get(pred.answer) : null;
    return best ? { ...best, confidence: pred.confidence, reason: pred.reason } : null;
}

/** Entries filed without asking, for showing why and offering an undo. */
export async function autoFiled(userId: string, orgId: string, entryId: string) {
    const { data } = await supabase.from('category_predictions').select('entry_id, subject_id, reason, answer, chosen_answer, undone_at')
        .eq('organization_id', orgId).eq('user_id', userId).eq('auto_filed', true).eq('entry_id', entryId).maybeSingle();
    return data && !data.undone_at && !data.chosen_answer ? { entryId, reason: data.reason as string } : null;
}

/** Puts an automatically filed transaction back to unclassified, for the person to choose. */
export async function undoAutoFiled(userId: string, orgId: string, entryId: string): Promise<{ undone: boolean }> {
    if (!(await autoFiled(userId, orgId, entryId)) || (await transferOf(entryId))) return { undone: false };
    const now = new Date().toISOString();
    const { data, error } = await supabase.from('cashbook_entries').update({ account_id: null, status: 'COMPLETED' })
        .eq('id', entryId).eq('organization_id', orgId).is('requisition_id', null).is('debt_id', null).select('id');
    if (error) throw new Error(error.message);
    if (!data?.length) return { undone: false };
    await ledgerService.repostForCashbookEntry(entryId);
    await supabase.from('category_predictions').update({ auto_filed: false, undone_at: now, updated_at: now }).eq('entry_id', entryId).eq('organization_id', orgId);
    return { undone: true };
}
