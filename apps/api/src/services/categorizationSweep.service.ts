import { supabase } from '../lib/supabase';
import { isPersonalOrganization } from '../lib/orgType';
import { decisionRouter } from './ai/decision.router';
import { ruleEngine } from './ai/rule.engine';
import { ledgerService } from './ledger.service';
import { releaseAllocationsIfNotReceivable } from './customerInvoice.service';

/**
 * The categorization sweep. Once a night it goes back over personal workspaces for ordinary income and expense entries that are
 * uncategorised or parked in a catch-all account ("Miscellaneous", "Other …"), asks the same Rule → Memory → AI stack that categorises
 * live, and then:
 *   - very confident and different from where it is  → moves it (re-posting the ledger, exactly like a manual change) and logs it
 *   - fairly confident                               → logs a suggestion for the person to accept
 *   - anything else                                  → leaves it alone
 * It never moves an entry INTO a catch-all, never touches system entries (payouts, adjustments, opening balances), invoice- or
 * debt-linked entries, and looks at each entry only once, so an undo or a dismissal is final.
 */
export const SWEEP_APPLY_AT = 0.92;
export const SWEEP_SUGGEST_AT = 0.6;
const PER_ORG_LIMIT = 150;

const CATCH_ALL = /\b(misc|miscellaneous|other|sundry|uncategori[sz]ed|general)\b/i;
const SKIP_DESC = [/^PENDING_INTENT:/i, /^Split payment/i, /^Platform fee/i, /^MoneyWise platform fee/i];
const clean = (d: string) => String(d || '').split(' | Ref:')[0].replace(/^[\p{Extended_Pictographic}\s]+/u, '').trim();

export interface SweepStats {
    orgs: number; looked: number; moved: number; suggested: number; skipped: number; errors: number; dryRun: boolean;
    samples: { org: string; text: string; from: string; to: string; confidence: number; action: string }[];
}

async function sweepOrg(org: { id: string; name: string }, deadline: number, dryRun: boolean, stats: SweepStats) {
    const { data: accounts } = await supabase.from('accounts').select('id, code, name, type, description').eq('organization_id', org.id).eq('is_active', true).in('type', ['EXPENSE', 'INCOME']);
    if (!accounts || accounts.length === 0) return;
    const byId = new Map<string, any>(accounts.map((a: any) => [a.id, a]));
    const weakIds = new Set<string>(accounts.filter((a: any) => CATCH_ALL.test(String(a.name))).map((a: any) => a.id));

    const { data: entries } = await supabase.from('cashbook_entries')
        .select('id, description, debit, credit, entry_type, account_id, status, debt_id, invoice_link_id, requisition_id')
        .eq('organization_id', org.id)
        .in('entry_type', ['EXPENSE', 'INFLOW'])
        .in('status', ['COMPLETED', 'ACCOUNTED'])
        .order('created_at', { ascending: false })
        .limit(2000);
    if (!entries) return;

    const candidates = entries.filter((e: any) =>
        (!e.account_id || weakIds.has(e.account_id)) && !e.debt_id && !e.invoice_link_id && !e.requisition_id &&
        String(e.description || '').trim() && !SKIP_DESC.some((p) => p.test(String(e.description))));
    if (candidates.length === 0) return;

    // Entries the sweep (or the person's answer to it) has already dealt with are never looked at again.
    const { data: seen } = await supabase.from('categorization_sweep_log').select('entry_id').in('entry_id', candidates.map((e: any) => e.id));
    const seenIds = new Set((seen ?? []).map((r: any) => r.entry_id));
    const todo = candidates.filter((e: any) => !seenIds.has(e.id)).slice(0, PER_ORG_LIMIT);

    for (const e of todo) {
        if (Date.now() > deadline) return;
        stats.looked++;
        const inflow = e.entry_type === 'INFLOW';
        const pool = accounts.filter((a: any) => a.type === (inflow ? 'INCOME' : 'EXPENSE') && !weakIds.has(a.id));
        if (pool.length === 0) { stats.skipped++; continue; }
        try {
            const amount = Number(e.debit) > 0 ? Number(e.debit) : Number(e.credit);
            const d = await decisionRouter.classify(pool, { description: clean(e.description), amount }, org.id);
            const target: any = d.account_code ? pool.find((a: any) => String(a.code || '').toLowerCase() === String(d.account_code).toLowerCase()) : null;
            if (!target || target.id === e.account_id) { stats.skipped++; continue; }
            const from = e.account_id ? byId.get(e.account_id)?.name ?? '—' : 'Uncategorised';
            const apply = d.confidence >= SWEEP_APPLY_AT && !d.requires_review;
            const suggest = !apply && d.confidence >= SWEEP_SUGGEST_AT;
            if (!apply && !suggest) { stats.skipped++; continue; }
            if (stats.samples.length < 40) stats.samples.push({ org: org.name, text: clean(e.description).slice(0, 60), from, to: target.name, confidence: Math.round(d.confidence * 100) / 100, action: apply ? 'MOVE' : 'SUGGEST' });
            if (dryRun) { if (apply) stats.moved++; else stats.suggested++; continue; }

            // Log first: the unique index on entry_id means a second sweep (or a retry) can never act twice on the same entry.
            const { error: logErr } = await supabase.from('categorization_sweep_log').insert({
                organization_id: org.id, entry_id: e.id, from_account_id: e.account_id ?? null, to_account_id: target.id,
                confidence: d.confidence, method: d.decision_path, reasoning: String(d.reasoning || '').slice(0, 300), status: apply ? 'APPLIED' : 'REVIEW',
            });
            if (logErr) { stats.skipped++; continue; }
            if (apply) {
                const { error } = await supabase.from('cashbook_entries').update({ account_id: target.id }).eq('id', e.id).eq('organization_id', org.id);
                if (error) { await supabase.from('categorization_sweep_log').delete().eq('entry_id', e.id); stats.errors++; continue; }
                await releaseAllocationsIfNotReceivable(org.id, e.id, target.id).catch(() => undefined);
                await ledgerService.repostForCashbookEntry(e.id).catch(() => undefined);
                stats.moved++;
            } else stats.suggested++;
        } catch (err: any) {
            stats.errors++;
            console.error(`[CategorizationSweep] ${org.name}:`, err?.message);
        }
    }
}

export async function runCategorizationSweep(opts: { budgetMs?: number; dryRun?: boolean; orgIds?: string[] } = {}): Promise<SweepStats> {
    const deadline = Date.now() + (opts.budgetMs ?? 45_000);
    const stats: SweepStats = { orgs: 0, looked: 0, moved: 0, suggested: 0, skipped: 0, errors: 0, dryRun: !!opts.dryRun, samples: [] };
    await ruleEngine.loadRules();
    let q = supabase.from('organizations').select('id, name').order('name');
    if (opts.orgIds?.length) q = q.in('id', opts.orgIds);
    const { data: orgs } = await q;
    for (const org of orgs ?? []) {
        if (Date.now() > deadline) break;
        if (!(await isPersonalOrganization(org.id))) continue;
        stats.orgs++;
        await sweepOrg(org as any, deadline, !!opts.dryRun, stats);
    }
    return stats;
}

/** Undo a move: puts the entry back where it was, and marks it so the sweep never touches it again. Only if nobody has changed it since. */
export async function revertSweepMove(organizationId: string, logId: string) {
    const { data: row } = await supabase.from('categorization_sweep_log').select('*').eq('id', logId).eq('organization_id', organizationId).maybeSingle();
    if (!row || row.status !== 'APPLIED') return { ok: false, reason: 'Nothing to undo' };
    const { data: entry } = await supabase.from('cashbook_entries').select('account_id').eq('id', row.entry_id).eq('organization_id', organizationId).maybeSingle();
    if (entry?.account_id === row.to_account_id) {
        await supabase.from('cashbook_entries').update({ account_id: row.from_account_id ?? null }).eq('id', row.entry_id).eq('organization_id', organizationId);
        await ledgerService.repostForCashbookEntry(row.entry_id).catch(() => undefined);
    }
    await supabase.from('categorization_sweep_log').update({ status: 'REVERTED', resolved_at: new Date().toISOString() }).eq('id', logId);
    return { ok: true };
}

/** Accept a suggestion: moves the entry, like a manual change. */
export async function acceptSweepSuggestion(organizationId: string, logId: string) {
    const { data: row } = await supabase.from('categorization_sweep_log').select('*').eq('id', logId).eq('organization_id', organizationId).maybeSingle();
    if (!row || row.status !== 'REVIEW') return { ok: false, reason: 'Nothing to accept' };
    await supabase.from('cashbook_entries').update({ account_id: row.to_account_id }).eq('id', row.entry_id).eq('organization_id', organizationId);
    await releaseAllocationsIfNotReceivable(organizationId, row.entry_id, row.to_account_id).catch(() => undefined);
    await ledgerService.repostForCashbookEntry(row.entry_id).catch(() => undefined);
    await supabase.from('categorization_sweep_log').update({ status: 'ACCEPTED', resolved_at: new Date().toISOString() }).eq('id', logId);
    return { ok: true };
}

export async function dismissSweepSuggestion(organizationId: string, logId: string) {
    await supabase.from('categorization_sweep_log').update({ status: 'DISMISSED', resolved_at: new Date().toISOString() }).eq('id', logId).eq('organization_id', organizationId).eq('status', 'REVIEW');
    return { ok: true };
}

/** What the person sees: suggestions waiting, and recent automatic moves. */
export async function sweepReview(organizationId: string) {
    const { data } = await supabase.from('categorization_sweep_log').select('id, entry_id, from_account_id, to_account_id, confidence, status, swept_at')
        .eq('organization_id', organizationId).in('status', ['REVIEW', 'APPLIED']).order('swept_at', { ascending: false }).limit(60);
    const rows = data ?? [];
    const accIds = [...new Set(rows.flatMap((r: any) => [r.from_account_id, r.to_account_id]).filter(Boolean))];
    const entryIds = rows.map((r: any) => r.entry_id);
    const [{ data: accs }, { data: ents }] = await Promise.all([
        accIds.length ? supabase.from('accounts').select('id, name').in('id', accIds) : Promise.resolve({ data: [] as any[] }),
        entryIds.length ? supabase.from('cashbook_entries').select('id, description, date, debit, credit, entry_type').in('id', entryIds) : Promise.resolve({ data: [] as any[] }),
    ]);
    const an = new Map<string, string>((accs ?? []).map((a: any) => [a.id, a.name]));
    const en = new Map<string, any>((ents ?? []).map((e: any) => [e.id, e]));
    return rows.map((r: any) => {
        const e = en.get(r.entry_id) ?? {};
        return {
            id: r.id as string, status: r.status as 'REVIEW' | 'APPLIED', sweptAt: r.swept_at as string, confidence: Number(r.confidence) || null,
            description: String(e.description ?? '').split(' | Ref:')[0], date: (e.date ?? null) as string | null,
            amount: Number(e.debit) > 0 ? Number(e.debit) : Number(e.credit) || 0, direction: (e.entry_type === 'INFLOW' ? 'IN' : 'OUT') as 'IN' | 'OUT',
            from: r.from_account_id ? an.get(r.from_account_id) ?? null : null, to: an.get(r.to_account_id) ?? null,
        };
    });
}
