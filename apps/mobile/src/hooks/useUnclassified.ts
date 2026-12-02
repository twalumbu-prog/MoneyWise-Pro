import { useQuery } from '@tanstack/react-query';
import { cashbookService, momoCaptureService, isPersonalOrgName } from 'core';
import type { CashbookEntry, MomoCapture } from 'core';
import { useAuth } from '../context/AuthContext';
import { MOMO_CAPTURES_KEY } from '../lib/momoCapture';

/**
 * A booked transaction that still has no category: money in or out with no account, or parked in Suspense. Balance
 * corrections and opening balances are never "unclassified": they are not income or spending.
 */
export function isUnclassified(e: Pick<CashbookEntry, 'entry_type' | 'status' | 'account_id' | 'accounts'> & { debit?: number | string | null; credit?: number | string | null }): boolean {
    if (e.entry_type !== 'INFLOW' && e.entry_type !== 'EXPENSE') return false;
    // Neutralised rows (debit = credit = 0, kept only so the sync does not re-create the duplicate) are not money.
    if (!Number((e as any).debit) && !Number((e as any).credit)) return false;
    if (e.status === 'UNACCOUNTED') return true;
    if (!e.account_id) return true;
    return e.accounts?.code === 'QB-SUSPENSE';
}

/**
 * What still needs classifying, per account: captured messages waiting to be confirmed (by the account they will book
 * into) and booked transactions with no category. Drives the warning sign on Home's Accounts card and the wallet page.
 * Personal accounts only for now: a business's books are kept by its accountant, who classifies in their own way.
 */
export function useUnclassified() {
    const { organizationId, organizationName } = useAuth();
    const personal = isPersonalOrgName(organizationName);
    const pending = useQuery({ queryKey: [...MOMO_CAPTURES_KEY, 'PENDING'], queryFn: () => momoCaptureService.list('PENDING'), enabled: !!organizationId && personal, staleTime: 60_000 });
    const overview = useQuery({ queryKey: ['cashbook-entries', 'overview', organizationId], queryFn: () => cashbookService.getOverview(), enabled: !!organizationId });

    const capturesByWallet: Record<string, MomoCapture[]> = {};
    for (const c of personal ? pending.data ?? [] : []) {
        if (!c.wallet_id) continue;
        (capturesByWallet[c.wallet_id] ??= []).push(c);
    }
    const entriesByWallet: Record<string, number> = {};
    for (const e of (personal ? overview.data?.entries ?? [] : []) as CashbookEntry[]) {
        if (!isUnclassified(e)) continue;
        const wallet = e.account_type === 'MONEYWISE_WALLET' ? String((e as any).wallet_id ?? '') : String(e.account_type ?? '');
        if (wallet) entriesByWallet[wallet] = (entriesByWallet[wallet] ?? 0) + 1;
    }
    const count = (walletId: string) => (capturesByWallet[walletId]?.length ?? 0) + (entriesByWallet[walletId] ?? 0);
    return { personal, capturesByWallet, entriesByWallet, count };
}
