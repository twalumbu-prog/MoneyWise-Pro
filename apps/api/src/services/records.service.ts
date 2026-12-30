import { supabase } from '../lib/supabase';
import { accountsOf } from './linkedAccounts.service';
import { LEAGUES, weekStart } from './leagues';
import { dayTotal, type DayPoints } from './disciplinePoints';

/** Personal records: the most a person has ever done. Habit figures only, never money amounts. Counts all of their linked accounts together. */
export interface DayRow extends DayPoints { day: string }

export function recordsFrom(days: DayRow[], progress: { best_streak: number; active_days: number; best_league: number }[], awards: number, bonuses: { day: string; xp: number }[] = []) {
    const perDay = new Map<string, number>();
    for (const d of days) perDay.set(d.day, (perDay.get(d.day) ?? 0) + (Number(d.actions) || 0));
    const perWeek = new Map<string, number>();
    const rowsOf = new Map<string, DayRow[]>();
    for (const d of days) rowsOf.set(d.day, [...(rowsOf.get(d.day) ?? []), d]);
    for (const [day, rows] of rowsOf) perWeek.set(weekStart(day), (perWeek.get(weekStart(day)) ?? 0) + dayTotal(rows));
    for (const b of bonuses) perWeek.set(weekStart(b.day), (perWeek.get(weekStart(b.day)) ?? 0) + (Number(b.xp) || 0));
    // The first time a record was set is the one remembered.
    const top = (m: Map<string, number>) => [...m].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] ?? null;
    const day = top(perDay), week = top(perWeek);
    const league = Math.max(0, ...progress.map((p) => Number(p.best_league) || 0));
    return {
        longestStreak: Math.max(0, ...progress.map((p) => Number(p.best_streak) || 0)),
        activeDays: Math.max(perDay.size, ...progress.map((p) => Number(p.active_days) || 0)),
        bestDay: day ? { day: day[0], actions: day[1] } : null,
        bestWeek: week ? { week: week[0], xp: week[1] } : null,
        bestLeague: { index: league, name: LEAGUES[league] },
        awards,
    };
}

export async function personalRecords(userId: string) {
    const ids = await accountsOf(userId);
    const [{ data: days, error }, { data: progress }, { data: badges }] = await Promise.all([
        supabase.from('engagement_days').select('*').in('user_id', ids).order('day', { ascending: false }).limit(1000),
        supabase.from('user_progress').select('best_streak, active_days, best_league').in('user_id', ids),
        supabase.from('user_badges').select('badge_id').in('user_id', [userId]),
    ]);
    if (error) throw new Error(error.message);
    const { data: bonuses } = await supabase.from('quest_rewards').select('day, xp').in('user_id', ids);
    return recordsFrom((days ?? []) as DayRow[], (progress ?? []) as any[], new Set((badges ?? []).map((b: any) => b.badge_id)).size, (bonuses ?? []) as any[]);
}
