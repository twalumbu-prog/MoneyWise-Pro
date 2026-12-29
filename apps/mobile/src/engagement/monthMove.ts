import type { DisciplinePart, DisciplineView } from 'core';

const PARTS: { key: 'budget' | 'grow' | 'habits' | 'bonus'; label: string }[] = [
    { key: 'budget', label: 'Budget' }, { key: 'grow', label: 'Grow plan' }, { key: 'habits', label: 'Habits' }, { key: 'bonus', label: 'Better than planned' },
];

export interface MonthMove { month: string; from: number | null; to: number; max: number; /** The parts that moved, biggest first. */ parts: { label: string; change: number; note: string }[] }

/** What an action did to this month's score. `from` is null when the score before it isn't known. Null when there is no score (a business). */
export function monthMove(before: DisciplineView | null | undefined, after: DisciplineView | null | undefined): MonthMove | null {
    const now = after?.soFar;
    if (!now) return null;
    const was = before?.soFar?.month === now.month ? before.soFar : null;
    const xp = (p?: DisciplinePart) => p?.xp ?? 0;
    return {
        month: new Date(`${now.month}-15T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long' }),
        from: was ? was.total : null, to: now.total, max: after!.max,
        parts: was ? PARTS.map(({ key, label }) => ({ label, change: xp(now[key]) - xp(was[key]), note: now[key]?.note ?? '' })).filter((p) => p.change !== 0).sort((a, b) => Math.abs(b.change) - Math.abs(a.change)) : [],
    };
}

export const signed = (n: number) => (n > 0 ? `+${n}` : `−${Math.abs(n)}`);

/** One line for a toast: "December score 424 (+12, Habits)". */
export function moveLine(m: MonthMove): string {
    if (m.from === null || m.from === m.to) return `${m.month} score ${m.to} of ${m.max}`;
    return `${m.month} score ${m.to} (${signed(m.to - m.from)}${m.parts[0] ? `, ${m.parts[0].label}` : ''})`;
}
