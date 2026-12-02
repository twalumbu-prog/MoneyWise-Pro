/**
 * The challenge path's rules: ten quarters (stages, not calendar quarters) of five steps. Each quarter asks a little more than the one
 * before. The third step is a chest. Steps count habits only, never amounts of money, and there is no deadline: nothing is lost by taking time.
 */
export type Metric = 'LOG' | 'SAVE' | 'DAYS' | 'ACTIONS' | 'STREAK';
export interface Step { index: number; quarter: number; slot: number; metric: Metric; need: number; title: string; xp: number; chest: boolean; finale: boolean }

export const QUARTER_NAMES = ['First steps', 'Finding your feet', 'Building the habit', 'Steady hands', 'Saver’s rhythm', 'Sharp eyes', 'On top of it', 'Long game', 'Money master', 'Summit'];
export const STEPS_PER_QUARTER = 5;
const STREAKS = [3, 5, 7, 10, 14, 18, 21, 25, 28, 30];
const times = (n: number) => (n === 1 ? 'once' : `${n} times`);

function build(q: number): Omit<Step, 'index' | 'quarter' | 'slot'>[] {
    const log = 3 + 2 * q, save = 1 + q, days = 3 + q, actions = 5 + 3 * q, streak = STREAKS[q];
    const xp = 10 + 2 * q;
    return [
        { metric: 'LOG', need: log, title: `Log ${log} transactions`, xp, chest: false, finale: false },
        { metric: 'SAVE', need: save, title: `Add to savings ${times(save)}`, xp, chest: false, finale: false },
        { metric: 'DAYS', need: days, title: `Show up on ${days} days`, xp: 40 + 5 * q, chest: true, finale: false },
        { metric: 'ACTIONS', need: actions, title: `Do ${actions} money actions`, xp, chest: false, finale: false },
        { metric: 'STREAK', need: streak, title: `Reach a ${streak}-day streak`, xp: 25 + 5 * q, chest: false, finale: true },
    ];
}

export const PATH: Step[] = QUARTER_NAMES.flatMap((_, q) => build(q).map((s, slot) => ({ ...s, quarter: q, slot, index: q * STEPS_PER_QUARTER + slot })));

export interface Totals { counts: Record<string, number>; activeDays: number; streak: number }
export interface Base { LOG: number; SAVE: number; ACTIONS: number; DAYS: number }

const n = (v: unknown) => Number(v) || 0;
export const baseOf = (t: Totals): Base => ({ LOG: n(t.counts.LOG), SAVE: n(t.counts.SAVE), ACTIONS: Object.values(t.counts).reduce((a, b) => a + n(b), 0), DAYS: n(t.activeDays) });

/** How far along a step is. A streak step looks at the streak as it stands; the others count from when the step began. */
export function haveOf(step: Step, totals: Totals, base: Partial<Base>): number {
    const now = baseOf(totals);
    const done = step.metric === 'STREAK' ? totals.streak : now[step.metric] - n(base[step.metric]);
    return Math.max(0, Math.min(step.need, done));
}
