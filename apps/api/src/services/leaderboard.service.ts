import { supabase } from '../lib/supabase';
import { pushService } from './push.service';
import { emailService } from './email.service';
import { filterUserIdsForTopic } from './userPreferences.service';
import { esc, firstNameOf, para, personalLayout, unsubscribeHeaders } from './emailPersonal';
import { getFrontendUrl } from '../utils/frontendUrl';
import { levelFor, lusakaDay } from './progress.service';
import { accountsOf, allLinks } from './linkedAccounts.service';
import { ownPictures } from './pictures.service';
import { awardedDiscipline } from './disciplineXp';
import { dayTotal, type DayPoints } from './disciplinePoints';
import { actionPointsOf } from './disciplinePoints.service';
import { LEAGUES, PROMOTE_XP, STAY_XP, rankByXp, weekEndsAt, weekStart, zoneOf } from './leagues';

/**
 * The streak leaderboard and the friendly messages around it. "Friends" are a person's partners and friends (an active Couple/Friend
 * connection). The board shows a first name and last initial, a picture, the streak and the level: never any money figure.
 *
 * Visibility, chosen by each person: EVERYONE (default) · FRIENDS · PRIVATE.
 * Messages are encouraging only: no shaming a missed day, no invented urgency.
 *   - a nudge: sent by a friend, once per friend per day, at most 3 a day to any one person
 *   - a weekly update: a friend has been quiet for a few days, or a friend is ahead of you
 */
export const VISIBILITIES = ['EVERYONE', 'FRIENDS', 'PRIVATE'] as const;
export type Visibility = typeof VISIBILITIES[number];
export type BoardScope = 'everyone' | 'friends';
const BOARD_SIZE = 50;
const MAX_NUDGES_RECEIVED = 3;
const TEST_ACCOUNT = /^(appreview|reviewer|test|demo|qa)/i;

export class LeaderboardError extends Error {
    constructor(message: string, public httpStatus = 400) { super(message); }
}

const dayMinus = (day: string, k: number) => new Date(Date.parse(`${day}T00:00:00Z`) - k * 86_400_000).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export interface ProgressRow { user_id: string; streak: number; best_streak: number; last_active: string | null; freezes: number; leaderboard_visibility: Visibility; leaderboard_choice_at: string | null; league: number; best_league: number; league_rolled_week: string | null }
const COLS = 'user_id, streak, best_streak, last_active, freezes, leaderboard_visibility, leaderboard_choice_at, league, best_league, league_rolled_week';

/** The streak as it counts today: it has lapsed if the last activity is older than yesterday (or two days ago without a freeze). */
export function liveStreak(r: Pick<ProgressRow, 'streak' | 'last_active' | 'freezes'> | undefined, today: string): number {
    if (!r?.last_active) return 0;
    const alive = r.last_active === today || r.last_active === dayMinus(today, 1) || (r.last_active === dayMinus(today, 2) && r.freezes > 0);
    return alive ? Number(r.streak) || 0 : 0;
}

/** "Mary Banda" → "Mary B." */
export function boardName(u: { first_name?: string | null; last_name?: string | null; name?: string | null; email?: string | null } | undefined): string {
    const first = firstNameOf(u);
    if (!first) return 'MoneyWise member';
    const parts = String(u?.name ?? '').trim().split(/\s+/);
    const last = String(u?.last_name ?? (parts.length > 1 ? parts[parts.length - 1] : '')).trim();
    return /^\p{L}/u.test(last) ? `${first} ${last.charAt(0).toUpperCase()}.` : first;
}

export async function friendIdsOf(userId: string): Promise<string[]> {
    const { data: mine } = await supabase.from('couple_members').select('couple_id, couples!inner(status)').eq('user_id', userId).eq('couples.status', 'ACTIVE');
    const ids = (mine ?? []).map((m: any) => m.couple_id);
    if (!ids.length) return [];
    const { data: others } = await supabase.from('couple_members').select('user_id').in('couple_id', ids).neq('user_id', userId);
    return Array.from(new Set((others ?? []).map((m: any) => m.user_id as string)));
}

/** Reads a whole result in pages (the database hands out at most 1000 rows at a time). */
async function everyRow<T>(page: (from: number, to: number) => PromiseLike<{ data: any; error: any }>): Promise<T[]> {
    const out: T[] = [];
    for (let from = 0; from < 50_000; from += 1000) {
        const { data, error } = await page(from, from + 999);
        if (error) throw new Error(error.message);
        out.push(...((data ?? []) as T[]));
        if ((data ?? []).length < 1000) break;
    }
    return out;
}

const chunks = <T>(list: T[], n = 200) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

/** One person on a board, however many accounts they sign in with. */
export interface Person {
    id: string; accounts: string[]; streak: number; best: number; doneToday: boolean; league: number; bestLeague: number;
    visibility: Visibility; chosen: boolean; rolledWeek: string | null;
    /** XP this week, and what it was when today began. */
    xp: number; xpBeforeToday: number; lastActive: string | null;
}

const STRICT: Record<Visibility, number> = { EVERYONE: 0, FRIENDS: 1, PRIVATE: 2 };

/** Folds accounts into people. The most private choice of any of a person's accounts is the one honoured. */
export function toPeople(rows: ProgressRow[], links: Map<string, string>, days: (DayPoints & { user_id: string; day: string })[], today: string, bonuses: { user_id: string; day: string; xp: number }[] = []): Map<string, Person> {
    const people = new Map<string, Person>();
    const personOf = (userId: string) => links.get(userId) ?? userId;
    for (const r of rows) {
        const id = personOf(r.user_id);
        const p = people.get(id) ?? { id, accounts: [], streak: 0, best: 0, doneToday: false, league: 0, bestLeague: 0, visibility: 'EVERYONE' as Visibility, chosen: false, rolledWeek: null, xp: 0, xpBeforeToday: 0, lastActive: null };
        p.accounts.push(r.user_id);
        p.streak = Math.max(p.streak, liveStreak(r, today));
        p.best = Math.max(p.best, Number(r.best_streak) || 0);
        p.doneToday = p.doneToday || r.last_active === today;
        p.league = Math.max(p.league, Number(r.league) || 0);
        p.bestLeague = Math.max(p.bestLeague, Number(r.best_league) || 0, p.league);
        if (STRICT[r.leaderboard_visibility ?? 'EVERYONE'] > STRICT[p.visibility]) p.visibility = r.leaderboard_visibility;
        p.chosen = p.chosen || !!r.leaderboard_choice_at;
        if (r.league_rolled_week && (!p.rolledWeek || r.league_rolled_week > p.rolledWeek)) p.rolledWeek = r.league_rolled_week;
        if (r.last_active && (!p.lastActive || r.last_active > p.lastActive)) p.lastActive = r.last_active;
        people.set(id, p);
    }
    // The same day on different accounts is added up before the daily limit applies.
    const perDay = new Map<string, DayPoints[]>();
    for (const d of days) { const k = personOf(d.user_id) + '|' + d.day; perDay.set(k, [...(perDay.get(k) ?? []), d]); }
    for (const [k, rows] of perDay) {
        const [id, day] = k.split('|');
        const p = people.get(id);
        if (!p) continue;
        const earned = dayTotal(rows);
        p.xp += earned;
        if (day < today) p.xpBeforeToday += earned;
    }
    // Bonus XP from the challenge path is on top of the daily cap.
    for (const b of bonuses) {
        const p = people.get(personOf(b.user_id));
        if (!p) continue;
        p.xp += Number(b.xp) || 0;
        if (b.day < today) p.xpBeforeToday += Number(b.xp) || 0;
    }
    return people;
}

/** Everyone's standing for the week that holds `day`, counted up to `day`. */
export async function loadPeople(day: string, extraIds: string[] = []) {
    const links = await allLinks();
    const days = await everyRow<DayPoints & { user_id: string; day: string }>((a, b) => supabase.from('engagement_days').select('*').gte('day', weekStart(day)).lte('day', day).order('day').order('user_id').range(a, b));
    const rows = await everyRow<ProgressRow>((a, b) => supabase.from('user_progress').select(COLS).order('user_id').range(a, b));
    const bonuses = await everyRow<{ user_id: string; day: string; xp: number }>((a, b) => supabase.from('quest_rewards').select('user_id, day, xp').gte('day', weekStart(day)).lte('day', day).order('day').order('user_id').order('step').range(a, b));
    // A finished month's discipline score also counts toward the league in the week it lands, at a tenth so one day doesn't decide it.
    const { data: months } = await supabase.from('discipline_scores').select('user_id, total_xp, scored_at').gte('scored_at', `${weekStart(day)}T00:00:00+02:00`).lte('scored_at', `${day}T23:59:59+02:00`).limit(1000);
    for (const m of (months ?? []) as any[]) bonuses.push({ user_id: m.user_id, day: lusakaDay(new Date(m.scored_at)), xp: Math.round(Number(m.total_xp) / 10) });
    const have = new Set(rows.map((r) => r.user_id));
    for (const id of extraIds) if (!have.has(id)) rows.push({ user_id: id, streak: 0, best_streak: 0, last_active: null, freezes: 0, leaderboard_visibility: 'EVERYONE', leaderboard_choice_at: null, league: 0, best_league: 0, league_rolled_week: null });
    return { links, people: toPeople(rows, links, days, day, bonuses) };
}

/** Names, pictures and levels. A linked person is shown as their personal account. */
export async function facesOf(list: Person[]) {
    const ids = Array.from(new Set(list.flatMap((p) => p.accounts)));
    const users: any[] = [], badges: any[] = [];
    const [pictures, monthly, actions] = await Promise.all([ownPictures(ids), awardedDiscipline(ids), actionPointsOf(ids)]);
    for (const part of chunks(ids)) {
        const [u, b] = await Promise.all([
            supabase.from('users').select('id, name, first_name, last_name, email, avatar_url, status, organization_id').in('id', part),
            everyRow<any>((x, y) => supabase.from('user_badges').select('user_id, badge_id, xp').in('user_id', part).order('user_id').order('badge_id').range(x, y)),
        ]);
        users.push(...(u.data ?? [])); badges.push(...b);
    }
    const byId = new Map(users.map((u) => [u.id, u]));
    const out = new Map<string, { name: string; avatarUrl: string | null; level: number; active: boolean; test: boolean }>();
    for (const p of list) {
        const mine = p.accounts.map((id) => byId.get(id)).filter(Boolean).sort((a, b) => Number(!!pictures.get(b.id)?.hasWorkspace) - Number(!!pictures.get(a.id)?.hasWorkspace));
        const lead = mine[0];
        if (!lead) continue;
        const earned = new Map<string, number>();
        for (const b of badges) if (p.accounts.includes(b.user_id)) earned.set(b.badge_id, Number(b.xp) || 0);
        const picture = mine.map((u) => pictures.get(u.id)?.url).find(Boolean) ?? null;
        out.set(p.id, {
            name: boardName(lead), avatarUrl: picture, level: levelFor([...earned.values()].reduce((t, x) => t + x, 0) + monthly.filter((m) => p.accounts.includes(m.user_id)).reduce((t, m) => t + Number(m.total_xp), 0) + p.accounts.reduce((t, id) => t + (actions.get(id) ?? 0), 0)).level,
            active: mine.some((u) => !u.status || u.status === 'ACTIVE'), test: mine.every((u) => TEST_ACCOUNT.test(String(u.email ?? '').split('@')[0])),
        });
    }
    return out;
}

/** Who competes on the public league board: visible to everyone, and active this week or on a live streak. */
const competes = (p: Person) => p.visibility === 'EVERYONE' && (p.xp > 0 || p.streak > 0);

export const leaderboardService = {
    async board(userId: string, scope: BoardScope, viewLeague?: number) {
        const today = lusakaDay();
        const own = await accountsOf(userId);
        const [friendIds, { data: nudged }] = await Promise.all([
            Promise.all(own.map(friendIdsOf)).then((l) => l.flat().filter((id) => !own.includes(id))),
            supabase.from('friend_nudges').select('to_user').in('from_user', own).eq('day', today),
        ]);
        const { links, people } = await loadPeople(today, [userId, ...friendIds]);
        const personOf = (id: string) => links.get(id) ?? id;
        const meId = personOf(userId);
        const me = people.get(meId)!;
        const friends = new Set(friendIds.map(personOf));
        friends.delete(meId);
        const nudgedSet = new Set((nudged ?? []).map((n: any) => personOf(n.to_user)));

        // Any league can be looked at (read-only); the default is your own.
        const shown = scope === 'everyone' && Number.isInteger(viewLeague) && viewLeague! >= 0 && viewLeague! < LEAGUES.length ? viewLeague! : me.league;
        const pool = scope === 'friends'
            ? [...friends].map((id) => people.get(id)!).filter((p) => p && p.visibility !== 'PRIVATE')
            : [...people.values()].filter((p) => p.id !== meId && p.league === shown && competes(p));
        const faces = await facesOf([...pool, me]);
        const others = pool.filter((p) => { const f = faces.get(p.id); return f?.active && (scope === 'friends' || !f.test); });
        const includeMe = scope === 'friends' || (me.visibility === 'EVERYONE' && shown === me.league);
        const list = includeMe ? [...others, me] : others;

        const now = rankByXp(list.map((p) => ({ p, xp: p.xp, streak: p.streak })));
        // Where everyone stood when today began. Nothing has moved on a Monday.
        const before = new Map(rankByXp(list.map((p) => ({ p, xp: p.xpBeforeToday, streak: p.streak }))).map((x) => [x.p.id, x.rank]));
        const monday = weekStart(today) === today;
        const entry = (p: Person, rank: number) => {
            const f = faces.get(p.id);
            const isMe = p.id === meId;
            const friend = friends.has(p.id);
            // A nudge goes to a friend's account that is actually in the connection.
            const target = isMe ? userId : friendIds.find((id) => personOf(id) === p.id) ?? p.accounts[0];
            return {
                userId: target, name: f?.name ?? 'MoneyWise member', avatarUrl: f?.avatarUrl ?? null, level: f?.level ?? 1,
                xp: p.xp, streak: p.streak, best: p.best, doneToday: p.doneToday, me: isMe, friend, rank,
                /** Places gained (+) or lost (-) today. */
                moved: monday ? 0 : (before.get(p.id) ?? rank) - rank,
                zone: scope === 'everyone' ? zoneOf(p.xp, shown) : ('STAY' as const),
                nudgedToday: nudgedSet.has(p.id), canNudge: friend && !isMe && !p.doneToday && !nudgedSet.has(p.id),
            };
        };
        const all = now.map((x) => entry(x.p, x.rank));
        const entries = all.slice(0, BOARD_SIZE);
        const mine = all.find((e) => e.me) ?? { ...entry(me, 0), rank: null, moved: 0, zone: 'STAY' as const };
        return {
            scope, visibility: me.visibility, chosen: me.chosen, friendCount: friends.size, entries, me: mine,
            league: {
                index: me.league, name: LEAGUES[me.league], all: [...LEAGUES], size: list.length, endsAt: weekEndsAt(today),
                /** The league being looked at (yours unless another was asked for), and the XP that moves people up or down from it. */
                viewing: shown, viewingName: LEAGUES[shown], promoteXp: shown < LEAGUES.length - 1 ? PROMOTE_XP[shown] : null, stayXp: shown > 0 ? STAY_XP[shown] : null,
            },
        };
    },

    async setVisibility(userId: string, value: unknown) {
        const v = String(value ?? '').toUpperCase() as Visibility;
        if (!VISIBILITIES.includes(v)) throw new LeaderboardError('Choose everyone, friends or private.');
        const patch = { leaderboard_visibility: v, leaderboard_choice_at: new Date().toISOString() };
        for (const id of await accountsOf(userId)) {
            const { data, error } = await supabase.from('user_progress').update(patch).eq('user_id', id).select('user_id');
            if (error) throw new Error(error.message);
            if (!data?.length) {
                const { error: e } = await supabase.from('user_progress').insert({ user_id: id, streak: 0, best_streak: 0, active_days: 0, ...patch });
                if (e) throw new Error(e.message);
            }
        }
        return { visibility: v };
    },

    async nudge(fromId: string, toId: unknown) {
        const to = String(toId ?? '');
        const mineIds = await accountsOf(fromId);
        const reach = (await Promise.all(mineIds.map(friendIdsOf))).flat();
        if (mineIds.includes(to) || !reach.includes(to)) throw new LeaderboardError('You can only nudge your partners and friends.', 403);
        const today = lusakaDay();
        const { data: row } = await supabase.from('user_progress').select(COLS).eq('user_id', to).maybeSingle();
        if ((row as ProgressRow | null)?.leaderboard_visibility === 'PRIVATE') throw new LeaderboardError('They have chosen to keep their streak private.', 403);
        if ((row as ProgressRow | null)?.last_active === today) throw new LeaderboardError('They have already checked in today.', 409);
        const { count } = await supabase.from('friend_nudges').select('from_user', { count: 'exact', head: true }).eq('to_user', to).eq('day', today);
        if ((count ?? 0) >= MAX_NUDGES_RECEIVED) throw new LeaderboardError('They have had a few nudges today. Try again tomorrow.', 429);
        const { error } = await supabase.from('friend_nudges').insert({ from_user: fromId, to_user: to, day: today });
        if (error) {
            if (error.code === '23505') throw new LeaderboardError('You have already nudged them today.', 409);
            throw new Error(error.message);
        }
        const { data: sender } = await supabase.from('users').select('name, first_name, email').eq('id', fromId).maybeSingle();
        const who = firstNameOf(sender as any) ?? 'A friend';
        const delivered = await tell(to, {
            title: `${who} sent you a nudge 👋`,
            body: 'One small thing in MoneyWise whenever you’re ready: log, confirm or save.',
        });
        return { sent: true, delivered };
    },
};

/** A push to the person's phone, or an email when there is no phone to push to (or they asked for email). Follows their notification choices. */
export async function tell(
    userId: string, msg: { title: string; body: string }, reason = 'You’re getting this because you’re connected with a friend on MoneyWise.',
    /** Where a tap goes (the leaderboard unless said), which workspace it is about, and the email button's words. */
    to: { data?: Record<string, string>; orgId?: string; label?: string } = {},
): Promise<'push' | 'email' | 'none'> {
    if ((await filterUserIdsForTopic([userId], 'reminders')).length === 0) return 'none';
    const { data: u } = await supabase.from('users').select('email, name, first_name, organization_id, preferences').eq('id', userId).maybeSingle();
    if (!u) return 'none';
    const prefs = (u as any).preferences?.notifications ?? {};
    if (prefs.channel !== 'EMAIL') {
        const { count } = await supabase.from('push_tokens').select('token', { count: 'exact', head: true }).eq('user_id', userId);
        if ((count ?? 0) > 0) {
            await pushService.sendToUser(userId, { ...msg, topic: 'reminders', orgId: to.orgId ?? (u as any).organization_id ?? undefined, data: to.data ?? { type: 'leaderboard' } });
            return 'push';
        }
    }
    if (prefs.channel === 'APP' || prefs.nudge_emails === false || !(u as any).email) return 'none';
    const subject = msg.title.replace(/[^\p{L}\p{N}\p{P}\p{Zs}]/gu, '').trim();
    const html = personalLayout({
        preheader: msg.body, heading: esc(msg.title), firstName: firstNameOf(u as any), bodyHtml: para(esc(msg.body)),
        cta: { label: to.label ?? 'Open the leaderboard', url: `${getFrontendUrl()}/` },
        reason, unsubscribeFor: userId,
    });
    const ok = await emailService.sendEmail({ to: (u as any).email, subject, html, headers: unsubscribeHeaders(userId) });
    return ok ? 'email' : 'none';
}

/** The week a day belongs to, named by its Monday. */
const weekOf = (day: string) => dayMinus(day, (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7);

/** What, if anything, to tell one person about their friends this week. A quiet friend comes first (there is something kind to do about it). */
export function friendUpdate(myStreak: number, friends: { name: string; streak: number; best: number; lastActive: string | null }[], today: string): { title: string; body: string } | null {
    const quiet = friends
        .filter((f) => f.lastActive && f.best >= 2 && daysBetween(f.lastActive, today) >= 3 && daysBetween(f.lastActive, today) <= 14)
        .sort((a, b) => b.best - a.best)[0];
    if (quiet) return { title: `${quiet.name} hasn’t been around for a few days`, body: 'A friendly nudge from the leaderboard might be all it takes.' };
    const ahead = friends.filter((f) => f.streak > myStreak && f.streak >= 3).sort((a, b) => b.streak - a.streak)[0];
    if (ahead) {
        return {
            title: `${ahead.name} is on a ${ahead.streak}-day streak 🔥`,
            body: myStreak > 0 ? `You’re on ${myStreak}. One small thing today keeps yours climbing.` : 'Start yours with one small entry whenever you’re ready.',
        };
    }
    return null;
}

/** Daily at 12:00 Lusaka; each person hears about their friends at most once a week. */
export async function runFriendStreakUpdates(budgetMs = 45_000) {
    const deadline = Date.now() + budgetMs;
    const today = lusakaDay();
    const stats = { checked: 0, sent: 0, errors: 0 };
    const { data: members, error } = await supabase.from('couple_members').select('couple_id, user_id, couples!inner(status)').eq('couples.status', 'ACTIVE').limit(5000);
    if (error) throw new Error(error.message);
    const byCouple = new Map<string, string[]>();
    for (const m of (members ?? []) as any[]) byCouple.set(m.couple_id, [...(byCouple.get(m.couple_id) ?? []), m.user_id]);
    const friendsOf = new Map<string, Set<string>>();
    for (const ids of byCouple.values()) {
        for (const a of ids) for (const b of ids) if (a !== b) friendsOf.set(a, (friendsOf.get(a) ?? new Set()).add(b));
    }
    for (const [userId, set] of friendsOf) {
        if (Date.now() > deadline) break;
        stats.checked++;
        try {
            const ids = [...set];
            const [{ data: rows }, { data: users }] = await Promise.all([
                supabase.from('user_progress').select(COLS).in('user_id', [...ids, userId]),
                supabase.from('users').select('id, name, first_name, email, status, organization_id').in('id', [...ids, userId]),
            ]);
            const prog = new Map(((rows ?? []) as ProgressRow[]).map((r) => [r.user_id, r]));
            const user = new Map((users ?? []).map((u: any) => [u.id, u]));
            const orgId = user.get(userId)?.organization_id;
            if (!orgId) continue;
            const list = ids.filter((id) => user.get(id) && prog.get(id) && prog.get(id)!.leaderboard_visibility !== 'PRIVATE')
                .map((id) => ({ name: firstNameOf(user.get(id)) ?? 'A friend', streak: liveStreak(prog.get(id), today), best: prog.get(id)!.best_streak, lastActive: prog.get(id)!.last_active }));
            const msg = friendUpdate(liveStreak(prog.get(userId), today), list, today);
            if (!msg) continue;
            const key = `friends:${weekOf(today)}`;
            const { error: claim } = await supabase.from('push_alert_log').insert({ user_id: userId, organization_id: orgId, key });
            if (claim) continue; // already told this week
            if ((await tell(userId, msg)) !== 'none') stats.sent++;
        } catch (e: any) { stats.errors++; console.error('[FriendStreaks]', e?.message); }
    }
    return stats;
}

/** Monday just after midnight: last week's places decide who goes up or down. Safe to run twice. */
export async function runLeagueRollover(budgetMs = 45_000) {
    const deadline = Date.now() + budgetMs;
    const today = lusakaDay();
    const thisWeek = weekStart(today);
    const lastSunday = dayMinus(thisWeek, 1);
    const stats = { checked: 0, up: 0, down: 0, errors: 0 };
    const { people } = await loadPeople(lastSunday);
    for (let league = 0; league < LEAGUES.length; league++) {
        // Everyone in the league is judged on their own week, including people who did nothing: a quiet week costs a place.
        const group = [...people.values()].filter((p) => p.league === league);
        for (const x of rankByXp(group.map((p) => ({ p, xp: p.xp, streak: p.streak })))) {
            if (Date.now() > deadline) return stats;
            if (x.p.rolledWeek === thisWeek) continue;
            stats.checked++;
            const zone = zoneOf(x.xp, league);
            const next = zone === 'UP' ? league + 1 : zone === 'DOWN' ? league - 1 : league;
            const { error } = await supabase.from('user_progress').update({ league: next, best_league: Math.max(x.p.bestLeague, next), league_rolled_week: thisWeek }).in('user_id', x.p.accounts);
            if (error) { stats.errors++; console.error('[League]', error.message); continue; }
            if (zone === 'UP') stats.up++; else if (zone === 'DOWN') stats.down++;
        }
    }
    return stats;
}
