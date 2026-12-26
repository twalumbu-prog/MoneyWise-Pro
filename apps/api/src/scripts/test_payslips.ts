/** Payslips and the Run Payroll preview: pure tests, no database.   npx tsx src/scripts/test_payslips.ts [folder for sample PDFs] */
process.env.SUPABASE_URL ||= 'http://localhost'; process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';
import * as fs from 'fs';
import * as path from 'path';
import { allowanceBases, computeStatutory, mergeRules } from '../lib/payrollStatutory';
import { buildPayslipsPdf, payslipLines, payslipFileName, PayslipInput } from '../services/payslipPdf';
import { paymentFor } from '../services/payslip.service';
// The apps' copy of the same maths (the API does not depend on `core`, so it is loaded by path).
const preview = require('../../../../packages/core/src/payroll/calc');

let pass = 0, fail = 0;
const ok = (name: string, cond: any, detail = '') => { if (cond) { pass++; console.log(`PASS  ${name}`); } else { fail++; console.log(`FAIL  ${name} ${detail}`); } };

/** What createPayrollRun saves for the item the wizard submits. */
function saved(item: any, cfg: any) {
    const types = cfg.allowance_types;
    const named = Object.entries(item.custom_allowances) as [string, number][];
    const legacy = (name: string) => types.find((a: any) => a.name === name)?.subject_to_statutory !== false;
    const taxable = item.taxable_allowances + named.reduce((s, [k, v]) => legacy(k) ? s + v : s, 0);
    const total = taxable + item.non_taxable_allowances + named.reduce((s, [k, v]) => legacy(k) ? s : s + v, 0);
    const namedSum = named.reduce((s, [, v]) => s + v, 0);
    let bases = { napsa: taxable, nhima: taxable, paye: taxable, total };
    if (namedSum > 0) { const b = allowanceBases(item.custom_allowances, types), rem = Math.max(0, total - namedSum); bases = { napsa: b.napsa + rem, nhima: b.nhima + rem, paye: b.paye + rem, total: Math.max(total, b.total) }; }
    const st = computeStatutory({ basic: item.basic_pay, overtime: item.overtime, allowanceBases: bases }, mergeRules(cfg.statutory_rules));
    const other = item.other_deductions + Object.values(item.custom_deductions as Record<string, number>).reduce((a, v) => a + v, 0);
    return { ...st, net: parseFloat((st.gross - st.statutory_total - item.loans - other).toFixed(2)) };
}
const line = (basic_pay: number, extra: any = {}) => ({ basic_pay, overtime: 0, taxable_allowances: 0, non_taxable_allowances: 0, loans: 0, other_deductions: 0, custom_allowances: {}, custom_deductions: {}, ...extra });

// ---- preview = saved
const MEW3 = { allowance_types: [], statutory_rules: { napsa_rate: 0, nhima_rate: 0 } };
for (const [who, pay] of [['Linda', 2500], ['Natasha', 3000], ['Annel', 2500], ['Shadreck', 1400]] as [string, number][]) {
    const p = preview.calcPayrollLine(line(pay), MEW3);
    ok(`V1 MEW3 ${who}: preview shows the full K${pay}, nothing deducted`, p.net === pay && p.statutory === 0, JSON.stringify(p));
}
{ const p = preview.calcPayrollLine(line(2500), { allowance_types: [] }); ok('V2 no rules set: K2,500 previews K2,350 (NAPSA K125, NHIMA K25)', p.napsa === 125 && p.nhima === 25 && p.net === 2350, JSON.stringify(p)); }
const CONFIGS = [MEW3, { allowance_types: [], statutory_rules: null }, { allowance_types: [], statutory_rules: {} },
    { allowance_types: [], statutory_rules: { napsa_monthly_cap: 300, overtime_in: { napsa: true } } },
    { statutory_rules: {}, allowance_types: [{ name: 'A', subject_to_statutory: true }, { name: 'B', subject_to_statutory: false }] },
    { statutory_rules: {}, allowance_types: [{ name: 'A', subject_to_statutory: true, napsa: false, nhima: true, paye: true }, { name: 'B', subject_to_statutory: true, napsa: false, nhima: false, paye: true }] }];
let seed = 7; const rnd = (max: number) => { seed = (seed * 16807) % 2147483647; return Math.round((seed / 2147483647) * max * 100) / 100; };
let checked = 0, worst = '';
for (const cfg of CONFIGS) for (let i = 0; i < 2000; i++) {
    const some = (max: number) => rnd(1) > 0.5 ? rnd(max) : 0, withTypes = cfg.allowance_types.length > 0;
    const it = line(rnd(15000), { overtime: some(900), taxable_allowances: some(1500), non_taxable_allowances: some(800), loans: some(500), other_deductions: some(200),
        custom_allowances: withTypes ? { A: some(2000), B: some(2000) } : {}, custom_deductions: some(100) ? { Uniform: rnd(150) } : {} });
    const p = preview.calcPayrollLine(it, cfg), s = saved(it, cfg); checked++;
    const off = [p.gross - s.gross, p.napsa - s.napsa_employee, p.nhima - s.nhima_employee, p.paye - s.paye, p.net - s.net].some(d => Math.abs(d) > 0.0101);
    if (off && !worst) worst = JSON.stringify({ cfg, it, p, s });
}
ok(`V3 preview equals the saved run on ${checked} random lines across ${CONFIGS.length} payroll settings`, !worst, worst);

// ---- payslip lines
const row = (o: any = {}) => ({ staff_name: 'Test Person', basic_pay: 2500, overtime: 0, allowances: 0, gross_pay: 2500, napsa_employee: 0, nhima_employee: 0, paye: 0, school_fees: 0, salary_advances: 0, loans: 0, other_deductions: 0, net_pay: 2500, pay_source: 'wallet:x', destination_method: 'MOBILE_MONEY', mobile_money_number: '0970000000', ...o });
{ const l = payslipLines(row()); ok('L1 no deductions: one earning, none deducted, net = basic', l.earnings.length === 1 && l.deductions.length === 0 && l.net === 2500); }
const full = row({ overtime: 100, allowances: 1700, allowance_breakdown: { 'Staff Welfare': 500, Bonus: 1000 }, gross_pay: 4300, napsa_employee: 150, nhima_employee: 30, napsa_employer: 150, nhima_employer: 30, school_fees: 200, salary_advances: 100, loans: 250, other_deductions: 80, deduction_breakdown: { other: 80 }, net_pay: 3490 });
{ const l = payslipLines(full);
  ok('L2 allowances are named, and the un-named rest is still shown', l.earnings.map(e => `${e.label}=${e.amount}`).join() === 'Basic pay=2500,Overtime=100,Staff Welfare=500,Bonus=1000,Allowances (not itemised)=200', JSON.stringify(l.earnings));
  ok('L3 deductions add up to gross minus net', l.totalDeductions === 810 && l.gross - l.totalDeductions === l.net, JSON.stringify(l)); }
{ let threw = false; try { payslipLines(row({ net_pay: 2400 })); } catch { threw = true; } ok('L4 a line that does not add up gives an error, not a wrong payslip', threw); }
{ const l = payslipLines(row({ allowances: 100, gross_pay: 2600, net_pay: 2600, allowance_breakdown: { X: 500 } })); ok('L5 names adding to more than the saved total are not used', l.earnings[1].label === 'Allowances' && l.earnings[1].amount === 100); }

// ---- payment status
const st = (run: any, it: any, payouts: any[] = [], reqn?: any) => paymentFor(run, it, { payment_method: 'MOBILE_MONEY', recipient_account: '0971111111' }, payouts, reqn).state;
const done = { status: 'CLEARED', source: 'APP' };
ok('S1 not approved: draft', st({ status: 'PENDING_APPROVAL' }, row()) === 'DRAFT');
ok('S2 approved, not sent: not confirmed', st(done, row()) === 'PENDING');
ok('S3 payout pending or failed: never shown as paid', st(done, row(), [{ lenco_status: 'pending' }]) === 'PENDING' && st(done, row(), [{ lenco_status: 'failed' }]) === 'PENDING');
ok('S4 payout confirmed: paid', st(done, row(), [{ lenco_status: 'failed' }, { lenco_status: 'successful', issued_at: '2026-12-24T10:00:00Z' }]) === 'PAID');
ok('S5 cash: paid only once the payment is recorded', st(done, row({ pay_source: 'CASH' }), [], { status: 'AUTHORISED' }) === 'PENDING' && st(done, row({ pay_source: 'CASH' }), [], { status: 'DISBURSED' }) === 'PAID');
ok('S6 the number actually paid is shown', paymentFor(done, row(), { payment_method: 'MOBILE_MONEY', recipient_account: '0971111111' }, [{ lenco_status: 'successful', payment_method: 'MOBILE_MONEY', recipient_account: '0972222222' }]).account === '0972222222');
ok('F1 file names are safe', payslipFileName('Zoë "O/Neil"', { month: 12, year: 2026 }) === 'Payslip-Zoe-O-Neil-December-2026.pdf', payslipFileName('Zoë "O/Neil"', { month: 12, year: 2026 }));

(async () => {
    const base = { org: { name: 'Sample Lodge Ltd', address: '1 Sample Road, Ndola', phone: '+260 000 000 000' }, period: { month: 12, year: 2026 } };
    const slips: PayslipInput[] = [
        { ...base, staff: { name: 'Test Person', employee_number: 'EMP0001', id_type: 'NRC', id_number: '000000/00/1' }, item: row(), payment: { state: 'DRAFT', method: 'Mobile money', account: '0970000000' } },
        { ...base, staff: { name: 'Another Person With Quite A Long Name', employee_number: 'EMP0002', id_type: 'NRC', id_number: '000000/00/2', position: 'Accounts Assistant', department: 'Finance', napsa_number: '123456789', nhima_number: '987654', zra_tpin: '1000000000' }, item: full, payment: { state: 'PAID', date: '2026-12-24T10:00:00Z', method: 'Mobile money', account: '0970000000', reference: 'P-12345678-abcdef12' } },
    ];
    const pdf = await buildPayslipsPdf(slips);
    const pages = (pdf.toString('latin1').match(/\/Type \/Page\b/g) || []).length;
    ok('D1 one page per person', pdf.subarray(0, 5).toString() === '%PDF-' && pages === 2, `pages=${pages}`);
    if (process.argv[2]) fs.writeFileSync(path.join(process.argv[2], 'payslip-sample.pdf'), pdf);
    console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
