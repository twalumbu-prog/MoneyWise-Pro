import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { CHECKLIST_ITEMS, answersFromSteps, apiJson, onboardingService, orderedChecklist, type ChecklistKey } from 'core';
import { LogoBlocks } from './LogoBlocks';
import { GettingStartedCard } from './GettingStartedCard';
import { useAchievements } from '../../context/AchievementsContext';
import { GetAppDialog } from './GetAppDialog';
import { Skeleton } from '../Skeleton';
import { trackChecklistItemCompleted } from '../../lib/onboardingAnalytics';
import { ShellFooterContext } from '../onboarding/ui';
import { StepSources, StepTeam } from '../onboarding/v2/ActionSteps';
import { StepRecurring, StepStoreShare } from '../onboarding/v2/StartSteps';

/**
 * The big swipeable card at the top of the business Home page: one thing the business hasn't done yet per card. A card
 * leaves once the thing has really happened. Cards that have an onboarding step open it right here; the rest start a
 * guided tour that shows where and how it's done. It takes two thirds of the row, with the Getting Started card in the other third.
 */

type Setup = 'connect_source' | 'regular_bills' | 'invite_team' | 'share_link';
const SETUP_TITLE: Record<Setup, string> = {
    connect_source: 'Connect your money sources', regular_bills: 'Add your regular bills',
    invite_team: 'Invite your team', share_link: 'Share your store',
};
const isSetup = (k: ChecklistKey): k is Setup => k in SETUP_TITLE;

const ART: Partial<Record<ChecklistKey, string>> = {
    connect_source: 'track', first_payment: 'deposit', send_invoice: 'learn', share_link: 'friends', fund_wallet: 'deposit',
    pay_out: 'save', reconcile: 'learn', regular_bills: 'calendar', run_payroll: 'calendar', cash_expense: 'track',
    cash_sale: 'save', phone_capture: 'track', invite_team: 'friends', campaign: 'invest',
};

const AUTO_MS = 7000;

/** The card for Gmail and Meta: not a checklist item, so it has its own key and stays until both are connected. */
type CardKey = ChecklistKey | 'channels';
const CHANNELS = { title: 'Connect Gmail, WhatsApp and Meta', body: 'Bank alerts, receipts, customer orders and payment chats get recorded for you.' };
type Connections = { gmail?: unknown; messaging?: { whatsapp?: unknown; facebook?: unknown; instagram?: unknown } };
const titleOf = (k: CardKey) => (k === 'channels' ? CHANNELS.title : CHECKLIST_ITEMS[k].title);

export const FeatureCarousel: React.FC<{ businessName: string }> = ({ businessName }) => {
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const q = useQuery({ queryKey: ['onboarding', 'getting-started'], queryFn: () => onboardingService.getGettingStarted(), staleTime: 60_000, retry: false });
    const data = q.data;

    const answers = useMemo(() => answersFromSteps(data?.steps || {}), [data]);
    const list = useMemo(() => (data?.show && data.facts
        ? orderedChecklist(answers, data.industries || [], data.facts as Partial<Record<ChecklistKey, boolean>>)
        : []), [data, answers]);
    const connections = useQuery({ queryKey: ['integrations', 'overview', 'home'], queryFn: () => apiJson<Connections>('/integrations/overview'), staleTime: 60_000, retry: false });
    const m = connections.data?.messaging;
    const showChannels = !!connections.data && !(connections.data.gmail && (m?.whatsapp || m?.facebook || m?.instagram));
    const todo = list.filter((i) => !i.done);
    // The Gmail and Meta card leads, and stands in for the general "connect your money sources" card (same dialog).
    const cards: CardKey[] = [
        ...(showChannels ? ['channels' as const] : []),
        ...todo.map((i) => i.key).filter((k) => !(showChannels && k === 'connect_source')),
    ];

    // Report items that became done since this browser last looked.
    const reported = useRef(false);
    useEffect(() => {
        if (!data?.show || reported.current) return;
        reported.current = true;
        try {
            const key = 'mw.gettingStarted.done';
            const before = new Set<string>(JSON.parse(localStorage.getItem(key) || '[]'));
            const now = list.filter((i) => i.done).map((i) => i.key);
            for (const k of now) if (!before.has(k) && before.size > 0) trackChecklistItemCompleted(k);
            localStorage.setItem(key, JSON.stringify(now));
        } catch { /* storage blocked */ }
    }, [data, list]);

    const track = useRef<HTMLDivElement>(null);
    const [index, setIndex] = useState(0);
    const [paused, setPaused] = useState(false);
    const [setup, setSetup] = useState<Setup | null>(null);
    const [getApp, setGetApp] = useState(false);

    const goTo = useCallback((i: number) => {
        const el = track.current;
        if (!el || !cards.length) return;
        const next = (i + cards.length) % cards.length;
        el.scrollTo({ left: next * el.clientWidth, behavior: 'smooth' });
    }, [cards.length]);

    useEffect(() => {
        if (paused || setup || cards.length < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const t = window.setTimeout(() => goTo(index + 1), AUTO_MS);
        return () => window.clearTimeout(t);
    }, [index, paused, setup, cards.length, goTo]);

    const close = () => {
        setSetup(null);
        void queryClient.invalidateQueries({ queryKey: ['onboarding', 'getting-started'] });
        void queryClient.invalidateQueries({ queryKey: ['integrations', 'overview', 'home'] });
    };

    // Teach rather than jump: a task with a guided tour is walked through from here, on the screens it is really done on.
    const { startGuide, hasGuide } = useAchievements();
    const open = (k: ChecklistKey) => {
        if (isSetup(k)) { setSetup(k); return; }
        // Auto-capture is switched on in the phone app, so this task always opens the app pop-up (download it, or where to turn it on).
        if (k === 'phone_capture') { setGetApp(true); return; }
        if (hasGuide(k)) { startGuide(k); return; }
        const href = k === 'reconcile' ? '/cashbook?reconcile=1' : k === 'send_invoice' ? '/sales/new?mode=credit' : CHECKLIST_ITEMS[k].href;
        navigate(href);
    };

    // Both answers decide the layout (how many cards, and whether Getting Started sits beside them), so nothing is drawn until
    // both are in: placeholders hold the space instead of one card appearing wide and then being pushed narrower.
    const loading = q.isPending || connections.isPending;
    // A business that had no cards last time gets no placeholder either, so the page doesn't jump the other way.
    const [hadCards] = useState(() => { try { return localStorage.getItem('mw.home.featureCards') !== '0'; } catch { return true; } });
    useEffect(() => {
        if (loading) return;
        try { localStorage.setItem('mw.home.featureCards', cards.length ? '1' : '0'); } catch { /* storage blocked */ }
    }, [loading, cards.length]);

    return (
        <>
            {loading && hadCards && <FeatureSkeleton />}
            {!loading && cards.length > 0 && (
                <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
                <section
                    aria-roledescription="carousel"
                    aria-label="Things you can do in MoneyWise"
                    className={`group/feature relative min-w-0 ${todo.length ? 'lg:col-span-2' : 'lg:col-span-3'}`}
                    onMouseEnter={() => setPaused(true)}
                    onMouseLeave={() => setPaused(false)}
                    onFocus={() => setPaused(true)}
                    onBlur={() => setPaused(false)}
                >
                    <div
                        ref={track}
                        onScroll={(e) => setIndex(Math.round(e.currentTarget.scrollLeft / Math.max(1, e.currentTarget.clientWidth)))}
                        className="flex h-full min-h-[232px] snap-x snap-mandatory overflow-x-auto rounded-[20px] bg-gradient-to-r from-[#001533] to-[#003580] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                    >
                        {cards.map((k, i) => {
                            const item = k === 'channels' ? CHANNELS : CHECKLIST_ITEMS[k];
                            return (
                                <div
                                    key={k}
                                    aria-roledescription="slide"
                                    aria-label={`${i + 1} of ${cards.length}`}
                                    className="flex w-full shrink-0 snap-center items-center gap-6 px-6 pb-11 pt-7 md:px-14"
                                >
                                    <div className="min-w-0 flex-1">
                                        <h2 className="font-advercase text-xl font-normal leading-tight text-white md:text-[26px]">{item.title}</h2>
                                        <p className="mt-2 max-w-xl text-sm leading-relaxed text-slate-200/80 md:text-[15px]">{item.body}</p>
                                        <button type="button" tabIndex={i === index ? 0 : -1} onClick={() => (k === 'channels' ? setSetup('connect_source') : open(k))}
                                            className="mt-5 inline-flex items-center gap-2 rounded-md bg-white px-5 py-2.5 text-sm font-bold text-[#041E49] hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white/40">
                                            {k === 'phone_capture' ? (data?.hasPhoneApp ? 'Turn it on' : 'Get the app') : k === 'channels' || isSetup(k) || hasGuide(k) ? 'Get started' : CHECKLIST_ITEMS[k].cta} <ArrowRight className="h-4 w-4" />
                                        </button>
                                    </div>
                                    {k === 'channels' ? (
                                        <LogoBlocks className="hidden sm:block" />
                                    ) : (
                                        <img src={`/home/start-${ART[k] ?? 'learn'}.png`} alt="" className="hidden h-28 w-28 shrink-0 object-contain xl:h-36 xl:w-36 sm:block" />
                                    )}
                                </div>
                            );
                        })}
                    </div>
                    {cards.length > 1 && (
                        <>
                            <button type="button" aria-label="Previous" onClick={() => goTo(index - 1)} className="absolute left-2 top-1/2 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white opacity-0 transition-opacity hover:bg-white/25 focus-visible:opacity-100 group-hover/feature:opacity-100 md:flex"><ChevronLeft className="h-5 w-5" /></button>
                            <button type="button" aria-label="Next" onClick={() => goTo(index + 1)} className="absolute right-2 top-1/2 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white opacity-0 transition-opacity hover:bg-white/25 focus-visible:opacity-100 group-hover/feature:opacity-100 md:flex"><ChevronRight className="h-5 w-5" /></button>
                            <div className="absolute inset-x-0 bottom-3 flex justify-center gap-1.5">
                                {cards.map((k, i) => (
                                    <button key={k} type="button" aria-label={`Show ${titleOf(k)}`} aria-current={i === index} onClick={() => goTo(i)}
                                        className={`h-1.5 rounded-full transition-all ${i === index ? 'w-6 bg-white' : 'w-1.5 bg-white/35 hover:bg-white/60'}`} />
                                ))}
                            </div>
                        </>
                    )}
                </section>
                {/* Held to the height of the feature card beside it. */}
                {todo.length > 0 && (
                    <div className="relative min-h-[232px]">
                        <GettingStartedCard list={list} automation={data?.automation} onOpen={open} className="h-full lg:absolute lg:inset-0" />
                    </div>
                )}
                </div>
            )}

            <GetAppDialog open={getApp} hasApp={!!data?.hasPhoneApp} onClose={() => setGetApp(false)} />
            {setup && (
                <SetupDialog title={SETUP_TITLE[setup]} onClose={close}>
                    {setup === 'connect_source' && <StepSources answers={answers} industries={data?.industries || []} saving={false} onSave={close} />}
                    {setup === 'regular_bills' && <StepRecurring answers={answers} industries={data?.industries || []} saving={false} onSave={close} />}
                    {setup === 'invite_team' && <StepTeam saving={false} onSave={close} />}
                    {setup === 'share_link' && <StepStoreShare businessName={businessName} saving={false} onSave={close} />}
                </SetupDialog>
            )}
        </>
    );
};

/** A dialog that hosts one onboarding step: the step's own Continue button is drawn into the dialog's footer. */
const SetupDialog: React.FC<{ title: string; onClose: () => void; children: React.ReactNode }> = ({ title, onClose, children }) => {
    const [footer, setFooter] = useState<HTMLDivElement | null>(null);
    const box = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const before = document.activeElement as HTMLElement | null;
        box.current?.focus();
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        document.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('keydown', onKey); before?.focus(); };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps
    return (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-3" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
            <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-[24px] bg-white shadow-2xl outline-none">
                <div className="flex items-center justify-between gap-3 px-6 pb-3 pt-5">
                    <h2 className="text-lg font-bold text-gray-900">{title}</h2>
                    <button type="button" aria-label="Close" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F0F1F5] text-gray-700 hover:bg-[#E6E8EE]"><X className="h-4 w-4" /></button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-4">
                    <ShellFooterContext.Provider value={{ el: footer }}>{children}</ShellFooterContext.Provider>
                </div>
                <div ref={setFooter} className="flex border-t border-gray-100 px-6 py-4" />
            </div>
        </div>
    );
};

/** The same two boxes as the real row, in grey, while their content loads. */
const FeatureSkeleton: React.FC = () => (
    <div role="status" aria-label="Loading" className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="flex min-h-[232px] flex-col justify-center gap-3 rounded-[20px] bg-gray-100 px-6 md:px-14 lg:col-span-2">
            <Skeleton className="h-6 w-2/3" />
            <Skeleton className="h-3 w-1/2" />
            <Skeleton className="h-3 w-2/5" />
            <Skeleton className="mt-3 h-9 w-32 rounded-xl" />
        </div>
        <div className="flex flex-col rounded-[20px] border border-gray-200 bg-white p-4">
            <div className="flex items-center gap-3">
                <Skeleton className="h-11 w-11 shrink-0 rounded-full" />
                <div className="flex-1 space-y-2"><Skeleton className="h-3 w-1/2" /><Skeleton className="h-2.5 w-1/4" /></div>
            </div>
            <div className="mt-4 flex flex-1 flex-col justify-around gap-4">
                <Skeleton className="h-3 w-5/6" /><Skeleton className="h-3 w-2/3" /><Skeleton className="h-3 w-3/4" />
            </div>
        </div>
    </div>
);
