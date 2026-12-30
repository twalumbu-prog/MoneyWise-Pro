import { dayXp } from './leagues';

/**
 * Discipline points: one score for looking after money. Pure rules, no database. (npm run test:discipline-points)
 *
 *   Actions  what you do in a day, worth more the more it helps, with a daily limit (this file)
 *   Goals    how close the month came to its budgets and Grow plan (disciplineRules.ts), added once the month is over
 *   Extras   awards and challenge steps
 *
 * Nothing here looks at how much money moved: ten small savings and one large one are judged the same way. The first of a kind counts in
 * full, the next three count half and the rest nothing, so doing several different things beats repeating one.
 */
export const ACTION_POINTS: Record<string, number> = { CONFIRM: 8, LOG: 8, CHECKIN: 5, PLAN: 10, DEBT: 10, SAVE: 15, BUDGET: 20 };
/** For the first thing done in a day, whatever it is. */
export const SHOW_UP = 5;
/** For three different kinds in one day. */
export const VARIETY = 5;
export const DAY_LIMIT = 40;
const REPEATS_COUNTED = 3;

export type Tally = Record<string, number>;

export function tallyPoints(tally: Tally): number {
    const kinds = Object.keys(tally).filter((k) => k in ACTION_POINTS && tally[k] > 0);
    if (!kinds.length) return 0;
    const actions = kinds.reduce((t, k) => t + ACTION_POINTS[k] + Math.min(tally[k] - 1, REPEATS_COUNTED) * Math.round(ACTION_POINTS[k] / 2), 0);
    return Math.min(DAY_LIMIT, SHOW_UP + actions + (kinds.length >= 3 ? VARIETY : 0));
}

/**
 * What the action just counted added to the day. `tally` already includes it, and `had` is what the row held at that moment. Worked out
 * from the tally rather than from `had` alone, so two actions landing together each get their own share. `had` only decides on a day that
 * began under the old rules, when it can be more than the tally gives: such a day never drops.
 */
export function earnedBy(tally: Tally, kind: string, had = 0): { today: number; earned: number } {
    const before = Math.max(had, tallyPoints({ ...tally, [kind]: (tally[kind] ?? 0) - 1 })), today = Math.max(had, tallyPoints(tally));
    return { today, earned: today - before };
}

export interface DayPoints { actions: number; points?: number | null; kinds?: string[] | null }
/** One person's day, across all of their sign-ins. Days from before discipline points are worked out the way they were then. */
export function dayTotal(rows: DayPoints[]): number {
    // Opening the app without doing anything has no kinds and no points: that is showing up.
    const visited = rows.length > 0 && rows.every((r) => r.points == null && r.kinds?.length === 0);
    if (visited) return SHOW_UP;
    const old = rows.filter((r) => r.points == null && r.kinds?.length !== 0), now = rows.filter((r) => r.points != null);
    return Math.min(DAY_LIMIT, dayXp(old.reduce((t, r) => t + (Number(r.actions) || 0), 0)) + now.reduce((t, r) => t + (Number(r.points) || 0), 0));
}
