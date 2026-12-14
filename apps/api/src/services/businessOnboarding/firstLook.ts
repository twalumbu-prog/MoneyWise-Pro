/**
 * The quick first look after a source connects (Gmail, Facebook, Instagram, WhatsApp).
 *
 * Feedback has to come in seconds, not after the full sync. So for each connection not yet looked at, this pulls a small,
 * recent sample (today's mail and recent money mail; the last few days of chats; the Page / WhatsApp profile with its logo),
 * reads it with several AI calls at once, and returns. It never moves a sync cursor: the regular sync still reads the
 * whole first window, and it is started straight away in the background instead of waiting for the next cron tick.
 *
 * One app_settings row per connection (`first_look:<org>:<connection>`) records that the look ran, what it found and the
 * profile it read, so repeated calls (the sources page and the findings page both ask) don't fetch twice.
 */
import { waitUntil } from '@vercel/functions';
import { supabase } from '../../lib/supabase';
import { decryptToken } from '../../lib/tokenCrypto';
import { classifyEmail } from '../emailIntent.service';
import { classifyMessage } from '../messageIntent.service';
import { firstLookGmail, inParallel, isGmailConfigured, syncConnection } from '../gmail.service';
import { isComposioConfigured, pullEmailPages, pullSocial, syncEmail, syncSocial, type ComposioSyncResult } from '../composio.service';
import { fetchPageProfile, fetchWhatsAppProfile, recentPageMessages } from '../meta.service';
import { drainCaptureJobs } from '../capture/capture.worker';

const LOOK_MS = 9_000;        // fetching the sample
const READ_MS = 16_000;       // fetching + reading, in all (the API function stops at 45 s; the background sync gets the rest)
const BACKGROUND_MS = 18_000;
const CHAT_DAYS = 3;
const RUNNING_FOR_MS = 60_000; // a look marked running for longer than this is assumed to have died

const NOISE = '-in:spam -in:trash -in:drafts';
const EMAIL_SAMPLE = [
    { q: `newer_than:1d ${NOISE}`, max: 25 },
    { q: `newer_than:14d (receipt OR invoice OR payment OR paid OR "amount due" OR statement OR transfer OR deposit OR order) ${NOISE}`, max: 15 },
];

export interface LookProfile { name: string | null; pictureUrl: string | null; about: string | null; email: string | null; website: string | null }
export interface LookRecord { state: 'running' | 'done'; at: string; stored: number; read: number; error?: string; profile?: LookProfile | null }

const key = (orgId: string, connId: string) => `first_look:${orgId}:${connId}`;

export async function lookRecords(orgId: string): Promise<Map<string, LookRecord>> {
    const { data } = await supabase.from('app_settings').select('key, value').like('key', `first_look:${orgId}:%`);
    return new Map((data ?? []).map((r: any) => [String(r.key).split(':')[2], r.value as LookRecord]));
}

async function save(orgId: string, connId: string, value: LookRecord) {
    await supabase.from('app_settings').upsert({ key: key(orgId, connId), value, description: 'Onboarding first look at a new connection', updated_at: new Date().toISOString() });
}

type Conn = { table: 'email_connections' | 'messaging_connections'; row: any };

/** What one connection's look brings back: stored items, and which of them the AI should read. */
interface Pulled { stored: number; emails: string[]; messages: string[]; profile?: LookProfile | null }

async function pull(c: Conn, deadline: number): Promise<Pulled> {
    const r = c.row;
    const since = Date.now() - CHAT_DAYS * 86_400_000;
    if (c.table === 'email_connections') {
        if (r.auth_mode === 'COMPOSIO') {
            const res: ComposioSyncResult = { connectionId: r.id, kind: 'email', fetched: 0, stored: 0, classified: 0 };
            const fresh: { id: string; organization_id: string }[] = [];
            await Promise.all(EMAIL_SAMPLE.map((x) => pullEmailPages(r, x.q, null, deadline, res, fresh, { pages: 1, perPage: x.max }).catch(() => null)));
            return { stored: res.stored, emails: fresh.map((f) => f.id), messages: [] };
        }
        const res = await firstLookGmail(r, deadline, EMAIL_SAMPLE);
        return { stored: res.stored, emails: res.fresh, messages: [] };
    }

    // Messaging
    if (r.platform === 'WHATSAPP') {
        if (!r.access_token_enc) return { stored: 0, emails: [], messages: [] };
        const p = await fetchWhatsAppProfile(String(r.external_id), decryptToken(r.access_token_enc)).catch(() => null);
        return { stored: 0, emails: [], messages: [], profile: p && { name: r.display_name ?? null, pictureUrl: p.pictureUrl, about: p.about ?? p.description, email: p.email, website: p.website } };
    }
    if (r.auth_mode === 'COMPOSIO') {
        const res = await pullSocial(r, since, deadline, { conversations: 10, messages: 10 });
        return { stored: res.inserted.length, emails: [], messages: res.inserted.map((m) => m.id), profile: { name: r.display_name ?? null, pictureUrl: null, about: null, email: null, website: null } };
    }
    if (!r.access_token_enc) return { stored: 0, emails: [], messages: [] };
    const token = decryptToken(r.access_token_enc);
    const [msgs, page] = await Promise.all([
        recentPageMessages(r, token, since).catch((e) => { console.warn('[FirstLook] page messages:', e?.message); return { fetched: 0, inserted: [] }; }),
        r.platform === 'FACEBOOK' ? fetchPageProfile(String(r.external_id), token).catch(() => null) : Promise.resolve(null),
    ]);
    return {
        stored: msgs.inserted.length, emails: [], messages: msgs.inserted.map((m) => m.id),
        profile: page ? { name: page.name, pictureUrl: page.pictureUrl, about: page.about, email: page.email, website: page.website } : { name: r.display_name ?? null, pictureUrl: null, about: null, email: null, website: null },
    };
}

/** The org's live connections that this server can read. */
async function connections(orgId: string): Promise<Conn[]> {
    const [emails, chats] = await Promise.all([
        supabase.from('email_connections').select('*').eq('organization_id', orgId).eq('status', 'ACTIVE'),
        supabase.from('messaging_connections').select('*').eq('organization_id', orgId).eq('status', 'ACTIVE'),
    ]);
    const out: Conn[] = [];
    for (const row of emails.data ?? []) {
        if (row.auth_mode === 'COMPOSIO' ? isComposioConfigured() : isGmailConfigured()) out.push({ table: 'email_connections', row });
    }
    for (const row of chats.data ?? []) {
        if (row.auth_mode !== 'COMPOSIO' || isComposioConfigured()) out.push({ table: 'messaging_connections', row });
    }
    return out;
}

/**
 * Runs the first look for every connection of the org that hasn't had one, reads what it found, and starts the full sync
 * of those connections in the background. Returns how many connections were looked at now.
 */
export async function firstLook(orgId: string): Promise<{ looked: number; stored: number; read: number }> {
    const started = Date.now();
    const [conns, records] = await Promise.all([connections(orgId), lookRecords(orgId)]);
    const todo = conns.filter((c) => {
        const rec = records.get(c.row.id);
        return !rec || (rec.state === 'running' && Date.now() - Date.parse(rec.at) > RUNNING_FOR_MS);
    });
    if (!todo.length) return { looked: 0, stored: 0, read: 0 };

    const at = new Date().toISOString();
    await Promise.all(todo.map((c) => save(orgId, c.row.id, { state: 'running', at, stored: 0, read: 0 })));

    // 1. Pull every connection's sample at once.
    const pulled = await Promise.all(todo.map((c) => pull(c, started + LOOK_MS).catch((e) => {
        console.warn(`[FirstLook] ${c.table} ${c.row.id}:`, e?.message);
        return { stored: 0, emails: [], messages: [], error: String(e?.message ?? e).slice(0, 200) } as Pulled & { error?: string };
    })));

    // 2. Read it, six at a time, newest connections' items interleaved, until the time is up.
    const items = pulled.flatMap((p, i) => [
        ...p.emails.map((id) => ({ i, run: () => classifyEmail(id, orgId) })),
        ...p.messages.map((id) => ({ i, run: () => classifyMessage(id, orgId).then(() => true) })),
    ]);
    const read = todo.map(() => 0);
    await inParallel(items, 6, async (it) => {
        if (Date.now() > started + READ_MS) return;
        if (await it.run().catch(() => false)) read[it.i]++;
    });

    await Promise.all(todo.map((c, i) => save(orgId, c.row.id, {
        state: 'done', at: new Date().toISOString(), stored: pulled[i].stored, read: read[i],
        ...((pulled[i] as any).error ? { error: (pulled[i] as any).error } : {}),
        profile: pulled[i].profile ?? null,
    })));

    // 3. The rest carries on after the reply: the full first sync of these connections, then the capture queue.
    waitUntil(continueInBackground(todo).catch((e) => console.error('[FirstLook] background sync failed:', e?.message)));

    return { looked: todo.length, stored: pulled.reduce((s, p) => s + p.stored, 0), read: read.reduce((s, n) => s + n, 0) };
}

async function continueInBackground(conns: Conn[]) {
    const deadline = Date.now() + BACKGROUND_MS;
    await Promise.all(conns.map(async ({ table, row }) => {
        if (table === 'email_connections') return row.auth_mode === 'COMPOSIO' ? syncEmail(row, deadline) : syncConnection(row, deadline);
        if (row.auth_mode === 'COMPOSIO') return syncSocial(row, deadline);
        return undefined; // direct Pages and WhatsApp numbers: new messages arrive by webhook
    }));
    // Payment proofs found in chats become capture jobs; draft them now rather than at the worker's next minute.
    if (Date.now() < deadline - 3_000) await drainCaptureJobs(Math.max(3_000, deadline - Date.now()));
}
