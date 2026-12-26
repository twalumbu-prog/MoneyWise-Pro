/** Cloudflare Worker for the MoneyWise admin site: static files, plus /api/* forwarded to the API (prefix removed, as on Vercel). */
interface Env { ASSETS: Fetcher; API_ORIGIN: string }

export default {
    async fetch(req: Request, env: Env): Promise<Response> {
        const url = new URL(req.url);
        if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
            const dest = new URL(env.API_ORIGIN.replace(/\/$/, '') + (url.pathname.slice(4) || '/') + url.search);
            const headers = new Headers(req.headers); headers.delete('host');
            return fetch(new Request(dest, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : req.body, redirect: 'manual' }));
        }
        return env.ASSETS.fetch(req);
    },
};
