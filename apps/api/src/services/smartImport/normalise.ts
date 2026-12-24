import type {
    BalanceRecord, Check, ColumnMap, Grid, GridSheet, ImportRecord, Issue, JournalRecord, MovementRecord, Normalised, Op, OrgContext,
    PartyRecord, PeriodTotalRecord, ProductRecord, RowRole, SessionState, SheetMap, Suggestion, Summary,
} from './types';
import { clean, crdr, daysBetween, DEBIT_NORMAL, fingerprint, guessAccountType, guessResultType, isDitto, isNil, money, norm, parseDate, periodOf, r2 } from './parse';
import { directionOf, DOC_TYPE, needsYear, sectionMonth, swapDay } from './label';

/**
 * Applies the file map and every edit to the raw grid and produces the canonical records, the checks and the issues.
 * Deterministic and pure: the same grid + state + org context always gives the same answer, so the preview the person
 * confirms is exactly what gets posted.
 */

const fmt = (n: number) => `K${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const MONEY_ROLES = new Set(['amount', 'amount_in', 'amount_out', 'debit', 'credit', 'balance', 'period_amount']);
const COMPUTED_LINE = /^(gross|net|operating) (profit|loss|income|assets|surplus|deficit)|^(total|sub ?total)\b|^profit (before|after|for)|^(surplus|deficit) for|^total (income|expen|asset|liabilit|equity)|^(profit|surplus|deficit|net (profit|loss))$/i;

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
    const l = label ?? `?${state.map.sheets.find((m) => m.sheet === sheetName)?.walletLabel ?? sheetName}`;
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

interface Acc {
    records: ImportRecord[]; issues: Issue[]; checks: Check[]; rowRoles: Record<string, RowRole[]>;
    /** Running money per wallet across sheets, so a balance brought forward from the sheet before is not counted again. */
    /** Person or product → the sheet it was first seen on. */
    people: Map<string, string>;
    /** Sheets that hold at least two rows with an amount. */
    figures: Set<string>;
    carried: Map<string, { value: number; opened: boolean }>;
    /** Cells in money columns that hold something which is not a readable amount. */
    unread: { sheet: string; row: number; col: number; text: string }[];
}

const HELD: Record<string, string> = {
    agentfloat: 'Is this the customers’ money or yours?', ledger: 'Which account should be read?', currency: 'This sheet is not in kwacha',
};
const heldBy = (map: SheetMap) => { const f = (map.flags ?? []).find((x) => HELD[x]); return f ? HELD[f] : null; };
const REBASED = '2013-01-01';
/** What an amount in the file is worth in today's kwacha (K'000, an exchange rate, pre-2013 kwacha). */
const inKwacha = (map: SheetMap, v: number, date: string | null) => r2(v * (map.scale ?? 1) * (map.rebase && date && date < REBASED ? 0.001 : 1));

// ─── Money movements ───────────────────────────────────────────────────────────────────────────────

function movementsOf(sheet: GridSheet, map: SheetMap, state: SessionState, ctx: OrgContext, acc: Acc) {
    const dateCol = colsOf(map, 'date')[0]?.c ?? -1;
    const descCols = colsOf(map, 'description').map((x) => x.c);
    const refCol = colsOf(map, 'reference')[0]?.c ?? -1;
    const partyCol = colsOf(map, 'party', 'name')[0]?.c ?? -1;
    const catCol = colsOf(map, 'category', 'account')[0]?.c ?? -1;
    const moneyCols = colsOf(map, 'amount', 'amount_in', 'amount_out');
    const dirCol = colsOf(map, 'direction')[0]?.c ?? -1, statusCol = colsOf(map, 'status')[0]?.c ?? -1, feeCols = colsOf(map, 'fee');
    const balCol = colsOf(map, 'balance')[0]?.c ?? -1;
    const walletCol = colsOf(map, 'wallet')[0]?.c ?? -1;
    let rowWallet = '';
    // A money column with its own wallet (a "Cash in" column) wins; otherwise the row's "Paid by" cell; otherwise the sheet's wallet.
    const walletOf = (m: ColumnMap) => resolveWallet(m.wallet || (rowWallet ? `?${rowWallet}` : null), state, ctx, map.sheet);
    const roles: RowRole[] = [];

    let month: number | null = null, lastDate: string | null = null;
    const blockSum = new Map<number, number>(), allSum = new Map<number, number>();
    const openingSums = new Map<number, number>();
    const seq: { row: number; net: number; bal: number | null; opening?: boolean }[] = [];
    const carriedHere: MovementRecord[] = [], held = heldBy(map), today = new Date().toISOString().slice(0, 10);
    let blockOpening = new Map<number, number>();
    const read = signReader(sheet, map, moneyCols, balCol, dirCol);
    let inSection = !map.onlySection;
    const add = (wallet: string, net: number, opened = false) => { const x = acc.carried.get(wallet) ?? { value: 0, opened: false }; acc.carried.set(wallet, { value: r2(x.value + net), opened: x.opened || opened }); };
    const balance = (v: string) => { const n = money(v); return n === null ? null : crdr(v) === 'dr' ? -Math.abs(n) : n; };
    const mine = acc.records.length;
    let lastDesc = '';
    let openingTotal = 0, totalIn = 0, totalOut = 0, closing: { row: number; value: number } | null = null;
    const walletsUsed = new Set<string>();

    for (let r = 0; r < sheet.rows.length; r++) {
        const row = sheet.rows[r] ?? [];
        let role = roleOfRow(map, r, row);
        roles[r] = role;
        const cell = (c: number) => (c >= 0 ? clean(row[c]) : '');
        if (role === 'section') {
            const t = row.map(clean).filter(Boolean).join(' ');
            if (map.onlySection) inSection = t === map.onlySection;
            const sm = sectionMonth(t); if (sm) month = sm;
            blockSum.clear(); blockOpening.clear(); continue;
        }
        if (!inSection) { if (role !== 'blank') roles[r] = 'ignore'; continue; }
        if (role === 'header' || role === 'title' || role === 'blank' || role === 'note' || role === 'ignore') continue;
        if (role === 'subtotal' || role === 'total') {
            for (const { c, m } of moneyCols) {
                const shown = money(cell(c)); if (shown === null) continue;
                // A total may cover the block above it or everything so far, with or without the opening balance.
                const op = openingSums.get(c) ?? 0;
                const base = role === 'total' ? (allSum.get(c) ?? 0) : (blockSum.get(c) ?? 0);
                const tries = [base, base + op, allSum.get(c) ?? 0, (allSum.get(c) ?? 0) + op, blockSum.get(c) ?? 0, (blockSum.get(c) ?? 0) + op, (blockSum.get(c) ?? 0) + (blockOpening.get(c) ?? 0)].map(r2);
                const ok = tries.some((t) => Math.abs(t - Math.abs(shown)) < 0.01);
                const label = row.map(clean).find((x) => x && money(x) === null) || (role === 'total' ? 'Total' : 'Subtotal');
                acc.checks.push({
                    id: `sum:${map.sheet}:${r}:${c}`, ok,
                    label: `${label} · ${m.header || `column ${c + 1}`}`,
                    detail: ok ? `${fmt(shown)} adds up` : `The rows above add up to ${fmt(base)}, the file says ${fmt(shown)} (${fmt(base - Math.abs(shown))} apart)`,
                    where: { sheet: map.sheet, row: r, col: c },
                });
            }
            if (role === 'subtotal') { blockSum.clear(); blockOpening.clear(); }
            continue;
        }
        if (role === 'closing') {
            const v = balCol >= 0 ? balance(cell(balCol)) : moneyCols.map(({ c }) => money(cell(c))).find((x) => x !== null) ?? null;
            if (v !== null) closing = { row: r, value: v };
            continue;
        }

        // Date (inherited from the row above when blank, as cash books do).
        const rawDate = isDitto(cell(dateCol)) ? '' : cell(dateCol);
        let date: string | null = rawDate ? (map.swapDates ? swapDay(rawDate) : null) ?? parseDate(rawDate, { order: map.dateOrder, year: map.year, month }) : lastDate;
        // A statement running from December into January: a date without a year belongs to the year inside the period.
        if (date && map.range && !/\d{4}|[/.-]\d{2}$/.test(rawDate) && (date < map.range.from || date > map.range.to)) {
            for (const y of [map.range.from, map.range.to]) { const d = y.slice(0, 4) + date.slice(4); if (d >= map.range.from && d <= map.range.to) { date = d; break; } }
        }
        if (rawDate && date) lastDate = date;
        let description = descCols.map(cell).filter(Boolean).join(' · ') || (role === 'opening' ? 'Opening balance' : '');
        if (isDitto(description)) description = lastDesc; else if (description) lastDesc = description;
        const reference = refCol >= 0 ? cell(refCol) || null : null;
        const party = partyCol >= 0 ? cell(partyCol) || null : null;
        const category = catCol >= 0 ? cell(catCol) : '';
        rowWallet = walletCol >= 0 ? cell(walletCol) : '';

        if (role === 'opening') {
            let any = false;
            const open = (c: number, v: number, w: string, sumCol: boolean) => {
                any = true;
                if (sumCol) blockOpening.set(c, r2((blockOpening.get(c) ?? 0) + v));
                const before = acc.carried.get(w);
                // Brought forward from the page, month or sheet before: already counted.
                if (before?.opened && Math.abs(before.value - v) < 0.01) { roles[r] = 'note'; if (!seq.length) openingTotal = r2(openingTotal + v); return; }
                if (v === 0) { add(w, 0, true); return; }
                const rec = mkMovement(map, r, c, date, 'Opening balance', reference, Math.abs(v), v >= 0 ? 'in' : 'out', w, null, party, true);
                if (before?.opened) { rec.status = 'check'; rec.reason = `The balance before this was ${fmt(before.value)}, but this starts at ${fmt(v)}`; carriedHere.push(rec); }
                else { openingTotal = r2(openingTotal + v); if (sumCol) openingSums.set(c, r2((openingSums.get(c) ?? 0) + v)); add(w, v, true); }
                if (held && rec.status === 'ready') { rec.status = 'check'; rec.reason = held; }
                acc.records.push(rec);
            };
            for (const { c, m } of moneyCols) { const v = money(cell(c)); if (v !== null && v !== 0) open(c, v, walletOf(m), true); }
            const b = balCol >= 0 ? balance(cell(balCol)) : null;
            if (!any && b !== null) open(balCol, b, moneyCols[0] ? walletOf(moneyCols[0].m) : resolveWallet(null, state, ctx, map.sheet), false);
            seq.push({ row: r, net: 0, bal: b, opening: true });
            continue;
        }

        const status = cell(statusCol);
        // Failed, cancelled, unpaid: the money never moved.
        const asked = statusCol >= 0 && /paid|received|settled/i.test(map.columns[String(statusCol)]?.header || '');
        const never = DOC_TYPE.test(status) || (asked && /^(no|n|not yet|x)$/i.test(status)) || NEVER_HAPPENED.test(status) && !/^(paid|successful|success|completed?)$/i.test(status);
        let rowNet = 0, made = 0;
        for (const { c, m } of [...moneyCols, ...feeCols]) {
            const text = cell(c), v = money(text);
            if (v === null && !isNil(text)) acc.unread.push({ sheet: map.sheet, row: r, col: c, text });
            if (v === null || v === 0) continue;
            const isFee = m.role === 'fee';
            const direction: 'in' | 'out' | null = isFee ? 'out' : m.role === 'amount_in' ? (v >= 0 ? 'in' : 'out') : m.role === 'amount_out' ? (v >= 0 ? 'out' : 'in') : read(r, c, v, text);
            const amount = Math.abs(v), wallet = walletOf(isFee && moneyCols[0] ? { ...m, wallet: moneyCols[0].m.wallet } : m);
            walletsUsed.add(wallet);
            const what = description || party || category || '(no description)';
            const rec = mkMovement(map, r, c, date, isFee ? `${m.header || 'Fee'}: ${what}` : what, reference, inKwacha(map, amount, date), direction ?? 'in', wallet, isFee ? 'Bank charges' : m.account || category || null, party, false);
            made++;
            if (never) { rec.status = 'left_out'; rec.reason = `Marked “${status}” in the file`; acc.records.push(rec); continue; }
            blockSum.set(c, r2((blockSum.get(c) ?? 0) + amount));
            allSum.set(c, r2((allSum.get(c) ?? 0) + amount));
            rowNet = r2(rowNet + (direction === 'out' ? -amount : amount));
            add(wallet, direction === 'out' ? -amount : amount);
            if (direction === 'out') totalOut = r2(totalOut + amount); else totalIn = r2(totalIn + amount);
            if (!date) { rec.status = 'check'; rec.reason = rawDate ? `Can't read the date "${rawDate}"` : 'No date on this row or above it'; }
            else if (date > today || date < '1990-01-01') { rec.status = 'check'; rec.reason = `The date ${date} is ${date > today ? 'in the future' : 'very old'}`; }
            else if (!direction) { rec.status = 'check'; rec.reason = 'Money in or money out?'; }
            else if (held) { rec.status = 'check'; rec.reason = held; }
            acc.records.push(rec);
        }
        if (!made && moneyCols.length && row.some((c) => clean(c)) && !acc.unread.some((u) => u.sheet === map.sheet && u.row === r)) roles[r] = 'note';
        if (balCol >= 0) seq.push({ row: r, net: rowNet, bal: balance(cell(balCol)) });
    }

    // Payments that haven't happened yet (a loan schedule): most of the sheet is in the future.
    const own = acc.records.slice(mine) as MovementRecord[];
    const ahead = own.filter((x) => x.date > today && x.status === 'check');
    if (ahead.length > 1 && ahead.length > own.length / 2) {
        for (const x of ahead) { x.status = 'left_out'; x.reason = 'Has not happened yet'; }
        acc.issues.push({ id: `future:${map.sheet}`, severity: 'check', title: `${ahead.length} payment${ahead.length === 1 ? '' : 's'} in “${map.sheet}” have not happened yet`, detail: 'Their dates are in the future (a repayment plan or a budget?), so they are left out. You can add them as scheduled payments instead.', where: ahead[0].src, suggestions: [{ label: 'Leave this sheet out', ops: [{ op: 'set_sheet', sheet: map.sheet, patch: { use: false } }] }] });
    }
    if (carriedHere.length) acc.issues.push({ id: `carry:${map.sheet}`, severity: 'check', title: 'A balance brought forward doesn’t follow on', detail: `${carriedHere[0].reason}. Something may be missing between the two.`, where: carriedHere[0].src, keys: carriedHere.map((x) => x.key), suggestions: [{ label: 'Leave it out', ops: [{ op: 'set_record', keys: carriedHere.map((x) => x.key), patch: { include: false } }] }] });
    const unsure = own.filter((x) => x.reason === 'Money in or money out?');
    if (unsure.length) {
        const cols = [...new Set(unsure.map((x) => x.src.col!))];
        const nameOf = (c: number) => map.columns[String(c)]?.header || `column ${String.fromCharCode(65 + (c % 26))}`;
        const both = cols.length === 2 && !unsure.some((x) => unsure.some((y) => y !== x && y.src.row === x.src.row));
        const label = (c: number, role: 'amount_in' | 'amount_out') => ({ op: 'label_column' as const, sheet: map.sheet, col: c, role });
        acc.issues.push({
            id: `direction:${map.sheet}`, severity: 'block', title: `Is the money in “${map.sheet}” coming in or going out?`, detail: 'The file shows amounts but does not say which way the money went.', where: unsure[0].src, keys: unsure.map((x) => x.key),
            suggestions: both
                ? [{ label: `“${nameOf(cols[0])}” is money in, “${nameOf(cols[1])}” is money out`, ops: [label(cols[0], 'amount_in'), label(cols[1], 'amount_out')] }, { label: `“${nameOf(cols[0])}” is money out, “${nameOf(cols[1])}” is money in`, ops: [label(cols[0], 'amount_out'), label(cols[1], 'amount_in')] }]
                : (['in', 'out'] as const).map((d) => ({ label: `Money ${d}`, ops: [{ op: 'set_sheet' as const, sheet: map.sheet, patch: { direction: d } }] })),
        });
    }
    const failed = own.filter((x) => x.status === 'left_out' && /^Marked/.test(x.reason || ''));
    if (failed.length) acc.issues.push({ id: `status:${map.sheet}`, severity: 'info', title: `${failed.length} row${failed.length === 1 ? ' is' : 's are'} left out because of the status`, detail: failed.some((x) => /“.*(invoice|bill)/i.test(x.reason!)) ? 'Invoices and bills ask for money; they are not money received or paid. Import the payments (a bank or mobile money statement) instead.' : `${[...new Set(failed.map((x) => x.reason!.replace(/^Marked (.*) in the file$/, '$1')))].join(', ')}: no money moved.`, where: failed[0].src, keys: failed.map((x) => x.key), suggestions: [...(failed.length === own.length && colsOf(map, 'party', 'name').length ? [{ label: 'Add the people only', ops: [{ op: 'set_sheet' as const, sheet: map.sheet, patch: { kind: 'parties' as const } }] }] : []), { label: 'Import them anyway', ops: [{ op: 'set_record', keys: failed.map((x) => x.key), patch: { include: true } }] }] });

    const balanceBreak = runningBreak(seq);
    if (balCol >= 0) acc.checks.push({
        id: `run:${map.sheet}`, ok: !balanceBreak, label: 'Running balance',
        detail: balanceBreak ? `Row ${balanceBreak.row + 1}: the balance should be ${fmt(balanceBreak.expected)} from the rows above, the file says ${fmt(balanceBreak.found)}` : 'Every row follows from the one above',
        where: balanceBreak ? { sheet: map.sheet, row: balanceBreak.row, col: balCol } : undefined,
    });
    if (closing && walletsUsed.size <= 1) {
        const expected = r2(openingTotal + totalIn - totalOut);
        // Some banks print a closing line from an earlier day. When every row follows on and the last one agrees, the rows win.
        const lastBal = [...seq].reverse().find((x) => x.bal !== null)?.bal ?? null, firstBal = seq.find((x) => x.bal !== null)?.bal ?? null;
        const agrees = balCol >= 0 && !balanceBreak && [lastBal, firstBal].some((b) => b !== null && Math.abs(b - expected) < 0.01);
        const same = Math.abs(expected - closing.value) < 0.01, ok = same || agrees;
        acc.checks.push({ id: `close:${map.sheet}`, ok, label: 'Closing balance', detail: same ? `${fmt(closing.value)} = opening + money in − money out` : agrees ? `${fmt(expected)} on the last row agrees. The file's own closing line says ${fmt(closing.value)}, which is out of date` : `Opening + in − out = ${fmt(expected)}, the file says ${fmt(closing.value)}`, where: { sheet: map.sheet, row: closing.row } });
    }
    acc.rowRoles[map.sheet] = roles;
}

const NEVER_HAPPENED = /fail|declin|cancel|reject|pending|unsuccess|not paid|unpaid|^credit$|owing|outstanding|void|expired|timed? ?out|not completed|incomplete/i;

/** Which way an unsigned or signed "Amount" goes: Cr/Dr marks, a minus, the In/Out column, the title, or the running balance. */
function signReader(sheet: GridSheet, map: SheetMap, moneyCols: { c: number; m: ColumnMap }[], balCol: number, dirCol: number) {
    const plain = moneyCols.filter((x) => x.m.role === 'amount').map((x) => x.c);
    const data = sheet.rows.map((r, i) => i).filter((i) => roleOfRow(map, i, sheet.rows[i] ?? []) === 'data');
    const cell = (r: number, c: number) => clean(sheet.rows[r]?.[c]);
    const info = new Map(plain.map((c) => {
        const vals = data.map((r) => ({ v: money(cell(r, c)), mark: crdr(cell(r, c)) })).filter((x) => x.v !== null);
        return [c, { cr: vals.some((x) => x.mark === 'cr'), dr: vals.some((x) => x.mark === 'dr'), neg: vals.filter((x) => x.v! < 0).length, n: vals.length }];
    }));
    // From the balance: the row's balance less the one before it (or after it, newest first).
    const byBalance = new Map<number, 'in' | 'out'>();
    if (balCol >= 0 && plain.length === 1) {
        const lines = sheet.rows.map((r, i) => i).filter((i) => ['data', 'opening'].includes(roleOfRow(map, i, sheet.rows[i] ?? [])) && money(cell(i, balCol)) !== null);
        const tryWay = (order: number[]) => {
            const got = new Map<number, 'in' | 'out'>();
            for (let i = 1; i < order.length; i++) {
                const a = money(cell(order[i], plain[0])), d = r2(money(cell(order[i], balCol))! - money(cell(order[i - 1], balCol))!);
                if (a !== null && a !== 0 && Math.abs(Math.abs(d) - Math.abs(a)) < 0.01) got.set(order[i], d > 0 ? 'in' : 'out');
            }
            return got;
        };
        const down = tryWay(lines), up = tryWay([...lines].reverse());
        for (const [r, d] of down.size >= up.size ? down : up) byBalance.set(r, d);
    }
    return (r: number, c: number, v: number, text: string): 'in' | 'out' | null => {
        const i = info.get(c)!, own = dirCol >= 0 ? directionOf(cell(r, dirCol)) : null;
        if (i.cr) return crdr(text) === 'cr' ? 'in' : 'out';
        if (i.dr) return crdr(text) === 'dr' ? 'out' : 'in';
        // An expense list where one refund is negative is not a signed statement.
        if (i.neg && !(map.direction === 'out' && i.neg < i.n / 2) && !own) return v >= 0 ? 'in' : 'out';
        const flip = (d: 'in' | 'out') => (v >= 0 || i.neg > i.n / 2 ? d : d === 'in' ? 'out' : 'in');
        if (own) return i.neg > i.n / 2 || v >= 0 ? own : own === 'out' ? 'out' : 'in';
        if (map.direction === 'signed') return v >= 0 ? 'in' : 'out';
        const seen = byBalance.get(r);
        if (seen) return seen;
        return map.direction ? flip(map.direction) : null;
    };
}

/** Where the running balance stops following, read downwards or (newest first) upwards; null when it holds one of the two ways. */
function runningBreak(seq: { row: number; net: number; bal: number | null; opening?: boolean }[]) {
    const walk = (list: typeof seq) => {
        let prev: number | null = null, n = 0, first: { row: number; expected: number; found: number } | null = null;
        for (const x of list) {
            if (x.opening && x.bal !== null) { prev = x.bal; continue; }
            if (x.bal === null) { if (prev !== null) prev = r2(prev + x.net); continue; }
            if (prev !== null) { const e = r2(prev + x.net); if (Math.abs(e - x.bal) >= 0.01) { n++; first ??= { row: x.row, expected: e, found: x.bal }; } }
            prev = x.bal;
        }
        return { n, first };
    };
    const down = walk(seq);
    if (!down.n) return null;
    const up = walk([...seq].reverse());
    return up.n < down.n ? up.first : down.first;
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
    const yearStart = map.asFrom || (map.year ? `${map.year}-01-01` : null), yearEnd = map.asOf || (map.year ? `${map.year}-12-31` : null);
    const shownTotals: { row: number; label: string; col: number; value: number }[] = [];
    const held = heldBy(map), rowPeriodCol = colsOf(map, 'period')[0]?.c ?? -1, first = acc.records.length;
    const typeOf = isPL ? guessResultType : guessAccountType;
    // "Assets | K" across the top is a heading over the names as well as a column name.
    if (map.headerRow !== null && nameCol >= 0 && /asset|liabilit|equity|income|expen|revenue/i.test(clean(sheet.rows[map.headerRow]?.[nameCol]))) section = clean(sheet.rows[map.headerRow][nameCol]);

    for (let r = 0; r < sheet.rows.length; r++) {
        const row = sheet.rows[r] ?? [];
        let role = roleOfRow(map, r, row);
        const cell = (c: number) => (c >= 0 ? clean(row[c]) : '');
        const name = cell(nameCol) || row.map(clean).find((x) => x && money(x) === null) || '';
        if (role === 'data' && rowPeriodCol < 0 && COMPUTED_LINE.test(name)) role = 'subtotal';
        roles[r] = role;
        if (rowPeriodCol >= 0) {
            // One line per month: every money column is a figure for that month.
            if (role !== 'data') continue;
            const p = periodOf(cell(rowPeriodCol), { year: map.year, order: map.dateOrder });
            for (const { c, m } of singleCols) {
                const text = cell(c), v = money(text); if (v === null && !isNil(text)) acc.unread.push({ sheet: map.sheet, row: r, col: c, text });
                if (!v) continue;
                const nm = m.header || `Column ${c + 1}`, hint = typeOf(nm), res = resolveAccount(nm, null, state, ctx, hint);
                const rec: PeriodTotalRecord = { type: 'period_total', key: `${map.sheet}!${r}!${c}`, src: { sheet: map.sheet, row: r, col: c }, status: 'ready', account: nm, accountId: res.id, accountType: res.type ?? hint, start: p?.start || '', end: p?.end || '', amount: inKwacha(map, v, p?.end ?? null) };
                if (!p) { rec.status = 'check'; rec.reason = `Can't read the period "${cell(rowPeriodCol)}"`; } else if (held) { rec.status = 'check'; rec.reason = held; }
                acc.records.push(rec);
            }
            continue;
        }
        if (role === 'section') { section = row.map(clean).filter(Boolean).join(' '); continue; }
        if (role === 'subtotal' || role === 'total' || role === 'closing') {
            for (const { c } of [...periodCols, ...singleCols]) { const v = money(cell(c)); if (v !== null) shownTotals.push({ row: r, label: name, col: c, value: v }); }
            continue;
        }
        if (role !== 'data' && role !== 'opening') continue;
        if (!name) continue;
        const typeHint = (typeCol >= 0 ? guessAccountType(cell(typeCol), cell(typeCol)) : null) ?? typeOf(name, section) ?? (isPL && (map.direction === 'in' || map.direction === 'out') ? (map.direction === 'in' ? 'INCOME' : 'EXPENSE') : null);
        const res = resolveAccount(name, codeCol >= 0 ? cell(codeCol) : null, state, ctx, typeHint);
        const type = res.type ?? typeHint;

        const push = (c: number, end: string | null, start: string | null, v: number) => {
            if (isPL) {
                const rec: PeriodTotalRecord = { type: 'period_total', key: `${map.sheet}!${r}!${c}`, src: { sheet: map.sheet, row: r, col: c }, status: 'ready', account: name, accountId: res.id, accountType: type, start: start || '', end: end || '', amount: inKwacha(map, v, end) };
                if (held) { rec.status = 'check'; rec.reason = held; }
                if (!start || !end) { rec.status = 'check'; rec.reason = 'Which period is this column for?'; }
                acc.records.push(rec);
            } else {
                const rec: BalanceRecord = { type: 'balance', key: `${map.sheet}!${r}!${c}`, src: { sheet: map.sheet, row: r, col: c }, status: 'ready', account: name, accountId: res.id, accountType: type, date: end || '', amount: inKwacha(map, v, end), use: 'history' };
                if (held) { rec.status = 'check'; rec.reason = held; }
                if (!end) { rec.status = 'check'; rec.reason = 'What date is this balance at?'; }
                acc.records.push(rec);
            }
        };
        // "5,000 Cr" on a single column: the normal side for a liability, the other side for an asset.
        const signed = (c: number) => {
            const text = cell(c), v = money(text), side = crdr(text);
            if (v === null) { if (!isNil(text)) acc.unread.push({ sheet: map.sheet, row: r, col: c, text }); return null; }
            return side && type ? ((side === 'dr') === DEBIT_NORMAL(type) ? v : -v) : v;
        };
        if (periodCols.length) {
            for (const { c, m } of periodCols) { const v = signed(c); if (v === null || v === 0) continue; push(c, m.period?.end ?? null, m.period?.start ?? null, v); }
        } else if (debitCol >= 0 || creditCol >= 0) {
            const d = money(cell(debitCol)) ?? 0, cr = money(cell(creditCol)) ?? 0;
            if (!d && !cr) continue;
            const natural = DEBIT_NORMAL(type) || type === null ? d - cr : cr - d;
            push(debitCol >= 0 ? debitCol : creditCol, isPL ? yearEnd : asOf, yearStart, natural);
            (acc.records[acc.records.length - 1] as any)._dc = { d, c: cr };
        } else {
            for (const { c } of singleCols.slice(0, 1)) { const v = signed(c); if (v === null || v === 0) continue; push(c, isPL ? yearEnd : asOf, yearStart, v); }
        }
    }
    // Forecasts and budgets: periods that have not started, balances on days still to come.
    const now = new Date().toISOString().slice(0, 10), soon = new Date(Date.now() + 45 * 864e5).toISOString().slice(0, 10);
    const ahead = acc.records.slice(first).filter((x) => (x.type === 'period_total' && x.start > now) || (x.type === 'balance' && x.date > soon));
    if (ahead.length) {
        for (const x of ahead) { x.status = 'left_out'; x.reason = 'Has not happened yet'; }
        acc.issues.push({ id: `future:${map.sheet}`, severity: 'check', title: `“${map.sheet}” has figures for the future`, detail: `${ahead.length} figures are for periods that have not started (a forecast or a budget), so they are left out.`, where: ahead[0].src, suggestions: [{ label: 'Leave this sheet out', ops: [{ op: 'set_sheet', sheet: map.sheet, patch: { use: false } }] }] });
    }
    if (isPL) tidyResult(acc, first, shownTotals, roles);
    acc.rowRoles[map.sheet] = roles;
    return shownTotals;
}

/**
 * Two habits of written profit and loss accounts: costs shown in brackets because they are taken away (a cost of 80,000, not
 * minus 80,000), and "Cost of goods sold" worked out from the lines above it (opening stock + purchases − closing stock).
 */
function tidyResult(acc: Acc, first: number, totals: { row: number; label: string; col: number; value: number }[], roles: RowRole[]) {
    const own = acc.records.slice(first).filter((r): r is PeriodTotalRecord => r.type === 'period_total');
    const drop = new Set<ImportRecord>();
    for (const col of new Set(own.map((r) => r.src.col!))) {
        const list = own.filter((r) => r.src.col === col), costs = list.filter((r) => r.accountType === 'EXPENSE');
        if (costs.filter((r) => r.amount < 0).length > costs.length / 2) for (const r of costs) r.amount = r2(-r.amount);
        for (const r of list) {
            if (!/^(total )?cost of (goods|sales)/i.test(r.account)) continue;
            const above = list.filter((x) => x.src.row < r.src.row && x.accountType === 'EXPENSE').reverse();
            let sum = 0;
            for (let i = 0; i < above.length; i++) {
                sum = r2(sum + above[i].amount);
                if (i > 0 && Math.abs(sum - r.amount) < 0.01) { drop.add(r); totals.push({ row: r.src.row, label: r.account, col, value: r.amount }); roles[r.src.row] = 'subtotal'; break; }
            }
        }
    }
    if (drop.size) acc.records.splice(first, acc.records.length - first, ...acc.records.slice(first).filter((r) => !drop.has(r)));
}

// ─── Journals ──────────────────────────────────────────────────────────────────────────────────────

function journalsOf(sheet: GridSheet, map: SheetMap, state: SessionState, ctx: OrgContext, acc: Acc) {
    const dateCol = colsOf(map, 'date')[0]?.c ?? -1, refCol = colsOf(map, 'reference')[0]?.c ?? -1;
    const nameCol = colsOf(map, 'account')[0]?.c ?? -1, codeCol = colsOf(map, 'account_code')[0]?.c ?? -1;
    const memoCol = colsOf(map, 'description')[0]?.c ?? -1;
    const dCol = colsOf(map, 'debit')[0]?.c ?? -1, cCol = colsOf(map, 'credit')[0]?.c ?? -1, aCol = colsOf(map, 'amount')[0]?.c ?? -1;
    const roles: RowRole[] = [];
    const groups = new Map<string, JournalRecord>();
    let lastDate: string | null = null, lastRef = '', open = '';
    const held = heldBy(map);
    for (let r = 0; r < sheet.rows.length; r++) {
        const row = sheet.rows[r] ?? [];
        const role = roleOfRow(map, r, row);
        roles[r] = role;
        if (role !== 'data') continue;
        const cell = (c: number) => (c >= 0 ? clean(row[c]) : '');
        const rawDate = cell(dateCol);
        if (rawDate) { const d = (map.swapDates ? swapDay(rawDate) : null) ?? parseDate(rawDate, { order: map.dateOrder, year: map.year }); if (d) { lastDate = d; if (refCol >= 0) lastRef = cell(refCol) || lastRef; } }
        else if (refCol >= 0 && cell(refCol)) lastRef = cell(refCol);
        const name = cell(nameCol) || cell(codeCol);
        if (!name) continue;
        let d = money(cell(dCol)) ?? 0, c = money(cell(cCol)) ?? 0;
        if (aCol >= 0 && dCol < 0 && cCol < 0) { const n = money(cell(aCol)) ?? 0, a = crdr(cell(aCol)) === 'cr' ? -Math.abs(n) : n; d = a > 0 ? a : 0; c = a < 0 ? -a : 0; }
        if (d < 0) { c += -d; d = 0; } if (c < 0) { d += -c; c = 0; }
        if (!d && !c) continue;
        for (const c2 of [dCol, cCol]) if (c2 >= 0 && money(cell(c2)) === null && !isNil(cell(c2))) acc.unread.push({ sheet: map.sheet, row: r, col: c2, text: cell(c2) });
        const res = resolveAccount(cell(nameCol) || name, codeCol >= 0 ? cell(codeCol) : null, state, ctx, guessAccountType(name));
        const gk = refCol >= 0 && lastRef ? `${lastRef}|${lastDate}` : (() => {
            // No numbers: lines of one date belong together until debits equal credits.
            const g = groups.get(open), sum = g ? r2(g.lines.reduce((t, l) => t + l.debit - l.credit, 0)) : 0;
            if (!g || g.date !== (lastDate || '') || (g.lines.length > 1 && Math.abs(sum) < 0.01)) open = `${lastDate}|${r}`;
            return open;
        })();
        let g = groups.get(gk);
        if (!g) {
            g = { type: 'journal', key: `${map.sheet}!J${r}`, src: { sheet: map.sheet, row: r }, status: 'ready', date: lastDate || '', reference: refCol >= 0 ? lastRef || null : null, memo: cell(memoCol), lines: [] };
            groups.set(gk, g);
        }
        g.lines.push({ account: cell(nameCol) || name, accountId: res.id, debit: inKwacha(map, d, lastDate), credit: inKwacha(map, c, lastDate), memo: cell(memoCol) || undefined });
    }
    for (const g of groups.values()) {
        const d = r2(g.lines.reduce((s, l) => s + l.debit, 0)), c = r2(g.lines.reduce((s, l) => s + l.credit, 0));
        if (!g.date) { g.status = 'check'; g.reason = 'No date for this entry'; }
        else if (Math.abs(d - c) >= 0.01) { g.status = 'check'; g.reason = `Doesn't balance: debits ${fmt(d)}, credits ${fmt(c)}`; }
        else if (held) { g.status = 'check'; g.reason = held; }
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
    // Sizes under a heading ("Socks": 4-5 years, 6-7 years) need the heading to tell them apart.
    let section = '';
    const repeated = new Set<string>(), once = new Set<string>(), nameCol = fields.find(([, m]) => m.role === 'name')?.[0];
    if (map.kind === 'products' && nameCol) sheet.rows.forEach((row, i) => { const n = norm(clean(row[+nameCol])); if (n && roleOfRow(map, i, row) === 'data') { if (once.has(n)) repeated.add(n); once.add(n); } });
    for (let r = 0; r < sheet.rows.length; r++) {
        const row = sheet.rows[r] ?? [];
        const role = roleOfRow(map, r, row);
        roles[r] = role;
        if (role === 'section') { section = row.map(clean).filter(Boolean).join(' '); continue; }
        if (role !== 'data') continue;
        const f: Record<string, string> = {};
        for (const [c, m] of fields) {
            const v = clean(row[+c]); if (!v || m.role === 'name' || m.role === 'party' || m.role === 'description') continue;
            // Two prices: the one people pay (retail) wins over the one the shop pays.
            if (f[m.role] && !(m.role === 'price' && /retail|selling/i.test(m.header || ''))) continue;
            f[m.role] = v;
        }
        // "Surname | First name" → "First Surname"; otherwise the name column, or whatever text stands in for it.
        const named = fields.filter(([, m]) => m.role === 'name').sort(([, a], [, b]) => Number(/surname|last/i.test(a.header || '')) - Number(/surname|last/i.test(b.header || '')));
        const pick = (named.length ? named : fields.filter(([, m]) => m.role === 'party' || m.role === 'description').slice(0, 1)).map(([c]) => clean(row[+c])).filter(Boolean).join(' ');
        if (pick) f.name = pick;
        // Excel drops the first 0 of a phone number.
        if (f.phone && /^[79]\d{8}$/.test(f.phone.replace(/[\s-]/g, ''))) f.phone = `0${f.phone}`;
        if (!f.name) continue;
        if (section && repeated.has(norm(f.name))) f.name = `${section} ${f.name}`;
        const key = `${map.sheet}!${r}`;
        const dupKey = norm(f.phone || '') || norm(f.email || '') || norm(f.name);
        const rec = map.kind === 'products'
            ? ({ type: 'product', key, src: { sheet: map.sheet, row: r }, status: 'ready', fields: f } as ProductRecord)
            : ({ type: 'party', key, src: { sheet: map.sheet, row: r }, status: 'ready', partyKind: map.partyKind || 'customers', fields: f } as PartyRecord);
        // The same person on the bonus sheet and the master list is one person.
        const who = `${map.kind === 'products' ? 'product' : map.partyKind}|${norm(f.name)}`, before = acc.people.get(who);
        if (before && before !== map.sheet) { rec.status = 'duplicate'; rec.reason = `Already on “${before}”`; }
        else if (!before) acc.people.set(who, map.sheet);
        if (rec.status === 'duplicate') { acc.records.push(rec); continue; }
        if (seen.has(dupKey)) { rec.status = 'duplicate'; rec.reason = `Same as row ${+seen.get(dupKey)!.split('!')[1] + 1} in the file`; }
        else seen.set(dupKey, key);
        if (map.kind === 'products' && f.price && money(f.price) === null) { rec.status = 'check'; rec.reason = `Can't read the price "${f.price}"`; }
        acc.records.push(rec);
    }
    acc.rowRoles[map.sheet] = roles;
}

// ─── Main ──────────────────────────────────────────────────────────────────────────────────────────

export function normalise(grid: Grid, state: SessionState, ctx: OrgContext): Normalised {
    const acc: Acc = { records: [], issues: [], checks: [], rowRoles: {}, carried: new Map(), unread: [], figures: new Set(), people: new Map() };
    const figureTotals: { map: SheetMap; totals: { row: number; label: string; col: number; value: number }[] }[] = [];

    for (const raw of grid.sheets) {
        const map = state.map.sheets.find((m) => m.sheet === raw.name);
        if (!map) continue;
        const sheet = effectiveSheet(raw, state.cellEdits);
        if (map.kind === 'ignore' && sheet.rows.filter((r) => r.some((c) => money(c) !== null)).length > 1) acc.figures.add(map.sheet);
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
    sheetQuestions(acc, grid, state);
    acc.issues.sort((a, b) => SEV[a.severity] - SEV[b.severity]);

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
function duplicateFinder(ctx: OrgContext, records: ImportRecord[]) {
    const k = (w: string | null, d: string, a: number) => `${w}|${d}|${r2(a).toFixed(2)}`;
    const existing = new Map<string, OrgContext['existing']>(), dates = new Map<string, string[]>();
    for (const e of ctx.existing) { const x = k(e.wallet, e.direction, e.amount); const l = existing.get(x); if (l) l.push(e); else existing.set(x, [e]); }
    if (existing.size) for (const o of records) if (o.type === 'movement' && o.date) { const x = k(o.wallet, o.direction, o.amount); if (existing.has(x)) dates.set(x, [...(dates.get(x) ?? []), o.date]); }
    const used = new Set<string>();
    return (rec: MovementRecord) => {
        const x = k(rec.wallet, rec.direction, rec.amount);
        const cands = (existing.get(x) ?? []).filter((e) => !used.has(e.id) && daysBetween(e.date, rec.date) <= 3).sort((a, b) => daysBetween(a.date, rec.date) - daysBetween(b.date, rec.date));
        const hit = cands.find((e) => { const d = daysBetween(e.date, rec.date); return !(dates.get(x) ?? []).some((o) => daysBetween(e.date, o) < d); });
        if (hit) used.add(hit.id);
        return hit;
    };
}

function markDuplicates(records: ImportRecord[], state: SessionState, ctx: OrgContext, issues: Issue[]) {
    const inFile = new Map<string, MovementRecord>();
    const find = duplicateFinder(ctx, records), twins: MovementRecord[] = [], copies: MovementRecord[] = [];
    let already = 0, alreadyFrom: string | null = null, alreadyWallet: string | null = null;
    for (const rec of records) {
        if (rec.type !== 'movement' || rec.status !== 'ready' || !rec.date) continue;
        if (rec.wallet?.startsWith('?')) { rec.status = 'check'; rec.reason = `Which wallet is “${rec.wallet.slice(1)}”?`; continue; }
        const wallet = ctx.wallets.find((w) => w.key === rec.wallet);
        const fp = fingerprint(rec.wallet!, rec.date, rec.amount, rec.direction, rec.reference || rec.description);
        if (ctx.importedFingerprints.has(fp)) { rec.status = 'duplicate'; rec.reason = 'Imported before from a file'; continue; }
        const twin = inFile.get(fp);
        // Three K20 sales on one day are three sales. Only the same reference number, or the same row on another sheet, is a copy.
        if (twin && twin.src.sheet === rec.src.sheet && !(rec.reference && rec.reference === twin.reference)) twins.push(rec);
        else if (twin) { copies.push(rec); rec.status = 'duplicate'; rec.duplicateOf = twin.key; rec.reason = `Same as row ${twin.src.row + 1} of ${twin.src.sheet}`; continue; }
        inFile.set(fp, rec);
        if (wallet?.coveredFrom && rec.date >= wallet.coveredFrom && !rec.opening) {
            rec.status = 'already_recorded'; rec.reason = `${wallet.name} already has records from ${wallet.coveredFrom}`;
            already++; if (!alreadyFrom || wallet.coveredFrom < alreadyFrom) { alreadyFrom = wallet.coveredFrom; alreadyWallet = wallet.name; }
            continue;
        }
        // Same amount, same direction, same wallet, within 3 days → probably the same payment.
        const hit = find(rec);
        if (hit) { rec.status = 'duplicate'; rec.duplicateOf = hit.id; rec.reason = `Looks like “${hit.description.slice(0, 60)}” on ${hit.date}, already in MoneyWise`; }
        if (rec.opening && wallet && ctx.existing.some((e) => e.wallet === rec.wallet && e.date < rec.date)) { rec.status = 'left_out'; rec.reason = `${wallet.name} already has a balance before ${rec.date}`; }
    }
    if (twins.length) issues.push({
        id: 'twins', severity: 'info', title: `${twins.length} row${twins.length === 1 ? ' looks' : 's look'} the same as another row`, detail: 'Same day, amount and words. They are imported, because small sales often repeat. Leave them out if they were written twice.',
        where: twins[0].src, keys: twins.map((x) => x.key), suggestions: [{ label: 'Leave the repeats out', ops: [{ op: 'set_record', keys: twins.map((x) => x.key), patch: { include: false } }] }],
    });
    if (copies.length) issues.push({
        id: 'copies', severity: 'check', title: `${copies.length} row${copies.length === 1 ? ' is' : 's are'} in the file twice`, detail: `${copies[0].reason}. The second copy is left out.`,
        where: copies[0].src, keys: copies.map((x) => x.key), suggestions: [{ label: 'Import them anyway', ops: [{ op: 'set_record', keys: copies.map((x) => x.key), patch: { include: true } }] }],
    });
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
            if (!g.length) continue;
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
        if (p?.include === true && (rec.status === 'duplicate' || (rec.type === 'movement' && rec.opening && rec.status === 'check' && /this starts at/.test(rec.reason || '')) || rec.status === 'already_recorded' || rec.status === 'left_out')) { rec.status = 'ready'; rec.reason = 'You chose to import this'; continue; }
        if (state.includeAlreadyRecorded && rec.status === 'already_recorded') { rec.status = 'ready'; rec.reason = 'Imported although the wallet has records for this date'; }
    }
}

function collectIssues(acc: Acc, state: SessionState, ctx: OrgContext) {
    const { records, issues } = acc;
    // Unknown wallets, one per label.
    const wallets = new Map<string, number>();
    for (const r of records) if (r.type === 'movement' && r.status !== 'left_out' && r.wallet?.startsWith('?')) wallets.set(r.wallet.slice(1), (wallets.get(r.wallet.slice(1)) ?? 0) + 1);
    for (const [label, n] of wallets) {
        const first = records.find((r) => r.type === 'movement' && r.wallet === `?${label}`)!;
        issues.push({
            id: `wallet:${label}`, severity: 'block', title: label === 'this file' ? 'Which wallet is this file’s money in?' : `Which wallet is “${label}”?`,
            detail: `${n} row${n === 1 ? '' : 's'} of money in or out need a wallet.`, where: { sheet: first.src.sheet, row: first.src.row, col: first.src.col },
            suggestions: [
                ...ctx.wallets.filter((w) => w.kind !== 'moneywise')
                    .sort((a, b) => Number(/mobile|momo|airtel|mtn/i.test(label) && b.kind === 'mobile') - Number(/mobile|momo|airtel|mtn/i.test(label) && a.kind === 'mobile') || Number(/bank/i.test(label) && b.kind === 'bank') - Number(/bank/i.test(label) && a.kind === 'bank'))
                    .slice(0, 5).map((w) => ({ label: w.name, ops: [{ op: 'map_wallet' as const, label, wallet: w.key }] })),
                { label: 'A new wallet', ops: [{ op: 'map_wallet' as const, label, wallet: `NEW:${/mobile|momo|airtel|mtn|zamtel/i.test(label) ? 'mobile' : /bank/i.test(label) ? 'bank' : 'cash'}:${label === 'this file' ? 'Imported cash' : label}` }] },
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
    const untyped = new Map<string, Set<string>>();
    for (const r of records) if ((r.type === 'balance' || r.type === 'period_total') && r.status !== 'left_out' && !r.accountType) untyped.set(r.src.sheet, (untyped.get(r.src.sheet) ?? new Set()).add(r.account));
    // Dozens of names we don't know is one question (is this a list of accounts at all?), not dozens.
    const crowded = new Set([...untyped].filter(([, names]) => names.size > 12).map(([s]) => s));
    for (const s of crowded) {
        const names = [...untyped.get(s)!], pl = records.some((r) => r.src.sheet === s && r.type === 'period_total');
        const all = (t: string) => names.map((n) => ({ op: 'map_account' as const, name: n.toLowerCase(), create: { type: t } }));
        issues.push({ id: `types:${s}`, severity: 'block', title: `${names.length} names in “${s}” don't look like accounts`, detail: `${names.slice(0, 4).map((n) => `“${n}”`).join(', ')}… If they are not income, expenses or balances, leave the sheet out or change what it holds.`, where: { sheet: s, row: 0 }, suggestions: [{ label: 'Leave this sheet out', ops: [{ op: 'set_sheet', sheet: s, patch: { use: false } }] }, ...(pl ? [{ label: 'They are all expenses', ops: all('EXPENSE') }, { label: 'They are all income', ops: all('INCOME') }] : [])] });
    }
    for (const r of records) {
        if (r.status === 'left_out' || crowded.has(r.src.sheet)) continue;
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
    for (const m of state.map.sheets) if (m.kind === 'ignore' && (m.use || (m.by !== 'you' && !m.flags?.includes('hidden') && acc.figures.has(m.sheet)))) issues.push({
        id: `kind:${m.sheet}`, severity: 'check', title: `What is “${m.sheet}”?`, detail: 'It has figures, but we can’t tell what they are, so nothing is imported from it. Tell us what the sheet holds, or leave it out.', where: { sheet: m.sheet, row: 0 },
        suggestions: (['money_movements', 'balances', 'period_totals', 'journals', 'parties', 'products'] as const)
            .map<Suggestion>((k) => ({ label: KIND_LABEL[k], ops: [{ op: 'set_sheet', sheet: m.sheet, patch: { kind: k } }] })).concat({ label: 'Leave it out', ops: [{ op: 'set_sheet', sheet: m.sheet, patch: { use: false } }] }),
    });
    if (!records.length && !issues.length) issues.push({ id: 'nothing', severity: 'info', title: 'We found no records in this file', detail: 'It may be a blank form, or not a financial document. Nothing will be imported.', suggestions: [] });
}

const SEV = { block: 0, check: 1, info: 2 } as const;
/** Questions about a whole sheet: things that would import wrongly without a word if nobody asked. */
function sheetQuestions(acc: Acc, grid: Grid, state: SessionState) {
    const { issues, records } = acc;
    const patch = (sheet: string, p: Extract<Op, { op: 'set_sheet' }>['patch']) => [{ op: 'set_sheet' as const, sheet, patch: p }];
    const payroll: string[] = [];
    for (const map of state.map.sheets) {
        const at = { sheet: map.sheet, row: map.headerRow ?? 0 }, has = (f: string) => (map.flags ?? []).includes(f as any);
        if (has('hidden') && !map.use) issues.push({ id: `hidden:${map.sheet}`, severity: 'info', title: `“${map.sheet}” is a hidden sheet`, detail: 'It is hidden in the workbook (often an old copy), so it is left out.', where: at, suggestions: [{ label: 'Import it too', ops: patch(map.sheet, { use: true, dismiss: 'hidden' }) }] });
        if (!map.use) continue;
        const out = { label: 'Leave this sheet out', ops: patch(map.sheet, { use: false }) };
        if (has('currency')) issues.push({ id: `currency:${map.sheet}`, severity: 'block', title: `“${map.sheet}” is not in kwacha`, detail: 'MoneyWise keeps books in kwacha. Type the rate to use for the whole sheet (kwacha for 1 unit), or say that the amounts are already in kwacha.', where: at, input: { label: 'Kwacha for 1', sheet: map.sheet, field: 'scale' }, suggestions: [{ label: 'They are in kwacha', ops: patch(map.sheet, { dismiss: 'currency' }) }, out] });
        if (has('thousands')) issues.push({ id: `thousands:${map.sheet}`, severity: 'check', title: 'The figures are in thousands', detail: `The title says K'000, so 1,500 is read as K1,500,000.`, where: at, suggestions: [{ label: 'Yes, multiply by 1,000', ops: patch(map.sheet, { dismiss: 'thousands' }) }, { label: 'No, they are full amounts', ops: patch(map.sheet, { scale: 1, dismiss: 'thousands' }) }] });
        if (has('swapped')) issues.push({ id: `swapped:${map.sheet}`, severity: 'check', title: 'Some dates had day and month swapped', detail: 'Excel read dates like 05/01 as 1 May while leaving 13/01 alone. They are read day first, which puts the rows in order.', where: at, suggestions: [{ label: 'Good, day first', ops: patch(map.sheet, { dismiss: 'swapped' }) }, { label: 'Undo the swap', ops: patch(map.sheet, { swapDates: false, dismiss: 'swapped' }) }] });
        if (has('payroll')) payroll.push(map.sheet);
        if (has('agentfloat')) {
            const cols = (re: RegExp) => Object.entries(map.columns).filter(([, m]) => re.test((m.header || '').toLowerCase())).map(([c]) => +c);
            issues.push({ id: `agentfloat:${map.sheet}`, severity: 'block', title: 'Is this customers’ money or yours?', detail: 'This looks like a mobile money agent’s book. Deposits and withdrawals belong to customers; your income is the commission.', where: at, suggestions: [
                { label: 'Only the commission is mine', ops: [...cols(/deposit|withdraw|float|cash/).map((c) => ({ op: 'label_column' as const, sheet: map.sheet, col: c, role: 'ignore' as const })), ...cols(/commission/).map((c) => ({ op: 'label_column' as const, sheet: map.sheet, col: c, role: 'amount_in' as const })), ...patch(map.sheet, { dismiss: 'agentfloat' })] },
                { label: 'Import it all as mine', ops: patch(map.sheet, { dismiss: 'agentfloat' }) }, out] });
        }
        if (has('ledger')) {
            const g = grid.sheets.find((x) => x.name === map.sheet);
            const sections = [...new Set((g?.rows ?? []).filter((r, i) => roleOfRow(map, i, r) === 'section').map((r) => r.map(clean).filter(Boolean).join(' ')))].filter((t) => /bank|cash|wallet|airtel|mtn|zamtel|zanaco|fnb|stanbic|absa/i.test(t)).slice(0, 5);
            issues.push({ id: `ledgerbyaccount:${map.sheet}`, severity: 'block', title: 'This ledger shows every payment twice', detail: 'It lists each payment once under the bank and again under the income or expense account. Choose the bank or cash account to read; the rest repeats it. A Journal report imports everything at once.', where: at, suggestions: [...sections.map((t) => ({ label: `Read “${t}”`, ops: patch(map.sheet, { onlySection: t, dismiss: 'ledger' }) })), out] });
        }
        // Amounts still owed, and payments with no date to record them on.
        const owedCols = Object.entries(map.columns).filter(([, m]) => m.role === 'owed').map(([c]) => +c), rows = grid.sheets.find((x) => x.name === map.sheet)?.rows ?? [];
        if (owedCols.length) {
            const owing = rows.map((r, i) => (roleOfRow(map, i, r) === 'data' ? owedCols.reduce((t, c) => t + (money(r[c]) ?? 0), 0) : 0)).filter((v) => v > 0);
            const people = map.kind === 'parties';
            if (owing.length) issues.push({ id: `owed:${map.sheet}`, severity: 'check', title: `${fmt(owing.reduce((a, b) => a + b, 0))} is still owed`, detail: `${owing.length} ${owing.length === 1 ? 'line has' : 'lines have'} an unpaid amount. ${people ? 'The people are added, but what they owe or have paid is not recorded, because there is no date for it.' : 'Only what was paid is recorded.'} Send an invoice for the rest from Sales.`, where: at, suggestions: [] });
        }
        // Old kwacha.
        if (map.rebase === undefined) {
            const old = records.filter((r) => r.src.sheet === map.sheet && ((r.type === 'movement' || r.type === 'balance') ? r.date : r.type === 'period_total' ? r.end : r.type === 'journal' ? r.date : '') > '' && ((r.type === 'movement' || r.type === 'balance' || r.type === 'journal') ? r.date : (r as PeriodTotalRecord).end) < REBASED);
            if (old.length) issues.push({ id: `oldkwacha:${map.sheet}`, severity: 'block', title: `${old.length} row${old.length === 1 ? ' is' : 's are'} from before 2013`, detail: 'In January 2013 three zeros came off the kwacha: K1,000,000 became K1,000. Are these in old or new kwacha?', where: old[0].src, suggestions: [{ label: 'Old kwacha: divide by 1,000', ops: patch(map.sheet, { rebase: true }) }, { label: 'Already new kwacha', ops: patch(map.sheet, { rebase: false }) }] });
        }
        const unread = acc.unread.filter((u) => u.sheet === map.sheet);
        if (unread.length) issues.push({ id: `unread:${map.sheet}`, severity: 'check', title: `${unread.length} amount${unread.length === 1 ? '' : 's'} can’t be read`, detail: `${unread.slice(0, 4).map((u) => `Row ${u.row + 1}: “${u.text.slice(0, 30)}”`).join(', ')}${unread.length > 4 ? '…' : ''}. These rows are not imported until you type the amount.`, where: unread[0], suggestions: [] });
    }
    if (payroll.length) issues.push({
        id: `payroll:${payroll[0]}`, severity: 'check', title: payroll.length === 1 ? `“${payroll[0]}” is a payroll sheet` : `${payroll.length} payroll sheets`,
        detail: `${payroll.length > 1 ? `${payroll.slice(0, 5).map((x) => `“${x}”`).join(', ')}${payroll.length > 5 ? '…' : ''}. ` : ''}The staff can be added. The pay itself is not recorded from here: run it in Payroll, or import the bank or mobile money statement it was paid from.`, where: { sheet: payroll[0], row: 0 },
        suggestions: [{ label: 'Add the staff only', ops: payroll.flatMap((x) => patch(x, { dismiss: 'payroll' })) }, { label: payroll.length === 1 ? 'Leave this sheet out' : 'Leave them all out', ops: payroll.flatMap((x) => patch(x, { use: false })) }],
    });
}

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
