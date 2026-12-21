/**
 * A message arriving, start to finish, with the database faked in memory: what gets filed without asking, what waits, and
 * what is recorded about it. Run: npm run build && node dist/scripts/test_prediction_arrival.js
 */
export {};   // a module of its own, so names don't clash with the other scripts
process.env.SUPABASE_URL = 'http://fake.test'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'x'; process.env.CAPTURE_AI_REASONING = 'off'; process.env.OPENROUTER_API_KEY = '';
let failed = 0;
const check = (name: string, ok: boolean, got?: unknown) => { console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  → ${JSON.stringify(got)}`}`); if (!ok) failed++; };
const DAY = 86_400_000;
let db: Record<string, any[]> = {}, seq = 0, hasLog = true;
const match = (r: any, k: string, v: string): boolean => {
    const [op, ...rest] = v.split('.'); const x = rest.join('.'); const c = String(r[k] ?? 'null');
    if (op === 'eq') return c === x; if (op === 'neq') return c !== x; if (op === 'is') return c === x;
    if (op === 'in') return x.slice(1, -1).split(',').map((s) => s.replace(/"/g, '')).includes(c);
    if (op === 'not') return !match(r, k, x);
    if (op === 'gte' || op === 'gt') return c >= x; if (op === 'lte' || op === 'lt') return c <= x;
    return true;    // patterns are not needed by these cases
};
globalThis.fetch = (async (input: any, init: any) => {
    const req = input instanceof Request ? input : null, url = new URL(String(req?.url ?? input)), method = (init?.method ?? req?.method ?? 'GET').toUpperCase();
    const table = url.pathname.split('/').pop()!; const headers = new Headers(init?.headers ?? req?.headers);
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
    if (table === 'category_predictions' && !hasLog) return json({ message: 'no such table', code: '42P01' }, 404);
    if (url.pathname.includes('/rpc/')) return json(null);
    const rows = (db[table] ??= []); const body = init?.body ? JSON.parse(init.body) : null;
    const filters = [...url.searchParams].filter(([k]) => !['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'or'].includes(k));
    let hit = rows.filter((r) => filters.every(([k, v]) => match(r, k, v)));
    if (method === 'POST') {
        const key = url.searchParams.get('on_conflict');
        hit = (Array.isArray(body) ? body : [body]).map((b: any) => {
            const old = key ? rows.find((r) => r[key] === b[key]) : null;
            if (old) return Object.assign(old, b);
            const row = { id: `new-${++seq}`, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...b }; rows.push(row); return row;
        });
    } else if (method === 'PATCH') hit.forEach((r) => Object.assign(r, body));
    const limit = Number(url.searchParams.get('limit')); if (limit) hit = hit.slice(0, limit);
    if (String(headers.get('accept')).includes('vnd.pgrst.object')) return hit.length ? json(hit[0]) : json({ message: 'none', code: 'PGRST116', details: '0 rows' }, 406);
    return json(hit);
}) as any;

const seed = (o: { auto: boolean; times: number; answer?: string }) => {
    seq = 0;
    db = {
        organizations: [{ id: 'o', name: 'Test', is_personal: true }], users: [{ id: 'u', name: 'Mary Phiri', organization_id: 'o' }],
        momo_capture_settings: [{ user_id: 'u', organization_id: 'o', auto_post: o.auto, destination: 'PROVIDER', default_provider: 'AIRTEL' }],
        external_wallets: [{ id: 'w', organization_id: 'o', name: 'Airtel Money', provider_type: 'MOBILE_MONEY', provider_name: 'Airtel Money' }], organization_wallets: [],
        accounts: [
            { id: 'net', organization_id: 'o', code: '6100', name: 'Internet & Communication', type: 'EXPENSE', is_active: true }, { id: 'gen', organization_id: 'o', code: '6900', name: 'General Expenses', type: 'EXPENSE', is_active: true },
            { id: 'pass', organization_id: 'o', code: 'SYS-PASS-THROUGH', name: 'Money passing through', type: 'LIABILITY', is_active: true }, { id: 'sus', organization_id: 'o', code: 'QB-SUSPENSE', name: 'Suspense', type: 'ASSET', is_active: true },
            { id: 'air', organization_id: 'o', code: 'EXT-W', name: 'Airtel Money', type: 'ASSET', is_active: true }, { id: 'chg', organization_id: 'o', code: '6950', name: 'Transaction Charges', type: 'EXPENSE', is_active: true },
        ],
        app_settings: [], categorization_sweep_log: [], transaction_captures: [], category_predictions: [], cashbook_entries: [], momo_captures: [],
    };
    for (let i = 0; i < o.times; i++) {
        const at = new Date(Date.now() - (o.times - i + 1) * DAY).toISOString();
        db.cashbook_entries.push({ id: `e${i}`, organization_id: 'o', account_id: o.answer ?? 'net', status: 'COMPLETED', entry_type: 'EXPENSE', account_type: 'w', created_at: at, date: at.slice(0, 10), debit: 0, credit: 20 });
        db.momo_captures.push({ id: `c${i}`, organization_id: 'o', user_id: 'u', direction: 'OUT', amount: 20, counterparty: 'SOCHESCARE AIRTEL NETWORKS', raw_text: 'Paid', occurred_at: at, created_at: at, updated_at: at, status: 'POSTED', cashbook_entry_id: `e${i}` });
    }
};
(async () => {
    const { cashbookService } = await import('../services/cashbook.service');
    const { ledgerService } = await import('../services/ledger.service');
    (cashbookService as any).createEntry = async (org: string, e: any) => { const row = { id: `new-${++seq}`, organization_id: org, created_at: new Date().toISOString(), ...e }; db.cashbook_entries.push(row); return row; };
    (cashbookService as any).getOrCreateTransactionChargesAccount = async () => 'chg';
    (ledgerService as any).repostForCashbookEntry = async () => undefined;
    const { ingest } = await import('../services/momoCapture/momoCapture.service');
    const { undoAutoFiled, suggestions } = await import('../services/prediction/prediction.service');
    const quiet = console.error;
    const arrive = async () => {
        console.error = () => undefined;
        const r: any = await ingest({ userId: 'u', orgId: 'o', source: 'ANDROID_SMS', sender: 'AirtelMoney', occurredAt: new Date().toISOString(), text: 'Money sent. Amount ZMW 20.00 to 1234567 SOCHESCARE AIRTEL NETWORKS. Your available balance is ZMW 88.00. TID: PP261221.0858.J46616.' } as any);
        console.error = quiet;
        const cap = db.momo_captures.find((c) => !/^c\d/.test(c.id));
        return { r, cap, entry: db.cashbook_entries.find((e) => e.id === cap?.cashbook_entry_id), log: db.category_predictions.find((p) => p.subject_id === cap?.id) };
    };
    seed({ auto: true, times: 6 });
    let a = await arrive();
    check('six the same way, automatic on: filed as internet', a.entry?.account_id === 'net', a);
    check('…and recorded as automatic, with the reason', a.log?.auto_filed === true && a.log.answer === 'acct:net' && !!a.log.reason, a.log);
    const id = a.entry?.id;
    check('undo puts it back to unclassified', (await undoAutoFiled('u', 'o', id)).undone && a.entry.account_id === null, a.entry);
    check('undo works once', !(await undoAutoFiled('u', 'o', id)).undone);
    const s = (await suggestions('u', 'o', { ai: false })).find((x) => x.entryId === id);
    check('…and it is suggested again', s?.best?.accountId === 'net' && !!s.sure, s);
    a.entry.account_id = 'gen';
    await suggestions('u', 'o', { ai: false });
    check('what they chose instead is recorded', a.log.chosen_answer === 'acct:gen', a.log);

    seed({ auto: true, times: 6, answer: 'pass' });
    a = await arrive();
    check('six times passing through: filed as passing through', a.entry?.account_id === 'pass' && a.log?.answer === 'pass', a);
    seed({ auto: true, times: 3 });
    a = await arrive();
    check('only three: in the account but left for the person', !!a.entry && !a.entry.account_id && !a.log?.auto_filed, a);
    seed({ auto: false, times: 8 });
    a = await arrive();
    check('automatic off: never filed, however often', !!a.entry && !a.entry.account_id, a);
    hasLog = false; seed({ auto: true, times: 6 });
    a = await arrive();
    check('before the new table exists the message is still booked', a.cap?.status === 'POSTED' && !!a.entry, a);
    console.log(failed ? `${failed} FAILED` : 'All passed');
    process.exit(failed ? 1 : 0);
})();
