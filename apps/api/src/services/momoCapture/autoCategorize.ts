/**
 * Auto-categorise: for someone with a long list of captured messages waiting, file the ones MoneyWise is sure about in
 * one go, and group the rest by who they were with so each person needs one tap, not one per message. Nothing here
 * books anything: it only proposes; the person checks the proposal and the app books each through the normal confirm.
 *
 * Sure means, in this order:
 *   - HISTORY: the person filed a transaction with this same contact before, and that category is still in use.
 *   - AI: the workspace's categoriser (memory, rules, then AI) is at least AI_MIN_CONFIDENCE sure.
 *   - BUSINESS: money paid to a business (a merchant payment, a bill, bundles, airtime, a company): an Expense, whatever
 *     the exact category. It carries the categoriser's pick when that is at least BUSINESS_CATEGORY_CONFIDENCE sure;
 *     otherwise the server files it under the person's usual category or a general one.
 * Loans are never proposed (they need the person to say so), and nor is anything that may already be in the books
 * (MATCHED). Pure: no database here.
 */
import { kindForAccount, type CaptureKind } from './captureKinds';
import { isCashWithdrawal } from './parser';

export const AI_MIN_CONFIDENCE = 0.85;
export const BUSINESS_CATEGORY_CONFIDENCE = 0.7;
/** At most this many different contacts are sent to the categoriser in one go, so the request finishes in time. */
export const MAX_AI_LOOKUPS = 30;

export interface AutoCapture { id: string; direction: string; counterparty: string | null; amount: number | string; status: string; contactKey: string | null; raw_text?: string | null }
export interface AutoAccount { id: string; name: string; type: string; is_active?: boolean | null }
export interface AutoProposal { captureId: string; accountId: string | null; accountName: string | null; kind: CaptureKind; source: 'HISTORY' | 'AI' | 'BUSINESS'; confidence: number }
export interface AutoPlan { total: number; proposals: AutoProposal[]; left: { captureId: string; reason: 'UNSURE' | 'NOT_CHECKED' | 'MAYBE_RECORDED' }[] }

const BUSINESS_WORDS = /\b(ltd|limited|plc|zesco|bundles?|airtime|data|payment|pay|shop|store|stores|mart|supermarket|pharmacy|restaurant|lodge|hotel|school|college|university|church|enterprises?|investments?|services|solutions|company|co\b|zambia|netflix|dstv|gotv|topstar|multichoice|shoprite|pick ?n ?pay|spar|hungry lion|puma|total|engen|rubis)\b/i;

/** Money paid to a business rather than sent to a person: a merchant payment ("Payment of …", "Paid to …") or a company name. */
export function isBusinessPayment(c: Pick<AutoCapture, 'direction' | 'counterparty' | 'raw_text'>): boolean {
    if (c.direction !== 'OUT') return false;
    const raw = String(c.raw_text ?? '').trim();
    if (/^(payment of|paid to|you have paid|bill payment|airtime|bundle)/i.test(raw)) return true;
    const who = String(c.counterparty ?? '').replace(/\+?\d[\d ]{5,}/g, ' ').trim();
    return BUSINESS_WORDS.test(who);
}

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
        // Cash taken out is not spending: the person says what the cash was for when they confirm it.
        if (isCashWithdrawal(c.raw_text, c.direction)) { plan.left.push({ captureId: c.id, reason: 'UNSURE' }); continue; }
        const dir = c.direction === 'IN' ? 'IN' : 'OUT';
        const fit = (accountId: string | undefined | null) => {
            const a = accountId ? accounts.get(accountId) : undefined;
            const kind = kindForAccount(a, dir);
            return a && kind ? { a, kind } : null;
        };
        const add = (f: { a: AutoAccount; kind: CaptureKind }, source: AutoProposal['source'], confidence: number) =>
            plan.proposals.push({ captureId: c.id, accountId: f.a.id, accountName: f.a.name, kind: f.kind, source, confidence });

        const past = c.contactKey ? fit(byContact.get(c.contactKey)) : null;
        if (past) { add(past, 'HISTORY', 1); continue; }
        const key = c.contactKey ?? `capture:${c.id}`;
        const pick = aiPicks.get(key) ?? null;
        const ai = pick ? fit(pick.accountId) : null;
        if (ai && pick!.confidence >= AI_MIN_CONFIDENCE) { add(ai, 'AI', pick!.confidence); continue; }
        if (isBusinessPayment(c)) {
            const cat = ai && ai.kind === 'EXPENSE' && pick!.confidence >= BUSINESS_CATEGORY_CONFIDENCE ? ai : null;
            plan.proposals.push({ captureId: c.id, accountId: cat?.a.id ?? null, accountName: cat?.a.name ?? null, kind: 'EXPENSE', source: 'BUSINESS', confidence: cat ? pick!.confidence : 0.9 });
            continue;
        }
        plan.left.push({ captureId: c.id, reason: aiPicks.has(key) ? 'UNSURE' : 'NOT_CHECKED' });
    }
    return plan;
}
