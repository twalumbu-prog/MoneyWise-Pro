import { ensureScored } from './discipline.service';
import { supabase } from '../lib/supabase';
import { pushService } from './push.service';
import * as progress from './progress.service';
import { advancePath, ensureQuest } from './path.service';
import { countAction, pointsNow } from './disciplinePoints.service';

/**
 * The mobile "keep coming back" layer, built ON the existing progress system (progress.service.ts), which owns the streak, XP, levels,
 * badges, points and fee credit. This file adds only what that system doesn't have:
 *   - an activity event: logging, confirming, saving or checking in counts today (streak, with freezes) and earns the action badges
 *   - the week strip and recap (which days, how many actions)
 *   - the Tiny Start challenge: save on 7 different days, then the Tiny Start badge
 *   - the 18:00 streak reminder
 * Days are Lusaka days. A freeze covers one missed day; you start with one, earn another every 7 days, hold at most two.
 */
export const ACTIVITY_KINDS = ['LOG', 'CONFIRM', 'SAVE', 'CHECKIN', 'BUDGET', 'PLAN', 'DEBT'] as const;
export type ActivityKind = typeof ACTIVITY_KINDS[number];
/** Streak lengths that get a celebration card of their own. (3, 7, 30 and 100 days already come with a badge.) */
export const EXTRA_MILESTONES = [14, 50, 200, 365];

export const lusakaDay = progress.lusakaDay;
const dayNumber = (day: string) => Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000);
const dayMinus = (day: string, k: number) => new Date((dayNumber(day) - k) * 86_400_000).toISOString().slice(0, 10);

export interface StreakView {
    current: number;
    longest: number;
    totalDays: number;
    freezes: number;
    /** Done something today. */
    doneToday: boolean;
    /** A streak that breaks tonight unless something is done (a freeze may still cover it). */
    atRisk: boolean;
    /** The last seven days, oldest first: true where something was done. */
    week: { day: string; done: boolean }[];
}

// ── Challenges ───────────────────────────────────────────────────────────────
export const CHALLENGES = { TINY_SAVE_7: { title: 'Save on 7 different days', goalDays: 7, badge: 'tiny_start' } } as const;
export type ChallengeKind = keyof typeof CHALLENGES;

export interface ChallengeView { kind: ChallengeKind; title: string; daysDone: number; goalDays: number; status: 'ACTIVE' | 'DONE'; doneToday: boolean }

const viewChallenge = (c: any, today: string): ChallengeView => ({ kind: c.kind, title: CHALLENGES[c.kind as ChallengeKind]?.title ?? c.kind, daysDone: c.days_done, goalDays: c.goal_days, status: c.status, doneToday: c.last_day === today });

async function currentChallenge(userId: string, kind: ChallengeKind, today: string): Promise<ChallengeView | null> {
    const { data } = await supabase.from('user_challenges').select('*').eq('user_id', userId).eq('kind', kind).order('started_at', { ascending: false }).limit(1);
    const c = data?.[0];
    return c && c.status !== 'ABANDONED' ? viewChallenge(c, today) : null;
}

/** A saving counts toward an active challenge once a day. Returns the challenge and whether this action finished it. */
async function advanceChallenge(userId: string, kind: ChallengeKind, today: string): Promise<{ challenge: ChallengeView | null; completed: boolean }> {
    const { data } = await supabase.from('user_challenges').select('*').eq('user_id', userId).eq('kind', kind).eq('status', 'ACTIVE').maybeSingle();
    if (!data) return { challenge: await currentChallenge(userId, kind, today), completed: false };
    if (data.last_day === today) return { challenge: viewChallenge(data, today), completed: false };
    const daysDone = data.days_done + 1;
    const done = daysDone >= data.goal_days;
    const patch = { days_done: daysDone, last_day: today, ...(done ? { status: 'DONE', completed_at: new Date().toISOString() } : {}) };
    // Conditional on last_day, so two saves at once count once.
    const { data: updated } = await supabase.from('user_challenges').update(patch).eq('id', data.id).eq('status', 'ACTIVE').or(`last_day.is.null,last_day.neq.${today}`).select('*');
    if (!updated || updated.length === 0) return { challenge: await currentChallenge(userId, kind, today), completed: false };
    return { challenge: viewChallenge(updated[0], today), completed: done };
}

/**
 * The last seven days, ticked where the person was active. The streak counter (user_progress) is older than the day log (engagement_days) and is
 * also moved by other paths, so a day inside the running streak is ticked even when the log has no row for it: the strip can never show fewer
 * days than the number beside the flame.
 */
async function weekOf(userId: string, today: string, run?: { current: number; doneToday: boolean }) {
    const { data } = await supabase.from('engagement_days').select('day').eq('user_id', userId).gte('day', dayMinus(today, 6)).lte('day', today);
    const done = new Set((data ?? []).map((r: any) => String(r.day)));
    if (run && run.current > 0) {
        const last = run.doneToday ? 0 : 1;
        for (let i = last; i < last + run.current && i <= 6; i++) done.add(dayMinus(today, i));
    }
    return Array.from({ length: 7 }, (_, i) => { const day = dayMinus(today, 6 - i); return { day, done: done.has(day) }; });
}

const streakView = (snap: Awaited<ReturnType<typeof progress.snapshot>>, week: StreakView['week']): StreakView => ({
    current: snap.streak.current, longest: snap.streak.best, totalDays: snap.streak.activeDays, freezes: snap.streak.freezes, doneToday: snap.streak.doneToday, atRisk: snap.streak.atRisk, week,
});

export const engagementService = {
    /** The streak as it stands. Reading it does not count as using the app. */
    async getStreak(userId: string): Promise<StreakView> {
        const today = lusakaDay();
        const snap = await progress.snapshot(userId, null);
        return streakView(snap, await weekOf(userId, today, snap.streak));
    },

    /** Something good happened with the person's money. Safe to call many times a day: only the first one moves the streak. */
    async recordActivity(userId: string, orgId: string | null, kind: ActivityKind) {
        const today = lusakaDay();
        // The day's tally (which kinds, how many), kept for the week strip and the recap, and what it earned.
        const counted = await countAction(userId, today, kind);

        let challenge: ChallengeView | null, challengeCompleted = false;
        if (kind === 'SAVE') { const adv = await advanceChallenge(userId, 'TINY_SAVE_7', today); challenge = adv.challenge; challengeCompleted = adv.completed; }
        else challenge = await currentChallenge(userId, 'TINY_SAVE_7', today);

        // The path must have its starting point before this action is counted, so the action counts.
        await ensureQuest(userId).catch(() => null);
        const r = await progress.recordActivity(userId, orgId, kind, challengeCompleted ? [CHALLENGES.TINY_SAVE_7.badge] : [], counted.earned);
        const quest = await advancePath(userId).catch((e) => { console.error('[Path]', e?.message); return null; });
        const now = await pointsNow(userId, today).catch(() => null);
        return {
            ...streakView(r, await weekOf(userId, today, r.streak)),
            ...r.activity,
            milestone: r.activity.extended && EXTRA_MILESTONES.includes(r.streak.current) ? r.streak.current : null,
            xp: r.xp, level: r.level.level, levelUp: r.levelUp, newlyEarned: r.newlyEarned,
            challenge, challengeCompleted, quest,
            points: { earned: counted.earned, today: now?.today ?? counted.today, week: now?.week ?? counted.today },
        };
    },

    /** Everything the Progress screen shows: the existing progress picture (level, XP, points, credit, badges) plus this week and the challenge. */
    async getProgress(userId: string, orgId: string | null) {
        const today = lusakaDay();
        // If last month is due its discipline XP, add it before the totals are read.
        await ensureScored(userId).catch((e) => console.error('[Discipline]', e?.message));
        const snap = await progress.snapshot(userId, orgId);
        const [week, { data: days }, challenge, now] = await Promise.all([
            weekOf(userId, today, snap.streak),
            supabase.from('engagement_days').select('actions').eq('user_id', userId).gte('day', dayMinus(today, 6)).lte('day', today),
            currentChallenge(userId, 'TINY_SAVE_7', today),
            pointsNow(userId, today).catch(() => null),
        ]);
        return {
            ...snap,
            week,
            recap: { daysActive: week.filter((d) => d.done).length, actions: (days ?? []).reduce((t: number, d: any) => t + (d.actions ?? 0), 0), points: now?.week ?? null, pointsToday: now?.today ?? null },
            challenge,
        };
    },

    async startChallenge(userId: string, kind: ChallengeKind): Promise<ChallengeView> {
        const today = lusakaDay();
        const active = await currentChallenge(userId, kind, today);
        if (active && active.status === 'ACTIVE') return active;
        await supabase.from('user_challenges').insert({ user_id: userId, kind, goal_days: CHALLENGES[kind].goalDays });
        return (await currentChallenge(userId, kind, today))!;
    },
};

/**
 * 18:00 Lusaka: anyone with a streak of 2 or more who hasn't checked in today gets one gentle reminder. Once a day at most, and it
 * follows the person's own notification choices (topic "reminders").
 */
export async function runStreakReminders(budgetMs = 45_000) {
    const deadline = Date.now() + budgetMs;
    const today = lusakaDay();
    const yesterday = dayMinus(today, 1);
    const twoDaysAgo = dayMinus(today, 2);
    const stats = { checked: 0, sent: 0, errors: 0 };
    // Streaks that are alive but not done today: last active yesterday, or two days ago with a freeze still in hand.
    const { data: rows } = await supabase.from('user_progress').select('user_id, streak, last_active, freezes').gte('streak', 2).in('last_active', [yesterday, twoDaysAgo]).limit(2000);
    for (const r of rows ?? []) {
        if (Date.now() > deadline) break;
        if ((r as any).last_active === twoDaysAgo && (r as any).freezes <= 0) continue;
        stats.checked++;
        try {
            const { data: user } = await supabase.from('users').select('organization_id').eq('id', (r as any).user_id).maybeSingle();
            const orgId = (user as any)?.organization_id;
            if (!orgId) continue;
            const { error: claim } = await supabase.from('push_alert_log').insert({ user_id: (r as any).user_id, organization_id: orgId, key: `streak:${today}` });
            if (claim) continue; // already reminded today
            const count = (r as any).streak as number;
            await pushService.sendToUser((r as any).user_id, {
                title: `Keep your ${count}-day streak 🔥`,
                body: 'Log a transaction, confirm one, or tap Check in. It takes a few seconds.',
                topic: 'reminders', orgId, data: { type: 'streak' },
            });
            stats.sent++;
        } catch (e: any) { stats.errors++; console.error('[StreakReminder]', e?.message); }
    }
    return stats;
}
