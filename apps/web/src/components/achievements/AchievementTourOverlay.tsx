import React, { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
    X, ArrowDown, ArrowUp, ArrowLeft, ArrowRight, ChevronLeft, Check,
    Settings, Users, UserPlus, UserCheck, Send, Sparkles, BarChart3, ArrowDownLeft, CalendarDays, CalendarPlus, Save, Plus, Inbox,
    PencilLine, Link2, ArrowDownToLine, Landmark, Upload, FileText, ShoppingCart, Banknote, Mail, Smartphone, Share2, Compass,
    FilePlus, Calendar, Wallet, type LucideIcon,
} from 'lucide-react';
import { useAchievements } from '../../context/AchievementsContext';

/** Icons a mission or step can name in core (MissionStep.icon / OnboardingAchievement.icon). Unknown names fall back to Compass. */
const ICONS: Record<string, LucideIcon> = {
    Settings, Users, UserPlus, UserCheck, Send, Sparkles, BarChart3, ArrowDownLeft, CalendarDays, CalendarPlus, Save, Plus, Inbox,
    PencilLine, Link2, ArrowDownToLine, Landmark, Upload, FileText, ShoppingCart, Banknote, Mail, Smartphone, Share2, Compass,
    FilePlus, Calendar, Wallet,
};

interface Box { top: number; left: number; width: number; height: number }
type Side = 'top' | 'bottom' | 'left' | 'right';

const EASE = [0.215, 0.61, 0.355, 1] as const;
const SCRIM = 'rgba(0,0,0,0.42)'; // the same shade as the app's pop-up backdrop (mobile SheetModal)
const SCRIM_SOFT = 'rgba(0,0,0,0.16)';

const cssFor = (selector: string) =>
    selector.startsWith('data-tour-target=') ? `[data-tour-target="${selector.split('=')[1].replace(/['"]/g, '')}"]` : selector;

/**
 * The first match that is really on screen. The desktop sidebar and the mobile bottom nav both stay mounted (one hidden by CSS),
 * so the first match in the document can be the invisible one; a display:none element measures 0×0.
 */
function findVisible(css: string): Element | null {
    for (const el of document.querySelectorAll(css)) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return el;
    }
    return null;
}

const basePath = (p: string) => p.split('?')[0].replace(/\/+$/, '') || '/';
const isField = (el: Element | null) => !!el && (el.matches('input, textarea, select, [contenteditable="true"]'));

/**
 * The guided tour: a highlight ring around the thing to press, a pointer, and a white card that says what to do.
 * It never changes page on its own. When a step lives on another page it first points at that page's link in the sidebar
 * (or, if there is none, offers a button to go there), so people learn where things are as they go.
 */
export const AchievementTourOverlay: React.FC = () => {
    const { activeMission, activeStep, activeStepIndex, advanceStep, goToStep, cancelMission, setTourNavPath } = useAchievements();
    const location = useLocation();
    const navigate = useNavigate();
    const reduced = useReducedMotion();
    const [box, setBox] = useState<Box | null>(null);
    const [mode, setMode] = useState<'locating' | 'target' | 'nav' | 'goto' | 'stuck'>('locating');
    const [navLabel, setNavLabel] = useState('');
    const [soft, setSoft] = useState(false);
    const [mobile, setMobile] = useState(() => window.innerWidth < 768);
    const [cardH, setCardH] = useState(196);
    const targetRef = useRef<Element | null>(null);
    const boxRef = useRef<Box | null>(null);
    const cardRef = useRef<HTMLDivElement>(null);
    const missingSince = useRef<number | null>(null);
    const scrolledFor = useRef<string | null>(null);

    const stepKey = activeMission && activeStep ? `${activeMission.id}:${activeStepIndex}` : null;
    const stepPath = activeStep ? basePath(activeStep.targetPath) : '/';
    const onStepPage = basePath(location.pathname) === stepPath;

    // The dim backdrop draws the eye at first, then lightens so the page stays readable while they work.
    useEffect(() => {
        setSoft(false);
        const t = setTimeout(() => setSoft(true), 1800);
        return () => clearTimeout(t);
    }, [stepKey, mode]);

    const measure = useCallback(() => {
        if (!activeMission || !activeStep) return;
        const setFrom = (el: Element | null) => {
            targetRef.current = el;
            if (!el) { if (boxRef.current) { boxRef.current = null; setBox(null); } return; }
            const r = el.getBoundingClientRect();
            const next = { top: Math.round(r.top), left: Math.round(r.left), width: Math.round(r.width), height: Math.round(r.height) };
            const p = boxRef.current;
            if (!p || Math.abs(p.top - next.top) > 1 || Math.abs(p.left - next.left) > 1 || Math.abs(p.width - next.width) > 1 || Math.abs(p.height - next.height) > 1) {
                boxRef.current = next;
                setBox(next);
            }
        };

        // 1. The thing to press is on screen: point at it, wherever the person is.
        const el = findVisible(cssFor(activeStep.targetSelector));
        if (el) {
            missingSince.current = null;
            setTourNavPath(null);
            if (scrolledFor.current !== stepKey) {
                scrolledFor.current = stepKey;
                // 'nearest' also scrolls inner lists (the sidebar), and does nothing when it is already in view. A form to fill in
                // is only brought into view when none of it shows, so the page doesn't jump away from the field they are on.
                const r = el.getBoundingClientRect();
                if (!activeStep.area || r.bottom < 0 || r.top > window.innerHeight) {
                    el.scrollIntoView({ block: activeStep.area ? 'start' : 'nearest', behavior: reduced ? 'auto' : 'smooth' });
                }
            }
            setFrom(el);
            setMode('target');
            return;
        }

        // 2. A menu or dialog the last step opened was closed: go back to the step that opens it.
        const now = Date.now();
        if (missingSince.current == null) missingSince.current = now;
        const waited = now - missingSince.current;
        if (waited > 700 && activeStepIndex > 0 && findVisible(cssFor(activeMission.steps[activeStepIndex - 1].targetSelector))) {
            missingSince.current = null;
            goToStep(activeStepIndex - 1);
            return;
        }

        // 3. It lives on another page: point at that page's link in the sidebar so they learn the way there.
        if (!onStepPage) {
            setTourNavPath(stepPath);
            const link = findVisible(`a[data-nav][href="${stepPath}"]`) ?? findVisible(`nav a[href="${stepPath}"]`);
            if (link && scrolledFor.current !== `${stepKey}:nav`) { scrolledFor.current = `${stepKey}:nav`; link.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' }); }
            setNavLabel(link?.textContent?.trim() || pageName(stepPath));
            setFrom(link);
            setMode(link ? 'nav' : 'goto');
            return;
        }

        // 4. Right page, but not on screen yet (still loading).
        setTourNavPath(null);
        setFrom(null);
        setMode(waited > 6000 ? 'stuck' : 'locating');
    }, [activeMission, activeStep, activeStepIndex, onStepPage, stepPath, stepKey, goToStep, setTourNavPath, reduced]);

    // Re-check where things are while a step is showing (pages load, menus open, the window scrolls).
    const measureRef = useRef(measure);
    measureRef.current = measure;
    useEffect(() => {
        if (!stepKey) { setTourNavPath(null); scrolledFor.current = null; return; }
        missingSince.current = null;
        scrolledFor.current = null;
        const run = () => measureRef.current();
        run();
        const id = setInterval(run, 150);
        window.addEventListener('resize', run);
        window.addEventListener('scroll', run, true);
        return () => { clearInterval(id); window.removeEventListener('resize', run); window.removeEventListener('scroll', run, true); };
    }, [stepKey, setTourNavPath]);

    // A new page may hold the target: look straight away rather than on the next tick.
    useEffect(() => { if (stepKey) { missingSince.current = null; measureRef.current(); } }, [location.pathname, stepKey]);

    // Phone or desktop layout (Tailwind's md breakpoint, where the sidebar becomes the bottom bar).
    useEffect(() => {
        const mq = window.matchMedia('(max-width: 767px)');
        const on = () => setMobile(mq.matches);
        on();
        mq.addEventListener('change', on);
        return () => mq.removeEventListener('change', on);
    }, []);

    // Doing the step moves the tour on. Typing into a field doesn't count as a click; they press Next when ready.
    // A form step moves on once its finishing button (Save, Add User…) has worked: the form closes or the button goes.
    // If it stays (a missing field, say), the tour stays too, so they can fix it and try again.
    const area = !!activeStep?.area;
    const finishCss = activeStep?.finishSelector ? cssFor(activeStep.finishSelector) : null;
    useEffect(() => {
        if (mode !== 'target' || !stepKey) return;
        let poll: ReturnType<typeof setInterval> | undefined;
        const onClick = (e: MouseEvent) => {
            const t = targetRef.current;
            if (area) {
                if (!finishCss || !(e.target as Element).closest?.(finishCss)) return;
                clearInterval(poll);
                const until = Date.now() + 4000;
                poll = setInterval(() => {
                    const gone = !t?.isConnected || !findVisible(cssFor(activeStep!.targetSelector)) || !findVisible(finishCss);
                    if (gone) { clearInterval(poll); advanceStep(); } else if (Date.now() > until) clearInterval(poll);
                }, 250);
                return;
            }
            if (!t || isField(t) || !t.contains(e.target as Node)) return;
            setTimeout(advanceStep, 150); // let the page handle its own click first
        };
        window.addEventListener('click', onClick, true);
        return () => { clearInterval(poll); window.removeEventListener('click', onClick, true); };
    }, [mode, stepKey, advanceStep, area, finishCss, activeStep]);

    const total = activeMission?.steps.length ?? 0;
    const isLast = activeStepIndex + 1 >= total;

    /** Next does the step for them when it is a button (so a menu it opens is there for the next step); on the last step it finishes. */
    const next = useCallback(() => {
        const t = targetRef.current;
        if (mode === 'target' && !area && !isLast && t && !isField(t) && t instanceof HTMLElement) { t.click(); return; } // the click listener advances
        if (mode === 'nav' || mode === 'goto') { navigate(stepPath); return; }
        advanceStep();
    }, [mode, area, isLast, navigate, stepPath, advanceStep]);
    const back = useCallback(() => goToStep(activeStepIndex - 1), [goToStep, activeStepIndex]);

    useEffect(() => {
        if (!stepKey) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') { e.stopPropagation(); cancelMission(); }
            const typing = isField(document.activeElement);
            if (typing) return;
            if (e.key === 'ArrowRight' && e.altKey) next();
            if (e.key === 'ArrowLeft' && e.altKey && activeStepIndex > 0) back();
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [stepKey, cancelMission, next, back, activeStepIndex]);

    useLayoutEffect(() => {
        if (cardRef.current) setCardH(cardRef.current.offsetHeight);
    });

    if (!activeMission || !activeStep) return null;

    const side: Side = mode === 'nav' ? (mobile ? 'top' : 'right') : ((mobile && activeStep.mobileArrowPosition) || activeStep.arrowPosition || 'top');
    const Icon = ICONS[mode === 'nav' || mode === 'goto' ? 'Compass' : activeStep.icon || activeMission.icon] ?? Compass;
    const title = mode === 'nav' ? `Open ${navLabel}` : mode === 'goto' ? `Go to ${navLabel}` : mode === 'stuck' ? "We can't see this step" : activeStep.title;
    const body = mode === 'nav'
        ? `The next step, “${activeStep.title}”, is on the ${navLabel} page. Click it in the sidebar to go there.`
        : mode === 'goto'
            ? `The next step, “${activeStep.title}”, is on the ${navLabel} page.`
            : mode === 'stuck'
                ? 'It may be lower down the page or not available on your account. You can skip it or end the tour.'
                : activeStep.description;
    const nextLabel = mode === 'nav' || mode === 'goto' ? `Go to ${navLabel}` : mode === 'stuck' ? 'Skip step' : isLast ? 'Done' : 'Next';
    const ring = box && (mode === 'target' || mode === 'nav') ? box : null;
    const framing = area && mode === 'target'; // a form to fill in: no pointer, card kept off the fields
    const cardW = Math.min(framing ? 300 : 340, window.innerWidth - 32);
    const cardStyle: { top: number; left: number } = ring
        ? (framing ? placeBeside(ring, cardW, cardH, mobile) : placeCard(ring, side, cardH))
        : mobile
            ? { top: window.innerHeight - cardH - 88, left: 16 }
            : { top: window.innerHeight - cardH - 32, left: window.innerWidth - Math.min(340, window.innerWidth - 32) - 32 };
    const spring = reduced ? { duration: 0 } : { type: 'spring' as const, stiffness: 380, damping: 36 };

    return (
        <div className="fixed inset-0 z-[300] pointer-events-none" data-tour-overlay>
            {/* Neutral dim with a cut-out around the thing to press; the page stays usable underneath. */}
            <AnimatePresence>
                {ring && (
                    <motion.div
                        key="ring"
                        aria-hidden
                        className="absolute rounded-2xl ring-2 ring-[#0B57D0]"
                        initial={{ opacity: 0, top: ring.top - 6, left: ring.left - 6, width: ring.width + 12, height: ring.height + 12 }}
                        animate={{
                            opacity: 1, top: ring.top - 6, left: ring.left - 6, width: ring.width + 12, height: ring.height + 12,
                            boxShadow: `0 0 0 4px rgba(11,87,208,0.18), 0 0 0 9999px ${soft ? SCRIM_SOFT : SCRIM}`,
                        }}
                        exit={{ opacity: 0 }}
                        transition={{ ...spring, opacity: { duration: 0.2 }, boxShadow: { duration: reduced ? 0 : 0.7, ease: 'easeOut' } }}
                    />
                )}
            </AnimatePresence>

            {/* Pointer */}
            <AnimatePresence>
                {ring && !framing && (
                    <motion.div
                        key={`pointer-${side}`}
                        aria-hidden
                        className={`absolute flex items-center gap-1 ${side === 'top' ? 'flex-col-reverse' : side === 'bottom' ? 'flex-col' : side === 'left' ? 'flex-row-reverse' : 'flex-row'}`}
                        style={pointerStyle(ring, side)}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.2 }}
                    >
                        <motion.span
                            animate={reduced ? undefined : nudge(side)}
                            transition={{ duration: 1.1, repeat: Infinity, ease: 'easeInOut' }}
                            className="flex text-[#1F1F1F]"
                        >
                            <PointerArrow side={side} />
                        </motion.span>
                        <span className="whitespace-nowrap rounded-full bg-[#1F1F1F] px-2.5 py-1 text-[11px] font-semibold text-white shadow-[0_4px_12px_rgba(0,0,0,0.18)]">
                            {mobile ? 'Tap here' : 'Click here'}
                        </span>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Guidance card */}
            <AnimatePresence mode="wait">
                {mode !== 'locating' && (
                    <motion.div
                        key="card"
                        ref={cardRef}
                        data-tour-card
                        role="dialog"
                        aria-modal="false"
                        aria-labelledby="tour-step-title"
                        aria-describedby="tour-step-body"
                        style={{ width: cardW }}
                        className="pointer-events-auto absolute rounded-2xl border border-[#E3E6EA] bg-white p-4 text-[#1F1F1F] shadow-[0_18px_40px_-12px_rgba(17,24,39,0.28),0_4px_12px_rgba(17,24,39,0.08)]"
                        initial={{ opacity: 0, y: reduced ? 0 : 8, scale: reduced ? 1 : 0.98, ...cardStyle }}
                        animate={{ opacity: 1, y: 0, scale: 1, ...cardStyle }}
                        exit={{ opacity: 0, transition: { duration: 0.12 } }}
                        transition={{ ...spring, opacity: { duration: 0.18 } }}
                    >
                        <div className="flex items-start gap-3">
                            <AnimatePresence mode="wait" initial={false}>
                                <motion.span
                                    key={`${stepKey}-${mode}`}
                                    initial={{ opacity: 0, scale: reduced ? 1 : 0.85 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    exit={{ opacity: 0, scale: reduced ? 1 : 0.85 }}
                                    transition={{ duration: 0.18, ease: EASE }}
                                    className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-[#EEF4FF] text-[#0B57D0]"
                                >
                                    <Icon size={18} strokeWidth={2} />
                                </motion.span>
                            </AnimatePresence>
                            <div className="min-w-0 flex-1 pt-0.5">
                                <p className="truncate text-[11px] font-medium text-[#5F6368]">{activeMission.title}</p>
                                <AnimatePresence mode="wait" initial={false}>
                                    <motion.div
                                        key={`${stepKey}-${mode}`}
                                        initial={{ opacity: 0, x: reduced ? 0 : 6 }}
                                        animate={{ opacity: 1, x: 0 }}
                                        exit={{ opacity: 0, x: reduced ? 0 : -6 }}
                                        transition={{ duration: 0.16, ease: EASE }}
                                        aria-live="polite"
                                    >
                                        <h4 id="tour-step-title" className="mt-0.5 text-[15px] font-semibold leading-snug">{title}</h4>
                                        <p id="tour-step-body" className="mt-1 text-[13px] leading-relaxed text-[#5F6368]">{body}</p>
                                    </motion.div>
                                </AnimatePresence>
                            </div>
                            <button
                                type="button"
                                onClick={cancelMission}
                                aria-label="End tour"
                                title="End tour (Esc)"
                                className="-mr-1 -mt-1 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-[#5F6368] transition-colors hover:bg-[#F1F3F4] hover:text-[#1F1F1F]"
                            >
                                <X size={15} />
                            </button>
                        </div>

                        <div className="mt-4 flex items-center justify-between gap-2">
                            {total > 1 ? (
                                <div className="flex items-center gap-2" aria-label={`Step ${activeStepIndex + 1} of ${total}`}>
                                    <div className="flex items-center gap-1" aria-hidden>
                                        {activeMission.steps.map((s, i) => (
                                            <motion.span
                                                key={s.id + i}
                                                className="h-1.5 rounded-full"
                                                animate={{ width: i === activeStepIndex ? 16 : 6, backgroundColor: i <= activeStepIndex ? '#0B57D0' : '#DADCE0' }}
                                                transition={{ duration: reduced ? 0 : 0.25, ease: EASE }}
                                            />
                                        ))}
                                    </div>
                                    <span className="text-[11px] text-[#5F6368]">{activeStepIndex + 1} of {total}</span>
                                </div>
                            ) : (
                                <button type="button" onClick={cancelMission} className="text-[12px] font-medium text-[#5F6368] hover:text-[#1F1F1F]">
                                    Not now
                                </button>
                            )}
                            <div className="flex items-center gap-1.5">
                                {activeStepIndex > 0 && mode !== 'stuck' && (
                                    <button
                                        type="button"
                                        onClick={back}
                                        className="flex h-8 items-center gap-0.5 rounded-full px-3 text-[12px] font-semibold text-[#444746] transition-colors hover:bg-[#F1F3F4]"
                                    >
                                        <ChevronLeft size={14} /> Back
                                    </button>
                                )}
                                {mode === 'stuck' && (
                                    <button type="button" onClick={cancelMission} className="flex h-8 items-center rounded-full px-3 text-[12px] font-semibold text-[#444746] hover:bg-[#F1F3F4]">
                                        End tour
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={mode === 'stuck' ? advanceStep : next}
                                    className="flex h-8 items-center gap-1 rounded-full bg-[#0B57D0] px-4 text-[12px] font-semibold text-white shadow-sm transition-colors hover:bg-[#0842A0] active:scale-[0.98]"
                                >
                                    {nextLabel}
                                    {isLast && mode === 'target' ? <Check size={14} /> : <ArrowRight size={14} />}
                                </button>
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
};

const PAGE_NAMES: Record<string, string> = {
    '/': 'Home', '/requisitions': 'Inbox', '/cashbook': 'Wallets', '/settings': 'Settings', '/schedules': 'Schedules', '/intelligence': 'Business Intelligence',
    '/apps': 'Apps', '/apps/payroll': 'Payroll', '/apps/crm': 'Customers', '/sales/new': 'New sale', '/manual-entry': 'Manual entry', '/products': 'Products',
};
function pageName(path: string) {
    return PAGE_NAMES[path] ?? path.replace(/^\//, '').split('/').pop()!.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

function PointerArrow({ side }: { side: Side }) {
    const p = { size: 22, strokeWidth: 2.5 };
    // The pointer sits on `side` of the target and points back at it.
    if (side === 'bottom') return <ArrowUp {...p} />;
    if (side === 'left') return <ArrowRight {...p} />;
    if (side === 'right') return <ArrowLeft {...p} />;
    return <ArrowDown {...p} />;
}

function nudge(side: Side) {
    if (side === 'bottom') return { y: [0, -4, 0] };
    if (side === 'top') return { y: [0, 4, 0] };
    if (side === 'left') return { x: [0, 4, 0] };
    return { x: [0, -4, 0] };
}

/** The pointer's box, centred on the side of the target it points from (its arrow end nearest the target). */
function pointerStyle(b: Box, side: Side): React.CSSProperties {
    const gap = 12;
    const cx = b.left + b.width / 2;
    const cy = b.top + b.height / 2;
    switch (side) {
        case 'bottom': return { top: b.top + b.height + gap, left: cx, transform: 'translateX(-50%)' };
        case 'top': return { top: Math.max(8, b.top - gap), left: cx, transform: 'translate(-50%, -100%)' };
        case 'left': return { top: cy, left: b.left - gap, transform: 'translate(-100%, -50%)' };
        default: return { top: cy, left: b.left + b.width + gap, transform: 'translateY(-50%)' };
    }
}

/**
 * Where the card goes: beside the pointer, never over the target or the pointer, and inside the window.
 * Tries the pointer's side first (past the pointer), then the other sides, then the corner furthest from the target.
 */
/**
 * A form step: the card goes beside the form (right, then left) so every field stays free. With no room beside it, it
 * takes the window corner that covers the least of the form (on a phone, the top or bottom edge).
 */
function placeBeside(b: Box, cw: number, cardH: number, mobile: boolean): { top: number; left: number } {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const m = 16;
    const top = Math.max(m, Math.min(Math.max(b.top, m), H - cardH - m));
    if (!mobile) {
        if (b.left + b.width + 24 + cw <= W - m) return { top, left: b.left + b.width + 24 };
        if (b.left - 24 - cw >= m) return { top, left: b.left - 24 - cw };
    }
    const spots = mobile
        ? [{ top: H - cardH - 88, left: m }, { top: m, left: m }]
        : [{ top: H - cardH - m, left: W - cw - m }, { top: m, left: W - cw - m }, { top: H - cardH - m, left: m }, { top: m, left: m }];
    const overlap = (s: { top: number; left: number }) =>
        Math.max(0, Math.min(s.left + cw, b.left + b.width) - Math.max(s.left, b.left)) * Math.max(0, Math.min(s.top + cardH, b.top + b.height) - Math.max(s.top, b.top));
    return spots.reduce((best, s) => (overlap(s) < overlap(best) ? s : best));
}

function placeCard(b: Box, side: Side, cardH: number): { top: number; left: number } {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const cw = Math.min(340, W - 32);
    const m = 16;
    const reach = 96; // room the pointer takes on its side
    const clampL = (l: number) => Math.max(m, Math.min(l, W - cw - m));
    const clampT = (t: number) => Math.max(m, Math.min(t, H - cardH - m));
    const avoid = { top: b.top - 8, left: b.left - 8, right: b.left + b.width + 8, bottom: b.top + b.height + 8 };
    const clear = (t: number, l: number) => l + cw < avoid.left || l > avoid.right || t + cardH < avoid.top || t > avoid.bottom;
    const fits = (t: number, l: number) => t >= m && l >= m && t + cardH <= H - m && l + cw <= W - m;

    const alignX = clampL(b.left + b.width / 2 - cw / 2);
    const alignY = clampT(b.top + b.height / 2 - cardH / 2);
    const options: Record<Side, { top: number; left: number }> = {
        bottom: { top: b.top + b.height + reach, left: alignX },
        top: { top: b.top - reach - cardH, left: alignX },
        right: { top: alignY, left: b.left + b.width + reach + 70 },
        left: { top: alignY, left: b.left - reach - 70 - cw },
    };
    const order: Side[] = [side, ...(['bottom', 'right', 'top', 'left'] as Side[]).filter((s) => s !== side)];
    for (const s of order) {
        const o = options[s];
        if (fits(o.top, o.left) && clear(o.top, o.left)) return o;
    }
    // Opposite corner from the target.
    const right = b.left + b.width / 2 < W / 2;
    const below = b.top + b.height / 2 < H / 2;
    return { top: below ? H - cardH - 32 : 32, left: right ? W - cw - 32 : 32 };
}
