import { openRouterComplete, firstJsonObject, ocrModelChain } from '../ai/ai.provider';
import { getAIModelSettings } from '../ai/ai.settings.service';
import type { ColumnRole, Grid, GridSheet, Issue, Op, RowRole, SessionState, SheetKind, SheetMap, Summary } from './types';
import { applyOp } from './state';
import { clean } from './parse';

/**
 * The AI's part in Smart Import. It is only ever asked to LABEL (what a row or column is, which account a description
 * belongs to) or to PROPOSE changes the person then applies. It never types an amount into the books: amounts are always
 * read from the cells by normalise.ts. Every call has a timeout and a rules-only fallback, so imports work without AI.
 */

const COLUMN_ROLES: ColumnRole[] = ['date', 'description', 'reference', 'amount_in', 'amount_out', 'amount', 'debit', 'credit', 'balance', 'account', 'account_code', 'account_type', 'category', 'period_amount', 'party', 'name', 'phone', 'email', 'address', 'tax_id', 'price', 'cost', 'quantity', 'sku', 'unit', 'wallet', 'direction', 'status', 'fee', 'owed', 'period', 'note', 'ignore'];
const ROW_ROLES: RowRole[] = ['data', 'title', 'blank', 'header', 'section', 'opening', 'closing', 'subtotal', 'total', 'note', 'ignore'];
const KINDS: SheetKind[] = ['money_movements', 'balances', 'period_totals', 'journals', 'parties', 'products', 'ignore'];
const letter = (c: number) => (c < 26 ? String.fromCharCode(65 + c) : String.fromCharCode(64 + Math.floor(c / 26)) + String.fromCharCode(65 + (c % 26)));
const colIndex = (l: string) => { const s = l.toUpperCase().replace(/[^A-Z]/g, ''); let n = 0; for (const ch of s) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

export const aiAvailable = () => !!process.env.OPENROUTER_API_KEY;

/** A compact, numbered view of the top of a sheet, as the model sees it. */
function sample(sheet: GridSheet, maxRows = 45): string {
    const width = Math.min(14, Math.max(0, ...sheet.rows.slice(0, maxRows).map((r) => r.length)));
    const lines = [`     | ${Array.from({ length: width }, (_, c) => letter(c)).join(' | ')}`];
    sheet.rows.slice(0, maxRows).forEach((r, i) => lines.push(`${String(i + 1).padStart(4)} | ${Array.from({ length: width }, (_, c) => clean(r[c]).slice(0, 28)).join(' | ')}`));
    if (sheet.rows.length > maxRows) lines.push(`… ${sheet.rows.length - maxRows} more rows`);
    return lines.join('\n');
}

const MAP_SYSTEM = `You label spreadsheets that small businesses in Zambia keep by hand or export from other software, so they can be imported into accounting software.
You never change or compute numbers. You only say what each row and column IS.
Reply with one JSON object only.`;

/**
 * Asks the model to check and correct the rules' reading of one sheet. Returns the corrected map (by: 'ai'), or the rules' map
 * when the AI is unavailable, slow or says something invalid.
 */
export async function aiLabelSheet(sheet: GridSheet, rules: SheetMap, hint?: string | null): Promise<SheetMap> {
    if (!aiAvailable() || !sheet.rows.length) return rules;
    const current = {
        kind: rules.kind, year: rules.year, dateOrder: rules.dateOrder, headerRow: rules.headerRow === null ? null : rules.headerRow + 1,
        columns: Object.fromEntries(Object.entries(rules.columns).map(([c, m]) => [letter(+c), { role: m.role, ...(m.wallet ? { wallet: m.wallet.replace(/^\?/, '') } : {}) }])),
        rows: Object.fromEntries(Object.entries(rules.rows).filter(([, r]) => !['blank', 'data'].includes(r)).map(([r, role]) => [String(+r + 1), role])),
        partyKind: rules.partyKind ?? null,
    };
    const prompt = `Sheet "${sheet.name}"${hint ? ` (the person says: "${hint.slice(0, 200)}")` : ''}. Row numbers on the left, column letters on top:

${sample(sheet)}

A first reading by simple rules:
${JSON.stringify(current)}

Check it and return the corrected reading as JSON with the same keys:
- kind: one of ${KINDS.join(', ')}. money_movements = cash book, bank/mobile-money statement, list of sales or expenses with dates. balances = trial balance or balance sheet (one or more dates). period_totals = profit and loss / income statement totals for periods. journals = journal or ledger export with entry numbers and account per line. parties = customers/suppliers/staff. products = products or price list.
- year: the year the dates belong to when they lack one (from the title), else null.
- dateOrder: dmy, mdy or ymd.
- headerRow: the row number of the column names, or null.
- columns: for every used column letter, {"role": one of ${COLUMN_ROLES.join(', ')}}. For money columns (amount_in, amount_out, amount) add "wallet": the money place the column is about when its heading says so (e.g. "Cash", "Airtel", "Zanaco"), else omit. A column that says which wallet each row used ("Paid by: Cash/Airtel") is role "wallet". direction = a column that says In/Out or Income/Expense for each row; status = Paid/Failed/Pending; fee = a charge on top of the amount; owed = still unpaid; period = the month or year each ROW is about. A total across the row that repeats the other columns is "ignore", and so are budget and variance columns. For balances / P&L with one column per year or month use "period_amount" and add "period": {"start":"YYYY-MM-DD" or null,"end":"YYYY-MM-DD"}.
- rows: only rows that are NOT ordinary data rows, as {"row number": role}, role one of ${ROW_ROLES.join(', ')}. section = a heading such as a month name or "Current assets"; opening = opening balance / b/f; closing = closing balance / c/f; subtotal = a total of the block above; total = grand total.
- partyKind: customers, suppliers or employees when kind is parties.
- confidence: 0 to 1, how sure you are of the whole reading.`;
    try {
        const raw = await openRouterComplete(prompt, { system: MAP_SYSTEM, jsonObject: true, timeoutMs: 25_000 });
        const j = JSON.parse(firstJsonObject(raw));
        return mergeAiMap(rules, j, sheet);
    } catch (e: any) {
        console.warn(`[SmartImport] AI labelling skipped for "${sheet.name}": ${e?.message}`);
        return rules;
    }
}

/** Takes only the valid parts of the model's answer; anything it got wrong falls back to the rules' reading. */
export function mergeAiMap(rules: SheetMap, j: any, sheet: GridSheet): SheetMap {
    const out: SheetMap = JSON.parse(JSON.stringify(rules));
    if (KINDS.includes(j?.kind)) out.kind = j.kind;
    if (Number.isInteger(j?.year) && j.year > 1980 && j.year < 2100) out.year = j.year;
    if (['dmy', 'mdy', 'ymd'].includes(j?.dateOrder)) out.dateOrder = j.dateOrder;
    if (j?.headerRow === null || (Number.isInteger(j?.headerRow) && j.headerRow >= 1 && j.headerRow <= sheet.rows.length)) {
        out.headerRow = j.headerRow === null ? null : j.headerRow - 1;
    }
    if (j?.columns && typeof j.columns === 'object') {
        for (const [l, v] of Object.entries<any>(j.columns)) {
            const c = colIndex(l);
            if (c < 0 || c > 200 || !COLUMN_ROLES.includes(v?.role)) continue;
            const prev = out.columns[String(c)] ?? {};
            out.columns[String(c)] = {
                ...prev, role: v.role,
                wallet: typeof v.wallet === 'string' && v.wallet.trim() ? `?${v.wallet.trim().slice(0, 40)}` : (['amount', 'amount_in', 'amount_out'].includes(v.role) ? prev.wallet ?? null : null),
                period: v.role === 'period_amount' && /^\d{4}-\d{2}-\d{2}$/.test(v?.period?.end) ? { start: /^\d{4}-\d{2}-\d{2}$/.test(v.period.start) ? v.period.start : null, end: v.period.end } : prev.period ?? null,
            };
        }
    }
    if (j?.rows && typeof j.rows === 'object') {
        const rows: Record<string, RowRole> = {};
        for (const [r, role] of Object.entries<any>(j.rows)) { const i = +r - 1; if (Number.isInteger(i) && i >= 0 && i < sheet.rows.length && ROW_ROLES.includes(role)) rows[String(i)] = role; }
        // Rows the model didn't mention keep the rules' label when it was a structural one it may have skipped (blank rows).
        for (const [r, role] of Object.entries(out.rows)) if (role === 'blank' && !(r in rows)) rows[r] = role;
        if (out.headerRow !== null) rows[String(out.headerRow)] = 'header';
        out.rows = rows;
    }
    if (['customers', 'suppliers', 'employees'].includes(j?.partyKind)) out.partyKind = j.partyKind;
    out.use = out.kind !== 'ignore';
    out.by = 'ai';
    out.confidence = typeof j?.confidence === 'number' ? Math.max(0, Math.min(1, j.confidence)) : Math.max(out.confidence, 0.8);
    return out;
}

/**
 * Category suggestions for descriptions the rules and memory couldn't place. One call per 40 distinct descriptions.
 * Returns description (lower-case) → { accountId, confidence }.
 */
export async function aiSuggestCategories(items: { description: string; direction: 'in' | 'out'; amount: number }[], accounts: { id: string; name: string; type: string }[]): Promise<Map<string, { accountId: string; confidence: number }>> {
    const out = new Map<string, { accountId: string; confidence: number }>();
    if (!aiAvailable() || !items.length) return out;
    const usable = accounts.filter((a) => ['INCOME', 'EXPENSE', 'EQUITY', 'LIABILITY', 'ASSET'].includes(a.type));
    const list = usable.map((a, i) => `${i + 1}. ${a.name} (${a.type.toLowerCase()})`).join('\n');
    for (let i = 0; i < Math.min(items.length, 200); i += 40) {
        const batch = items.slice(i, i + 40);
        const prompt = `Accounts:\n${list}\n\nFor each transaction choose the account it belongs to. Money in is usually income (or a loan / capital put in), money out usually an expense (or drawings / an asset bought / a loan repaid).\n${batch.map((b, k) => `${k + 1}. [${b.direction === 'in' ? 'money in' : 'money out'} K${b.amount}] ${b.description.slice(0, 120)}`).join('\n')}\n\nReply as JSON: {"answers":[{"n":1,"account":<account number>,"confidence":0-1}, …]}. Use confidence below 0.5 when unsure. Skip transactions no account fits.`;
        try {
            const raw = await openRouterComplete(prompt, { system: 'You categorise small-business transactions for bookkeeping. Reply with JSON only.', jsonObject: true, timeoutMs: 25_000 });
            const j = JSON.parse(firstJsonObject(raw));
            for (const a of Array.isArray(j?.answers) ? j.answers : []) {
                const item = batch[(a?.n | 0) - 1], acct = usable[(a?.account | 0) - 1];
                if (!item || !acct) continue;
                const conf = Math.max(0, Math.min(1, Number(a.confidence) || 0.5));
                out.set(item.description.toLowerCase(), { accountId: acct.id, confidence: Math.round(conf * 100) / 100 });
            }
        } catch (e: any) {
            console.warn(`[SmartImport] AI categories skipped: ${e?.message}`);
            break;
        }
    }
    return out;
}

export interface AssistantReply { reply: string; ops: Op[]; label: string | null }

/**
 * The side-panel assistant. Answers questions about the file and, when the person asks for a change, proposes it as a list of
 * operations shown on an Apply / Dismiss card. Proposed operations are dry-run against the state so only valid ones are offered.
 */
export async function aiAssistant(message: string, ctx: {
    grid: Grid; state: SessionState; summary: Summary; issues: Issue[];
    accounts: { id: string; name: string; type: string }[]; wallets: { key: string; name: string }[];
    history: { role: 'user' | 'assistant'; text: string }[];
}): Promise<AssistantReply> {
    if (!aiAvailable()) return { reply: 'The assistant is not available right now. You can still label rows and columns and fix anything by hand.', ops: [], label: null };
    const sheets = ctx.grid.sheets.map((s) => {
        const m = ctx.state.map.sheets.find((x) => x.sheet === s.name);
        return `Sheet "${s.name}" (${m?.kind}, year ${m?.year ?? '?'}):\n${sample(s, 30)}\nColumns: ${JSON.stringify(Object.fromEntries(Object.entries(m?.columns ?? {}).map(([c, v]) => [letter(+c), v.role + (v.wallet ? `@${v.wallet}` : '')])))}`;
    }).join('\n\n');
    const prompt = `${sheets}

Summary: ${ctx.summary.ready} ready, ${ctx.summary.check} to check, ${ctx.summary.leftOut + ctx.summary.duplicates + ctx.summary.alreadyRecorded} left out. Money in on file K${ctx.summary.moneyIn.file}, out K${ctx.summary.moneyOut.file}.
Open questions: ${ctx.issues.slice(0, 8).map((i) => `- ${i.title}`).join('\n') || 'none'}
Rules: ${ctx.state.rules.map((r) => `"${r.match}"→${ctx.accounts.find((a) => a.id === r.accountId)?.name}`).join('; ') || 'none'}
Accounts (id: name): ${ctx.accounts.slice(0, 150).map((a) => `${a.id}: ${a.name} [${a.type}]`).join('; ')}
Wallets (key: name): ${ctx.wallets.map((w) => `${w.key}: ${w.name}`).join('; ')}

Conversation so far:
${ctx.history.slice(-6).map((h) => `${h.role === 'user' ? 'Person' : 'You'}: ${h.text.slice(0, 400)}`).join('\n')}
Person: ${message}

Reply as JSON: {"reply": "short plain answer, no jargon", "label": "short title of the change, or null", "ops": [ ...changes, or [] ]}.
Row numbers in ops are 0-based (the row shown as 1 is 0); columns are 0-based numbers (A=0).
Allowed ops:
{"op":"label_row","sheet":s,"row":n,"role":${JSON.stringify(ROW_ROLES)}}
{"op":"label_column","sheet":s,"col":n,"role":${JSON.stringify(COLUMN_ROLES)},"wallet":walletKey?}
{"op":"edit_cell","sheet":s,"row":n,"col":n,"value":"text"}
{"op":"set_sheet","sheet":s,"patch":{"kind"?,"year"?,"dateOrder"?,"asOf"?,"use"?,"direction"?:"in"|"out","scale"?:number (exchange rate, or 1000 for K'000),"rebase"?:bool (pre-2013 kwacha ÷ 1000)}}
{"op":"add_rule","match":"words in the description","accountId":id,"direction":"in"|"out"|null}
{"op":"map_wallet","label":"name used in the file","wallet":walletKey}
{"op":"map_account","name":"name used in the file","accountId":id}
{"op":"set_option","includeAlreadyRecorded"?:bool,"plugToEquity"?:bool,"useSuggestions"?:bool}
Only propose changes the person asked for. Never invent amounts: if a figure is wrong, say which cell and let the person type it unless they told you the right figure.`;
    try {
        const raw = await openRouterComplete(prompt, { system: 'You help a small-business owner import a spreadsheet into MoneyWise, an accounting app. Be brief and concrete. Reply with JSON only.', jsonObject: true, timeoutMs: 30_000 });
        const j = JSON.parse(firstJsonObject(raw));
        const ops: Op[] = [];
        let st = ctx.state;
        for (const op of Array.isArray(j?.ops) ? j.ops.slice(0, 40) : []) {
            try { st = applyOp(st, op); ops.push(op); } catch { /* invalid proposal: dropped */ }
        }
        return { reply: String(j?.reply || 'Done.').slice(0, 1200), ops, label: ops.length ? String(j?.label || 'Suggested change').slice(0, 80) : null };
    } catch (e: any) {
        console.warn(`[SmartImport] assistant failed: ${e?.message}`);
        return { reply: 'I couldn’t work that out just now. Try asking again, or make the change in the file view.', ops: [], label: null };
    }
}

const READ_PROMPT = `Transcribe every table in this document into JSON, exactly as printed.
{"sheets":[{"name":"short name for the table (e.g. 'Statement p1', 'Balance sheet')","rows":[["cell","cell",…],…]}]}
Rules: one array per printed line, cells left to right, including titles, headings, blank cells ("") and totals. Copy numbers, dates and words exactly as printed (keep commas, brackets and minus signs). Never add, compute, round or correct anything. If several pages continue the same table, keep it as one sheet.`;

/** Reads a PDF or a photo of a page into a grid with the vision model. The grid is then labelled like any spreadsheet. */
export async function readDocument(base64: string, mime: string): Promise<Grid> {
    const key = process.env.OPENROUTER_API_KEY;
    if (!key) throw new Error('Reading PDFs and photos needs the AI service, which is not set up.');
    const settings = await getAIModelSettings().catch(() => null as any);
    const models = ocrModelChain(settings?.ocr_model || 'google/gemini-2.5-flash');
    const dataUrl = `data:${mime};base64,${base64}`;
    const part = mime === 'application/pdf' ? { type: 'file', file: { filename: 'document.pdf', file_data: dataUrl } } : { type: 'image_url', image_url: { url: dataUrl } };
    let lastErr = '';
    for (const model of models) {
        try {
            const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, 'HTTP-Referer': 'https://moneywise.blueopus.cloud', 'X-Title': 'MoneyWise Pro' },
                body: JSON.stringify({ model, messages: [{ role: 'user', content: [{ type: 'text', text: READ_PROMPT }, part] }], temperature: 0, response_format: { type: 'json_object' }, max_tokens: 32000 }),
                signal: AbortSignal.timeout(150_000),
            });
            if (!resp.ok) { lastErr = `${resp.status} ${(await resp.text()).slice(0, 160)}`; continue; }
            const data: any = await resp.json();
            const text = data.choices?.[0]?.message?.content;
            if (!text) { lastErr = 'empty reply'; continue; }
            const j = JSON.parse(firstJsonObject(text));
            const sheets: GridSheet[] = (Array.isArray(j?.sheets) ? j.sheets : []).map((s: any, i: number) => ({
                name: clean(s?.name).slice(0, 60) || `Table ${i + 1}`,
                rows: (Array.isArray(s?.rows) ? s.rows : []).filter(Array.isArray).map((r: any[]) => r.map((c) => clean(c).slice(0, 300))),
            })).filter((s: GridSheet) => s.rows.length);
            if (!sheets.length) { lastErr = 'no tables found'; continue; }
            // Unique sheet names.
            const seen = new Map<string, number>();
            for (const s of sheets) { const n = seen.get(s.name) ?? 0; seen.set(s.name, n + 1); if (n) s.name = `${s.name} (${n + 1})`; }
            return { sheets };
        } catch (e: any) { lastErr = e?.message || String(e); }
    }
    throw new Error(`Couldn't read the document (${lastErr}). Try a clearer photo, or export it to Excel.`);
}
