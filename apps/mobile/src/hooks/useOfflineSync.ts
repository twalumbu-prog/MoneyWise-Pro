import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '../context/AuthContext';
import { queryClient } from '../lib/queryClient';
import { isNetworkError, isOnline, onConnectivityChange, probe, startConnectivityWatch } from '../lib/offline/connectivity';
import { flushOutbox, useOutbox } from '../lib/offline/outbox';
import { useOnline } from '../lib/offline/connectivity';
import { hideSystemStatus, syncLiveActivity } from '../lib/offline/liveActivity';

/**
 * Keeps the phone's picture of "can I reach MoneyWise?" up to date and sends whatever was saved on the phone while it couldn't.
 * Mounted once, in the root layout. No UI of its own (see OfflineIndicator).
 */
export function useOfflineSync() {
    const { user, organizationId } = useAuth();
    const online = useOnline();
    const waiting = useOutbox().filter((i) => !i.failed).length;
    const ctx = useRef<{ userId: string; orgId: string | null } | null>(null);
    ctx.current = user ? { userId: user.id, orgId: organizationId } : null;

    // 1. Watch the connection, and learn from the app's own requests.
    useEffect(() => {
        startConnectivityWatch();
        return queryClient.getQueryCache().subscribe((ev) => {
            if (ev.type !== 'updated') return;
            const a = ev.action as any;
            // A failed request is a hint, not proof (a slow server times out too): check properly before saying "offline".
            // 'failed' is each attempt, 'error' only the last one: checking on the first failure says "offline" seconds sooner.
            if ((a.type === 'failed' || a.type === 'error') && isNetworkError(a.error)) { if (isOnline()) void probe(); }
            // A success is a hint too: some screens load from the phone itself, and those succeed with no connection at all.
            else if (a.type === 'success' && !a.manual && !isOnline()) void probe();
        });
    }, []);

    // The Dynamic Island / lock screen indicator follows the same state (iPhone, app version 0.8.0+;
    // Android phones with their own island).
    useEffect(() => {
        void syncLiveActivity(online, waiting);
        const sub = AppState.addEventListener('change', (s) => {
            if (s === 'background') hideSystemStatus();
            else if (s === 'active' && !isOnline()) void syncLiveActivity(false, waiting);
        });
        return () => sub.remove();
    }, [online, waiting]);

    // 2. Send saved items: when signed in, when the connection comes back, and when the app is opened again.
    useEffect(() => {
        const run = () => { if (ctx.current && isOnline()) void flushOutbox(ctx.current); };
        run();
        const off = onConnectivityChange((on) => {
            if (!on) return;
            run();
            // Pages that failed or went stale while offline load themselves again.
            void queryClient.refetchQueries({ type: 'active', stale: true });
        });
        const again = setInterval(run, 60_000); // anything a brief drop left behind
        const sub = AppState.addEventListener('change', (s) => { if (s === 'active') run(); });
        return () => { off(); clearInterval(again); sub.remove(); };
    }, [user?.id, organizationId]);
}
