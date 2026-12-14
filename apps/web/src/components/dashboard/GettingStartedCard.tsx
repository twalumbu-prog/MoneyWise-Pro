import React, { useEffect, useMemo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Check, ChevronRight, Zap } from 'lucide-react';
import { CHECKLIST_ITEMS, answersFromSteps, onboardingService, orderedChecklist, type ChecklistKey } from 'core';
import { trackChecklistItemCompleted } from '../../lib/onboardingAnalytics';

/**
 * Getting Started (business dashboard). Each item ticks itself when the real thing happens — a payment lands, a schedule
 * exists, a teammate joins — never when a button is tapped. Three at a time, ordered by what the business told us in
 * onboarding (goals, pain points, industry). Beside it, the automation score: last 30 days' money movement recorded
 * without typing. Hidden once everything is done.
 */
export const GettingStartedCard: React.FC = () => {
    const q = useQuery({ queryKey: ['onboarding', 'getting-started'], queryFn: () => onboardingService.getGettingStarted(), staleTime: 60_000, retry: false });
    const data = q.data;

    const list = useMemo(() => {
        if (!data?.show || !data.facts) return [];
        return orderedChecklist(answersFromSteps(data.steps || {}), data.industries || [], data.facts as Partial<Record<ChecklistKey, boolean>>);
    }, [data]);

    // Report items that became done since this browser last looked.
    const seen = useRef(false);
    useEffect(() => {
        if (!data?.show || seen.current) return;
        seen.current = true;
        try {
            const key = 'mw.gettingStarted.done';
            const before = new Set<string>(JSON.parse(localStorage.getItem(key) || '[]'));
            const now = list.filter((i) => i.done).map((i) => i.key);
            for (const k of now) if (!before.has(k) && before.size > 0) trackChecklistItemCompleted(k);
            localStorage.setItem(key, JSON.stringify(now));
            // activation_reached is sent once by the server (businessOnboarding/activation.ts), not from here.
        } catch { /* storage blocked */ }
    }, [data, list]);

    if (!data?.show || list.length === 0) return null;
    const doneCount = list.filter((i) => i.done).length;
    if (doneCount === list.length) return null;
    const next = list.filter((i) => !i.done).slice(0, 3);
    const pct = Math.round((doneCount / list.length) * 100);
    const score = data.automation?.score;
    const r = 18, c = 2 * Math.PI * r;

    return (
        <div className="mb-4 rounded-[20px] border border-gray-200 bg-white p-4 md:p-5">
            <div className="flex flex-wrap items-center gap-4">
                <svg width="48" height="48" viewBox="0 0 48 48" aria-label={`${pct}% set up`} role="img" className="shrink-0">
                    <circle cx="24" cy="24" r={r} fill="none" stroke="#EEF0F3" strokeWidth="5" />
                    <circle cx="24" cy="24" r={r} fill="none" stroke="#111" strokeWidth="5" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} transform="rotate(-90 24 24)" />
                    <text x="24" y="28" textAnchor="middle" fontSize="11" fontWeight="700" fill="#111">{pct}%</text>
                </svg>
                <div className="min-w-0 flex-1">
                    <h2 className="text-base font-bold text-gray-900">Getting started</h2>
                    <p className="text-sm text-gray-500">{doneCount} of {list.length} done. Each one ticks itself when it really happens.</p>
                </div>
                {score !== null && score !== undefined && (
                    <div className="flex items-center gap-2 rounded-2xl bg-gray-50 px-3 py-2" title="Share of the last 30 days’ transactions recorded without typing">
                        <Zap className="h-4 w-4 text-gray-900" />
                        <div>
                            <p className="text-sm font-bold text-gray-900">{score}% automatic</p>
                            <p className="text-[11px] text-gray-500">{data.automation!.captured} of {data.automation!.total} in 30 days</p>
                        </div>
                    </div>
                )}
            </div>
            <div className="mt-4 grid gap-2 md:grid-cols-3">
                {next.map(({ key }) => {
                    const item = CHECKLIST_ITEMS[key];
                    const external = item.href.startsWith('http');
                    const inner = (
                        <>
                            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 border-gray-300" />
                            <span className="min-w-0 flex-1">
                                <span className="block text-sm font-semibold text-gray-900">{item.title}</span>
                                <span className="mt-0.5 block text-xs leading-4 text-gray-500">{item.body}</span>
                                <span className="mt-2 inline-flex items-center gap-0.5 text-xs font-semibold text-gray-900">{item.cta} <ChevronRight className="h-3.5 w-3.5" /></span>
                            </span>
                        </>
                    );
                    return external
                        ? <a key={key} href={item.href} target="_blank" rel="noreferrer" className="flex gap-3 rounded-2xl bg-gray-50 p-3 hover:bg-gray-100">{inner}</a>
                        : <Link key={key} to={item.href} className="flex gap-3 rounded-2xl bg-gray-50 p-3 hover:bg-gray-100">{inner}</Link>;
                })}
            </div>
            {doneCount > 0 && (
                <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
                    {list.filter((i) => i.done).slice(0, 4).map((i) => (
                        <span key={i.key} className="inline-flex items-center gap-1"><Check className="h-3 w-3 text-green-600" /> {CHECKLIST_ITEMS[i.key].title}</span>
                    ))}
                </p>
            )}
        </div>
    );
};
