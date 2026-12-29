import { amountForMonth, type GrowPlanLite } from './progressPush.service';

/**
 * Money discipline: the XP a month earns for how the money was actually looked after. Pure rules, no database.
 *
 *   Budget  up to 500  keeping each budgeted category, and all of them together, within what was planned
 *   Grow    up to 500  meeting the Grow plan: spending under target, saving and investing at or above it, income reached
 *   Habits  up to 300  showing up through the month and keeping captured transactions booked
 *
 * Spending more never earns more. Doing better than the Grow plan adds up to 50 more. Guards, so XP can't be arranged after the fact: budgets must be set in the first 10 days and not
 * changed after the 20th; a Grow plan changed after the 10th counts half; token targets and budgets that leave most spending out
 * count for less.
 */
export const BUDGET_MAX = 500;
export const GROW_MAX = 500;
export const HABIT_MAX = 300;
export const DISCIPLINE_MAX = BUDGET_MAX + GROW_MAX + HABIT_MAX;
/** On top, for beating the Grow plan. The month's total still stops at DISCIPLINE_MAX. */
export const BONUS_MAX = 50;
const MIN_BUDGETS = 3;
/** Set by this day of the month to count. */
export const SET_BY_DAY = 10;
const EDIT_BY_DAY = 20;
/** Months before this were lived before anyone knew the timing rules: anything set during the month counts. */
export const TIMING_FROM = '2026-12';
const cutoffs = (month: string) => (month < TIMING_FROM ? { setBy: `${month}-31`, editBy: `${month}-31` } : { setBy: `${month}-${pad(SET_BY_DAY)}`, editBy: `${month}-${pad(EDIT_BY_DAY)}` });
/** Bonus points (on top of converting XP) for a strong month. */
export const giftFor = (xp: number) => (xp >= 1000 ? 25 : xp >= 700 ? 10 : 0);

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const dayOf = (iso: string) => new Date(Date.parse(iso) + 2 * 3600_000).toISOString().slice(0, 10);
const pad = (n: number) => String(n).padStart(2, '0');
const CHARGES = /transaction\s*charges?|bank\s*charges?/i;

export interface Part { xp: number; max: number; /** One plain line saying why. */ note: string; /** What to do, when it isn't set up. */ setUp?: 'budgets' | 'grow' }

export interface BudgetRow { qb_account_id: string; amount: number; created_at: string; updated_at: string | null }
export interface SpendRow { account_id: string; account_name: string; type: string; total_amount: number }

export function scoreBudgets(budgets: BudgetRow[], rows: SpendRow[], month: string, final: boolean): Part {
    const part = (xp: number, note: string, setUp?: 'budgets'): Part => ({ xp, max: BUDGET_MAX, note, setUp });
    const { setBy, editBy } = cutoffs(month);
    const valid = budgets.filter((b) => Number(b.amount) > 0 && dayOf(b.created_at) <= setBy && (!b.updated_at || dayOf(b.updated_at) <= editBy));
    if (valid.length < MIN_BUDGETS) {
        return part(0, budgets.length >= MIN_BUDGETS ? `Budgets count when set in the first ${SET_BY_DAY} days and left unchanged after the ${EDIT_BY_DAY}th.` : `Set at least ${MIN_BUDGETS} budgets in the first ${SET_BY_DAY} days of a month.`, 'budgets');
    }
    const spent = new Map<string, number>();
    for (const r of rows) if (r.type === 'EXPENSE') spent.set(r.account_id, (spent.get(r.account_id) ?? 0) + (Number(r.total_amount) || 0));
    const active = valid.map((b) => ({ budget: Number(b.amount), actual: spent.get(b.qb_account_id) ?? 0 })).filter((b) => b.actual > 0);
    if (active.length < 2) return part(0, 'Waiting for spending in at least two budgeted categories.');
    const within = active.filter((b) => b.actual <= b.budget * 1.02).length;
    const planned = active.reduce((t, b) => t + b.budget, 0), actual = active.reduce((t, b) => t + b.actual, 0);
    const together = clamp(1 - (Math.max(0, actual - planned) / planned) * 4);
    const everything = rows.filter((r) => r.type === 'EXPENSE' && !CHARGES.test(r.account_name)).reduce((t, r) => t + (Number(r.total_amount) || 0), 0);
    const covered = everything > 0 ? actual / everything : 1;
    const coverage = clamp(covered / 0.6);
    // Budgets far above what is ever spent aren't much of a plan. Only judged once the month is over.
    const loose = final && actual < planned * 0.4;
    const xp = Math.round((300 * (within / active.length) + 200 * together) * coverage * (loose ? 0.6 : 1));
    const note = [`${within} of ${active.length} budgets kept`, coverage < 1 ? `they cover ${Math.round(covered * 100)}% of your spending` : '', loose ? 'budgets were far above spending' : ''].filter(Boolean).join(' · ');
    return part(xp, note);
}

export interface Actuals { income: number; expense: number; savings: number; investment: number }

export function scoreGrow(plan: (GrowPlanLite & { updatedAt?: string; createdAt?: string }) | null, actuals: Actuals, month: string, final: boolean): Part {
    const part = (xp: number, note: string, setUp?: 'grow'): Part => ({ xp, max: GROW_MAX, note, setUp });
    if (!plan || plan.startMonth > month || plan.goalMonth < month) return part(0, 'Set up your Grow plan to earn here.', 'grow');
    const [y, m] = month.split('-').map(Number);
    const target = { income: amountForMonth(plan.income, y, m), expense: amountForMonth(plan.expense, y, m), savings: amountForMonth(plan.savings, y, m), investment: amountForMonth(plan.investment, y, m) };
    if (actuals.income <= 0 && actuals.expense <= 0 && actuals.savings <= 0 && actuals.investment <= 0) return part(0, 'Nothing recorded for this month yet.');
    // A saving or investing target under 5% of income is worth proportionally less.
    const real = (t: number) => (target.income > 0 ? clamp(t / (target.income * 0.05)) : 1);
    const goals = [
        { name: 'income', weight: 50, target: target.income, score: clamp(actuals.income / (target.income || 1)) },
        { name: 'spending', weight: 150, target: target.expense, score: actuals.expense <= target.expense ? 1 : clamp(1 - ((actuals.expense - target.expense) / (target.expense || 1)) * 4) },
        { name: 'saving', weight: 175, target: target.savings, score: clamp(actuals.savings / (target.savings || 1)) * real(target.savings) },
        { name: 'investing', weight: 125, target: target.investment, score: clamp(actuals.investment / (target.investment || 1)) * real(target.investment) },
    ].filter((g) => g.target > 0);
    const possible = goals.reduce((t, g) => t + g.weight, 0);
    if (possible < 300) return part(0, 'Add a spending and a saving or investing target to your Grow plan.', 'grow');
    const { setBy } = cutoffs(month);
    const changedLate = !!plan.updatedAt && dayOf(plan.updatedAt) > setBy && dayOf(plan.createdAt ?? plan.updatedAt) <= setBy;
    const setLate = !!plan.createdAt && dayOf(plan.createdAt) > setBy;
    const half = changedLate || setLate;
    const xp = Math.round(GROW_MAX * (goals.reduce((t, g) => t + g.weight * g.score, 0) / possible) * (half ? 0.5 : 1));
    const met = goals.filter((g) => g.score >= 0.999).map((g) => g.name);
    const note = [met.length ? `On target: ${met.join(', ')}` : final ? 'No targets fully met' : 'Targets still in progress', half ? 'counts half: plan set or changed after the 10th' : ''].filter(Boolean).join(' · ');
    return part(xp, note);
}

/**
 * A little extra for doing better than planned, growing with the distance and then stopping: income up to 10% above target, saving and
 * investing up to 20% above, spending up to 10% under. It is measured against the person's own plan and stops early on purpose, so a big
 * income or a big deposit is never worth more than a small one. Spending under target only counts once the month is over.
 */
export function scoreBonus(plan: (GrowPlanLite & { updatedAt?: string; createdAt?: string }) | null, actuals: Actuals, month: string, final: boolean): Part {
    const none: Part = { xp: 0, max: BONUS_MAX, note: '' };
    const base = scoreGrow(plan, actuals, month, final);
    if (!plan || base.setUp || base.xp === 0) return none;
    const [y, m] = month.split('-').map(Number);
    const over = (actual: number, target: number, full: number) => (target > 0 ? clamp((actual / target - 1) / full) : 0);
    const income = amountForMonth(plan.income, y, m), expense = amountForMonth(plan.expense, y, m), savings = amountForMonth(plan.savings, y, m), investment = amountForMonth(plan.investment, y, m);
    const real = (t: number) => (income > 0 ? clamp(t / (income * 0.05)) : 1);
    // Far under a spending target means the target was loose, not that the month was better.
    const under = final && expense > 0 && actuals.expense >= expense * 0.4 ? clamp((1 - actuals.expense / expense) / 0.1) : 0;
    const goals = [
        { name: 'income', points: 10 * over(actuals.income, income, 0.1) },
        { name: 'spending', points: 10 * under },
        { name: 'saving', points: 15 * over(actuals.savings, savings, 0.2) * real(savings) },
        { name: 'investing', points: 15 * over(actuals.investment, investment, 0.2) * real(investment) },
    ].filter((g) => g.points >= 0.5);
    const xp = Math.round(goals.reduce((t, g) => t + g.points, 0) * (/counts half/.test(base.note) ? 0.5 : 1));
    return { xp, max: BONUS_MAX, note: goals.length ? `Better than planned: ${goals.map((g) => g.name).join(', ')}` : '' };
}

export function scoreHabits(days: string[], captures: { total: number; waiting: number }): Part {
    const unique = new Set(days);
    const weeks = new Set(Array.from(unique).map((d) => Math.min(3, Math.floor((Number(d.slice(8, 10)) - 1) / 7)))).size;
    const booked = captures.total > 0 ? (captures.total - captures.waiting) / captures.total : 0;
    const xp = Math.round(150 * clamp(unique.size / 20) + 100 * (weeks / 4) + 50 * clamp(booked));
    const note = [`${unique.size} day${unique.size === 1 ? '' : 's'} active`, `${weeks} of 4 weeks`, captures.total ? `${Math.round(booked * 100)}% of captures booked` : ''].filter(Boolean).join(' · ');
    return { xp, max: HABIT_MAX, note };
}
