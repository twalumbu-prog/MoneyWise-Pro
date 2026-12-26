import { useMemo, useEffect, useState, useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
    growService, projectGrowPlan, gradeMonth, summariseGrowMonth, addMonths, monthKeyOf, monthRange, monthsBetween,
    growHistoryKeys, trimGrowHistory, growStartMonthKey, growNeedsStart,
} from 'core';
import type { GrowPlan, GrowMonthActuals, GrowMonthResult, GrowProjection, GrowLedgerRow, GrowHistoryMonth } from 'core';
import { useAuth } from '../context/AuthContext';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The signed-in person's Grow plan for the active organisation (stored on the server, shared with the phone app). */
export function useGrowPlan() {
    const { organizationId, user } = useAuth() as any;
    const query = useQuery({
        queryKey: ['grow-plan', organizationId, user?.id],
        enabled: !!organizationId,
        staleTime: 60_000,
        retry: false,
        queryFn: () => growService.get(),
    });
    return { plan: (query.data ?? null) as GrowPlan | null, isLoading: query.isPending && !!organizationId };
}

export interface GrowState {
    projection: GrowProjection;
    results: GrowMonthResult[];
    currentIndex: number;
    currentNetWorth: number;
    baseline: number;
    aheadBy: number;
    plannedToday: number;
    finished: boolean;
    /** The months before Month 1, read from the books (oldest first): the lead-up to the plan. */
    history: GrowHistoryMonth[];
    /** This calendar month's figures, also when the plan only begins later. */
    monthToDate: GrowMonthActuals | null;
}

/** Same maths as the phone app: one request for every elapsed month (plus the lead-up), graded against the plan. */
export function useGrowState(plan: GrowPlan | null) {
    const { organizationId } = useAuth();
    const thisMonth = monthKeyOf(new Date());

    const elapsed = useMemo(() => {
        if (!plan) return [] as string[];
        const last = monthsBetween(plan.startMonth, thisMonth) < 0
            ? addMonths(plan.startMonth, -1)
            : (monthsBetween(plan.goalMonth, thisMonth) > 0 ? plan.goalMonth : thisMonth);
        const lead = growHistoryKeys(plan);
        const from = lead.length ? addMonths(lead[0], -1) : addMonths(plan.startMonth, -1);
        const out: string[] = [];
        for (let k = from; monthsBetween(k, last) >= 0; k = addMonths(k, 1)) out.push(k);
        return out;
    }, [plan, thisMonth]);

    const query = useQuery({
        queryKey: ['grow-actuals', organizationId, elapsed.join(',')],
        enabled: !!plan && elapsed.length > 0,
        staleTime: 60_000,
        retry: false,
        queryFn: async () => {
            const byKey = await growService.actuals(elapsed);
            const byMonth: Record<string, GrowMonthActuals> = {};
            elapsed.forEach((k, i) => {
                if (!byKey[k]) return;
                byMonth[k] = summariseGrowMonth(byKey[k] as GrowLedgerRow[], i > 0 ? (byKey[elapsed[i - 1]] as GrowLedgerRow[] | undefined) ?? null : null);
            });
            return byMonth;
        },
    });

    const state: GrowState | null = useMemo(() => {
        if (!plan) return null;
        const actuals: Record<string, GrowMonthActuals> = query.data ?? {};
        const prevKey = addMonths(plan.startMonth, -1);
        const prevClosed = monthRange(prevKey).end < iso(new Date()) && actuals[prevKey];
        const baseline = prevClosed ? actuals[prevKey].netWorth : plan.startNetWorth;
        const projection = projectGrowPlan(plan, baseline);

        let prevNw = baseline;
        const results = projection.months.map((m) => {
            const a = actuals[m.key] ?? null;
            const r = gradeMonth(m, a, prevNw);
            if (a) prevNw = a.netWorth;
            return r;
        });
        const history = trimGrowHistory(growHistoryKeys(plan).filter((k) => actuals[k]).map((k) => ({ key: k, actuals: actuals[k] })));

        const idx = monthsBetween(plan.startMonth, monthKeyOf(new Date()));
        const currentIndex = Math.max(0, Math.min(results.length - 1, idx));
        const latest = [...results].reverse().find((r) => r.actuals);
        const currentNetWorth = latest?.actuals?.netWorth ?? actuals[prevKey]?.netWorth ?? plan.startNetWorth;

        let plannedToday = baseline;
        if (idx >= results.length) plannedToday = projection.months[projection.months.length - 1].targetNetWorth;
        else if (idx >= 0) {
            const m = projection.months[idx];
            const startNw = idx === 0 ? baseline : projection.months[idx - 1].targetNetWorth;
            plannedToday = startNw + (m.targetNetWorth - startNw) * (new Date().getDate() / monthRange(m.key).days);
        }
        return { projection, results, currentIndex, currentNetWorth, baseline, plannedToday, aheadBy: currentNetWorth - plannedToday, finished: idx >= results.length, history, monthToDate: actuals[monthKeyOf(new Date())] ?? null };
    }, [plan, query.data]);

    return { state, isLoading: query.isPending && query.isFetching && !!plan && elapsed.length > 0, isError: query.isError && !query.data, isFetching: query.isFetching, refetch: query.refetch };
}

/**
 * Which of the savings and investing rows should offer "Start": the ones nothing has gone into this month.
 * `monthKey` is the card they belong on; call `leaving` when one is followed, so the figures are read again on return.
 */
export function useGrowStart(plan: GrowPlan | null, monthToDate: GrowMonthActuals | null) {
    const { organizationId } = useAuth();
    const queryClient = useQueryClient();
    const thisMonth = monthKeyOf(new Date());
    const monthKey = plan ? growStartMonthKey(plan) : null;
    // Price movements only matter where the investment accounts moved at all, so most people make no extra request.
    const needsGains = !!monthKey && !!monthToDate?.moved && Math.round(monthToDate.moved.investment) !== 0;

    const gains = useQuery({
        queryKey: ['grow-gains', organizationId, thisMonth],
        enabled: needsGains,
        staleTime: 60_000,
        retry: false,
        queryFn: () => growService.marketGains(thisMonth),
    });
    // Until the gains are known the investing button waits; if they can't be read, the account movement stands as it is.
    const marketGains = !needsGains ? 0 : gains.data ?? (gains.isError ? 0 : undefined);

    const leaving = useCallback(() => {
        void queryClient.invalidateQueries({ queryKey: ['grow-actuals'], refetchType: 'none' });
        void queryClient.invalidateQueries({ queryKey: ['grow-gains'], refetchType: 'none' });
    }, [queryClient]);

    return {
        monthKey,
        savings: !!monthKey && growNeedsStart('savings', monthToDate),
        investment: !!monthKey && marketGains !== undefined && growNeedsStart('investment', monthToDate, marketGains),
        leaving,
    };
}

// ── "Something new": the blue dot on the Grow tab ──────────────────────────

const KEYS = ['income', 'expense', 'savings', 'investment', 'netWorth'] as const;
type Seen = GrowMonthActuals & { month: string };
export const growMoved = (a: number, b: number) => Math.round(a) !== Math.round(b);

function readSeen(key: string | null, month: string): GrowMonthActuals | null {
    if (!key) return null;
    try {
        const s: Seen | null = JSON.parse(localStorage.getItem(key) ?? 'null');
        if (!s || !KEYS.every((k) => Number.isFinite(s[k]))) return null;
        return s.month === month ? s : { income: 0, expense: 0, savings: 0, investment: 0, netWorth: s.netWorth };
    } catch { return null; }
}

/** The current month's figures plus whether they moved since Grow was last opened on this browser. */
export function useGrowSeen(now: GrowMonthActuals | null, viewing: boolean) {
    const { organizationId, user } = useAuth() as any;
    const key = user?.id && organizationId ? `grow-seen:${user.id}:${organizationId}` : null;
    const month = monthKeyOf(new Date());
    const [tick, setTick] = useState(0);
    const seen = useMemo(() => readSeen(key, month), [key, month, tick]); // eslint-disable-line react-hooks/exhaustive-deps

    // First ever sight: start from today's figures, so the next change shows.
    useEffect(() => {
        if (key && now && !localStorage.getItem(key)) { localStorage.setItem(key, JSON.stringify({ ...now, month })); setTick((t) => t + 1); }
    }, [key, month, now]);

    const hasNews = !!now && !!seen && KEYS.some((k) => growMoved(now[k], seen[k]));
    /** Call when the person has looked: remembers what is on screen. */
    const markSeen = useCallback(() => {
        if (key && now) { localStorage.setItem(key, JSON.stringify({ ...now, month })); setTick((t) => t + 1); }
    }, [key, now, month]);
    return { before: seen, hasNews: hasNews && !viewing, markSeen };
}
