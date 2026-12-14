import crypto from 'crypto';
import { supabase } from '../lib/supabase';
import { encryptToken } from '../lib/tokenCrypto';

/**
 * Meta messaging (WhatsApp Cloud API, Messenger, Instagram DMs).
 *
 * Env (set on the PROD API — webhooks are delivered there):
 *   META_APP_ID, META_APP_SECRET        Meta developer app credentials
 *   META_WEBHOOK_VERIFY_TOKEN           any random string; entered in the app's webhook config
 *   META_GRAPH_VERSION                  optional, default v21.0
 *   MESSAGING_TOKEN_KEY                 32-byte key for token encryption at rest
 *   META_WA_CONFIG_ID                   Embedded Signup configuration id (WhatsApp)
 *   META_LOGIN_CONFIG_ID                Facebook Login for Business configuration id (Pages, Instagram)
 *
 * Nothing is sent back unless a person taps Send on an assisted reply.
 */
export type MessagingPlatform = 'WHATSAPP' | 'FACEBOOK' | 'INSTAGRAM';

export const graphVersion = () => process.env.META_GRAPH_VERSION || 'v21.0';
export const isMetaConfigured = () =>
    !!(process.env.META_APP_ID && process.env.META_APP_SECRET && process.env.META_WEBHOOK_VERIFY_TOKEN && process.env.MESSAGING_TOKEN_KEY);

/** Constant-time check of Meta's X-Hub-Signature-256 ("sha256=<hex>") over the exact raw body. */
export function verifySignature(rawBody: Buffer | undefined, header: string | undefined): boolean {
    const secret = process.env.META_APP_SECRET;
    if (!secret || !rawBody || !header?.startsWith('sha256=')) return false;
    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    const got = header.slice(7);
    if (got.length !== expected.length) return false;
    return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');
const appHmac = (data: string) => crypto.createHmac('sha256', process.env.META_APP_SECRET as string).update(data).digest();
const sameBytes = (a: Buffer, b: Buffer) => a.length === b.length && crypto.timingSafeEqual(a, b);

/** Ties a Meta sign-up to the org and user who started it, for 15 minutes. */
export function signConnectState(p: { organizationId: string; userId: string }): string {
    const payload = b64url(JSON.stringify({ o: p.organizationId, u: p.userId, e: Date.now() + 15 * 60_000 }));
    return `${payload}.${b64url(appHmac(payload))}`;
}

export function verifyConnectState(state: unknown): { organizationId: string; userId: string } | null {
    if (typeof state !== 'string' || !process.env.META_APP_SECRET) return null;
    const [payload, sig] = state.split('.');
    if (!payload || !sig || !sameBytes(Buffer.from(sig, 'base64url'), appHmac(payload))) return null;
    try {
        const d = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        return typeof d.e === 'number' && d.e > Date.now() && d.o && d.u ? { organizationId: d.o, userId: d.u } : null;
    } catch { return null; }
}

/** Meta's signed_request: base64url(HMAC-SHA256 of the payload).base64url(JSON). */
export function parseSignedRequest(signed: unknown): { userId: string } | null {
    if (typeof signed !== 'string' || !process.env.META_APP_SECRET) return null;
    const [sig, payload] = signed.split('.');
    if (!sig || !payload || !sameBytes(Buffer.from(sig, 'base64url'), appHmac(payload))) return null;
    try {
        const d = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        return d.user_id ? { userId: String(d.user_id) } : null;
    } catch { return null; }
}

/** `friendly` is safe to show a user. The raw Graph message is only ever logged. */
export class MetaGraphError extends Error {
    constructor(message: string, public code: number | null, public friendly: string) { super(message); }
}

const friendlyGraphError = (code: number | null) => {
    if (code === 190) return 'Meta did not accept this sign-in. Please try connecting again.';
    if (code === 10 || code === 200) return 'Some permissions were declined. Try again and allow everything MoneyWise asks for.';
    return 'Meta could not finish this connection. Please try again.';
};

async function graph(path: string, opts: { method?: string; token?: string; query?: Record<string, string>; body?: unknown } = {}): Promise<any> {
    const url = new URL(`https://graph.facebook.com/${graphVersion()}/${path}`);
    for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
    const resp = await fetch(url, {
        method: opts.method ?? 'GET',
        headers: { ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}), ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const body: any = await resp.json().catch(() => ({}));
    if (!resp.ok || body?.error) {
        const code = typeof body?.error?.code === 'number' ? body.error.code : null;
        throw new MetaGraphError(`Graph ${path.split('?')[0]} failed (${resp.status}, code ${code})`, code, friendlyGraphError(code));
    }
    return body;
}

/** Everything Meta needs for one WhatsApp number. Throws before anything is saved. */
export async function connectWhatsApp(p: { code: string; wabaId: string; phoneNumberId: string }) {
    const exchanged = await graph('oauth/access_token', {
        query: { client_id: process.env.META_APP_ID as string, client_secret: process.env.META_APP_SECRET as string, code: p.code },
    });
    const accessToken: string | undefined = exchanged.access_token;
    if (!accessToken) throw new MetaGraphError('No access token returned', null, friendlyGraphError(null));

    // The ids came from the browser, so confirm this token really controls this number.
    const numbers = await graph(`${encodeURIComponent(p.wabaId)}/phone_numbers`, { token: accessToken, query: { fields: 'id,verified_name,display_phone_number,platform_type,status' } });
    const number = (numbers.data || []).find((n: any) => String(n.id) === p.phoneNumberId);
    if (!number) throw new MetaGraphError('Number not in this account', null, 'That WhatsApp number does not belong to the account you picked.');

    // A number added in sign-up (not kept on the WhatsApp Business app) is verified but not yet on the Cloud API:
    // Meta reports platform_type NOT_APPLICABLE until it is registered, and it can't send or receive until then.
    // Registering sets its two-step PIN, so a random one is kept (encrypted) for re-registering later. A failure is
    // recorded on the connection rather than blocking it, so the business sees why messages don't arrive.
    let registrationPin: string | null = null;
    let registrationError: string | null = null;
    if (number.platform_type === 'NOT_APPLICABLE') {
        const pin = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
        try {
            await graph(`${encodeURIComponent(p.phoneNumberId)}/register`, { method: 'POST', token: accessToken, body: { messaging_product: 'whatsapp', pin } });
            registrationPin = pin;
        } catch (e: any) {
            registrationError = 'WhatsApp did not activate this number. Disconnect it and connect again, or contact MoneyWise support.';
            console.error('[Meta] number registration failed:', e?.message);
        }
    }

    await graph(`${encodeURIComponent(p.wabaId)}/subscribed_apps`, { method: 'POST', token: accessToken });
    return {
        accessToken, displayName: number.verified_name as string | undefined, displayPhone: number.display_phone_number as string | undefined,
        expiresAt: exchanged.expires_in ? new Date(Date.now() + Number(exchanged.expires_in) * 1000) : null,
        registrationPin, registrationError,
    };
}

export interface ConnectedPage { id: string; name: string; token: string; instagram: { id: string; username: string | null } | null }

/**
 * Facebook Login for Business: the person ticks Pages in Meta's dialog, and those Pages come back here. A long-lived
 * user token yields Page tokens with no expiry, which also carry a linked Instagram account's messages.
 */
export async function connectPages(code: string): Promise<ConnectedPage[]> {
    const client = { client_id: process.env.META_APP_ID as string, client_secret: process.env.META_APP_SECRET as string };
    const shortLived = await graph('oauth/access_token', { query: { ...client, code } });
    if (!shortLived.access_token) throw new MetaGraphError('No access token returned', null, friendlyGraphError(null));
    const longLived = await graph('oauth/access_token', { query: { ...client, grant_type: 'fb_exchange_token', fb_exchange_token: shortLived.access_token } });
    const accounts = await graph('me/accounts', { token: longLived.access_token, query: { fields: 'id,name,access_token,instagram_business_account{id,username}' } });
    return (accounts.data || []).filter((a: any) => a.access_token).map((a: any) => ({
        id: String(a.id), name: a.name, token: a.access_token,
        instagram: a.instagram_business_account ? { id: String(a.instagram_business_account.id), username: a.instagram_business_account.username ?? null } : null,
    }));
}

export interface PageProfile {
    name: string | null; pictureUrl: string | null; category: string | null; phone: string | null; website: string | null;
    email: string | null; about: string | null; city: string | null; country: string | null; street: string | null;
}

/**
 * A Page's public details, used to pre-fill business onboarding (name, logo, phone, city, category). Some fields need
 * extra Page permissions; if Meta refuses them, the basic set (name, picture, category) is asked for instead.
 */
export async function fetchPageProfile(pageId: string, token: string): Promise<PageProfile> {
    const full = 'name,about,category,phone,website,emails,single_line_address,location{city,country,street},picture.type(large){url}';
    let p: any;
    try { p = await graph(encodeURIComponent(pageId), { token, query: { fields: full } }); }
    catch { p = await graph(encodeURIComponent(pageId), { token, query: { fields: 'name,category,picture.type(large){url}' } }); }
    const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    return {
        name: s(p.name), pictureUrl: s(p.picture?.data?.url), category: s(p.category), phone: s(p.phone),
        website: s(p.website), email: Array.isArray(p.emails) ? s(p.emails[0]) : null, about: s(p.about),
        city: s(p.location?.city), country: s(p.location?.country), street: s(p.location?.street) ?? s(p.single_line_address),
    };
}

export async function subscribePage(pageId: string, token: string): Promise<void> {
    await graph(`${encodeURIComponent(pageId)}/subscribed_apps`, { method: 'POST', token, query: { subscribed_fields: 'messages' } });
}

/** Sends one text message and returns Meta's message id. Only capture.replies calls this, after a person taps Send. */
export async function sendMessage(conn: { platform: string; external_id: string; parent_external_id?: string | null }, token: string, contactId: string, text: string): Promise<string> {
    if (conn.platform === 'WHATSAPP') {
        const r = await graph(`${encodeURIComponent(conn.external_id)}/messages`, {
            method: 'POST', token, body: { messaging_product: 'whatsapp', recipient_type: 'individual', to: contactId, type: 'text', text: { body: text } },
        });
        return String(r.messages?.[0]?.id);
    }
    // An Instagram account replies through the Page it's linked to.
    const pageId = conn.platform === 'INSTAGRAM' ? conn.parent_external_id : conn.external_id;
    const r = await graph(`${encodeURIComponent(String(pageId))}/messages`, {
        method: 'POST', token, body: { recipient: { id: contactId }, messaging_type: 'RESPONSE', message: { text } },
    });
    return String(r.message_id);
}

export async function unsubscribeApp(accountId: string, token: string): Promise<void> {
    await graph(`${encodeURIComponent(accountId)}/subscribed_apps`, { method: 'DELETE', token });
}

export interface InboundMessage {
    platform: MessagingPlatform;
    externalAccountId: string;   // phone_number_id / page id / IG account id — resolves the org
    externalMessageId: string;
    contactId: string;
    contactName?: string | null;
    contactPhone?: string | null;
    type: string;
    body: string | null;
    sentAt: Date;
    direction: 'IN' | 'OUT';
    /** WhatsApp media id, or a Messenger/Instagram attachment URL. Downloaded by the worker. */
    mediaRef?: string | null;
    mediaMime?: string | null;
}

/** Flattens a Meta webhook payload (whatsapp_business_account | page | instagram) into messages. */
export function parseWebhook(payload: any): InboundMessage[] {
    const out: InboundMessage[] = [];
    const object = payload?.object;
    for (const entry of payload?.entry || []) {
        if (object === 'whatsapp_business_account') {
            for (const change of entry.changes || []) {
                const v = change.value || {};
                const phoneNumberId = v.metadata?.phone_number_id;
                if (!phoneNumberId) continue;
                const names = new Map<string, string>((v.contacts || []).map((c: any) => [c.wa_id, c.profile?.name]));
                for (const m of v.messages || []) {
                    out.push({
                        platform: 'WHATSAPP', externalAccountId: String(phoneNumberId), externalMessageId: m.id,
                        contactId: m.from, contactName: names.get(m.from) || null, contactPhone: m.from, type: m.type || 'text',
                        body: m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.image?.caption ?? m.document?.caption ?? null,
                        sentAt: new Date(Number(m.timestamp) * 1000), direction: 'IN',
                        mediaRef: m.image?.id ?? m.document?.id ?? null, mediaMime: m.image?.mime_type ?? m.document?.mime_type ?? null,
                    });
                }
            }
        } else if (object === 'page' || object === 'instagram') {
            const platform: MessagingPlatform = object === 'page' ? 'FACEBOOK' : 'INSTAGRAM';
            for (const ev of entry.messaging || []) {
                if (!ev.message || ev.message.is_echo) continue; // echoes = our own outbound; skip in Phase 1
                out.push({
                    platform, externalAccountId: String(entry.id), externalMessageId: ev.message.mid,
                    contactId: String(ev.sender?.id), type: ev.message.attachments ? 'attachment' : 'text',
                    body: ev.message.text ?? null, sentAt: new Date(ev.timestamp || Date.now()), direction: 'IN',
                    mediaRef: ev.message.attachments?.find((a: any) => a?.type === 'image' || a?.type === 'file')?.payload?.url ?? null,
                });
            }
        }
    }
    return out.filter(m => m.externalMessageId && m.contactId);
}

/** Stores messages for whichever org owns the receiving account; returns inserted row ids for classification. */

export async function ingestMessages(
    messages: InboundMessage[]
): Promise<{ id: string; organization_id: string }[]> {

    const results = await Promise.all(
        messages.map(async (m) => {
            const { data, error } = await supabase.rpc('ingest_meta_message', {
                p_platform: m.platform,
                p_external_account_id: m.externalAccountId,
                p_external_message_id: m.externalMessageId,
                p_contact_id: m.contactId,
                p_contact_name: m.contactName ?? null,
                p_contact_phone: m.contactPhone ?? null,
                p_message_type: m.type,
                p_body: m.body,
                p_sent_at: m.sentAt.toISOString(),
                p_media_ref: m.mediaRef ?? null,
                p_media_mime: m.mediaMime ?? null,
            });

            // A database failure must propagate so Meta can retry.
            if (error) {
                console.error('[Meta] atomic message ingestion failed:', error.message);
                throw new Error(`Meta message ingestion failed: ${error.message}`);
            }

            const result = data as {
                status: 'inserted' | 'duplicate' | 'unknown_connection';
                message_id?: string;
                organization_id?: string;
            } | null;

            if (!result) {
                throw new Error('[Meta] ingestion function returned an empty result');
            }

            if (result.status === 'unknown_connection') {
                console.warn(
                    `[Meta] no connection for ${m.platform} ${m.externalAccountId}; message discarded`
                );
                return null;
            }

            if (result.status === 'duplicate') {
                return null;
            }

            if (result.status !== 'inserted' || !result.message_id || !result.organization_id) {
                throw new Error('[Meta] ingestion function returned an unexpected result');
            }

            return {
                id: result.message_id,
                organization_id: result.organization_id,
            };
        })
    );

    return results.filter(
        (item): item is { id: string; organization_id: string } => item !== null
    );
}


/** Saves a connection with its token encrypted. */
export async function saveConnection(p: {
    organizationId: string; userId?: string; platform: MessagingPlatform; externalId: string; parentExternalId?: string;
    displayName?: string; displayPhone?: string; accessToken: string; expiresAt?: Date | null;
    registrationPin?: string | null; lastError?: string | null;
}) {
    return supabase.from('messaging_connections').upsert({
        organization_id: p.organizationId, connected_by: p.userId ?? null, platform: p.platform, external_id: p.externalId,
        parent_external_id: p.parentExternalId ?? null, display_name: p.displayName ?? null, display_phone: p.displayPhone ?? null,
        access_token_enc: encryptToken(p.accessToken), token_expires_at: p.expiresAt?.toISOString() ?? null,
        ...(p.registrationPin ? { registration_pin_enc: encryptToken(p.registrationPin) } : {}),
        status: 'ACTIVE', last_error: p.lastError ?? null, notified_expired_at: null, updated_at: new Date().toISOString(),
    }, { onConflict: 'platform,external_id' }).select('id').single();
}

/**
 * The quick first look at a directly connected Page (or the Instagram account linked to it): the most recent conversations
 * and their incoming messages since `since`, stored like webhook messages. New messages keep arriving by webhook after this.
 */
export async function recentPageMessages(
    conn: { platform: string; external_id: string; parent_external_id?: string | null }, token: string, since: number,
): Promise<{ fetched: number; inserted: { id: string; organization_id: string }[] }> {
    const ig = conn.platform === 'INSTAGRAM';
    const pageId = ig ? conn.parent_external_id : conn.external_id;
    if (!pageId) return { fetched: 0, inserted: [] };
    const r = await graph(`${encodeURIComponent(String(pageId))}/conversations`, {
        token,
        query: {
            ...(ig ? { platform: 'instagram' } : {}),
            fields: 'updated_time,participants,messages.limit(10){id,message,from,created_time}',
            limit: '10',
        },
    });
    const own = new Set([String(conn.external_id), String(pageId)]);
    const batch: InboundMessage[] = [];
    for (const conv of r.data || []) {
        if (Date.parse(conv.updated_time) < since) continue;
        for (const m of conv.messages?.data || []) {
            const from = m.from || {};
            const at = Date.parse(m.created_time);
            if (!m.message || !from.id || own.has(String(from.id)) || !(at >= since)) continue;
            batch.push({
                platform: conn.platform as MessagingPlatform, externalAccountId: String(conn.external_id), externalMessageId: String(m.id),
                contactId: String(from.id), contactName: from.name ?? from.username ?? null, type: 'text', body: String(m.message),
                sentAt: new Date(at), direction: 'IN',
            } as InboundMessage);
        }
    }
    return { fetched: batch.length, inserted: await ingestMessages(batch) };
}

export interface WhatsAppProfile { pictureUrl: string | null; about: string | null; description: string | null; email: string | null; website: string | null }

/** The WhatsApp Business profile of a connected number (logo, about, email, website). WhatsApp has no message history to read. */
export async function fetchWhatsAppProfile(phoneNumberId: string, token: string): Promise<WhatsAppProfile> {
    const r = await graph(`${encodeURIComponent(phoneNumberId)}/whatsapp_business_profile`, {
        token, query: { fields: 'about,description,email,profile_picture_url,websites' },
    });
    const p = r.data?.[0] ?? {};
    const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    return {
        pictureUrl: s(p.profile_picture_url), about: s(p.about), description: s(p.description), email: s(p.email),
        website: Array.isArray(p.websites) ? s(p.websites[0]) : null,
    };
}
