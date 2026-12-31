import { useSyncExternalStore } from 'react';
import { cacheStoreSync } from '../platform/storage';
import type { Place } from './lessons';

/**
 * What this person has been offered, taken and shown, kept on the phone per login and workspace. An offer is made once:
 * whatever the answer, it isn't made again, and the lesson stays in Menu under Learn.
 */
export interface LearnState {
    /** The answer to each offer. */
    offers: Partial<Record<Place, 'yes' | 'no'>>;
    /** Lessons finished. */
    done: string[];
    /** Tips shown in the morning summary. */
    tips: string[];
    /** The day the first offer was answered (YYYY-MM-DD). */
    since?: string;
}
const EMPTY: LearnState = { offers: {}, done: [], tips: [] };
const keyFor = (who: string) => `learn-v1:${who}`;

let who = '';
let state: LearnState = EMPTY;
const listeners = new Set<() => void>();
const set = (next: LearnState) => {
    state = next;
    if (who) try { cacheStoreSync.setItem(keyFor(who), JSON.stringify(next)); } catch { /* kept until the app closes */ }
    listeners.forEach((l) => l());
};
const add = (list: string[], ids: string[]) => Array.from(new Set([...list, ...ids]));

export const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const learn = {
    /** Which person's record this is. Called whenever the login or workspace changes. */
    open: (next: string) => {
        if (next === who) return;
        who = next;
        try { state = { ...EMPTY, ...(JSON.parse(cacheStoreSync.getItem(keyFor(next)) || 'null') ?? {}) }; } catch { state = EMPTY; }
        listeners.forEach((l) => l());
    },
    get: () => state,
    answer: (place: Place, yes: boolean) => set({ ...state, offers: { ...state.offers, [place]: yes ? 'yes' : 'no' }, since: state.since ?? localDay() }),
    finished: (ids: string[]) => set({ ...state, done: add(state.done, ids) }),
    /** Sign-up runs before a record is open for this person, so this is kept on its own. */
    sortedAtSignUp: (userId: string) => { try { cacheStoreSync.setItem(sortedKey(userId), '1'); } catch { /* the lesson then shows the example */ } },
    didSortAtSignUp: (userId: string) => { try { return cacheStoreSync.getItem(sortedKey(userId)) === '1'; } catch { return false; } },
    tipShown: (id: string) => set({ ...state, tips: add(state.tips, [id]) }),
};

export const useLearnState = () => useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, learn.get, learn.get);

// Sorted real payments while signing up (Android), so the first lesson doesn't offer an example of it.
const sortedKey = (userId: string) => `learn-sorted-at-sign-up:${userId}`;
// "Show me around" chosen on the last page of onboarding: held until Home is on screen.
let waiting = false;
export const startWhenHome = () => { waiting = true; };
export const takeStart = () => { const w = waiting; waiting = false; return w; };

// Grow is a toggle on Home, not a page of its own, so Home says when it is showing.
let grow = false;
const growListeners = new Set<() => void>();
export const setGrowShowing = (on: boolean) => { if (grow !== on) { grow = on; growListeners.forEach((l) => l()); } };
export const useGrowShowing = () => useSyncExternalStore((cb) => { growListeners.add(cb); return () => { growListeners.delete(cb); }; }, () => grow, () => grow);
