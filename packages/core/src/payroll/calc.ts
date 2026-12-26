/**
 * Payroll run preview: gross, NAPSA, NHIMA, PAYE and net for one line, shown in the run wizard on web and mobile.
 *
 * The server works out and saves the real figures (apps/api/src/lib/payrollStatutory.ts and createPayrollRun). This file must give the
 * same answer for the same inputs, or people approve one number and get paid another. It follows the organisation's own payroll
 * settings: `statutory_rules` (rates, NAPSA cap, PAYE bands) and each allowance type's NAPSA / NHIMA / PAYE flags.
 * apps/api/src/scripts/test_payslips.ts compares the two on the same inputs: change both together and run it.
 */

import type { AllowanceConfig, StatutoryRules } from '../services/payroll.service';

/** What applies when an organisation has not set its own rules. Same values as DEFAULT_RULES on the server. */
export const DEFAULT_STATUTORY_RULES: StatutoryRules = {
    napsa_rate: 0.05,
    nhima_rate: 0.01,
    napsa_monthly_cap: null,
    paye_bands: [{ upTo: 5100, rate: 0 }, { upTo: 7100, rate: 0.20 }, { upTo: 9200, rate: 0.30 }, { upTo: null, rate: 0.37 }],
    overtime_in: { napsa: false, nhima: false, paye: true },
};

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const rate = (v: unknown, fallback: number) => (v != null && Number.isFinite(Number(v)) ? Number(v) : fallback);

export function mergeStatutoryRules(stored?: Partial<StatutoryRules> | null): StatutoryRules {
    const s = stored ?? {}, d = DEFAULT_STATUTORY_RULES;
    return {
        napsa_rate: rate(s.napsa_rate, d.napsa_rate),
        nhima_rate: rate(s.nhima_rate, d.nhima_rate),
        napsa_monthly_cap: s.napsa_monthly_cap == null ? null : Number(s.napsa_monthly_cap),
        paye_bands: Array.isArray(s.paye_bands) && s.paye_bands.length ? s.paye_bands : d.paye_bands,
        overtime_in: { ...d.overtime_in, ...(s.overtime_in ?? {}) },
    };
}

/** Monthly PAYE on a taxable amount, using progressive bands. */
export function calcPAYE(taxable: number, bands = DEFAULT_STATUTORY_RULES.paye_bands): number {
    if (!(taxable > 0)) return 0;
    let tax = 0, lower = 0;
    for (const b of bands) {
        const upper = b.upTo == null ? Infinity : b.upTo;
        if (taxable > lower) tax += (Math.min(taxable, upper) - lower) * b.rate;
        if (taxable <= upper) break;
        lower = upper;
    }
    return r2(tax);
}

export function sumValues(rec?: Record<string, number>): number {
    return Object.values(rec ?? {}).reduce((a, b) => a + b, 0);
}

/**
 * One line of a payroll run. `custom_allowances` / `custom_deductions` are the
 * per-configured-type breakdown (keyed by the configured type's name, e.g.
 * "Transport", "Housing"); `taxable_allowances` / `non_taxable_allowances` /
 * `other_deductions` are the generic pools used only when the org has no
 * configured types of that kind (or for amounts on a staff record that don't
 * match a configured type -- see `foldOrphanAllowances` below).
 */
export interface PayrollRunLineInput {
    basic_pay: number;
    overtime: number;
    taxable_allowances: number;
    non_taxable_allowances: number;
    loans: number;
    other_deductions: number;
    custom_allowances?: Record<string, number>;
    custom_deductions?: Record<string, number>;
}

/** Gross pay before any deduction: basic + overtime + every allowance bucket. */
export function calcGross(item: PayrollRunLineInput): number {
    return item.basic_pay + item.overtime + item.taxable_allowances + item.non_taxable_allowances
        + sumValues(item.custom_allowances);
}

/** The payroll settings that change what is deducted (from GET /payroll/config). */
export interface PayrollRulesInput {
    allowance_types?: AllowanceConfig[];
    statutory_rules?: Partial<StatutoryRules> | null;
}

export interface PayrollLinePreview { gross: number; napsa: number; nhima: number; paye: number; statutory: number; net: number }

/** Everything the review step shows for one employee, equal to what the server will save. */
export function calcPayrollLine(item: PayrollRunLineInput, config?: PayrollRulesInput | null): PayrollLinePreview {
    const rules = mergeStatutoryRules(config?.statutory_rules);
    const types = config?.allowance_types ?? [];
    const basic = item.basic_pay || 0, overtime = item.overtime || 0;

    // Named allowances follow their own flags; an older allowance type has one flag for all three.
    let napsaBase = 0, nhimaBase = 0, payeBase = 0;
    for (const [name, amount] of Object.entries(item.custom_allowances ?? {})) {
        const type = types.find((a) => a.name === name);
        const all = type?.subject_to_statutory !== false;
        if (type?.napsa ?? all) napsaBase += amount;
        if (type?.nhima ?? all) nhimaBase += amount;
        if (type?.paye ?? all) payeBase += amount;
    }
    // Unnamed allowances: the server counts them all as statutory once a line also has named ones, otherwise only the taxable part.
    const unnamed = item.taxable_allowances + (sumValues(item.custom_allowances) > 0 ? item.non_taxable_allowances : 0);
    const base = (own: number, withOvertime: boolean) => basic + own + unnamed + (withOvertime ? overtime : 0);

    const gross = r2(calcGross(item));
    let napsa = r2(base(napsaBase, rules.overtime_in.napsa) * rules.napsa_rate);
    if (rules.napsa_monthly_cap != null) napsa = Math.min(napsa, rules.napsa_monthly_cap);
    const nhima = r2(base(nhimaBase, rules.overtime_in.nhima) * rules.nhima_rate);
    const paye = calcPAYE(base(payeBase, rules.overtime_in.paye), rules.paye_bands);
    const statutory = r2(napsa + nhima + paye);
    return { gross, napsa, nhima, paye, statutory, net: r2(gross - statutory - item.loans - item.other_deductions - sumValues(item.custom_deductions)) };
}
