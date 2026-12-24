import { AppState } from 'react-native';
import { QueryClient, focusManager } from '@tanstack/react-query';
import { createSyncStoragePersister } from '@tanstack/query-sync-storage-persister';
import { cacheStoreSync } from '../platform/storage';
import { isOnline } from './offline/connectivity';

/**
 * Mirrors apps/web/src/lib/queryClient.ts. The policy matters more here, not
 * less: the app is used on Zambian mobile networks, so screens must paint from
 * cache immediately and revalidate behind the user.
 */
export const MAX_CACHE_AGE_MS = 24 * 60 * 60 * 1000;

// React Native has no window focus, so React Query has to be told when the app comes back to the front. Without this a
// screen left open kept showing what it loaded before, while messages captured in the meantime never appeared.
focusManager.setEventListener((setFocused) => {
    const sub = AppState.addEventListener('change', (state) => setFocused(state === 'active'));
    return () => sub.remove();
});

export const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            staleTime: 30 * 1000,
            gcTime: MAX_CACHE_AGE_MS,
            // Once the app knows it is offline, retrying only keeps the spinner up. useOfflineSync reloads the page on reconnect.
            retry: (failures) => isOnline() && failures < 2,
            refetchOnReconnect: true,
        },
    },
});

export const persister = createSyncStoragePersister({
    storage: cacheStoreSync,
    key: 'mwp-query-cache',
    throttleTime: 1000,
});
