import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { animate } from 'framer-motion';
import { Check, ChevronLeft, ChevronRight, Clock3, Smartphone, TrendingDown, TrendingUp, X, CalendarClock } from 'lucide-react';
import { GROW_TARGET_KEYS, isGrowStartKey, monthKeyOf, monthLabelWithYear, monthName, monthsBetween } from 'core';
import type { GrowMonthActuals, GrowMonthResult, GrowMonthStatus, GrowStartKey, GrowTargetStatus } from 'core';
import { useGrowPlan, useGrowState, useGrowStart, growMoved } from '../../hooks/useGrow';
import { usePersonalAccount } from '../../hooks/usePersonalAccount';
import { GrowChart } from './GrowChart';
import { EarlierNetWorth } from '../smartImport/HistoricalFigures';
import { GROW_COLORS, MONTH_STATUS_META, TARGET_META, formatK } from './growUi';


/** Where the Start buttons lead. */
const START_ROUTES: Record<GrowStartKey, string> = { savings: '/savings?tab=GOAL', investment: '/invest' };

/** A figure that counts up from where it stood on the last visit (and is plain text if it hasn't moved). */
const Amount: React.FC<{ value: number; from?: number; className?: string }> = ({ value, from, className }) => {
    const ref = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        if (from === undefined || !growMoved(from, value) || !ref.current) return;
        const c = animate(from, value, { delay: 0.5, duration: 1.1, ease: [0.22, 1, 0.36, 1], onUpdate: (v) => { if (ref.current) ref.current.textContent = formatK(v); } });
        return () => c.stop();
    }, [from, value]);
    return <span ref={ref} className={`tabular-nums ${className ?? ''}`}>{formatK(from !== undefined && growMoved(from, value) ? from : value)}</span>;
};

const StatusPill: React.FC<{ status: GrowMonthStatus; metCount: number }> = ({ status, metCount }) => {
    const base = MONTH_STATUS_META[status];
    const meta = status === 'ON_TRACK' && metCount === 4 ? { ...base, label: 'Completed' } : base;
    const Icon = status === 'ON_TRACK' ? Check : status === 'OFF_TRACK' ? X : status === 'IN_PROGRESS' ? Clock3 : CalendarClock;
    return <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium" style={{ background: meta.bg, color: meta.fg }}><Icon size={12} strokeWidth={2.5} />{meta.label}</span>;
};

const TargetTick: React.FC<{ status: GrowTargetStatus }> = ({ status }) => status === 'met'
    ? <span className="flex h-[15px] w-[15px] items-center justify-center rounded-full" style={{ background: GROW_COLORS.blue }}><Check size={9} color="#fff" strokeWidth={3} /></span>
    : status === 'missed'
        ? <span className="flex h-[15px] w-[15px] items-center justify-center rounded-full" style={{ background: GROW_COLORS.dangerInk }}><X size={9} color="#fff" strokeWidth={3} /></span>
        : <span className="h-[15px] w-[15px] rounded-full border-[1.5px] border-[#A1A1AA]" />;

const Stat: React.FC<{ label: string; value: React.ReactNode; hint?: string; tone?: 'good' | 'bad' }> = ({ label, value, hint, tone }) => (
    <div className="rounded-2xl border border-[#E5E7EB] bg-white p-3.5">
        <p className="text-[10px] font-medium uppercase tracking-wider text-[#52525B]">{label}</p>
        <p className={`mt-1 text-lg font-bold tabular-nums ${tone === 'good' ? 'text-[#15803D]' : tone === 'bad' ? 'text-[#DC2626]' : 'text-gray-900'}`}>{value}</p>
        {hint && <p className="mt-0.5 text-[11px] text-gray-500">{hint}</p>}
    </div>
);

/** The Grow tab of Home: the big chart takes two thirds, the analytics sit in a thinner column to its right. */
export const GrowView: React.FC<{ before?: GrowMonthActuals | null }> = ({ before }) => {
    const { isPersonal } = usePersonalAccount();
    const { plan, isLoading: planLoading } = useGrowPlan();
    const { state, isLoading, isError, isFetching, refetch } = useGrowState(plan);
    const start = useGrowStart(plan, state?.monthToDate ?? null);
    const navigate = useNavigate();
    const [selected, setSelected] = useState<number | null>(null);
    const sel = selected ?? state?.currentIndex ?? 0;

    const boxRef = useRef<HTMLDivElement>(null);
    const [box, setBox] = useState({ w: 0, h: 0 });
    useLayoutEffect(() => {
        const el = boxRef.current;
        if (!el) return;
        const measure = () => { const r = el.getBoundingClientRect(); setBox((b) => (b.w === Math.round(r.width) && b.h === Math.round(r.height) ? b : { w: Math.round(r.width), h: Math.round(r.height) })); };
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        measure();
        return () => ro.disconnect();
    });

    const thisMonth = monthKeyOf(new Date());
    const labels = TARGET_META;
    const goalText = useMemo(() => {
        if (!state || !plan) return '';
        const goal = state.projection.goal;
        const left = Math.max(0, monthsBetween(thisMonth, plan.goalMonth));
        return goal - state.currentNetWorth <= 0 ? `Goal ${formatK(goal)} reached` : `${formatK(goal)} by ${monthLabelWithYear(plan.goalMonth)} · ${left === 0 ? 'final month' : `${left} mo to go`}`;
    }, [state, plan, thisMonth]);

    // Everything below is derived once per state: lead-up and plan-to-date figures for the stat tiles.
    const stats = useMemo(() => {
        if (!state || !plan) return null;
        const graded = state.results.filter((r) => r.actuals && r.status !== 'IN_PROGRESS' && r.status !== 'UPCOMING');
        const onTrack = graded.filter((r) => r.status === 'ON_TRACK').length;
        const cur = state.results[state.currentIndex];
        const a = cur?.actuals;
        const saved = a ? a.savings + a.investment : 0;
        const rate = a && a.income > 0 ? Math.round((saved / a.income) * 100) : null;
        const hist = state.history;
        const leadGrowth = hist.length > 1 ? hist[hist.length - 1].actuals.netWorth - hist[0].actuals.netWorth : null;
        const leadAvg = leadGrowth != null ? leadGrowth / (hist.length - 1) : null;
        const sinceStart = state.currentNetWorth - state.baseline;
        const monthsLeft = Math.max(0, monthsBetween(thisMonth, plan.goalMonth));
        const needPerMonth = monthsLeft > 0 ? Math.max(0, (state.projection.goal - state.currentNetWorth) / monthsLeft) : null;
        return { graded: graded.length, onTrack, rate, leadAvg, leadMonths: hist.length, sinceStart, needPerMonth, monthsLeft };
    }, [state, plan, thisMonth]);

    if (planLoading) return <div className="flex h-72 items-center justify-center text-sm text-gray-400">Loading Grow…</div>;

    if (!plan) {
        return (
            <div className="mx-auto flex max-w-xl flex-col items-center py-16 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#F0F7FF] text-[#006AFF]"><Smartphone size={26} /></span>
                <h2 className="mt-5 text-2xl font-bold text-gray-900">{isPersonal ? 'Grow your net worth' : 'Grow your business'}</h2>
                <p className="mt-2 text-sm leading-relaxed text-gray-500">
                    Set your income, spending, saving and investing targets and Grow plots your path month by month. Create your plan in the MoneyWise app;
                    it shows here as soon as it's saved, together with how you did in the months before.
                </p>
            </div>
        );
    }

    if (isLoading || !state) return <div className="flex h-72 items-center justify-center text-sm text-gray-400">Reading your books…</div>;

    const r: GrowMonthResult = state.results[Math.min(sel, state.results.length - 1)];
    const running = r.status === 'IN_PROGRESS';
    const nowActuals = state.results.find((x) => x.plan.key === thisMonth)?.actuals ?? null;
    const heroFrom = before && nowActuals && growMoved(before.netWorth, state.currentNetWorth) ? before.netWorth : undefined;
    const monthFrom = r.plan.key === thisMonth ? before : undefined;
    const grownBefore = monthFrom && r.actuals ? r.grown - (r.actuals.netWorth - monthFrom.netWorth) : undefined;
    const ahead = state.aheadBy >= -0.5;

    const header = (
        <div>
            <p className="text-sm text-black">Current Net Worth</p>
            <div className="flex items-center gap-2">
                <Amount value={state.currentNetWorth} from={heroFrom} className="font-advercase text-[32px] leading-tight text-black" />
                {isFetching && <span className="h-3 w-3 animate-spin rounded-full border-2 border-gray-300 border-t-transparent" />}
            </div>
            <p className="text-[11px] font-medium text-gray-500">{goalText}</p>
        </div>
    );

    return (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {/* Chart: two thirds */}
            <div className="relative min-h-[460px] lg:col-span-2">
                <div className="absolute inset-0 flex flex-col overflow-hidden rounded-[20px] border border-[#E8EEF8] bg-white">
                    {isError && (
                        <button type="button" onClick={() => refetch()} className="m-3 rounded-xl bg-[#FFF7ED] px-3 py-1.5 text-left text-xs font-medium text-[#9A3412]">
                            Offline — showing your plan only. Click to retry.
                        </button>
                    )}
                    <div ref={boxRef} className="min-h-0 flex-1">
                        {box.w > 0 && box.h > 0 && (
                            <GrowChart
                                width={box.w} height={box.h}
                                projection={state.projection} results={state.results} history={state.history}
                                baseline={state.baseline} selected={sel} onSelect={setSelected} header={header}
                            />
                        )}
                    </div>
                    <div className="flex items-center justify-center gap-5 pb-3 text-[9px] font-bold tracking-wide text-[#404040]">
                        {([['ON TRACK', GROW_COLORS.successBg, GROW_COLORS.success], ['OFF TRACK', GROW_COLORS.dangerBg, GROW_COLORS.danger], ['PLAN', GROW_COLORS.planBg, GROW_COLORS.planInk]] as const).map(([l, bg, bd]) => (
                            <span key={l} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full border-[1.5px]" style={{ background: bg, borderColor: bd }} />{l}</span>
                        ))}
                    </div>
                </div>
            </div>

            {/* Analytics: the thinner third */}
            <div className="flex flex-col gap-4">
                <div className="-mt-4 empty:hidden"><EarlierNetWorth /></div>
                <section className="rounded-[20px] border border-[#E8EEF8] bg-white p-4">
                    <div className="mb-3 flex items-center gap-2">
                        <span className="h-3 w-3 rounded-full border-2" style={{ background: r.status === 'OFF_TRACK' ? GROW_COLORS.dangerBg : r.status === 'UPCOMING' ? GROW_COLORS.planBg : GROW_COLORS.successBg, borderColor: r.status === 'OFF_TRACK' ? GROW_COLORS.danger : r.status === 'UPCOMING' ? GROW_COLORS.planInk : GROW_COLORS.success }} />
                        <h3 className="flex-1 truncate text-[15px] font-bold text-black">{monthName(r.plan.key)}</h3>
                        {!running && <StatusPill status={r.status} metCount={r.metCount} />}
                        <div className="flex items-center">
                            <button type="button" aria-label="Previous month" disabled={sel <= 0} onClick={() => setSelected(sel - 1)} className="rounded-md p-1 text-gray-500 hover:bg-gray-100 disabled:opacity-30"><ChevronLeft size={16} /></button>
                            <button type="button" aria-label="Next month" disabled={sel >= state.results.length - 1} onClick={() => setSelected(sel + 1)} className="rounded-md p-1 text-gray-500 hover:bg-gray-100 disabled:opacity-30"><ChevronRight size={16} /></button>
                        </div>
                    </div>
                    <div className="flex items-center justify-between text-[9px] font-medium tracking-[0.6px] text-[#52525B]">
                        <span>NET WORTH GROWN</span>
                        <span>{r.actuals ? <Amount value={r.grown} from={grownBefore} /> : '—'} / {formatK(r.plan.targetGrowth)}</span>
                    </div>
                    <div className="mt-1 h-1 overflow-hidden rounded bg-[#E5E5E5]"><div className="h-1 rounded transition-[width] duration-500" style={{ width: `${Math.round(r.progress * 100)}%`, background: GROW_COLORS.barSoft }} /></div>
                    <div className="mt-3 rounded-[14px] border border-[#E5E7EB] px-2.5">
                        {GROW_TARGET_KEYS.map((k, i) => {
                            const actual = r.actuals?.[k];
                            const status = r.targetStatus[k];
                            const canStart = r.plan.key === start.monthKey && isGrowStartKey(k) && start[k];
                            return (
                                <div key={k} className={`flex h-[34px] items-center gap-2 ${i > 0 ? 'border-t border-[#F1F1F3]' : ''}`}>
                                    <span className="w-6 text-center text-[18px]">{labels[k].emoji}</span>
                                    <span className="flex-1 text-[12.5px] text-gray-900">{isPersonal || k !== 'income' ? labels[k].short : 'Sales'}</span>
                                    {canStart && isGrowStartKey(k) && (
                                        <button type="button" aria-label={k === 'savings' ? 'Start saving' : 'Start investing'}
                                            onClick={() => { start.leaving(); navigate(START_ROUTES[k]); }}
                                            className="inline-flex h-[22px] items-center gap-0.5 rounded-full bg-[#18181B] pl-2.5 pr-1.5 text-[11px] font-bold text-white transition hover:bg-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#006AFF]">
                                            Start<ChevronRight size={11} strokeWidth={3} />
                                        </button>
                                    )}
                                    <span className={`flex items-center whitespace-nowrap rounded-full px-1.5 py-0.5 ${status === 'missed' ? 'bg-[#FEF2F2]' : ''}`}>
                                        <span className="text-xs font-bold text-gray-900">{actual == null ? '—' : <Amount value={actual} from={monthFrom?.[k]} />}</span>
                                        <span className="text-[10px] text-gray-500"> / {formatK(r.plan.targets[k])}</span>
                                    </span>
                                    <span className="flex w-5 justify-center">{!running && <TargetTick status={status} />}</span>
                                </div>
                            );
                        })}
                    </div>
                </section>

                {stats && (
                    <div className="grid grid-cols-2 gap-3">
                        <Stat label="Against plan" tone={ahead ? 'good' : 'bad'}
                            value={<span className="inline-flex items-center gap-1">{ahead ? <TrendingUp size={15} /> : <TrendingDown size={15} />}{Math.abs(state.aheadBy) < 1 ? 'On plan' : formatK(Math.abs(state.aheadBy))}</span>}
                            hint={Math.abs(state.aheadBy) < 1 ? 'Right where you planned' : ahead ? 'ahead of plan today' : 'behind plan today'} />
                        <Stat label="Months on track" value={stats.graded ? `${stats.onTrack} / ${stats.graded}` : '—'} hint={stats.graded ? 'finished months' : 'none finished yet'} />
                        <Stat label="Saved + invested" value={stats.rate == null ? '—' : `${stats.rate}%`} hint={`of this month's ${isPersonal ? 'income' : 'sales'}`} />
                        <Stat label="Grown since start" value={formatK(stats.sinceStart)} hint={`since ${monthLabelWithYear(plan.startMonth)}`} tone={stats.sinceStart >= 0 ? 'good' : 'bad'} />
                        <Stat label="Needed per month" value={stats.needPerMonth == null ? '—' : formatK(stats.needPerMonth)} hint={stats.monthsLeft ? `to reach the goal in ${stats.monthsLeft} mo` : 'final month'} />
                        <Stat label="Before the plan" value={stats.leadAvg == null ? '—' : `${stats.leadAvg >= 0 ? '+' : ''}${formatK(stats.leadAvg)}`} tone={stats.leadAvg == null ? undefined : stats.leadAvg >= 0 ? 'good' : 'bad'}
                            hint={stats.leadAvg == null ? 'no earlier books' : `a month, over ${stats.leadMonths} months before`} />
                    </div>
                )}
            </div>
        </div>
    );
};
