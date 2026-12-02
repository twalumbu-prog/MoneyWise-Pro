import { supabase } from '../lib/supabase';

/**
 * Reading awarded discipline XP. Kept apart from the scoring so the progress system can add it up without importing the reports.
 * A failed read counts as none: progress must keep working.
 */
export interface Awarded { user_id: string; month: string; total_xp: number; scored_at: string }

export async function awardedDiscipline(userIds: string[]): Promise<Awarded[]> {
    const out: Awarded[] = [];
    for (let i = 0; i < userIds.length; i += 200) {
        const { data, error } = await supabase.from('discipline_scores').select('user_id, month, total_xp, scored_at').in('user_id', userIds.slice(i, i + 200)).limit(1000);
        if (error) { console.error('[Discipline] read failed:', error.message); return []; }
        out.push(...((data ?? []) as Awarded[]));
    }
    return out;
}

export const disciplineXpOf = async (userId: string): Promise<number> => (await awardedDiscipline([userId])).reduce((t, r) => t + (Number(r.total_xp) || 0), 0);
