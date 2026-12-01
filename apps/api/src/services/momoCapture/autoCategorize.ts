/**
 * Auto-categorise: for someone with a long list of captured messages waiting, file the ones MoneyWise is sure about in
 * one go, and leave the rest for them to confirm one by one. Nothing here books anything: it only proposes, the person
 * sees the proposal grouped by category, unticks what looks wrong, and the app then books each one through the normal
 * confirm (the same booking as tapping it in the prompt).
 *
 * "Sure" means one of two things:
 *   - HISTORY: the person filed a transaction with this same contact before (same number, else same name), and that
 *     category is still in use. Their own choice is the strongest signal there is.
 *   - AI: the workspace's categoriser (memory, rules, then AI) is at least AI_MIN_CONFIDENCE sure.
 * Loans are never proposed (they need to know who it was with and that it is to be paid back), and nor is anything
 * that may already be in the books (MATCHED). Pure: no database here.
 */
import { kindForAccount, type CaptureKind } from './captureKinds';

export const AI_MIN_CONFIDENCE = 0.85;
/** At most this many different contacts are sent to the categoriser in one go, so the request finishes in time. */
export const MAX_AI_LOOKUPS = 30;

export interface AutoCapture { id: string; direction: string; counterparty: string | null; amount: number | string; status: string; contactKey: string | null }
export interface AutoAccount { id: string; name: string; type: string; is_active?: boolean | null }
export interface AutoProposal { captureId: string; accountId: string; accountName: string; kind: CaptureKind; source: 'HISTORY' | 'AI'; confidence: number }
export interface AutoPlan { total: number; proposals: AutoProposal[]; left: { captureId: string; reason: 'UNSURE' | 'NOT_CHECKED' | 'MAYBE_RECORDED' }[] }

/**
 * Which waiting captures still need the categoriser after the person's own history is used: one representative per
 * contact (or per capture when there is no contact to go on), the most frequent contacts first.
 */
export function needsLookup(captures: AutoCapture[], byContact: Map<string, string>, chart: AutoAccount[]): AutoCapture[] {
    const usable = (id: string | undefined) => !!id && chart.some((a) => a.id === id && a.is_active !== false);
    const groups = new Map<string, AutoCapture[]>();
    for (const c of captures) {
        if (c.status !== 'PENDING') continue;
        if (c.contactKey && usable(byContact.get(c.contactKey))) continue;
        const k = c.contactKey ?? `capture:${c.id}`;
        (groups.get(k) ?? groups.set(k, []).get(k)!).push(c);
    }
    return [...groups.values()].sort((a, b) => b.length - a.length).map((g) => g[0]);
}

/**
 * The proposal. `aiPicks` holds the categoriser's answer for each contact (or `capture:<id>`) that was looked up;
 * a contact that wasn't looked up (over the limit) is NOT_CHECKED, one it wasn't sure about is UNSURE.
 */
export function planAutoCategorize(
    captures: AutoCapture[],
    byContact: Map<string, string>,
    aiPicks: Map<string, { accountId: string; confidence: number } | null>,
    chart: AutoAccount[],
): AutoPlan {
    const accounts = new Map(chart.filter((a) => a.is_active !== false).map((a) => [a.id, a]));
    const plan: AutoPlan = { total: 0, proposals: [], left: [] };
    for (const c of captures) {
        if (c.status !== 'PENDING' && c.status !== 'MATCHED') continue;
        plan.total++;
        if (c.status === 'MATCHED') { plan.left.push({ captureId: c.id, reason: 'MAYBE_RECORDED' }); continue; }
        const dir = c.direction === 'IN' ? 'IN' : 'OUT';
        const propose = (accountId: string | undefined, source: 'HISTORY' | 'AI', confidence: number) => {
            const a = accountId ? accounts.get(accountId) : undefined;
            const kind = kindForAccount(a, dir);
            if (!a || !kind) return false;
            plan.proposals.push({ captureId: c.id, accountId: a.id, accountName: a.name, kind, source, confidence });
            return true;
        };
        if (c.contactKey && propose(byContact.get(c.contactKey), 'HISTORY', 1)) continue;
        const key = c.contactKey ?? `capture:${c.id}`;
        if (!aiPicks.has(key)) { plan.left.push({ captureId: c.id, reason: 'NOT_CHECKED' }); continue; }
        const pick = aiPicks.get(key);
        if (pick && pick.confidence >= AI_MIN_CONFIDENCE && propose(pick.accountId, 'AI', pick.confidence)) continue;
        plan.left.push({ captureId: c.id, reason: 'UNSURE' });
    }
    return plan;
}
