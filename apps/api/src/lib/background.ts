/**
 * Keep a promise running after the response has been sent. On Cloudflare the worker entry registers a hook that hands
 * the promise to the request's own waitUntil; on a normal Node server (local development) the process stays up, so it simply runs.
 */
let hook: ((p: Promise<unknown>) => void) | null = null;
export const setBackgroundHook = (fn: ((p: Promise<unknown>) => void) | null): void => { hook = fn; };

export function waitUntil(p: Promise<unknown>): void {
    if (hook) { hook(p); return; }
    p.catch((e) => console.error('[Background] work after the reply failed:', e));
}
