import type { ColumnMap, ColumnRole, DateOrder, GridSheet, RowRole, SheetKind, SheetMap } from './types';
import { clean, isMoney, looksLikeDate, money, norm, periodOf, monthOf, parseDate } from './parse';

/**
 * First reading of a sheet with rules only (fast, free, and what the AI then checks). Finds the header, names each column,
 * labels title / section / subtotal / opening / closing rows, and guesses what the sheet is. The AI pass (ai.ts) may replace
 * any of it; the person can change all of it.
 */

const HEADER_WORDS: Record<string, ColumnRole> = {};
const add = (role: ColumnRole, words: string[]) => words.forEach((w) => { HEADER_WORDS[norm(w)] = role; });
add('date', ['date', 'txn date', 'transaction date', 'trans date', 'value date', 'posting date', 'entry date', 'day', 'dated', 'date paid', 'payment date', 'completion time', 'time']);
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
add('party', ['customer', 'client', 'supplier', 'vendor', 'payee', 'paid to', 'received from', 'from', 'to', 'name of payer', 'sender', 'recipient', 'student', 'pupil', 'employee name', 'debtor', 'creditor']);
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
add('note', ['note', 'notes', 'status', 'approved by', 'signature', 'sign', 'checked']);

/** Column headers that name a money place: these become money columns with that wallet. */
const WALLET_WORDS = /\b(cash|bank|airtel|mtn|zamtel|mobile|momo|zanaco|fnb|stanbic|absa|indo|natsave|atlas|access|ecobank|investrust|ubzn?|izb|first capital|lenco|moneywise|wallet|petty cash|till)\b/i;

const TOTAL_RE = /^(sub[\s-]?total|total|totals|grand total|net total|month total|totals for|total for)\b/i;
const OPENING_RE = /\b(opening( balance)?|balance b\/?[fd]|b\/?[fd]|brought forward|bal(ance)? brought|balance at start|start(ing)? balance)\b/i;
const CLOSING_RE = /\b(closing( balance)?|balance c\/?[fd]|c\/?[fd]|carried forward|balance carried|balance at end|end(ing)? balance)\b/i;

const IN_WORDS = /\b(in|received|receipts?|deposits?|paid in|collected|takings|inflows?)\b/i;
const OUT_WORDS = /\b(out|paid|payments?|withdrawals?|spent|outflows?|expenses?)\b/i;

const roleOfHeader = (h: string): ColumnRole | null => {
    const n = norm(h);
    if (!n) return null;
    if (HEADER_WORDS[n]) return HEADER_WORDS[n];
    // "Mobile in", "Airtel received", "Bank payments": a wallet word plus a direction.
    if (WALLET_WORDS.test(h)) { if (IN_WORDS.test(h)) return 'amount_in'; if (OUT_WORDS.test(h) && !/paid (by|from|via)/i.test(h)) return 'amount_out'; }
    // "Amount (ZMW)", "Debit K", "Cash in (K)"
    const stripped = norm(h.replace(/\((k|zmw|kwacha|usd)\)|\b(k|zmw|kwacha)\b/gi, ''));
    if (HEADER_WORDS[stripped]) return HEADER_WORDS[stripped];
    for (const [w, role] of Object.entries(HEADER_WORDS)) if (w.length >= 5 && n.startsWith(w)) return role;
    return null;
};

export function nonEmpty(row: string[]): number { return row.filter((c) => clean(c) !== '').length; }

function findHeader(rows: string[][]): number | null {
    let best = -1, bestScore = 1;
    for (let i = 0; i < Math.min(rows.length, 20); i++) {
        const cells = rows[i].map(clean).filter(Boolean);
        if (cells.length < 2) continue;
        let score = 0;
        for (const c of cells) {
            if (roleOfHeader(c)) score += 2;
            else if (periodOf(c, { order: 'dmy', year: null }) && !isMoney(c.replace(/\d{4}/, ''))) score += 1;
            else if (!isMoney(c) && !looksLikeDate(c) && c.length < 30) score += 0.25;
            if (isMoney(c) && !/^(19|20)\d{2}$/.test(c)) score -= 1.5;
        }
        if (score > bestScore) { best = i; bestScore = score; }
    }
    return best >= 0 ? best : null;
}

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
    const header = headerRow !== null ? rows[headerRow] : [];
    const width = Math.max(0, ...rows.slice(0, 300).map((r) => r.length));
    const body = headerRow !== null ? headerRow + 1 : 0;

    // Date order: any first part > 12 means day-first; any second part > 12 means month-first.
    let dmy = 0, mdy = 0;
    for (const r of rows.slice(body, body + 300)) for (const c of r) {
        const m = clean(c).match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}$/);
        if (m) { if (+m[1] > 12) dmy++; if (+m[2] > 12) mdy++; }
    }
    const dateOrder: DateOrder = mdy > dmy ? 'mdy' : 'dmy';

    const columns: Record<string, ColumnMap> = {};
    for (let c = 0; c < width; c++) {
        const h = clean(header[c]);
        const p = profile(rows, c, body);
        let role: ColumnRole | null = roleOfHeader(h);
        let wallet: string | null = null;
        let period: ColumnMap['period'] = null;
        const per = h ? periodOf(h, { year, order: dateOrder }) : null;
        if (per && p.num >= Math.max(1, p.text) && (!role || role === 'amount')) { role = 'period_amount'; period = { start: per.grain === 'day' ? null : per.start, end: per.end }; }
        if (!role && h && WALLET_WORDS.test(h) && p.num > 0) role = 'amount';
        if (role === 'amount' || role === 'amount_in' || role === 'amount_out') {
            const w = h.match(WALLET_WORDS);
            if (w) wallet = `?${h.replace(/\b(in|out|received|paid|receipts|payments|\(k\)|zmw|k)\b/gi, '').replace(/[()]/g, '').trim() || w[0]}`;
        }
        if (!role) {
            if (p.n === 0) role = 'ignore';
            else if (p.email > p.n / 2) role = 'email';
            else if (p.phone > p.n / 2) role = 'phone';
            else if (p.date > p.n / 2) role = 'date';
            else if (p.num > p.n / 2) role = 'amount';
            else role = 'description';
        }
        if (role === 'date' && p.date + p.num < p.n / 3 && p.text > p.n / 2) role = 'description';
        // A header word that names text ("Mobile", "Contact") over a column of amounts: it's money.
        if (['phone', 'email', 'name', 'party', 'address', 'description', 'wallet'].includes(role) && p.n > 0 && p.num > p.n * 0.6 && p.phone === 0) {
            role = IN_WORDS.test(h) ? 'amount_in' : OUT_WORDS.test(h) ? 'amount_out' : 'amount';
        }
        if (role === 'amount_in' || role === 'amount_out' || role === 'amount') {
            const w = h.match(WALLET_WORDS);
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

    const roleSet = new Set(Object.values(columns).map((m) => m.role));
    const has = (r: ColumnRole) => roleSet.has(r);
    const periodCols = Object.values(columns).filter((m) => m.role === 'period_amount').length;
    const lowerTitle = title.toLowerCase();

    let kind: SheetKind;
    if (/profit|loss|income statement|p ?& ?l|revenue and expen|statement of (comprehensive )?income|trading account/.test(lowerTitle)) kind = 'period_totals';
    else if (/balance sheet|trial balance|financial position|statement of position|net worth|balances/.test(lowerTitle)) kind = 'balances';
    else if (/customer|client|debtor list|supplier list|suppliers|staff|employee|contacts|students/.test(lowerTitle) && (has('name') || has('party')) && !has('date')) kind = 'parties';
    else if (/product|price list|stock|inventory|items|menu|services/.test(lowerTitle) && (has('price') || has('name')) && !has('date')) kind = 'products';
    else if (/journal|general ledger|gl report|ledger report/.test(lowerTitle) && has('debit') && (has('account') || has('account_code'))) kind = 'journals';
    else if (has('date') && (has('debit') || has('credit')) && (has('account') || has('account_code')) && has('reference')) kind = 'journals';
    else if (periodCols > 0) kind = 'period_totals';
    else if (has('date') && (has('amount') || has('amount_in') || has('amount_out') || has('debit') || has('credit'))) kind = 'money_movements';
    else if ((has('account') || has('description') || has('account_code')) && (has('debit') || has('credit') || has('balance') || has('amount'))) kind = 'balances';
    else if ((has('name') || has('party')) && (has('phone') || has('email'))) kind = 'parties';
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
    // In balances / P&L files the account column is usually called "Description" or has no header.
    if (kind === 'balances' || kind === 'period_totals') {
        const acct = Object.values(columns).find((m) => m.role === 'account');
        if (!acct) { const d = Object.values(columns).find((m) => m.role === 'description' || m.role === 'party' || m.role === 'name'); if (d) d.role = 'account'; }
        for (const m of Object.values(columns)) if (m.role === 'amount' && kind === 'balances') m.role = 'balance';
    }
    if (kind === 'parties' || kind === 'products') {
        const nm = Object.values(columns).find((m) => m.role === 'name');
        if (!nm) { const d = Object.values(columns).find((m) => m.role === 'party' || m.role === 'description'); if (d) d.role = 'name'; }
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
        if (TOTAL_RE.test(text) || /\btotals?\b/i.test(text) && nums > 0 && text.length < 40) { rowLabels[r] = /grand|overall|net total|^totals?$|year|annual/i.test(text) ? 'total' : 'subtotal'; continue; }
        if (OPENING_RE.test(text)) { rowLabels[r] = 'opening'; continue; }
        if (CLOSING_RE.test(text)) { rowLabels[r] = 'closing'; continue; }
        if (nums === 0 && cells.filter(Boolean).length <= 2) {
            // "January", "INCOME", "Current assets"
            const t = cells.filter(Boolean).join(' ');
            if (kind === 'parties' || kind === 'products') continue;
            if (sectionMonth(t) || t.length <= 40) { rowLabels[r] = 'section'; continue; }
            rowLabels[r] = 'note'; continue;
        }
        if (kind === 'money_movements' && nums === 0) { rowLabels[r] = 'note'; continue; }
        // A repeated header row (statements print the header on every page).
        if (headerRow !== null && cells.filter((c, i) => c && norm(c) === norm(clean(header[i]))).length >= 2) { rowLabels[r] = 'header'; continue; }
    }

    // Confidence: how much of the sheet the rules could name.
    const named = Object.values(columns).filter((m) => m.role !== 'ignore' && m.header && roleOfHeader(m.header)).length;
    const total = Object.values(columns).filter((m) => m.role !== 'ignore').length || 1;
    const confidence = Math.round(((named / total) * 0.6 + (kind !== 'ignore' ? 0.3 : 0) + (headerRow !== null ? 0.1 : 0)) * 100) / 100;

    return {
        sheet: sheet.name, use: kind !== 'ignore', kind, year, dateOrder, headerRow,
        rows: rowLabels, columns, by: 'rules', confidence,
        partyKind: kind === 'parties' ? (/supplier|vendor/.test(lowerTitle) ? 'suppliers' : /staff|employee/.test(lowerTitle) ? 'employees' : 'customers') : undefined,
        asOf: null,
    };
}

/** Does any date in a money sheet need a year it doesn't carry? (Day-only or "12/03" dates with no year in the title.) */
export function needsYear(sheet: GridSheet, map: SheetMap): boolean {
    if (map.year) return false;
    const dc = Object.entries(map.columns).find(([, m]) => m.role === 'date')?.[0];
    if (dc === undefined) return false;
    for (let r = (map.headerRow ?? -1) + 1; r < sheet.rows.length; r++) {
        const v = clean(sheet.rows[r]?.[+dc]);
        if (v && looksLikeDate(v) && !parseDate(v, { order: map.dateOrder })) return true;
        if (/^\d{1,2}$/.test(v)) return true;
    }
    return false;
}
