/** Cloudflare Worker for the MoneyWise admin site: static files, plus /api/* sent to the API Worker through a service binding (prefix removed). */
interface Env { ASSETS: Fetcher; API: Fetcher }

export default {
    async fetch(req: Request, env: Env): Promise<Response> {
        const url = new URL(req.url);
        if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
            const dest = new URL((url.pathname.slice(4) || '/') + url.search, 'https://api.internal');
            const headers = new Headers(req.headers); headers.delete('host');
            return env.API.fetch(new Request(dest, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : req.body, redirect: 'manual' }));
        }
        return env.ASSETS.fetch(req);
    },
};
