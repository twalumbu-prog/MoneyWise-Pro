import { supabase } from '../lib/supabase';
import { lusakaDay, MAX_FREEZES } from './progress.service';
import { PATH, QUARTER_NAMES, STEPS_PER_QUARTER, baseOf, haveOf, type Base, type Totals } from './quests';
import { liveStreak } from './leaderboard.service';

/** Where a person is on the challenge path (quests.ts holds the rules). One step moves at a time; each pays once. */
async function totalsOf(userId: string): Promise<Totals> {
    const { data } = await supabase.from('user_progress').select('streak, active_days, last_active, freezes, counts').eq('user_id', userId).maybeSingle();
    const r = data as any;
    return { counts: r?.counts ?? {}, activeDays: Number(r?.active_days) || 0, streak: liveStreak(r ?? undefined, lusakaDay()) };
}

/** The person's place on the path, starting it (from today's totals) the first time. */
export async function ensureQuest(userId: string): Promise<{ step: number; base: Partial<Base> } | null> {
    const read = () => supabase.from('user_quest').select('step, base').eq('user_id', userId).maybeSingle();
    const { data, error } = await read();
    if (error) return null;
    if (data) return data as any;
    await supabase.from('user_quest').upsert({ user_id: userId, step: 0, base: baseOf(await totalsOf(userId)) }, { onConflict: 'user_id', ignoreDuplicates: true });
    return ((await read()).data as any) ?? null;
}

export interface StepWin { step: number; title: string; xp: number; chest: boolean; quarter: number; quarterName: string; quarterDone: boolean; freeze: boolean }

const winOf = (index: number, xp: number, freeze = false): StepWin => {
    const s = PATH[index];
    return { step: index, title: s.title, xp, chest: s.chest, quarter: s.quarter + 1, quarterName: QUARTER_NAMES[s.quarter], quarterDone: s.finale, freeze };
};

/** Called after an action. Pays the current step if it is now complete and moves on to the next. */
export async function advancePath(userId: string): Promise<StepWin | null> {
    const quest = await ensureQuest(userId);
    const step = quest ? PATH[quest.step] : undefined;
    if (!quest || !step) return null;
    const totals = await totalsOf(userId);
    if (haveOf(step, totals, quest.base) < step.need) return null;
    // Conditional on the step we read, so two actions at once pay it once.
    const { data: moved } = await supabase.from('user_quest').update({ step: step.index + 1, base: baseOf(totals), updated_at: new Date().toISOString() })
        .eq('user_id', userId).eq('step', step.index).select('step');
    if (!moved?.length) return null;
    const { error } = await supabase.from('quest_rewards').insert({ user_id: userId, step: step.index, xp: step.xp, day: lusakaDay() });
    if (error) { console.error('[Path] reward failed:', error.message); return null; }
    let freeze = false;
    if (step.chest) {
        const { data: p } = await supabase.from('user_progress').select('freezes').eq('user_id', userId).maybeSingle();
        const have = Number((p as any)?.freezes) || 0;
        if (have < MAX_FREEZES) { await supabase.from('user_progress').update({ freezes: have + 1 }).eq('user_id', userId); freeze = true; }
    }
    return winOf(step.index, step.xp, freeze);
}

export const pathService = {
    async get(userId: string) {
        const quest = await ensureQuest(userId);
        if (!quest) throw new Error('The challenge path is not available yet');
        const [totals, { data: rewards }] = await Promise.all([
            totalsOf(userId),
            supabase.from('quest_rewards').select('step, xp, seen_at').eq('user_id', userId).order('step'),
        ]);
        const quarters = QUARTER_NAMES.map((name, q) => {
            const steps = PATH.slice(q * STEPS_PER_QUARTER, (q + 1) * STEPS_PER_QUARTER).map((s) => ({
                step: s.index, title: s.title, metric: s.metric, need: s.need, xp: s.xp, chest: s.chest,
                have: s.index < quest.step ? s.need : s.index === quest.step ? haveOf(s, totals, quest.base) : 0,
                status: s.index < quest.step ? 'DONE' as const : s.index === quest.step ? 'CURRENT' as const : 'LOCKED' as const,
            }));
            return { quarter: q + 1, name, steps, done: steps.every((s) => s.status === 'DONE') };
        });
        return {
            quarters, current: Math.min(QUARTER_NAMES.length, Math.floor(quest.step / STEPS_PER_QUARTER) + 1), finished: quest.step >= PATH.length,
            bonusXp: (rewards ?? []).reduce((t: number, r: any) => t + (Number(r.xp) || 0), 0),
            unseen: (rewards ?? []).filter((r: any) => !r.seen_at && PATH[r.step]).map((r: any) => winOf(r.step, r.xp)),
        };
    },

    async seen(userId: string, steps: unknown) {
        const list = (Array.isArray(steps) ? steps : []).map(Number).filter((x) => Number.isInteger(x) && x >= 0 && x < PATH.length);
        if (list.length) await supabase.from('quest_rewards').update({ seen_at: new Date().toISOString() }).eq('user_id', userId).in('step', list);
        return { ok: true };
    },
};
