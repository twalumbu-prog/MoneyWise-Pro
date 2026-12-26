/**
 * Cloudflare Worker for the MoneyWise web app. Static files are served by Cloudflare itself; this code only runs for the paths below.
 *  /api/*     -> the MoneyWise API (API_ORIGIN), with the /api prefix removed (same as the old Vercel rewrite)
 *  /ingest/*  -> PostHog analytics, sent through our own domain so ad blockers don't drop it
 *  /.well-known/apple-app-site-association -> served as JSON so iPhone app links work
 */
interface Env { ASSETS: Fetcher; API_ORIGIN: string; API?: Fetcher; USE_API_BINDING?: string }

const POSTHOG = 'https://us.i.posthog.com';
const POSTHOG_ASSETS = 'https://us-assets.i.posthog.com';

function forward(req: Request, target: string): Promise<Response> {
    const url = new URL(req.url);
    const dest = new URL(target + url.search);
    const headers = new Headers(req.headers);
    headers.delete('host');
    return fetch(new Request(dest, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : req.body, redirect: 'manual' }));
}

export default {
    async fetch(req: Request, env: Env): Promise<Response> {
        const { pathname } = new URL(req.url);
        if (pathname === '/api' || pathname.startsWith('/api/')) {
            const rest = pathname.slice(4) || '/';
            // Cloudflare's own API Worker is reached through a service binding (a Worker can't fetch another Worker's workers.dev address).
            if (env.USE_API_BINDING === '1' && env.API) {
                const u = new URL(req.url);
                const headers = new Headers(req.headers); headers.delete('host');
                return env.API.fetch(new Request(new URL(rest + u.search, 'https://api.internal'), { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : req.body, redirect: 'manual' }));
            }
            return forward(req, env.API_ORIGIN.replace(/\/$/, '') + rest);
        }
        if (pathname.startsWith('/ingest/static/')) return forward(req, POSTHOG_ASSETS + pathname.slice('/ingest'.length));
        if (pathname.startsWith('/ingest/array/')) return forward(req, POSTHOG_ASSETS + pathname.slice('/ingest'.length));
        if (pathname.startsWith('/ingest/')) return forward(req, POSTHOG + pathname.slice('/ingest'.length));
        const res = await env.ASSETS.fetch(req);
        if (pathname === '/.well-known/apple-app-site-association') {
            const h = new Headers(res.headers); h.set('content-type', 'application/json');
            return new Response(res.body, { status: res.status, headers: h });
        }
        return res;
    },
};
