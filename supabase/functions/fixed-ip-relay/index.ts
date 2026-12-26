// fixed-ip-relay: makes calls to a few partner APIs from Fixie's fixed addresses, for callers (Cloudflare Workers) that cannot use an
// HTTP proxy themselves. Lenco, Lipila and Smart Data only accept requests from approved IP addresses.
//
// POST  { url, method?, headers?, body?, bodyEncoding?: 'text' | 'base64', timeoutMs? }
//   with  Authorization: Bearer <this project's service role key>
// ->    { status, headers, body, bodyEncoding }                 what the partner answered (any status, including 4xx/5xx)
//       { relayError: 'PROXY' | 'TIMEOUT' | 'NETWORK', message } (HTTP 502) nothing reached the partner, or no answer came back
//
// The partner's answer is always passed through untouched, so a Lenco "IP not whitelisted" reply reaches the caller as Lenco's own.
// Only the hosts below are allowed. FIXIE_URL (a secret on this function) holds the proxy login and is never returned.

const ALLOWED_HOSTS = new Set(['api.lenco.co', 'blz.lipila.io', 'api.lipila.dev', 'mysmartdata.tech']);
const MAX_TIMEOUT_MS = 40_000;
const DROP_REQUEST_HEADERS = new Set(['host', 'content-length', 'connection', 'transfer-encoding', 'proxy-authorization', 'x-forwarded-for']);

let proxyClient: { url: string; client: Deno.HttpClient } | null = null;
function fixieClient(): Deno.HttpClient | null {
  const raw = (Deno.env.get('FIXIE_URL') ?? '').trim();
  if (!raw) return null;
  if (proxyClient?.url === raw) return proxyClient.client;
  const u = new URL(raw);
  const client = Deno.createHttpClient({
    proxy: {
      url: `${u.protocol}//${u.host}`,
      ...(u.username ? { basicAuth: { username: decodeURIComponent(u.username), password: decodeURIComponent(u.password) } } : {}),
    },
  });
  proxyClient = { url: raw, client };
  return client;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function sameSecret(given: string, expected: string): boolean {
  const a = new TextEncoder().encode(given), b = new TextEncoder().encode(expected);
  if (!expected || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

const toBase64 = (bytes: Uint8Array) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const isText = (type: string) => /^(text\/|application\/(json|xml|x-www-form-urlencoded)|.*\+(json|xml))/i.test(type) || type === '';

// The function's own SUPABASE_SERVICE_ROLE_KEY may be in the newer format while callers hold the older JWT form of the same key.
// So a token that does not match it exactly is checked against this project: only a service-role key can list auth users.
const accepted = new Map<string, number>(); // token fingerprint -> accepted until (ms)
async function fingerprint(t: string) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, '0')).join(''); }
async function isServiceKey(token: string): Promise<boolean> {
  if (!token) return false;
  if (sameSecret(token, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')) return true;
  const fp = await fingerprint(token);
  if ((accepted.get(fp) ?? 0) > Date.now()) return true;
  const base = Deno.env.get('SUPABASE_URL');
  if (!base) return false;
  try {
    const r = await fetch(`${base}/auth/v1/admin/users?per_page=1`, { headers: { apikey: token, authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
    await r.body?.cancel();
    if (r.status === 200) { accepted.set(fp, Date.now() + 10 * 60_000); return true; }
  } catch { /* not accepted */ }
  return false;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'POST only' });
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!(await isServiceKey(token))) return json(401, { error: 'Not allowed' });

  let spec: any;
  try { spec = await req.json(); } catch { return json(400, { error: 'Send JSON' }); }

  let target: URL;
  try { target = new URL(String(spec?.url ?? '')); } catch { return json(400, { error: 'A full https URL is required' }); }
  if (target.protocol !== 'https:' || target.username || target.password || target.port || !ALLOWED_HOSTS.has(target.hostname)) {
    return json(403, { error: 'That host is not allowed' });
  }
  const method = String(spec.method ?? 'GET').toUpperCase();
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return json(400, { error: 'Unsupported method' });

  const headers = new Headers();
  for (const [k, v] of Object.entries((spec.headers ?? {}) as Record<string, unknown>)) {
    if (!DROP_REQUEST_HEADERS.has(k.toLowerCase()) && typeof v === 'string') headers.set(k, v);
  }
  let body: BodyInit | undefined;
  if (spec.body != null && method !== 'GET') body = spec.bodyEncoding === 'base64' ? fromBase64(String(spec.body)) : String(spec.body);

  const proxy = fixieClient();
  if (!proxy) return json(502, { relayError: 'PROXY', message: 'FIXIE_URL is not set on the relay, so the call was not sent.', similarNames: Object.keys(Deno.env.toObject()).filter((k) => /fix|prox/i.test(k)) });

  const timeoutMs = Math.min(Math.max(Number(spec.timeoutMs) || 25_000, 1_000), MAX_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(target.toString(), { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs), client: proxy } as RequestInit);
  } catch (e) {
    const err = e as Error;
    if (err?.name === 'TimeoutError') return json(502, { relayError: 'TIMEOUT', message: `No answer within ${timeoutMs} ms` });
    // The proxy turning us away (wrong login, plan used up) fails the tunnel before anything reaches the partner.
    const proxyFault = /proxy|tunnel|407|CONNECT/i.test(String(err?.message));
    console.error('[fixed-ip-relay]', target.hostname, proxyFault ? 'proxy failed:' : 'network error:', err?.message);
    return json(502, { relayError: proxyFault ? 'PROXY' : 'NETWORK', message: String(err?.message ?? err).slice(0, 200) });
  }

  const bytes = new Uint8Array(await res.arrayBuffer());
  const type = res.headers.get('content-type') ?? '';
  const text = isText(type);
  return json(200, {
    status: res.status,
    headers: { 'content-type': type, ...(res.headers.get('retry-after') ? { 'retry-after': res.headers.get('retry-after') } : {}) },
    body: text ? new TextDecoder().decode(bytes) : toBase64(bytes),
    bodyEncoding: text ? 'text' : 'base64',
  });
});
