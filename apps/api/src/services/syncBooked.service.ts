/**
 * syncBooked.service.ts — tells the Lenco sync, in a few queries, which transactions the ledger already holds.
 *
 * The sync used to find that out one transaction at a time (about 15 queries, ~1 s each). A full pass over 100
 * transactions no longer fitted in the function's 45 s, its marker was never written, and every later run started
 * again from the oldest one, so new money was never reached (Twalumbu, from 3 Dec 2026).
 *
 * Only a definite answer skips a transaction. A failed lookup, a pending intent or an unknown id all fall through
 * to the normal per-transaction checks.
 */
import { supabase } from '../lib/supabase';

export interface SyncRef { txnId: string; ref: string }
export interface BookedRow { external_reference: string | null; status: string | null }

const CHUNK = 50;
const chunks = <T>(list: T[]): T[][] => Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i) => list.slice(i * CHUNK, (i + 1) * CHUNK));

/** Pure decision: which transaction ids need no further work. */
export function settledTxnIds(txns: SyncRef[], rows: BookedRow[], pairedTxnIds: Set<string>): Set<string> {
    const booked = new Set<string>();
    const pending = new Set<string>();
    for (const r of rows) {
        if (!r.external_reference) continue;
        (r.status === 'PENDING' ? pending : booked).add(r.external_reference);
    }
    const settled = new Set<string>();
    for (const { txnId, ref } of txns) {
        if (!txnId) continue;
        const keys = [txnId, ref].filter(Boolean);
        if (keys.some((k) => pending.has(k))) continue; // an intent still to finalize or tidy away
        if (pairedTxnIds.has(txnId) || keys.some((k) => booked.has(k))) settled.add(txnId);
    }
    return settled;
}

export interface BookedLookup {
    settled: Set<string>;
    /** References with a sale still marked PENDING: the money is booked but the sale needs completing. */
    pendingSaleRefs: Set<string>;
}

export async function findBookedTxns(orgId: string, txns: SyncRef[]): Promise<BookedLookup> {
    const keys = [...new Set(txns.flatMap((t) => [t.txnId, t.ref]).filter(Boolean))];
    const rows: BookedRow[] = [];
    const paired = new Set<string>();
    const pendingSaleRefs = new Set<string>();
    for (const part of chunks(keys)) {
        const [ledger, markers, sales] = await Promise.all([
            supabase.from('cashbook_entries').select('external_reference, status')
                .eq('organization_id', orgId).eq('account_type', 'MONEYWISE_WALLET').in('external_reference', part),
            supabase.from('app_settings').select('key').in('key', part.map((k) => `onus_txn:${k}`)),
            supabase.from('product_sales').select('reference').eq('organization_id', orgId).eq('status', 'PENDING').in('reference', part),
        ]);
        // Without the ledger answer for every key a pending intent could be missed, so skip nothing at all.
        if (ledger.error || sales.error) {
            console.warn(`[Lenco Sync] Bulk booked-check failed (checking one by one): ${(ledger.error || sales.error)!.message}`);
            return { settled: new Set(), pendingSaleRefs };
        }
        rows.push(...((ledger.data || []) as BookedRow[]));
        for (const m of markers.data || []) paired.add(String((m as any).key).slice('onus_txn:'.length));
        for (const s of sales.data || []) pendingSaleRefs.add(String((s as any).reference));
    }
    return { settled: settledTxnIds(txns, rows, paired), pendingSaleRefs };
}
