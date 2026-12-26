/**
 * Who can open or change a single request. Real routes, sign-in and access checks; the data is in memory and every handler is
 * replaced by a stub, so nothing is read, written or paid. Run: npx tsx src/scripts/test_requisition_access.ts
 */
import express from 'express';
import jwt from 'jsonwebtoken';

// Set before the sign-in code loads (imports run first), so tokens are checked here and never sent to Supabase.
process.env.SUPABASE_JWT_SECRET = 'test-only-secret';
const { supabase } = require('../lib/supabase');
const router = require('../routes/requisition.routes').default;

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A = uid(1), B = uid(2), REQ = uid(10), REQ_B = uid(11), GONE = uid(12), ITEM = uid(20), ITEM_B = uid(21), PAY = uid(30), PAY_B = uid(31);
const people: Record<string, { id: string; role?: string; org: string }> = {
    admin: { id: uid(101), role: 'ADMIN', org: A }, accountant: { id: uid(102), role: 'ACCOUNTANT', org: A }, cashier: { id: uid(103), role: 'CASHIER', org: A },
    owner: { id: uid(104), role: 'REQUESTOR', org: A }, colleague: { id: uid(105), role: 'REQUESTOR', org: A }, noRole: { id: uid(106), org: A },
    adminB: { id: uid(107), role: 'ADMIN', org: B },
    // Admin in B, working there now; only a requestor in A, where they raised nothing.
    both: { id: uid(108), role: 'ADMIN', org: B },
    // Requestor in B, working there now; accountant in A.
    bothAcc: { id: uid(109), role: 'REQUESTOR', org: B },
    left: { id: uid(110), role: 'ADMIN', org: B },
};
const reqA = { organization_id: A, requestor_id: people.owner.id }, reqB = { organization_id: B, requestor_id: null };
const db: Record<string, any[]> = {
    users: Object.values(people).map(p => ({ id: p.id, role: p.role, organization_id: p.org })),
    user_organizations: [
        { user_id: people.both.id, organization_id: A, role: 'REQUESTOR', status: 'ACTIVE' },
        { user_id: people.bothAcc.id, organization_id: A, role: 'ACCOUNTANT', status: 'ACTIVE' },
        { user_id: people.left.id, organization_id: A, role: 'ADMIN', status: 'INACTIVE' },
    ],
    requisitions: [{ id: REQ, ...reqA }, { id: REQ_B, ...reqB }],
    line_items: [{ id: ITEM, requisitions: reqA }, { id: ITEM_B, requisitions: reqB }],
    disbursements: [{ id: PAY, requisitions: reqA }, { id: PAY_B, requisitions: reqB }],
};
let broken = false;
(supabase as any).from = (t: string) => {
    let rows = db[t] || [];
    const q: any = { select: () => q, eq: (k: string, v: any) => { rows = rows.filter(r => r[k] === v); return q; }, single: () => q };
    q.maybeSingle = async () => broken && t === 'requisitions' ? { data: null, error: { message: 'down' } } : { data: rows[0] ?? null, error: null };
    return q;
};

const routes: { method: string; path: string }[] = [];
let sawAuth = false;
for (const layer of (router as any).stack) {
    if (layer.name === 'requireAuth') sawAuth = true;
    if (!layer.route) continue;
    const steps = layer.route.stack;
    steps[steps.length - 1].handle = (req: any, res: any) => res.json({ org: req.user?.organization_id, role: req.user?.role });
    if (sawAuth) routes.push({ method: steps[0].method, path: layer.route.path });
}
const single = routes.filter(r => /^\/(:id|items\/:itemId|disbursements\/:id)/.test(r.path));
const FINANCE = ['/:id/revert-to-draft', '/:id/disburse', '/:id/disburse-payroll', '/:id/disburse-excess', '/:id/post-voucher', '/:id/post-quickbooks',
    '/disbursements/:id', '/:id/loan-recovery', '/:id/loan-balance', '/:id/verify-payroll'];

const quiet = console.log; console.log = () => {}; console.warn = () => {}; console.error = () => {};
let pass = 0, fail = 0;
const eq = (name: string, got: any, want: any) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; quiet(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); } };

const server = express().use('/requisitions', router).listen(0, async () => {
    const base = `http://127.0.0.1:${(server.address() as any).port}/requisitions`;
    const call = async (who: string, method: string, path: string, org?: string) => {
        const token = jwt.sign({ sub: people[who].id }, 'test-only-secret', { expiresIn: '5m' });
        const r = await fetch(base + path, { method: method.toUpperCase(), headers: { authorization: `Bearer ${token}`, ...(org ? { 'x-organization-id': org } : {}) } });
        return { status: r.status, body: await r.json() as any };
    };
    const fill = (p: string, b = false) => p.replace('disbursements/:id', `disbursements/${b ? PAY_B : PAY}`).replace(/^\/:id/, `/${b ? REQ_B : REQ}`)
        .replace('items/:itemId', `items/${b ? ITEM_B : ITEM}`).replace(/:\w+/g, uid(99));

    eq('routes found', single.length > 30, true);
    for (const r of single) {
        const label = `${r.method} ${r.path}`, url = fill(r.path), money = FINANCE.includes(r.path);
        const st = async (who: string, u = url) => (await call(who, r.method, u)).status;
        eq(`${label} admin`, await st('admin'), 200);
        if (r.path !== '/:id/loan-recovery') eq(`${label} cashier`, await st('cashier'), 200);
        eq(`${label} accountant`, await st('accountant'), 200);
        eq(`${label} person who raised it`, await st('owner'), money ? 403 : 200);
        for (const who of ['colleague', 'noRole', 'adminB', 'left']) eq(`${label} ${who}`, await st(who), 404);
        eq(`${label} other company's id`, await st('admin', fill(r.path, true)), 404);
    }
    eq('unknown id looks the same as another company’s', (await call('admin', 'get', `/${GONE}`)).body, (await call('admin', 'get', `/${REQ_B}`)).body);
    eq('two companies: uses the role held there', (await call('bothAcc', 'get', `/${REQ}`)).body, { org: A, role: 'ACCOUNTANT' });
    eq('two companies: admin here does not carry over', (await call('both', 'get', `/${REQ}`)).status, 404);
    eq('two companies: nor for paying', (await call('both', 'post', `/${REQ}/disburse`)).status, 404);
    eq('header for a company they are not in is ignored', (await call('adminB', 'get', `/${REQ}`, A)).status, 404);
    eq('history: requestor', (await call('owner', 'get', '/disbursements/history')).status, 403);
    eq('history: cashier', (await call('cashier', 'get', '/disbursements/history')).status, 200);
    for (const p of ['/', '/admin/all', '/accountability', '/reports/audit']) eq(`list ${p} still reached`, (await call('owner', 'get', p)).status, 200);
    broken = true; eq('check fails: refused, not opened', (await call('admin', 'get', `/${REQ}`)).status, 503);
    quiet(`${single.length} routes; ${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
});
