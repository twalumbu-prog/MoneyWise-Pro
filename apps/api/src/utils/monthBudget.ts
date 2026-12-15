/**
 * What each account is budgeted for one month, by the same rules as the Budgets screen and the reports
 * (packages/core/src/budgets/periods.ts — keep the two in step; the API can't import from core).
 *  - An account's basis is the period_type of its most recently saved row.
 *  - A period with no row of its own carries the latest earlier one of that basis forward; a saved 0 means none.
 *  - Quarterly / yearly budgets count their monthly share (also for a lump sum in a month it isn't due,
 *    so someone with a budget is never told they have none).
 */
export interface BudgetRow {
    qb_account_id: string;
    amount: number | string;
    period_type: string;
    start_date: string;
    created_at?: string | null;
    updated_at?: string | null;
}

const stamp = (b: BudgetRow) => b.updated_at || b.created_at || '';

/** First day of the `basis` period containing `monthStart` (YYYY-MM-01). */
function periodStart(basis: string, monthStart: string): string {
    const [y, m] = monthStart.split('-').map(Number);
    if (basis === 'YEARLY') return `${y}-01-01`;
    if (basis === 'QUARTERLY') return `${y}-${String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, '0')}-01`;
    return monthStart;
}

/** Account id → budget for the month starting `monthStart`. Accounts with no budget are left out. */
export function budgetsForMonth(rows: BudgetRow[], monthStart: string): Map<string, number> {
    const byAccount = new Map<string, BudgetRow[]>();
    for (const r of rows) byAccount.set(r.qb_account_id, [...(byAccount.get(r.qb_account_id) ?? []), r]);
    const [y, m] = monthStart.split('-').map(Number);
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();

    const out = new Map<string, number>();
    for (const [id, own] of byAccount) {
        const basis = own.reduce((a, b) => (stamp(b) > stamp(a) ? b : a)).period_type || 'MONTHLY';
        // Weekly rows (older web builds) start mid-month, so anything up to the month's end counts.
        const upTo = basis === 'WEEKLY' ? `${monthStart.slice(0, 7)}-${daysInMonth}` : periodStart(basis, monthStart);
        let best: BudgetRow | null = null;
        for (const b of own) {
            const s = b.start_date.slice(0, 10);
            if (b.period_type !== basis || s > upTo) continue;
            if (!best || s > best.start_date.slice(0, 10) || (s === best.start_date.slice(0, 10) && stamp(b) > stamp(best))) best = b;
        }
        const amount = Number(best?.amount) || 0;
        if (amount <= 0) continue;
        const share = basis === 'QUARTERLY' ? amount / 3 : basis === 'YEARLY' ? amount / 12 : basis === 'WEEKLY' ? (amount * daysInMonth) / 7 : amount;
        out.set(id, Math.round(share * 100) / 100);
    }
    return out;
}
