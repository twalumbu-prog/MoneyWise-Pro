// @ts-nocheck -- built by wrangler (Cloudflare Workers), not by the API's own tsc build
/**
 * Cloudflare Worker entry for the MoneyWise API. It runs the same Express app as the Vercel version (src/index.ts), unchanged.
 * Settings and secrets come from the Worker's variables (process.env is filled from them). Calls to Lenco, Lipila and Smart Data go through
 * the Supabase fixed-address relay when FIXED_IP_RELAY=supabase is set.
 */
import http from 'node:http';
import { httpServerHandler } from 'cloudflare:node';
import app, { ensureMigrated } from '../src/index';
import { setBackgroundHook } from '../src/lib/background';

http.createServer(app).listen(3000);
const inner = httpServerHandler({ port: 3000 });

let current: ExecutionContext | null = null;

export default {
    async fetch(req: Request, env: unknown, ctx: ExecutionContext): Promise<Response> {
        current = ctx;
        // Work that should finish after the reply (sync jobs, PDF drains, ...) is handed to the request's own waitUntil.
        setBackgroundHook((p) => { try { current?.waitUntil(p); } catch { /* the request is over: the promise still runs while the isolate lives */ } });
        ctx.waitUntil(ensureMigrated()); // database upgrades: once per isolate, never blocks the reply (same as Vercel)
        return inner.fetch(req, env, ctx);
    },
};
