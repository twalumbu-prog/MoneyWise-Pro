import axios from 'axios';
import { randomUUID } from 'crypto';
import { supabase } from '../lib/supabase';

/**
 * Bill payments through Lenco's v2 bills API (airtime for now). Off unless LENCO_BILLS_ENABLED=1.
 *
 * Verified against a live account (K5 airtime, Dec 2026):
 *   GET  /v2/bills/products            -> { data: { products: [...] } }
 *   POST /v2/bills                     -> { productId, accountId, amount, type, provider, reference, accountNumber }
 * The phone number goes in `accountNumber` ("phone", "phoneNumber", "customerId" are all refused).
 * Products with requiresResolution (data bundles, water) need POST /v2/bills/resolve first; its fields are not known yet, so they are refused here.
 *
 * Safety: every payment needs an idempotency key; a clear 4xx is FAILED (nothing charged), anything unclear (timeout, 5xx) is UNKNOWN and is
 * never re-sent. Re-check it by reference with refresh().
 */
const BASE = 'https://api.lenco.co/access/v2';
const MAX_AMOUNT = () => Number(process.env.LENCO_BILLS_MAX) || 200;

export class BillError extends Error {
    constructor(message: string, public httpStatus = 400, public code = 'BAD_REQUEST') { super(message); }
}

export const billsEnabled = () => process.env.LENCO_BILLS_ENABLED === '1';

// Bill Payment is switched on for all of the account's Lenco keys, so the normal platform key works. LENCO_BILLS_SECRET_KEY only exists to override it.
const key = () => process.env.LENCO_BILLS_SECRET_KEY || process.env.LENCO_SECRET_KEY || '';
const accountId = () => process.env.LENCO_BILLS_ACCOUNT_ID || '';
const headers = () => ({ Authorization: `Bearer ${key()}`, Accept: 'application/json', 'Content-Type': 'application/json' });

export function setup() {
    const missing = [!billsEnabled() && 'LENCO_BILLS_ENABLED=1', !key() && 'LENCO_SECRET_KEY', !accountId() && 'LENCO_BILLS_ACCOUNT_ID'].filter(Boolean);
    return { ready: missing.length === 0, missing, maxAmount: MAX_AMOUNT() };
}
function assertReady() {
    const s = setup();
    if (!s.ready) throw new BillError(`Bill payments aren’t switched on. Missing: ${s.missing.join(', ')}`, 503, 'NOT_READY');
}

export const toLocalPhone = (raw: string) => {
    const d = String(raw ?? '').replace(/\D/g, '');
    if (/^260\d{9}$/.test(d)) return `0${d.slice(3)}`;
    if (/^0\d{9}$/.test(d)) return d;
    if (/^\d{9}$/.test(d)) return `0${d}`;
    throw new BillError('That doesn’t look like a Zambian mobile number.');
};

const HIDDEN_PRODUCT_IDS = ['4882', '5441'];

export async function listProducts(category?: string) {
    assertReady();
    const r = await axios.get(`${BASE}/bills/products`, { headers: headers(), timeout: 25000, validateStatus: () => true });
    if (r.status !== 200) throw new BillError(r.data?.message || 'Lenco refused the product list.', 502, 'UPSTREAM');
    const all: any[] = r.data?.data?.products ?? [];
    // Lenco's list leaves out a few products that still work when asked for by id (found by scanning ids, Dec 2026):
    // Topstar TV and Lusaka Water. They are added back here. ZESCO and DStv are not available to the API at all yet.
    const have = new Set(all.map((p) => String(p.id)));
    const extras = await Promise.all(HIDDEN_PRODUCT_IDS.filter((id) => !have.has(id)).map(async (id) => {
        try { const x = await axios.get(`${BASE}/bills/products/${id}`, { headers: headers(), timeout: 15000, validateStatus: () => true }); return x.status === 200 ? x.data?.data : null; } catch { return null; }
    }));
    for (const e of extras) if (e?.id) all.push(e);
    // ZESCO electricity is not a listed product: Lenco takes it as type "electricity" with no product id (seen in the dashboard's own call).
    if (!all.some((p) => p.category === 'electricity')) all.push({ id: 'electricity', name: 'ZESCO Electricity', category: 'electricity', provider: 'ZESCO', type: 'electricity', amount: { type: 'variable', value: null }, requiresResolution: true });
    return all.filter((p) => !category || p.category === category).map((p) => ({ id: String(p.id), name: p.name, category: p.category, provider: p.provider, type: p.type, amountType: p.amount?.type, amount: p.amount?.value ? Number(p.amount.value) : null, needsLookup: !!p.requiresResolution }));
}

/**
 * Account lookup for products with needsLookup (data bundles, water). The request shape is accepted by Lenco (a wrong number gets "Select a valid
 * account", not "Invalid Params"), but it has only been tried with made-up numbers, so the success response is UNVERIFIED and returned as Lenco sent it.
 */
export async function lookup(p: { productId: string; accountNumber: string; amount?: number }) {
    assertReady();
    const product = (await listProducts()).find((x) => x.id === String(p.productId));
    if (!product) throw new BillError('Lenco doesn’t list that product.', 404, 'NO_PRODUCT');
    const acct = String(p.accountNumber ?? '').trim();
    if (!acct) throw new BillError('Enter the account or phone number.');
    // The debit account id has to be sent too: without it Lenco answers "Select a valid account" for every number (found Dec 2026 by comparing with the dashboard's own call).
    let body: any = { productId: product.id, accountId: accountId(), accountNumber: acct, type: product.type, provider: product.provider };
    if (product.category === 'electricity') {
        const amt = Number(p.amount);
        if (!Number.isFinite(amt) || amt < 1) throw new BillError('Enter the amount first. ZESCO checks the meter against it.');
        body = { type: 'electricity', accountId: accountId(), accountNumber: acct, amount: amt };
    }
    const r = await axios.post(`${BASE}/bills/resolve`, body, { headers: headers(), timeout: 25000, validateStatus: () => true });
    if (r.status >= 200 && r.status < 300) return r.data?.data ?? r.data;
    throw new BillError(r.data?.message || 'Lenco couldn’t find that account.', r.status >= 500 ? 502 : 400, 'LOOKUP');
}

const mapStatus = (s?: string) => (s === 'successful' ? 'SUCCESSFUL' : s === 'failed' ? 'FAILED' : 'PENDING');

export async function buy(p: { adminId: string; organizationId?: string | null; productId: string; phone?: string; accountNumber?: string; amount?: number; idempotencyKey: string }) {
    assertReady();
    const idem = String(p.idempotencyKey || '').trim();
    if (idem.length < 8) throw new BillError('This needs an idempotency key (at least 8 characters) so a retry can’t pay twice.');
    const { data: existing } = await supabase.from('lenco_bill_payments').select('*').eq('idempotency_key', idem).maybeSingle();
    if (existing) return existing;

    const product = (await listProducts()).find((x) => x.id === String(p.productId));
    if (!product) throw new BillError('Lenco doesn’t list that product.', 404, 'NO_PRODUCT');
    if (!['airtime', 'data', 'water', 'tv', 'electricity'].includes(product.category)) throw new BillError('That kind of bill can’t be bought here yet.', 400, 'UNSUPPORTED');
    const amount = product.amountType === 'fixed' ? Number(product.amount) : Number(p.amount);
    if (!Number.isFinite(amount) || amount < 1) throw new BillError('Enter an amount of at least K1.');
    if (amount > MAX_AMOUNT()) throw new BillError(`The limit per purchase is K${MAX_AMOUNT()}.`, 400, 'LIMIT');
    // Airtime and data go to a phone number; water and TV go to the customer's account / smartcard number.
    const rawAccount = String(p.accountNumber ?? p.phone ?? '').trim();
    const phone = ['water', 'tv', 'electricity'].includes(product.category) ? rawAccount.replace(/\s+/g, '') : toLocalPhone(rawAccount);
    if (!phone) throw new BillError('Enter the account number.');
    // Products that need a lookup are checked first, here on the server, so nothing is charged for an account Lenco can't find.
    // Electricity: the meter check gives a one-time resolution that the payment has to quote. It is made here, right before paying.
    let resolutionId: string | undefined;
    if (product.category === 'electricity') {
        const rz = await lookup({ productId: product.id, accountNumber: phone, amount });
        if (!rz?.id || rz.status !== 'ready-for-payment') throw new BillError('Lenco couldn’t prepare that purchase for this meter.', 400, 'LOOKUP');
        resolutionId = rz.id;
    } else if (product.needsLookup) await lookup({ productId: product.id, accountNumber: phone });

    const id = randomUUID();
    const reference = `mw-bill-${id.slice(0, 18)}`;
    const { error } = await supabase.from('lenco_bill_payments').insert({ id, idempotency_key: idem, organization_id: p.organizationId ?? null, created_by: p.adminId, product_id: product.id, product_name: product.name, category: product.category, account_number: phone, amount, reference, status: 'CREATED' });
    if (error) {
        const { data: again } = await supabase.from('lenco_bill_payments').select('*').eq('idempotency_key', idem).maybeSingle();
        if (again) return again;
        throw new BillError('Couldn’t record the request. Nothing was sent.', 500, 'DB');
    }
    try {
        const body: any = resolutionId ? { type: 'electricity', accountId: accountId(), amount, reference, accountNumber: phone, resolutionId } : { productId: product.id, accountId: accountId(), amount, type: product.type, provider: product.provider, reference, accountNumber: phone };
        const r = await axios.post(`${BASE}/bills`, body, { headers: headers(), timeout: 45000, validateStatus: () => true });
        if (r.status >= 200 && r.status < 300 && r.data?.data) {
            const d = r.data.data;
            await supabase.from('lenco_bill_payments').update({ status: mapStatus(d.status), lenco_id: d.id ?? null, lenco_reference: d.lencoReference ?? null, failed_reason: d.failedReason ?? null, last_response: d, updated_at: new Date().toISOString() }).eq('id', id);
        } else if (r.status >= 400 && r.status < 500) {
            await supabase.from('lenco_bill_payments').update({ status: 'FAILED', failed_reason: String(r.data?.message ?? 'Refused').slice(0, 300), last_response: r.data, updated_at: new Date().toISOString() }).eq('id', id);
        } else {
            await supabase.from('lenco_bill_payments').update({ status: 'UNKNOWN', failed_reason: `Lenco answered ${r.status}`, updated_at: new Date().toISOString() }).eq('id', id);
        }
    } catch (e: any) {
        await supabase.from('lenco_bill_payments').update({ status: 'UNKNOWN', failed_reason: String(e?.message ?? 'No answer from Lenco').slice(0, 300), updated_at: new Date().toISOString() }).eq('id', id);
    }
    return (await supabase.from('lenco_bill_payments').select('*').eq('id', id).single()).data;
}

/** Ask Lenco what happened to a payment that is PENDING or UNKNOWN. Never sends anything new. */
export async function refresh(id: string) {
    assertReady();
    const { data: row } = await supabase.from('lenco_bill_payments').select('*').eq('id', id).maybeSingle();
    if (!row) throw new BillError('Payment not found.', 404, 'NOT_FOUND');
    if (!['PENDING', 'UNKNOWN', 'CREATED'].includes(row.status)) return row;
    // The by-reference route is not confirmed on v2; try the likely shapes, and leave the row as is if none answers.
    for (const path of [`/bills/by-reference/${encodeURIComponent(row.reference)}`, `/bills?reference=${encodeURIComponent(row.reference)}`]) {
        const r = await axios.get(`${BASE}${path}`, { headers: headers(), timeout: 20000, validateStatus: () => true }).catch(() => null);
        const d = r?.status === 200 ? (Array.isArray(r.data?.data) ? r.data.data[0] : r.data?.data?.bills?.[0] ?? r.data?.data) : null;
        if (d?.status) {
            await supabase.from('lenco_bill_payments').update({ status: mapStatus(d.status), lenco_id: d.id ?? row.lenco_id, lenco_reference: d.lencoReference ?? row.lenco_reference, failed_reason: d.failedReason ?? null, last_response: d, updated_at: new Date().toISOString() }).eq('id', id);
            break;
        }
    }
    return (await supabase.from('lenco_bill_payments').select('*').eq('id', id).single()).data;
}

/** Workspaces allowed to buy bills from the app (LENCO_BILLS_ORGS, comma-separated ids). Empty means nobody; super admins use their own screen. */
export const orgAllowed = (orgId?: string | null) => !!orgId && String(process.env.LENCO_BILLS_ORGS || '').split(',').map((x) => x.trim()).filter(Boolean).includes(orgId);

export async function list(limit = 50, organizationId?: string) {
    let q = supabase.from('lenco_bill_payments').select('*').order('created_at', { ascending: false }).limit(limit);
    if (organizationId) q = q.eq('organization_id', organizationId);
    const { data } = await q;
    return data ?? [];
}
