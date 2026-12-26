/** Loads what a payslip needs (run, saved lines, staff details, payout status). The PDF itself is drawn in payslipPdf.ts. */
import { supabase } from '../lib/supabase';
import type { PayslipInput, PayslipPayment } from './payslipPdf';

export class PayslipError extends Error { constructor(message: string, public status = 400) { super(message); } }

const PAY_SOURCES: Record<string, string> = { CASH: 'Cash', CHEQUE: 'Cheque', BANK_TRANSFER: 'Bank transfer', AIRTEL_MONEY: 'Airtel Money', MTN_MONEY: 'MTN Money', ZAMTEL_MONEY: 'Zamtel Money' };

/** Where the money went (or will go): the payout line once the run is approved, else what the run was prepared with. */
export function paymentDestination(item: any, line?: any, payout?: any): { method: string | null; account: string | null } {
    const src = item.pay_source || '';
    if (PAY_SOURCES[src]) return { method: PAY_SOURCES[src], account: null };
    if (src === 'MANUAL') return { method: null, account: null };
    const method = payout?.payment_method || line?.payment_method || item.destination_method || item.payment_method;
    if (method === 'MONEYWISE_PAY') return { method: 'MoneyWise personal account', account: null };
    if (method === 'MOBILE_MONEY') return { method: 'Mobile money', account: payout?.recipient_account || line?.recipient_account || item.mobile_money_number || null };
    if (method === 'BANK') return { method: line?.recipient_bank_code || item.bank_name || 'Bank account', account: payout?.recipient_account || line?.recipient_account || item.bank_account_number || null };
    return { method: null, account: null };
}

/** Requisition statuses that mean the money has been handed over. */
const HANDED_OVER = ['DISBURSED', 'RECEIVED', 'CHANGE_SUBMITTED', 'COMPLETED', 'ACCOUNTED'];

/** A payslip only says "Paid" when the payment is confirmed: a pending or failed payout is never shown as paid. */
export function paymentFor(run: any, item: any, line?: any, payouts: any[] = [], requisition?: any): PayslipPayment {
    const paid = payouts.find(d => d.lenco_status === 'successful');
    const dest = paymentDestination(item, line, paid);
    if (run.status !== 'CLEARED' && run.status !== 'APPROVED') return { state: 'DRAFT', ...dest };
    if (paid) return { state: 'PAID', date: paid.issued_at, reference: paid.external_reference, ...dest };
    // Cash, cheque and the like never go through Lenco: recording the payment is the confirmation.
    if (PAY_SOURCES[item.pay_source] && HANDED_OVER.includes(requisition?.status)) return { state: 'PAID', date: payouts[0]?.issued_at || null, ...dest };
    if (run.source === 'IMPORTED') return { state: 'PAID', date: run.pay_date || null, ...dest }; // recorded from a payroll already paid outside the app
    return { state: 'PENDING', ...dest };
}

async function must<T>(q: PromiseLike<{ data: T; error: any }>): Promise<T> { const { data, error } = await q; if (error) throw error; return data; }

/**
 * Payslips for a run (all of them, or one line). `viewer` limits who can see what: admins and accountants see every payslip,
 * anyone else only their own, and only once the run is approved.
 */
export async function loadPayslips(orgId: string, runId: string, viewer: { id: string; role: string }, itemId?: string): Promise<{ slips: PayslipInput[]; run: any }> {
    const run: any = await must(supabase.from('payroll_runs').select('*').eq('id', runId).eq('organization_id', orgId).maybeSingle());
    if (!run) throw new PayslipError('Payroll run not found.', 404);
    let q = supabase.from('payroll_run_items').select('*').eq('payroll_run_id', runId).eq('organization_id', orgId).order('staff_name');
    if (itemId) q = q.eq('id', itemId);
    let items: any[] = (await must(q as any)) || [];

    const staffIds = [...new Set(items.map(i => i.staff_id).filter(Boolean))];
    const staff: any[] = staffIds.length ? (await must(supabase.from('payroll_staff')
        .select('id, user_id, employee_number, first_name, middle_name, last_name, id_type, id_number, position, department, napsa_number, nhima_number, zra_tpin')
        .eq('organization_id', orgId).in('id', staffIds) as any)) as any[] || [] : [];
    const staffById = new Map(staff.map(s => [s.id, s]));

    if (!['ADMIN', 'ACCOUNTANT'].includes(viewer.role)) {
        items = run.status === 'CLEARED' ? items.filter(i => i.staff_id && staffById.get(i.staff_id)?.user_id === viewer.id) : [];
    }
    if (!items.length) throw new PayslipError('Payslip not found.', 404);

    const org: any = await must(supabase.from('organizations').select('name, address, phone, email').eq('id', orgId).single());
    const reqs: any[] = (await must(supabase.from('requisitions').select('id, status').eq('payroll_run_id', runId).eq('organization_id', orgId) as any)) as any[] || [];
    const reqIds = reqs.map(r => r.id);
    let lines: any[] = [], payouts: any[] = [];
    if (reqIds.length) {
        lines = (await must(supabase.from('line_items').select('id, requisition_id, employee_id, payment_method, recipient_account, recipient_bank_code').in('requisition_id', reqIds).not('employee_id', 'is', null) as any)) as any[] || [];
        payouts = (await must(supabase.from('disbursements').select('line_item_id, payment_method, recipient_account, external_reference, issued_at, lenco_status').in('requisition_id', reqIds) as any)) as any[] || [];
    }

    const slips = items.map((item): PayslipInput => {
        const s = staffById.get(item.staff_id);
        const line = item.staff_id ? lines.find(l => l.employee_id === item.staff_id) : undefined;
        return {
            org: { name: org.name, address: org.address, phone: org.phone, email: org.email },
            period: { month: run.period_month, year: run.period_year },
            staff: { ...(s || {}), name: s ? [s.first_name, s.middle_name, s.last_name].filter(Boolean).join(' ') : item.staff_name, department: item.department || s?.department },
            item,
            payment: paymentFor(run, item, line, line ? payouts.filter(d => d.line_item_id === line.id) : [], line ? reqs.find(r => r.id === line.requisition_id) : undefined),
        };
    });
    return { slips, run };
}
