import { supabase } from '../lib/supabase';
import { accountsOf } from './linkedAccounts.service';
import { dayXp, weekStart } from './leagues';
import { dayTotal, earnedBy, type DayPoints, type Tally } from './disciplinePoints';

/** Reading and counting discipline points. Every function still works, the old way, on a database without migration 20261229100000. */

const missing = (e: { code?: string } | null) => e?.code === 'PGRST202' || e?.code === '42883' || e?.code === '42703';

/** Counts one action today. Returns what it earned and the day's total for this sign-in. */
export async function countAction(userId: string, day: string, kind: string): Promise<{ earned: number; today: number }> {
    const { data, error } = await supabase.rpc('engagement_count', { p_user: userId, p_day: day, p_kind: kind });
    if (!error) {
        const row = data as { tally: Tally; points: number };
        const { today, earned } = earnedBy(row.tally, kind, Number(row.points) || 0);
        const { error: save } = await supabase.rpc('engagement_set_points', { p_user: userId, p_day: day, p_points: today });
        if (save) console.error('[Points] save failed:', save.message);
        return { earned, today };
    }
    if (!missing(error)) throw new Error(error.message);
    const { data: existing } = await supabase.from('engagement_days').select('kinds, actions').eq('user_id', userId).eq('day', day).maybeSingle();
    const actions = Number(existing?.actions) || 0;
    await supabase.from('engagement_days').upsert({ user_id: userId, day, kinds: Array.from(new Set([...(existing?.kinds ?? []), kind])), actions: actions + 1 }, { onConflict: 'user_id,day' });
    return { earned: dayXp(actions + 1) - dayXp(actions), today: dayXp(actions + 1) };
}

/** Points from actions and challenge steps so far, per sign-in. These raise the total and the level but can't be turned into fee credit. */
export async function actionPointsOf(userIds: string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    for (let i = 0; i < userIds.length; i += 200) {
        const { data, error } = await supabase.rpc('engagement_action_points', { p_users: userIds.slice(i, i + 200) });
        if (error) { if (!missing(error)) console.error('[Points] read failed:', error.message); return new Map(); }
        for (const r of (data ?? []) as { user_id: string; total: number }[]) out.set(r.user_id, Number(r.total) || 0);
    }
    return out;
}

/** Today's and this week's points for the person, across their linked sign-ins: the same figures the league ranks by. */
export async function pointsNow(userId: string, today: string): Promise<{ today: number; week: number }> {
    const ids = await accountsOf(userId);
    const from = weekStart(today);
    const [days, steps, months] = await Promise.all([
        supabase.from('engagement_days').select('*').in('user_id', ids).gte('day', from).lte('day', today),
        supabase.from('quest_rewards').select('xp').in('user_id', ids).gte('day', from).lte('day', today),
        supabase.from('discipline_scores').select('total_xp').in('user_id', ids).gte('scored_at', `${from}T00:00:00+02:00`),
    ]);
    if (days.error) throw new Error(days.error.message);
    const perDay = new Map<string, DayPoints[]>();
    for (const r of (days.data ?? []) as any[]) perDay.set(r.day, [...(perDay.get(r.day) ?? []), r]);
    const extra = (steps.data ?? []).reduce((t: number, r: any) => t + (Number(r.xp) || 0), 0) + (months.data ?? []).reduce((t: number, r: any) => t + Math.round((Number(r.total_xp) || 0) / 10), 0);
    return { today: dayTotal(perDay.get(today) ?? []), week: [...perDay.values()].reduce((t, rows) => t + dayTotal(rows), 0) + extra };
}
