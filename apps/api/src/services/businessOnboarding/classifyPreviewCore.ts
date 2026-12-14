/**
 * The pure part of "Classify with AI" in onboarding: tidy the items, then resolve each one against a classifier that is
 * passed in (so it can be tested without a database or a model). Kept free of imports that need the environment.
 */
export interface PreviewItem { id: string; description: string; amount: number; direction: 'in' | 'out' | null }
export interface PreviewResult { id: string; accountId: string | null; accountName: string | null; confidence: number; reasoning: string | null; method: string | null }
export type Classifier = (pool: any[], item: PreviewItem) => Promise<{ account_code?: string | null; confidence?: number; reasoning?: string | null; decision_path?: string | null }>;

export const INCOME_SIDE = ['INCOME', 'EQUITY', 'LIABILITY'];
export const SPEND_SIDE = ['EXPENSE', 'EQUITY', 'ASSET', 'LIABILITY'];
export const MAX_ITEMS = 12;
const AT_A_TIME = 2;

export function tidyItems(raw: unknown): PreviewItem[] {
    return (Array.isArray(raw) ? raw : []).slice(0, MAX_ITEMS).map((x: any): PreviewItem => ({
        id: String(x?.id ?? ''), description: String(x?.description ?? '').slice(0, 300), amount: Number(x?.amount) || 0,
        direction: x?.direction === 'in' || x?.direction === 'out' ? x.direction : null,
    })).filter((x) => x.id && x.description.trim());
}

async function inBatches<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) await fn(items[next++]); }));
}

/**
 * Two at a time (many parallel model calls get rate-limited and come back empty). An empty answer is retried once, the
 * second time against the whole chart in case the money-in / money-out side held nothing suitable. An item that still
 * has no answer comes back with the reason, never silently blank. Results keep the order of `items`.
 */
export async function resolveItems(items: PreviewItem[], all: any[], classify: Classifier, log: (msg: string) => void = () => undefined): Promise<PreviewResult[]> {
    const byCode = new Map(all.map((a) => [String(a.code ?? '').toLowerCase(), a]));
    const side = (dir: PreviewItem['direction']) => (dir ? all.filter((a) => (dir === 'in' ? INCOME_SIDE : SPEND_SIDE).includes(a.type)) : all);
    const none = (id: string, why: string | null = null): PreviewResult => ({ id, accountId: null, accountName: null, confidence: 0, reasoning: why, method: null });
    const why = new Map<string, string>();

    const attempt = async (it: PreviewItem, pool: any[]): Promise<PreviewResult | null> => {
        try {
            const d = await classify(pool, it);
            const acc = d.account_code ? byCode.get(String(d.account_code).toLowerCase()) : null;
            if (!acc) { why.set(it.id, d.account_code ? 'The AI picked a category that is not in this chart of accounts.' : 'The AI had no confident match.'); return null; }
            return { id: it.id, accountId: acc.id, accountName: acc.name, confidence: Number(d.confidence) || 0, reasoning: d.reasoning ?? null, method: d.decision_path ?? null };
        } catch (e: any) {
            log(`model call failed: ${e?.message}`);
            why.set(it.id, 'The AI service did not answer in time.');
            return null;
        }
    };

    const out = new Map<string, PreviewResult>();
    await inBatches(items, AT_A_TIME, async (it) => {
        const r = (await attempt(it, side(it.direction))) ?? (await attempt(it, all)) ?? none(it.id, why.get(it.id) ?? null);
        if (!r.accountId) log(`item ${it.id} unresolved: ${r.reasoning}`);
        out.set(it.id, r);
    });
    return items.map((it) => out.get(it.id) ?? none(it.id));
}
