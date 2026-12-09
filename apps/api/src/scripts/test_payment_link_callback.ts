/**
 * Payment-link return URL + paid-callback (no database, no network). Run: npm run test:link-callback
 * Covers URL validation + allowlist, signing, delivery retries, exactly-once callback on the ACTIVE->PAID flip,
 * callback failure not affecting settlement, and links without the new fields behaving as before.
 * Supabase and fetch are stubbed in memory; nothing is read or written anywhere real.
 */
// Dummy credentials so the client can be constructed; its .from() is replaced by an in-memory fake below.
process.env.SUPABASE_URL = 'http://127.0.0.1:1';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only';
process.env.RESEND_API_KEY = process.env.RESEND_API_KEY || 're_test_only';
import assert from 'assert';
import { supabase } from '../lib/supabase';
import {
    validateLinkUrl, normalizeOrigin, signCallback, verifyCallbackSignature, deliverCallback, notifyPaymentLinkPaid,
    CALLBACK_RETRY_DELAYS_MS, SIGNATURE_HEADER,
} from '../services/paymentLinkCallback.service';
import { markPaymentLinkPaid } from '../services/product_routing.service';

let passed = 0, failed = 0;
const tests: Array<[string, () => Promise<void> | void]> = [];
const test = (n: string, f: () => Promise<void> | void) => tests.push([n, f]);

const ORIGIN = 'https://nacosu-eballot.vercel.app';
const ALLOW = [ORIGIN];
const err = (u: any, allow: string[] | null = ALLOW, field = 'redirect_url') => { const r = validateLinkUrl(u, field, allow); assert.ok(!r.ok, `expected rejection of ${u}`); return (r as any).error as string; };
const okv = (u: string, allow: string[] = ALLOW) => { const r = validateLinkUrl(u, 'redirect_url', allow); assert.ok(r.ok, `expected ${u} to pass: ${(r as any).error}`); return (r as any).value as string; };

// ── URL validation ────────────────────────────────────────────────────────────
test('accepts an https URL on the allowlist', () => { okv(`${ORIGIN}/api?r=mwcb`); });
test('rejects http (non-local), other schemes, junk and non-strings', () => {
    err('http://nacosu-eballot.vercel.app/x'); err('javascript:alert(1)'); err('ftp://nacosu-eballot.vercel.app'); err('not a url'); err(123); err('');
});
test('rejects credentials in the URL', () => { assert.match(err('https://user:pw@nacosu-eballot.vercel.app/x'), /credentials/); });
test('rejects URLs over 500 chars', () => { assert.match(err(`${ORIGIN}/${'a'.repeat(500)}`), /500/); });
test('allowlist: other host, look-alike host, different port, empty/missing allowlist are all rejected with a clear message', () => {
    assert.match(err('https://evil.example.com/x'), /not on this organisation's allowed origins/);
    err('https://nacosu-eballot.vercel.app.evil.com/x');
    err('https://nacosu-eballot.vercel.app:8443/x');
    err(`${ORIGIN}/x`, []); err(`${ORIGIN}/x`, null);
});
test('localhost over http is allowed only outside production', () => {
    const prev = process.env.NODE_ENV, prevV = process.env.VERCEL_ENV;
    try {
        process.env.NODE_ENV = 'development'; delete process.env.VERCEL_ENV;
        okv('http://localhost:3000/cb', ['http://localhost:3000']); okv('http://127.0.0.1:3000/cb', ['http://127.0.0.1:3000']);
        err('http://example.com/cb', ['http://example.com']);
        process.env.NODE_ENV = 'production';
        err('http://localhost:3000/cb', ['http://localhost:3000']);
        assert.ok(!normalizeOrigin('http://localhost:3000').ok);
        process.env.NODE_ENV = 'development'; process.env.VERCEL_ENV = 'production';
        err('http://localhost:3000/cb', ['http://localhost:3000']);
    } finally { process.env.NODE_ENV = prev; if (prevV === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = prevV; }
});

// ── Signing ───────────────────────────────────────────────────────────────────
test('signature verifies, and fails for a tampered body, wrong secret or stale timestamp', () => {
    const body = '{"id":"x"}'; const h = signCallback('whsec_a', 1700000000, body);
    assert.ok(/^t=1700000000,v1=[0-9a-f]{64}$/.test(h));
    assert.ok(verifyCallbackSignature('whsec_a', h, body));
    assert.ok(!verifyCallbackSignature('whsec_a', h, '{"id":"y"}'));
    assert.ok(!verifyCallbackSignature('whsec_b', h, body));
    assert.ok(!verifyCallbackSignature('whsec_a', h, body, 300)); // 2023 timestamp is stale
});

// ── Delivery ──────────────────────────────────────────────────────────────────
const PAYLOAD = { id: 'link-1', status: 'PAID' as const, amount: 150, currency: 'ZMW', reference: 'REF-1', paid_at: '2026-12-09T10:00:00Z' };
test('delivers JSON with a valid signature header', async () => {
    const calls: any[] = [];
    const ok = await deliverCallback(`${ORIGIN}/api?r=mwcb`, 'whsec_a', PAYLOAD, { fetchImpl: async (u, init) => { calls.push({ u, init }); return { status: 200 }; }, sleep: async () => {} });
    assert.ok(ok); assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].init.method, 'POST'); assert.strictEqual(calls[0].init.redirect, 'manual');
    assert.deepStrictEqual(JSON.parse(calls[0].init.body), PAYLOAD);
    assert.ok(verifyCallbackSignature('whsec_a', calls[0].init.headers[SIGNATURE_HEADER], calls[0].init.body));
});
test('retries with backoff then succeeds; gives up (without throwing) after all attempts', async () => {
    let n = 0; const slept: number[] = [];
    assert.ok(await deliverCallback(ORIGIN, 's', PAYLOAD, { fetchImpl: async () => { n++; if (n < 3) throw new Error('boom'); return { status: 204 }; }, sleep: async ms => { slept.push(ms); } }));
    assert.strictEqual(n, 3); assert.deepStrictEqual(slept, CALLBACK_RETRY_DELAYS_MS.slice(0, 2));
    n = 0; const bad = await deliverCallback(ORIGIN, 's', PAYLOAD, { fetchImpl: async () => { n++; return { status: 500 }; }, sleep: async () => {} });
    assert.strictEqual(bad, false); assert.strictEqual(n, CALLBACK_RETRY_DELAYS_MS.length + 1);
});

// ── Settlement wiring (in-memory supabase) ─────────────────────────────────────
type Row = Record<string, any>;
function installFakeSupabase(db: { links: Row[]; org: Row }) {
    const orig = (supabase as any).from;
    (supabase as any).from = (table: string) => {
        const f: Row = { op: 'select', filters: [] as Array<[string, any, any?]>, patch: null, single: false };
        const run = () => {
            if (table === 'payment_links') {
                let rows = db.links.filter(r => f.filters.every(([k, v, kind]: any) => kind === 'in' ? v.includes(r[k]) : kind === 'notnull' ? r[k] != null : r[k] === v));
                if (f.op === 'update') rows.forEach(r => Object.assign(r, f.patch));
                return { data: rows.map(r => ({ ...r })), error: null };
            }
            if (table === 'organizations') return { data: f.op === 'update' ? null : db.org, error: null };
            return { data: f.single ? null : [], error: null }; // cashbook_entries, product_appointments, analytics…
        };
        const b: any = {
            select: () => b, update: (p: any) => { f.op = 'update'; f.patch = p; return b; },
            eq: (k: string, v: any) => { f.filters.push([k, v]); return b; }, is: (k: string, v: any) => { f.filters.push([k, v]); return b; },
            in: (k: string, v: any[]) => { f.filters.push([k, v, 'in']); return b; }, not: (k: string) => { f.filters.push([k, null, 'notnull']); return b; },
            maybeSingle: async () => { const r = run(); return { data: Array.isArray(r.data) ? r.data[0] ?? null : r.data, error: null }; },
            single: async () => { const r = run(); return { data: Array.isArray(r.data) ? r.data[0] ?? null : r.data, error: null }; },
            then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
        };
        return b;
    };
    return () => { (supabase as any).from = orig; };
}
const mkDb = (callback_url: string | null): { links: Row[]; org: Row } => ({
    links: [{ id: 'link-1', organization_id: 'org-1', reference: 'REF-1', status: 'ACTIVE', amount: 150, callback_url, redirect_url: callback_url ? ORIGIN : null, items: null, appointment_id: null, paid_at: null }],
    org: { link_allowed_origins: ALLOW, link_callback_secret: 'whsec_test' },
});
const withFetch = async (fn: (calls: any[]) => Promise<void>, impl?: () => Promise<any>) => {
    const real = globalThis.fetch; const calls: any[] = [];
    (globalThis as any).fetch = async (u: any, init: any) => { calls.push({ u, init }); return impl ? impl() : { status: 200 }; };
    try { await fn(calls); } finally { globalThis.fetch = real; }
};
const settle = async () => { await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r)); };

test('callback is sent exactly once when the link flips to PAID, even if both settle paths run; signature is valid', async () => {
    const db = mkDb(`${ORIGIN}/api?r=mwcb`); const restore = installFakeSupabase(db);
    try {
        await withFetch(async calls => {
            const [a, b] = await Promise.all([markPaymentLinkPaid('org-1', 'REF-1'), markPaymentLinkPaid('org-1', 'REF-1')]);
            assert.deepStrictEqual([a, b].sort(), [false, true]); // exactly one owner of the flip
            await settle(); await markPaymentLinkPaid('org-1', 'REF-1'); await settle(); // a late third path (sync) also does nothing
            assert.strictEqual(calls.length, 1);
            const body = JSON.parse(calls[0].init.body);
            assert.strictEqual(calls[0].u, `${ORIGIN}/api?r=mwcb`);
            assert.deepStrictEqual({ id: body.id, status: body.status, amount: body.amount, currency: body.currency, reference: body.reference }, { id: 'link-1', status: 'PAID', amount: 150, currency: 'ZMW', reference: 'REF-1' });
            assert.ok(body.paid_at);
            assert.ok(verifyCallbackSignature('whsec_test', calls[0].init.headers[SIGNATURE_HEADER], calls[0].init.body));
        });
        assert.strictEqual(db.links[0].status, 'PAID');
    } finally { restore(); }
});
test('a failing callback does not affect settlement (returns true at once, link is PAID)', async () => {
    const db = mkDb(`${ORIGIN}/api?r=mwcb`); const restore = installFakeSupabase(db);
    try {
        await withFetch(async () => {
            const t0 = Date.now(); const r = await markPaymentLinkPaid('org-1', 'REF-1');
            assert.strictEqual(r, true); assert.ok(Date.now() - t0 < 500, 'settlement must not wait for retries');
            assert.strictEqual(db.links[0].status, 'PAID');
        }, async () => { throw new Error('receiver down'); });
    } finally { restore(); }
});
test('links without the new fields settle exactly as before and send nothing', async () => {
    const db = mkDb(null); const restore = installFakeSupabase(db);
    try {
        await withFetch(async calls => { assert.strictEqual(await markPaymentLinkPaid('org-1', 'REF-1'), true); await settle(); assert.strictEqual(calls.length, 0); assert.strictEqual(db.links[0].status, 'PAID'); });
    } finally { restore(); }
});
test('callback to an origin removed from the allowlist is skipped; lookup errors are swallowed', async () => {
    const db = mkDb(`${ORIGIN}/api`); db.org.link_allowed_origins = []; const restore = installFakeSupabase(db);
    try {
        await withFetch(async calls => { await notifyPaymentLinkPaid('org-1', ['link-1']); assert.strictEqual(calls.length, 0); });
        (supabase as any).from = () => { throw new Error('db down'); };
        await notifyPaymentLinkPaid('org-1', ['link-1']); // must not throw
    } finally { restore(); }
});

(async () => {
    for (const [name, fn] of tests) {
        try { await fn(); passed++; console.log('PASS ', name); } catch (e: any) { failed++; console.log('FAIL ', name, '—', e.message); }
    }
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
})();
