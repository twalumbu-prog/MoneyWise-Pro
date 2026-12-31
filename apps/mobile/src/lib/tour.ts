import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent, View } from 'react-native';

/**
 * The guided walkthrough's engine. A lesson is a short list of steps; a step points at one element on one screen
 * (`target` is the id of a <TourTarget> wrapped around it) and says what it is for. Nothing is ever locked: the app
 * stays usable behind the card. A `tap` step moves on when the person does the thing, a `next` step has a button.
 */
export interface TourStep {
    target: string;
    /** A second thing to point at on the same step. */
    also?: string;
    /** True when the screen showing the target is open (compared with the current pathname). */
    onScreen: (pathname: string) => boolean;
    /** Where the lesson goes to show this step when the person is somewhere else. */
    route: string;
    title: string | ((did: ReadonlySet<string>) => string);
    body: string;
    advance: 'tap' | 'next';
    /** What to do, on a `tap` step: "Tap Sort now". */
    hint?: string;
    /** The button on a `next` step, when it isn't "Next" or "Done". */
    button?: string;
    /** Once this has happened the card gets out of the way until the next step's screen opens. */
    until?: string;
    /** Said once `until` has happened and the next step is on another page. */
    doneNote?: string;
    /** Left out when its element isn't on the screen. */
    optional?: boolean;
    /** Pinned in place (the bar, a footer button), so the page is never scrolled to reach it. */
    fixed?: boolean;
    /** A second, quieter way on from the card. */
    more?: { label: string; route: string };
}
export interface RunningLesson { id: string; title: string; steps: TourStep[] }

interface TourState { lesson: RunningLesson | null; index: number; did: ReadonlySet<string> }
const IDLE: TourState = { lesson: null, index: 0, did: new Set() };
let state: TourState = IDLE;
const listeners = new Set<() => void>();
const emit = (next: TourState) => { state = next; listeners.forEach((l) => l()); };
type End = (lesson: RunningLesson, how: 'finished' | 'stopped', step: number, did: ReadonlySet<string>) => void;
const enders = new Set<End>();
const end = (how: 'finished' | 'stopped') => {
    const { lesson, index, did } = state;
    if (!lesson) return;
    emit(IDLE);
    enders.forEach((f) => f(lesson, how, index, did));
};

export const tour = {
    start: (lesson: RunningLesson) => { if (lesson.steps.length) emit({ lesson, index: 0, did: new Set() }); },
    stop: () => end('stopped'),
    next: () => {
        if (!state.lesson) return;
        if (state.index + 1 >= state.lesson.steps.length) end('finished');
        else emit({ ...state, index: state.index + 1 });
    },
    back: () => { if (state.lesson && state.index > 0) emit({ ...state, index: state.index - 1 }); },
    /** Something a lesson waits for has really been done (a payment sorted). */
    did: (what: string) => { if (state.lesson && !state.did.has(what)) emit({ ...state, did: new Set([...state.did, what]) }); },
    state: () => state,
    onEnd: (f: End) => { enders.add(f); return () => { enders.delete(f); }; },
};

const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
export function useTour() {
    const s = useSyncExternalStore(subscribe, tour.state, tour.state);
    return { lesson: s.lesson, index: s.index, did: s.did, step: s.lesson?.steps[s.index] ?? null, total: s.lesson?.steps.length ?? 0 };
}

/** For a screen: get ready when the walkthrough is about to point at one of these (open the right toggle, say). */
export function useTourReady(targets: string[], ready: () => void) {
    const { step } = useTour();
    const run = useRef(ready);
    run.current = ready;
    const wanted = !!step && targets.includes(step.target);
    useEffect(() => { if (wanted) run.current(); }, [wanted, step]);
}

// ── Where each highlighted element is on screen ───────────────────────────────
export interface Rect { x: number; y: number; width: number; height: number }
const targets = new Map<string, Set<View>>();

export const registerTarget = (id: string, view: View) => {
    const set = targets.get(id) ?? new Set<View>();
    set.add(view); targets.set(id, set);
    return () => { set.delete(view); if (set.size === 0) targets.delete(id); };
};

const measure = (view: View): Promise<Rect | null> => new Promise((resolve) => {
    let done = false;
    const finish = (r: Rect | null) => { if (!done) { done = true; resolve(r); } };
    setTimeout(() => finish(null), 400);
    try {
        view.measureInWindow((x, y, width, height) => finish(width > 0 && height > 0 ? { x, y, width, height } : null));
    } catch { finish(null); }
});

/** The on-screen rectangle of a target, or null when it isn't mounted / visible. The copy on the top screen wins. */
export const measureTarget = async (id: string): Promise<Rect | null> => {
    const all = await Promise.all(Array.from(targets.get(id) ?? []).reverse().map(measure));
    return all.find(Boolean) ?? null;
};

// ── Scrolling a page so the element can be seen ───────────────────────────────
const scrollers = new Map<string, (dy: number) => void>();
export const scrollPage = (path: string, dy: number) => scrollers.get(path)?.(dy);

/** Spread the result on a page's ScrollView: the walkthrough can then bring what it points at into view. */
export function useTourScroll(path: string) {
    const ref = useRef<any>(null);
    const at = useRef(0);
    useEffect(() => {
        const go = (dy: number) => {
            const y = Math.max(0, at.current + dy);
            // A list scrolls by offset, a scroll view by position.
            if (ref.current?.scrollToOffset) ref.current.scrollToOffset({ offset: y, animated: true });
            else ref.current?.scrollTo?.({ y, animated: true });
        };
        scrollers.set(path, go);
        return () => { if (scrollers.get(path) === go) scrollers.delete(path); };
    }, [path]);
    const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => { at.current = e.nativeEvent.contentOffset.y; }, []);
    return { ref, onScroll, scrollEventThrottle: 32 };
}

const TABS = ['/', '/wallet', '/reporting', '/menu', '/bi'];
/** To a tab without leaving pages stacked over it; to anything else on top of where the person is. */
export function goTo(router: { canDismiss(): boolean; dismissAll(): void; navigate(r: any): void; push(r: any): void }, route: string) {
    if (TABS.includes(route.split('?')[0])) { if (router.canDismiss()) router.dismissAll(); router.navigate(route); }
    else router.push(route);
}
