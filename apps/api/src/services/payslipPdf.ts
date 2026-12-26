/**
 * Payslips. Every figure comes from the saved payroll_run_items row: nothing is recomputed, so a payslip always equals what the
 * payroll run holds. Pure functions (no database) so the layout and the arithmetic can be tested on their own.
 */
import PDFDocument from 'pdfkit';

export interface PayslipLine { label: string; amount: number }

export interface PayslipPayment {
    /** DRAFT: run not approved yet. PENDING: approved, payment not confirmed. PAID: confirmed. */
    state: 'DRAFT' | 'PENDING' | 'PAID';
    date?: string | null;
    method?: string | null;
    account?: string | null;
    reference?: string | null;
}

export interface PayslipInput {
    org: { name: string; address?: string | null; phone?: string | null; email?: string | null };
    period: { month: number; year: number };
    staff: {
        name: string; employee_number?: string | null; id_type?: string | null; id_number?: string | null; position?: string | null; department?: string | null;
        napsa_number?: string | null; nhima_number?: string | null; zra_tpin?: string | null;
    };
    item: any;
    payment: PayslipPayment;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const n = (v: any) => Number(v) || 0;
const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

/** Named parts of a saved total. Anything the names don't account for goes on its own line; names that exceed the total are not trusted. */
function named(breakdown: any, total: number, restLabel: string): PayslipLine[] {
    if (total === 0) return [];
    const parts = Object.entries(breakdown && typeof breakdown === 'object' ? breakdown : {})
        .map(([label, v]) => ({ label: label.toLowerCase() === 'other' ? restLabel : label, amount: r2(n(v)) })).filter(p => p.amount !== 0);
    const rest = r2(total - parts.reduce((a, p) => a + p.amount, 0));
    if (rest < 0) return [{ label: restLabel, amount: total }];
    if (rest > 0) parts.push({ label: parts.length ? `${restLabel} (not itemised)` : restLabel, amount: rest });
    return parts;
}

/** Earnings and deductions for one saved line. Throws rather than print a payslip whose lines don't add up to the saved net pay. */
export function payslipLines(item: any): { earnings: PayslipLine[]; deductions: PayslipLine[]; gross: number; totalDeductions: number; net: number } {
    const some = (l: PayslipLine) => l.amount !== 0;
    const earnings = [
        { label: 'Basic pay', amount: r2(n(item.basic_pay)) },
        ...[{ label: 'Overtime', amount: r2(n(item.overtime)) }].filter(some),
        ...named(item.allowance_breakdown, r2(n(item.allowances)), 'Allowances'),
    ];
    const deductions = [
        { label: 'NAPSA', amount: r2(n(item.napsa_employee)) },
        { label: 'NHIMA', amount: r2(n(item.nhima_employee)) },
        { label: 'PAYE', amount: r2(n(item.paye)) },
        { label: 'School fees', amount: r2(n(item.school_fees)) },
        { label: 'Salary advance', amount: r2(n(item.salary_advances)) },
        { label: 'Loans and advances', amount: r2(n(item.loans)) },
        ...named(item.deduction_breakdown, r2(n(item.other_deductions)), 'Other deductions'),
    ].filter(some);
    const sum = (ls: PayslipLine[]) => r2(ls.reduce((a, l) => a + l.amount, 0));
    const gross = r2(n(item.gross_pay)), net = r2(n(item.net_pay)), totalDeductions = sum(deductions);
    if (Math.abs(sum(earnings) - gross) > 0.02 || Math.abs(gross - totalDeductions - net) > 0.02) {
        throw new Error(`The saved payroll figures for ${item.staff_name} do not add up, so no payslip was made.`);
    }
    return { earnings, deductions, gross, totalDeductions, net };
}

const slug = (s: string) => s.normalize('NFKD').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '');
export const payslipFileName = (name: string | null, period: { month: number; year: number }) =>
    `${name ? 'Payslip' : 'Payslips'}-${name ? `${slug(name) || 'staff'}-` : ''}${MONTHS[period.month - 1]}-${period.year}.pdf`;

// ---------- drawing ----------
const INK = '#0F172A', ACCENT = '#006AFF', MUTED = '#64748b', BORDER = '#e2e8f0', LIGHT = '#f8fafc', GREEN = '#047857', AMBER = '#b45309';
const LEFT = 50, RIGHT = 545, WIDTH = RIGHT - LEFT, GAP = 24, COL = (WIDTH - GAP) / 2;

const money = (v: number) => `K ${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Date in Zambia (UTC+2, no daylight saving); a plain date stays as it is. */
function formatDate(iso?: string | null): string {
    if (!iso) return '';
    const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00Z`) : new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lusaka' });
}

function drawPayslip(doc: PDFKit.PDFDocument, p: PayslipInput) {
    const { earnings, deductions, gross, totalDeductions, net } = payslipLines(p.item);
    const title = `${MONTHS[p.period.month - 1]} ${p.period.year}`;

    // Header
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(17).text(p.org.name, LEFT, 50, { width: 320 });
    let hy = doc.y + 3;
    doc.fillColor(MUTED).font('Helvetica').fontSize(9);
    for (const l of [p.org.address, [p.org.phone, p.org.email].filter(Boolean).join('  |  ')]) if (l) { doc.text(l, LEFT, hy, { width: 320 }); hy = doc.y + 1; }
    doc.fillColor(ACCENT).font('Helvetica-Bold').fontSize(20).text('PAYSLIP', 380, 48, { width: RIGHT - 380, align: 'right' });
    doc.fillColor(INK).font('Helvetica').fontSize(11).text(title, 380, 74, { width: RIGHT - 380, align: 'right' });
    let y = Math.max(hy, 96) + 10;
    doc.moveTo(LEFT, y).lineTo(RIGHT, y).strokeColor(BORDER).lineWidth(1).stroke();
    y += 16;

    if (p.payment.state === 'DRAFT') {
        doc.roundedRect(LEFT, y, WIDTH, 26, 5).fill('#fef3c7');
        doc.fillColor(AMBER).font('Helvetica-Bold').fontSize(9.5).text('DRAFT: this payroll has not been approved yet', LEFT, y + 8, { width: WIDTH, align: 'center' });
        y += 40;
    }

    // Employee details, two columns
    const s = p.staff;
    const details: [string, string][] = [
        ['Employee', s.name], ['Employee no.', s.employee_number || '-'],
        [s.id_type || 'NRC', s.id_number || '-'], ['Position', s.position || '-'],
        ...([['Department', s.department], ['TPIN', s.zra_tpin], ['NAPSA no.', s.napsa_number], ['NHIMA no.', s.nhima_number]] as [string, string | null | undefined][])
            .filter((d): d is [string, string] => !!d[1]),
    ];
    for (let i = 0; i < details.length; i += 2) {
        let rowH = 0;
        [details[i], details[i + 1]].forEach((d, c) => {
            if (!d) return;
            const x = LEFT + c * (COL + GAP);
            doc.fillColor(MUTED).font('Helvetica').fontSize(9).text(d[0], x, y, { width: 75 });
            doc.fillColor(INK).font('Helvetica-Bold').fontSize(9.5).text(d[1], x + 78, y, { width: COL - 78 });
            rowH = Math.max(rowH, doc.y - y);
        });
        y += Math.max(rowH, 12) + 6;
    }
    y += 12;

    // Earnings | Deductions
    const table = (x: number, heading: string, lines: PayslipLine[], empty: string): number => {
        doc.rect(x, y, COL, 22).fill(LIGHT);
        doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(8.5).text(heading, x + 8, y + 7);
        doc.text('AMOUNT', x, y + 7, { width: COL - 8, align: 'right' });
        let ty = y + 30;
        if (!lines.length) { doc.fillColor(MUTED).font('Helvetica').fontSize(10).text(empty, x + 8, ty); return ty + 20; }
        for (const l of lines) {
            doc.fillColor(INK).font('Helvetica').fontSize(10).text(l.label, x + 8, ty, { width: COL - 105 });
            const end = doc.y;
            doc.text(money(l.amount), x + COL - 98, ty, { width: 90, align: 'right' });
            ty = Math.max(end, ty + 12) + 7;
        }
        return ty;
    };
    const x2 = LEFT + COL + GAP;
    const bottom = Math.max(table(LEFT, 'EARNINGS', earnings, ''), table(x2, 'DEDUCTIONS', deductions, 'No deductions'));
    y = bottom + 2;
    const total = (x: number, label: string, amount: number) => {
        doc.moveTo(x, y).lineTo(x + COL, y).strokeColor(BORDER).lineWidth(1).stroke();
        doc.fillColor(INK).font('Helvetica-Bold').fontSize(10).text(label, x + 8, y + 8);
        doc.text(money(amount), x + COL - 118, y + 8, { width: 110, align: 'right' });
    };
    total(LEFT, 'Gross pay', gross); total(x2, 'Total deductions', totalDeductions);
    y += 40;

    // Net pay
    doc.roundedRect(LEFT, y, WIDTH, 48, 8).fill('#eff6ff');
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(12).text('Net pay', LEFT + 16, y + 18);
    doc.fillColor(ACCENT).font('Helvetica-Bold').fontSize(18).text(money(net), LEFT + 150, y + 15, { width: WIDTH - 166, align: 'right' });
    y += 66;

    // Payment
    const pay = p.payment, date = formatDate(pay.date);
    const status = pay.state === 'PAID' ? `Paid${date ? ` on ${date}` : ''}` : pay.state === 'PENDING' ? 'Approved, payment not yet confirmed' : 'Not paid';
    const rows: [string, string, string][] = [['Payment', status, pay.state === 'PAID' ? GREEN : AMBER]];
    if (pay.method) rows.push([pay.state === 'PAID' ? 'Paid to' : 'Pay to', [pay.method, pay.account].filter(Boolean).join('  '), INK]);
    if (pay.reference && pay.state === 'PAID') rows.push(['Reference', pay.reference, INK]);
    for (const [k, v, colour] of rows) {
        doc.fillColor(MUTED).font('Helvetica').fontSize(9).text(k, LEFT, y, { width: 75 });
        doc.fillColor(colour).font('Helvetica-Bold').fontSize(9.5).text(v, LEFT + 78, y, { width: WIDTH - 78 });
        y = Math.max(doc.y, y + 12) + 5;
    }

    // Employer's own contributions: shown for information, never part of the employee's deductions
    const napsaR = n(p.item.napsa_employer), nhimaR = n(p.item.nhima_employer);
    if (napsaR || nhimaR) {
        y += 8;
        doc.fillColor(MUTED).font('Helvetica').fontSize(9).text(
            `Also paid by the employer, not deducted from you: ${[napsaR ? `NAPSA ${money(napsaR)}` : '', nhimaR ? `NHIMA ${money(nhimaR)}` : ''].filter(Boolean).join(', ')}.`, LEFT, y, { width: WIDTH });
    }
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text('Computer-generated payslip. No signature required.', LEFT, 775, { width: WIDTH, align: 'center', lineBreak: false });
}

/** One PDF, one page per payslip. */
export function buildPayslipsPdf(slips: PayslipInput[]): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        if (!slips.length) return reject(new Error('There are no payslips to make.'));
        const doc = new PDFDocument({ margin: 50, size: 'A4', autoFirstPage: false, info: { Title: `Payslip ${MONTHS[slips[0].period.month - 1]} ${slips[0].period.year}`, Author: slips[0].org.name } });
        const chunks: Buffer[] = [];
        doc.on('data', (c: Buffer) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
        try { for (const s of slips) { doc.addPage(); drawPayslip(doc, s); } doc.end(); } catch (e) { reject(e); }
    });
}
