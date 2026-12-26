/** Who can read pay details. In-memory data only, no database. Run: npx tsx src/scripts/test_payroll_access.ts */
import { supabase } from '../lib/supabase';
import * as c from '../controllers/payroll.controller';

const db: Record<string, any[]> = {
    payroll_staff: [
        { id: 's1', organization_id: 'A', user_id: 'u1', first_name: 'Own', last_name: 'One', employee_number: 'E1', id_number: 'NRC1', basic_salary: 100, department: 'X', is_archived: false },
        { id: 's2', organization_id: 'A', user_id: 'u2', first_name: 'Col', last_name: 'League', employee_number: 'E2', id_number: 'NRC2', basic_salary: 200, department: 'X', is_archived: false },
        { id: 's3', organization_id: 'A', user_id: null, first_name: 'No', last_name: 'Account', employee_number: 'E3', id_number: 'NRC3', basic_salary: 300, department: 'Y', is_archived: false },
        { id: 's9', organization_id: 'B', user_id: 'u1', first_name: 'Other', last_name: 'Company', employee_number: 'E9', id_number: 'NRC9', basic_salary: 900, department: 'Z', is_archived: false },
    ],
    payroll_runs: [{ id: 'r1', organization_id: 'A', status: 'CLEARED' }, { id: 'r2', organization_id: 'A', status: 'PENDING_APPROVAL' }],
    payroll_run_items: ['r1', 'r2'].flatMap(r => ['s1', 's2'].map(s => ({ id: r + s, payroll_run_id: r, staff_id: s, organization_id: 'A', net_pay: 1 }))),
    payroll_documents: [], payroll_config: [], requisitions: [],
};
db.payroll_run_items.forEach(i => { i.payroll_runs = db.payroll_runs.find(r => r.id === i.payroll_run_id); });

(supabase as any).from = (table: string) => {
    let rows = [...(db[table] || [])]; let one = false; let cols: string[] | null = null;
    const q: any = {
        select: (s: string) => { if (!/[*(]/.test(s)) cols = s.split(',').map(x => x.trim()); return q; },
        eq: (k: string, v: any) => { rows = rows.filter(r => r[k] === v); return q; },
        in: (k: string, v: any[]) => { rows = rows.filter(r => v.includes(r[k])); return q; },
        order: () => q, not: () => q, or: () => q, is: () => q,
        single: () => { one = true; return q; }, maybeSingle: () => { one = true; return q; },
        then: (ok: any, bad: any) => {
            const out = rows.map(r => cols ? Object.fromEntries(cols.map(k => [k, r[k]])) : r);
            return Promise.resolve({ data: one ? out[0] ?? null : out, error: null }).then(ok, bad);
        },
    };
    return q;
};

async function call(fn: any, user: { id: string; role?: string; org?: string }, params: any = {}, query: any = {}) {
    const out: any = { status: 200 };
    const res: any = { status: (s: number) => { out.status = s; return res; }, json: (b: any) => { out.body = b; return res; } };
    await fn({ user: { id: user.id, role: user.role, organization_id: user.org || 'A' }, params, query }, res);
    return out;
}

let pass = 0, fail = 0;
const eq = (name: string, got: any, want: any) => {
    if (JSON.stringify(got) === JSON.stringify(want)) pass++;
    else { fail++; console.log(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};
const ids = (r: any) => (r.body || []).map((x: any) => x.id);

(async () => {
    for (const role of ['ADMIN', 'ACCOUNTANT']) {
        const u = { id: 'boss', role };
        eq(`${role} list`, ids(await call(c.listStaff, u)), ['s1', 's2', 's3']);
        eq(`${role} member`, (await call(c.getStaffMember, u, { id: 's2' })).body.basic_salary, 200);
        eq(`${role} history incl. draft`, ids(await call(c.getStaffPayrollHistory, u, { id: 's2' })), ['r1s2', 'r2s2']);
        eq(`${role} other company`, (await call(c.getStaffMember, u, { id: 's9' })).status, 404);
        for (const fn of ['listPayrollRuns', 'getPayrollRun', 'getStaffDepartments', 'getPayrollConfig', 'getSuggestedDeductions'] as const)
            eq(`${role} ${fn}`, (await call(c[fn], u, { id: 'r1' })).status, 200);
    }
    for (const role of ['REQUESTOR', 'CASHIER', undefined]) {
        const u = { id: 'u1', role };
        eq(`${role} list is own only`, ids(await call(c.listStaff, u)), ['s1']);
        eq(`${role} own record`, (await call(c.getStaffMember, u, { id: 's1' })).body.id, 's1');
        eq(`${role} own history, approved only`, ids(await call(c.getStaffPayrollHistory, u, { id: 's1' })), ['r1s1']);
        for (const id of ['s2', 's3', 's9']) {
            eq(`${role} member ${id}`, (await call(c.getStaffMember, u, { id })).status, 404);
            eq(`${role} history ${id}`, (await call(c.getStaffPayrollHistory, u, { id })).status, 404);
        }
        for (const fn of ['listPayrollRuns', 'getPayrollRun', 'getStaffDepartments', 'getPayrollConfig', 'getSuggestedDeductions'] as const)
            eq(`${role} ${fn}`, (await call(c[fn], u, { id: 'r1' })).status, 403);
        const names = (await call(c.listStaffNames, u)).body;
        eq(`${role} names`, names.length, 3);
        eq(`${role} names has no pay details`, [...new Set(names.flatMap(Object.keys))], ['id', 'first_name', 'last_name', 'employee_number']);
    }
    eq('not on payroll sees nobody', ids(await call(c.listStaff, { id: 'zz', role: 'REQUESTOR' })), []);
    console.log(`${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
})();
