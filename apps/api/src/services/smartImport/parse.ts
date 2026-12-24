import type { DateOrder } from './types';

/** Pure text → value helpers. No database, so the engine runs in tests and in the browser-free scenario script. */

export const r2 = (n: number) => Math.round(n * 100) / 100;
export const norm = (s: string) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
export const clean = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();

const CURRENCY = 'zmw|zmk|zk|kwacha|usd|us\\$|gbp|eur|zar|k|\\$|£|€';
const PREFIX = new RegExp(`^(?:${CURRENCY})\\.?\\s*(?=[-(\\d.])`, 'i'), SUFFIX = new RegExp(`(?<=[\\d)])\\s*(?:${CURRENCY.replace('|k|', '|')}|/=|/-)$`, 'i');

/** A "Cr" or "Dr" written after a figure, as bank statements and trial balances do. */
export const crdr = (raw: unknown): 'cr' | 'dr' | null => { const m = clean(raw).match(/\d\)?\s*(cr|dr)\.?$/i); return m ? (m[1].toLowerCase() as 'cr' | 'dr') : null; };

/** Cells that say "nothing here" rather than an amount we failed to read. */
export const isNil = (raw: unknown) => /^([-–—.]+|nil|none|n\/?a|null|zero|free)?$/i.test(clean(raw));

/**
 * "1,234.50", "(1 234,50)", "K1,234", "ZMW300", "350/=", "-50", "50 Cr", "1.5k" → number; blank, "-", or text → null.
 * A Cr/Dr mark does not change the sign (what it means depends on the file): see crdr(). "250k" is null: it may be K250 or K250,000.
 */
export function money(raw: unknown): number | null {
    let s = clean(raw);
    if (!s || !/\d/.test(s)) return null;
    let neg = false;
    s = s.replace(/\s*(cr|dr)\.?$/i, '');
    // Signs, brackets and the currency can come in any order: "-K250", "K(250)", "(K 250)".
    for (let i = 0; i < 3; i++) {
        if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1).trim(); }
        if (/^[-−]\s*/.test(s)) { neg = true; s = s.replace(/^[-−]\s*/, ''); }
        if (/\d\s*[-−]$/.test(s)) { neg = true; s = s.replace(/\s*[-−]$/, ''); }
        s = s.replace(/^\+\s*/, '').replace(PREFIX, '').replace(SUFFIX, '').trim();
    }
    const k = s.match(/^(\d{1,3}\.\d{1,2})\s*k$/i);
    if (k) return r2((neg ? -1 : 1) * Number(k[1]) * 1000);
    if (!/^[\d.,' ]+$/.test(s)) return null;
    if (/[ ']/.test(s)) { if (!/^\d{1,3}([ ']\d{3})+([.,]\d{1,2})?$/.test(s)) return null; s = s.replace(/[ ']/g, ''); }
    // Phone, account and till numbers are not money.
    if (/^0\d{4,}$/.test(s) || /^\d{11,}$/.test(s)) return null;
    if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    else if (s.includes(',') && /,\d{1,2}$/.test(s)) s = s.replace(',', '.');
    else s = s.replace(/,/g, '');
    if ((s.match(/\./g) || []).length > 1) return null;
    const n = Number(s);
    if (!Number.isFinite(n)) return null;
    return r2(neg ? -n : n);
}

export const isMoney = (raw: unknown) => money(raw) !== null;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export function monthOf(word: string): number | null {
    const w = word.toLowerCase().replace(/[^a-z]/g, '').slice(0, 3);
    const i = MONTHS.indexOf(w);
    return i >= 0 ? i + 1 : null;
}
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const validDay = (y: number, m: number, d: number) => m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
export const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const monthEnd = (y: number, m: number) => iso(y, m, lastDay(y, m));

export interface DateContext { order: DateOrder; year?: number | null; month?: number | null }

/**
 * Reads a date the way people write them in cash books: ISO, 12/03/2024, 12-Mar-24, "3 Jan", "Jan 3, 2024", an Excel serial,
 * or only a day ("12") under a month heading. Returns null when it can't be sure of the year.
 */
export function parseDate(raw: unknown, ctx: DateContext): string | null {
    // "Mon 6 Jan 2025", "Tuesday 07/01/2025": the day name adds nothing.
    const s = clean(raw).replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*[.,]?\s+/i, '');
    if (!s) return null;
    let m: RegExpMatchArray | null;
    if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/))) return validDay(+m[1], +m[2], +m[3]) ? iso(+m[1], +m[2], +m[3]) : null;
    if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:\s.*)?$/))) {
        let a = +m[1], b = +m[2], y = +m[3]; if (y < 100) y += 2000;
        let d: number, mo: number;
        if (ctx.order === 'ymd') return null;
        if (a > 12) { d = a; mo = b; } else if (b > 12) { mo = a; d = b; } else if (ctx.order === 'mdy') { mo = a; d = b; } else { d = a; mo = b; }
        return validDay(y, mo, d) ? iso(y, mo, d) : null;
    }
    // 12 Mar 2024 / 12-Mar-24 / 12 March
    if ((m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s\-/.]+([a-z]{3,9})\.?(?:[\s\-/.,]+(\d{2,4}))?$/i))) {
        const mo = monthOf(m[2]); if (!mo) return null;
        let y = m[3] ? +m[3] : (ctx.year ?? null); if (y !== null && y < 100) y += 2000;
        if (!y) return null;
        return validDay(y, mo, +m[1]) ? iso(y, mo, +m[1]) : null;
    }
    // Mar 12, 2024 / March 12
    if ((m = s.match(/^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{2,4}))?$/i))) {
        const mo = monthOf(m[1]); if (!mo) return null;
        let y = m[3] ? +m[3] : (ctx.year ?? null); if (y !== null && y < 100) y += 2000;
        if (!y) return null;
        return validDay(y, mo, +m[2]) ? iso(y, mo, +m[2]) : null;
    }
    // dd/mm with no year
    if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})$/)) && ctx.year) {
        let a = +m[1], b = +m[2], d: number, mo: number;
        if (a > 12) { d = a; mo = b; } else if (b > 12) { mo = a; d = b; } else if (ctx.order === 'mdy') { mo = a; d = b; } else { d = a; mo = b; }
        return validDay(ctx.year, mo, d) ? iso(ctx.year, mo, d) : null;
    }
    // Excel serial day number
    if (/^\d{5}(\.\d+)?$/.test(s)) {
        const n = Math.floor(+s);
        if (n > 20000 && n < 80000) { const d = new Date(Date.UTC(1899, 11, 30) + n * 86400000); return d.toISOString().slice(0, 10); }
    }
    // Only a day, under a month heading
    if (/^\d{1,2}$/.test(s) && ctx.year && ctx.month) return validDay(ctx.year, ctx.month, +s) ? iso(ctx.year, ctx.month, +s) : null;
    return null;
}

/** Does this text look like a date at all (so a column can be called a date column even before the year is known)? */
export function looksLikeDate(raw: unknown): boolean {
    const s = clean(raw).replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*[.,]?\s+/i, '');
    if (!s) return false;
    return /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/.test(s)
        || /^\d{1,2}[/-]\d{1,2}$/.test(s) || /^\d{1,2}([-/.])\d{1,2}\1\d{2,4}(\s+\d{1,2}:\d{2}.*)?$/.test(s)
        || /^\d{1,2}(st|nd|rd|th)?[\s\-/.]+[a-z]{3,9}\.?([\s\-/.,]+\d{2,4})?$/i.test(s) && !!monthOf(s.replace(/^[\d\s\-/.]+(st|nd|rd|th)?/i, ''))
        || /^[a-z]{3,9}\.?\s+\d{1,2}(st|nd|rd|th)?(,?\s+\d{2,4})?$/i.test(s) && !!monthOf(s);
}

/** A heading naming a period: "2024", "FY 2024", "Dec 2024", "31/12/2024", "January", "Jan-24", "Q1 2024", "2023/24". */
export function periodOf(raw: unknown, ctx: { year?: number | null; order: DateOrder }): { start: string; end: string; grain: 'year' | 'month' | 'quarter' | 'day' } | null {
    const s = clean(raw).replace(/^(fy|year|ye|as at|as of|at)\s*/i, '');
    let m: RegExpMatchArray | null;
    if ((m = s.match(/^(19|20)(\d{2})$/))) { const y = +(m[1] + m[2]); return { start: iso(y, 1, 1), end: iso(y, 12, 31), grain: 'year' }; }
    if ((m = s.match(/^(19|20)(\d{2})\s*[/-]\s*(\d{2}|(19|20)\d{2})$/))) {
        // A split financial year "2023/24": assume it ends on the later year's last day of June? No: ends 31 Dec of the later year is wrong for most.
        // Zambian businesses mostly use the calendar year; split years are read as ending on the later year's 31 March only when stated, so
        // keep it simple and honest: treat as the later calendar year and let the person correct it.
        const y = +(m[1] + m[2]) + 1; return { start: iso(y - 1, 1, 1), end: iso(y, 12, 31), grain: 'year' };
    }
    if ((m = s.match(/^q([1-4])\s*[-/ ]?\s*((19|20)\d{2})$/i))) { const q = +m[1], y = +m[2]; return { start: iso(y, q * 3 - 2, 1), end: monthEnd(y, q * 3), grain: 'quarter' }; }
    if ((m = s.match(/^([a-z]{3,9})\.?[\s\-/,]*((19|20)?\d{2})$/i)) && monthOf(m[1])) {
        let y = +m[2]; if (y < 100) y += 2000; const mo = monthOf(m[1])!;
        return { start: iso(y, mo, 1), end: monthEnd(y, mo), grain: 'month' };
    }
    if ((m = s.match(/^([a-z]{3,9})$/i)) && monthOf(m[1]) && ctx.year && /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(m[1])) {
        const mo = monthOf(m[1])!; return { start: iso(ctx.year, mo, 1), end: monthEnd(ctx.year, mo), grain: 'month' };
    }
    const d = parseDate(s, { order: ctx.order, year: ctx.year });
    if (d && /\d{4}/.test(s)) return { start: d, end: d, grain: 'day' };
    return null;
}

export const fingerprint = (wallet: string, date: string, amount: number, direction: 'in' | 'out', text: string | null) =>
    `${wallet}|${date}|${r2(amount).toFixed(2)}|${direction}|${norm(text || '').slice(0, 40)}`;

export const daysBetween = (a: string, b: string) => Math.round(Math.abs(Date.parse(a) - Date.parse(b)) / 86400000);

/** Words that tell what kind of account a name is, for files that don't say. */
export function guessAccountType(name: string, section?: string | null): string | null {
    const t = `${section || ''} ${name}`.toLowerCase();
    const s = (section || '').toLowerCase();
    if (/liabilit|payable|creditor/.test(s)) return 'LIABILITY';
    if (/equity|capital|reserve/.test(s)) return 'EQUITY';
    if (/asset/.test(s)) return 'ASSET';
    if (/income|revenue|sales|turnover|receipts/.test(s)) return 'INCOME';
    if (/expense|expenditure|overhead|cost|payment/.test(s)) return 'EXPENSE';
    if (/receivable|debtor|prepay|deposit paid/.test(t)) return 'ASSET';
    if (/payable|creditor|accrual|overdraft|loan|borrowing|vat|tax due|paye|napsa|nhima|liabilit/.test(t)) return 'LIABILITY';
    if (/capital|equity|retained|reserve|drawing|share/.test(t)) return 'EQUITY';
    if (/cost of (goods|sales)|cogs|purchases/.test(t)) return 'EXPENSE';
    if (/sales|revenue|income|turnover|fees received|commission received|interest received/.test(t)) return 'INCOME';
    if (/cash|bank|wallet|airtel|mtn|zamtel|stock|inventory|equipment|vehicle|furniture|building|land|computer|machinery|asset|investment|debtors/.test(t)) return 'ASSET';
    if (/expense|rent|salar|wage|fuel|transport|electric|water|airtime|internet|repair|maint|stationery|depreciation|insurance|advert|bank charge|fees|allowance|food|travel|license|licence|subscription|security|cleaning|utilities/.test(t)) return 'EXPENSE';
    return null;
}

/** On a profit and loss every line is income or an expense: opening stock and tax are costs there, not assets and liabilities. */
export function guessResultType(name: string, section?: string | null): string | null {
    const t = guessAccountType(name, section);
    if (t === 'INCOME' || t === 'EXPENSE') return t;
    if (/stock|inventory|\btax\b|taxes|\bpaye\b|napsa|nhima|loan interest|wages|labour|material/i.test(name)) return 'EXPENSE';
    return null;
}

/** Ditto marks and "do": the same as the line above. */
export const isDitto = (raw: unknown) => /^(["”“″〃]+|'{2}|-?\s*(do|ditto)\.?\s*-?|-\s*["”]\s*-)$/i.test(clean(raw));

export const DEBIT_NORMAL = (t: string | null) => t === 'ASSET' || t === 'EXPENSE';
