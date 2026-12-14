import React, { useEffect, useMemo, useState } from 'react';
import { Check, HelpCircle, X, AlertCircle, LogOut } from 'lucide-react';
import { BUSINESS_CHAPTERS, BUSINESS_STEPS, type BusinessChapter, type BusinessStepKey, type BusinessStepsMap } from 'core';
import { ShellFooterContext } from '../ui';
import { AnimatedCheckbox } from './AnimatedCheckbox';

/**
 * The frame every business onboarding step sits in (desktop): one rectangular card, a rail on the left with the
 * chapters and why the current step matters, the step on the right with a progress bar, a large title, a one-line
 * subtitle, the step's content, and a footer bar (back, Skip, black Continue) that the step's StepFooter draws into.
 *
 * The look follows MoneyWise Personal's mobile onboarding: white surfaces, black progress bar and primary button,
 * soft grey Skip, thin-stroke choice cards. On phones the rail folds away: chapter + (?) on top, the bar under it.
 */
export const OnboardingShell: React.FC<{
    stepKey: BusinessStepKey;
    flow: BusinessStepKey[];
    steps: BusinessStepsMap;
    businessName: string;
    logoUrl: string | null;
    /** Optional steps get a Skip button. */
    onSkip?: () => void;
    skipping?: boolean;
    error?: string | null;
    /** The step draws its own heading (wallet activation). */
    selfHeaded?: boolean;
    /** Animation direction for the step change. */
    direction: 1 | -1;
    onHelpOpened?: () => void;
    onSignOut?: () => void;
    children: React.ReactNode;
}> = ({ stepKey, flow, steps, businessName, logoUrl, onSkip, skipping, error, selfHeaded, direction, onHelpOpened, onSignOut, children }) => {
    const def = BUSINESS_STEPS[stepKey];
    const [footerEl, setFooterEl] = useState<HTMLElement | null>(null);
    const [helpOpen, setHelpOpen] = useState(false);

    const index = flow.indexOf(stepKey);
    const progress = Math.max(0.04, (index + 1) / flow.length);

    // Chapters in the order this business meets them, each with done / current / upcoming.
    const chapters = useMemo(() => {
        const order: BusinessChapter[] = [];
        for (const k of flow) {
            const c = BUSINESS_STEPS[k].chapter;
            if (!order.includes(c)) order.push(c);
        }
        return order.map((c) => {
            const keys = flow.filter((k) => BUSINESS_STEPS[k].chapter === c);
            const finished = keys.filter((k) => steps[k]).length;
            const current = BUSINESS_STEPS[stepKey].chapter === c;
            return { chapter: c, label: BUSINESS_CHAPTERS[c], total: keys.length, finished, current, done: !current && finished === keys.length };
        });
    }, [flow, steps, stepKey]);

    useEffect(() => { setHelpOpen(false); }, [stepKey]);

    const openHelp = () => { setHelpOpen(true); onHelpOpened?.(); };

    return (
        <div className="mw-font-figtree min-h-screen bg-[#F4F5F7] lg:flex lg:items-center lg:justify-center lg:p-8">
            <div className="relative flex w-full h-[100dvh] lg:h-[min(780px,calc(100vh-4rem))] lg:max-w-[1120px] bg-white lg:rounded-[28px] lg:shadow-[0_24px_64px_-24px_rgba(17,24,39,0.25)] lg:ring-1 lg:ring-black/5 overflow-hidden">

                {/* ── Rail (desktop) ── */}
                <aside className="hidden lg:flex w-[320px] shrink-0 flex-col bg-[#F7F8FA] border-r border-black/5 p-8">
                    <div className="flex items-center gap-3">
                        <img src="/logo-mark.svg" alt="" className="h-5 w-auto shrink-0" />
                        <span className="text-[15px] font-bold text-gray-900 tracking-tight">MoneyWise Pro</span>
                    </div>

                    <div className="mt-10 flex items-center gap-3 rounded-2xl bg-white p-3 ring-1 ring-black/5">
                        {logoUrl ? (
                            <img src={logoUrl} alt="" className="h-10 w-10 rounded-xl object-cover" />
                        ) : (
                            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gray-900 text-sm font-bold text-white">
                                {(businessName || '?').charAt(0).toUpperCase()}
                            </span>
                        )}
                        <div className="min-w-0">
                            <p className="truncate text-sm font-bold text-gray-900">{businessName || 'Your business'}</p>
                            <p className="text-xs text-gray-500">Setting up · {Math.round(progress * 100)}%</p>
                        </div>
                    </div>

                    <ol className="mt-8 space-y-1" aria-label="Onboarding chapters">
                        {chapters.map((c) => (
                            <li key={c.chapter} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 ${c.current ? 'bg-white ring-1 ring-black/5 shadow-sm' : ''}`}
                                aria-current={c.current ? 'step' : undefined}>
                                <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                                    c.done ? 'bg-black text-white' : c.current ? 'bg-black text-white' : 'bg-white text-gray-400 ring-1 ring-gray-200'}`}>
                                    {c.done ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : chapters.indexOf(c) + 1}
                                </span>
                                <span className={`flex-1 text-sm ${c.current ? 'font-bold text-gray-900' : c.done ? 'text-gray-700' : 'text-gray-400'}`}>{c.label}</span>
                                {c.current && <span className="text-xs tabular-nums text-gray-400">{Math.min(c.finished + 1, c.total)}/{c.total}</span>}
                            </li>
                        ))}
                    </ol>

                    <div className="mt-auto rounded-2xl bg-white p-4 ring-1 ring-black/5">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-gray-400">Why we ask</p>
                        <p className="mw-font-dmsans mt-1.5 text-[13px] leading-5 text-gray-600">{def.help}</p>
                    </div>
                    {onSignOut && (
                        <button type="button" onClick={onSignOut} className="mt-4 inline-flex items-center gap-2 self-start text-xs text-gray-400 hover:text-gray-700">
                            <LogOut className="h-3.5 w-3.5" /> Sign out
                        </button>
                    )}
                </aside>

                {/* ── Step ── */}
                <section className="flex min-w-0 flex-1 flex-col">
                    {/* Mobile header: chapter + help */}
                    <div className="flex items-center gap-3 px-5 pt-5 lg:hidden">
                        <img src="/logo-mark.svg" alt="" className="h-5 w-auto shrink-0" />
                        <p className="flex-1 text-center text-xs font-medium tracking-wide text-gray-500">{BUSINESS_CHAPTERS[def.chapter]}</p>
                        <button type="button" onClick={openHelp} aria-label="Help with this step"
                            className="flex h-10 w-10 items-center justify-center rounded-full bg-white shadow-[0_2px_8px_rgba(0,0,0,0.08)] ring-1 ring-black/5">
                            <HelpCircle className="h-5 w-5 text-gray-900" />
                        </button>
                    </div>

                    <div className="mt-4 h-1 w-full bg-gray-200 lg:mt-0" role="progressbar" aria-label="Onboarding progress"
                        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
                        <div className="h-1 bg-black transition-[width] duration-500 ease-out" style={{ width: `${progress * 100}%` }} />
                    </div>

                    <div className="relative flex-1 overflow-y-auto overflow-x-hidden">
                        <div key={stepKey} className="relative mx-auto w-full max-w-[720px] px-6 pb-10 pt-8 sm:px-10 lg:pt-12 mw-anim"
                            style={{ animation: `${direction === 1 ? 'mw-step-in-right' : 'mw-step-in-left'} 0.35s cubic-bezier(0.22,1,0.36,1) both` }}>
                            {!selfHeaded && (
                                <header className="mb-8">
                                    <p className="hidden lg:block text-xs font-medium tracking-wide text-gray-400">
                                        {BUSINESS_CHAPTERS[def.chapter]} · Step {index + 1} of {flow.length}
                                    </p>
                                    <h1 tabIndex={-1} className="mt-2 text-[28px] sm:text-[32px] font-bold leading-[1.15] tracking-tight text-gray-900 outline-none">{def.title}</h1>
                                    <p className="mw-font-dmsans mt-2 text-[15px] leading-6 text-gray-500">{def.subtitle}</p>
                                </header>
                            )}
                            <ShellFooterContext.Provider value={{ el: footerEl, onSkip, skipping }}>
                                {children}
                            </ShellFooterContext.Provider>
                        </div>
                    </div>

                    {error && (
                        <div role="alert" className="mx-6 mb-3 flex items-center gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-700 sm:mx-10">
                            <AlertCircle className="h-4 w-4 shrink-0" /> {error}
                        </div>
                    )}

                    <footer ref={setFooterEl} className="flex items-center border-t border-black/5 bg-white px-5 py-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:px-10" />
                </section>
            </div>

            {/* Help sheet (phones; the rail shows the same text on desktop) */}
            {helpOpen && (
                <div className="fixed inset-0 z-50 flex items-end bg-black/35 lg:hidden" onClick={() => setHelpOpen(false)} role="dialog" aria-modal="true" aria-label="Help">
                    <div className="w-full rounded-t-3xl bg-white p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))]" onClick={(e) => e.stopPropagation()}>
                        <div className="mb-3 flex items-center justify-between">
                            <h2 className="text-xl font-bold text-gray-900">{def.title}</h2>
                            <button type="button" onClick={() => setHelpOpen(false)} aria-label="Close"><X className="h-5 w-5" /></button>
                        </div>
                        <p className="mw-font-dmsans text-[15px] leading-6 text-gray-500">{def.help}</p>
                    </div>
                </div>
            )}
        </div>
    );
};

/** Selectable card used by every question step (mobile Personal style: thin stroke; selected = white, grey stroke, soft shadow). */
export const ChoiceCard: React.FC<{
    label: string;
    hint?: string;
    /** A logo or icon shown before the label. */
    icon?: React.ReactNode;
    selected: boolean;
    multi: boolean;
    onClick: () => void;
}> = ({ label, hint, icon, selected, multi, onClick }) => (
    <button
        type="button"
        role={multi ? 'checkbox' : 'radio'}
        aria-checked={selected}
        onClick={onClick}
        className={`flex min-h-[58px] w-full items-center gap-3 rounded-[20px] border px-4 py-3 text-left transition-all duration-150 ${
            selected
                ? 'border-[#C4C8D2] bg-white shadow-[0_6px_14px_rgba(31,37,71,0.12)]'
                : 'border-[#ECEDF1] bg-white hover:border-[#D7DAE1]'}`}
    >
        {icon && <span className="flex h-9 w-9 shrink-0 items-center justify-center">{icon}</span>}
        <span className="flex-1">
            <span className="block text-[15px] font-medium text-gray-900">{label}</span>
            {hint && <span className="mw-font-dmsans block text-[13px] text-gray-500">{hint}</span>}
        </span>
        <AnimatedCheckbox checked={selected} round={!multi} />
    </button>
);

/** A list of ChoiceCards. `exclusive` options (e.g. "Nothing to bring") clear the others when picked, and vice versa. */
export const ChoiceList: React.FC<{
    options: { key: string; label: string; hint?: string; icon?: React.ReactNode }[];
    value: string[];
    onChange: (next: string[]) => void;
    multi?: boolean;
    exclusive?: string[];
    columns?: 1 | 2;
    label: string;
}> = ({ options, value, onChange, multi = true, exclusive = [], columns = 2, label }) => {
    const toggle = (k: string) => {
        if (!multi) return onChange([k]);
        if (value.includes(k)) return onChange(value.filter((x) => x !== k));
        if (exclusive.includes(k)) return onChange([k]);
        return onChange([...value.filter((x) => !exclusive.includes(x)), k]);
    };
    return (
        <div role={multi ? 'group' : 'radiogroup'} aria-label={label} className={`grid gap-2.5 ${columns === 2 ? 'sm:grid-cols-2' : ''}`}>
            {options.map((o) => (
                <ChoiceCard key={o.key} label={o.label} hint={o.hint} icon={o.icon} selected={value.includes(o.key)} multi={multi} onClick={() => toggle(o.key)} />
            ))}
        </div>
    );
};

export const SectionLabel: React.FC<{ children: React.ReactNode; optional?: boolean }> = ({ children, optional }) => (
    <p className="mb-3 mt-8 text-sm font-bold text-gray-900 first:mt-0">
        {children}
        {optional && <span className="ml-1.5 text-xs font-medium text-gray-400">Optional</span>}
    </p>
);
