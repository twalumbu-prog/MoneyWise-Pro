import { useCallback, useEffect } from 'react';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { usePersonalAccount } from '../hooks/usePersonalAccount';

/**
 * A personal account finishes every money task on Grow, to see what it did to the plan. Grow is a toggle on the Home
 * tab, not a route, so the request is held here until Home picks it up.
 */
let pending = false;
let listener: (() => void) | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

/**
 * Time for a pop-up to finish closing (a SheetModal slides out for 240ms). Leaving a screen while its pop-up is still
 * up can leave an invisible layer on iOS that swallows every tap until the app is restarted.
 */
const POPUP_CLOSE_MS = 500;

/** Home: calls `show` when a finished task asked for Grow, including one asked for before Home was on screen. */
export function useGrowRequest(show: () => void) {
    useEffect(() => {
        const take = () => { if (pending) { pending = false; show(); } };
        listener = take;
        take();
        return () => { if (listener === take) listener = null; };
    }, [show]);
}

/** `finish(otherwise)` at the end of a money task: a personal account goes to Grow; a business does what it did before. */
export function useFinishToGrow() {
    const router = useRouter();
    const qc = useQueryClient();
    const { isPersonal } = usePersonalAccount();
    return useCallback((otherwise: () => void) => {
        if (!isPersonal) { otherwise(); return; }
        void qc.invalidateQueries();
        // Callers close their pop-up in the same tick as calling this, so wait for it to be gone before moving.
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
            timer = null;
            pending = true;
            if (router.canDismiss()) router.dismissAll();
            router.navigate('/(tabs)' as any);
            listener?.();
        }, POPUP_CLOSE_MS);
    }, [isPersonal, router, qc]);
}
