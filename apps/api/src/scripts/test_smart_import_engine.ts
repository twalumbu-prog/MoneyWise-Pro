/**
 * Smart Import engine scenarios: no database, no AI. Each scenario is a file as a person would really keep it, read by the
 * rules-only labeller, normalised against a small made-up organisation, then edited the way the review screen edits it.
 *
 *   npm run test:smart-import:engine
 */
import { initialState, applyOp } from '../services/smartImport/state';
import { normalise } from '../services/smartImport/normalise';
import type { Grid, OrgContext, SessionState, MovementRecord, BalanceRecord, PeriodTotalRecord, JournalRecord, Op } from '../services/smartImport/types';

const results: { name: string; ok: boolean; detail?: string }[] = [];
function step(name: string, fn: () => void) {
    try { fn(); results.push({ name, ok: true }); console.log(`PASS  ${name}`); }
    catch (e: any) { results.push({ name, ok: false, detail: e?.message }); console.log(`FAIL  ${name} — ${e?.message}`); }
}
const must = (c: any, msg: string) => { if (!c) throw new Error(msg); };
const eq = (a: any, b: any, msg: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };

const ACC = (id: string, name: string, type: string, code: string | null = null) => ({ id, name, type, code });
const ctx = (over: Partial<OrgContext> = {}): OrgContext => ({
    accounts: [
        ACC('a-sales', 'Sales Income', 'INCOME', '4000'), ACC('a-stock', 'Stock Purchases', 'EXPENSE', '5000'), ACC('a-elec', 'Electricity', 'EXPENSE'),
        ACC('a-rent', 'Rent', 'EXPENSE'), ACC('a-trans', 'Transport', 'EXPENSE'), ACC('a-draw', "Owner's Drawings", 'EQUITY'),
        ACC('a-cash', 'Cash on hand', 'ASSET', '1000'), ACC('a-bank', 'Zanaco Bank', 'ASSET', '1010'), ACC('a-cap', 'Capital', 'EQUITY', '3000'),
        ACC('a-ap', 'Accounts Payable', 'LIABILITY', '2000'), ACC('a-ar', 'Accounts Receivable', 'ASSET', '1100'),
    ],
    wallets: [
        { key: 'CASH', name: 'Cash', kind: 'cash', coveredFrom: null },
        { key: 'EXT:airtel', name: 'Airtel Money', kind: 'mobile', coveredFrom: null },
        { key: 'EXT:zanaco', name: 'Zanaco', kind: 'bank', coveredFrom: null },
        { key: 'MW:main', name: 'Main Wallet', kind: 'moneywise', coveredFrom: '2025-02-01' },
    ],
    existing: [], importedFingerprints: new Set(), ...over,
});
const run = (grid: Grid, st: SessionState, c = ctx()) => normalise(grid, st, c);
const apply = (st: SessionState, ...ops: Op[]) => ops.reduce(applyOp, st);
const movements = (n: ReturnType<typeof run>) => n.records.filter((r) => r.type === 'movement') as MovementRecord[];

// ── 1. A shop's hand-kept cash book: month headings, day/month dates, two money-in columns, a "Paid by" column ────────────────
const cashBook: Grid = { sheets: [{ name: 'Daily book', rows: [
    ['MWILA STORES DAILY BOOK 2025', '', '', '', '', '', ''],
    ['', '', '', '', '', '', ''],
    ['Date', 'Details', 'Cash in', 'Mobile in', 'Paid out', 'Paid by', 'Notes'],
    ['JANUARY', '', '', '', '', '', ''],
    ['02/01', 'Opening balance b/f', '1,200.00', '', '', '', ''],
    ['03/01', 'Sales', '850.00', '420.00', '', '', ''],
    ['04/01', 'Mealie meal stock - Zambeef', '', '', '2,300.00', 'Cash', ''],
    ['06/01', 'Sales', '910.00', '300.00', '', '', ''],
    ['07/01', 'ZESCO units', '', '', '250.00', 'Cash', ''],
    ['09/01', 'School fees Chileshe', '', '', '1,500.00', 'Airtel', 'personal'],
    ['10/01', 'Sales', '780.00', '510.00', '', '', ''],
    ['', 'TOTAL JANUARY', '3,740.00', '1,230.00', '4,050.00', '', ''],
    ['FEBRUARY', '', '', '', '', '', ''],
    ['01/02', 'Sales', '640.00', '380.00', '', '', ''],
    ['03/02', 'Transport to town', '', '', '120.00', 'Cash', ''],
    ['03/02', 'Sales', '640.00', '380.00', '', '', ''],
    ['05/02', 'Shop rent Feb', '', '', '1,800.00', 'Cash', ''],
    ['', 'TOTAL FEBRUARY', '1,280.00', '760.00', '1,920.00', '', ''],
] }] };

step('cash book: reads the year, header, month headings, opening and totals', () => {
    const st = initialState(cashBook);
    const m = st.map.sheets[0];
    eq(m.kind, 'money_movements', 'kind'); eq(m.year, 2025, 'year'); eq(m.headerRow, 2, 'header row');
    eq(m.columns['0'].role, 'date', 'col A'); eq(m.columns['1'].role, 'description', 'col B');
    eq(m.columns['2'].role, 'amount_in', 'col C'); eq(m.columns['3'].role, 'amount_in', 'col D'); eq(m.columns['4'].role, 'amount_out', 'col E');
    eq(m.columns['5'].role, 'wallet', 'col F');
    eq(m.rows['3'], 'section', 'JANUARY row'); eq(m.rows['4'], 'opening', 'opening row'); eq(m.rows['11'], 'subtotal', 'Jan total');
});

step('cash book: asks which wallet "Mobile in" is, and the totals add up', () => {
    const n = run(cashBook, initialState(cashBook));
    must(n.issues.some((i) => i.id === 'wallet:Mobile' && i.severity === 'block'), `expected a wallet question, got ${n.issues.map((i) => i.id).join(', ')}`);
    const sums = n.checks.filter((c) => c.id.startsWith('sum:'));
    must(sums.length >= 6, `expected 6 total checks, got ${sums.length}`);
    must(sums.every((c) => c.ok), `a total failed: ${sums.filter((c) => !c.ok).map((c) => c.detail).join(' | ')}`);
    const mv = movements(n);
    eq(mv.filter((r) => !r.opening).length, 15, 'movement count');
    const zesco = mv.find((r) => r.description === 'ZESCO units')!;
    eq([zesco.date, zesco.direction, zesco.amount, zesco.wallet], ['2025-01-07', 'out', 250, 'CASH'], 'ZESCO row');
    const fees = mv.find((r) => r.description === 'School fees Chileshe')!;
    eq(fees.wallet, 'EXT:airtel', 'Paid by Airtel → Airtel Money wallet');
});

step('cash book: answering the wallet question makes the mobile rows ready; a payment already in MoneyWise is spotted', () => {
    let st = initialState(cashBook);
    const n0 = run(cashBook, st);
    const q = n0.issues.find((i) => i.id === 'wallet:Mobile')!;
    st = apply(st, q.suggestions.find((s) => s.label === 'Airtel Money')!.ops[0]);
    const n = run(cashBook, st, ctx({ existing: [{ id: 'e-air', wallet: 'EXT:airtel', date: '2025-02-04', amount: 380, direction: 'in', description: 'Airtel deposit', reference: null }] }));
    must(!n.issues.some((i) => i.id.startsWith('wallet:')), 'wallet question should be gone');
    must(movements(n).filter((r) => r.wallet === 'EXT:airtel').every((r) => r.status !== 'check'), 'mobile rows no longer waiting');
    const dupes = movements(n).filter((r) => r.status === 'duplicate');
    eq(dupes.map((d) => d.date), ['2025-02-03'], 'only the 03/02 mobile K380 (one day from the existing Airtel deposit) is a duplicate');
    must(n.issues.some((i) => i.id === `dup:${dupes[0].key}`), 'with a question');
});

step('cash book: editing a cell re-runs the totals check', () => {
    let st = initialState(cashBook);
    st = apply(st, { op: 'edit_cell', sheet: 'Daily book', row: 5, col: 2, value: '800.00' });
    const n = run(cashBook, st);
    const jan = n.checks.find((c) => c.id === 'sum:Daily book:11:2')!;
    must(jan && !jan.ok, 'January cash-in total should now fail');
    must(n.issues.some((i) => i.id === `chk:${jan.id}`), 'and show an issue');
});

step('cash book: rule from "Apply to all similar" categorises every Sales row', () => {
    let st = initialState(cashBook);
    st = apply(st, { op: 'map_wallet', label: 'Mobile', wallet: 'EXT:airtel' }, { op: 'add_rule', match: 'sales', accountId: 'a-sales', direction: 'in' });
    const n = run(cashBook, st);
    const sales = movements(n).filter((r) => r.description === 'Sales');
    must(sales.length >= 10 && sales.every((r) => r.accountId === 'a-sales'), 'every Sales row → Sales Income');
});

step('cash book: leave out + tie-out (file = recorded + left out)', () => {
    let st = initialState(cashBook);
    st = apply(st, { op: 'map_wallet', label: 'Mobile', wallet: 'EXT:airtel' });
    const fees = movements(run(cashBook, st)).find((r) => r.description === 'School fees Chileshe')!;
    st = apply(st, { op: 'set_record', keys: [fees.key], patch: { include: false } });
    const s = run(cashBook, st).summary;
    eq(s.moneyOut.file, 5970, 'money out on file');
    eq(+(s.moneyOut.recorded + s.moneyOut.leftOut).toFixed(2), s.moneyOut.file, 'tie-out');
    must(s.moneyOut.leftOut >= 1500, 'school fees left out');
});

// ── 2. Already-synced wallet + fuzzy duplicates ───────────────────────────────────────────────────────────────────────────
const statement: Grid = { sheets: [{ name: 'Main wallet statement', rows: [
    ['Date', 'Description', 'Money in', 'Money out', 'Balance'],
    ['2025-01-28', 'Opening', '', '', '1000.00'],
    ['2025-01-29', 'Customer payment', '500.00', '', '1500.00'],
    ['2025-01-30', 'Supplier', '', '200.00', '1300.00'],
    ['2025-02-02', 'Customer payment', '300.00', '', '1600.00'],
    ['2025-02-03', 'Fuel', '', '100.00', '1500.00'],
] }] };
step('statement: running balance checked; rows after the synced date are left out by default', () => {
    let st = initialState(statement);
    st = apply(st, { op: 'map_wallet', label: 'Main wallet statement', wallet: 'MW:main' });
    const n = run(statement, st, ctx({ existing: [{ id: 'e1', wallet: 'MW:main', date: '2025-01-31', amount: 200, direction: 'out', description: 'Payout to supplier', reference: null }] }));
    must(n.checks.find((c) => c.id.startsWith('run:'))?.ok, 'running balance should hold');
    const mv = movements(n).filter((r) => !r.opening);
    eq(mv.map((r) => r.status), ['ready', 'duplicate', 'already_recorded', 'already_recorded'], 'statuses');
    must(n.issues.some((i) => i.id === 'already-recorded'), 'already-recorded note');
    const st2 = apply(st, { op: 'set_option', includeAlreadyRecorded: true });
    eq(movements(run(statement, st2)).filter((r) => !r.opening && r.status === 'ready').length, 4, 'all four once included (no existing rows passed)');
});

// ── 3. Balance sheet for three years (wide) → latest opens the books, earlier are history ─────────────────────────────────
const bs: Grid = { sheets: [{ name: 'Balance sheet', rows: [
    ['Kafue Hardware Ltd', '', '', ''],
    ['Statement of financial position', '', '', ''],
    ['', '2023', '2024', '2025'],
    ['ASSETS', '', '', ''],
    ['Cash on hand', '4,000', '6,500', '9,000'],
    ['Zanaco Bank', '12,000', '15,000', '21,000'],
    ['Stock', '20,000', '22,000', '25,000'],
    ['Total assets', '36,000', '43,500', '55,000'],
    ['LIABILITIES', '', '', ''],
    ['Accounts Payable', '6,000', '5,500', '7,000'],
    ['EQUITY', '', '', ''],
    ['Capital', '30,000', '30,000', '30,000'],
    ['Retained earnings', '0', '8,000', '18,000'],
] }] };
step('balance sheet: three year columns, latest = opening, earlier = history; asks to create Stock / Retained earnings', () => {
    const st = initialState(bs);
    eq(st.map.sheets[0].kind, 'balances', 'kind');
    const n = run(bs, st);
    const b = n.records.filter((r) => r.type === 'balance') as BalanceRecord[];
    eq(b.filter((x) => x.use === 'opening').length, 6, 'opening lines (2025)');
    eq(b.filter((x) => x.use === 'history').length, 11, 'history lines (2023 + 2024, zero skipped)');
    eq(b.find((x) => x.account === 'Stock' && x.date === '2025-12-31')?.accountType, 'ASSET', 'stock is an asset');
    must(n.checks.filter((c) => c.id.startsWith('bal:')).every((c) => c.ok), `each year balances: ${n.checks.map((c) => c.detail).join(' | ')}`);
    must(n.issues.some((i) => i.id === 'account:stock'), 'Stock is not in the chart');
    const createAll = n.issues.find((i) => i.id === 'accounts:all')!;
    const n2 = run(bs, apply(st, ...createAll.suggestions[0].ops));
    must((n2.records as BalanceRecord[]).filter((x) => x.use === 'opening').every((x) => x.status === 'ready'), 'all opening lines ready after creating');
});

step('balance sheet: an out-of-balance year blocks until plugged', () => {
    const bad: Grid = JSON.parse(JSON.stringify(bs)); bad.sheets[0].rows[4][3] = '9,500';
    let st = initialState(bad);
    st = apply(st, { op: 'map_account', name: 'stock', create: { type: 'ASSET' } }, { op: 'map_account', name: 'retained earnings', create: { type: 'EQUITY' } });
    const n = run(bad, st);
    must(n.issues.some((i) => i.id === 'unbalanced:2025-12-31'), 'unbalanced issue');
    must((n.records as BalanceRecord[]).filter((x) => x.use === 'opening').every((x) => x.status === 'check'), 'whole date held back');
    must((n.records as BalanceRecord[]).filter((x) => x.use === 'history').every((x) => x.status === 'ready'), 'earlier years still ready (partial import)');
    const n2 = run(bad, apply(st, { op: 'set_option', plugToEquity: true }));
    must((n2.records as BalanceRecord[]).filter((x) => x.use === 'opening').every((x) => x.status === 'ready'), 'ready once plugged');
});

// ── 4. P&L for two years → period totals ───────────────────────────────────────────────────────────────────────────────────
const pl: Grid = { sheets: [{ name: 'P&L', rows: [
    ['Income statement', '', ''],
    ['', 'FY 2023', 'FY 2024'],
    ['Income', '', ''],
    ['Sales', '120,000', '150,000'],
    ['Expenses', '', ''],
    ['Rent', '24,000', '24,000'],
    ['Salaries', '60,000', '70,000'],
    ['Electricity', '6,000', '8,000'],
    ['Net profit', '30,000', '48,000'],
] }] };
step('P&L: two years of totals, types from the headings, net profit checked', () => {
    const n = run(pl, initialState(pl));
    const p = n.records.filter((r) => r.type === 'period_total') as PeriodTotalRecord[];
    eq(p.length, 8, 'eight figures');
    eq(p.find((x) => x.account === 'Salaries' && x.end === '2024-12-31')?.accountType, 'EXPENSE', 'salaries expense');
    eq(p.find((x) => x.account === 'Sales')?.start, '2023-01-01', 'period start');
    const np = n.checks.filter((c) => c.id.startsWith('np:'));
    eq(np.length, 2, 'two net profit checks'); must(np.every((c) => c.ok), np.map((c) => c.detail).join(' | '));
    must(p.every((x) => x.status === 'ready'), 'P&L lines need no chart account (history only)');
});

// ── 5. Journal export with entry numbers ──────────────────────────────────────────────────────────────────────────────────
const jnl: Grid = { sheets: [{ name: 'General Journal', rows: [
    ['Date', 'Num', 'Account', 'Memo', 'Debit', 'Credit'],
    ['01/03/2025', 'J1', 'Rent', 'March rent', '2000', ''],
    ['', '', 'Zanaco Bank', 'March rent', '', '2000'],
    ['05/03/2025', 'J2', 'Accounts Receivable', 'Invoice 14', '900', ''],
    ['', '', 'Sales Income', 'Invoice 14', '', '800'],
] }] };
step('journals: grouped by number; the one that does not balance waits, the other is ready', () => {
    const st = initialState(jnl);
    eq(st.map.sheets[0].kind, 'journals', 'kind');
    const j = run(jnl, st).records as JournalRecord[];
    eq(j.length, 2, 'two entries');
    eq(j.map((x) => x.status), ['ready', 'check'], 'J1 ready, J2 unbalanced');
});

// ── 6. Customer list ───────────────────────────────────────────────────────────────────────────────────────────────────────
const customers: Grid = { sheets: [{ name: 'Customers', rows: [
    ['Customer name', 'Phone', 'Email'],
    ['Bwalya Mutale', '0971234567', 'bwalya@example.com'],
    ['Chanda Phiri', '0961112222', ''],
    ['Bwalya Mutale', '0971234567', ''],
] }] };
step('customers: read as people, the repeated one flagged', () => {
    const st = initialState(customers);
    eq([st.map.sheets[0].kind, st.map.sheets[0].partyKind], ['parties', 'customers'], 'kind');
    const n = run(customers, st);
    eq(n.records.map((r) => r.status), ['ready', 'ready', 'duplicate'], 'statuses');
});

// ── 7. Undo is replay: state before an op is untouched ─────────────────────────────────────────────────────────────────────
step('changes never mutate the earlier state (undo by snapshot)', () => {
    const st0 = initialState(cashBook);
    const before = JSON.stringify(st0);
    apply(st0, { op: 'edit_cell', sheet: 'Daily book', row: 5, col: 2, value: '1' }, { op: 'label_row', sheet: 'Daily book', row: 4, role: 'data' });
    eq(JSON.stringify(st0), before, 'state unchanged');
});

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
