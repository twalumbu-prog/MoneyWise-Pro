/**
 * Authenticated API client, shared by the web app and the native app.
 *
 * Moved verbatim from apps/web/src/lib/api.ts. The resilience logic here was
 * hard-won against real auth-lock contention and flaky carriers, so it is
 * deliberately unchanged — only the four browser touchpoints were swapped for
 * the Platform adapter: env, supabase, telemetry, and now()/randomUUID().
 */

import { getCore } from '../platform';
import { ApiError } from './ApiError';

// ── In-memory access-token cache ─────────────────────────────────────────────
// supabase.auth.getSession() serializes on an auth lock (navigator.locks). A
// burst of parallel apiFetch calls (e.g. the dashboard loading several endpoints
// at once) can queue behind an in-flight token refresh and each hit the getSession
// timeout below. Caching the current token in memory — kept fresh by
// onAuthStateChange — lets those parallel calls skip getSession entirely, which is
// the contention that used to cascade into a forced sign-out.
let cachedToken: string | null = null;
let cachedTokenExpiresAt = 0; // epoch seconds
let listenerInstalled = false;

/**
 * Installed on first use rather than at module load. The web build used a
 * top-level side effect, which is safe under Vite's import order but would
 * race `configureCore` here — core modules must not touch the host before the
 * host has finished handing itself over.
 */
function ensureTokenCache(): void {
    if (listenerInstalled) return;
    listenerInstalled = true;
    try {
        getCore().supabase.auth.getSession().then(({ data }: any) => {
            if (data?.session) {
                cachedToken = data.session.access_token ?? null;
                cachedTokenExpiresAt = data.session.expires_at ?? 0;
            }
        }).catch(() => {});
    } catch {
        // Non-fatal if platform not initialized yet
    }
    getCore().supabase.auth.onAuthStateChange((event, session) => {
        if (event === 'SIGNED_OUT' || !session) {
            cachedToken = null;
            cachedTokenExpiresAt = 0;
        } else {
            cachedToken = session.access_token ?? null;
            cachedTokenExpiresAt = session.expires_at ?? 0;
        }
    });
}

function cachedTokenIsFresh(): boolean {
    // 30s guard so we never hand out a token that's about to expire mid-request.
    return !!cachedToken && cachedTokenExpiresAt - Date.now() / 1000 > 30;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
    return Promise.race([
        promise,
        new Promise<T>((_, reject) => setTimeout(() => reject(new Error(label)), ms)),
    ]);
}

// ── Deduped token refresh ────────────────────────────────────────────────────
// Distinguishes a genuinely-dead session (refresh token rejected) from a transient
// Supabase Auth hiccup (network / 5xx / timeout). Only the former should ever sign
// the user out; the latter must preserve the session so a valid user isn't kicked
// out over a momentary blip. Mirrors the backend's transient-error handling.
type RefreshResult =
    | { status: 'refreshed'; token: string }
    | { status: 'invalid' }    // refresh token rejected → session genuinely gone
    | { status: 'transient' }; // network/5xx/timeout → Auth degraded, keep session

let inFlightRefresh: Promise<RefreshResult> | null = null;

function refreshAccessToken(): Promise<RefreshResult> {
    // Collapse concurrent refreshes (a storm of parallel 401s) into one network call.
    if (!inFlightRefresh) {
        inFlightRefresh = (async (): Promise<RefreshResult> => {
            try {
                const { data, error }: any = await withTimeout(
                    getCore().supabase.auth.refreshSession(), 12000, 'Refresh timeout'
                );
                if (error) {
                    // auth-js tags network / 5xx failures as retryable. Anything else
                    // (invalid / expired / missing refresh token) means the session is dead.
                    return error.name === 'AuthRetryableFetchError'
                        ? { status: 'transient' }
                        : { status: 'invalid' };
                }
                const token = data?.session?.access_token;
                if (token) {
                    cachedToken = token;
                    cachedTokenExpiresAt = data?.session?.expires_at ?? 0;
                }
                return token ? { status: 'refreshed', token } : { status: 'invalid' };
            } catch {
                // Our own timeout, or a thrown network error → treat as transient.
                return { status: 'transient' };
            }
        })();
        // Clear the singleton once settled so a later 401 can refresh again.
        inFlightRefresh.finally(() => { inFlightRefresh = null; });
    }
    return inFlightRefresh;
}

async function getAccessToken(): Promise<string | null> {
    if (cachedTokenIsFresh()) return cachedToken;
    try {
        const result: any = await withTimeout(getCore().supabase.auth.getSession(), 12000, 'Session fetch timeout');
        const token = result?.data?.session?.access_token;
        if (token) {
            cachedToken = token;
            cachedTokenExpiresAt = result?.data?.session?.expires_at ?? 0;
            return token;
        }
        return null;
    } catch (err) {
        // getSession hung on the auth lock. Rather than fire a token-less request
        // (guaranteed 401 → forced logout), try a direct refresh to recover a token.
        console.warn('[API Client] Session fetch failed or timed out; attempting refresh:', err);
        const refresh = await refreshAccessToken();
        return refresh.status === 'refreshed' ? refresh.token : null;
    }
}

// ── This device's active organization ────────────────────────────────────────
// The server's stored "active organization" is ONE value per person, so switching on one device used
// to switch every other device signed in as the same user. Each client now remembers the organization
// it is working in and sends it on every request; the server verifies membership before honouring it.
let activeOrganizationId: string | null = null;

export function setActiveOrganizationId(id: string | null): void {
    activeOrganizationId = id;
}

/** The organization this device is working in, for requests that don't go through apiFetch (e.g. streams). */
export function getActiveOrganizationId(): string | null {
    return activeOrganizationId;
}

function sendRequest(path: string, options: RequestInit, token: string | null) {
    const apiUrl = getCore().env.apiUrl;
    const headers = {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(activeOrganizationId ? { 'x-organization-id': activeOrganizationId } : {}),
        ...options.headers,
    };
    return fetch(`${apiUrl}${path.startsWith('/') ? path : `/${path}`}`, { ...options, headers });
}

// Strip volatile segments (UUIDs, numeric ids, long tokens) and query strings so
// endpoints group cleanly in PostHog rather than one series per record id.
function normalizeEndpoint(path: string): string {
    return path
        .split('?')[0]
        .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
        .replace(/\/\d+(?=\/|$)/g, '/:id')
        .replace(/\/[A-Za-z0-9_-]{20,}(?=\/|$)/g, '/:token');
}

/**
 * Timing wrapper around the real fetch logic. Fires `api_fetch_succeeded` /
 * `api_fetch_failed` with endpoint + duration_ms so post-login data-load
 * latency is measurable in PostHog (login was instrumented; data loads weren't).
 * Pure observation layer — return value and thrown errors pass through unchanged.
 */
export async function apiFetch(path: string, options: RequestInit = {}): Promise<Response> {
    const core = getCore();
    const start = core.now();
    const baseProps = {
        workflow_id: core.randomUUID(),
        endpoint: normalizeEndpoint(path),
        method: (options.method || 'GET').toUpperCase(),
    };
    try {
        const response = await doApiFetch(path, options);
        core.telemetry.track('api', 'fetch', 'succeeded', {
            ...baseProps,
            status_code: response.status,
            duration_ms: Math.round(core.now() - start),
        });
        return response;
    } catch (err: any) {
        core.telemetry.track('api', 'fetch', 'failed', {
            ...baseProps,
            duration_ms: Math.round(core.now() - start),
            error_code: err?.code || err?.name || 'UNKNOWN',
            error_message: String(err?.message || err).slice(0, 500),
        });
        throw err;
    }
}

async function doApiFetch(path: string, options: RequestInit = {}): Promise<Response> {
    ensureTokenCache();

    const token = await getAccessToken();
    let response = await sendRequest(path, options, token);

    if (response.status === 401) {
        // A 401 is NOT proof the session is dead. Most 401s here are self-inflicted:
        // getSession lost a race with a token refresh (auth-lock contention), or a
        // backgrounded tab's token expired, so we sent a stale/absent token. Attempt
        // exactly ONE refresh + retry before doing anything destructive.
        let refresh = await refreshAccessToken();
        if (refresh.status === 'transient') {
            // Coming back from the background the radio is often still waking up, so the very
            // first refresh fails at the network level. One short pause and a second attempt turns
            // that "Unauthorized" into a normal request instead of making the user press again.
            await new Promise((r) => setTimeout(r, 1500));
            refresh = await refreshAccessToken();
        }
        if (refresh.status === 'refreshed') {
            response = await sendRequest(path, options, refresh.token);
        }

        if (response.status === 401) {
            if (refresh.status === 'invalid') {
                // The refresh token itself was rejected — the session is genuinely
                // gone. Only now is a sign-out correct. The onAuthStateChange listener
                // in AuthContext handles the state reset + redirect to login.
                console.warn('[API Client] Session invalid. Signing out...');
                await getCore().supabase.auth.signOut();
            } else {
                // Transient Auth degradation (or a fresh token bounced by a backend
                // mid-deploy). Keep the session and let the caller retry — do NOT
                // kick a valid user out over a momentary blip.
                console.warn('[API Client] Transient 401 — keeping session, not signing out.');
            }
            throw new Error('Unauthorized');
        }
    }

    if (!response.ok) {
        const contentType = response.headers.get('content-type');
        if (contentType && contentType.includes('application/json')) {
            const errorData = await response.json();
            let errorMsg = '';
            const rawError = errorData.error || errorData.message;
            if (rawError && typeof rawError === 'object') {
                errorMsg = rawError.Fault?.Error?.[0]?.Detail
                    || rawError.Fault?.Error?.[0]?.Message
                    || rawError.message
                    || JSON.stringify(rawError);
            } else {
                errorMsg = rawError || `API Error: ${response.status}`;
            }
            throw new ApiError(errorMsg, response.status, errorData, path);
        } else {
            const text = await response.text();
            // A 404 is "route not deployed yet" — expected during rollouts and handled by callers; only a
            // genuine server error deserves an error-level log (React Native shows those as a red box).
            (response.status === 404 ? console.warn : console.error)('[API Client] Non-JSON error response:', response.status, text.slice(0, 200));
            // An HTML body means the request never reached our API handlers (an unknown route
            // on an older deployment, or a gateway/platform error page) — say that instead of
            // surfacing a bare status line.
            const friendly =
                response.status === 404 ? 'This isn\u2019t available on the server yet. Please try again shortly or update the app.'
                : response.status >= 500 ? 'The server had a problem. Please try again in a moment.'
                : `API Error: ${response.status} ${response.statusText}`;
            throw new ApiError(
                friendly,
                response.status,
                { error: text.slice(0, 500) },
                path,
            );
        }
    }

    return response;
}

/** Convenience for the overwhelmingly common `await (await apiFetch(x)).json()`. */
export async function apiJson<T = any>(path: string, options: RequestInit = {}): Promise<T> {
    const response = await apiFetch(path, options);
    return response.json() as Promise<T>;
}
