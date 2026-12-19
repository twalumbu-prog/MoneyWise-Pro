/**
 * Remembers the outcome of each bank statement import: does the statement's closing balance agree with MoneyWise's balance
 * for that account on the same day? Importing and matching lines was never enough to say an account is reconciled.
 * Never throws: recording the outcome must not fail the import.
 */
import { supabase } from '../lib/supabase';

/** Balances within one ngwee-rounding of each other agree. */
const TOLERANCE = 0.01;

export interface StatementClosing { date: string; balance: number }

/**
 * The closing date and balance of a statement, whether the file lists oldest or newest first.
 * Null when the file gives no usable balances (a blank balance column reads as all zeros).
 */
export function statementClosing(items: { row?: { date?: string; balance?: unknown } }[]): StatementClosing | null {
    const rows = items
        .map((i) => ({ date: String(i.row?.date ?? ''), balance: Number(i.row?.balance) }))
        .filter((r) => /^\d{4}-\d{2}-\d{2}/.test(r.date) && Number.isFinite(r.balance));
    if (!rows.length || rows.every((r) => r.balance === 0)) return null;
    const newestFirst = rows[0].date > rows[rows.length - 1].date;
    const ordered = newestFirst ? [...rows].reverse() : rows;
    let closing = ordered[0];
    for (const r of ordered) if (r.date >= closing.date) closing = r;
    return { date: closing.date.slice(0, 10), balance: closing.balance };
}

export const balancesAgree = (a: number, b: number): boolean => Math.abs(a - b) <= TOLERANCE;

export async function recordReconciliation(input: {
    organizationId: string;
    externalWalletId: string;
    userId: string;
    items: { row?: { date?: string; balance?: unknown } }[];
}): Promise<{ matched: boolean; difference: number; statementBalance: number; ledgerBalance: number } | null> {
    try {
        const closing = statementClosing(input.items);
        if (!closing) return null;
        const { data: last, error } = await supabase.from('cashbook_entries')
            .select('balance_after')
            .eq('organization_id', input.organizationId)
            .eq('account_type', input.externalWalletId)
            .neq('status', 'PENDING')
            .lte('date', closing.date)
            .order('date', { ascending: false })
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .limit(1)
            .maybeSingle();
        if (error) throw error;
        const ledgerBalance = Number((last as any)?.balance_after ?? 0);
        const difference = Math.round((closing.balance - ledgerBalance) * 100) / 100;
        const matched = balancesAgree(closing.balance, ledgerBalance);
        const { error: insertError } = await supabase.from('bank_reconciliations').insert({
            organization_id: input.organizationId,
            external_wallet_id: input.externalWalletId,
            statement_date: closing.date,
            statement_balance: closing.balance,
            ledger_balance: ledgerBalance,
            difference,
            matched,
            created_by: input.userId,
        });
        if (insertError) throw insertError;
        return { matched, difference, statementBalance: closing.balance, ledgerBalance };
    } catch (e: any) {
        console.warn('[Reconciliation] could not record the outcome:', e?.message ?? e);
        return null;
    }
}
