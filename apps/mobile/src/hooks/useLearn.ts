import { useCallback, useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { apiJson, canAuthoriseRequisition, isRequestorRole, momoCaptureService, onboardingService } from 'core';
import { useAuth } from '../context/AuthContext';
import { usePersonalAccount } from './usePersonalAccount';
import { useBillsStatus } from '../components/bills/shared';
import { AUTO_CATEGORIZE_FROM } from '../components/home/insights/ToDoSlide';
import { MOMO_CAPTURES_KEY } from '../lib/momoCapture';
import { learn, useLearnState } from '../lib/learn';
import { lessonById, lessonsFor, offerFor, type LearnFacts, type LessonCtx, type LearnRole } from '../lib/lessons';
import { goTo, tour } from '../lib/tour';
import { track } from '../lib/analytics';

/** Offers are for people who are new, and who joined after there was anything to offer. Everyone has the Learn page. */
const NEW_FOR_DAYS = 45;
const FROM = Date.parse('2026-12-31T00:00:00+02:00');

interface Progress { accountType: 'PERSONAL' | 'BUSINESS'; accountAgeDays: number; facts: LearnFacts }

export function useLearn(refetchMs: number | false = false) {
    const { organizationId, userRole, session } = useAuth();
    const { isPersonal } = usePersonalAccount();
    const router = useRouter();
    const qc = useQueryClient();
    const userId = session?.user?.id ?? '';
    useEffect(() => { if (userId && organizationId) learn.open(`${userId}:${organizationId}`); }, [userId, organizationId]);
    const saved = useLearnState();

    const on = !!organizationId && !!session;
    const progress = useQuery<Progress>({
        queryKey: ['walkthrough', organizationId], queryFn: () => apiJson('/onboarding/walkthrough'),
        enabled: on, staleTime: 15_000, refetchInterval: refetchMs, refetchIntervalInBackground: false, retry: false,
    });
    const captures = useQuery({ queryKey: [...MOMO_CAPTURES_KEY, 'PENDING'], queryFn: () => momoCaptureService.list('PENDING'), enabled: on && isPersonal, retry: false, staleTime: 30_000 });
    const wallet = useQuery({ queryKey: ['wallet-status', organizationId], queryFn: () => onboardingService.getWalletStatus(), enabled: on && isPersonal, retry: false });
    const bills = useBillsStatus().data;

    const role: LearnRole = isPersonal ? 'personal' : isRequestorRole(userRole) ? 'requester' : userRole === 'ADMIN' ? 'owner' : canAuthoriseRequisition(userRole) ? 'approver' : 'requester';
    const n = isPersonal && Array.isArray(captures.data) ? captures.data.length : 0;
    const ctx: LessonCtx = useMemo(() => ({
        role, captures: n, sortRoute: n === 0 ? null : n > AUTO_CATEGORIZE_FROM ? '/momo-auto-categorize' : '/momo-confirm', sortedBefore: learn.didSortAtSignUp(userId),
        walletActive: !!(wallet.data as any)?.activated, bills: !!(bills?.available || bills?.needsWallet),
    }), [role, n, userId, wallet.data, bills?.available, bills?.needsWallet]);

    const facts = progress.data?.facts;
    // The login's own age, so someone joining an old workspace is new too, and an old hand starting a workspace isn't.
    const joined = session?.user?.created_at ? Date.parse(session.user.created_at) : 0;
    const isNew = joined >= FROM && Date.now() - joined <= NEW_FOR_DAYS * 86_400_000;

    const isDone = useCallback((id: string) => saved.done.includes(id) || !!(facts && lessonById(id)?.done?.(facts)), [saved.done, facts]);

    const go = useCallback((route: string) => goTo(router, route), [router]);

    const start = useCallback((id: string) => {
        const lesson = lessonById(id);
        const steps = lesson?.steps(ctx) ?? [];
        if (!lesson || steps.length === 0) return;
        track('lesson_started', { lesson: id, steps: steps.length });
        // Taken from the Learn page is taken: the page it is about doesn't offer it again.
        for (const p of ['home', 'grow', 'wallet', 'reporting', 'menu', 'bi'] as const) if (offerFor(p, ctx)?.lesson === id) learn.answer(p, true);
        go(steps[0].route);
        tour.start({ id, title: lesson.title, steps });
    }, [ctx, go]);

    const reload = useCallback(() => { void qc.invalidateQueries({ queryKey: ['walkthrough', organizationId] }); }, [qc, organizationId]);

    return {
        ctx, lessons: useMemo(() => lessonsFor(ctx), [ctx]), saved, facts, isNew, isDone, start, go, reload,
        /** Everything the first lesson depends on has arrived. */
        ready: progress.isSuccess && (!isPersonal || captures.isFetched),
    };
}
