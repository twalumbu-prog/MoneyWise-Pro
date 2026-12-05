import { supabase } from '../lib/supabase';
import { computeFinancials, growActualsFor } from '../controllers/report.controller';
import { getGrowPlan } from './userPreferences.service';
import { engagementService } from './engagement.service';
import { cashbookService } from './cashbook.service';
import { savingsService } from './savings.service';
import { pushService } from './push.service';
import { APPROVAL_MINUTES, consumeApproval, protectionFor } from './coupleGuard.service';

/**
 * Accountability partners: connected, not merged. A person can have a Couple (one) and any number of friends, each a
 * one-to-one partnership with its own invite code. Each person keeps their own private workspace and chooses, partner by
 * partner, what to show:
 *   - spending (this month's total) and income (this month's total): HIDDEN (default) or TOTALS
 *   - each wallet / account ('W:' / 'E:'): HIDDEN (default), TOTALS (balance, month in/out) or FULL (also recent transactions)
 *   - each savings goal or group ('S:'): HIDDEN (default), TOTALS (balance, target, progress)
 * A person always sees their own figures. The tables are named couple_* because they began as Couples; a row is one partnership.
 */
export class CoupleError extends Error {
    constructor(public code: string, message: string, public httpStatus = 400) { super(message); }
}

export type PartnerKind = 'COUPLE' | 'FRIEND';
export type ShareLevel = 'HIDDEN' | 'TOTALS';
export type ItemLevel = 'HIDDEN' | 'TOTALS' | 'FULL';
const SHARE_LEVELS: ShareLevel[] = ['HIDDEN', 'TOTALS'];
const ITEM_LEVELS: ItemLevel[] = ['HIDDEN', 'TOTALS', 'FULL'];
const MAX_SHARED_ITEMS = 12;
const FULL_TRANSACTIONS = 15;

const clean = (v: unknown, max = 40) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const round2 = (n: number) => Math.round(n * 100) / 100;
const iso = (d: Date) => d.toISOString().slice(0, 10);

function inviteCode(): string {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I to avoid misreads
    let out = '';
    for (let i = 0; i < 8; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
    return out;
}

async function displayName(userId: string): Promise<string> {
    const { data } = await supabase.from('users').select('name, email').eq('id', userId).maybeSingle();
    return data?.name || data?.email || 'Partner';
}

function thisMonth() {
    const n = new Date();
    return {
        start: iso(new Date(Date.UTC(n.getFullYear(), n.getMonth(), 1))),
        end: iso(new Date(Date.UTC(n.getFullYear(), n.getMonth() + 1, 0))),
        key: `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}`,
    };
}

async function monthTotals(orgId: string): Promise<{ spent: number; income: number }> {
    const m = thisMonth();
    const rows = await computeFinancials(orgId, m.start, m.end);
    const sum = (type: string) => round2(rows.filter((r: any) => r.type === type).reduce((t: number, r: any) => t + Number(r.total_amount || 0), 0));
    return { spent: sum('EXPENSE'), income: sum('INCOME') };
}

interface Item { key: string; name: string; kind: 'WALLET' | 'EXTERNAL' | 'SAVINGS'; id: string; /** Savings only: this person's own goal (not a group someone else runs), so it can be protected. */ owned?: boolean }

/** Everything a person could share: MoneyWise wallets ('W:'), external accounts ('E:') and savings goals / groups ('S:'). */
async function itemsOf(orgId: string, userId: string): Promise<Item[]> {
    const [w, e, s] = await Promise.all([
        supabase.from('organization_wallets').select('id, name').eq('organization_id', orgId).order('is_main', { ascending: false }).order('name'),
        supabase.from('external_wallets').select('id, name').eq('organization_id', orgId).order('name'),
        savingsService.list(orgId, userId).catch(() => null),
    ]);
    const savings: any[] = s ? [...(s.groups ?? []), ...(s.goals ?? []), ...(s.wishlist ?? [])] : [];
    // A savings pot is backed by its own wallet: show it once, as savings, not also as a wallet.
    const savingsWalletIds = new Set(savings.map((x) => x.walletId).filter(Boolean));
    return [
        ...(w.data ?? []).filter((x: any) => !savingsWalletIds.has(x.id)).map((x: any) => ({ key: `W:${x.id}`, name: x.name as string, kind: 'WALLET' as const, id: x.id as string })),
        ...(e.data ?? []).map((x: any) => ({ key: `E:${x.id}`, name: x.name as string, kind: 'EXTERNAL' as const, id: x.id as string })),
        ...savings.map((x) => ({ key: `S:${x.id}`, name: x.name as string, kind: 'SAVINGS' as const, id: x.id as string, owned: x.role === 'OWNER' })),
    ];
}

/** What a partner may see of one shared wallet or account, as far as `level` allows. */
async function accountView(orgId: string, a: Item, level: ItemLevel) {
    const month = thisMonth();
    const accountType = a.kind === 'WALLET' ? 'MONEYWISE_WALLET' : a.id;
    const walletId = a.kind === 'WALLET' ? a.id : undefined;
    const [balance, entries] = await Promise.all([
        cashbookService.getCurrentBalance(orgId, accountType, walletId),
        cashbookService.getEntries(orgId, { accountType, walletId, startDate: month.start, endDate: month.end, limit: 500 }),
    ]);
    const rows = (entries as any[]).filter((e) => e.status !== 'PENDING');
    const view: any = {
        key: a.key, name: a.name, level, balance: round2(balance),
        moneyIn: round2(rows.reduce((t, e) => t + Number(e.debit || 0), 0)),
        moneyOut: round2(rows.reduce((t, e) => t + Number(e.credit || 0), 0)),
        transactions: null as any,
    };
    if (level === 'FULL') {
        view.transactions = rows.slice(0, FULL_TRANSACTIONS).map((e) => ({
            date: e.date as string,
            description: (e.description as string) || 'Transaction',
            amount: Number(e.debit || 0) > 0 ? Number(e.debit) : Number(e.credit || 0),
            direction: Number(e.debit || 0) > 0 ? 'IN' : 'OUT',
        }));
    }
    return view;
}

async function memberships(userId: string) {
    const { data } = await supabase.from('couple_members').select('*, couples!inner(id, invite_code, status, kind)').eq('user_id', userId).eq('couples.status', 'ACTIVE');
    return (data ?? []) as any[];
}

async function membership(userId: string, id: string) {
    const mine = (await memberships(userId)).find((m) => m.couple_id === id);
    if (!mine) throw new CoupleError('NOT_FOUND', 'That connection was not found', 404);
    return mine;
}

async function partnerOf(userId: string, coupleId: string) {
    const { data } = await supabase.from('couple_members').select('user_id, display_name, organization_id').eq('couple_id', coupleId);
    return (data ?? []).find((m: any) => m.user_id !== userId) as { user_id: string; display_name: string | null; organization_id: string } | undefined;
}

async function loadApproval(id: string) {
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return null;
    const { data } = await supabase.from('couple_approvals').select('*').eq('id', id).maybeSingle();
    return data as any | null;
}

/** An approval is open for 15 minutes to answer, then (once approved) 15 minutes to use. Past that it reads as expired. */
function liveStatus(a: any): 'PENDING' | 'APPROVED' | 'DECLINED' | 'USED' | 'EXPIRED' {
    if (a.status === 'PENDING' && new Date(a.expires_at).getTime() < Date.now()) return 'EXPIRED';
    if (a.status === 'APPROVED' && a.decided_at && Date.now() - new Date(a.decided_at).getTime() > APPROVAL_MINUTES * 60_000) return 'EXPIRED';
    return a.status;
}

async function approvalView(a: any, viewer: string) {
    const [{ data: goal }, { data: members }] = await Promise.all([
        a.goal_id ? supabase.from('savings_goals').select('name').eq('id', a.goal_id).maybeSingle() : Promise.resolve({ data: null } as any),
        supabase.from('couple_members').select('user_id, display_name').eq('couple_id', a.couple_id),
    ]);
    const name = (uid: string) => ((members ?? []).find((m: any) => m.user_id === uid)?.display_name as string | undefined) || 'Your partner';
    return {
        id: a.id as string, kind: a.kind as 'WITHDRAW' | 'UNPROTECT' | 'LEAVE', status: liveStatus(a),
        goalName: (goal?.name as string | undefined) ?? null, amount: a.amount != null ? Number(a.amount) : null,
        requesterName: name(a.requester_id), approverName: name(a.approver_id), isApprover: a.approver_id === viewer,
        expiresAt: a.expires_at as string,
    };
}

/** Requests waiting for this person to answer (optionally within one connection). */
async function pendingFor(userId: string, coupleId?: string) {
    let q = supabase.from('couple_approvals').select('*').eq('approver_id', userId).eq('status', 'PENDING').gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false });
    if (coupleId) q = q.eq('couple_id', coupleId);
    const { data } = await q;
    return Promise.all((data ?? []).map((a: any) => approvalView(a, userId)));
}

const WEB = 'https://moneywise.blueopus.cloud';

function askText(kind: string, who: string, goal: string | null, amount: number | null) {
    const g = goal ? '“' + goal + '”' : 'a savings goal';
    if (kind === 'WITHDRAW') return { title: who + ' wants to take out K' + (amount ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), body: 'From ' + g + '. It is protected, so it needs your OK.' };
    if (kind === 'UNPROTECT') return { title: who + ' wants to unprotect ' + g, body: 'Without protection they can take money out without asking you.' };
    return { title: who + ' wants to leave your connection', body: 'They have protected goals, so this needs your OK.' };
}

async function notifyApprover(a: any) {
    const view = await approvalView(a, a.approver_id);
    const who = view.requesterName.split(' ')[0];
    const t = askText(a.kind, who, view.goalName, view.amount);
    const link = WEB + '/couple/approve/' + a.id;
    await pushService.sendToUser(a.approver_id, { title: t.title, body: t.body, data: { type: 'partner_approval', approvalId: a.id } });
    const { data: u } = await supabase.from('users').select('email, name, first_name').eq('id', a.approver_id).maybeSingle();
    if (!u?.email) return;
    const { personalLayout, firstNameOf, para, esc } = await import('./emailPersonal');
    const { emailService } = await import('./email.service');
    const html = personalLayout({
        preheader: t.body, heading: esc(t.title), firstName: firstNameOf(u),
        bodyHtml: para(esc(t.body)) + para('Open the request to approve or decline it. It stays open for 15 minutes.'),
        cta: { label: 'Review the request', url: link },
        reason: 'You are the accountability partner on this connection, so MoneyWise asks you before protected money moves. If this is not expected, decline it.',
    });
    await emailService.sendEmail({ to: u.email, subject: t.title, html, text: t.title + '\n' + t.body + '\nReview it (open for 15 minutes): ' + link });
}

async function notifyRequester(a: any, status: 'APPROVED' | 'DECLINED') {
    const view = await approvalView(a, a.requester_id);
    const who = view.approverName.split(' ')[0];
    await pushService.sendToUser(a.requester_id, {
        title: status === 'APPROVED' ? who + ' approved it' : who + ' declined it',
        body: status === 'APPROVED' ? 'You have 15 minutes to go ahead. Open MoneyWise to finish.' : 'Nothing was moved.',
        data: { type: 'partner_answer', approvalId: a.id },
    });
}

export const coupleService = {
    /** Starts a partnership (a Couple, or a friend) with the caller as its first member; returns the code for the other person. */
    async create(userId: string, orgId: string, kindIn?: unknown) {
        const kind: PartnerKind = kindIn === 'FRIEND' ? 'FRIEND' : 'COUPLE';
        if (kind === 'COUPLE' && (await memberships(userId)).some((m) => m.couples.kind === 'COUPLE')) throw new CoupleError('ALREADY_IN', 'You already have a Couple. You can add friends as well.', 409);
        let couple: any = null;
        for (let i = 0; i < 5 && !couple; i++) {
            const { data, error } = await supabase.from('couples').insert({ invite_code: inviteCode(), created_by: userId, kind }).select('*').single();
            if (!error) couple = data; else if ((error as any).code !== '23505') throw new Error(`Could not start this: ${error.message}`);
        }
        if (!couple) throw new Error('Could not start this');
        const { error } = await supabase.from('couple_members').insert({ couple_id: couple.id, user_id: userId, organization_id: orgId, display_name: await displayName(userId) });
        if (error) { await supabase.from('couples').delete().eq('id', couple.id); throw new Error(`Could not start this: ${error.message}`); }
        return { id: couple.id as string, kind, inviteCode: couple.invite_code as string };
    },

    /** Public: who invited you and for what, so the person sees what they are joining before they sign in. First name only. */
    async preview(code: unknown) {
        const c = clean(code, 12).toUpperCase();
        const { data: couple } = await supabase.from('couples').select('id, kind').eq('invite_code', c).eq('status', 'ACTIVE').maybeSingle();
        if (!couple) throw new CoupleError('NOT_FOUND', 'This invite is not valid any more', 404);
        const { data: members } = await supabase.from('couple_members').select('display_name').eq('couple_id', couple.id);
        return { invitedBy: (members?.[0]?.display_name || 'Your partner').split(' ')[0], full: (members?.length ?? 0) >= 2, kind: (couple.kind as PartnerKind) ?? 'COUPLE' };
    },

    async join(userId: string, orgId: string, code: unknown) {
        const c = clean(code, 12).toUpperCase();
        if (c.length < 6) throw new CoupleError('VALIDATION', 'Enter the invite code');
        const { data: couple } = await supabase.from('couples').select('*').eq('invite_code', c).eq('status', 'ACTIVE').maybeSingle();
        if (!couple) throw new CoupleError('NOT_FOUND', 'That invite code is not valid', 404);
        const mine = await memberships(userId);
        if (mine.some((m) => m.couple_id === couple.id)) throw new CoupleError('ALREADY_IN', 'You are already connected here', 409);
        if (couple.kind === 'COUPLE' && mine.some((m) => m.couples.kind === 'COUPLE')) throw new CoupleError('ALREADY_IN', 'You already have a Couple', 409);
        const { count } = await supabase.from('couple_members').select('id', { count: 'exact', head: true }).eq('couple_id', couple.id);
        if ((count ?? 0) >= 2) throw new CoupleError('FULL', 'This invite has already been used', 409);
        const { error } = await supabase.from('couple_members').insert({ couple_id: couple.id, user_id: userId, organization_id: orgId, display_name: await displayName(userId) });
        if (error) throw new Error(`Could not join: ${error.message}`);
        return { id: couple.id as string, kind: couple.kind as PartnerKind };
    },

    /** Everyone you are connected to: one line each. */
    async list(userId: string) {
        const mine = await memberships(userId);
        const out: any[] = [];
        for (const m of mine) {
            const { data: members } = await supabase.from('couple_members').select('user_id, display_name').eq('couple_id', m.couple_id);
            const other = (members ?? []).find((x: any) => x.user_id !== userId);
            out.push({
                id: m.couple_id as string, kind: m.couples.kind as PartnerKind, partnerName: other ? (other.display_name || 'Partner') : null,
                waitingForPartner: !other, inviteCode: other ? null : (m.couples.invite_code as string),
            });
        }
        return { partners: out };
    },

    /** One connection as the caller may see it: their own figures and choices, and the partner's only as far as shared. */
    async get(userId: string, id: string) {
        const mine = await membership(userId, id);
        const { data: members } = await supabase.from('couple_members').select('*').eq('couple_id', id).order('joined_at');
        const me = (members ?? []).find((m: any) => m.user_id === userId);
        const partner = (members ?? []).find((m: any) => m.user_id !== userId);
        const month = thisMonth();
        const waiting = !partner;

        const { data: shares } = await supabase.from('couple_account_shares').select('user_id, account_key, level').eq('couple_id', id);
        const levelOf = (uid: string, key: string): ItemLevel => ((shares ?? []).find((s: any) => s.user_id === uid && s.account_key === key)?.level as ItemLevel) ?? 'HIDDEN';

        const myItems = await itemsOf(me.organization_id, userId);
        const { data: prot } = await supabase.from('couple_protections').select('goal_id').eq('couple_id', id).eq('user_id', userId);
        const protectedIds = new Set((prot ?? []).map((p) => p.goal_id as string));
        const myTotals = await monthTotals(me.organization_id).catch(() => null);

        // The partner's items, as far as shared.
        let partnerTotals: { spent: number | null; income: number | null } = { spent: null, income: null };
        let partnerAccounts: any[] = [];
        let partnerSavings: any[] = [];
        if (partner) {
            const totals = (partner.share_level === 'TOTALS' || partner.income_level === 'TOTALS') ? await monthTotals(partner.organization_id).catch(() => null) : null;
            partnerTotals = { spent: partner.share_level === 'TOTALS' && totals ? totals.spent : null, income: partner.income_level === 'TOTALS' && totals ? totals.income : null };
            const theirs = (await itemsOf(partner.organization_id, partner.user_id)).filter((a) => levelOf(partner.user_id, a.key) !== 'HIDDEN').slice(0, MAX_SHARED_ITEMS);
            const accounts = theirs.filter((a) => a.kind !== 'SAVINGS');
            partnerAccounts = (await Promise.all(accounts.map((a) => accountView(partner.organization_id, a, levelOf(partner.user_id, a.key)).catch(() => null)))).filter(Boolean);
            const sv = await savingsService.list(partner.organization_id, partner.user_id).catch(() => null);
            const all: any[] = sv ? [...(sv.groups ?? []), ...(sv.goals ?? []), ...(sv.wishlist ?? [])] : [];
            partnerSavings = theirs.filter((a) => a.kind === 'SAVINGS').map((a) => {
                const g = all.find((x) => x.id === a.id);
                return g ? { key: a.key, name: g.name, kind: g.kind, balance: round2(Number(g.balance) || 0), targetAmount: g.targetAmount != null ? Number(g.targetAmount) : null, progress: g.progress ?? null } : null;
            }).filter(Boolean);
        }

        // This month's check-in: what each of you said, and the one action you agreed on.
        const { data: checkins } = await supabase.from('couple_checkins').select('user_id, response, action').eq('couple_id', id).eq('month', month.key);
        const myCheck = (checkins ?? []).find((c: any) => c.user_id === userId);
        const theirCheck = partner ? (checkins ?? []).find((c: any) => c.user_id === partner.user_id) : null;

        return {
            id, kind: mine.couples.kind as PartnerKind, monthStart: month.start, monthKey: month.key,
            inviteCode: waiting ? (mine.couples.invite_code as string) : null, waitingForPartner: waiting,
            partnerName: partner ? (partner.display_name || 'Partner') : null,
            me: { streakShared: !!me.streak_shared, growShared: !!me.grow_shared, spendLevel: me.share_level as ShareLevel, incomeLevel: (me.income_level ?? 'HIDDEN') as ShareLevel, spent: myTotals?.spent ?? null, income: myTotals?.income ?? null },
            partner: partner ? { streakShared: !!partner.streak_shared, growShared: !!partner.grow_shared, spent: partnerTotals.spent, income: partnerTotals.income, spendShared: partner.share_level === 'TOTALS', incomeShared: partner.income_level === 'TOTALS' } : null,
            myItems: myItems.map((a) => ({ key: a.key, name: a.name, kind: a.kind, level: levelOf(userId, a.key), protected: a.kind === 'SAVINGS' && protectedIds.has(a.id), canProtect: a.kind === 'SAVINGS' && !!a.owned })),
            pendingForMe: await pendingFor(userId, id),
            partnerAccounts, partnerSavings,
            // Both streaks, only when each person has chosen to show theirs. Yours is always yours to see.
            streaks: partner ? await (async () => {
                const mine = await engagementService.getStreak(userId).catch(() => null);
                const theirs = partner.streak_shared ? await engagementService.getStreak(partner.user_id).catch(() => null) : null;
                return {
                    mine: mine ? { current: mine.current, doneToday: mine.doneToday } : null,
                    partner: theirs ? { current: theirs.current, doneToday: theirs.doneToday, longest: theirs.longest } : null,
                };
            })() : null,
            checkin: { mine: myCheck ? { response: myCheck.response, action: myCheck.action ?? null } : null, partner: theirCheck ? { response: theirCheck.response, action: theirCheck.action ?? null } : null },
        };
    },

    /** Spending and income totals: what this partner sees. */
    async setShare(userId: string, id: string, patch: { spend?: unknown; income?: unknown; grow?: unknown; streak?: unknown }) {
        await membership(userId, id);
        const update: Record<string, string | boolean> = {};
        if (patch.streak !== undefined) { if (typeof patch.streak !== 'boolean') throw new CoupleError('VALIDATION', 'Choose whether to show your streak'); update.streak_shared = patch.streak; }
        if (patch.grow !== undefined) { if (typeof patch.grow !== 'boolean') throw new CoupleError('VALIDATION', 'Choose whether to share your Grow'); update.grow_shared = patch.grow; }
        if (patch.spend !== undefined) { if (!SHARE_LEVELS.includes(patch.spend as ShareLevel)) throw new CoupleError('VALIDATION', 'Choose what to share'); update.share_level = patch.spend as string; }
        if (patch.income !== undefined) { if (!SHARE_LEVELS.includes(patch.income as ShareLevel)) throw new CoupleError('VALIDATION', 'Choose what to share'); update.income_level = patch.income as string; }
        if (Object.keys(update).length === 0) throw new CoupleError('VALIDATION', 'Nothing to change');
        const { error } = await supabase.from('couple_members').update(update).eq('couple_id', id).eq('user_id', userId);
        if (error) throw new Error(error.message);
        return { ok: true };
    },

    /** The partner's Grow plan, only when they have chosen to share it with you. */
    async partnerGrow(userId: string, id: string) {
        await membership(userId, id);
        const { data: members } = await supabase.from('couple_members').select('user_id, display_name, organization_id, grow_shared').eq('couple_id', id);
        const partner = (members ?? []).find((m: any) => m.user_id !== userId) as any;
        if (!partner) throw new CoupleError('NOT_FOUND', 'Your partner has not joined yet', 404);
        if (!partner.grow_shared) return { shared: false, plan: null as Record<string, any> | null };
        return { shared: true, plan: await getGrowPlan(partner.user_id, partner.organization_id) };
    },

    /** The partner's month-by-month numbers for their Grow, same rows as their own Grow reads. Only when shared. */
    async partnerGrowActuals(userId: string, id: string, months: string[]) {
        await membership(userId, id);
        const { data: members } = await supabase.from('couple_members').select('user_id, organization_id, grow_shared').eq('couple_id', id);
        const partner = (members ?? []).find((m: any) => m.user_id !== userId) as any;
        if (!partner || !partner.grow_shared) throw new CoupleError('FORBIDDEN', 'Your partner has not shared their Grow', 403);
        const clean = months.filter((m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m));
        if (clean.length === 0 || clean.length > 72) throw new CoupleError('VALIDATION', 'months=YYYY-MM,... is required (at most 72)');
        return { months: await growActualsFor(partner.organization_id, clean) };
    },

    /** What this partner sees of one wallet, account or savings goal of yours. HIDDEN removes the share. */
    async setItemShare(userId: string, id: string, key: unknown, level: unknown) {
        if (typeof key !== 'string' || !ITEM_LEVELS.includes(level as ItemLevel)) throw new CoupleError('VALIDATION', 'Choose an item and what to share');
        const mine = await membership(userId, id);
        const item = (await itemsOf(mine.organization_id, userId)).find((a) => a.key === key);
        if (!item) throw new CoupleError('NOT_FOUND', 'That item was not found', 404);
        // Savings show progress only: there is no separate "full" view.
        const stored = item.kind === 'SAVINGS' && level === 'FULL' ? 'TOTALS' : level;
        if (stored === 'HIDDEN') {
            await supabase.from('couple_account_shares').delete().eq('couple_id', id).eq('user_id', userId).eq('account_key', key);
        } else {
            const { error } = await supabase.from('couple_account_shares').upsert(
                { couple_id: id, user_id: userId, account_key: key, level: stored, updated_at: new Date().toISOString() },
                { onConflict: 'couple_id,user_id,account_key' });
            if (error) throw new Error(error.message);
        }
        return { key, level: stored as ItemLevel };
    },

    /** Your answer to this month's check-in, with the one thing you will do next month. */
    async setCheckin(userId: string, id: string, response: unknown, action: unknown) {
        await membership(userId, id);
        if (response !== 'AGREE' && response !== 'DISCUSS') throw new CoupleError('VALIDATION', 'Choose agree or discuss');
        const text = clean(action, 160);
        const { error } = await supabase.from('couple_checkins').upsert(
            { couple_id: id, month: thisMonth().key, user_id: userId, response, action: text || null },
            { onConflict: 'couple_id,month,user_id' });
        if (error) throw new Error(error.message);
        return { ok: true };
    },

    /** Leaves. It ends for both, and nothing either person has is deleted. With protected goals it needs the partner's approval. */
    async leave(userId: string, id: string, approvalId?: unknown) {
        await membership(userId, id);
        const { data: mine } = await supabase.from('couple_protections').select('goal_id').eq('couple_id', id).eq('user_id', userId).limit(1);
        if (mine && mine.length > 0 && (await partnerOf(userId, id))) {
            if (!(await consumeApproval(approvalId, { userId, kind: 'LEAVE', coupleId: id }))) throw new CoupleError('APPROVAL_REQUIRED', 'You have protected goals. Your partner needs to approve this first.', 403);
        }
        await supabase.from('couples').update({ status: 'ENDED' }).eq('id', id);
        await supabase.from('couple_members').delete().eq('couple_id', id);
        await supabase.from('couple_account_shares').delete().eq('couple_id', id);
        await supabase.from('couple_checkins').delete().eq('couple_id', id);
        await supabase.from('couple_protections').delete().eq('couple_id', id);
        return { ok: true };
    },

    /**
     * Protects a savings goal (every withdrawal from it then needs the partner's approval), or takes the protection off.
     * Protecting is free; taking it off needs the partner's approval, otherwise protection would mean nothing.
     */
    async setProtection(userId: string, id: string, goalId: unknown, on: unknown, approvalId?: unknown) {
        const mine = await membership(userId, id);
        if (typeof goalId !== 'string') throw new CoupleError('VALIDATION', 'Choose a goal');
        const partner = await partnerOf(userId, id);
        if (!partner) throw new CoupleError('VALIDATION', 'Protection needs your partner to have joined first');
        const goal = (await itemsOf(mine.organization_id, userId)).find((i) => i.kind === 'SAVINGS' && i.id === goalId);
        if (!goal) throw new CoupleError('NOT_FOUND', 'That savings goal was not found', 404);
        if (!goal.owned) throw new CoupleError('VALIDATION', 'Only a goal you own can be protected, not a group someone else runs');
        const { data: existing } = await supabase.from('couple_protections').select('id, couple_id, user_id').eq('goal_id', goalId).maybeSingle();
        if (on) {
            if (existing && existing.couple_id !== id) throw new CoupleError('CONFLICT', 'This goal is already protected in another connection', 409);
            if (!existing) {
                const { error } = await supabase.from('couple_protections').insert({ couple_id: id, user_id: userId, goal_id: goalId });
                if (error) throw new Error(error.message);
            }
            return { protected: true };
        }
        if (!existing || existing.couple_id !== id) return { protected: false };
        if (!(await consumeApproval(approvalId, { userId, kind: 'UNPROTECT', goalId }))) throw new CoupleError('APPROVAL_REQUIRED', 'Your partner needs to approve taking the protection off.', 403);
        await supabase.from('couple_protections').delete().eq('goal_id', goalId);
        return { protected: false };
    },

    /**
     * Asks the partner to approve something: a withdrawal from a protected goal, taking protection off, or leaving. Sends them a push
     * and an email with the same one-tap link. A request lasts 15 minutes; asking again for the same thing returns the open one.
     */
    async requestApproval(userId: string, body: { kind?: unknown; goalId?: unknown; coupleId?: unknown; amount?: unknown; destinationWalletId?: unknown }) {
        const kind = body.kind === 'WITHDRAW' || body.kind === 'UNPROTECT' || body.kind === 'LEAVE' ? body.kind : null;
        if (!kind) throw new CoupleError('VALIDATION', 'Say what you need approved');
        let coupleId: string | null = null;
        let goalId: string | null = null;
        if (kind === 'LEAVE') {
            if (typeof body.coupleId !== 'string') throw new CoupleError('VALIDATION', 'Choose the connection');
            await membership(userId, body.coupleId);
            coupleId = body.coupleId;
        } else {
            if (typeof body.goalId !== 'string') throw new CoupleError('VALIDATION', 'Choose a goal');
            goalId = body.goalId;
            const guard = await protectionFor(goalId);
            if (!guard || guard.ownerId !== userId) throw new CoupleError('NOT_FOUND', 'This goal is not protected, so nothing needs approving', 404);
            coupleId = guard.coupleId;
        }
        const approver = await partnerOf(userId, coupleId);
        if (!approver) throw new CoupleError('VALIDATION', 'Your partner is not in this connection any more');

        let amount: number | null = null;
        let destination: string | null = null;
        if (kind === 'WITHDRAW') {
            amount = round2(Number(body.amount));
            if (!Number.isFinite(amount) || amount <= 0) throw new CoupleError('VALIDATION', 'Enter an amount');
            if (typeof body.destinationWalletId !== 'string') throw new CoupleError('VALIDATION', 'Choose where the money goes');
            destination = body.destinationWalletId;
        }

        const now = new Date();
        const { data: open } = await supabase.from('couple_approvals').select('*').eq('requester_id', userId).eq('couple_id', coupleId).eq('kind', kind)
            .eq('status', 'PENDING').gt('expires_at', now.toISOString());
        const same = (open ?? []).find((a: any) => a.goal_id === goalId && Number(a.amount ?? 0) === Number(amount ?? 0) && (a.destination_wallet_id ?? null) === destination);
        if (same) return { id: same.id as string, status: 'PENDING', expiresAt: same.expires_at as string, partnerName: approver.display_name || 'Your partner', repeated: true };
        if ((open ?? []).length >= 3) throw new CoupleError('TOO_MANY', 'You already have requests waiting. Let your partner answer those first.', 429);

        const expires = new Date(now.getTime() + APPROVAL_MINUTES * 60_000);
        const { data: row, error } = await supabase.from('couple_approvals').insert({
            couple_id: coupleId, kind, requester_id: userId, approver_id: approver.user_id, goal_id: goalId, amount, destination_wallet_id: destination, expires_at: expires.toISOString(),
        }).select('*').single();
        if (error || !row) throw new Error('Could not ask for approval: ' + error?.message);

        // Tell the partner, by push and by email. Neither may fail the request: the approval already exists and the app can show it.
        try { await notifyApprover(row); } catch (e: any) { console.error('[Couple] approval notice failed:', e?.message); }
        return { id: row.id as string, status: 'PENDING', expiresAt: row.expires_at as string, partnerName: approver.display_name || 'Your partner', repeated: false };
    },

    /** One request, as its requester or its approver may see it. */
    async approvalDetail(userId: string, approvalId: string) {
        const a = await loadApproval(approvalId);
        if (!a || (a.requester_id !== userId && a.approver_id !== userId)) throw new CoupleError('NOT_FOUND', 'That request was not found', 404);
        return approvalView(a, userId);
    },

    /** Requests waiting for this person to answer, across all their connections. */
    async pending(userId: string) {
        return { requests: await pendingFor(userId) };
    },

    /** The approver's answer. Only the partner can give it, only while the request is open. */
    async decide(userId: string, approvalId: string, decision: unknown) {
        if (decision !== 'APPROVE' && decision !== 'DECLINE') throw new CoupleError('VALIDATION', 'Choose approve or decline');
        const a = await loadApproval(approvalId);
        if (!a || a.approver_id !== userId) throw new CoupleError('NOT_FOUND', 'That request was not found', 404);
        if (a.status !== 'PENDING') throw new CoupleError('CLOSED', a.status === 'APPROVED' || a.status === 'USED' ? 'You already approved this' : 'This request was already answered', 409);
        if (new Date(a.expires_at).getTime() < Date.now()) throw new CoupleError('EXPIRED', 'This request has expired. Ask them to send it again.', 410);
        const status = decision === 'APPROVE' ? 'APPROVED' : 'DECLINED';
        const { data: done } = await supabase.from('couple_approvals').update({ status, decided_at: new Date().toISOString() }).eq('id', approvalId).eq('status', 'PENDING').select('*').maybeSingle();
        if (!done) throw new CoupleError('CLOSED', 'This request was already answered', 409);
        try { await notifyRequester(done, status); } catch (e: any) { console.error('[Couple] answer notice failed:', e?.message); }
        return approvalView(done, userId);
    },
};

// ── Accountability nudges ───────────────────────────────────────────────────

const QUIET_DAYS = 21;

/**
 * Savings goals someone chose to share with a partner, with a target not yet reached, and no money added for three weeks:
 * the partner gets one gentle nudge (at most one per goal every two weeks). Only goals the owner shared are ever looked at.
 */
export async function runPartnerSavingsNudges(budgetMs = 45_000) {
    const deadline = Date.now() + budgetMs;
    const result = { checked: 0, sent: 0, errors: [] as string[] };
    const { data: shares } = await supabase.from('couple_account_shares').select('couple_id, user_id, account_key').like('account_key', 'S:%');
    for (const s of shares ?? []) {
        if (Date.now() > deadline) break;
        try {
            const goalId = String((s as any).account_key).slice(2);
            const { data: goal } = await supabase.from('savings_goals').select('id, name, target_amount, wallet_id, organization_id, status').eq('id', goalId).maybeSingle();
            if (!goal || goal.status !== 'ACTIVE' || !goal.target_amount) continue;
            result.checked++;
            const { data: last } = await supabase.from('savings_contributions').select('created_at').eq('goal_id', goalId).eq('status', 'CONFIRMED').order('created_at', { ascending: false }).limit(1).maybeSingle();
            const lastAt = last?.created_at ? new Date(last.created_at).getTime() : 0;
            if (lastAt && Date.now() - lastAt < QUIET_DAYS * 86400_000) continue;
            const balance = await cashbookService.getCurrentBalance(goal.organization_id, 'MONEYWISE_WALLET', goal.wallet_id);
            if (balance >= Number(goal.target_amount)) continue;
            const { data: members } = await supabase.from('couple_members').select('user_id, display_name').eq('couple_id', (s as any).couple_id);
            const owner = (members ?? []).find((m: any) => m.user_id === (s as any).user_id);
            const partner = (members ?? []).find((m: any) => m.user_id !== (s as any).user_id);
            if (!owner || !partner) continue;
            const fortnight = Math.floor(Date.now() / (14 * 86400_000));
            const { error: claim } = await supabase.from('push_alert_log').insert({ user_id: partner.user_id, organization_id: goal.organization_id, key: `partnernudge:${goalId}:${fortnight}` });
            if (claim) { if ((claim as any).code === '23505') continue; throw new Error(claim.message); }
            const first = String(owner.display_name || 'Your partner').split(' ')[0];
            await pushService.sendToUser(partner.user_id, {
                title: `${first}’s “${goal.name}” goal`,
                body: `No money added in a few weeks. A little encouragement could help.`,
                topic: 'reminders', data: { type: 'partner_goal', coupleId: (s as any).couple_id },
            });
            result.sent++;
        } catch (e: any) { result.errors.push(e?.message || String(e)); }
    }
    return result;
}
