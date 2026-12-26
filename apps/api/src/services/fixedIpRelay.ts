import axios, { AxiosError, type InternalAxiosRequestConfig, type AxiosResponse } from 'axios';

/**
 * Calls to Lenco, Lipila and Smart Data must leave from addresses those services have approved. On Vercel that is a Fixie proxy
 * (FIXIE_URL). A Cloudflare Worker can't use a proxy, so with FIXED_IP_RELAY=supabase these calls go to the `fixed-ip-relay` Supabase function
 * instead, which makes them through Fixie. Same fixed addresses, same plan; the function only talks to those three hosts and only to callers
 * holding the service key. Off by default, so nothing changes until the setting is turned on.
 */
export const relayOn = (env: NodeJS.ProcessEnv = process.env): boolean => (env.FIXED_IP_RELAY ?? '').trim().toLowerCase() === 'supabase';

const relayUrl = (): string => (process.env.FIXED_IP_RELAY_URL ?? `${(process.env.SUPABASE_URL ?? '').replace(/\/$/, '')}/functions/v1/fixed-ip-relay`).trim();

/** The relay (or its login) turned the call away: it was never sent to the partner, so nothing reached it. */
export class RelayRefusedError extends Error {
    constructor(message: string, readonly status: number) { super(message); this.name = 'RelayRefusedError'; }
}

export interface RelayRequest { url: string; method?: string; headers?: Record<string, string>; body?: string | Uint8Array | null; timeoutMs?: number }
export interface RelayAnswer { status: number; headers: Record<string, string>; body: string | Buffer }

/** One call through the relay. Resolves with the partner's own answer, whatever its status; throws when no answer from the partner came back. */
export async function relayCall(req: RelayRequest, fetchImpl: typeof fetch = fetch): Promise<RelayAnswer> {
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!key) throw new RelayRefusedError('The fixed-address relay has no service key to use, so nothing was sent.', 500);
    const binary = req.body != null && typeof req.body !== 'string';
    const timeoutMs = req.timeoutMs ?? 25_000;
    let res: Response;
    try {
        res = await fetchImpl(relayUrl(), {
            method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
            body: JSON.stringify({
                url: req.url, method: req.method ?? 'GET', headers: req.headers ?? {}, timeoutMs,
                ...(req.body == null ? {} : { body: binary ? Buffer.from(req.body as Uint8Array).toString('base64') : req.body, bodyEncoding: binary ? 'base64' : 'text' }),
            }),
            signal: AbortSignal.timeout(timeoutMs + 8_000),
        });
    } catch (e: any) {
        if (e?.name === 'TimeoutError' || e?.name === 'AbortError') throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
        throw e;
    }
    const j: any = await res.json().catch(() => null);
    if (res.status === 401 || res.status === 403 || res.status === 400) throw new RelayRefusedError(`The fixed-address relay refused the call (${res.status}), so nothing reached the service.`, res.status);
    if (j?.relayError === 'PROXY') throw new RelayRefusedError(`The fixed-address service refused the connection, so nothing reached the service. ${j.message ?? ''}`.trim(), 502);
    if (j?.relayError === 'TIMEOUT') throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    if (j?.relayError) throw new Error(`relay: ${j.message ?? j.relayError}`);
    if (!res.ok || typeof j?.status !== 'number') throw new Error(`relay answered ${res.status}`);
    return { status: j.status, headers: j.headers ?? {}, body: j.bodyEncoding === 'base64' ? Buffer.from(String(j.body ?? ''), 'base64') : String(j.body ?? '') };
}

/** A `fetch` that goes through the relay. Same shape as `fetch` for the calls MoneyWise makes (url, method, headers, string body, signal). */
export async function relayFetch(url: string, init: RequestInit = {}, fetchImpl?: typeof fetch): Promise<Response> {
    const headers: Record<string, string> = {};
    new Headers(init.headers as HeadersInit | undefined).forEach((v, k) => { headers[k] = v; });
    const a = await relayCall({ url, method: init.method, headers, body: (init.body as string | null | undefined) ?? null }, fetchImpl);
    return new Response([204, 205, 304].includes(a.status) ? null : (a.body as BodyInit), { status: a.status, headers: a.headers });
}

/**
 * An axios adapter that sends the request through the relay. Put it on a request's config (`adapter: relayAdapter`): axios still builds the
 * URL and body and still parses the answer, so the calling code is unchanged. A refused call throws, as a refused connection would.
 */
export async function relayAdapter(config: InternalAxiosRequestConfig, fetchImpl?: typeof fetch): Promise<AxiosResponse> {
    const url = axios.getUri(config);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((config.headers as any)?.toJSON?.() ?? config.headers ?? {})) if (v != null && typeof v !== 'object') headers[k] = String(v);
    const data: any = config.data;
    const body = data == null ? null : typeof data === 'string' ? data : Buffer.isBuffer(data) || data instanceof Uint8Array ? data : String(data);
    let a: RelayAnswer;
    try {
        a = await relayCall({ url, method: String(config.method ?? 'get').toUpperCase(), headers, body, timeoutMs: config.timeout && config.timeout > 0 ? config.timeout : undefined }, fetchImpl);
    } catch (e: any) {
        throw new AxiosError(e?.message ?? 'relay failed', e?.name === 'TimeoutError' ? AxiosError.ETIMEDOUT : e instanceof RelayRefusedError ? 'ERR_RELAY_REFUSED' : AxiosError.ERR_NETWORK, config, undefined, undefined);
    }
    const response: AxiosResponse = { data: a.body, status: a.status, statusText: '', headers: a.headers, config, request: {} };
    if (!config.validateStatus || config.validateStatus(a.status)) return response;
    throw new AxiosError(`Request failed with status code ${a.status}`, a.status >= 500 ? AxiosError.ERR_BAD_RESPONSE : AxiosError.ERR_BAD_REQUEST, config, undefined, response);
}
