import { supabase } from '../lib/supabase';

/**
 * Grow asks "has this person put money into investing this month?". The investment accounts also move when the holding's
 * value does (see investmentRevaluation.service) or when returns are reinvested, so those are measured here and taken off.
 */

// The same names Grow itself treats as investment accounts (packages/core/src/grow).
const SAVINGS_RE = /sav(e|ing)/i;
const INVEST_RE = /invest|shares?\b|stocks?\b|bonds?\b|unit trust|treasury|t-?bills?|pension|retire|dividend portfolio/i;
/** Income accounts that record returns. A salary paid straight into a pension is money put in, so it is not listed here. */
const RETURNS_RE = /gain|dividend|interest|return|valuation|invest/i;

export interface GainLine { journal_entry_id: string; account_id: string; debit: number | string | null; credit: number | string | null }

/** Net growth of the investment accounts from entries whose other side is a returns (income) account. */
export function gainsFromLines(lines: GainLine[], investmentIds: Set<string>, returnIds: Set<string>): number {
    const returnEntries = new Set(lines.filter((l) => returnIds.has(l.account_id)).map((l) => l.journal_entry_id));
    const total = lines
        .filter((l) => investmentIds.has(l.account_id) && returnEntries.has(l.journal_entry_id))
        .reduce((s, l) => s + Number(l.debit || 0) - Number(l.credit || 0), 0);
    return Math.round(total * 100) / 100;
}

export async function investmentGainsFor(organizationId: string, month: string): Promise<number> {
    const [y, m] = month.split('-').map(Number);
    const start = `${month}-01`;
    const end = `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;

    const { data: accounts, error } = await supabase.from('accounts').select('id, name, type')
        .eq('organization_id', organizationId).in('type', ['ASSET', 'INCOME']);
    if (error) throw new Error(error.message);
    const investmentIds = new Set<string>((accounts ?? []).filter((a: any) => a.type === 'ASSET' && !SAVINGS_RE.test(a.name) && INVEST_RE.test(a.name)).map((a: any) => a.id));
    const returnIds = new Set<string>((accounts ?? []).filter((a: any) => a.type === 'INCOME' && RETURNS_RE.test(a.name)).map((a: any) => a.id));
    if (!investmentIds.size || !returnIds.size) return 0;

    const lines: GainLine[] = [];
    for (let from = 0; ; from += 1000) {
        const { data, error: lineError } = await supabase.from('journal_lines')
            .select('journal_entry_id, account_id, debit, credit, journal_entries!inner(organization_id, entry_date)')
            .in('account_id', [...investmentIds, ...returnIds])
            .eq('journal_entries.organization_id', organizationId)
            .gte('journal_entries.entry_date', start)
            .lte('journal_entries.entry_date', end)
            .order('id')
            .range(from, from + 999);
        if (lineError) throw new Error(lineError.message);
        lines.push(...((data ?? []) as unknown as GainLine[]));
        if ((data?.length ?? 0) < 1000) break;
    }
    return gainsFromLines(lines, investmentIds, returnIds);
}
