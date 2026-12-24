import type { ColumnMap, ColumnRole, DateOrder, GridSheet, RowRole, SheetFlag, SheetKind, SheetMap } from './types';
import { clean, isMoney, isNil, lastDay, looksLikeDate, money, monthEnd, norm, periodOf, monthOf, parseDate, r2 } from './parse';

/**
 * First reading of a sheet with rules only (fast, free, and what the AI then checks). Finds the header, names each column,
 * labels title / section / subtotal / opening / closing rows, and guesses what the sheet is. The AI pass (ai.ts) may replace
 * any of it; the person can change all of it.
 */

const HEADER_WORDS: Record<string, ColumnRole> = {};
const add = (role: ColumnRole, words: string[]) => words.forEach((w) => { HEADER_WORDS[norm(w)] = role; });
add('date', ['date', 'txn date', 'transaction date', 'trans date', 'value date', 'posting date', 'entry date', 'day', 'dated', 'date paid', 'payment date', 'completion time', 'month end']);
add('description', ['description', 'details', 'particulars', 'narration', 'narrative', 'memo', 'item', 'items', 'transaction', 'transaction details', 'purpose', 'for', 'comment', 'comments', 'remarks', 'transaction type', 'type of transaction', 'paid for']);
add('reference', ['ref', 'reference', 'ref no', 'reference number', 'receipt no', 'receipt', 'voucher', 'voucher no', 'cheque no', 'chq no', 'invoice no', 'invoice', 'doc no', 'transaction id', 'txn id', 'receipt number', 'num', 'no', 'entry no', 'journal no', 'jnl', 'id']);
add('amount_in', ['money in', 'in', 'receipts', 'received', 'deposit', 'deposits', 'paid in', 'credit amount', 'inflow', 'inflows', 'income', 'cash in', 'amount in', 'sales', 'takings', 'collected']);
add('amount_out', ['money out', 'out', 'payments', 'paid', 'withdrawal', 'withdrawals', 'paid out', 'debit amount', 'outflow', 'outflows', 'expense', 'expenses', 'cash out', 'amount out', 'spent', 'expenditure']);
add('amount', ['amount', 'value', 'total', 'amount zmw', 'amount (k)', 'amount k', 'net amount', 'sum', 'kwacha', 'zmw']);
add('debit', ['debit', 'debits', 'dr', 'debit (k)']);
add('credit', ['credit', 'credits', 'cr', 'credit (k)']);
add('balance', ['balance', 'running balance', 'bal', 'closing balance', 'balance (k)', 'book balance', 'available balance']);
add('account', ['account', 'account name', 'ledger', 'ledger account', 'gl account', 'nominal', 'nominal name', 'line item', 'account title']);
add('account_code', ['code', 'account code', 'account no', 'account number', 'acc no', 'gl code', 'nominal code']);
add('account_type', ['account type', 'type', 'class', 'classification', 'group']);
add('category', ['category', 'expense type', 'expense category', 'income type', 'head', 'vote', 'analysis', 'cost centre']);
add('party', ['tenant', 'patient', 'guest', 'customer', 'client', 'supplier', 'vendor', 'payee', 'paid to', 'received from', 'from', 'to', 'name of payer', 'sender', 'recipient', 'student', 'pupil', 'employee name', 'debtor', 'creditor']);
add('name', ['name', 'full name', 'customer name', 'client name', 'supplier name', 'business name', 'employee', 'staff name', 'product', 'product name', 'item name', 'service']);
add('phone', ['phone', 'phone number', 'mobile', 'mobile number', 'cell', 'contact', 'tel', 'telephone', 'whatsapp', 'msisdn']);
add('email', ['email', 'e-mail', 'email address']);
add('address', ['address', 'location', 'town', 'city', 'physical address']);
add('tax_id', ['tpin', 'tax id', 'vat no', 'nrc', 'nrc number', 'tin']);
add('price', ['price', 'selling price', 'unit price', 'rate', 'retail price', 'sp']);
add('cost', ['cost', 'cost price', 'buying price', 'unit cost', 'cp']);
add('quantity', ['qty', 'quantity', 'stock', 'units', 'in stock', 'on hand', 'qty on hand']);
add('sku', ['sku', 'barcode', 'item code', 'product code']);
add('unit', ['unit', 'uom', 'unit of measure']);
add('wallet', ['paid by', 'paid from', 'paid via', 'payment method', 'method', 'mode', 'via', 'source', 'from account', 'wallet', 'pay mode', 'received in', 'received via', 'channel']);
add('note', ['note', 'notes', 'approved by', 'signature', 'sign', 'checked', 'contact person', 'time', 'grade', 'class name', 'days late']);
add('status', ['status', 'state', 'payment status', 'transaction status', 'result']);
add('fee', ['fee', 'charge', 'charges', 'transaction fee', 'transaction charge', 'bank charges', 'service fee', 'transfer fee', 'fee amount', 'levy', 'accrued charges']);
add('direction', ['in/out', 'in or out', 'dr/cr', 'cr/dr', 'debit/credit', 'direction', 'income/expense']);
add('amount', ['amount paid out', 'invoice amount', 'invoice total', 'invoice value', 'fees due', 'fees payable', 'amount due', 'amount billed', 'amount invoiced']);
add('amount_out', ['amount paid', 'amount spent', 'amount paid out']);
add('amount_in', ['amount received', 'amount collected']);
add('name', ['pupil name', 'student name', 'member', 'member name', 'members', 'surname', 'last name', 'first name', 'other names', 'names']);
add('quantity', ['closing stock', 'current stock', 'stock on hand', 'balance in stock']);
// Nyanja and Bemba headings.
add('date', ['tsiku', 'madeti', 'ubushiku', 'inshiku']);
add('description', ['zofotokoza', 'tsatanetsatane', 'ifyacitike', 'ifyo tuleshitisha', 'katundu', 'ifintu']);
add('amount_in', ['ndalama zolowa', 'zolowa', 'zogulitsa', 'indalama ishaingile', 'ishaingile', 'ifyashitishiwe']);
add('amount_out', ['ndalama zotuluka', 'zotuluka', 'zogula', 'indalama ishafumine', 'ishafumine', 'ifyashitilwe']);
add('amount', ['ndalama', 'indalama', 'mtengo', 'umutengo']);

/** Column headers that name a money place: these become money columns with that wallet. */
const WALLET_WORDS = /\b(cash|bank|airtel|mtn|zamtel|mobile|momo|zanaco|fnb|stanbic|absa|indo|natsave|atlas|access|ecobank|investrust|ubzn?|izb|first capital|lenco|moneywise|wallet|petty cash|till|swipe|card|pos)\b/i;
/** Not a money place even though it says "bank": "Bank charges", "Loan from bank", "Cash sales" keep their own meaning. */
const NOT_WALLET = /charge|fee|interest|loan|overdraft|deposit slip|repay/i;

const TOTAL_RE = /^(sub[\s-]?total|total|totals|grand total|net total|month total|totals for|total for)\b/i;
const OPENING_RE = /\b(opening (bal(ance)?|cash|float)|bal(ance)? b\/?[fd]|brought (forward|down)|bal(ance)? brought|balance at start|(start(ing)?|beginning) balance)\b|^\W*(opening|b\/[fd]|bf|bd)\W*$/i;
const CLOSING_RE = /\b(closing (bal(ance)?|cash|float)|bal(ance)? c\/?[fd]|carried (forward|down)|balance carried|balance at end|end(ing)? balance)\b|^\W*(closing|c\/[fd]|cf|cd)\W*$/i;

const IN_WORDS = /\b(in|received|receipts?|deposits?|paid in|collected|takings|inflows?)\b/i;
const OUT_WORDS = /\b(out|paid|payments?|withdrawals?|spent|outflows?|expenses?)\b/i;

export const roleOfHeader = (h: string): ColumnRole | null => {
    const n = norm(h);
    if (!n) return null;
    if (HEADER_WORDS[n]) return HEADER_WORDS[n];
    if (/\bid( (no|number))?\.?$/i.test(h)) return 'ignore';
    if (/birth|\bdob\b|expiry|due date|date joined|start date|date of (joining|confirmation)|\bjoined\b|time (in|out)/i.test(h)) return 'ignore';
    if (/\b(budget|variance|target|forecast|projected|difference)\b/i.test(h)) return 'ignore';
    if (/\b(owed|owing|outstanding|arrears|debt|balance due)\b/i.test(h)) return 'owed';
    // "Mobile in", "Airtel received", "Bank payments": a wallet word plus a direction.
    if (WALLET_WORDS.test(h) && !NOT_WALLET.test(h)) { if (IN_WORDS.test(h)) return 'amount_in'; if (OUT_WORDS.test(h) && !/paid (by|from|via)/i.test(h)) return 'amount_out'; }
    // "Amount (ZMW)", "Debit K", "Cash in (K)"
    const stripped = norm(h.replace(/\((k|zmw|kwacha|usd)\)|\b(k|zmw|kwacha)\b/gi, ''));
    if (HEADER_WORDS[stripped]) return HEADER_WORDS[stripped];
    for (const [w, role] of Object.entries(HEADER_WORDS)) if (w.length >= 5 && n.startsWith(w)) return role;
    return null;
};

export function nonEmpty(row: string[]): number { return row.filter((c) => clean(c) !== '').length; }

/** How many cells in a row count up by one from the one before: 1 2 3 4 5 … */
const dayRun = (cells: string[]) => { let n = 0, best = 0; for (let i = 1; i < cells.length; i++) { n = /^\d{1,2}$/.test(cells[i]) && +cells[i] <= 31 && +cells[i] === +cells[i - 1] + 1 ? n + 1 : 0; best = Math.max(best, n + 1); } return best; };

export function findHeader(rows: string[][]): number | null {
    let best = -1, bestScore = 1;
    for (let i = 0; i < Math.min(rows.length, 40); i++) {
        const cells = rows[i].map(clean).filter(Boolean);
        // A statement with one year has a header of one cell: "2024" above the figures.
        if (cells.length === 1 && i + 1 < rows.length && /^(fy\s*)?(19|20)\d{2}$/i.test(cells[0]) && !clean(rows[i][0]) && bestScore < 1.5) { best = i; bestScore = 1.5; continue; }
        if (cells.length < 2) continue;
        let score = 0;
        // An attendance register: the days of the month across the top.
        if (dayRun(cells) >= 4) { if (bestScore < 4) { best = i; bestScore = 4; } continue; }
        // "Rent 2000 2000 2000" is amounts, not a row of years.
        const years = cells.filter((c) => /^(19|20)\d{2}$/.test(c));
        const sameYears = new Set(years).size < years.length;
        for (const c of cells) {
            if (sameYears && /^(19|20)\d{2}$/.test(c)) { score -= 1.5; continue; }
            if (roleOfHeader(c)) score += 2;
            else if (periodOf(c, { order: 'dmy', year: null }) && !isMoney(c.replace(/\d{4}/, ''))) score += 1;
            else if (!isMoney(c) && !looksLikeDate(c) && c.length < 30) score += 0.25;
            if (isMoney(c) && !/^(19|20)\d{2}$/.test(c)) score -= 1.5;
        }
        // Words with figures right under them are column names even when we don't know the words ("Month | Turnover | Tax paid").
        const next = rows.slice(i + 1).find((r) => r.some((c) => clean(c)));
        if (next && !cells.some((c) => isMoney(c)) && rows[i].filter((c, k) => clean(c) && isMoney(next[k])).length >= 1) score += 0.8;
        if (score > bestScore) { best = i; bestScore = score; }
    }
    return best >= 0 ? best : null;
}

const ID_HEAD = /\b(code|batch|cheque|sort|station|class|route|week|page|account (no|number)|branch|headcount)\b|\bnumber$|\bno\.?$/i;

/** Papers that ask for or promise money, in a "Type" column. */
export const DOC_TYPE = /^((tax |sales )?invoices?|bills?|credit (note|memo)s?|estimates?|quotations?|quotes?|purchase orders?)$/i;

/** The words over a pair of columns ("RECEIPTS" above Cash and Bank), spread to the right; null when the row above is not that. */
function superHeader(rows: string[][], header: number): string[] | null {
    if (header < 1) return null;
    const up = rows[header - 1].map(clean), cells = up.filter(Boolean);
    if (cells.length < 2 || cells.some((c) => isMoney(c) || looksLikeDate(c) || c.length > 25)) return null;
    if (!cells.some((c) => SUPER_RE.test(c) || (WALLET_WORDS.test(c) && !/:/.test(c)))) return null;
    const out: string[] = []; let last = '';
    for (let c = 0; c < Math.max(up.length, rows[header].length); c++) { if (up[c]) last = up[c]; out.push(last); }
    return out;
}
const SUPER_RE = /^(receipts?|payments?|money (in|out)|income|expenses?|expenditure|debits?|credits?|dr|cr|in|out|cash (in|out)|deposits?|withdrawals?|received|paid)\b/i;

const DAY = String.raw`\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2}(?:st|nd|rd|th)?\s+[a-z]{3,9}\.?,?\s+\d{4}|\d{4}-\d{2}-\d{2}`;
const PERIOD_RE = new RegExp(`(${DAY})\\s*(?:to|until|-|–|—)\\s*(${DAY})`, 'i');
const AS_AT_RE = new RegExp(`\\b(?:as at|as of|as on|at|ended|ending|end)\\s*:?\\s*(${DAY})`, 'i');
const YEAR_END_RE = /\b(?:as at|as of|at|ended|ending)\s+(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})\b(?!\s*,?\s*\d{4})/i;

/** The dates a title states: "1 March 2025 to 31 March 2025", "as at 31 December 2024", "year ended 31 March", "month of August 2025". */
function titleDates(text: string, order: DateOrder) {
    const day = (t: string) => parseDate(t.replace(/,/g, ' '), { order });
    const out: { range: { from: string; to: string } | null; asOf: string | null; from: string | null; yearEnd: { m: number; d: number } | null } = { range: null, asOf: null, from: null, yearEnd: null };
    const p = text.match(PERIOD_RE);
    if (p) { const a = day(p[1]), b = day(p[2]); if (a && b && a <= b) { out.range = { from: a, to: b }; out.asOf = b; out.from = a; } }
    const at = text.match(AS_AT_RE);
    if (!out.asOf && at) out.asOf = day(at[1]);
    const ye = text.match(YEAR_END_RE);
    if (ye && monthOf(ye[2])) out.yearEnd = { m: monthOf(ye[2])!, d: +ye[1] };
    else if (out.asOf && !p) out.yearEnd = { m: +out.asOf.slice(5, 7), d: +out.asOf.slice(8) };
    const mo = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?,?\s+((?:19|20)\d{2})\b/i);
    if (!out.asOf && mo) { const m = monthOf(mo[1])!; out.from = `${mo[2]}-${String(m).padStart(2, '0')}-01`; out.asOf = monthEnd(+mo[2], m); }
    if (out.asOf && !out.from) {
        // "Year ended 31 March 2025" starts on 1 April 2024.
        const y = +out.asOf.slice(0, 4), m = +out.asOf.slice(5, 7);
        const months = /\b(six|6) months?\b/i.test(text) ? 6 : /\b(three|3) months?\b|\bquarter\b/i.test(text) ? 3 : /\bmonth\b/i.test(text) ? 1 : 12;
        const s = new Date(Date.UTC(y, m - months, 1)); out.from = s.toISOString().slice(0, 10);
    }
    return out;
}

const IN_VALUES = /^(in|income|receipts?|received|credit|cr|sales?|deposits?|money in|cash in|inflow|revenue|c|\+)$/i;
const OUT_VALUES = /^(out|expenses?|payments?|paid|debit|dr|withdrawals?|purchases?|money out|cash out|outflow|expenditure|spent|d|-)$/i;
/** What a row's own In/Out cell says. */
export const directionOf = (v: string): 'in' | 'out' | null => (IN_VALUES.test(clean(v)) ? 'in' : OUT_VALUES.test(clean(v)) ? 'out' : null);

const TITLE_IN = /\b(sales?|takings?|receipts?|income|collections?|offerings?|tithes?|deposits|revenue|donations?)\b/i;
const TITLE_OUT = /\b(expenses?|expenditure|payments?|purchases?|costs?|spending|spent)\b/i;

/** A sheet title often carries the year ("Cash book 2024") and what it is ("Profit and loss"). */
function titleText(rows: string[][], header: number | null) {
    return rows.slice(0, header ?? Math.min(rows.length, 4)).map((r) => r.map(clean).filter(Boolean).join(' ')).join(' ');
}

function yearFrom(text: string): number | null {
    const m = text.match(/\b(19[89]\d|20\d{2})\b/g);
    if (!m) return null;
    return +m[m.length - 1];
}

/** Majority content of a column below the header: decides roles the header didn't name. */
function profile(rows: string[][], col: number, from: number) {
    let n = 0, num = 0, date = 0, text = 0, phone = 0, email = 0;
    for (let r = from; r < Math.min(rows.length, from + 400); r++) {
        const v = clean(rows[r]?.[col]);
        if (!v) continue;
        n++;
        if (/^[\w.+-]+@[\w-]+\.[\w.]+$/.test(v)) email++;
        else if (/^(\+?260|0)[79]\d{8}$/.test(v.replace(/[\s-]/g, ''))) phone++;
        else if (looksLikeDate(v)) date++;
        else if (isMoney(v)) num++;
        else text++;
    }
    return { n, num, date, text, phone, email };
}

export function sectionMonth(text: string): number | null {
    const t = clean(text);
    const m = t.match(/^([a-z]{3,9})\.?(\s+(19|20)\d{2})?$/i);
    return m && /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(m[1]) ? monthOf(m[1]) : null;
}

export function labelSheet(sheet: GridSheet, hint?: string | null): SheetMap {
    const rows = sheet.rows;
    const headerRow = findHeader(rows);
    const title = `${sheet.name} ${titleText(rows, headerRow)} ${hint || ''}`;
    const year = yearFrom(title);
    const width = Math.max(0, ...rows.slice(0, 300).map((r) => r.length));
    const above = headerRow !== null ? superHeader(rows, headerRow) : null;
    const header = headerRow !== null ? Array.from({ length: width }, (_, c) => {
        const h = clean(rows[headerRow][c]);
        return above?.[c] && (!h || WALLET_WORDS.test(h) || ['amount', 'amount_in', 'amount_out'].includes(roleOfHeader(h) ?? '')) ? clean(`${above[c]} ${h}`) : h;
    }) : [];
    const body = headerRow !== null ? headerRow + 1 : 0;
    const flags: SheetFlag[] = sheet.hidden ? ['hidden'] : [];

    // Date order: any first part > 12 means day-first; any second part > 12 means month-first.
    let dmy = 0, mdy = 0;
    for (const r of rows.slice(body, body + 300)) for (const c of r) {
        const m = clean(c).match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}$/);
        if (m) { if (+m[1] > 12) dmy++; if (+m[2] > 12) mdy++; }
    }
    const dateOrder: DateOrder = mdy > dmy ? 'mdy' : 'dmy';

    const said = titleDates(title, dateOrder);
    const columns: Record<string, ColumnMap> = {};
    const unnamed: number[] = [];
    const dateAt = header.findIndex((h, c) => roleOfHeader(h) === 'date' && profile(rows, c, body).date > 0);
    for (let c = 0; c < width; c++) {
        const h = clean(header[c]);
        const p = profile(rows, c, body);
        let role: ColumnRole | null = roleOfHeader(h);
        let wallet: string | null = null;
        let period: ColumnMap['period'] = null;
        const per = h ? periodOf(h, { year, order: dateOrder }) : null;
        if (per && p.num >= Math.max(1, p.text) && (!role || role === 'amount')) { role = 'period_amount'; period = { start: per.grain === 'day' ? null : per.start, end: per.end }; }
        // The books' year may not end in December.
        if (period && per?.grain === 'year' && said.yearEnd && !(said.yearEnd.m === 12 && said.yearEnd.d === 31)) {
            const y = +per.end.slice(0, 4), { m } = said.yearEnd, d = Math.min(said.yearEnd.d, lastDay(y, m));
            period = { start: new Date(Date.UTC(y - 1, m, 1)).toISOString().slice(0, 10), end: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` };
        }
        if (!role && h && WALLET_WORDS.test(h) && !NOT_WALLET.test(h) && p.num > 0) role = 'amount';
        // One column that says In or Out (or Income / Expense) for every row.
        if (p.text && !['date', 'amount_in', 'amount_out'].includes(role ?? '')) {
            const v = rows.slice(body, body + 300).map((r) => clean(r[c])).filter((x) => !isNil(x) && !/^totals?$/i.test(x));
            if (v.length && v.filter((x) => directionOf(x)).length >= v.length * 0.8) role = 'direction';
            else if (role === 'direction') role = 'note';
        }
        if (role === 'fee' && !p.num) role = 'ignore';
        const vals = rows.slice(body, body + 300).map((r) => clean(r[c])).filter(Boolean);
        // Branch, batch and class codes are numbers, but not money. Neither are percentages.
        if (ID_HEAD.test(h) && (!role || role === 'amount')) role = 'ignore';
        if (vals.some((x) => /%$/.test(x)) && vals.filter((x) => /%$|^#(DIV|REF|N\/A|VALUE)/i.test(x)).length >= vals.length * 0.8) role = 'ignore';
        if (role === 'amount' || role === 'amount_in' || role === 'amount_out') {
            const w = NOT_WALLET.test(h) ? null : h.match(WALLET_WORDS);
            if (w) wallet = `?${h.replace(/\b(in|out|received|paid|receipts|payments|\(k\)|zmw|k)\b/gi, '').replace(/[()]/g, '').trim() || w[0]}`;
        }
        if (!role) {
            if (p.n === 0) role = 'ignore';
            else if (p.email > p.n / 2) role = 'email';
            else if (p.phone > p.n / 2) role = 'phone';
            else if (p.date > p.n / 2) role = 'date';
            else if (p.num > p.n / 2) {
                // Figures that only appear on undated lines belong to the footer under a statement.
                const inTable = dateAt < 0 || rows.slice(body).some((r) => isMoney(r[c]) && parseDate(r[dateAt], { order: dateOrder, year: year ?? 2000 }));
                role = inTable ? 'amount' : 'ignore'; if (inTable) unnamed.push(c);
            }
            else role = 'description';
        }
        if (role === 'date' && p.date + p.num < p.n / 3 && !rows.slice(body, body + 40).some((r) => parseDate(r[c], { order: dateOrder, year: year ?? 2000 })) && p.text > p.n / 2) role = 'description';
        // A header word that names text ("Mobile", "Contact") over a column of amounts: it's money.
        if (['phone', 'email', 'name', 'party', 'address', 'description', 'wallet'].includes(role) && p.n > 0 && p.num > p.n * 0.6 && p.phone === 0) {
            role = IN_WORDS.test(h) ? 'amount_in' : OUT_WORDS.test(h) ? 'amount_out' : 'amount';
        }
        if (role === 'amount_in' || role === 'amount_out' || role === 'amount') {
            const w = NOT_WALLET.test(h) ? null : h.match(WALLET_WORDS);
            if (w && !wallet) wallet = `?${h.replace(/\b(in|out|received|paid|receipts?|payments?|deposits?|withdrawals?|\(k\)|zmw|k)\b/gi, '').replace(/[()]/g, '').trim() || w[0]}`;
        }
        columns[String(c)] = { role, wallet, period, header: h || undefined };
    }

    // Two description-like columns: the longer-text one is the description, a short repeated one is a category.
    const descCols = Object.entries(columns).filter(([, m]) => m.role === 'description').map(([c]) => +c);
    if (descCols.length > 1) {
        const avg = (c: number) => { const v = rows.slice(body, body + 200).map((r) => clean(r[c])).filter(Boolean); const u = new Set(v.map((x) => x.toLowerCase())); return { len: v.reduce((a, x) => a + x.length, 0) / Math.max(1, v.length), uniq: u.size / Math.max(1, v.length) }; };
        const stats = descCols.map((c) => ({ c, ...avg(c) }));
        const main = stats.sort((a, b) => b.len - a.len)[0];
        for (const s of stats) if (s.c !== main.c && s.uniq < 0.5 && !roleOfHeader(clean(header[s.c]))) columns[String(s.c)].role = 'category';
    }

    // ── Layouts that need more than a word per column ──
    const heads = Object.fromEntries(Object.entries(columns).map(([c, m]) => [c, (m.header || '').toLowerCase()]));
    const lowerTitle = title.toLowerCase();
    const col = (re: RegExp, not?: RegExp) => Object.keys(columns).map(Number).find((c) => re.test(heads[c]) && !not?.test(heads[c]) && rows.slice(body).some((r) => isMoney(r[c]))) ?? -1;
    const set = (c: number, role: ColumnRole) => { if (c >= 0) columns[String(c)] = { role, header: columns[String(c)].header }; };
    const at = (r: string[], c: number) => money(r[c]) ?? 0;

    // "Transaction type: Invoice / Payment": an invoice asks for money, a payment is money.
    for (const c of Object.keys(columns)) {
        if (['ignore', 'status', 'date'].includes(columns[c].role)) continue;
        const v = rows.slice(body).map((r) => clean(r[+c])).filter(Boolean);
        if (v.length && v.some((x) => DOC_TYPE.test(x)) && new Set(v).size <= 12 && /type|document|kind/.test(heads[c])) set(+c, 'status');
    }

    // Payroll and statutory schedules: the staff are people to add; the pay belongs in Payroll, not in the wallet.
    const payroll = Object.values(heads).filter((h) => /\bgross\b|net (pay|salary|wage)|basic( pay| salary)?$|\bpaye\b|\bnapsa\b|\bnhima\b|housing|employe[er] share|\bssn\b|overtime|salary|allowance|lumpsum|\bpay$|deduction/.test(h)).length >= 3 || Object.values(heads).some((h) => /payroll (charge|deduction|amount)/.test(h))
        // Bank and tax schedules: a person, their NRC or account number, an amount, no dates.
        || (!Object.values(columns).some((m) => m.role === 'date') && Object.values(heads).some((h) => /^(full|employee|beneficiary|staff) name/.test(h)) && Object.values(heads).some((h) => /\bnrc\b|account (no|number)|tpin/.test(h))) || (Object.values(heads).some((h) => /\bot pay|hours worked/.test(h)) && Object.values(heads).some((h) => /employee|worker|staff/.test(h))) || (headerRow !== null && dayRun(header.filter(Boolean)) >= 4 && Object.values(heads).some((h) => /\bname|worker|employee|staff/.test(h)));
    if (payroll) {
        flags.push('payroll');
        for (const c of Object.keys(columns)) if (!['name', 'phone', 'email', 'address', 'tax_id'].includes(columns[c].role)) set(+c, 'ignore');
        if (!Object.values(columns).some((m) => m.role === 'name')) { const c = Object.keys(columns).find((x) => /name|employee|staff/.test(heads[x]) && !/\bid\b|number|\bno\b/.test(heads[x])); if (c) set(+c, 'name'); }
        // "First name | Last name | Full name": the full name says it all.
        const full = Object.keys(columns).find((x) => /^(full|employee|staff) name/.test(heads[x]));
        if (full) for (const c of Object.keys(columns)) set(+c, c === full ? 'name' : columns[c].role === 'name' ? 'ignore' : columns[c].role);
    }

    // Invoice and fee registers: billed − paid = still owed.
    const paidC = col(/\bpaid\b|\breceived\b/, /unpaid|not paid|paid (by|to|from)/), owedC = col(/balance|owed|owing|outstanding|arrears|due/, /paid|fees due|amount due|invoice/);
    if (!payroll && paidC >= 0 && owedC >= 0) {
        const billedC = Object.keys(columns).map(Number).find((c) => {
            if (c === paidC || c === owedC) return false;
            const lines = rows.slice(body).filter((r) => isMoney(r[c]) && clean(r[c]) !== '0');
            return lines.length > 0 && !/\bno\b|number/.test(heads[c]) && lines.filter((r) => Math.abs(r2(at(r, c) - at(r, paidC)) - at(r, owedC)) < 0.01).length >= lines.length * 0.8;
        }) ?? -1;
        if (billedC >= 0) {
            flags.push('register');
            set(billedC, 'ignore'); set(owedC, 'owed');
            columns[String(paidC)] = { role: /supplier|vendor|\bbills?\b|creditor/.test(lowerTitle + Object.values(heads).join(' ')) ? 'amount_out' : 'amount_in', header: columns[String(paidC)].header };
        }
    }

    // A lender's book: loans given go out, repayments and interest come in.
    if (Object.values(heads).some((h) => /loans? (given|issued|disbursed|out)|\blent\b/.test(h))) {
        for (const c of Object.keys(columns)) if (/loans? (given|issued|disbursed|out)|\blent\b/.test(heads[c])) set(+c, 'amount_out'); else if (/repa(id|y)|interest|recovered|fines?\b|penalt/.test(heads[c])) set(+c, 'amount_in');
    }
    // "Paid?" Yes / No.
    for (const c of Object.keys(columns)) {
        const v = rows.slice(body).map((r) => clean(r[+c])).filter(Boolean);
        if (/paid|received|settled/.test(heads[c]) && v.length && v.filter((x) => /^(yes|no|y|n|not yet|partly|✓|x)$/i.test(x)).length >= v.length * 0.8) set(+c, 'status');
    }

    // A mobile-money agent's book: deposits and withdrawals are customers' money.
    if (Object.values(heads).some((h) => /\bfloat\b/.test(h)) && Object.values(heads).some((h) => /commission/.test(h))) flags.push('agentfloat');

    // Months or years written down the page, one line each.
    const textual = Object.entries(columns).filter(([c, m]) => m.role !== 'ignore' && profile(rows, +c, body).text > 0);
    const monthCol = Object.keys(columns).map(Number).find((c) => {
        const v = rows.slice(body).map((r) => clean(r[c])).filter((x) => x && !TOTAL_RE.test(x));
        return v.length > 1 && v.filter((x) => { const p = periodOf(x, { year: year ?? 2000, order: dateOrder }); return p && p.grain !== 'day'; }).length >= v.length * 0.8;
    });
    const byRow = monthCol !== undefined && !Object.values(columns).some((m) => m.role === 'date' && m !== columns[String(monthCol)]) && textual.every(([c]) => +c === monthCol);
    if (byRow) {
        set(monthCol!, 'period');
        for (const c of Object.keys(columns)) if (+c !== monthCol && columns[c].role !== 'ignore') set(+c, /profit|surplus|margin|\bnet\b/.test(heads[c]) ? 'ignore' : 'amount');
    }

    const roleSet = new Set(Object.values(columns).map((m) => m.role));
    const has = (r: ColumnRole) => roleSet.has(r);
    const periodCols = Object.values(columns).filter((m) => m.role === 'period_amount').length;
    const dateC = Object.keys(columns).find((c) => columns[c].role === 'date');
    const dated = dateC !== undefined && profile(rows, +dateC, body).date + profile(rows, +dateC, body).num > 0;
    const stockSheet = /\bproducts?\b|price list|\bstock\b|inventory|\bitems\b|\bmenu\b/.test(lowerTitle);

    // Stock counted in and out by day: quantities, never kwacha.
    const stockMoves = Object.values(heads).filter((h) => /\bqty\b|quantit|opening (inventory|stock|balance)|dispatched|purchased|\bsold\b|closing (inventory|stock|balance)/.test(h)).length >= 2 && Object.values(heads).some((h) => /sku|product|item|stock/.test(h));
    if (stockMoves) for (const c of Object.keys(columns)) {
        const h = heads[c];
        if (/\bskus?\b/.test(h)) set(+c, 'sku'); else if (/closing|stock on hand|current/.test(h)) set(+c, 'quantity');
        else if (/\bcategory\b/.test(h)) set(+c, 'category');
        else if (/unit (cost|price)/.test(h)) set(+c, /cost/.test(h) ? 'cost' : 'price');
        else if (!/description|name|\bproducts?\b|\bitems?\b/.test(h)) set(+c, 'ignore');
    }
    if (stockMoves && !Object.values(columns).some((m) => ['name', 'description'].includes(m.role))) { const c = Object.keys(columns).find((x) => columns[x].role === 'category'); if (c) set(+c, 'name'); }
    const people = Object.values(columns).some((m) => m.role === 'party' || (m.role === 'name'));

    let kind: SheetKind;
    if (stockMoves) kind = 'products';
    else if (/\b(assumptions|instructions|read ?me|cover|dashboard)\b/i.test(sheet.name)) kind = 'ignore';
    // Who owes what, with no dates: people to add, not account balances.
    else if (!dated && !payroll && people && !has('debit') && !has('sku') && !has('price') && !periodCols && !Object.values(heads).some((h) => /^accounts?( name)?$/.test(h)) && (/receivable|debtors|aged|arrears|creditors/.test(lowerTitle) || (has('party') && Object.values(heads).some((h) => /balance|owed|owing/.test(h))))) kind = 'parties';
    else if (flags.includes('register') && !dated && !people) kind = 'ignore';
    else if (payroll) kind = 'parties';
    // Prices offered or goods ordered: no money has moved.
    else if (/\bquotation\b|\bquote\b|pro-?forma|purchase order|delivery note/.test(lowerTitle)) kind = 'ignore';
    else if (byRow) kind = 'period_totals';
    // Dated rows with money in and out are a cash book, whatever the title calls it ("Income and expenditure, August").
    else if (dated && (has('amount_in') || has('amount_out')) && !has('account') && !periodCols) kind = 'money_movements';
    else if (flags.includes('register') && !dated && (has('name') || has('party'))) kind = 'parties';
    else if (Object.values(heads).some((h) => /\bactual\b/.test(h)) && Object.values(heads).some((h) => /budget/.test(h))) kind = 'period_totals';
    else if (/income (and|&) expenditure|receipts (and|&) payments/.test(lowerTitle) && !dated) kind = 'period_totals';
    else if (/profit|loss|income statement|p ?& ?l|revenue and expen|statement of (comprehensive )?income|trading account/.test(lowerTitle)) kind = 'period_totals';
    else if (/balance sheet|trial balance|financial position|statement of position|net worth|balances/.test(lowerTitle)) kind = 'balances';
    else if (/customer|client|debtor list|supplier list|suppliers|staff|employee|contacts|students/.test(lowerTitle) && (has('name') || has('party')) && !has('date')) kind = 'parties';
    else if (/product|price list|stock|inventory|items|menu|services/.test(lowerTitle) && (has('price') || has('name')) && !has('date')) kind = 'products';
    else if (stockSheet && (has('cost') || has('quantity') || has('sku')) && !has('date')) kind = 'products';
    else if (/journal|general ledger|gl report|ledger report/.test(lowerTitle) && has('debit') && (has('account') || has('account_code'))) kind = 'journals';
    else if (has('date') && (has('debit') || has('credit')) && (has('account') || has('account_code')) && has('reference')) kind = 'journals';
    else if (periodCols > 0) kind = 'period_totals';
    else if (has('date') && (has('amount') || has('amount_in') || has('amount_out') || has('debit') || has('credit'))) kind = 'money_movements';
    else if ((has('account') || has('description') || has('account_code')) && (has('debit') || has('credit') || has('balance') || has('amount'))) kind = 'balances';
    else if ((has('name') || has('party')) && (has('phone') || has('email') || has('owed'))) kind = 'parties';
    else if ((has('name') || has('description')) && (has('price') || has('sku') || has('quantity'))) kind = 'products';
    else kind = 'ignore';

    // A period-totals layout whose rows are mostly asset/liability names is a balance sheet.
    if (kind === 'period_totals' && periodCols > 0 && !/profit|loss|income|p ?& ?l/.test(lowerTitle)) {
        const nameCol = Object.entries(columns).find(([, m]) => m.role === 'description' || m.role === 'account')?.[0];
        if (nameCol !== undefined) {
            const names = rows.slice(body).map((r) => clean(r[+nameCol]).toLowerCase()).join(' ');
            const bs = (names.match(/asset|liabilit|equity|capital|receivable|payable|bank|cash|loan|stock|inventory/g) || []).length;
            const pl = (names.match(/sales|revenue|income|expense|cost of|salar|rent|profit/g) || []).length;
            if (bs > pl) kind = 'balances';
        }
    }

    // Statements and journal exports call money columns debit/credit; in a statement they are money out / money in.
    if (kind === 'money_movements') {
        for (const m of Object.values(columns)) {
            if (m.role === 'debit') m.role = 'amount_out';
            else if (m.role === 'credit') m.role = 'amount_in';
        }
    }
    if (kind === 'money_movements') {
        const moneyC = Object.keys(columns).filter((c) => ['amount', 'amount_in', 'amount_out'].includes(columns[c].role)).map(Number);
        const lines = rows.slice(body).filter((r) => moneyC.some((c) => isMoney(r[c])) && !r.some((c) => BARE_TOTAL_RE.test(clean(c))));
        const signOf = (c: number) => (columns[String(c)].role === 'amount_out' ? -1 : 1);
        // A "Total" across the row repeats what the other columns already say.
        for (const c of moneyC) {
            const rest = moneyC.filter((x) => x !== c);
            if (rest.length < 2 && !(rest.length && /total/.test(heads[c]))) continue;
            const mine = lines.filter((r) => isMoney(r[c]));
            const plain = mine.filter((r) => Math.abs(r2(rest.reduce((t, x) => t + at(r, x), 0)) - at(r, c)) < 0.01).length;
            const net = mine.filter((r) => Math.abs(r2(rest.reduce((t, x) => t + at(r, x) * signOf(x), 0)) - at(r, c)) < 0.01).length;
            const split = mine.some((r) => rest.filter((x) => at(r, x)).length > 1);
            if (mine.length >= 2 && Math.max(plain, net) >= mine.length * 0.8 && (split || /total|net/.test(heads[c]))) {
                // "Total paid" says which way the columns it adds up went.
                const way = OUT_WORDS.test(heads[c]) ? 'amount_out' : IN_WORDS.test(heads[c]) ? 'amount_in' : null;
                if (way) for (const x of rest) if (columns[String(x)].role === 'amount') columns[String(x)].role = way;
                for (const x of rest) if (unnamed.includes(x) && heads[x] && !columns[String(x)].wallet) columns[String(x)].account = columns[String(x)].header;
                set(c, 'ignore'); break;
            }
        }
        // Several unnamed money columns are categories ("Food", "Transport", "Wages").
        const cats = unnamed.filter((c) => columns[String(c)].role === 'amount' && !columns[String(c)].wallet && heads[c]);
        if (cats.length > 1) for (const c of cats) columns[String(c)].account = columns[String(c)].header;
        // A fee already inside the amount is not charged twice: the running balance tells.
        const feeC = Object.keys(columns).find((c) => columns[c].role === 'fee'), balC = Object.keys(columns).find((c) => columns[c].role === 'balance');
        if (feeC !== undefined && balC !== undefined) {
            let inside = 0, apart = 0;
            for (let i = 1; i < lines.length; i++) {
                const f = Math.abs(at(lines[i], +feeC)); if (!f) continue;
                const move = Math.abs(r2(at(lines[i], +balC) - at(lines[i - 1], +balC)));
                const amt = Math.abs(moneyC.reduce((t, c) => t + at(lines[i], c) * signOf(c), 0));
                if (Math.abs(move - amt) < 0.01) inside++; else if (Math.abs(move - r2(amt + f)) < 0.01 || Math.abs(move - Math.abs(r2(amt - f))) < 0.01) apart++;
            }
            if (inside > apart) set(+feeC, 'note');
        }
        for (const m of Object.values(columns)) if (m.role === 'account_type') m.role = 'note';
        // QuickBooks' general ledger lists every payment under each account it touched.
        if (Object.values(heads).some((h) => h === 'split') || (/general ledger|transactions? by account|account transactions/.test(lowerTitle) && rows.some((r) => /^total for /i.test(clean(r[0]))))) flags.push('ledger');
    }
    // A year column beside its own months repeats them.
    if (kind === 'period_totals' || kind === 'balances') {
        const pcs = Object.keys(columns).filter((c) => columns[c].role === 'period_amount').map(Number);
        for (const c of pcs) {
            const p = columns[String(c)].period!, inside = pcs.filter((x) => x !== c && columns[String(x)].period?.start && p.start && columns[String(x)].period!.start! >= p.start && columns[String(x)].period!.end <= p.end);
            const lines = rows.slice(body).filter((r) => isMoney(r[c]));
            if (inside.length > 1 && lines.filter((r) => Math.abs(r2(inside.reduce((t, x) => t + at(r, x), 0)) - at(r, c)) < 0.01).length >= lines.length * 0.8) set(c, 'ignore');
        }
    }
    // In balances / P&L files the account column is usually called "Description" or has no header.
    if (kind === 'balances' || kind === 'period_totals') {
        const acct = Object.values(columns).find((m) => m.role === 'account');
        if (!acct) { const d = Object.values(columns).find((m) => m.role === 'description' || m.role === 'party' || m.role === 'name'); if (d) d.role = 'account'; }
        for (const m of Object.values(columns)) if (m.role === 'amount' && kind === 'balances') m.role = 'balance';
    }
    if (kind === 'parties' || kind === 'products') {
        const nm = Object.values(columns).find((m) => m.role === 'name');
        if (!nm) { const d = Object.values(columns).find((m) => m.role === 'party') ?? Object.values(columns).find((m) => m.role === 'description'); if (d) d.role = 'name'; }
        for (const m of Object.values(columns)) if (['reference', 'amount', 'amount_in', 'amount_out', 'debit', 'credit', 'date', 'fee'].includes(m.role)) m.role = 'ignore';
    }

    // ── What the figures are in ──
    const top = rows.slice(0, body).map((r) => r.map(clean).join(' ')).join(' ') + ' ' + sheet.name;
    let scale: number | undefined;
    if (/\b(k|zmw|kwacha|figures|amounts)?\s*['’‘`]\s?000s?\b|\bin thousands\b/i.test(top)) { scale = 1000; flags.push('thousands'); }
    const dollars = rows.slice(body, body + 60).flat().filter((c) => /^-?\(?\s*(\$|usd|us\$)\s*\(?-?[\d.,]+/i.test(clean(c))).length;
    if (kind !== 'parties' && kind !== 'ignore' && (/\b(usd|us dollars?|gbp|eur|zar|rands?)\b|us\$|\(\$\)/i.test(top) || dollars > 2)) flags.push('currency');

    // Real dates and typed dates in one column: "13/01/2025" stayed text while "05/01/2025" became 1 May.
    let swapDates = false;
    if (dateC !== undefined) {
        const cells = rows.slice(body).map((r) => clean(r[+dateC])).filter(Boolean);
        const real = cells.filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c)), typed = cells.filter((c) => /^(1[3-9]|2\d|3[01])[/.-]\d{1,2}[/.-]\d{2,4}$/.test(c));
        if (typed.length && real.length > 1 && real.every((c) => +c.slice(8) <= 12)) {
            const jumps = (f: (c: string) => string | null) => { let n = 0, last = ''; for (const c of cells) { const d = f(c); if (d) { if (last && d < last) n++; last = d; } } return n; };
            const plain = (c: string) => parseDate(c, { order: 'dmy', year });
            swapDates = jumps((c) => swapDay(c) ?? plain(c)) < jumps(plain);
            if (swapDates) flags.push('swapped');
        }
    }

    const rowLabels: Record<string, RowRole> = {};
    const textCols = Object.entries(columns).filter(([, m]) => ['description', 'account', 'party', 'name', 'date', 'reference', 'category'].includes(m.role)).map(([c]) => +c);
    const moneyCols = Object.entries(columns).filter(([, m]) => ['amount', 'amount_in', 'amount_out', 'debit', 'credit', 'balance', 'period_amount', 'price'].includes(m.role)).map(([c]) => +c);
    for (let r = 0; r < rows.length; r++) {
        const row = rows[r];
        const cells = row.map(clean);
        if (headerRow !== null && r < headerRow) { rowLabels[r] = cells.some(Boolean) ? 'title' : 'blank'; continue; }
        if (r === headerRow) { rowLabels[r] = 'header'; continue; }
        if (!cells.some(Boolean)) { rowLabels[r] = 'blank'; continue; }
        const text = textCols.map((c) => cells[c]).filter(Boolean).join(' ') || cells.find((c) => c && !isMoney(c)) || '';
        const nums = moneyCols.filter((c) => money(cells[c]) !== null).length;
        // A repeated header row (statements print the header on every page).
        if (headerRow !== null && cells.filter((c, i) => c && norm(c) === norm(clean(rows[headerRow][i]))).length >= 2) { rowLabels[r] = 'header'; continue; }
        // "Fuel - Total Kabulonga" with a date is a payment at a filling station, not a total.
        const payment = kind === 'money_movements' && dateC !== undefined && !!parseDate(cells[+dateC], { order: dateOrder, year: year ?? 2000 }) && !BARE_TOTAL_RE.test(textCols.filter((c) => c !== +dateC).map((c) => cells[c]).filter(Boolean).join(' '));
        if (payment && (TOTAL_RE.test(text) || /\btotals?\b/i.test(text)) && !OPENING_RE.test(text) && !CLOSING_RE.test(text)) continue;
        if (TOTAL_RE.test(text) || /\btotals?\b/i.test(text) && nums > 0 && text.length < 40) { rowLabels[r] = /grand|overall|net total|^totals?$|year|annual/i.test(text) ? 'total' : 'subtotal'; continue; }
        const stockLine = kind !== 'money_movements' && /stock|inventory/i.test(text);
        if (stockLine && nums) continue;
        if (OPENING_RE.test(text)) { rowLabels[r] = 'opening'; continue; }
        if (CLOSING_RE.test(text)) { rowLabels[r] = 'closing'; continue; }
        // An amount we can't read ("#REF!", "250k") must not make the row disappear.
        if (kind === 'money_movements' && nums === 0 && moneyCols.some((c) => !isNil(cells[c]) && /[\d#=?]/.test(cells[c]))) continue;
        if (nums === 0 && cells.filter(Boolean).length <= 2) {
            // "January", "INCOME", "Current assets"
            const t = cells.filter(Boolean).join(' ');
            if (kind === 'parties' || kind === 'products') continue;
            if (sectionMonth(t) || t.length <= 40) { rowLabels[r] = 'section'; continue; }
            rowLabels[r] = 'note'; continue;
        }
        if (kind === 'money_movements' && nums === 0) { rowLabels[r] = 'note'; continue; }
    }

    // Confidence: how much of the sheet the rules could name.
    const named = Object.values(columns).filter((m) => m.role !== 'ignore' && m.header && roleOfHeader(m.header)).length;
    const total = Object.values(columns).filter((m) => m.role !== 'ignore').length || 1;
    const confidence = Math.round(((named / total) * 0.6 + (kind !== 'ignore' ? 0.3 : 0) + (headerRow !== null ? 0.1 : 0)) * 100) / 100;

    // "Socks", then its sizes: a lone name after a gap is a heading when the sheet does it more than once.
    if (kind === 'products') {
        const filled = (r: number) => (rows[r] ?? []).filter((c) => clean(c)).length;
        const heads = rows.map((_, r) => r).filter((r) => r >= body && !rowLabels[r] && filled(r) === 1 && (r === body || filled(r - 1) === 0) && filled(r + 1) > 0);
        if (heads.length > 1) for (const r of heads) rowLabels[r] = 'section';
    }

    return {
        sheet: sheet.name, use: kind !== 'ignore' && !sheet.hidden, kind, year, dateOrder, headerRow,
        rows: rowLabels, columns, by: 'rules', confidence,
        partyKind: kind === 'parties' ? (/supplier|vendor/.test(lowerTitle) ? 'suppliers' : payroll || /staff|employee/.test(lowerTitle) ? 'employees' : 'customers') : undefined,
        asOf: said.asOf, asFrom: said.from, range: said.range,
        direction: TITLE_IN.test(title) !== TITLE_OUT.test(title) ? (TITLE_IN.test(title) ? 'in' : 'out') : null,
        ...(scale ? { scale } : {}), ...(swapDates ? { swapDates } : {}), ...(flags.length ? { flags } : {}),
        walletLabel: walletLabel(sheet.origin ?? sheet.name),
    };
}

const BARE_TOTAL_RE = /^(sub[\s-]?|grand |net )?totals?(\s+(for|of|month|income|expenses?|receipts?|payments?|in|out|sales|cash|paid|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)*\W*(20\d{2})?$/i;

/** The same cell with day and month exchanged, for dates Excel read the American way; null when it is not such a cell. */
export function swapDay(raw: string): string | null {
    const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m && +m[3] <= 12 ? `${m[1]}-${m[3]}-${m[2]}` : null;
}

/** A sheet called "Jan 2025" or "Sheet1" says nothing about where the money was: every such sheet shares one wallet question. */
function walletLabel(name: string): string {
    const n = clean(name);
    return /^((account |bank )?statement|sheet|table|page|document|export|report|transactions?)\s*\d*$/i.test(n) || sectionMonth(n) || periodOf(n, { order: 'dmy', year: 2000 }) ? 'this file' : n;
}

/** Does any date in a money sheet need a year it doesn't carry? (Day-only or "12/03" dates with no year in the title.) */
export function needsYear(sheet: GridSheet, map: SheetMap): boolean {
    if (map.year || map.range) return false;
    const dc = Object.entries(map.columns).find(([, m]) => m.role === 'date')?.[0];
    if (dc === undefined) return false;
    for (let r = (map.headerRow ?? -1) + 1; r < sheet.rows.length; r++) {
        const v = clean(sheet.rows[r]?.[+dc]);
        if (v && looksLikeDate(v) && !parseDate(v, { order: map.dateOrder })) return true;
        if (/^\d{1,2}$/.test(v)) return true;
    }
    return false;
}
