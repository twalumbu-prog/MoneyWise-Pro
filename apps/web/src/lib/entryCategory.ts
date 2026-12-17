/**
 * What a ledger row is classified to, as in the mobile app: the accounts it is classified to, or "Pending"
 * while it has none.
 */
export type EntryCategory =
    | { kind: 'category'; names: string[] }
    | { kind: 'pending' | 'awaiting' | 'closed' | 'opening' | 'none' };

type Account = { code?: string | null; name?: string | null } | null | undefined;

export interface CategorisableEntry {
    entry_type: string;
    status?: string | null;
    description?: string | null;
    debit?: number | string | null;
    credit?: number | string | null;
    account_id?: string | null;
    accounts?: Account;
    requisitions?: { line_items?: Array<{ accounts?: Account }> | null } | null;
}

// Suspense is where money waits to be classified, so it does not count as a classification.
const nameOf = (a: Account) => (a?.name && a.code !== 'QB-SUSPENSE' ? a.name : null);

export function entryCategory(entry: CategorisableEntry, debtLabel?: string): EntryCategory {
    if (entry.entry_type === 'CLOSING_BALANCE') return { kind: 'closed' };
    if (entry.entry_type === 'OPENING_BALANCE') return { kind: 'opening' };
    // Rows emptied by reconciliation are not money.
    if (!Number(entry.debit) && !Number(entry.credit)) return { kind: 'none' };
    // A checkout nobody has paid yet has nothing to classify.
    if (entry.status === 'PENDING' && entry.description?.includes('PENDING_INTENT:')) return { kind: 'awaiting' };

    // A request is classified line by line: all of them, or it is still pending.
    const items = entry.requisitions?.line_items ?? [];
    const lineNames = items.map((i) => nameOf(i.accounts));
    if (items.length && lineNames.every(Boolean)) return { kind: 'category', names: [...new Set(lineNames as string[])] };
    if (items.length && entry.entry_type === 'DISBURSEMENT') return { kind: 'pending' };

    const own = entry.status === 'UNACCOUNTED' || !entry.account_id ? null : nameOf(entry.accounts);
    if (own) return { kind: 'category', names: [own] };
    if (debtLabel) return { kind: 'category', names: [debtLabel] };
    // Balance corrections and returned change are not income or spending: nothing to chase.
    if (entry.entry_type === 'ADJUSTMENT' || entry.entry_type === 'RETURN') return { kind: 'none' };
    return { kind: 'pending' };
}
