import { useQuery } from '@tanstack/react-query';
import { apiJson } from 'core';

export interface FundPoint { date: string; nav: number }
export interface FundSeries {
    fund: { id: string; name: string; kind: string; currency: string; frequency: string; minDeposit: number | null; risk: string | null };
    demo?: boolean;
    facts?: { description: string | null };
    company?: { name: string | null; factSheetUrl: string | null };
    yields?: { m3: number | null; m6: number | null; m12: number | null; asOf: string } | null;
    points: FundPoint[];
    latest: FundPoint | null;
    stale?: boolean;
}

/** Every price a company has sent for one fund, oldest first. The same data the web chart uses. */
export function useFundSeries(fundId?: string) {
    return useQuery({
        queryKey: ['invest', 'series', fundId],
        queryFn: () => apiJson<FundSeries>(`/investments/funds/${fundId}/series`),
        enabled: !!fundId, staleTime: 5 * 60_000, retry: 1,
        select: (d) => ({ ...d, points: (d.points ?? []).filter((p) => Number(p.nav) > 0) }),
    });
}
