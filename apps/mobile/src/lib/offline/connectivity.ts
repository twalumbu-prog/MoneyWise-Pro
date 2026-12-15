import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import Constants from 'expo-constants';

/**
 * Is the phone really able to reach MoneyWise? "Wi-Fi connected" is not the answer on Zambian networks: a phone can show signal and
 * still move nothing. So this asks the only question that matters: does the API answer? (Any answer counts, even an error page.)
 *
 * It needs no native module, so it works in the app as it is installed today. It learns about outages two ways: a small ping every
 * few seconds while the app is open (faster while offline, so recovery is noticed quickly), and from the app's own requests: when one
 * fails at the network level the app is marked offline straight away.
 */

const API_URL: string = ((Constants.expoConfig?.extra as any)?.apiUrl ?? '').replace(/\/$/, '');
const SUPABASE_URL: string = ((Constants.expoConfig?.extra as any)?.supabaseUrl ?? '').replace(/\/$/, '');
const PING_ONLINE_MS = 30_000;
const PING_OFFLINE_MS = 8_000;
// A sleeping API (a cold start) can take several seconds to answer, and that is not "offline"; the sign-in server never sleeps.
const PING_TIMEOUT_MS = 8_000;
/** A second look before saying "offline": one slow or dropped ping is not an outage. */
const RECHECK_MS = 1_500;

let online = true;
const listeners = new Set<() => void>();
const transitions = new Set<(online: boolean) => void>();

function set(next: boolean) {
    if (next === online) return;
    online = next;
    listeners.forEach((l) => l());
    transitions.forEach((t) => t(next));
}

export const isOnline = () => online;
export const markOffline = () => set(false);
export const markOnline = () => set(true);

/** Runs when the phone goes offline or comes back. Returns a function that stops listening. */
export const onConnectivityChange = (fn: (online: boolean) => void) => { transitions.add(fn); return () => { transitions.delete(fn); }; };

/** True for the errors a dropped connection produces (not for the server saying no). */
export function isNetworkError(e: unknown): boolean {
    const msg = String((e as any)?.message ?? e ?? '');
    return e instanceof TypeError || /network request failed|failed to fetch|network error|timed out|timeout|aborted|load failed|offline/i.test(msg);
}

/**
 * Asks both servers the app depends on (the API and sign-in) and takes the first answer. Two addresses, because a connection to one
 * can stay dead after the phone changes network while the other works, which kept the app saying "offline" until it was restarted.
 * Every address is different each time, so a stored copy of an old answer can never pass for a live one.
 */
function ping(): Promise<boolean> {
    const urls = [`${API_URL}/?ping=${Date.now()}`, ...(SUPABASE_URL ? [`${SUPABASE_URL}/auth/v1/health?ping=${Date.now()}`] : [])];
    const ctrl = new AbortController();
    return new Promise<boolean>((resolve) => {
        let left = urls.length;
        const finish = (ok: boolean) => { clearTimeout(t); resolve(ok); ctrl.abort(); };
        const t = setTimeout(() => finish(false), PING_TIMEOUT_MS);
        urls.forEach((u) => {
            fetch(u, { method: 'GET', cache: 'no-store', signal: ctrl.signal })
                .then(() => finish(true), () => { left -= 1; if (left === 0) finish(false); });
        });
    });
}

let probing: Promise<boolean> | null = null;
/**
 * Asks whether MoneyWise can be reached right now. While online, it takes two failed pings in a row to say "offline".
 * One check at a time: an old, slow failure must not overwrite a newer success.
 */
export function probe(): Promise<boolean> {
    if (!API_URL) return Promise.resolve(online);
    if (probing) return probing;
    probing = (async () => {
        let ok = await ping();
        if (!ok && online) {
            await new Promise((r) => setTimeout(r, RECHECK_MS));
            ok = await ping();
        }
        if (ok) markOnline(); else markOffline();
        return ok;
    })().finally(() => { probing = null; });
    return probing;
}

let started = false;
let timer: ReturnType<typeof setTimeout> | null = null;
function schedule() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
        if (AppState.currentState === 'active') await probe();
        schedule();
    }, online ? PING_ONLINE_MS : PING_OFFLINE_MS);
}

/** Starts watching. Safe to call more than once. */
export function startConnectivityWatch() {
    if (started) return;
    started = true;
    void probe();
    schedule();
    AppState.addEventListener('change', (s) => { if (s === 'active') void probe(); });
    // Re-time the ping whenever the state flips (fast while offline).
    transitions.add(() => schedule());
}

export function useOnline(): boolean {
    return useSyncExternalStore(
        (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
        () => online,
        () => true,
    );
}
