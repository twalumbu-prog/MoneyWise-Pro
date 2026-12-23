import type {
    BalanceRecord, Check, ColumnMap, Grid, GridSheet, ImportRecord, Issue, JournalRecord, MovementRecord, Normalised, OrgContext,
    PartyRecord, PeriodTotalRecord, ProductRecord, RowRole, SessionState, SheetMap, Summary,
} from './types';
import { clean, daysBetween, DEBIT_NORMAL, fingerprint, guessAccountType, money, norm, parseDate, r2 } from './parse';
import { sectionMonth, needsYear } from './label';

/**
 * Applies the file map and every edit to the raw grid and produces the canonical records, the checks and the issues.
 * Deterministic and pure: the same grid + state + org context always gives the same answer, so the preview the person
 * confirms is exactly what gets posted.
 */

const fmt = (n: number) => `K${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const MONEY_ROLES = new Set(['amount', 'amount_in', 'amount_out', 'debit', 'credit', 'balance', 'period_amount']);
const COMPUTED_LINE = /^(gross|net|operating) (profit|loss|income|assets|surplus|deficit)|^(total|sub ?total)\b|^profit (before|after|for)|^(surplus|deficit) for/i;

export function cellKey(sheet: string, row: number, col: number) { return `${sheet}|${row}|${col}`; }

export function effectiveSheet(sheet: GridSheet, edits: Record<string, string>): GridSheet {
    const prefix = `${sheet.name}|`;
    const mine = Object.entries(edits).filter(([k]) => k.startsWith(prefix));
    if (!mine.length) return sheet;
    const rows = sheet.rows.map((r) => r.slice());
    for (const [k, v] of mine) {
        const [ri, ci] = k.slice(prefix.length).split('|').map(Number);
        if (!Number.isInteger(ri) || !Number.isInteger(ci) || ri < 0 || ci < 0) continue;
        while (rows.length <= ri) rows.push([]);
        while (rows[ri].length <= ci) rows[ri].push('');
        rows[ri][ci] = v;
    }
    return { name: sheet.name, rows };
}

export function roleOfRow(map: SheetMap, r: number, row: string[]): RowRole {
    const explicit = map.rows[String(r)];
    if (explicit) return explicit;
    if (map.headerRow !== null && r < map.headerRow) return row.some((c) => clean(c)) ? 'title' : 'blank';
    if (r === map.headerRow) return 'header';
    if (!row.some((c) => clean(c))) return 'blank';
    return 'data';
}

const colsOf = (map: SheetMap, ...roles: string[]) => Object.entries(map.columns).filter(([, m]) => roles.includes(m.role)).map(([c, m]) => ({ c: +c, m }));

/** Wallet key for a money column: explicit, mapped by the person, or matched to one of the org's wallets by name. */
export function resolveWallet(label: string | null | undefined, state: SessionState, ctx: OrgContext, sheetName: string): string {
    let l = label ?? `?${sheetName}`;
    if (!l.startsWith('?')) return l;
    const name = l.slice(1).trim();
    const mapped = state.wallets[name.toLowerCase()];
    if (mapped) return mapped;
    const n = norm(name);
    const exact = ctx.wallets.find((w) => norm(w.name) === n);
    if (exact) return exact.key;
    const contains = ctx.wallets.filter((w) => n && (norm(w.name).includes(n) || n.includes(norm(w.name))));
    if (contains.length === 1) return contains[0].key;
    if (/^(petty)?cash$/.test(n)) { const c = ctx.wallets.filter((w) => w.kind === 'cash'); if (c.length === 1) return c[0].key; }
    if (/^bank$/.test(n)) { const b = ctx.wallets.filter((w) => w.kind === 'bank'); if (b.length === 1) return b[0].key; }
    // A named network matches that network's wallet; a bare "Mobile" could be any of them, so it is asked.
    if (/airtel|mtn|zamtel/.test(n)) { const m = ctx.wallets.filter((w) => w.kind === 'mobile' && norm(w.name).includes((n.match(/airtel|mtn|zamtel/) || [''])[0])); if (m.length === 1) return m[0].key; }
    return `?${name}`;
}

/** An account named in the file → an account id, 'new:TYPE' when the person chose to create it, or null. */
export function resolveAccount(name: string, code: string | null, state: SessionState, ctx: OrgContext, typeHint: string | null = null): { id: string | null; type: string | null } {
    const key = clean(name).toLowerCase();
    const m = state.accounts[key] ?? (code ? state.accounts[`#${clean(code).toLowerCase()}`] : undefined);
    if (m?.accountId) { const a = ctx.accounts.find((x) => x.id === m.accountId); return { id: m.accountId, type: a?.type ?? typeHint }; }
    if (m?.create) return { id: `new:${m.create.type}`, type: m.create.type };
    if (code) { const a = ctx.accounts.find((x) => x.code && x.code.trim().toLowerCase() === clean(code).toLowerCase()); if (a) return { id: a.id, type: a.type }; }
    const n = norm(name);
    if (n) {
        const a = ctx.accounts.find((x) => norm(x.name) === n);
        if (a) return { id: a.id, type: a.type };
    }
    return { id: null, type: typeHint };
}

/** Best existing accounts for a name the file used, for "Did you mean" answers. */
export function similarAccounts(name: string, ctx: OrgContext, type: string | null, limit = 3) {
    const words = new Set(clean(name).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2));
    return ctx.accounts
        .map((a) => {
            const aw = a.name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
            let s = aw.filter((w) => words.has(w) || [...words].some((x) => x.startsWith(w.slice(0, 4)) || w.startsWith(x.slice(0, 4)))).length;
            if (type && a.type === type) s += 0.5;
            return { a, s };
        })
        .filter((x) => x.s >= 1)
        .sort((x, y) => y.s - x.s)
        .slice(0, limit)
        .map((x) => x.a);
}

interface Acc { records: ImportRecord[]; issues: Issue[]; checks: Check[]; rowRoles: Record<string, RowRole[]> }

// ─── Money movements ───────────────────────────────────────────────────────────────────────────────

function movementsOf(sheet: GridSheet, map: SheetMap, state: SessionState, ctx: OrgContext, acc: Acc) {
    const dateCol = colsOf(map, 'date')[0]?.c ?? -1;
    const descCols = colsOf(map, 'description').map((x) => x.c);
    const refCol = colsOf(map, 'reference')[0]?.c ?? -1;
    const partyCol = colsOf(map, 'party', 'name')[0]?.c ?? -1;
    const catCol = colsOf(map, 'category', 'account')[0]?.c ?? -1;
    const moneyCols = colsOf(map, 'amount', 'amount_in', 'amount_out');
    const balCol = colsOf(map, 'balance')[0]?.c ?? -1;
    const walletCol = colsOf(map, 'wallet')[0]?.c ?? -1;
    let rowWallet = '';
    // A money column with its own wallet (a "Cash in" column) wins; otherwise the row's "Paid by" cell; otherwise the sheet's wallet.
    const walletOf = (m: ColumnMap) => resolveWallet(m.wallet || (rowWallet ? `?${rowWallet}` : null), state, ctx, map.sheet);
    const roles: RowRole[] = [];

    let month: number | null = null, lastDate: string | null = null;
    const blockSum = new Map<number, number>(), allSum = new Map<number, number>();
    let blockStart = -1, openingSums = new Map<number, number>();
    let runBal: number | null = null, balanceBreak: { row: number; expected: number; found: number } | null = null;
    let openingTotal = 0, totalIn = 0, totalOut = 0, closing: { row: number; value: number } | null = null;
    const walletsUsed = new Set<string>();

    for (let r = 0; r < sheet.rows.length; r++) {
        const row = sheet.rows[r] ?? [];
        const role = roleOfRow(map, r, row);
        roles[r] = role;
        const cell = (c: number) => (c >= 0 ? clean(row[c]) : '');
        if (role === 'section') {
            const t = row.map(clean).filter(Boolean).join(' ');
            const sm = sectionMonth(t); if (sm) month = sm;
            blockSum.clear(); blockStart = r; continue;
        }
        if (role === 'header' || role === 'title' || role === 'blank' || role === 'note' || role === 'ignore') continue;
        if (role === 'subtotal' || role === 'total') {
            for (const { c, m } of moneyCols) {
                const shown = money(cell(c)); if (shown === null) continue;
                // A total may cover the block above it or everything so far, with or without the opening balance.
                const op = openingSums.get(c) ?? 0;
                const base = role === 'total' ? (allSum.get(c) ?? 0) : (blockSum.get(c) ?? 0);
                const tries = [base, base + op, allSum.get(c) ?? 0, (allSum.get(c) ?? 0) + op, blockSum.get(c) ?? 0, (blockSum.get(c) ?? 0) + op].map(r2);
                const ok = tries.some((t) => Math.abs(t - Math.abs(shown)) < 0.01);
                const label = row.map(clean).find((x) => x && money(x) === null) || (role === 'total' ? 'Total' : 'Subtotal');
                acc.checks.push({
                    id: `sum:${map.sheet}:${r}:${c}`, ok,
                    label: `${label} · ${m.header || `column ${c + 1}`}`,
                    detail: ok ? `${fmt(shown)} adds up` : `The rows above add up to ${fmt(base)}, the file says ${fmt(shown)} (${fmt(base - Math.abs(shown))} apart)`,
                    where: { sheet: map.sheet, row: r, col: c },
                });
            }
            if (role === 'subtotal') { blockSum.clear(); blockStart = r; }
            continue;
        }
        if (role === 'closing') {
            const v = balCol >= 0 ? money(cell(balCol)) : moneyCols.map(({ c }) => money(cell(c))).find((x) => x !== null) ?? null;
            if (v !== null) closing = { row: r, value: v };
            continue;
        }

        // Date (inherited from the row above when blank, as cash books do).
        const rawDate = cell(dateCol);
        let date: string | null = rawDate ? parseDate(rawDate, { order: map.dateOrder, year: map.year, month }) : lastDate;
        if (rawDate && date) lastDate = date;
        const description = descCols.map(cell).filter(Boolean).join(' · ') || (role === 'opening' ? 'Opening balance' : '');
        const reference = refCol >= 0 ? cell(refCol) || null : null;
        const party = partyCol >= 0 ? cell(partyCol) || null : null;
        const category = catCol >= 0 ? cell(catCol) : '';
        rowWallet = walletCol >= 0 ? cell(walletCol) : '';

        if (role === 'opening') {
            const targets = moneyCols.length ? moneyCols : [];
            let any = false;
            for (const { c, m } of targets) {
                const v = money(cell(c)); if (v === null || v === 0) continue;
                any = true;
                openingSums.set(c, r2((openingSums.get(c) ?? 0) + v));
                openingTotal = r2(openingTotal + v);
                acc.records.push(mkMovement(map, r, c, date, 'Opening balance', reference, Math.abs(v), v >= 0 ? 'in' : 'out', walletOf(m), null, party, true));
            }
            if (!any && balCol >= 0) {
                const v = money(cell(balCol));
                if (v !== null) {
                    runBal = v;
                    const w = moneyCols[0] ? walletOf(moneyCols[0].m) : resolveWallet(null, state, ctx, map.sheet);
                    if (v !== 0) acc.records.push(mkMovement(map, r, balCol, date, 'Opening balance', reference, Math.abs(v), v >= 0 ? 'in' : 'out', w, null, party, true));
                    openingTotal = r2(openingTotal + v);
                }
            } else if (balCol >= 0) { const v = money(cell(balCol)); if (v !== null) runBal = v; }
            continue;
        }

        let rowNet = 0, made = 0;
        for (const { c, m } of moneyCols) {
            const v = money(cell(c));
            if (v === null || v === 0) continue;
            const direction: 'in' | 'out' = m.role === 'amount_in' ? (v >= 0 ? 'in' : 'out') : m.role === 'amount_out' ? (v >= 0 ? 'out' : 'in') : (v >= 0 ? 'in' : 'out');
            const amount = Math.abs(v);
            blockSum.set(c, r2((blockSum.get(c) ?? 0) + Math.abs(v)));
            allSum.set(c, r2((allSum.get(c) ?? 0) + Math.abs(v)));
            rowNet += direction === 'in' ? amount : -amount;
            if (direction === 'in') totalIn = r2(totalIn + amount); else totalOut = r2(totalOut + amount);
            const wallet = walletOf(m);
            walletsUsed.add(wallet);
            const catName = m.account || category || null;
            const rec = mkMovement(map, r, c, date, description || party || category || '(no description)', reference, amount, direction, wallet, catName, party, false);
            if (!date) { rec.status = 'check'; rec.reason = rawDate ? `Can't read the date "${rawDate}"` : 'No date on this row or above it'; }
            acc.records.push(rec);
            made++;
        }
        if (!made && moneyCols.length && row.some((c) => clean(c))) roles[r] = 'note';
        if (balCol >= 0) {
            const b = money(cell(balCol));
            if (b !== null) {
                if (runBal !== null && made && !balanceBreak) {
                    const expected = r2(runBal + rowNet);
                    if (Math.abs(expected - b) >= 0.01) balanceBreak = { row: r, expected, found: b };
                }
                runBal = b;
            } else if (runBal !== null) runBal = r2(runBal + rowNet);
        }
    }
    void blockStart;

    if (balCol >= 0) acc.checks.push({
        id: `run:${map.sheet}`, ok: !balanceBreak, label: 'Running balance',
        detail: balanceBreak ? `Row ${balanceBreak.row + 1}: the balance should be ${fmt(balanceBreak.expected)} from the rows above, the file says ${fmt(balanceBreak.found)}` : 'Every row follows from the one above',
        where: balanceBreak ? { sheet: map.sheet, row: balanceBreak.row, col: balCol } : undefined,
    });
    if (closing && walletsUsed.size <= 1) {
        const expected = r2(openingTotal + totalIn - totalOut);
        const ok = Math.abs(expected - closing.value) < 0.01;
        acc.checks.push({ id: `close:${map.sheet}`, ok, label: 'Closing balance', detail: ok ? `${fmt(closing.value)} = opening + money in − money out` : `Opening + in − out = ${fmt(expected)}, the file says ${fmt(closing.value)}`, where: { sheet: map.sheet, row: closing.row } });
    }
    acc.rowRoles[map.sheet] = roles;
}

function mkMovement(map: SheetMap, r: number, c: number, date: string | null, description: string, reference: string | null, amount: number, direction: 'in' | 'out', wallet: string, categoryName: string | null, party: string | null, opening: boolean): MovementRecord {
    return {
        type: 'movement', key: `${map.sheet}!${r}!${c}`, src: { sheet: map.sheet, row: r, col: c }, status: 'ready',
        date: date || '', description, reference, amount: r2(amount), direction, wallet, accountId: null,
        party, opening, suggestion: null, ...(categoryName ? { reason: undefined } : {}), _cat: categoryName,
    } as MovementRecord & { _cat?: string | null };
}

// ─── Balances and period totals ───────────────────────────────────────────────────────────────────

function figuresOf(sheet: GridSheet, map: SheetMap, state: SessionState, ctx: OrgContext, acc: Acc) {
    const nameCol = colsOf(map, 'account', 'description', 'name')[0]?.c ?? -1;
    const codeCol = colsOf(map, 'account_code')[0]?.c ?? -1;
    const typeCol = colsOf(map, 'account_type')[0]?.c ?? -1;
    const periodCols = colsOf(map, 'period_amount');
    const debitCol = colsOf(map, 'debit')[0]?.c ?? -1, creditCol = colsOf(map, 'credit')[0]?.c ?? -1;
    const singleCols = colsOf(map, 'balance', 'amount', 'amount_in', 'amount_out');
    const roles: RowRole[] = [];
    let section: string | null = null;
    const isPL = map.kind === 'period_totals';
    const asOf = map.asOf || state.booksStart || null;
    const yearStart = map.year ? `${map.year}-01-01` : null, yearEnd = map.year ? `${map.year}-12-31` : null;
    const shownTotals: { row: number; label: string; col: number; value: number }[] = [];

    for (let r = 0; r < sheet.rows.length; r++) {
        const row = sheet.rows[r] ?? [];
        let role = roleOfRow(map, r, row);
        const cell = (c: number) => (c >= 0 ? clean(row[c]) : '');
        const name = cell(nameCol) || row.map(clean).find((x) => x && money(x) === null) || '';
        if (role === 'data' && COMPUTED_LINE.test(name)) role = 'subtotal';
        roles[r] = role;
        if (role === 'section') { section = row.map(clean).filter(Boolean).join(' '); continue; }
        if (role === 'subtotal' || role === 'total' || role === 'closing') {
            for (const { c } of [...periodCols, ...singleCols]) { const v = money(cell(c)); if (v !== null) shownTotals.push({ row: r, label: name, col: c, value: v }); }
            continue;
        }
        if (role !== 'data' && role !== 'opening') continue;
        if (!name) continue;
        const typeHint = (typeCol >= 0 ? guessAccountType(cell(typeCol), cell(typeCol)) : null) ?? guessAccountType(name, section) ?? (isPL ? null : null);
        const res = resolveAccount(name, codeCol >= 0 ? cell(codeCol) : null, state, ctx, typeHint);
        const type = res.type ?? typeHint;

        const push = (c: number, end: string | null, start: string | null, v: number) => {
            if (isPL) {
                const rec: PeriodTotalRecord = { type: 'period_total', key: `${map.sheet}!${r}!${c}`, src: { sheet: map.sheet, row: r, col: c }, status: 'ready', account: name, accountId: res.id, accountType: type, start: start || '', end: end || '', amount: r2(v) };
                if (!start || !end) { rec.status = 'check'; rec.reason = 'Which period is this column for?'; }
                acc.records.push(rec);
            } else {
                const rec: BalanceRecord = { type: 'balance', key: `${map.sheet}!${r}!${c}`, src: { sheet: map.sheet, row: r, col: c }, status: 'ready', account: name, accountId: res.id, accountType: type, date: end || '', amount: r2(v), use: 'history' };
                if (!end) { rec.status = 'check'; rec.reason = 'What date is this balance at?'; }
                acc.records.push(rec);
            }
        };
        if (periodCols.length) {
            for (const { c, m } of periodCols) { const v = money(cell(c)); if (v === null || v === 0) continue; push(c, m.period?.end ?? null, m.period?.start ?? null, v); }
        } else if (debitCol >= 0 || creditCol >= 0) {
            const d = money(cell(debitCol)) ?? 0, cr = money(cell(creditCol)) ?? 0;
            if (!d && !cr) continue;
            const natural = DEBIT_NORMAL(type) || type === null ? d - cr : cr - d;
            push(debitCol >= 0 ? debitCol : creditCol, isPL ? yearEnd : asOf, yearStart, natural);
            (acc.records[acc.records.length - 1] as any)._dc = { d, c: cr };
        } else {
            for (const { c } of singleCols.slice(0, 1)) { const v = money(cell(c)); if (v === null || v === 0) continue; push(c, isPL ? yearEnd : asOf, yearStart, v); }
        }
    }
    acc.rowRoles[map.sheet] = roles;
    return shownTotals;
}

// ─── Journals ──────────────────────────────────────────────────────────────────────────────────────

function journalsOf(sheet: GridSheet, map: SheetMap, state: SessionState, ctx: OrgContext, acc: Acc) {
    const dateCol = colsOf(map, 'date')[0]?.c ?? -1, refCol = colsOf(map, 'reference')[0]?.c ?? -1;
    const nameCol = colsOf(map, 'account')[0]?.c ?? -1, codeCol = colsOf(map, 'account_code')[0]?.c ?? -1;
    const memoCol = colsOf(map, 'description')[0]?.c ?? -1;
    const dCol = colsOf(map, 'debit')[0]?.c ?? -1, cCol = colsOf(map, 'credit')[0]?.c ?? -1, aCol = colsOf(map, 'amount')[0]?.c ?? -1;
    const roles: RowRole[] = [];
    const groups = new Map<string, JournalRecord>();
    let lastDate: string | null = null, lastRef = '';
    for (let r = 0; r < sheet.rows.length; r++) {
        const row = sheet.rows[r] ?? [];
        const role = roleOfRow(map, r, row);
        roles[r] = role;
        if (role !== 'data') continue;
        const cell = (c: number) => (c >= 0 ? clean(row[c]) : '');
        const rawDate = cell(dateCol);
        if (rawDate) { const d = parseDate(rawDate, { order: map.dateOrder, year: map.year }); if (d) { lastDate = d; if (refCol >= 0) lastRef = cell(refCol) || lastRef; } }
        else if (refCol >= 0 && cell(refCol)) lastRef = cell(refCol);
        const name = cell(nameCol) || cell(codeCol);
        if (!name) continue;
        let d = money(cell(dCol)) ?? 0, c = money(cell(cCol)) ?? 0;
        if (aCol >= 0 && dCol < 0 && cCol < 0) { const a = money(cell(aCol)) ?? 0; d = a > 0 ? a : 0; c = a < 0 ? -a : 0; }
        if (d < 0) { c += -d; d = 0; } if (c < 0) { d += -c; c = 0; }
        if (!d && !c) continue;
        const res = resolveAccount(cell(nameCol) || name, codeCol >= 0 ? cell(codeCol) : null, state, ctx, guessAccountType(name));
        const gk = refCol >= 0 && lastRef ? `${lastRef}|${lastDate}` : `${lastDate}|${r}`;
        let g = groups.get(gk);
        if (!g) {
            g = { type: 'journal', key: `${map.sheet}!J${r}`, src: { sheet: map.sheet, row: r }, status: 'ready', date: lastDate || '', reference: refCol >= 0 ? lastRef || null : null, memo: cell(memoCol), lines: [] };
            groups.set(gk, g);
        }
        g.lines.push({ account: cell(nameCol) || name, accountId: res.id, debit: r2(d), credit: r2(c), memo: cell(memoCol) || undefined });
    }
    for (const g of groups.values()) {
        const d = r2(g.lines.reduce((s, l) => s + l.debit, 0)), c = r2(g.lines.reduce((s, l) => s + l.credit, 0));
        if (!g.date) { g.status = 'check'; g.reason = 'No date for this entry'; }
        else if (Math.abs(d - c) >= 0.01) { g.status = 'check'; g.reason = `Doesn't balance: debits ${fmt(d)}, credits ${fmt(c)}`; }
        else if (g.lines.length < 2) { g.status = 'check'; g.reason = 'Only one line: an entry needs at least two'; }
        acc.records.push(g);
    }
    if (groups.size && refCol < 0) acc.issues.push({ id: `jref:${map.sheet}`, severity: 'info', title: 'No entry numbers', detail: 'Lines are grouped into entries by date and position. Label an entry-number column if the file has one.', where: { sheet: map.sheet, row: map.headerRow ?? 0 }, suggestions: [] });
    acc.rowRoles[map.sheet] = roles;
}

// ─── People and products ───────────────────────────────────────────────────────────────────────────

function recordsOf(sheet: GridSheet, map: SheetMap, acc: Acc) {
    const roles: RowRole[] = [];
    const fields = Object.entries(map.columns).filter(([, m]) => !['ignore', 'note'].includes(m.role));
    const seen = new Map<string, string>();
    for (let r = 0; r < sheet.rows.length; r++) {
        const row = sheet.rows[r] ?? [];
        const role = roleOfRow(map, r, row);
        roles[r] = role;
        if (role !== 'data') continue;
        const f: Record<string, string> = {};
        for (const [c, m] of fields) { const v = clean(row[+c]); if (v) f[m.role === 'party' || m.role === 'description' ? 'name' : m.role] = f[m.role] ? `${f[m.role]} ${v}` : v; }
        if (!f.name) continue;
        const key = `${map.sheet}!${r}`;
        const dupKey = norm(f.phone || '') || norm(f.email || '') || norm(f.name);
        const rec = map.kind === 'products'
            ? ({ type: 'product', key, src: { sheet: map.sheet, row: r }, status: 'ready', fields: f } as ProductRecord)
            : ({ type: 'party', key, src: { sheet: map.sheet, row: r }, status: 'ready', partyKind: map.partyKind || 'customers', fields: f } as PartyRecord);
        if (seen.has(dupKey)) { rec.status = 'duplicate'; rec.reason = `Same as row ${+seen.get(dupKey)!.split('!')[1] + 1} in the file`; }
        else seen.set(dupKey, key);
        if (map.kind === 'products' && f.price && money(f.price) === null) { rec.status = 'check'; rec.reason = `Can't read the price "${f.price}"`; }
        acc.records.push(rec);
    }
    acc.rowRoles[map.sheet] = roles;
}

// ─── Main ──────────────────────────────────────────────────────────────────────────────────────────

export function normalise(grid: Grid, state: SessionState, ctx: OrgContext): Normalised {
    const acc: Acc = { records: [], issues: [], checks: [], rowRoles: {} };
    const figureTotals: { map: SheetMap; totals: { row: number; label: string; col: number; value: number }[] }[] = [];

    for (const raw of grid.sheets) {
        const map = state.map.sheets.find((m) => m.sheet === raw.name);
        if (!map) continue;
        const sheet = effectiveSheet(raw, state.cellEdits);
        if (!map.use || map.kind === 'ignore') { acc.rowRoles[map.sheet] = sheet.rows.map((r, i) => roleOfRow(map, i, r)); continue; }
        if (map.kind === 'money_movements' && needsYear(sheet, map)) {
            const y = new Date().getUTCFullYear();
            acc.issues.push({
                id: `year:${map.sheet}`, severity: 'block', title: `Which year is “${map.sheet}”?`,
                detail: 'The dates have a day and month but no year.', where: { sheet: map.sheet, row: map.headerRow ?? 0 },
                suggestions: [y, y - 1, y - 2].map((yr) => ({ label: String(yr), ops: [{ op: 'set_sheet', sheet: map.sheet, patch: { year: yr } }] })),
            });
        }
        if (map.kind === 'money_movements') movementsOf(sheet, map, state, ctx, acc);
        else if (map.kind === 'balances' || map.kind === 'period_totals') figureTotals.push({ map, totals: figuresOf(sheet, map, state, ctx, acc) });
        else if (map.kind === 'journals') journalsOf(sheet, map, state, ctx, acc);
        else recordsOf(sheet, map, acc);
    }

    applyCategories(acc.records, state, ctx);
    applyEdits(acc.records, state);
    markDuplicates(acc.records, state, ctx, acc.issues);
    figureUnits(acc.records, state, acc, figureTotals);
    applyInclusion(acc.records, state);
    collectIssues(acc, state, ctx);

    for (const r of acc.records) delete (r as any)._cat;
    const summary = summarise(acc.records);
    return { records: acc.records, issues: acc.issues, checks: acc.checks, summary, rowRoles: acc.rowRoles };
}

/** Text as rules compare it: lower case, numbers and punctuation dropped ("Rent - Feb 2025" ~ "rent feb"). */
export const ruleText = (t: string) => ` ${t.toLowerCase().replace(/\d[\d,./-]*/g, ' ').replace(/[^a-z&' ]+/g, ' ').replace(/\s+/g, ' ').trim()} `;

function applyCategories(records: ImportRecord[], state: SessionState, ctx: OrgContext) {
    for (const rec of records) {
        if (rec.type !== 'movement') continue;
        if (rec.opening) continue;
        const text = ruleText(`${rec.description} ${rec.party || ''}`);
        const rule = state.rules.find((x) => text.includes(ruleText(x.match)) && (!x.direction || x.direction === rec.direction));
        const catName = (rec as any)._cat as string | null;
        if (rule) { rec.accountId = rule.accountId; rec.suggestion = { accountId: rule.accountId, confidence: 1, by: 'rule' }; continue; }
        if (catName) {
            const res = resolveAccount(catName, null, state, ctx, rec.direction === 'in' ? 'INCOME' : 'EXPENSE');
            if (res.id) { rec.accountId = res.id; rec.suggestion = { accountId: res.id, confidence: 0.95, by: 'column' }; continue; }
            const sim = similarAccounts(catName, ctx, rec.direction === 'in' ? 'INCOME' : 'EXPENSE', 1)[0];
            if (sim) rec.suggestion = { accountId: sim.id, confidence: 0.7, by: 'name' };
        }
        const s = state.suggestions[rec.key];
        if (s) { rec.suggestion = { accountId: s.accountId, confidence: s.confidence, by: s.by === 'rule' ? 'rule' : s.by }; }
        if (state.useSuggestions && rec.suggestion && !rec.accountId) rec.accountId = rec.suggestion.accountId;
    }
}

function applyEdits(records: ImportRecord[], state: SessionState) {
    for (const rec of records) {
        const p = state.recordEdits[rec.key];
        if (!p) continue;
        let touched = false;
        if (rec.type === 'movement') {
            if (p.accountId !== undefined) { rec.accountId = p.accountId; touched = true; }
            if (p.wallet !== undefined && p.wallet) { rec.wallet = p.wallet; touched = true; }
            if (p.description !== undefined) { rec.description = p.description; touched = true; }
            if (p.date !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(p.date)) { rec.date = p.date; touched = true; if (rec.status === 'check' && /date/i.test(rec.reason || '')) { rec.status = 'ready'; rec.reason = undefined; } }
            if (p.amount !== undefined && Number.isFinite(p.amount) && p.amount > 0) { rec.amount = r2(p.amount); touched = true; }
        } else if (rec.type === 'balance' || rec.type === 'period_total') {
            if (p.accountId !== undefined) { rec.accountId = p.accountId; touched = true; }
            if (p.amount !== undefined && Number.isFinite(p.amount)) { rec.amount = r2(p.amount); touched = true; }
            if (p.date !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(p.date)) { if (rec.type === 'balance') rec.date = p.date; else rec.end = p.date; touched = true; }
        }
        if (touched) rec.edited = true;
    }
}

/**
 * The existing entry that is most likely the same payment: same wallet, direction and amount, within 3 days, and no file row
 * closer to it in date (so of two K380 rows a day apart, the nearer one is the duplicate).
 */
function closestExisting(ctx: OrgContext, used: Set<string>, rec: MovementRecord, records: ImportRecord[]) {
    const same = (e: OrgContext['existing'][number]) => !used.has(e.id) && e.wallet === rec.wallet && e.direction === rec.direction && Math.abs(e.amount - rec.amount) < 0.005 && daysBetween(e.date, rec.date) <= 3;
    const cands = ctx.existing.filter(same).sort((a, b) => daysBetween(a.date, rec.date) - daysBetween(b.date, rec.date));
    for (const e of cands) {
        const d = daysBetween(e.date, rec.date);
        const nearer = records.some((o) => o !== rec && o.type === 'movement' && o.wallet === rec.wallet && o.direction === rec.direction && Math.abs(o.amount - rec.amount) < 0.005 && o.date && daysBetween(e.date, o.date) < d);
        if (!nearer) return e;
    }
    return undefined;
}

function markDuplicates(records: ImportRecord[], state: SessionState, ctx: OrgContext, issues: Issue[]) {
    const inFile = new Map<string, MovementRecord>();
    const usedExisting = new Set<string>();
    let already = 0, alreadyFrom: string | null = null, alreadyWallet: string | null = null;
    for (const rec of records) {
        if (rec.type !== 'movement' || rec.status === 'check' || !rec.date) continue;
        if (rec.wallet?.startsWith('?')) { rec.status = 'check'; rec.reason = `Which wallet is “${rec.wallet.slice(1)}”?`; continue; }
        const wallet = ctx.wallets.find((w) => w.key === rec.wallet);
        const fp = fingerprint(rec.wallet!, rec.date, rec.amount, rec.direction, rec.reference || rec.description);
        if (ctx.importedFingerprints.has(fp)) { rec.status = 'duplicate'; rec.reason = 'Imported before from a file'; continue; }
        const twin = inFile.get(fp);
        if (twin) { rec.status = 'duplicate'; rec.duplicateOf = twin.key; rec.reason = `Same as row ${twin.src.row + 1} of ${twin.src.sheet}`; continue; }
        inFile.set(fp, rec);
        if (wallet?.coveredFrom && rec.date >= wallet.coveredFrom && !rec.opening) {
            rec.status = 'already_recorded'; rec.reason = `${wallet.name} already has records from ${wallet.coveredFrom}`;
            already++; if (!alreadyFrom || wallet.coveredFrom < alreadyFrom) { alreadyFrom = wallet.coveredFrom; alreadyWallet = wallet.name; }
            continue;
        }
        // Same amount, same direction, same wallet, within 3 days → probably the same payment.
        const hit = closestExisting(ctx, usedExisting, rec, records);
        if (hit) { usedExisting.add(hit.id); rec.status = 'duplicate'; rec.duplicateOf = hit.id; rec.reason = `Looks like “${hit.description.slice(0, 60)}” on ${hit.date}, already in MoneyWise`; }
        if (rec.opening && wallet && ctx.existing.some((e) => e.wallet === rec.wallet && e.date < rec.date)) { rec.status = 'left_out'; rec.reason = `${wallet.name} already has a balance before ${rec.date}`; }
    }
    if (already) issues.push({
        id: 'already-recorded', severity: 'info', title: `${already} row${already === 1 ? '' : 's'} already in MoneyWise`,
        detail: `${alreadyWallet} has records from ${alreadyFrom} (synced or captured), so file rows from that date are left out.`,
        suggestions: state.includeAlreadyRecorded ? [] : [{ label: 'Import them anyway', ops: [{ op: 'set_option', includeAlreadyRecorded: true }] }],
    });
}

/** Balances: the latest date opens the books; earlier dates and every P&L period are historical figures. Each date / period is all-or-nothing. */
function figureUnits(records: ImportRecord[], state: SessionState, acc: Acc, figureTotals: { map: SheetMap; totals: { row: number; label: string; col: number; value: number }[] }[]) {
    const bals = records.filter((r): r is BalanceRecord => r.type === 'balance');
    const dates = [...new Set(bals.map((b) => b.date).filter(Boolean))].sort();
    const latest = dates[dates.length - 1] ?? null;
    for (const b of bals) {
        b.use = b.date === latest ? 'opening' : 'history';
        if (!b.accountType && b.status === 'ready') { b.status = 'check'; b.reason = 'What kind of account is this?'; }
        if (b.use === 'opening' && !b.accountId && b.status === 'ready') { b.status = 'check'; b.reason = 'Not in your chart of accounts yet'; }
    }
    for (const p of records) if (p.type === 'period_total' && !p.accountType && p.status === 'ready') { p.status = 'check'; p.reason = 'Is this income or an expense?'; }

    // Does each date balance? Assets = liabilities + equity (P&L lines on a trial balance count too).
    for (const d of dates) {
        const g = bals.filter((b) => b.date === d && b.status !== 'left_out');
        const dr = r2(g.filter((b) => DEBIT_NORMAL(b.accountType)).reduce((s, b) => s + b.amount, 0));
        const cr = r2(g.filter((b) => b.accountType && !DEBIT_NORMAL(b.accountType)).reduce((s, b) => s + b.amount, 0));
        const diff = r2(dr - cr);
        const ok = Math.abs(diff) < 0.01;
        acc.checks.push({ id: `bal:${d}`, ok: ok || (d === latest && state.plugToEquity), label: `Balances at ${d}`, detail: ok ? `Assets ${fmt(dr)} = liabilities + equity ${fmt(cr)}` : `Assets and expenses ${fmt(dr)}, liabilities, equity and income ${fmt(cr)}: ${fmt(diff)} apart${d === latest && state.plugToEquity ? ' (goes to Opening Balance Equity)' : ''}` });
        if (!ok && d === latest && !state.plugToEquity) {
            acc.issues.push({
                id: `unbalanced:${d}`, severity: 'block', title: `The balances at ${d} are ${fmt(diff)} apart`,
                detail: 'Opening balances must balance before they can open the books. Fix a figure or put the difference in Opening Balance Equity.',
                suggestions: [{ label: `Put ${fmt(diff)} in Opening Balance Equity`, ops: [{ op: 'set_option', plugToEquity: true }] }],
            });
            for (const b of g) if (b.status === 'ready') { b.status = 'check'; b.reason = `The balances at ${d} don't balance yet`; }
        }
    }
    // A unit is ready only if every line in it is.
    const unit = (rs: ImportRecord[], label: string) => {
        if (rs.some((r) => r.status === 'check') ) for (const r of rs) if (r.status === 'ready') { r.status = 'check'; r.reason = `${label} has lines to check first`; }
    };
    for (const d of dates) unit(bals.filter((b) => b.date === d), `The balances at ${d}`);
    const pts = records.filter((r): r is PeriodTotalRecord => r.type === 'period_total');
    for (const k of new Set(pts.map((p) => `${p.start}|${p.end}`))) unit(pts.filter((p) => `${p.start}|${p.end}` === k), `The period ${k.replace('|', ' to ')}`);

    // Shown totals in P&L files: net profit = income − expenses.
    for (const { map, totals } of figureTotals) {
        if (map.kind !== 'period_totals') continue;
        for (const t of totals) {
            if (!/net (profit|loss|income|surplus)|profit for|surplus for/i.test(t.label)) continue;
            const g = pts.filter((p) => p.src.sheet === map.sheet && p.src.col === t.col);
            const inc = g.filter((p) => p.accountType === 'INCOME').reduce((s, p) => s + p.amount, 0), exp = g.filter((p) => p.accountType === 'EXPENSE').reduce((s, p) => s + p.amount, 0);
            const ok = Math.abs(r2(inc - exp) - t.value) < 0.01;
            acc.checks.push({ id: `np:${map.sheet}:${t.col}`, ok, label: `${t.label} · ${map.columns[String(t.col)]?.header || ''}`.trim(), detail: ok ? `${fmt(t.value)} = income − expenses` : `Income − expenses = ${fmt(inc - exp)}, the file says ${fmt(t.value)}`, where: { sheet: map.sheet, row: t.row, col: t.col } });
        }
    }
}

function applyInclusion(records: ImportRecord[], state: SessionState) {
    for (const rec of records) {
        const p = state.recordEdits[rec.key];
        if (p?.include === false) { rec.status = 'left_out'; rec.reason = 'You left this out'; continue; }
        if (p?.include === true && (rec.status === 'duplicate' || rec.status === 'already_recorded' || rec.status === 'left_out')) { rec.status = 'ready'; rec.reason = 'You chose to import this'; continue; }
        if (state.includeAlreadyRecorded && rec.status === 'already_recorded') { rec.status = 'ready'; rec.reason = 'Imported although the wallet has records for this date'; }
    }
}

function collectIssues(acc: Acc, state: SessionState, ctx: OrgContext) {
    const { records, issues } = acc;
    // Unknown wallets, one per label.
    const wallets = new Map<string, number>();
    for (const r of records) if (r.type === 'movement' && r.wallet?.startsWith('?')) wallets.set(r.wallet.slice(1), (wallets.get(r.wallet.slice(1)) ?? 0) + 1);
    for (const [label, n] of wallets) {
        const first = records.find((r) => r.type === 'movement' && r.wallet === `?${label}`)!;
        issues.push({
            id: `wallet:${label}`, severity: 'block', title: `Which wallet is “${label}”?`,
            detail: `${n} row${n === 1 ? '' : 's'} of money in or out need a wallet.`, where: { sheet: first.src.sheet, row: first.src.row, col: first.src.col },
            suggestions: [
                ...ctx.wallets.filter((w) => w.kind !== 'moneywise')
                    .sort((a, b) => Number(/mobile|momo|airtel|mtn/i.test(label) && b.kind === 'mobile') - Number(/mobile|momo|airtel|mtn/i.test(label) && a.kind === 'mobile') || Number(/bank/i.test(label) && b.kind === 'bank') - Number(/bank/i.test(label) && a.kind === 'bank'))
                    .slice(0, 5).map((w) => ({ label: w.name, ops: [{ op: 'map_wallet' as const, label, wallet: w.key }] })),
                { label: 'A new wallet', ops: [{ op: 'map_wallet' as const, label, wallet: `NEW:${/mobile|momo|airtel|mtn|zamtel/i.test(label) ? 'mobile' : /bank/i.test(label) ? 'bank' : 'cash'}:${label}` }] },
                ...(first.src.col !== undefined ? [{ label: 'Leave this column out', ops: [{ op: 'label_column' as const, sheet: first.src.sheet, col: first.src.col, role: 'ignore' as const }] }] : []),
            ],
        });
    }
    // Accounts the file names that aren't in the chart.
    const missing = new Map<string, { type: string | null; keys: string[]; first: ImportRecord }>();
    for (const r of records) {
        const lines = r.type === 'journal' ? r.lines.map((l) => ({ name: l.account, id: l.accountId, type: guessAccountType(l.account) })) : (r.type === 'balance' && r.use === 'opening') ? [{ name: r.account, id: r.accountId, type: r.accountType }] : [];
        for (const l of lines) if (!l.id) {
            const k = l.name.toLowerCase();
            const m = missing.get(k) ?? { type: l.type, keys: [], first: r };
            m.keys.push(r.key); missing.set(k, m);
        }
        if (r.type === 'journal' && r.status === 'ready' && r.lines.some((l) => !l.accountId)) { r.status = 'check'; r.reason = 'Uses an account that is not in your chart yet'; }
    }
    if (missing.size > 1) {
        issues.push({
            id: 'accounts:all', severity: 'block', title: `${missing.size} accounts aren't in your chart yet`,
            detail: [...missing.keys()].slice(0, 6).map((k) => `“${k}”`).join(', ') + (missing.size > 6 ? '…' : ''),
            suggestions: [{ label: 'Create them all', ops: [...missing.entries()].map(([name, m]) => ({ op: 'map_account' as const, name, create: { type: m.type || 'EXPENSE' } })) }],
        });
    }
    for (const [name, m] of missing) {
        const sim = similarAccounts(name, ctx, m.type);
        issues.push({
            id: `account:${name}`, severity: 'block', title: `“${m.first.type === 'journal' ? m.first.lines.find((l) => l.account.toLowerCase() === name)?.account : (m.first as BalanceRecord).account}” isn't in your chart`,
            detail: m.type ? `Looks like ${m.type.toLowerCase()}.` : 'Choose an account or create it.', where: m.first.src, keys: m.keys,
            suggestions: [
                ...sim.map((a) => ({ label: `Use “${a.name}”`, ops: [{ op: 'map_account' as const, name, accountId: a.id }] })),
                { label: `Create it${m.type ? ` as ${m.type.toLowerCase()}` : ''}`, ops: [{ op: 'map_account' as const, name, create: { type: m.type || 'EXPENSE' } }] },
            ],
        });
    }
    // Accounts with no type (history balances / P&L lines).
    for (const r of records) {
        if ((r.type === 'balance' || r.type === 'period_total') && !r.accountType && !issues.some((i) => i.id === `type:${r.account.toLowerCase()}`)) {
            const types = r.type === 'period_total' ? ['INCOME', 'EXPENSE'] : ['ASSET', 'LIABILITY', 'EQUITY'];
            issues.push({ id: `type:${r.account.toLowerCase()}`, severity: 'block', title: `What kind of account is “${r.account}”?`, detail: 'The file doesn\'t say and the name doesn\'t tell.', where: r.src, suggestions: types.map((t) => ({ label: t.charAt(0) + t.slice(1).toLowerCase(), ops: [{ op: 'map_account' as const, name: r.account.toLowerCase(), create: { type: t } }] })) });
        }
    }
    // Balances with no date.
    const undated = records.find((r) => r.type === 'balance' && !r.date);
    if (undated) {
        const ys = new Date().getUTCFullYear();
        issues.push({ id: 'asof', severity: 'block', title: 'What date are these balances at?', detail: 'Usually the last day of the year before you start using MoneyWise.', where: undated.src, suggestions: [ys - 1, ys - 2].map((y) => ({ label: `31 Dec ${y}`, ops: [{ op: 'set_sheet' as const, sheet: undated.src.sheet, patch: { asOf: `${y}-12-31` } }] })) });
    }
    // Duplicates against MoneyWise.
    const dups = records.filter((r) => r.type === 'movement' && r.status === 'duplicate' && r.duplicateOf && !r.duplicateOf.includes('!')) as MovementRecord[];
    for (const d of dups.slice(0, 20)) issues.push({
        id: `dup:${d.key}`, severity: 'check', title: `${fmt(d.amount)} on ${d.date} may already be recorded`, detail: d.reason || '', where: d.src, keys: [d.key],
        suggestions: [{ label: 'Keep it out', ops: [{ op: 'set_record', keys: [d.key], patch: { include: false } }] }, { label: 'Import it anyway', ops: [{ op: 'set_record', keys: [d.key], patch: { include: true } }] }],
    });
    // Failed sums.
    for (const c of acc.checks) if (!c.ok && (c.id.startsWith('sum:') || c.id.startsWith('run:') || c.id.startsWith('close:') || c.id.startsWith('np:'))) {
        issues.push({ id: `chk:${c.id}`, severity: 'check', title: `${c.label} doesn't add up`, detail: `${c.detail}. A figure may be mistyped in the file: correct it here, or import as it is.`, where: c.where, suggestions: [] });
    }
    // Rows that can't be read.
    const unreadable = records.filter((r) => r.status === 'check' && r.type === 'movement' && /date/i.test(r.reason || ''));
    if (unreadable.length) issues.push({ id: 'dates', severity: 'check', title: `${unreadable.length} row${unreadable.length === 1 ? '' : 's'} with no readable date`, detail: 'Type the date on the row, or leave them out.', where: unreadable[0].src, keys: unreadable.map((r) => r.key), suggestions: [{ label: 'Leave them out', ops: [{ op: 'set_record', keys: unreadable.map((r) => r.key), patch: { include: false } }] }] });
    // Uncategorised money (goes to Suspense to classify later).
    const uncategorised = records.filter((r) => r.type === 'movement' && r.status === 'ready' && !r.accountId && !r.opening) as MovementRecord[];
    if (uncategorised.length) {
        const withSugg = uncategorised.filter((r) => r.suggestion);
        issues.push({
            id: 'categories', severity: 'info', title: `${uncategorised.length} row${uncategorised.length === 1 ? ' has' : 's have'} no category`,
            detail: `They go into Suspense to classify later${withSugg.length ? `, or use the ${withSugg.length} AI suggestion${withSugg.length === 1 ? '' : 's'}` : ''}.`,
            keys: uncategorised.map((r) => r.key),
            suggestions: withSugg.length && !state.useSuggestions ? [{ label: `Use ${withSugg.length} suggestion${withSugg.length === 1 ? '' : 's'}`, ops: [{ op: 'set_option', useSuggestions: true }] }] : [],
        });
    }
    // Sheets we couldn't name.
    for (const m of state.map.sheets) if (m.use && m.kind === 'ignore') issues.push({
        id: `kind:${m.sheet}`, severity: 'info', title: `What is “${m.sheet}”?`, detail: 'Tell us what the sheet holds, or leave it out.', where: { sheet: m.sheet, row: 0 },
        suggestions: (['money_movements', 'balances', 'period_totals', 'journals', 'parties', 'products'] as const).map((k) => ({ label: KIND_LABEL[k], ops: [{ op: 'set_sheet' as const, sheet: m.sheet, patch: { kind: k } }] })),
    });
    issues.sort((a, b) => SEV[a.severity] - SEV[b.severity]);
}

const SEV = { block: 0, check: 1, info: 2 } as const;
export const KIND_LABEL: Record<string, string> = {
    money_movements: 'Money in and out', balances: 'Balances', period_totals: 'Profit and loss totals', journals: 'Journal entries',
    parties: 'People', products: 'Products', ignore: 'Not imported',
};

export function summarise(records: ImportRecord[]): Summary {
    const s: Summary = { total: records.length, ready: 0, check: 0, leftOut: 0, duplicates: 0, alreadyRecorded: 0, imported: 0, byType: {}, moneyIn: { file: 0, recorded: 0, leftOut: 0 }, moneyOut: { file: 0, recorded: 0, leftOut: 0 }, from: null, to: null };
    for (const r of records) {
        if (r.status === 'ready') { s.ready++; s.byType[r.type] = (s.byType[r.type] ?? 0) + 1; }
        else if (r.status === 'check') s.check++;
        else if (r.status === 'duplicate') s.duplicates++;
        else if (r.status === 'already_recorded') s.alreadyRecorded++;
        else if (r.status === 'imported') s.imported++;
        else s.leftOut++;
        if (r.type === 'movement' && !r.opening) {
            const side = r.direction === 'in' ? s.moneyIn : s.moneyOut;
            side.file = r2(side.file + r.amount);
            if (r.status === 'ready' || r.status === 'imported') side.recorded = r2(side.recorded + r.amount); else side.leftOut = r2(side.leftOut + r.amount);
        }
        const d = r.type === 'movement' || r.type === 'journal' || r.type === 'balance' ? r.date : r.type === 'period_total' ? r.end : null;
        if (d) { if (!s.from || d < s.from) s.from = d; if (!s.to || d > s.to) s.to = d; }
    }
    return s;
}
