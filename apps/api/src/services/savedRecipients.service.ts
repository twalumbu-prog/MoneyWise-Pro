import { supabase } from '../lib/supabase';

/**
 * People you send money to. Every payment that goes out is remembered as a RECENT recipient (so the next time it is one tap), and any
 * recipient can be starred as a FAVOURITE. Per person and per workspace: a business's payees never show up in someone's personal sends.
 * A recipient is the same recipient when the method, account and bank match, so paying the same number twice is one row, not two.
 */
export type RecipientMethod = 'MOBILE' | 'BANK' | 'MONEYWISE';
const METHODS: RecipientMethod[] = ['MOBILE', 'BANK', 'MONEYWISE'];
export const RECENTS_SHOWN = 12;

export class RecipientError extends Error {
    constructor(message: string, public httpStatus = 400) { super(message); }
}

export interface RecipientInput {
    method: unknown;
    account: unknown;
    bankCode?: unknown;
    name?: unknown;
    swiftCode?: unknown;
    holderPhone?: unknown;
    username?: unknown;
    moneywiseId?: unknown;
    targetOrganizationId?: unknown;
    logoUrl?: unknown;
}

const text = (v: unknown, max: number): string | null => { const s = typeof v === 'string' ? v.trim() : ''; return s ? s.slice(0, max) : null; };

/** A mobile number as the app writes it: digits only, 260… becomes 0… */
export const normalizePhone = (v: string): string => { const d = v.replace(/\D/g, ''); return d.startsWith('260') ? `0${d.slice(3)}` : d; };

function clean(input: RecipientInput) {
    const method = String(input.method ?? '').toUpperCase() as RecipientMethod;
    if (!METHODS.includes(method)) throw new RecipientError('Choose mobile money, a bank account or a MoneyWise account');
    let account = text(input.account, 64);
    if (!account) throw new RecipientError('Who is this for?');
    if (method === 'MOBILE') { account = normalizePhone(account); if (account.length < 9 || account.length > 13) throw new RecipientError('That mobile number does not look right'); }
    if (method === 'BANK') { account = account.replace(/\s/g, ''); if (account.length < 5) throw new RecipientError('That account number does not look right'); }
    const bankCode = (text(input.bankCode, 40) ?? '').toUpperCase();
    if (method === 'BANK' && !bankCode) throw new RecipientError('Which bank?');
    return {
        method, account, bank_code: method === 'MONEYWISE' ? '' : bankCode,
        name: text(input.name, 120), swift_code: text(input.swiftCode, 20), holder_phone: text(input.holderPhone, 20),
        username: text(input.username, 60), moneywise_id: text(input.moneywiseId, 60),
        target_organization_id: text(input.targetOrganizationId, 64), logo_url: text(input.logoUrl, 500),
    };
}

const view = (r: any) => ({
    id: r.id as string, method: r.method as RecipientMethod, name: (r.name ?? null) as string | null, account: r.account as string, bankCode: (r.bank_code ?? '') as string,
    swiftCode: (r.swift_code ?? null) as string | null, holderPhone: (r.holder_phone ?? null) as string | null,
    username: (r.username ?? null) as string | null, moneywiseId: (r.moneywise_id ?? null) as string | null,
    targetOrganizationId: (r.target_organization_id ?? null) as string | null, logoUrl: (r.logo_url ?? null) as string | null,
    favorite: !!r.favorite, useCount: Number(r.use_count) || 0, lastUsedAt: (r.last_used_at ?? null) as string | null,
});
export type RecipientView = ReturnType<typeof view>;

async function find(userId: string, orgId: string, c: ReturnType<typeof clean>) {
    const { data } = await supabase.from('saved_recipients').select('*').eq('user_id', userId).eq('organization_id', orgId)
        .eq('method', c.method).eq('account', c.account).eq('bank_code', c.bank_code).maybeSingle();
    return data as any | null;
}

export const savedRecipientsService = {
    /** Favourites (all of them, A to Z) and the most recent others. */
    async list(userId: string, orgId: string) {
        const { data: favs } = await supabase.from('saved_recipients').select('*').eq('user_id', userId).eq('organization_id', orgId).eq('favorite', true).order('name', { ascending: true });
        const { data: recents } = await supabase.from('saved_recipients').select('*').eq('user_id', userId).eq('organization_id', orgId).eq('favorite', false)
            .not('last_used_at', 'is', null).order('last_used_at', { ascending: false }).limit(RECENTS_SHOWN);
        return { favorites: (favs ?? []).map(view), recents: (recents ?? []).map(view) };
    },

    /**
     * A payment went out to this recipient: remember it (or bump it) as a recent. Never changes whether it is a favourite.
     */
    async recordUse(userId: string, orgId: string, input: RecipientInput): Promise<RecipientView> {
        const c = clean(input);
        const now = new Date().toISOString();
        const existing = await find(userId, orgId, c);
        if (existing) {
            const { data, error } = await supabase.from('saved_recipients').update({
                name: c.name ?? existing.name, swift_code: c.swift_code ?? existing.swift_code, holder_phone: c.holder_phone ?? existing.holder_phone,
                username: c.username ?? existing.username, moneywise_id: c.moneywise_id ?? existing.moneywise_id,
                target_organization_id: c.target_organization_id ?? existing.target_organization_id, logo_url: c.logo_url ?? existing.logo_url,
                use_count: (existing.use_count ?? 0) + 1, last_used_at: now,
            }).eq('id', existing.id).select('*').single();
            if (error) throw new Error(error.message);
            return view(data);
        }
        const { data, error } = await supabase.from('saved_recipients').insert({ user_id: userId, organization_id: orgId, ...c, favorite: false, use_count: 1, last_used_at: now }).select('*').single();
        if (error) {
            // Two sends at once: the other one won the insert, so this one is a bump of it.
            const again = await find(userId, orgId, c);
            if (again) return view(again);
            throw new Error(error.message);
        }
        return view(data);
    },

    /** Star (or unstar) a recipient, creating the row if they have not been paid yet. */
    async setFavorite(userId: string, orgId: string, input: RecipientInput, favorite: boolean): Promise<RecipientView | null> {
        const c = clean(input);
        const existing = await find(userId, orgId, c);
        if (!existing) {
            if (!favorite) return null;
            const { data, error } = await supabase.from('saved_recipients').insert({ user_id: userId, organization_id: orgId, ...c, favorite: true, use_count: 0 }).select('*').single();
            if (error) throw new Error(error.message);
            return view(data);
        }
        // Unstarring someone who was never actually paid removes them: they would otherwise linger as a recent they never were.
        if (!favorite && (existing.use_count ?? 0) === 0) {
            await supabase.from('saved_recipients').delete().eq('id', existing.id);
            return null;
        }
        const { data, error } = await supabase.from('saved_recipients').update({ favorite, name: c.name ?? existing.name }).eq('id', existing.id).select('*').single();
        if (error) throw new Error(error.message);
        return view(data);
    },

    /** Forget a recipient altogether (a favourite or a recent). */
    async remove(userId: string, orgId: string, id: string): Promise<void> {
        if (!/^[0-9a-f-]{36}$/i.test(id)) throw new RecipientError('Not found', 404);
        await supabase.from('saved_recipients').delete().eq('id', id).eq('user_id', userId).eq('organization_id', orgId);
    },
};
