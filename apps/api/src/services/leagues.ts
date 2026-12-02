/**
 * The weekly league rules. Weekly XP comes only from looking after money in the app (logging, confirming, saving, checking in), capped
 * per day, never from how much anyone spends or holds. It is separate from badge XP and can't be turned into points or credit.
 */
export const LEAGUES = ['Bronze', 'Silver', 'Gold', 'Sapphire', 'Diamond'] as const;
export const DAY_XP = 10;
export const ACTION_XP = 2;
export const ACTIONS_COUNTED = 5;
export const PROMOTE_TOP = 3;
export const PROMOTE_MIN_XP = 40;
export const DROP_BOTTOM = 3;
export const DROP_GROUP_MIN = 10;
export const DROP_BELOW_XP = 20;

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

/** Where a place stands as the week closes: up, down or staying. */
export function zoneOf(rank: number, xp: number, size: number, league: number): 'UP' | 'DOWN' | 'STAY' {
    if (league < LEAGUES.length - 1 && rank <= PROMOTE_TOP && xp >= PROMOTE_MIN_XP) return 'UP';
    if (league > 0 && size >= DROP_GROUP_MIN && rank > size - DROP_BOTTOM && xp < DROP_BELOW_XP) return 'DOWN';
    return 'STAY';
}
