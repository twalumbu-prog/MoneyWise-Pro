import { isPersonalOrganization } from '../lib/orgType';
import { billAccount, type BillAccount } from '../utils/billCategory';
import axios from 'axios';
import { randomUUID } from 'crypto';
import { supabase } from '../lib/supabase';
import { LencoService } from './lenco.service';
import { cashbookService } from './cashbook.service';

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

export async function buy(p: { billsAccount?: boolean; adminId: string; organizationId?: string | null; productId: string; phone?: string; accountNumber?: string; amount?: number; idempotencyKey: string }) {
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

    // Workspaces on the pilot list pay from the bills account itself. Everyone else pays from their own wallet: check it can cover this first.
    const own = !p.billsAccount && !orgSelfFunded(p.organizationId);
    let walletId: string | null = null;
    if (own) {
        const f = await funding(p.organizationId);
        if (f.available < amount) throw new BillError(`Your wallet has K${Math.max(0, f.available).toFixed(2)} available. This needs K${amount.toFixed(2)}.`, 402, 'INSUFFICIENT');
        walletId = f.walletId;
    }
    const id = randomUUID();
    const reference = `mw-bill-${id.slice(0, 18)}`;
    const { error } = await supabase.from('lenco_bill_payments').insert({ id, idempotency_key: idem, organization_id: p.organizationId ?? null, created_by: p.adminId, product_id: product.id, product_name: product.name, category: product.category, account_number: phone, amount, reference, status: 'CREATED', ...(own ? { charge_status: 'DUE', charge_reference: `MWBILL-${id.replace(/-/g, '').slice(0, 14).toUpperCase()}`, wallet_id: walletId } : {}) });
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
            await supabase.from('lenco_bill_payments').update({ status: 'FAILED', charge_status: 'NONE', failed_reason: String(r.data?.message ?? 'Refused').slice(0, 300), last_response: r.data, updated_at: new Date().toISOString() }).eq('id', id);
        } else {
            await supabase.from('lenco_bill_payments').update({ status: 'UNKNOWN', failed_reason: `Lenco answered ${r.status}`, updated_at: new Date().toISOString() }).eq('id', id);
        }
    } catch (e: any) {
        await supabase.from('lenco_bill_payments').update({ status: 'UNKNOWN', failed_reason: String(e?.message ?? 'No answer from Lenco').slice(0, 300), updated_at: new Date().toISOString() }).eq('id', id);
    }
    await collect(id).catch((e) => console.error('[Bills] collect:', e?.message ?? e));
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
            const st = mapStatus(d.status);
            await supabase.from('lenco_bill_payments').update({ status: st, ...(st === 'FAILED' && row.charge_status === 'DUE' ? { charge_status: 'NONE' } : {}), lenco_id: d.id ?? row.lenco_id, lenco_reference: d.lencoReference ?? row.lenco_reference, failed_reason: d.failedReason ?? null, last_response: d, updated_at: new Date().toISOString() }).eq('id', id);
            break;
        }
    }
    await collect(id).catch((e) => console.error('[Bills] collect:', e?.message ?? e));
    return (await supabase.from('lenco_bill_payments').select('*').eq('id', id).single()).data;
}

/** Workspaces on the pilot list (LENCO_BILLS_ORGS, comma-separated ids): their bills come out of the bills account itself, not a wallet. */
export const orgSelfFunded = (orgId?: string | null) => !!orgId && String(process.env.LENCO_BILLS_ORGS || '').split(',').map((x) => x.trim()).filter(Boolean).includes(orgId);
/** Whether a workspace may use the Buy tab. LENCO_BILLS_ALL=1 opens it to every workspace that has a wallet; they pay from it. */
export async function orgAllowed(orgId?: string | null): Promise<boolean> {
    if (!orgId) return false;
    if (orgSelfFunded(orgId)) return true;
    if (process.env.LENCO_BILLS_ALL !== '1') return false;
    return hasWallet(orgId);
}
export async function hasWallet(orgId: string): Promise<boolean> {
    const { data } = await supabase.from('organizations').select('lenco_subaccount_id').eq('id', orgId).maybeSingle();
    return !!data?.lenco_subaccount_id;
}
/** Bills are open to all, but this workspace has no wallet yet: the app shows "Activate your wallet" instead of the form. */
export async function needsWallet(orgId?: string | null): Promise<boolean> {
    return !!orgId && process.env.LENCO_BILLS_ALL === '1' && !orgSelfFunded(orgId) && !(await hasWallet(orgId));
}

// ── Charging a workspace's wallet ──────────────────────────────────────────────────────────────────
// The wallet is charged AFTER Lenco confirms the bill, by the same on-us transfer subscriptions use (to the MoneyWise settlement merchant).
// Before buying, the wallet balance minus bills already bought but not yet collected must cover the amount, so nothing is promised that the
// wallet can't pay and no refund is ever needed: a bill that fails simply never charges.
const SETTLEMENT_TILL_NUMBER = process.env.MONEYWISE_SETTLEMENT_TILL_NUMBER || '9838830';

async function mainWalletId(orgId: string): Promise<string | null> {
    const { data } = await supabase.from('organization_wallets').select('id').eq('organization_id', orgId).eq('is_main', true).maybeSingle();
    return data?.id ?? null;
}
async function funding(orgId?: string | null) {
    if (!orgId) throw new BillError('No workspace.', 400, 'NO_ORG');
    const walletId = await mainWalletId(orgId);
    const balance = Number(await cashbookService.getCurrentBalance(orgId, 'MONEYWISE_WALLET', walletId || undefined)) || 0;
    const { data: due } = await supabase.from('lenco_bill_payments').select('amount').eq('organization_id', orgId).in('charge_status', ['DUE', 'COLLECTING', 'COLLECT_FAILED']).in('status', ['SUCCESSFUL', 'PENDING', 'UNKNOWN', 'CREATED']);
    const owed = (due ?? []).reduce((a: number, r: any) => a + Number(r.amount || 0), 0);
    return { walletId, balance, owed, available: Math.round((balance - owed) * 100) / 100 };
}
export const walletFunding = funding;

/** A personal account's bills sort themselves: what was bought says what it was for. Never stands in the way of recording the payment. */
async function billAccountId(orgId: string, category: string | null): Promise<string | null> {
    try {
        if (!(await isPersonalOrganization(orgId))) return null;
        const { data } = await supabase.from('accounts').select('id, name').eq('organization_id', orgId).eq('type', 'EXPENSE').eq('is_active', true);
        return billAccount(category, (data ?? []) as BillAccount[])?.id ?? null;
    } catch { return null; }
}

/** Takes the money for one confirmed bill out of the workspace wallet. Safe to call again: the transfer reference is fixed per bill, which Lenco will not accept twice. */
export async function collect(id: string) {
    const { data: row } = await supabase.from('lenco_bill_payments').select('*').eq('id', id).maybeSingle();
    if (!row || !['DUE', 'COLLECT_FAILED'].includes(row.charge_status) || row.status !== 'SUCCESSFUL' || !row.organization_id) return row;
    const { data: claimed } = await supabase.from('lenco_bill_payments').update({ charge_status: 'COLLECTING', charge_error: null, updated_at: new Date().toISOString() }).eq('id', id).in('charge_status', ['DUE', 'COLLECT_FAILED']).select('id').maybeSingle();
    if (!claimed) return row;
    const ref = row.charge_reference as string;
    const { data: org } = await supabase.from('organizations').select('lenco_subaccount_id, lenco_secret_key').eq('id', row.organization_id).maybeSingle();
    try {
        if (!org?.lenco_subaccount_id) throw new Error('This workspace has no wallet account.');
        const key = org.lenco_secret_key || undefined;
        const seen = await LencoService.getTransferStatus(ref, key).catch(() => null);
        if (!seen) {
            const narration = `${String(row.product_name || 'Bill').slice(0, 30)} ${ref}`.slice(0, 60);
            await LencoService.transferToLencoMerchant({ amount: Number(row.amount), reference: ref, tillNumber: SETTLEMENT_TILL_NUMBER, narration }, org.lenco_subaccount_id, key);
        }
        let state = String(seen?.status || '').toLowerCase();
        for (let i = 0; i < 6 && state !== 'successful'; i++) {
            await new Promise((r) => setTimeout(r, 1500));
            state = String((await LencoService.getTransferStatus(ref, key).catch(() => null))?.status || '').toLowerCase();
            if (['failed', 'declined', 'rejected'].includes(state)) throw new Error('The wallet transfer was not completed.');
        }
        if (state !== 'successful') { await supabase.from('lenco_bill_payments').update({ charge_status: 'DUE', updated_at: new Date().toISOString() }).eq('id', id); return row; }
        const { data: have } = await supabase.from('cashbook_entries').select('id').eq('organization_id', row.organization_id).eq('external_reference', ref).maybeSingle();
        if (!have) {
            const today = new Date().toISOString().split('T')[0];
            const accountId = await billAccountId(row.organization_id, row.category);
            await cashbookService.createEntry(row.organization_id, { description: `Bill payment: ${row.product_name} ${row.account_number} | Ref: ${ref}`, credit: Number(row.amount), debit: 0, account_type: 'MONEYWISE_WALLET', entry_type: 'EXPENSE', status: 'COMPLETED', date: today, reference_number: ref, external_reference: ref, ...(accountId ? { account_id: accountId } : {}), ...(row.wallet_id ? { wallet_id: row.wallet_id } : {}) } as any);
        }
        await supabase.from('lenco_bill_payments').update({ charge_status: 'COLLECTED', updated_at: new Date().toISOString() }).eq('id', id);
    } catch (e: any) {
        await supabase.from('lenco_bill_payments').update({ charge_status: 'COLLECT_FAILED', charge_error: String(e?.message ?? 'Failed').slice(0, 300), updated_at: new Date().toISOString() }).eq('id', id);
    }
    return (await supabase.from('lenco_bill_payments').select('*').eq('id', id).single()).data;
}
/** Retries any bill of this workspace whose wallet charge is still waiting. */
export async function collectDue(orgId: string) {
    const { data } = await supabase.from('lenco_bill_payments').select('id').eq('organization_id', orgId).eq('status', 'SUCCESSFUL').in('charge_status', ['DUE', 'COLLECT_FAILED']).limit(5);
    for (const r of data ?? []) await collect(r.id).catch(() => undefined);
}

export async function list(limit = 50, organizationId?: string) {
    let q = supabase.from('lenco_bill_payments').select('*').order('created_at', { ascending: false }).limit(limit);
    if (organizationId) q = q.eq('organization_id', organizationId);
    const { data } = await q;
    return data ?? [];
}
