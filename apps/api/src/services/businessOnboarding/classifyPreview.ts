/**
 * "Classify with AI" for onboarding: runs the same classifier the Wallets page uses (decision router: memory → rules →
 * AI) on the payments, invoices and orders found in a new business's mail and chats, WITHOUT saving anything, so the
 * owner sees what it does. Confirming a category teaches the business's memory (authoritative), so the next payment
 * like it is categorised on its own.
 */
import { supabase } from '../../lib/supabase';
import { decisionRouter } from '../ai/decision.router';
import { memoryService } from '../ai/memory.service';
import { inParallel } from '../gmail.service';

export interface PreviewItem { id: string; description: string; amount: number; direction: 'in' | 'out' | null }
export interface PreviewResult { id: string; accountId: string | null; accountName: string | null; confidence: number; reasoning: string | null; method: string | null }

const INCOME_SIDE = ['INCOME', 'EQUITY', 'LIABILITY'];
const SPEND_SIDE = ['EXPENSE', 'EQUITY', 'ASSET', 'LIABILITY'];
const MAX_ITEMS = 12;

export async function classifyPreview(orgId: string, raw: unknown): Promise<PreviewResult[]> {
    const items = (Array.isArray(raw) ? raw : []).slice(0, MAX_ITEMS).map((x: any): PreviewItem => ({
        id: String(x?.id ?? ''), description: String(x?.description ?? '').slice(0, 300), amount: Number(x?.amount) || 0,
        direction: x?.direction === 'in' || x?.direction === 'out' ? x.direction : null,
    })).filter((x) => x.id && x.description.trim());
    if (!items.length) return [];

    const { data: accounts } = await supabase.from('accounts').select('*').eq('organization_id', orgId).eq('is_active', true);
    const all = (accounts ?? []) as any[];
    const byCode = new Map(all.map((a) => [String(a.code ?? '').toLowerCase(), a]));
    const side = (dir: PreviewItem['direction']) => (dir ? all.filter((a) => (dir === 'in' ? INCOME_SIDE : SPEND_SIDE).includes(a.type)) : all);

    const none = (id: string): PreviewResult => ({ id, accountId: null, accountName: null, confidence: 0, reasoning: null, method: null });
    const attempt = async (it: PreviewItem, pool: any[]): Promise<PreviewResult | null> => {
        try {
            const d = await decisionRouter.classify(pool, { description: it.description, amount: it.amount }, orgId);
            const acc = d.account_code ? byCode.get(String(d.account_code).toLowerCase()) : null;
            if (!acc) return null;
            return { id: it.id, accountId: acc.id, accountName: acc.name, confidence: Number(d.confidence) || 0, reasoning: d.reasoning ?? null, method: d.decision_path ?? null };
        } catch (e: any) {
            console.warn('[ClassifyPreview]', e?.message);
            return null;
        }
    };

    // Two at a time (many parallel model calls get rate-limited and come back empty); an empty answer is retried once,
    // the second time against the whole chart in case the money-in/money-out side held nothing suitable.
    const out: PreviewResult[] = [];
    await inParallel(items, 2, async (it) => {
        const r = (await attempt(it, side(it.direction))) ?? (await attempt(it, all)) ?? none(it.id);
        out.push(r);
    });
    return items.map((it) => out.find((r) => r.id === it.id) ?? none(it.id));
}

/** The owner confirmed these categories: remember them for this business (only its own accounts). */
export async function confirmCategories(orgId: string, raw: unknown): Promise<number> {
    const items = (Array.isArray(raw) ? raw : []).slice(0, 50)
        .map((x: any) => ({ description: String(x?.description ?? '').slice(0, 300), accountId: String(x?.accountId ?? '') }))
        .filter((x) => x.description.trim() && x.accountId);
    if (!items.length) return 0;
    const { data: own } = await supabase.from('accounts').select('id').eq('organization_id', orgId).in('id', [...new Set(items.map((i) => i.accountId))]);
    const ok = new Set((own ?? []).map((a: any) => a.id));
    const mine = items.filter((i) => ok.has(i.accountId));
    await Promise.all(mine.map((i) => memoryService.learn({ organizationId: orgId, description: i.description, accountId: i.accountId, authoritative: true, source: 'onboarding' })));
    return mine.length;
}
