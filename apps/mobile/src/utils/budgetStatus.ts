import { AlertTriangle, ArrowDownRight, Check, CircleCheck, CircleDashed, CircleMinus, Flag, Flame, Hourglass, ThumbsUp, Wallet, type LucideIcon } from 'lucide-react-native';
import { colors } from '../theme/tokens';

/**
 * How an account is doing against its budget or target, in two parts that each say one thing:
 * the bar shows how much (one blue; muted red only once a spending limit is passed), the label says whether that is good or bad.
 *
 * The labels are quiet: desaturated inks on a barely tinted fill, and no fill at all where there is nothing to judge, so a long list
 * doesn't turn into a wall of colour. Every ink is at least 4.5:1 on its fill. The words and icon carry the meaning, not the colour.
 */
export type BudgetTone = 'good' | 'progress' | 'watch' | 'caution' | 'over' | 'neutral';

export const BUDGET_TONES: Record<BudgetTone, { ink: string; fill: string }> = {
    good: { ink: '#3F6B52', fill: '#EDF3EF' },
    progress: { ink: '#47617F', fill: '#EDF1F6' },
    watch: { ink: '#76602F', fill: '#F6F1E6' },
    caution: { ink: '#85573A', fill: '#F7EFE9' },
    over: { ink: '#91504B', fill: '#F7ECEB' },
    neutral: { ink: '#5B6472', fill: 'transparent' },
};

export interface BudgetStatus { label: string; tone: BudgetTone; Icon: LucideIcon }

export const BUDGET_BAR = { normal: colors.blue, over: '#BC6A66', track: '#EEF1F6' } as const;

/** What the Reporting filter sorts the labels into. */
export type StatusGroup = 'look' | 'track' | 'none';
export function statusGroup(status: BudgetStatus | null): StatusGroup {
    if (!status || status.label === 'No Target') return 'none';
    return status.tone === 'over' || status.tone === 'caution' || status.tone === 'watch' ? 'look' : 'track';
}

/** 1,240 rather than 1,240.00; under K1 keeps the ngwee so it never reads "K0". */
const short = (n: number) => `K${n < 1 ? n.toFixed(2) : Math.round(n).toLocaleString('en-US')}`;

/** Share of the period already gone, 0–1. Dates are local YYYY-MM-DD, both ends included. */
export function periodElapsed(start: string, end: string, today: string): number {
    const day = (s: string) => Date.parse(`${s}T00:00:00Z`) / 86_400_000;
    const total = day(end) - day(start) + 1;
    return Math.min(1, Math.max(0, (day(today) - day(start) + 1) / total));
}

/** Only spending can go past a limit, so only spending bars change colour. */
export const budgetBarColor = (type: string, actual: number, budget: number): string =>
    type === 'EXPENSE' && budget > 0 && actual - budget >= 0.005 ? BUDGET_BAR.over : BUDGET_BAR.normal;

/**
 * The label for an account: grey when there is no target or nothing has happened yet, otherwise how it is doing. Null for assets,
 * debts and equity that do have a figure set, because being above or below it isn't good or bad in itself.
 */
export function budgetStatus(type: string, actual: number, budget: number, period: { start: string; end: string; today: string }): BudgetStatus | null {
    if (!(budget > 0)) return { label: 'No Target', tone: 'neutral', Icon: CircleDashed };
    const ended = period.end < period.today;
    const nothing = Math.abs(actual) < 0.005;
    const gap = actual - budget;

    if (type === 'INCOME') {
        if (nothing && !ended) return { label: 'Nothing in yet', tone: 'neutral', Icon: CircleMinus };
        if (gap > -0.005) return { label: 'Target met', tone: 'good', Icon: CircleCheck };
        // Mid-period, not there yet is normal (a salary lands at month end), so it isn't flagged until the period closes.
        return ended ? { label: `${short(-gap)} short`, tone: 'caution', Icon: ArrowDownRight } : { label: `${short(-gap)} to go`, tone: 'progress', Icon: Flag };
    }
    if (type !== 'EXPENSE') return null;

    if (nothing) return { label: ended ? 'Nothing spent' : 'Nothing spent yet', tone: 'neutral', Icon: CircleMinus };
    if (gap >= 0.005) return { label: `${short(gap)} over`, tone: 'over', Icon: AlertTriangle };
    if (ended) return { label: 'Within budget', tone: 'good', Icon: Check };
    if (gap > -0.005) return { label: 'Fully used', tone: 'neutral', Icon: Wallet }; // rent paid in full is the plan, not a problem
    const used = actual / budget;
    const elapsed = periodElapsed(period.start, period.end, period.today);
    if (used >= 0.8 && used > elapsed) return { label: 'Almost used up', tone: 'watch', Icon: Hourglass };
    if (used >= 0.5 && used > elapsed + 0.2) return { label: 'Spending fast', tone: 'caution', Icon: Flame };
    return { label: 'On track', tone: 'good', Icon: ThumbsUp };
}

const SECTION_NAME: Record<string, string> = { INCOME: 'income', EXPENSE: 'expenses', ASSET: 'assets', LIABILITY: 'liabilities', EQUITY: 'equity' };

/** What a row without a target says under its bar: its share of the section ("12% of expenses"). `sectionTotal` adds up the amounts above zero. */
export function sectionShare(type: string, actual: number, sectionTotal: number): string {
    if (Math.abs(actual) < 0.005) return 'Nothing recorded';
    if (actual < 0 || sectionTotal <= 0) return 'Below zero';
    const pct = (actual / sectionTotal) * 100;
    return `${pct < 1 ? 'Under 1' : Math.round(pct)}% of ${SECTION_NAME[type] ?? 'total'}`;
}
