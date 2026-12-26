/**
 * The weekly league rules. Weekly XP comes only from looking after money in the app (logging, confirming, saving, checking in), capped
 * per day, never from how much anyone spends or holds. It is separate from badge XP and can't be turned into points or credit.
 */
export const LEAGUES = ['Bronze', 'Silver', 'Gold', 'Sapphire', 'Diamond'] as const;
export const DAY_XP = 10;
export const ACTION_XP = 3;
export const ACTIONS_COUNTED = 8;
/**
 * Where a week ends. Reach PROMOTE_XP[league] and you move up; fall under STAY_XP[league] and you move down; in between you stay.
 * It is about your own week, not your rank, so a league of three still moves people both ways. Bronze can't fall and Diamond can't climb.
 * A full week of daily habits is about 200 XP, so moving up takes most of a week's effort and a quiet week costs a place.
 */
export const PROMOTE_XP = [110, 140, 170, 200];
export const STAY_XP = [0, 50, 70, 90, 110];
/** XP for one day with this many actions (across all of a person's accounts). */
export const dayXp = (actions: number) => (actions > 0 ? DAY_XP + ACTION_XP * Math.min(actions, ACTIONS_COUNTED) : 0);

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** The Monday of the week a day belongs to. */
export const weekStart = (day: string) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
/** Midnight after Sunday in Lusaka (UTC+2). */
export const weekEndsAt = (day: string) => new Date(Date.parse(`${addDays(weekStart(day), 7)}T00:00:00Z`) - 2 * 3600_000).toISOString();

export interface Standing { xp: number; streak: number }
/** Most XP first, longer streak breaking ties; equal on both share a rank. */
export function rankByXp<T extends Standing>(list: T[]): (T & { rank: number })[] {
    const sorted = [...list].sort((a, b) => b.xp - a.xp || b.streak - a.streak);
    let rank = 0;
    return sorted.map((x, i) => { if (i === 0 || x.xp !== sorted[i - 1].xp || x.streak !== sorted[i - 1].streak) rank = i + 1; return { ...x, rank }; });
}

/** Where a person stands as the week closes: up, down or staying. */
export function zoneOf(xp: number, league: number): 'UP' | 'DOWN' | 'STAY' {
    if (league < LEAGUES.length - 1 && xp >= PROMOTE_XP[league]) return 'UP';
    if (league > 0 && xp < STAY_XP[league]) return 'DOWN';
    return 'STAY';
}
