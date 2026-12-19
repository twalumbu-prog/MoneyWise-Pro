/**
 * Two things seen together on one account (18 Dec 2026), checked with the real service code and a stand-in for the database:
 *  - entries sharing a time: the wallet must show the balance after the LAST of them, not a mid-way one;
 *  - moving money out of savings must not be taken for a mobile money withdrawal of the same amount minutes later.
 * No database or keys needed. Run: npx tsx src/scripts/test_balance_ties.ts
 */
process.env.SUPABASE_URL = 'http://localhost:1'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'x'; process.env.RESEND_API_KEY = 're_test';

export {};
type Row = Record<string, any>;
let rows: Row[] = [];
/** Just enough of the REST filters and ordering these two queries use. Unknown filters throw, so none is silently skipped. */
function answer(url: URL): Row[] {
    const num = (v: any) => (v !== '' && !isNaN(Number(v)) ? Number(v) : v);
    const cmp = (a: any, b: any) => { const n = typeof num(a) === 'number' && typeof num(b) === 'number'; const [x, y] = n ? [num(a), num(b)] : [String(a), String(b)]; return x < y ? -1 : x > y ? 1 : 0; };
    const test = (r: Row, col: string, expr: string): boolean => {
        const [, not, op, val] = expr.match(/^(not\.)?(\w+)\.([^]*)$/)!;
        const v = r[col] ?? null;
        const hit = op === 'is' ? v === null : v === null ? false : op === 'eq' ? cmp(v, val) === 0 : op === 'neq' ? cmp(v, val) !== 0
            : op === 'gte' ? cmp(v, val) >= 0 : op === 'lte' ? cmp(v, val) <= 0 : op === 'like' ? String(v).startsWith(val.replace(/[%*]$/, '')) : (() => { throw new Error(`filter ${op}`); })();
        return not ? !hit : hit;
    };
    let out = [...rows];
    for (const [k, v] of url.searchParams) {
        if (['select', 'order', 'limit', 'offset'].includes(k)) continue;
        if (k === 'or') out = out.filter((r) => v.slice(1, -1).split(',').some((p) => { const i = p.indexOf('.'); return test(r, p.slice(0, i), p.slice(i + 1)); }));
        else out = out.filter((r) => test(r, k, v));
    }
    const keys = (url.searchParams.get('order') ?? '').split(',').filter(Boolean).map((o) => o.split('.'));
    out.sort((a, b) => { for (const [c, d] of keys) { const x = cmp(a[c], b[c]); if (x) return d === 'desc' ? -x : x; } return 0; });
    return out.slice(0, Number(url.searchParams.get('limit') ?? 1e9));
}
globalThis.fetch = (async (input: any) => new Response(JSON.stringify(answer(new URL(String(input?.url ?? input)))), { status: 200, headers: { 'content-type': 'application/json' } })) as any;

let failed = 0;
const check = (name: string, ok: boolean, extra = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`); if (!ok) failed++; };

(async () => {
    const { cashbookService } = await import('../services/cashbook.service');
    const { findLencoTwin } = await import('../services/momoCapture/momoCapture.service');
    const at = '2026-12-18T09:31:00.000Z';
    const entry = (id: string, debit: number, credit: number, balance_after: number, more: Row = {}): Row =>
        ({ id, organization_id: 'org', account_type: 'AIRTEL', wallet_id: null, status: 'COMPLETED', entry_type: debit ? 'INFLOW' : 'EXPENSE', date: '2026-12-18', created_at: at, external_reference: null, debit, credit, balance_after, ...more });

    const received = entry('15', 10, 0, 24.73), paid = entry('ff', 0, 20.8, 3.93);
    for (const [label, order] of [['one way', [received, paid]], ['the other way', [paid, received]]] as const) {
        rows = [...order];
        const b = await cashbookService.getCurrentBalance('org', 'AIRTEL');
        check(`two entries in the same minute show the final balance (stored ${label} round)`, b === 3.93, String(b));
    }
    rows = [paid, received, entry('01', 5, 0, 8.93, { created_at: '2026-12-18T10:00:00.000Z' })];
    check('a later entry still wins, whatever its id', (await cashbookService.getCurrentBalance('org', 'AIRTEL')) === 8.93);
    rows = [paid, received, entry('zz', 0, 1, 0, { status: 'PENDING', created_at: '2026-12-18T11:00:00.000Z' })];
    check('a pending entry is still ignored', (await cashbookService.getCurrentBalance('org', 'AIRTEL')) === 3.93);
    rows = [paid, received];
    const s = await cashbookService.getSummary('org', '2026-12-18', '2026-12-18', 'AIRTEL');
    check('the period summary opens and closes on the right balances', Math.abs(s.openingBalance - 14.73) < 0.001 && s.closingBalance === 3.93, JSON.stringify(s));

    const wallet = { account_type: 'MONEYWISE_WALLET', created_at: '2026-12-18T09:09:20.000Z' };
    const out = { direction: 'OUT', amount: 250 } as any, into = { direction: 'IN', amount: 250 } as any;
    const seen = '2026-12-18T09:12:00.000Z';
    rows = [entry('a', 0, 250, 0, { ...wallet, entry_type: 'ADJUSTMENT' }), entry('b', 250, 0, 250, { ...wallet, entry_type: 'ADJUSTMENT' })];
    check('a savings move is not taken for a withdrawal of the same amount', (await findLencoTwin('org', out, seen)) === null);
    check('…nor for money received', (await findLencoTwin('org', into, seen)) === null);
    rows = [...rows, entry('c', 0, 250, 0, { ...wallet, entry_type: 'DISBURSEMENT' })];
    check('a real payment out of the wallet is still matched', (await findLencoTwin('org', out, seen)) === 'c');
    rows = [entry('d', 0, 250, 0, { ...wallet, entry_type: 'ADJUSTMENT', external_reference: 'SAV-1' })];
    check('an adjustment that really went through the bank (it has a reference) is still matched', (await findLencoTwin('org', out, seen)) === 'd');
    rows = [entry('e', 250, 0, 250, { ...wallet, external_reference: 'LENCO-1' })];
    check('a real deposit is still matched', (await findLencoTwin('org', into, seen)) === 'e');
    rows = [entry('f', 0, 250, 0, { ...wallet, entry_type: 'DISBURSEMENT', created_at: '2026-12-18T08:00:00.000Z' })];
    check('a payment over an hour earlier is still not matched', (await findLencoTwin('org', out, seen)) === null);

    console.log(failed ? `\n${failed} FAILED` : '\nAll passed');
    process.exit(failed ? 1 : 0);
})();
