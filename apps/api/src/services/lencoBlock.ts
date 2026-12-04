import axios from 'axios';
import { supabase } from '../lib/supabase';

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
const HOST = 'api.lenco.co';
export const PROBE_EVERY_MS = 15 * 60_000;
export const BLOCKED_MESSAGE = 'Lenco is blocking our connection right now. We’ll keep checking and reconnect automatically.';

export interface Block { since: string; lastTriedAt: string }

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
const toLenco = (url: unknown) => String(url ?? '').includes(HOST);

// Watches every request this server makes to Lenco, wherever in the code it comes from.
axios.interceptors.response.use(
    async (response) => {
        if (toLenco(response.config?.url)) { lastAnswered = Date.now(); if (believed) await clearBlock(); }
        return response;
    },
    async (error) => {
        if (toLenco(error?.config?.url) && error.response) {
            if (isCloudflarePage(error.response.status, error.response.data)) {
                await noteBlock().catch((e) => console.error('[LencoBlock]', e?.message));
                // The page itself is long HTML: callers and logs get a sentence instead.
                error.response.data = { message: BLOCKED_MESSAGE, errorCode: 'CLOUDFLARE_BLOCK' };
            } else {
                lastAnswered = Date.now();
                if (believed) await clearBlock().catch(() => undefined);
            }
        }
        return Promise.reject(error);
    },
);
