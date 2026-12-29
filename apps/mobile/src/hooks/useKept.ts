import { useCallback, useSyncExternalStore } from 'react';

const kept = new Map<string, unknown>();
const listeners = new Map<string, Set<() => void>>();

/**
 * State that outlives the screen (until the app closes), so a page that is opened and closed again carries on where it was — even
 * something still arriving. Put who it belongs to in the key. `initial` must be a constant, not made on each render.
 */
export function useKept<T>(key: string, initial: T): [T, (next: T | ((prev: T) => T)) => void] {
    const read = useCallback(() => (kept.has(key) ? kept.get(key) as T : initial), [key, initial]);
    const subscribe = useCallback((cb: () => void) => {
        const set = listeners.get(key) ?? new Set();
        listeners.set(key, set.add(cb));
        return () => { set.delete(cb); };
    }, [key]);
    const value = useSyncExternalStore(subscribe, read, read);
    const write = useCallback((next: T | ((prev: T) => T)) => {
        kept.set(key, typeof next === 'function' ? (next as (prev: T) => T)(read()) : next);
        listeners.get(key)?.forEach((l) => l());
    }, [key, read]);
    return [value, write];
}
