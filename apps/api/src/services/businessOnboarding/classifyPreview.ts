/**
 * "Classify with AI" for onboarding: runs the same classifier the Wallets page uses (decision router: memory → rules →
 * AI) on the payments, invoices and orders found in a new business's mail and chats, WITHOUT saving anything, so the
 * owner sees what it does. Confirming a category teaches the business's memory (authoritative), so the next payment
 * like it is categorised on its own.
 */
import { supabase } from '../../lib/supabase';
import { decisionRouter } from '../ai/decision.router';
import { memoryService } from '../ai/memory.service';
import { ensureChartOfAccounts } from './ensureChart';
import { resolveItems, tidyItems, type PreviewResult } from './classifyPreviewCore';

export type { PreviewItem, PreviewResult } from './classifyPreviewCore';

export async function classifyPreview(orgId: string, raw: unknown): Promise<PreviewResult[]> {
    const items = tidyItems(raw);
    if (!items.length) return [];
    await ensureChartOfAccounts(orgId);
    const { data: accounts } = await supabase.from('accounts').select('*').eq('organization_id', orgId).eq('is_active', true);
    return resolveItems(
        items,
        (accounts ?? []) as any[],
        (pool, it) => decisionRouter.classify(pool, { description: it.description, amount: it.amount }, orgId),
        (msg) => console.warn(`[ClassifyPreview] org ${orgId}: ${msg}`),
    );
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
