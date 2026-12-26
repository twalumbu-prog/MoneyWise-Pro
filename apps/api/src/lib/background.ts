import { waitUntil as vercelWaitUntil } from '@vercel/functions';

/**
 * Keep a promise running after the response has been sent. On Vercel that is Vercel's own waitUntil; on Cloudflare the worker entry
 * registers a hook that hands the promise to the request's own waitUntil.
 */
let hook: ((p: Promise<unknown>) => void) | null = null;
export const setBackgroundHook = (fn: ((p: Promise<unknown>) => void) | null): void => { hook = fn; };

export function waitUntil(p: Promise<unknown>): void {
    if (hook) { hook(p); return; }
    vercelWaitUntil(p);
}
