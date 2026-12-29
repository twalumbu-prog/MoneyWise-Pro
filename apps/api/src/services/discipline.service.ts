import { supabase } from '../lib/supabase';
import { computeFinancials } from '../controllers/report.controller';
import { getGrowPlan } from './userPreferences.service';
import { summariseMonth } from './progressPush.service';
import { lusakaDay } from './progress.service';
import { ownWorkspaceId } from './pictures.service';
import { DISCIPLINE_MAX, giftFor, scoreBonus, scoreBudgets, scoreGrow, scoreHabits, type BudgetRow, type Part, type SpendRow } from './disciplineRules';

/**
 * A person's monthly money discipline, scored from their own workspace. The month in progress is shown "so far" and earns nothing yet.
 * A finished month is scored once, from the 4th of the next month (so late entries are in), and then never changes. Only the month
 * just gone is ever scored: no going back to arrange old ones.
 */
export const SCORE_FROM_DAY = 4;
const pad = (n: number) => String(n).padStart(2, '0');
export const monthBefore = (month: string) => { const [y, m] = month.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`; };
const endOf = (month: string) => { const [y, m] = month.split('-').map(Number); return `${month}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`; };

export interface Score { month: string; total: number; budget: Part; grow: Part; habits: Part; /** For beating the plan. Missing on months scored before it existed. */ bonus?: Part }

export async function scoreMonth(userId: string, orgId: string, month: string): Promise<Score> {
    const today = lusakaDay();
    const start = `${month}-01`, last = endOf(month), end = last < today ? last : today, final = last < today;
    const before = monthBefore(month);
    const [rows, previous, budgets, plan, days, captures] = await Promise.all([
        computeFinancials(orgId, start, end),
        computeFinancials(orgId, `${before}-01`, endOf(before)),
        supabase.from('budgets').select('qb_account_id, amount, created_at, updated_at').eq('organization_id', orgId).eq('period_type', 'MONTHLY').eq('start_date', start).limit(500),
        getGrowPlan(userId, orgId),
        supabase.from('engagement_days').select('day').eq('user_id', userId).gte('day', start).lte('day', end),
        supabase.from('momo_captures').select('status').eq('organization_id', orgId).eq('user_id', userId).gte('occurred_at', `${start}T00:00:00+02:00`).lte('occurred_at', `${end}T23:59:59+02:00`).limit(1000),
    ]);
    if (budgets.error) throw new Error(budgets.error.message);
    const taken = (captures.data ?? []) as { status: string }[];
    const budget = scoreBudgets((budgets.data ?? []) as BudgetRow[], rows as SpendRow[], month, final);
    const actuals = summariseMonth(rows as any, previous as any);
    const grow = scoreGrow(plan as any, actuals, month, final);
    const bonus = scoreBonus(plan as any, actuals, month, final);
    const habits = scoreHabits((days.data ?? []).map((d: any) => String(d.day)), { total: taken.length, waiting: taken.filter((c) => c.status === 'PENDING').length });
    return { month, total: Math.min(DISCIPLINE_MAX, budget.xp + grow.xp + habits.xp + bonus.xp), budget, grow, habits, bonus };
}

const COLS = 'month, total_xp, detail, scored_at';
const stored = (row: any): Score & { scoredAt: string } => ({ ...(row.detail as Score), month: row.month, total: row.total_xp, scoredAt: row.scored_at });

/** Scores the month just gone if it is time and it hasn't been. Returns its row, or null if there isn't one yet. */
export async function ensureScored(userId: string, now = new Date()) {
    const today = lusakaDay(now);
    const month = monthBefore(today.slice(0, 7));
    const read = () => supabase.from('discipline_scores').select(COLS).eq('user_id', userId).eq('month', month).maybeSingle();
    const { data: have, error } = await read();
    if (error) throw new Error(error.message);
    if (have) return stored(have);
    if (Number(today.slice(8, 10)) < SCORE_FROM_DAY) return null;
    const orgId = await ownWorkspaceId(userId);
    if (!orgId) return null;
    const score = await scoreMonth(userId, orgId, month);
    // Two requests at once: the first one in is the score.
    const { error: save } = await supabase.from('discipline_scores').upsert({ user_id: userId, month, organization_id: orgId, total_xp: score.total, detail: score }, { onConflict: 'user_id,month', ignoreDuplicates: true });
    if (save) throw new Error(save.message);
    const { data: row } = await read();
    if (!row) return null;
    const gift = giftFor((row as any).total_xp);
    if (gift > 0) {
        const { error: g } = await supabase.from('user_points_ledger').upsert({ user_id: userId, kind: 'GIFT', points: gift, reason: `A disciplined ${new Date(`${month}-15T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long' })}`, ref: `discipline:${month}` }, { onConflict: 'user_id,ref', ignoreDuplicates: true });
        if (g) console.error('[Discipline] gift failed:', g.message);
    }
    return stored(row);
}

export async function disciplineView(userId: string) {
    const today = lusakaDay();
    const month = today.slice(0, 7);
    const last = await ensureScored(userId).catch((e) => { console.error('[Discipline]', e?.message); return null; });
    const orgId = await ownWorkspaceId(userId);
    const soFar = orgId ? await scoreMonth(userId, orgId, month) : null;
    const [y, m] = month.split('-').map(Number);
    return {
        max: DISCIPLINE_MAX,
        soFar,
        last,
        /** The day this month's XP is added. */
        paysOn: `${m === 12 ? y + 1 : y}-${pad(m === 12 ? 1 : m + 1)}-${pad(SCORE_FROM_DAY)}`,
        gifts: { good: 700, great: 1000, goodPoints: giftFor(700), greatPoints: giftFor(1000) },
    };
}
