import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, ChevronRight, Loader2 } from 'lucide-react';
import { CHECKLIST_ITEMS, ONBOARDING_TASKS, onboardingService, orderedChecklist, type BusinessAnswers, type BusinessStepsMap, type ChecklistKey, type OnboardingTaskKey } from 'core';
import { AnimatedCheckbox } from './AnimatedCheckbox';

const SOURCE_NAMES: Record<string, string> = {
    gmail: 'Gmail', whatsapp: 'WhatsApp Business', facebook: 'Facebook & Instagram', phone_app: 'MoneyWise phone app', wallet: 'MoneyWise wallet',
};

const kw = (n: number) => `K${Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

/** What each guided task did, from its saved step (TaskResult). */
function taskRecap(steps: BusinessStepsMap) {
    return (['task_books', 'task_paid', 'task_control'] as const).flatMap((k) => {
        const r = steps[k];
        const d = (r?.data || {}) as Record<string, unknown>;
        const task = d.task as OnboardingTaskKey | undefined;
        if (r?.state !== 'done' || !task || !ONBOARDING_TASKS[task]) return [];
        return [{ task, def: ONBOARDING_TASKS[task], items: Array.isArray(d.items) ? (d.items as string[]) : [], moneyIn: Number(d.moneyIn) || 0 }];
    });
}

/**
 * The end of business onboarding. Instead of confetti and an empty dashboard: what they did during setup (the guided
 * tasks), what's connected, how many transactions are already recorded, and the next three things to do (the same
 * order the dashboard's Getting Started card uses).
 */
export const FinishScreen: React.FC<{ businessName: string; answers: BusinessAnswers; industries: string[]; steps?: BusinessStepsMap }> = ({ businessName, answers, industries, steps = {} }) => {
    const recap = taskRecap(steps);
    const moneyIn = recap.reduce((n, r) => n + r.moneyIn, 0);
    const navigate = useNavigate();
    const [s, setS] = useState<{ connected: string[]; planned: string[]; transactionsRecorded: number; facts: Record<string, boolean> } | null>(null);

    useEffect(() => { onboardingService.getBusinessSummary().then(setS).catch(() => setS({ connected: [], planned: [], transactionsRecorded: 0, facts: {} })); }, []);

    const next = s ? orderedChecklist(answers, industries, s.facts as Partial<Record<ChecklistKey, boolean>>).filter((i) => !i.done).slice(0, 3) : [];
    const sources = s ? [...new Set([...s.connected, ...s.planned])] : [];

    return (
        <div className="mw-font-figtree flex min-h-[100dvh] items-center justify-center bg-[#F4F5F7] p-0 lg:p-8">
            <div className="w-full max-w-[640px] bg-white p-6 sm:p-10 lg:rounded-[28px] lg:shadow-[0_20px_60px_rgba(16,24,40,0.08)]">
                <div className="flex items-center gap-2"><img src="/logo-mark.svg" alt="" className="h-5 w-auto shrink-0" /><span className="text-[15px] font-bold text-gray-900">MoneyWise Pro</span></div>
                <h1 className="mt-8 text-[28px] font-bold leading-tight text-gray-900 sm:text-[32px]">{businessName} is set up</h1>
                <p className="mw-font-dmsans mt-2 text-[15px] text-gray-500">Here’s where you stand, and the best next steps.</p>

                {recap.length > 0 && (
                    <>
                        <p className="mt-8 text-[12px] font-semibold uppercase tracking-wide text-gray-400">What you did</p>
                        <div className="mt-3 space-y-2">
                            {recap.map((r) => (
                                <a key={r.task} href={r.def.href} className="flex items-start gap-3 rounded-[16px] border border-[#ECEDF1] p-4 hover:border-[#C4C8D2]">
                                    <AnimatedCheckbox checked round size={22} className="mt-0.5" />
                                    <span className="min-w-0 flex-1">
                                        <span className="block text-[15px] font-semibold text-gray-900">{r.def.title}</span>
                                        {r.items.slice(0, 2).map((line, i) => <span key={i} className="mw-font-dmsans block truncate text-[13px] text-gray-500">{line}</span>)}
                                    </span>
                                    <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-gray-400" />
                                </a>
                            ))}
                        </div>
                        {moneyIn > 0 && <p className="mw-font-dmsans mt-2 text-[13px] text-gray-500">{kw(moneyIn)} of income is already in your books.</p>}
                    </>
                )}

                {!s ? <p className="mt-8 flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p> : (
                    <>
                        <div className="mt-8 grid grid-cols-2 gap-3">
                            <div className="rounded-[20px] border border-[#ECEDF1] p-4">
                                <p className="text-2xl font-bold text-gray-900">{s.transactionsRecorded}</p>
                                <p className="mw-font-dmsans text-[13px] text-gray-500">transactions already recorded for you</p>
                            </div>
                            <div className="rounded-[20px] border border-[#ECEDF1] p-4">
                                <p className="text-2xl font-bold text-gray-900">{sources.length}</p>
                                <p className="mw-font-dmsans text-[13px] text-gray-500">{sources.length === 1 ? 'money source' : 'money sources'}: {sources.map((k) => SOURCE_NAMES[k] ?? k).join(', ') || '—'}</p>
                            </div>
                        </div>

                        <p className="mt-8 text-[12px] font-semibold uppercase tracking-wide text-gray-400">Do these next</p>
                        <div className="mt-3 space-y-2">
                            {next.map(({ key }) => {
                                const item = CHECKLIST_ITEMS[key];
                                return (
                                    <button key={key} type="button" onClick={() => navigate(item.href)}
                                        className="flex w-full items-center gap-3 rounded-[16px] bg-[#F7F8FA] p-4 text-left hover:bg-[#EFF0F4]">
                                        <span className="h-5 w-5 shrink-0 rounded-full border-2 border-gray-300" />
                                        <span className="min-w-0 flex-1">
                                            <span className="block text-[15px] font-semibold text-gray-900">{item.title}</span>
                                            <span className="mw-font-dmsans block text-[13px] text-gray-500">{item.body}</span>
                                        </span>
                                        <ChevronRight className="h-4 w-4 text-gray-400" />
                                    </button>
                                );
                            })}
                            {next.length === 0 && <p className="flex items-center gap-2 text-sm text-gray-600"><Check className="h-4 w-4 text-green-600" /> You’ve done the essentials.</p>}
                        </div>
                        <p className="mw-font-dmsans mt-3 text-[13px] text-gray-400">These stay on your dashboard under Getting Started until they’re done.</p>
                    </>
                )}

                <button type="button" onClick={() => navigate('/', { replace: true })}
                    className="mt-8 w-full rounded-full bg-black py-3.5 text-[15px] font-medium text-white hover:bg-gray-800">
                    Go to my dashboard
                </button>
            </div>
        </div>
    );
};
