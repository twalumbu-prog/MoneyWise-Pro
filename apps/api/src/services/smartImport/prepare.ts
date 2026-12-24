import type { Grid, GridSheet } from './types';
import { clean, isMoney, looksLikeDate } from './parse';
import { findHeader, roleOfHeader } from './label';

/**
 * Before labelling: a sheet that holds more than one table becomes one sheet per table, because one set of column labels can't
 * describe two tables. Handles tables side by side (receipts on the left, payments on the right; assets | liabilities) and one
 * under the other with different columns. Cells are only moved, never changed.
 */
export function prepareGrid(grid: Grid): Grid {
    const out: GridSheet[] = [];
    for (const s of grid.sheets) for (const a of sideBySide(s)) out.push(...stacked(a));
    const seen = new Set<string>();
    for (const s of out) { let n = s.name, i = 2; while (seen.has(n)) n = `${s.name} (${i++})`; s.name = n; seen.add(n); }
    return { sheets: out };
}

const MONEY = new Set(['amount', 'amount_in', 'amount_out', 'debit', 'credit']);
const cut = (rows: string[][], from: number, to: number) => rows.map((r) => r.slice(from, to));

function sideBySide(s: GridSheet): GridSheet[] {
    const h = findHeader(s.rows);
    const width = Math.max(0, ...s.rows.slice(0, 200).map((r) => r.length));
    let at = -1;
    if (h !== null) {
        const roles = Array.from({ length: width }, (_, c) => roleOfHeader(clean(s.rows[h][c])));
        const first = roles.indexOf('date');
        for (let c = first + 2; first >= 0 && c < width; c++) {
            if (roles[c] === 'date' && roles.slice(first, c).some((r) => r && MONEY.has(r)) && roles.slice(c).some((r) => r && MONEY.has(r)) && clean(s.rows[h][c]) .toLowerCase() === clean(s.rows[h][first]).toLowerCase()) { at = c; break; }
        }
    }
    // A two-sided statement: name, amount | name, amount.
    if (at < 0 && !s.rows.some((r) => r.some((c) => looksLikeDate(c) && /[/.-]/.test(c) && r.length > 1 && r.filter((x) => clean(x)).length > 2))) {
        const kinds = Array.from({ length: width }, (_, c) => {
            const v = s.rows.map((r) => clean(r[c])).filter(Boolean);
            const m = v.filter((x) => isMoney(x)).length;
            return v.length < 2 ? '' : m >= v.length / 2 ? 'n' : 't';
        });
        const used = kinds.map((k, c) => ({ k, c })).filter((x) => x.k);
        const words = (c: number) => s.rows.slice(0, 8).map((r) => clean(r[c])).join(' ').toLowerCase();
        if (used.map((x) => x.k).join('') === 'tntn' && /asset|expen|payment|debit/.test(`${words(used[0].c)} ${words(used[2].c)}`) && /liabilit|equity|capital|income|receipt|credit/.test(`${words(used[0].c)} ${words(used[2].c)}`)) at = used[2].c;
    }
    if (at < 0) return [s];
    // Titles written once across the top belong to both halves.
    const top = h ?? 0;
    const shared = (i: number) => i < top && s.rows[i].filter((c) => clean(c)).length === 1;
    const side = (from: number, to: number) => cut(s.rows, from, to).map((r, i) => (shared(i) ? [clean(s.rows[i].find((c) => clean(c)))] : r));
    const label = (rows: string[][], other: string) => { for (let i = Math.max(0, top - 2); i <= top; i++) { const t = shared(i) ? '' : clean(rows[i]?.find((c) => clean(c))); if (t && !roleOfHeader(t)?.match(/date|description/)) return t.charAt(0) + t.slice(1).toLowerCase(); if (t && i < top) return t; } return other; };
    const L = side(0, at), R = side(at, width);
    return [{ ...s, name: `${s.name} · ${label(L, 'left')}`, rows: L, origin: s.origin ?? s.name }, { ...s, name: `${s.name} · ${label(R, 'right')}`, rows: R, origin: s.origin ?? s.name }];
}

function stacked(s: GridSheet): GridSheet[] {
    const h = findHeader(s.rows);
    if (h === null) return [s];
    const sig = (r: string[]) => r.map((c) => roleOfHeader(clean(c)) ?? '').join('|').replace(/\|+$/, '');
    let current = sig(s.rows[h]);
    const cuts: number[] = [];
    for (let i = h + 2; i < s.rows.length; i++) {
        const cells = s.rows[i].map(clean).filter(Boolean);
        if (cells.length < 3 || cells.some((c) => isMoney(c) || looksLikeDate(c))) continue;
        const roles = s.rows[i].map((c) => roleOfHeader(clean(c))).filter(Boolean) as string[];
        if (roles.length < 3 || roles.length < cells.length * 0.7 || new Set(roles).size < 3 || !roles.some((r) => MONEY.has(r) || ['price', 'balance', 'phone'].includes(r))) continue;
        const now = sig(s.rows[i]);
        if (now === current) continue;
        let from = i;
        // The heading of the second table is the line or two just above it.
        while (from > h + 1 && from > i - 3 && s.rows[from - 1].filter((c) => clean(c)).length === 1) from--;
        cuts.push(from); current = now;
    }
    if (!cuts.length) return [s];
    const titles = s.rows.slice(0, h).filter((r) => r.some((c) => clean(c)));
    const parts = [s.rows.slice(0, cuts[0]), ...cuts.map((c, k) => [...titles, ...s.rows.slice(c, cuts[k + 1])])];
    return parts.map((rows, k) => ({ ...s, name: k ? `${s.name} (table ${k + 1})` : s.name, rows, origin: s.origin ?? s.name }));
}
