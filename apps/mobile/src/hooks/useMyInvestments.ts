import { useQuery, useQueryClient } from '@tanstack/react-query';
import { investmentService } from 'core';
import { useAuth } from '../context/AuthContext';
import { INVESTMENTS_KEY } from '../components/home/insights/InvestmentsSlide';

export const WITHDRAWALS_KEY = 'investment-withdrawals';

/** What the person holds, and their requests to take money out. */
export function useMyInvestments() {
    const { organizationId } = useAuth();
    const qc = useQueryClient();
    const portfolio = useQuery({ queryKey: [...INVESTMENTS_KEY, organizationId], queryFn: () => investmentService.getPortfolio(), enabled: !!organizationId, retry: false, staleTime: 60_000 });
    // A server without withdrawals yet just means there are none to show.
    const withdrawals = useQuery({ queryKey: [WITHDRAWALS_KEY, organizationId], queryFn: async () => {
            const list = await investmentService.getWithdrawals().catch(() => []);
            // Money that has just been found comes off the holding.
            if (list.some((w) => w.justConfirmed)) void qc.invalidateQueries({ queryKey: INVESTMENTS_KEY });
            return list;
        }, enabled: !!organizationId, retry: false, staleTime: 60_000 });
    return { portfolio, withdrawals: withdrawals.data ?? [] };
}
