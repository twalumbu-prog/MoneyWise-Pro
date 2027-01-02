import axios from 'axios';
import { supabase } from '../lib/supabase';

/**
 * School fees through Master-Fees. The school, the balance, the fees and the charge itself all live in Master-Fees; MoneyWise only
 * (1) works out which phone number is the parent's and (2) asks Master-Fees' /moneywise door about that number.
 *
 * The parent's number is the one they enter on the School fees screen; it is saved on the account (users.preferences.school_fees) and the
 * schools' own records decide which children are linked to it. There is deliberately no code check: the number is the link. To keep it from
 * being used to browse other parents' numbers, changing it is limited to a few times a day.
 *
 * Needs MASTERFEES_PARTNER_URL (e.g. https://<project>.supabase.co/functions/v1/api) and MASTERFEES_PARTNER_SECRET (same value as
 * MONEYWISE_PARTNER_SECRET on the Master-Fees function). Without both, school fees stay switched off.
 */
export class SchoolFeesError extends Error {
    constructor(message: string, public httpStatus = 400, public code = 'SCHOOL_FEES', public extra: Record<string, unknown> = {}) { super(message); }
}

const base = () => String(process.env.MASTERFEES_PARTNER_URL || '').replace(/\/$/, '');
const secret = () => String(process.env.MASTERFEES_PARTNER_SECRET || '');
export const schoolFeesConfigured = () => !!base() && secret().length >= 24;

const MAX_CHANGES_PER_DAY = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

/** +260XXXXXXXXX from any usual way of writing a Zambian mobile number, or null. */
export function normalisePhone(raw: unknown): string | null {
    let d = String(raw ?? '').replace(/\D/g, '');
    if (d.startsWith('260')) d = d.slice(3); else if (d.startsWith('0')) d = d.slice(1);
    return d.length === 9 && (d[0] === '9' || d[0] === '7') ? `+260${d}` : null;
}

async function loadPrefs(userId: string): Promise<Record<string, any>> {
    const { data } = await supabase.from('users').select('preferences').eq('id', userId).maybeSingle();
    return { ...((data?.preferences as Record<string, any>) || {}) };
}

/** The number this person has entered for school fees, or null. */
export async function savedPhone(userId: string): Promise<string | null> {
    const p = (await loadPrefs(userId)).school_fees;
    return typeof p?.phone === 'string' && p.phone ? p.phone : null;
}

export async function setPhone(userId: string, raw: unknown): Promise<{ phone: string }> {
    const phone = normalisePhone(raw);
    if (!phone) throw new SchoolFeesError('Enter a Zambian mobile number, like 097 123 4567.', 400, 'BAD_PHONE');
    const prefs = await loadPrefs(userId);
    const sf = prefs.school_fees || {};
    if (sf.phone === phone) return { phone };
    const now = Date.now();
    const recent: number[] = (Array.isArray(sf.changes) ? sf.changes : []).filter((t: unknown) => typeof t === 'number' && now - t < DAY_MS);
    if (recent.length >= MAX_CHANGES_PER_DAY) throw new SchoolFeesError('You’ve tried a few numbers already. Please try again tomorrow.', 429, 'TOO_MANY_NUMBERS');
    prefs.school_fees = { phone, changes: [...recent, now] };
    const { error } = await supabase.from('users').update({ preferences: prefs }).eq('id', userId);
    if (error) throw error;
    return { phone };
}

async function call<T = any>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    if (!schoolFeesConfigured()) throw new SchoolFeesError('School fees aren’t switched on yet.', 404, 'NOT_AVAILABLE');
    try {
        const res = await axios.request({
            method, url: `${base()}/moneywise${path}`, data: body, timeout: 25_000,
            headers: { 'X-MoneyWise-Secret': secret(), 'Content-Type': 'application/json' },
        });
        return res.data?.data as T;
    } catch (e: any) {
        const err = e.response?.data?.error;
        if (err?.message) throw new SchoolFeesError(String(err.message), e.response.status >= 500 ? 502 : e.response.status, String(err.code || 'SCHOOL_FEES'), { max_amount: err.max_amount, balance: err.balance });
        console.error('[SchoolFees]', path, e?.message ?? e);
        throw new SchoolFeesError('Couldn’t reach school fees just now. Please try again.', 502, 'UNAVAILABLE');
    }
}

async function phoneOrThrow(userId: string): Promise<string> {
    const phone = await savedPhone(userId);
    if (!phone) throw new SchoolFeesError('Enter your phone number first. School fees are matched to the number the school has for you.', 409, 'PHONE_NEEDED');
    return phone;
}

/** What the parent chose to pay for. Prices, balances and discounts are all worked out again on the Master-Fees side. */
export interface FeeCart {
    lines?: { id: string; amount: number }[];
    extras?: { fee_item_id: string; quantity: number }[];
    discountIds?: string[];
    term?: number; year?: number;
    /** Older shape: one amount shared over the oldest open lines. */
    amount?: number;
}

const cartBody = (cart: FeeCart) => ({
    lines: cart.lines, extras: cart.extras, discount_ids: cart.discountIds, term: cart.term, year: cart.year, amount: cart.amount,
});

export async function status(userId: string) {
    const configured = schoolFeesConfigured();
    return { available: configured, phone: configured ? await savedPhone(userId) : null };
}

export async function children(userId: string): Promise<{ children: any[]; maxTotal: number }> {
    const phone = await phoneOrThrow(userId);
    const data = await call<{ children: any[]; fees: { max_total: number } }>('POST', '/children', { phone });
    return { children: data.children, maxTotal: data.fees?.max_total ?? 9900 };
}

/** What is owed (with due dates), what else the school sells for this child's grade, and the discounts they can claim. */
export async function catalog(userId: string, studentId: string) {
    return call('POST', '/catalog', { phone: await phoneOrThrow(userId), student_id: studentId });
}

/** Several children at one school in one payment. Each child's cart is checked on its own on the Master-Fees side. */
export interface ChildCart extends FeeCart { studentId: string }
const studentsBody = (list: ChildCart[]) => list.map((c) => ({ student_id: c.studentId, ...cartBody(c) }));

export async function quote(userId: string, studentId: string, cart: FeeCart) {
    return call('POST', '/quote', { phone: await phoneOrThrow(userId), student_id: studentId, ...cartBody(cart) });
}

export async function quoteMany(userId: string, list: ChildCart[]) {
    return call('POST', '/quote', { phone: await phoneOrThrow(userId), students: studentsBody(list) });
}

export async function payMany(userId: string, p: { students: ChildCart[]; payerPhone: string; idempotencyKey: string }) {
    return call('POST', '/pay', { phone: await phoneOrThrow(userId), students: studentsBody(p.students), payer_phone: p.payerPhone, idempotency_key: p.idempotencyKey });
}

export async function pay(userId: string, p: { studentId: string; cart: FeeCart; payerPhone: string; idempotencyKey: string }) {
    return call('POST', '/pay', { phone: await phoneOrThrow(userId), student_id: p.studentId, ...cartBody(p.cart), payer_phone: p.payerPhone, idempotency_key: p.idempotencyKey });
}

export async function paymentStatus(reference: string) {
    return call<{ status: 'pending' | 'successful' | 'failed'; message?: string }>('GET', `/status/${encodeURIComponent(reference)}`);
}
