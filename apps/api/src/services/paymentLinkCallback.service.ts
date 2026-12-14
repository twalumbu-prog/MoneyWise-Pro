/**
 * Optional return URL + paid-callback for payment links (integrating apps such as an eBallot).
 *
 * - validateLinkUrl / normalizeOrigin: pure URL rules (https only, localhost over http outside production,
 *   <=500 chars, no credentials, origin must be on the organisation's allowlist => no open redirects,
 *   no callbacks to arbitrary hosts).
 * - signCallback: HMAC-SHA256 over `${t}.${body}`; header `X-MoneyWise-Signature: t=<unix>,v1=<hex>`.
 * - deliverCallback: short timeout, retries with backoff, never throws.
 * - notifyPaymentLinkPaid: called once by markPaymentLinkPaid after the atomic ACTIVE->PAID flip, so each
 *   link is notified exactly once whichever path settled it. Always non-fatal.
 */
import crypto from 'crypto';
import { supabase } from '../lib/supabase';

export const MAX_URL_LENGTH = 500;
export const CALLBACK_TIMEOUT_MS = 5000;
export const CALLBACK_RETRY_DELAYS_MS = [1000, 4000, 15000]; // 4 attempts in all
export const SIGNATURE_HEADER = 'X-MoneyWise-Signature';

const isProduction = () => process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production';
const isLocalHost = (h: string) => h === 'localhost' || h === '127.0.0.1';

type Parsed = { ok: true; url: URL } | { ok: false; error: string };

function parseUrl(raw: unknown, field: string): Parsed {
    if (typeof raw !== 'string' || !raw.trim()) return { ok: false, error: `\`${field}\` must be a non-empty string` };
    const s = raw.trim();
    if (s.length > MAX_URL_LENGTH) return { ok: false, error: `\`${field}\` must be at most ${MAX_URL_LENGTH} characters` };
    let url: URL;
    try { url = new URL(s); } catch { return { ok: false, error: `\`${field}\` must be a valid absolute URL` }; }
    if (url.username || url.password) return { ok: false, error: `\`${field}\` must not contain credentials` };
    const okScheme = url.protocol === 'https:' || (url.protocol === 'http:' && !isProduction() && isLocalHost(url.hostname));
    if (!okScheme) {
        return { ok: false, error: `\`${field}\` must start with https://${isProduction() ? '' : ' (http://localhost and http://127.0.0.1 are allowed outside production)'}` };
    }
    return { ok: true, url };
}

/** Normalises a user-supplied allowlist entry to a bare origin, or returns an error message. */
export function normalizeOrigin(raw: unknown): { ok: true; origin: string } | { ok: false; error: string } {
    const p = parseUrl(raw, 'origin');
    if (!p.ok) return p;
    return { ok: true, origin: p.url.origin };
}

/** Validates a redirect/callback URL for a link: well-formed AND on the organisation's allowlist. */
export function validateLinkUrl(raw: unknown, field: string, allowedOrigins: string[] | null | undefined): { ok: true; value: string } | { ok: false; error: string } {
    const p = parseUrl(raw, field);
    if (!p.ok) return p;
    const allowed = (allowedOrigins ?? []).map(o => { const n = normalizeOrigin(o); return n.ok ? n.origin : null; }).filter(Boolean);
    if (!allowed.includes(p.url.origin)) {
        return { ok: false, error: `\`${field}\` origin ${p.url.origin} is not on this organisation's allowed origins. Add it under Developer settings (PUT /developer/payment-link-settings) first.` };
    }
    return { ok: true, value: p.url.toString() };
}

export const generateCallbackSecret = () => `whsec_${crypto.randomBytes(24).toString('hex')}`;

/** The org's signing secret, creating one the first time it is needed. Returns null if it cannot be read or stored. */
export async function getOrCreateCallbackSecret(orgId: string): Promise<string | null> {
    const { data } = await supabase.from('organizations').select('link_callback_secret').eq('id', orgId).maybeSingle();
    if ((data as any)?.link_callback_secret) return (data as any).link_callback_secret;
    const secret = generateCallbackSecret();
    // Only set when still empty, so concurrent callers converge on one secret.
    await supabase.from('organizations').update({ link_callback_secret: secret }).eq('id', orgId).is('link_callback_secret', null);
    const { data: again } = await supabase.from('organizations').select('link_callback_secret').eq('id', orgId).maybeSingle();
    return (again as any)?.link_callback_secret ?? null;
}

export function signCallback(secret: string, timestamp: number, body: string): string {
    const v1 = crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
    return `t=${timestamp},v1=${v1}`;
}

/** For integrators/tests: true when `header` is a valid signature of `body` (optionally rejecting stale timestamps). */
export function verifyCallbackSignature(secret: string, header: string, body: string, toleranceSeconds?: number): boolean {
    const parts = Object.fromEntries(String(header).split(',').map(p => p.trim().split('=') as [string, string]));
    const t = Number(parts.t);
    if (!Number.isFinite(t) || !parts.v1) return false;
    if (toleranceSeconds && Math.abs(Date.now() / 1000 - t) > toleranceSeconds) return false;
    const expected = crypto.createHmac('sha256', secret).update(`${t}.${body}`).digest();
    const got = Buffer.from(parts.v1, 'hex');
    return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}

export interface CallbackPayload { id: string; status: 'PAID'; amount: number; currency: string; reference: string | null; paid_at: string | null }

export interface DeliverDeps {
    fetchImpl?: (url: string, init: any) => Promise<{ status: number }>;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
}

/** POSTs the signed payload. Retries on network error / timeout / non-2xx. Never throws. Returns true on a 2xx. */
export async function deliverCallback(url: string, secret: string, payload: CallbackPayload, deps: DeliverDeps = {}): Promise<boolean> {
    const fetchImpl = deps.fetchImpl ?? ((u: string, init: any) => fetch(u, init));
    const sleep = deps.sleep ?? ((ms: number) => new Promise(r => setTimeout(r, ms)));
    const body = JSON.stringify(payload);
    for (let attempt = 0; attempt <= CALLBACK_RETRY_DELAYS_MS.length; attempt++) {
        try {
            const ts = Math.floor((deps.now ? deps.now() : Date.now()) / 1000);
            const res = await fetchImpl(url, {
                method: 'POST',
                redirect: 'manual', // never follow a redirect off the allowlisted origin
                signal: AbortSignal.timeout(CALLBACK_TIMEOUT_MS),
                headers: { 'Content-Type': 'application/json', 'User-Agent': 'MoneyWise-Callback/1', [SIGNATURE_HEADER]: signCallback(secret, ts, body) },
                body,
            });
            if (res.status >= 200 && res.status < 300) return true;
            console.warn(`[PaymentLinkCallback] ${payload.id} attempt ${attempt + 1} got HTTP ${res.status}`);
        } catch (err: any) {
            console.warn(`[PaymentLinkCallback] ${payload.id} attempt ${attempt + 1} failed: ${err?.message}`);
        }
        if (attempt < CALLBACK_RETRY_DELAYS_MS.length) await sleep(CALLBACK_RETRY_DELAYS_MS[attempt]);
    }
    console.error(`[PaymentLinkCallback] ${payload.id} gave up after ${CALLBACK_RETRY_DELAYS_MS.length + 1} attempts`);
    return false;
}

/**
 * Sends the paid-callback for links that were just flipped to PAID. Reads the new columns separately from the
 * settlement update (so settlement never depends on them), re-checks the allowlist (removing an origin stops
 * callbacks to it), and swallows every error.
 */
export async function notifyPaymentLinkPaid(orgId: string, linkIds: string[], deps: DeliverDeps = {}): Promise<void> {
    try {
        if (!linkIds.length) return;
        const { data: links, error } = await supabase
            .from('payment_links')
            .select('id, amount, reference, paid_at, callback_url')
            .eq('organization_id', orgId)
            .in('id', linkIds)
            .not('callback_url', 'is', null);
        if (error) { console.warn('[PaymentLinkCallback] lookup failed:', error.message); return; }
        if (!links?.length) return;
        const { data: org } = await supabase.from('organizations').select('link_allowed_origins, link_callback_secret').eq('id', orgId).maybeSingle();
        const secret = (org as any)?.link_callback_secret || await getOrCreateCallbackSecret(orgId);
        if (!secret) { console.warn(`[PaymentLinkCallback] no signing secret for org ${orgId}; skipped`); return; }
        for (const l of links as any[]) {
            const v = validateLinkUrl(l.callback_url, 'callback_url', (org as any)?.link_allowed_origins);
            if (!v.ok) { console.warn(`[PaymentLinkCallback] ${l.id} skipped: ${v.error}`); continue; }
            await deliverCallback(v.value, secret, {
                id: l.id, status: 'PAID', amount: Number(l.amount), currency: 'ZMW', reference: l.reference ?? null, paid_at: l.paid_at ?? null,
            }, deps);
        }
    } catch (err: any) {
        console.error('[PaymentLinkCallback] notify error (non-fatal):', err?.message);
    }
}
