import { useSyncExternalStore } from 'react';

/**
 * Home's Assistant box and the floating tab bar become one card while Home is showing.
 * Home turns this on (only while it is the focused tab with the Assistant visible); the custom tab bar reads it.
 */
let joined = false;
const listeners = new Set<() => void>();

export function setJoinedBar(next: boolean) {
    if (joined === next) return;
    joined = next;
    listeners.forEach((l) => l());
}

export function useJoinedBar() {
    return useSyncExternalStore(
        (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
        () => joined,
        () => false,
    );
}
