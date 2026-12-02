import { randomInt } from 'crypto';
import { supabase } from '../lib/supabase';

/**
 * One person, more than one sign-in (say a work email and a personal one). Linking is proved, never guessed: make a code while signed in
 * to one account, enter it while signed in to the other. Linked accounts share one streak and appear once on the leaderboard.
 * Nothing else is joined: workspaces, money, points and fee credit stay with their own account.
 */
export class LinkError extends Error {
    constructor(message: string, public httpStatus = 400) { super(message); }
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I to avoid misreads
const CODE_MINUTES = 10;
const MAX_ACCOUNTS = 3;
const makeCode = () => Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

/** Every account belonging to the same person as this one, itself included. Never throws: unlinked is the safe answer. */
export async function accountsOf(userId: string): Promise<string[]> {
    const { data: mine } = await supabase.from('linked_accounts').select('person_id').eq('user_id', userId).maybeSingle();
    if (!mine) return [userId];
    const { data } = await supabase.from('linked_accounts').select('user_id').eq('person_id', (mine as any).person_id);
    return Array.from(new Set([userId, ...(data ?? []).map((r: any) => r.user_id as string)]));
}

/** user id → person id, for every linked account. */
export async function allLinks(): Promise<Map<string, string>> {
    const { data, error } = await supabase.from('linked_accounts').select('user_id, person_id').limit(5000);
    if (error) throw new Error(error.message);
    return new Map((data ?? []).map((r: any) => [r.user_id as string, r.person_id as string]));
}

const STREAK_COLS = 'user_id, streak, best_streak, active_days, last_active, freezes';

/** Copies one account's streak onto the person's other accounts, after it was active. */
export async function shareStreak(userId: string): Promise<void> {
    const others = (await accountsOf(userId)).filter((id) => id !== userId);
    if (!others.length) return;
    const { data: row } = await supabase.from('user_progress').select(STREAK_COLS).eq('user_id', userId).maybeSingle();
    if (!row) return;
    const { user_id: _own, ...streak } = row as any;
    for (const id of others) {
        const { error } = await supabase.from('user_progress').upsert({ user_id: id, ...streak, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
        if (error) console.error('[Linked] streak copy failed:', error.message);
    }
}

/** Of several streak rows, the one that stands for the person: most recently active, then longest. Bests are the highest of any. */
export function strongestStreak<T extends { streak: number; best_streak: number; active_days: number; last_active: string | null; freezes: number }>(rows: T[]) {
    const lead = [...rows].sort((a, b) => String(b.last_active ?? '').localeCompare(String(a.last_active ?? '')) || b.streak - a.streak)[0];
    return {
        streak: lead.streak, last_active: lead.last_active, freezes: lead.freezes,
        best_streak: Math.max(...rows.map((r) => r.best_streak)), active_days: Math.max(...rows.map((r) => r.active_days)),
    };
}

export const linkedAccountsService = {
    async list(userId: string) {
        const ids = await accountsOf(userId);
        const { data } = await supabase.from('users').select('id, email, name').in('id', ids.filter((id) => id !== userId));
        return { linked: (data ?? []).map((u: any) => ({ userId: u.id as string, email: String(u.email ?? ''), name: String(u.name ?? '') })) };
    },

    async createCode(userId: string) {
        await supabase.from('account_link_codes').delete().eq('user_id', userId);
        const code = makeCode();
        const expiresAt = new Date(Date.now() + CODE_MINUTES * 60_000).toISOString();
        const { error } = await supabase.from('account_link_codes').insert({ code, user_id: userId, expires_at: expiresAt });
        if (error) throw new Error(error.message);
        return { code, expiresAt };
    },

    async redeem(userId: string, raw: unknown) {
        const code = String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (code.length !== 8) throw new LinkError('Enter the 8-character code from your other account.');
        const now = new Date().toISOString();
        const { data: row } = await supabase.from('account_link_codes').select('user_id').eq('code', code).is('used_at', null).gt('expires_at', now).maybeSingle();
        if (!row) throw new LinkError('That code is wrong or has expired. Make a new one on your other account.', 404);
        const owner = (row as any).user_id as string;
        if (owner === userId) throw new LinkError('That code was made on this account. Enter it while signed in to your other account.');
        const group = Array.from(new Set([...(await accountsOf(owner)), ...(await accountsOf(userId))]));
        if (group.length > MAX_ACCOUNTS) throw new LinkError(`You can link up to ${MAX_ACCOUNTS} accounts.`);
        // Claim the code before linking, so it works once.
        const { data: claimed } = await supabase.from('account_link_codes').update({ used_at: now }).eq('code', code).is('used_at', null).select('code');
        if (!claimed?.length) throw new LinkError('That code has already been used.', 409);
        const { data: existing } = await supabase.from('linked_accounts').select('person_id').eq('user_id', owner).maybeSingle();
        const personId = (existing as any)?.person_id ?? owner;
        const { error } = await supabase.from('linked_accounts').upsert(group.map((id) => ({ user_id: id, person_id: personId })), { onConflict: 'user_id' });
        if (error) throw new Error(error.message);
        const { data: rows } = await supabase.from('user_progress').select(STREAK_COLS).in('user_id', group);
        if (rows?.length) {
            const best = strongestStreak(rows as any[]);
            for (const id of group) await supabase.from('user_progress').upsert({ user_id: id, ...best, updated_at: now }, { onConflict: 'user_id' });
        }
        return this.list(userId);
    },

    /** This account leaves the group. Its streak stays as it is. */
    async unlink(userId: string) {
        const group = await accountsOf(userId);
        await supabase.from('linked_accounts').delete().eq('user_id', userId);
        const rest = group.filter((id) => id !== userId);
        if (rest.length === 1) await supabase.from('linked_accounts').delete().eq('user_id', rest[0]);
        return { linked: [] };
    },
};
