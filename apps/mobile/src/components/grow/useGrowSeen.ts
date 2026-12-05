import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { monthKeyOf } from 'core';
import type { GrowMonthActuals } from 'core';
import { useAuth } from '../../context/AuthContext';
import { cacheStoreSync } from '../../platform/storage';
import { useGrowPlan, useGrowState } from './useGrow';

/**
 * What this month's Grow figures were the last time the person looked at them (kept on this phone). Home puts a dot on
 * the Grow toggle when they have moved since, and Grow counts the moved ones up from where they were.
 */
type Seen = GrowMonthActuals & { month: string };
const KEYS = ['income', 'expense', 'savings', 'investment', 'netWorth'] as const;

const useSeenKey = () => {
    const { user, organizationId } = useAuth();
    return user?.id && organizationId ? `grow-seen:${user.id}:${organizationId}` : null;
};

/** The remembered figures, restated for this month: in a new month the four targets start again at zero. */
function read(key: string | null, month: string): GrowMonthActuals | null {
    if (!key) return null;
    try {
        const s: Seen | null = JSON.parse(cacheStoreSync.getItem(key) ?? 'null');
        if (!s || !KEYS.every((k) => Number.isFinite(s[k]))) return null;
        return s.month === month ? s : { income: 0, expense: 0, savings: 0, investment: 0, netWorth: s.netWorth };
    } catch { return null; }
}

const write = (key: string, month: string, now: GrowMonthActuals) => cacheStoreSync.setItem(key, JSON.stringify({ ...now, month }));

export const moved = (a: number, b: number) => Math.round(a) !== Math.round(b);

/**
 * For the Grow screen: the figures as they stood on the last visit (fixed for this visit), while remembering
 * what is on screen now for the next one.
 */
export function useSinceLastVisit(now: GrowMonthActuals | null, enabled: boolean): GrowMonthActuals | null {
    const key = useSeenKey();
    const month = monthKeyOf(new Date());
    const [before, setBefore] = useState(() => ({ key, figures: read(key, month) }));
    if (before.key !== key) setBefore({ key, figures: read(key, month) });
    useEffect(() => {
        if (enabled && key && now) write(key, month, now);
    }, [enabled, key, month, now]);
    return enabled ? before.figures : null;
}

/** For Home: have this month's Grow figures moved since the person last opened Grow? */
export function useGrowNews(): boolean {
    const key = useSeenKey();
    const qc = useQueryClient();
    const { organizationId } = useAuth();
    const { plan } = useGrowPlan();
    const { state } = useGrowState(plan);
    const month = monthKeyOf(new Date());
    const now = state?.results.find((r) => r.plan.key === month)?.actuals ?? null;

    // Coming back to Home (say after sending money) looks again, if the figures have gone stale.
    useFocusEffect(useCallback(() => { void qc.refetchQueries({ queryKey: ['grow-actuals', organizationId], type: 'active', stale: true }); }, [qc, organizationId]));

    const seen = read(key, month);
    // Nothing remembered yet: start from today's figures, so the next change shows.
    useEffect(() => {
        if (key && now && !cacheStoreSync.getItem(key)) write(key, month, now);
    }, [key, month, now]);

    return !!now && !!seen && KEYS.some((k) => moved(now[k], seen[k]));
}
