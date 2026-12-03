import { supabase } from '../lib/supabase';
import { computeFinancials } from '../controllers/report.controller';
import { healIfDue } from './ledgerIntegrity.service';
import { accountsOf, allLinks } from './linkedAccounts.service';
import { ownWorkspaceId } from './pictures.service';
import { firstNameOf } from './emailPersonal';
import { boardName, friendIdsOf, tell, LeaderboardError } from './leaderboard.service';
import { lusakaDay } from './progress.service';
import { dayXp } from './leagues';
import { addedByAccount, categoryChanges, reminderMessage, type CategoryChange, type ChartAccount, type FiledEntry } from './classifyRewardRules';

/**
 * After classifying: what it did to each category, which friends still have transactions waiting, and a reminder from one
 * friend to another. A friend learns only THAT someone has something waiting, never what or how much.
 */
const MAX_IDS = 200;
const MAX_FRIENDS = 20;
const MAX_REMINDERS_RECEIVED = 3; // shared with nudges: friend_nudges holds both
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ids = (v: unknown) => (Array.isArray(v) ? v.map(String).filter((x) => UUID.test(x)).slice(0, MAX_IDS) : []);

/** Transactions with no category in a workspace: captured messages not yet booked, and booked ones still in Suspense. */
async function waitingIn(userId: string, orgId: string): Promise<{ captures: number; entries: number }> {
    const { data: suspense } = await supabase.from('accounts').select('id').eq('organization_id', orgId).eq('code', 'QB-SUSPENSE');
    const noCategory = ['status.eq.UNACCOUNTED', 'account_id.is.null'];
    if (suspense?.length) noCategory.push(`account_id.in.(${suspense.map((a: any) => a.id).join(',')})`);
    const [captures, entries] = await Promise.all([
        supabase.from('momo_captures').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('organization_id', orgId).eq('status', 'PENDING'),
        supabase.from('cashbook_entries').select('debit, credit').eq('organization_id', orgId).in('entry_type', ['INFLOW', 'EXPENSE']).or(noCategory.join(',')).limit(500),
    ]);
    if (captures.error) throw new Error(captures.error.message);
    if (entries.error) throw new Error(entries.error.message);
    return { captures: captures.count ?? 0, entries: (entries.data ?? []).filter((e: any) => Number(e.debit) || Number(e.credit)).length };
}

/** The same, across a person's own workspaces (every sign-in they have linked). Never their business's books. */
async function waitingFor(userId: string) {
    let captures = 0, entries = 0, orgId: string | null = null;
    for (const id of await accountsOf(userId)) {
        const org = await ownWorkspaceId(id);
        if (!org) continue;
        const w = await waitingIn(id, org);
        if (w.captures + w.entries > 0) orgId = orgId ?? org;
        captures += w.captures; entries += w.entries;
    }
    return { captures, entries, orgId };
}

export const classifyRewardService = {
    /** `captureIds` / `entryIds`: what was classified in this sitting. Figures match the Reporting page. */
    async impact(userId: string, orgId: string, body: { captureIds?: unknown; entryIds?: unknown }) {
        const captureIds = ids(body?.captureIds);
        const entryIds = new Set(ids(body?.entryIds));
        if (captureIds.length) {
            const { data } = await supabase.from('momo_captures').select('cashbook_entry_id').eq('user_id', userId).eq('organization_id', orgId).in('id', captureIds);
            for (const c of (data ?? []) as any[]) if (c.cashbook_entry_id) entryIds.add(c.cashbook_entry_id);
        }
        const today = lusakaDay();
        const waiting = await waitingIn(userId, orgId);
        const empty = { from: `${today.slice(0, 7)}-01`, to: today, categories: [] as CategoryChange[], stillWaiting: waiting.captures + waiting.entries };
        if (!entryIds.size) return empty;

        const { data: rows, error } = await supabase.from('cashbook_entries').select('date, account_id, debit, credit').eq('organization_id', orgId).in('id', [...entryIds]);
        if (error) throw new Error(error.message);
        const entries = (rows ?? []) as (FiledEntry & { date: string })[];
        const accountIds = Array.from(new Set(entries.map((e) => e.account_id).filter(Boolean))) as string[];
        if (!accountIds.length) return empty;
        const { data: chart } = await supabase.from('accounts').select('id, name, code, type').eq('organization_id', orgId).in('id', accountIds);
        const added = addedByAccount(entries, (chart ?? []) as ChartAccount[]);
        if (!added.size) return empty;

        // This month, stretched back when something older was classified so it is counted in the figures shown.
        const earliest = entries.map((e) => String(e.date).slice(0, 10)).sort()[0] ?? today;
        const from = `${(earliest < today ? earliest : today).slice(0, 7)}-01`;
        const to = entries.reduce((latest, e) => (String(e.date).slice(0, 10) > latest ? String(e.date).slice(0, 10) : latest), today);
        await Promise.race([healIfDue(orgId), new Promise((r) => setTimeout(r, 6_000))]).catch(() => undefined);
        const totals = new Map<string, number>((await computeFinancials(orgId, from, to)).map((r: any) => [String(r.account_id), Number(r.total_amount) || 0]));
        return { ...empty, from, to, categories: categoryChanges(added, (chart ?? []) as ChartAccount[], totals) };
    },

    /** Friends who have something waiting, and whether you have already reminded them today. */
    async waitingFriends(userId: string) {
        const own = await accountsOf(userId);
        const [links, friendLists, { data: sent }] = await Promise.all([
            allLinks(),
            Promise.all(own.map(friendIdsOf)),
            supabase.from('friend_nudges').select('to_user').in('from_user', own).eq('day', lusakaDay()),
        ]);
        const personOf = (id: string) => links.get(id) ?? id;
        const byPerson = new Map<string, string>();
        for (const id of friendLists.flat()) if (!own.includes(id) && !byPerson.has(personOf(id))) byPerson.set(personOf(id), id);
        const friendIds = [...byPerson.values()].slice(0, MAX_FRIENDS);
        if (!friendIds.length) return { friends: [] };
        const [{ data: users }, { data: progress }] = await Promise.all([
            supabase.from('users').select('id, name, first_name, last_name, email, status').in('id', friendIds),
            supabase.from('user_progress').select('user_id, leaderboard_visibility').in('user_id', friendIds),
        ]);
        const hidden = new Set((progress ?? []).filter((p: any) => p.leaderboard_visibility === 'PRIVATE').map((p: any) => p.user_id));
        const reminded = new Set((sent ?? []).map((n: any) => personOf(n.to_user)));
        const open = (users ?? []).filter((u: any) => !hidden.has(u.id) && (!u.status || u.status === 'ACTIVE'));
        const friends = await Promise.all(open.map(async (u: any) => {
            const w = await waitingFor(u.id).catch(() => null);
            return w && w.captures + w.entries > 0 ? { userId: u.id as string, name: boardName(u), reminded: reminded.has(personOf(u.id)) } : null;
        }));
        return { friends: friends.filter((f): f is NonNullable<typeof f> => !!f) };
    },

    async remind(fromId: string, toId: unknown) {
        const to = String(toId ?? '');
        const mine = await accountsOf(fromId);
        const reach = (await Promise.all(mine.map(friendIdsOf))).flat();
        if (mine.includes(to) || !reach.includes(to)) throw new LeaderboardError('You can only remind your partners and friends.', 403);
        const { data: row } = await supabase.from('user_progress').select('leaderboard_visibility').eq('user_id', to).maybeSingle();
        if ((row as any)?.leaderboard_visibility === 'PRIVATE') throw new LeaderboardError('They have chosen to keep their activity private.', 403);
        const waiting = await waitingFor(to);
        if (waiting.captures + waiting.entries === 0) throw new LeaderboardError('They’re all caught up now.', 409);
        const today = lusakaDay();
        const { count } = await supabase.from('friend_nudges').select('from_user', { count: 'exact', head: true }).eq('to_user', to).eq('day', today);
        if ((count ?? 0) >= MAX_REMINDERS_RECEIVED) throw new LeaderboardError('They have had a few reminders today. Try again tomorrow.', 429);
        const { error } = await supabase.from('friend_nudges').insert({ from_user: fromId, to_user: to, day: today });
        if (error) {
            if (error.code === '23505') throw new LeaderboardError('You have already reminded them today.', 409);
            throw new Error(error.message);
        }
        const [{ data: sender }, { data: days }] = await Promise.all([
            supabase.from('users').select('name, first_name, email').eq('id', fromId).maybeSingle(),
            supabase.from('engagement_days').select('kinds, actions').in('user_id', mine).eq('day', today),
        ]);
        const message = reminderMessage(firstNameOf(sender as any) ?? 'A friend', {
            classifiedToday: (days ?? []).some((d: any) => (d.kinds ?? []).includes('CONFIRM')),
            xpToday: dayXp((days ?? []).reduce((t: number, d: any) => t + (Number(d.actions) || 0), 0)),
        });
        // A tap opens the confirm screen, on the queue that has something in it.
        const delivered = await tell(to, message, undefined, {
            data: { type: 'momo_confirm', ...(waiting.captures === 0 ? { source: 'entries' } : {}) },
            orgId: waiting.orgId ?? undefined,
            label: 'Open MoneyWise',
        });
        return { sent: true, delivered };
    },
};
