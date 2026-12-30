/**
 * Pure rules behind the "All done" screen after classifying (npm run test:classify-reward). No I/O.
 */
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Accounts that hold money which has no category yet, or is only moving between your own accounts. */
const NOT_A_CATEGORY = ['QB-SUSPENSE', 'SYS-WALLET-TRANSFER'];

export interface FiledEntry { account_id: string | null; debit: number | string | null; credit: number | string | null }
export interface ChartAccount { id: string; name: string; code: string | null; type: string }

export interface CategoryChange {
    accountId: string; name: string; type: 'EXPENSE' | 'INCOME';
    /** The category's total for the period without what was just classified, what was added, and the total now. */
    before: number; added: number; after: number;
}

/** What the entries just classified added to each income or expense category, signed the way the reports count it. */
export function addedByAccount(entries: FiledEntry[], chart: ChartAccount[]): Map<string, number> {
    const known = new Map(chart.filter((a) => (a.type === 'INCOME' || a.type === 'EXPENSE') && !NOT_A_CATEGORY.includes(String(a.code))).map((a) => [a.id, a]));
    const out = new Map<string, number>();
    for (const e of entries) {
        const a = e.account_id ? known.get(e.account_id) : undefined;
        if (!a) continue;
        const net = Number(e.debit || 0) - Number(e.credit || 0);
        out.set(a.id, round2((out.get(a.id) ?? 0) + (a.type === 'INCOME' ? net : -net)));
    }
    return out;
}

/** Each category's before and after, biggest addition first. `totals` are the report's figures, which already include the additions. */
export function categoryChanges(added: Map<string, number>, chart: ChartAccount[], totals: Map<string, number>): CategoryChange[] {
    const byId = new Map(chart.map((a) => [a.id, a]));
    const out: CategoryChange[] = [];
    for (const [id, amount] of added) {
        const a = byId.get(id);
        if (!a || !(amount > 0)) continue;
        // The report is never allowed to show less than what was just filed into the category.
        const after = round2(Math.max(totals.get(id) ?? 0, amount));
        out.push({ accountId: id, name: a.name, type: a.type as 'EXPENSE' | 'INCOME', before: round2(after - amount), added: amount, after });
    }
    return out.sort((x, y) => y.added - x.added);
}

/**
 * The reminder a friend gets. Says the sender classified (and what they earned) only when that is true today. Encouraging
 * only, and never a figure of anyone's money.
 */
export function reminderMessage(who: string, sender: { classifiedToday: boolean; xpToday: number }): { title: string; body: string } {
    if (sender.classifiedToday && sender.xpToday > 0) {
        return {
            title: `${who} classified their money today 🎉`,
            body: `They earned ${sender.xpToday} discipline points and sent you a reminder. Classify yours and keep up with them.`,
        };
    }
    return { title: `${who} sent you a reminder 👋`, body: 'You have transactions waiting to be classified. A minute is enough, and it earns you discipline points.' };
}
