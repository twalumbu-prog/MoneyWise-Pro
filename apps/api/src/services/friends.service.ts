import { supabase } from '../lib/supabase';
import { coupleService } from './couple.service';
import { firstNameOf } from './emailPersonal';
import { CATALOGUE, lusakaDay } from './progress.service';
import { accountsOf, allLinks } from './linkedAccounts.service';
import { LeaderboardError, facesOf, friendIdsOf, loadPeople, tell, toPeople, type Person, type ProgressRow, type Visibility } from './leaderboard.service';
import { recordsFrom, type DayRow } from './records.service';
import { LEAGUES } from './leagues';

/**
 * A person's profile as another MoneyWise user may see it, and friend requests. The profile is habit figures only: streak, league, XP,
 * personal records and awards. Never a money figure, so the awards for amounts moved are left out.
 *
 * Who can open a profile follows the same choice as the leaderboard: EVERYONE · FRIENDS (friends, and someone they have been asked by) ·
 * PRIVATE (friends see only a name and picture). A request becomes an ordinary Friend connection when accepted.
 */
const MAX_PENDING = 20;
const MAX_PER_DAY = 10;
/** After a "no", the same person can't ask again for this long. */
const ASK_AGAIN_DAYS = 30;
/** After taking a request back, a short wait before asking the same person again, so nobody is pinged over and over. */
const RESEND_HOURS = 24;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The awards anyone may see on a profile. */
const PUBLIC_AWARDS = new Map(CATALOGUE.filter((b) => b.rule.type !== 'volume').map((b) => [b.id, b]));
export function publicAwards(earned: string[]) {
    return Array.from(new Set(earned)).map((id) => PUBLIC_AWARDS.get(id)).filter((b): b is NonNullable<typeof b> => !!b)
        .sort((a, b) => b.xp - a.xp || a.name.localeCompare(b.name))
        .map((b) => ({ id: b.id, name: b.name, description: b.description, tier: b.tier, family: b.family }));
}

/**
 * Habit figures worth showing off: how often, never how much. Counts are all time; the 30-day figures come with the 30 days
 * before, so growth can be shown.
 */
export function highlightsFrom(days: DayRow[], counts: (Record<string, number> | null | undefined)[], today: string) {
    const back = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
    const perDay = new Map<string, number>();
    for (const d of days) perDay.set(d.day, (perDay.get(d.day) ?? 0) + (Number(d.actions) || 0));
    const span = (from: number, to: number) => [...perDay].filter(([d]) => d >= back(from) && d <= back(to));
    const now = span(29, 0), before = span(59, 30);
    const sum = (list: [string, number][]) => list.reduce((t, [, n]) => t + n, 0);
    const total = (kind: string) => counts.reduce((t, c) => t + (Number(c?.[kind]) || 0), 0);
    return {
        days30: now.length, daysBefore: before.length, actions30: sum(now), actionsBefore: sum(before),
        tracked: total('LOG') + total('CONFIRM'), saves: total('SAVE'),
        week: Array.from({ length: 7 }, (_, i) => perDay.has(back(6 - i))),
        /** The last 30 days, oldest first. */
        month: Array.from({ length: 30 }, (_, i) => perDay.has(back(29 - i))),
    };
}

export function canSee(visibility: Visibility, who: { me: boolean; friend: boolean; askedMe: boolean }): 'FULL' | 'LIMITED' | 'NONE' {
    const known = who.friend || who.askedMe;
    if (who.me || visibility === 'EVERYONE' || (visibility === 'FRIENDS' && known)) return 'FULL';
    return known ? 'LIMITED' : 'NONE';
}

interface RequestRow { id: string; from_user: string; to_user: string; from_org: string; status: 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'CANCELLED'; created_at: string; decided_at: string | null }

/** Requests between two people (any of their accounts), either way round. A failed read shows none rather than breaking a profile. */
async function between(mine: string[], theirs: string[]): Promise<{ sent: RequestRow[]; received: RequestRow[] }> {
    const [a, b] = await Promise.all([
        supabase.from('friend_requests').select('*').in('from_user', mine).in('to_user', theirs),
        supabase.from('friend_requests').select('*').in('from_user', theirs).in('to_user', mine),
    ]);
    return { sent: (a.data ?? []) as RequestRow[], received: (b.data ?? []) as RequestRow[] };
}

const friendsOfAll = async (ids: string[]) => (await Promise.all(ids.map(friendIdsOf))).flat();
const notFound = () => new LeaderboardError('That profile isn’t available.', 404);

export const friendsService = {
    /**
     * Find people by name, to send a friend request without waiting for an invite code. Only people who chose to be seen by everyone turn up, with
     * the same details the leaderboard shows (first name and last initial, picture, level, league). Nobody can be found by email or phone.
     */
    async search(viewerId: string, query: unknown) {
        const q = String(query ?? '').trim().replace(/[%_,()*\\]/g, ' ').replace(/\s+/g, ' ').slice(0, 40);
        if (q.length < 2) return { people: [] };
        const today = lusakaDay();
        const mine = await accountsOf(viewerId);
        const { data: found } = await supabase.from('users').select('id').or(`name.ilike.%${q}%,first_name.ilike.%${q}%,last_name.ilike.%${q}%`).limit(60);
        const ids = (found ?? []).map((u: any) => u.id as string).filter((id) => !mine.includes(id));
        if (!ids.length) return { people: [] };
        const links = await allLinks();
        const { data: prog } = await supabase.from('user_progress').select('user_id, streak, best_streak, last_active, freezes, leaderboard_visibility, leaderboard_choice_at, league, best_league, league_rolled_week').in('user_id', ids);
        const have = new Set((prog ?? []).map((r: any) => r.user_id));
        const rows = [...((prog ?? []) as ProgressRow[]), ...ids.filter((id) => !have.has(id)).map((id) => ({ user_id: id, streak: 0, best_streak: 0, last_active: null, freezes: 0, leaderboard_visibility: 'EVERYONE' as Visibility, leaderboard_choice_at: null, league: 0, best_league: 0, league_rolled_week: null }))];
        const people = [...toPeople(rows, links, [], today).values()].filter((p) => p.visibility === 'EVERYONE' && !p.accounts.some((a) => mine.includes(a)));
        const faces = await facesOf(people);
        const shown = people.filter((p) => { const f = faces.get(p.id); return f?.active && !f.test; }).slice(0, 10);
        const theirs = shown.flatMap((p) => p.accounts);
        const [friendIds, asks] = await Promise.all([friendsOfAll(mine), theirs.length ? between(mine, theirs) : Promise.resolve({ sent: [] as RequestRow[], received: [] as RequestRow[] })]);
        return {
            people: shown.map((p) => {
                const f = faces.get(p.id)!;
                const friend = p.accounts.some((a) => friendIds.includes(a));
                const incoming = asks.received.some((r) => r.status === 'PENDING' && p.accounts.includes(r.from_user));
                const sent = asks.sent.some((r) => r.status === 'PENDING' && p.accounts.includes(r.to_user));
                return { userId: p.accounts[0], name: f.name, avatarUrl: f.avatarUrl, level: f.level, league: LEAGUES[p.league], friend, request: friend ? null : incoming ? ('RECEIVED' as const) : sent ? ('SENT' as const) : null };
            }),
        };
    },

    async profile(viewerId: string, targetId: unknown) {
        const id = String(targetId ?? '');
        if (!UUID.test(id)) throw notFound();
        const today = lusakaDay();
        const [mine, theirs] = await Promise.all([accountsOf(viewerId), accountsOf(id)]);
        const me = mine.includes(id);
        const [{ links, people }, friendIds, asks, { data: nudged }] = await Promise.all([
            loadPeople(today, [id]),
            friendsOfAll(mine),
            between(mine, theirs),
            supabase.from('friend_nudges').select('to_user').in('from_user', mine).in('to_user', theirs).eq('day', today),
        ]);
        const person = people.get(links.get(id) ?? id) as Person;
        const face = (await facesOf([person])).get(person.id);
        if (!face) throw notFound();
        const friendAccount = friendIds.find((f) => theirs.includes(f));
        const friend = !me && !!friendAccount;
        const incoming = asks.received.find((r) => r.status === 'PENDING');
        const sent = asks.sent.some((r) => r.status === 'PENDING' || (r.status === 'DECLINED' && Date.now() - Date.parse(r.decided_at ?? r.created_at) < ASK_AGAIN_DAYS * 86_400_000));
        const access = canSee(person.visibility, { me, friend, askedMe: !!incoming });
        if (access === 'NONE' || (!me && !friend && !incoming && (!face.active || face.test))) throw notFound();

        // The connection page can only be opened by the account that is actually in it.
        let connectionId: string | null = null;
        if (friend) {
            const { data: own } = await supabase.from('couple_members').select('couple_id, couples!inner(status)').eq('user_id', viewerId).eq('couples.status', 'ACTIVE');
            const ids = (own ?? []).map((m: any) => m.couple_id as string);
            if (ids.length) {
                const { data: shared } = await supabase.from('couple_members').select('couple_id').in('couple_id', ids).in('user_id', theirs).limit(1);
                connectionId = (shared?.[0] as any)?.couple_id ?? null;
            }
        }
        const nudgedToday = (nudged ?? []).length > 0;
        const base = {
            userId: friendAccount ?? id, name: face.name, avatarUrl: face.avatarUrl, me, friend, connectionId,
            request: friend || me ? null : incoming ? ('RECEIVED' as const) : sent ? ('SENT' as const) : null,
            requestId: incoming?.id ?? null,
            sentRequestId: asks.sent.find((r) => r.status === 'PENDING')?.id ?? null,
            canRequest: !me && !friend && !incoming && !sent && person.visibility === 'EVERYONE',
            nudgedToday, canNudge: friend && person.visibility !== 'PRIVATE' && !person.doneToday && !nudgedToday,
        };
        if (access === 'LIMITED') return { ...base, limited: true as const, stats: null, records: null, highlights: null, awards: [] };

        const [{ data: days }, { data: progress }, { data: badges }, { data: bonuses }] = await Promise.all([
            supabase.from('engagement_days').select('day, actions').in('user_id', person.accounts).order('day', { ascending: false }).limit(1000),
            supabase.from('user_progress').select('best_streak, active_days, best_league, counts').in('user_id', person.accounts),
            supabase.from('user_badges').select('badge_id').in('user_id', person.accounts),
            supabase.from('quest_rewards').select('day, xp').in('user_id', person.accounts),
        ]);
        const awards = publicAwards((badges ?? []).map((b: any) => b.badge_id as string));
        return {
            ...base, limited: false as const,
            stats: { level: face.level, streak: person.streak, best: person.best, doneToday: person.doneToday, xp: person.xp, league: { index: person.league, name: LEAGUES[person.league] } },
            highlights: highlightsFrom((days ?? []) as DayRow[], (progress ?? []).map((p: any) => p.counts), today),
            records: recordsFrom((days ?? []) as DayRow[], (progress ?? []) as any[], awards.length, (bonuses ?? []) as any[]),
            awards,
        };
    },

    /** Everyone this person is connected with (across their linked sign-ins), and invites nobody has accepted yet. */
    async list(userId: string) {
        const mine = await accountsOf(userId);
        const { data: own, error } = await supabase.from('couple_members').select('couple_id, user_id, couples!inner(status, kind, invite_code)').in('user_id', mine).eq('couples.status', 'ACTIVE');
        if (error) throw new Error(error.message);
        const rows = (own ?? []) as any[];
        if (!rows.length) return { friends: [], invites: [] };
        const { data: members } = await supabase.from('couple_members').select('couple_id, user_id, display_name').in('couple_id', rows.map((r) => r.couple_id));
        const otherIn = (coupleId: string) => (members ?? []).find((m: any) => m.couple_id === coupleId && !mine.includes(m.user_id)) as { user_id: string; display_name: string | null } | undefined;
        // An invite can only be shared from the sign-in that made it.
        const invites = rows.filter((r) => r.user_id === userId && !otherIn(r.couple_id)).map((r) => ({ connectionId: r.couple_id as string, kind: r.couples.kind as 'COUPLE' | 'FRIEND', inviteCode: r.couples.invite_code as string }));
        const joined = rows.filter((r) => otherIn(r.couple_id));
        if (!joined.length) return { friends: [], invites };

        const today = lusakaDay();
        const [{ links, people }, { data: nudged }] = await Promise.all([
            loadPeople(today, joined.map((r) => otherIn(r.couple_id)!.user_id)),
            supabase.from('friend_nudges').select('to_user').in('from_user', mine).eq('day', today),
        ]);
        const of = (id: string) => people.get(links.get(id) ?? id) as Person;
        const faces = await facesOf(joined.map((r) => of(otherIn(r.couple_id)!.user_id)));
        const nudgedPeople = new Set((nudged ?? []).map((n: any) => links.get(n.to_user) ?? n.to_user));
        // One line per person: their Couple first, then a connection this sign-in can open.
        const rank = (r: any) => (r.couples.kind === 'COUPLE' ? 2 : 0) + (r.user_id === userId ? 1 : 0);
        const seen = new Set<string>();
        const friends = [...joined].sort((x, y) => rank(y) - rank(x)).flatMap((r) => {
            const other = otherIn(r.couple_id)!;
            const p = of(other.user_id);
            if (seen.has(p.id)) return [];
            seen.add(p.id);
            const face = faces.get(p.id);
            const open = p.visibility !== 'PRIVATE';
            const nudgedToday = nudgedPeople.has(p.id);
            return [{
                userId: other.user_id, connectionId: r.user_id === userId ? (r.couple_id as string) : null, kind: r.couples.kind as 'COUPLE' | 'FRIEND',
                name: other.display_name || face?.name || 'MoneyWise member', avatarUrl: face?.avatarUrl ?? null,
                level: open ? face?.level ?? 1 : null, streak: open ? p.streak : null, doneToday: open && p.doneToday,
                nudgedToday, canNudge: open && !p.doneToday && !nudgedToday,
            }];
        });
        friends.sort((a, b) => Number(b.kind === 'COUPLE') - Number(a.kind === 'COUPLE') || (b.streak ?? -1) - (a.streak ?? -1) || a.name.localeCompare(b.name));
        return { friends, invites };
    },

    /** Requests waiting for this person to answer, and the ones they sent that nobody has answered yet. */
    async incoming(userId: string) {
        const mine = await accountsOf(userId);
        const pending = (column: 'to_user' | 'from_user') => supabase.from('friend_requests').select('*').in(column, mine).eq('status', 'PENDING').order('created_at', { ascending: false }).limit(20);
        const [to, from] = await Promise.all([pending('to_user'), pending('from_user')]);
        if (to.error || from.error) throw new Error((to.error ?? from.error)!.message);
        const received = (to.data ?? []) as RequestRow[], sent = (from.data ?? []) as RequestRow[];
        if (!received.length && !sent.length) return { incoming: [], outgoing: [] };
        const others = [...received.map((r) => r.from_user), ...sent.map((r) => r.to_user)];
        const { links, people } = await loadPeople(lusakaDay(), others);
        const of = (id: string) => people.get(links.get(id) ?? id) as Person;
        const faces = await facesOf(others.map(of));
        const line = (r: RequestRow, other: string) => {
            const f = faces.get(of(other).id);
            return f?.active ? [{ id: r.id, userId: other, name: f.name, avatarUrl: f.avatarUrl, level: f.level }] : [];
        };
        return { incoming: received.flatMap((r) => line(r, r.from_user)), outgoing: sent.flatMap((r) => line(r, r.to_user)) };
    },

    /** The sender takes a request back. */
    async cancel(userId: string, requestId: unknown) {
        const id = String(requestId ?? '');
        if (!UUID.test(id)) throw new LeaderboardError('That request is gone.', 404);
        const mine = await accountsOf(userId);
        const { data, error } = await supabase.from('friend_requests').update({ status: 'CANCELLED', decided_at: new Date().toISOString() }).eq('id', id).in('from_user', mine).eq('status', 'PENDING').select('id');
        if (error) throw new Error(error.message);
        if (!data?.length) throw new LeaderboardError('That request has already been answered.', 409);
        return { cancelled: true };
    },

    async request(userId: string, orgId: string | null | undefined, toId: unknown) {
        const to = String(toId ?? '');
        if (!UUID.test(to)) throw notFound();
        if (!orgId) throw new LeaderboardError('Open one of your workspaces first.');
        const [mine, theirs] = await Promise.all([accountsOf(userId), accountsOf(to)]);
        if (mine.includes(to)) throw new LeaderboardError('That one is you.');
        if ((await friendsOfAll(mine)).some((f) => theirs.includes(f))) throw new LeaderboardError('You are already friends.', 409);
        const asks = await between(mine, theirs);
        // They asked first: saying yes is what this means.
        const waiting = asks.received.find((r) => r.status === 'PENDING');
        if (waiting) { await this.answer(userId, orgId, waiting.id, true); return { sent: true, friends: true }; }

        const [{ data: users }, { data: prefs }] = await Promise.all([
            supabase.from('users').select('id, status, organization_id').in('id', theirs),
            supabase.from('user_progress').select('leaderboard_visibility').in('user_id', theirs),
        ]);
        if (!users?.some((u: any) => !u.status || u.status === 'ACTIVE')) throw notFound();
        if ((prefs ?? []).some((p: any) => p.leaderboard_visibility !== 'EVERYONE')) throw new LeaderboardError('They aren’t taking friend requests. Ask them for an invite code instead.', 403);
        if (asks.sent.some((r) => r.status === 'PENDING')) throw new LeaderboardError('You have already sent them a request.', 409);
        if (asks.sent.some((r) => r.status === 'DECLINED' && Date.now() - Date.parse(r.decided_at ?? r.created_at) < ASK_AGAIN_DAYS * 86_400_000)) throw new LeaderboardError('You have already asked them. You can try again later.', 409);

        if (asks.sent.some((r) => r.status === 'CANCELLED' && Date.now() - Date.parse(r.decided_at ?? r.created_at) < RESEND_HOURS * 3_600_000)) throw new LeaderboardError('You took back a request to them today. You can send another tomorrow.', 409);
        const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
        const [{ count: open, error: e1 }, { count: today }] = await Promise.all([
            supabase.from('friend_requests').select('id', { count: 'exact', head: true }).in('from_user', mine).eq('status', 'PENDING'),
            supabase.from('friend_requests').select('id', { count: 'exact', head: true }).in('from_user', mine).gte('created_at', dayAgo),
        ]);
        if (e1) throw new Error(e1.message);
        if ((open ?? 0) >= MAX_PENDING || (today ?? 0) >= MAX_PER_DAY) throw new LeaderboardError('That’s a lot of requests. Give people a chance to answer first.', 429);

        // Ask their personal account when they have one.
        const orgIds = users.map((u: any) => u.organization_id).filter(Boolean);
        const { data: personal } = orgIds.length ? await supabase.from('organizations').select('id').in('id', orgIds).eq('is_personal', true) : { data: [] as any[] };
        const target = (users.find((u: any) => (personal ?? []).some((o: any) => o.id === u.organization_id)) as any)?.id ?? to;

        const { error } = await supabase.from('friend_requests').upsert({ from_user: userId, to_user: target, from_org: orgId, status: 'PENDING', created_at: new Date().toISOString(), decided_at: null }, { onConflict: 'from_user,to_user' });
        if (error) throw new Error(error.message);
        const { data: sender } = await supabase.from('users').select('name, first_name, email').eq('id', userId).maybeSingle();
        await tell(target, {
            title: `${firstNameOf(sender as any) ?? 'Someone'} wants to be your friend`,
            body: 'Accept to compare streaks and cheer each other on. Nothing about your money is shared.',
        }, 'You’re getting this because someone sent you a friend request on MoneyWise.').catch((e) => console.error('[Friends] message failed:', e?.message));
        return { sent: true, friends: false };
    },

    async answer(userId: string, orgId: string | null | undefined, requestId: unknown, accept: unknown) {
        const id = String(requestId ?? '');
        if (!UUID.test(id)) throw new LeaderboardError('That request is gone.', 404);
        const mine = await accountsOf(userId);
        const { data: row } = await supabase.from('friend_requests').select('*').eq('id', id).maybeSingle();
        const r = row as RequestRow | null;
        if (!r || !mine.includes(r.to_user)) throw new LeaderboardError('That request is gone.', 404);
        const status = accept === true ? 'ACCEPTED' : 'DECLINED';
        // Only one answer wins.
        const { data: claimed, error } = await supabase.from('friend_requests').update({ status, decided_at: new Date().toISOString() }).eq('id', id).eq('status', 'PENDING').select('id');
        if (error) throw new Error(error.message);
        if (!claimed?.length) throw new LeaderboardError('That request has already been answered.', 409);
        if (status === 'DECLINED') return { friends: false };
        try {
            let org = r.to_user === userId ? orgId : null;
            if (!org) org = (await supabase.from('users').select('organization_id').eq('id', r.to_user).maybeSingle()).data?.organization_id;
            if (!org) throw new LeaderboardError('Open one of your workspaces first.');
            const theirs = await accountsOf(r.from_user);
            if (!(await friendsOfAll(mine)).some((f) => theirs.includes(f))) {
                const made = await coupleService.create(r.from_user, r.from_org, 'FRIEND');
                try { await coupleService.join(r.to_user, org, made.inviteCode); }
                catch (e) { await supabase.from('couples').delete().eq('id', made.id); throw e; }
            }
        } catch (e) {
            // Put it back so it can be accepted again.
            await supabase.from('friend_requests').update({ status: 'PENDING', decided_at: null }).eq('id', id);
            throw e;
        }
        const { data: u } = await supabase.from('users').select('name, first_name, email').eq('id', r.to_user).maybeSingle();
        await tell(r.from_user, {
            title: `${firstNameOf(u as any) ?? 'Your friend'} accepted your friend request 🎉`,
            body: 'You can now compare streaks and cheer each other on.',
        }, 'You’re getting this because you sent a friend request on MoneyWise.').catch((e) => console.error('[Friends] message failed:', e?.message));
        return { friends: true };
    },
};
