import { useCallback, useSyncExternalStore } from 'react';
import { cacheStoreSync } from '../platform/storage';
import { hasLiquidGlass } from '../theme/platform';

/** One value shared by the tab bar, the box above it and the pages under them. */
function shared<T>(first: () => T) {
    let value: T | undefined;
    const listeners = new Set<() => void>();
    const get = () => (value === undefined ? (value = first()) : value);
    return {
        get,
        set(next: T) { if (get() === next) return; value = next; listeners.forEach((l) => l()); },
        use: () => useSyncExternalStore(useCallback((cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, []), get, get),
    };
}

const ASK_BOX_KEY = 'ask-box-hidden-v1';
const askBox = shared<boolean>(() => { try { return cacheStoreSync.getItem(ASK_BOX_KEY) !== '1'; } catch { return true; } });
const quickAdd = shared(() => false);
const allowed = shared(() => true);

/** Staff who only raise requests have no Assistant, so they get neither the box nor the tab. */
export const setAssistantAllowed = (yes: boolean) => allowed.set(yes);

/** The box to ask the Assistant, above the iPhone tab bar on every tab. Remembered on this phone. */
export const askBoxShowing = () => hasLiquidGlass() && allowed.get() && askBox.get();
export function useAskBox(): boolean {
    const on = askBox.use();
    const ok = allowed.use();
    return hasLiquidGlass() && ok && on;
}
/**
 * An iPhone bar holds five. With the box up that is four tabs and the +. With it hidden, Intelligence takes the fifth place and
 * the + floats just above the bar instead.
 */
export function usePlusAboveBar(): boolean {
    const on = askBox.use();
    return allowed.use() && hasLiquidGlass() && !on;
}
export function setAskBox(show: boolean) {
    askBox.set(show);
    try { if (show) cacheStoreSync.removeItem(ASK_BOX_KEY); else cacheStoreSync.setItem(ASK_BOX_KEY, '1'); } catch { /* kept until the app closes */ }
}

/** The + menu in the bar. */
export const useQuickAddOpen = quickAdd.use;
export const setQuickAddOpen = quickAdd.set;

/** Where the Assistant is right now: its own page while the ask box stands in for the Intelligence tab, otherwise the tab. */
export const assistantRoute = (): '/assistant' | '/bi' => (askBoxShowing() ? '/assistant' : '/bi');
