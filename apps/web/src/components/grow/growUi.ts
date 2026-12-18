import type { GrowMonthStatus, GrowTargetKey } from 'core';

/** Same palette as the phone app's Grow. */
export const GROW_COLORS = {
    success: '#16A34A', successBg: '#F7FEE7', successSoft: '#DCFCE7',
    danger: '#F87171', dangerInk: '#DC2626', dangerBg: '#FFE4E6',
    plan: '#A1A1AA', planInk: '#71717A', planBg: '#E4E4E7',
    blue: '#016AFE', upSoft: '#2F9356', downSoft: '#C84B4B', barSoft: '#93C5A6',
} as const;

/** K15,250 — whole kwacha. */
export function formatK(n: number): string {
    return `${n < 0 ? '-' : ''}K${Math.round(Math.abs(n)).toLocaleString('en-US')}`;
}
export function compactK(n: number): string {
    const a = Math.abs(n), s = n < 0 ? '-' : '';
    if (a >= 1_000_000) return `${s}${(a / 1_000_000).toFixed(a >= 10_000_000 ? 1 : 2)}M`;
    if (a >= 100_000) return `${s}${(a / 1000).toFixed(1)}k`;
    return `${s}${Math.round(a).toLocaleString('en-US')}`;
}

export const TARGET_META: Record<GrowTargetKey, { emoji: string; short: string }> = {
    income: { emoji: '💷', short: 'Income' },
    expense: { emoji: '💳', short: 'Spending' },
    savings: { emoji: '💰', short: 'Savings' },
    investment: { emoji: '🏦', short: 'Investing' },
};

export const MONTH_STATUS_META: Record<GrowMonthStatus, { label: string; bg: string; fg: string }> = {
    UPCOMING: { label: 'Upcoming', bg: '#F4F4F5', fg: '#52525B' },
    IN_PROGRESS: { label: 'In progress', bg: '#EFEFF1', fg: '#3F3F46' },
    ON_TRACK: { label: 'On track', bg: GROW_COLORS.successSoft, fg: '#15803D' },
    OFF_TRACK: { label: 'Missed', bg: GROW_COLORS.dangerBg, fg: GROW_COLORS.dangerInk },
};
