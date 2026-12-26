import axios from 'axios';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { supabase } from '../lib/supabase';
import { relayOn, relayAdapter } from './fixedIpRelay';

/**
 * Backing off when Lenco's protection (Cloudflare) is turning our server away.
 *
 * Background work (the transaction sync, the bank list) stops at the first block page and then sends a single test request every
 * 15 minutes until Lenco answers again. Payments, payouts and name lookups a person asks for are never held back by this: they
 * still go to Lenco, and any answer from Lenco lifts the block.
 *
 * The state is a row in app_settings, so every server instance sees it. If it can't be read, nothing is held back.
 */
const KEY = 'lenco_block';

/**
 * How often the background sync may visit each organisation, in minutes. A fixed-IP proxy plan counts every request, so with FIXIE_URL
 * it is every four hours for businesses with recent activity (quiet ones daily); LENCO_SYNC_EVERY_MIN overrides that, and 0 pauses background syncing (people can still refresh).
 * null means no limit beyond the cron's own timing.
 */
export function syncEveryMin(env: NodeJS.ProcessEnv = process.env): number | null {
    const set = env.LENCO_SYNC_EVERY_MIN?.trim();
    if (set && Number(set) >= 0) return Number(set);
    return (env.FIXIE_URL || relayOn(env)) && !env.LENCO_RELAY_URL ? 240 : null;
}

/** True when Lenco requests are being counted (or rationed), so the heavier safety passes are spread out. */
export const lencoMetered = (env: NodeJS.ProcessEnv = process.env): boolean => syncEveryMin(env) !== null;
/** Where requests are counted, how often the sync re-reads everything and the ledger is fully re-checked against Lenco (otherwise daily). */
export const METERED_FULL_PASS_MS = 3 * 24 * 60 * 60_000;
const QUIET_EVERY_MIN = 24 * 60;
export const ACTIVE_DAYS = 14;

/**
 * Which organisations the background sync should visit now: those with recent wallet activity every `everyMin`, the rest once a day.
 * A minute's slack covers cron jitter. `isActive` is only asked about organisations where the answer matters.
 */
export async function dueForSync<T extends { id: string; last_lenco_synced_at?: string | null }>(orgs: T[], everyMin: number, isActive: (id: string) => Promise<boolean>, now = Date.now()): Promise<T[]> {
    const due: T[] = [];
    for (const org of orgs) {
        const age = org.last_lenco_synced_at ? now - Date.parse(org.last_lenco_synced_at) : Infinity;
        if (age < (everyMin - 1) * 60_000) continue;
        if (age >= (Math.max(everyMin, QUIET_EVERY_MIN) - 1) * 60_000 || await isActive(org.id)) due.push(org);
    }
    return due;
}

/** Has this organisation's wallet moved lately? If that can't be read, assume it has. */
export async function hasRecentActivity(orgId: string, now = Date.now()): Promise<boolean> {
    const since = new Date(now - ACTIVE_DAYS * 24 * 60 * 60_000).toISOString().slice(0, 10);
    const { data, error } = await supabase.from('cashbook_entries').select('id').eq('organization_id', orgId).eq('account_type', 'MONEYWISE_WALLET').gte('date', since).limit(1);
    return !!error || !!data?.length;
}

const HEAL_KEY = 'fee_heal_last';
/**
 * May the platform-fee check run now? It reads a lot from Lenco, so where requests are counted it runs once a day rather than at every
 * cron tick, and not at all while background syncing is paused. Claims the day's run. If the record can't be read, it waits.
 */
export async function feeHealDue(now = Date.now()): Promise<boolean> {
    const every = syncEveryMin();
    if (every === null) return true;
    if (every === 0) return false;
    const { data, error } = await supabase.from('app_settings').select('value').eq('key', HEAL_KEY).maybeSingle();
    if (error) return false;
    // Half an hour's slack, so the run lands at the same tick each day.
    if (now - (Date.parse((data?.value as any)?.at ?? '') || 0) < 23.5 * 60 * 60_000) return false;
    const { error: saveError } = await supabase.from('app_settings').upsert({ key: HEAL_KEY, value: { at: new Date(now).toISOString() } }, { onConflict: 'key' });
    return !saveError;
}
const HOST = 'api.lenco.co';
export const PROBE_EVERY_MS = 15 * 60_000;
export const BLOCKED_MESSAGE = 'Lenco is blocking our connection right now. We’ll keep checking and reconnect automatically.';

export interface Block { since: string; lastTriedAt: string }

export const IP_MESSAGE = 'Lenco is not accepting requests from MoneyWise for this account yet: our server address needs to be approved with Lenco.';

/** Lenco itself refusing us because the server's address isn't on the account's approved list. */
export function isIpRefusal(status: unknown, body: any): boolean {
    return [401, 403].includes(Number(status)) && /ip address.*whitelist|whitelist.*ip/i.test(String(body?.message ?? ''));
}

let agent: { url: string; value: HttpsProxyAgent<string> } | null = null;
function proxyAgent(url: string) {
    if (agent?.url !== url) agent = { url, value: new HttpsProxyAgent(url) };
    return agent.value;
}

/**
 * Lenco approves callers by IP address, and Vercel's addresses change, so Lenco requests are sent from a fixed address that can be
 * approved. Either our own relay (LENCO_RELAY_URL and LENCO_RELAY_SECRET; relay/lipila-relay.mjs) or a fixed-IP proxy such as Fixie
 * (FIXIE_URL). Through the proxy the connection stays encrypted all the way to Lenco. The relay wins if both are set.
 */
export function viaRelay<T extends { url?: string; headers: any; lenco?: boolean }>(config: T): T {
    if (!toLenco(config.url)) return config;
    config.lenco = true;
    const relay = process.env.LENCO_RELAY_URL, secret = process.env.LENCO_RELAY_SECRET;
    if (relayOn()) {
        // On Cloudflare there is no proxy to tunnel through: the Supabase relay makes the call from Fixie's addresses.
        (config as any).adapter = relayAdapter;
    } else if (relay && secret) {
        config.url = String(config.url).replace(`https://${HOST}`, relay.replace(/\/$/, ''));
        config.headers['x-relay-secret'] = secret;
    } else if (process.env.FIXIE_URL) {
        // axios's own `proxy` option doesn't tunnel https properly, so the agent does it.
        Object.assign(config, { httpsAgent: proxyAgent(process.env.FIXIE_URL.trim()), proxy: false });
    }
    return config;
}

/** A Cloudflare block or browser check, as opposed to a refusal from Lenco itself (which is JSON). */
export function isCloudflarePage(status: unknown, body: unknown): boolean {
    return [403, 429, 503].includes(Number(status)) && typeof body === 'string' && /cloudflare|just a moment|attention required/i.test(body);
}

let seenAt = 0;
/** Whether this instance believes a block is recorded, so a success knows to lift it. */
let believed = false;
/** True if a block page arrived at or after `since` (this instance). */
export const blockSeenSince = (since: number) => seenAt >= since && seenAt > 0;

export async function readBlock(): Promise<Block | null> {
    const { data, error } = await supabase.from('app_settings').select('value').eq('key', KEY).maybeSingle();
    if (error) { console.error('[LencoBlock] read failed:', error.message); return null; }
    const v: any = data?.value;
    const block = v?.since ? { since: String(v.since), lastTriedAt: String(v.lastTriedAt ?? v.since) } : null;
    believed = !!block;
    return block;
}

export async function noteBlock(now = new Date()): Promise<void> {
    seenAt = now.getTime();
    const have = await readBlock();
    const { error } = await supabase.from('app_settings').upsert({ key: KEY, value: { since: have?.since ?? now.toISOString(), lastTriedAt: now.toISOString() } }, { onConflict: 'key' });
    if (error) console.error('[LencoBlock] save failed:', error.message);
    else believed = true;
    if (!have) console.error('[LencoBlock] Lenco is blocking this server (Cloudflare). Backing off background calls.');
}

export async function clearBlock(): Promise<void> {
    believed = false;
    seenAt = 0;
    const { error } = await supabase.from('app_settings').delete().eq('key', KEY);
    if (error) console.error('[LencoBlock] clear failed:', error.message);
    else console.log('[LencoBlock] Lenco is answering again.');
}

/**
 * May background work call Lenco now? While blocked, once every 15 minutes one caller is allowed a single test (`test`); the rest are
 * told to wait. The test is claimed before it is made, so two callers don't both make it.
 */
export async function lencoGate(test: () => Promise<unknown>, now = new Date()): Promise<{ open: true } | { open: false; since: string }> {
    const block = await readBlock();
    if (!block) return { open: true };
    if (now.getTime() - Date.parse(block.lastTriedAt) < PROBE_EVERY_MS) return { open: false, since: block.since };
    await supabase.from('app_settings').upsert({ key: KEY, value: { since: block.since, lastTriedAt: now.toISOString() } }, { onConflict: 'key' });
    const started = Date.now();
    // A refusal from Lenco itself still means we got through; only a block page or no answer keeps the gate shut.
    const reached = await test().then(() => true, () => !blockSeenSince(started) && lastAnswered >= started);
    if (!reached) return { open: false, since: block.since };
    if (believed) await clearBlock();
    return { open: true };
}

let lastAnswered = 0;
const toLenco = (url: unknown) => String(url ?? '').startsWith(`https://${HOST}`);
const wasLenco = (config: any) => !!config?.lenco || toLenco(config?.url);

// Watches every request this server makes to Lenco, wherever in the code it comes from.
axios.interceptors.request.use((config) => viaRelay(config as any));
axios.interceptors.response.use(
    async (response) => {
        if (wasLenco(response.config)) { lastAnswered = Date.now(); if (believed) await clearBlock(); }
        return response;
    },
    async (error) => {
        if (wasLenco(error?.config) && error.response) {
            if (isCloudflarePage(error.response.status, error.response.data)) {
                await noteBlock().catch((e) => console.error('[LencoBlock]', e?.message));
                // The page itself is long HTML: callers and logs get a sentence instead.
                error.response.data = { message: BLOCKED_MESSAGE, errorCode: 'CLOUDFLARE_BLOCK' };
            } else {
                lastAnswered = Date.now();
                if (believed) await clearBlock().catch(() => undefined);
                if (isIpRefusal(error.response.status, error.response.data)) error.response.data = { message: IP_MESSAGE, errorCode: 'LENCO_IP' };
            }
        }
        return Promise.reject(error);
    },
);
