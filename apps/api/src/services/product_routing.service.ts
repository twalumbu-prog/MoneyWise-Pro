import { supabase } from '../lib/supabase';
import { consumeVoucherForReference } from './rewards.service';
import { cashbookService } from './cashbook.service';
import { ledgerService } from './ledger.service';
import { confirmAppointment } from './appointment.service';
import { withTiming } from '../utils/analytics';
import { QuickBooksService } from './quickbooks.service';
import { settleCreditInvoiceByReference } from './customerInvoice.service';
import { notifyPaymentLinkPaid } from './paymentLinkCallback.service';
import { waitUntil } from '@vercel/functions';

/**
 * Flip a one-time payment link tied to this collection reference to PAID so it
 * auto-deactivates after the first successful payment. No-op for non-link sales.
 *
 * Returns true ONLY when this call actually performed the ACTIVE→PAID transition
 * (i.e. it owns the finalization). The webhook and the 5-min sync both run this for
 * the same reference, but the `status = ACTIVE` filter means exactly one of them
 * updates a row — callers use that boolean to fire side effects (e.g. WhatsApp
 * notifications) exactly once.
 */
export async function markPaymentLinkPaid(orgId: string, reference: string): Promise<boolean> {
    const base = { feature: 'payment_link_finalization', workflow_id: reference, organization_id: orgId, user_id: 'system' };
    try {
        // withTiming needs the inner op to throw on failure to record it as
        // _failed; this outer try/catch preserves the function's original
        // contract of never throwing to its own callers (always resolves,
        // returns false on any error).
        return await withTiming('payment_link_finalization', base, async () => {
            const { data, error } = await supabase
                .from('payment_links')
                .update({ status: 'PAID', paid_at: new Date().toISOString() })
                .eq('organization_id', orgId)
                .eq('reference', reference)
                .eq('status', 'ACTIVE')
                .select('id, items, appointment_id, amount');
            if (error) throw new Error(error.message);

            const flipped = Array.isArray(data) && data.length > 0;

            // A link that pays a booking's balance: add what was paid to the booking (never past the price).
            if (flipped) {
                for (const link of data as any[]) {
                    if (!link.appointment_id) continue;
                    const { data: appt } = await supabase.from('product_appointments').select('amount, paid_amount').eq('id', link.appointment_id).maybeSingle();
                    if (!appt || appt.paid_amount == null) continue; // already counted as paid in full
                    const next = Math.min(Number(appt.amount), Math.round((Number(appt.paid_amount) + Number(link.amount)) * 100) / 100);
                    await supabase.from('product_appointments').update({ paid_amount: next, updated_at: new Date().toISOString() }).eq('id', link.appointment_id);
                }
            }

            // For invoice-type links (have items[]), void the PENDING Accounts
            // Receivable cashbook entry that was created at invoice issuance.
            // The real INFLOW (account_type=MONEYWISE_WALLET) created by the
            // Lenco webhook is now the authoritative settled entry — the AR
            // entry would double-count if left as PENDING.
            if (flipped) {
                for (const link of data as any[]) {
                    if (!Array.isArray(link.items) || link.items.length === 0) continue;
                    const { error: voidErr } = await supabase
                        .from('cashbook_entries')
                        .update({ status: 'CANCELLED' })
                        .eq('organization_id', orgId)
                        .eq('invoice_link_id', link.id)
                        .eq('status', 'PENDING');
                    if (voidErr) {
                        console.error(`[ProductRouting] Failed to void AR entry for invoice ${link.id}:`, voidErr.message);
                    } else {
                        console.log(`[ProductRouting] AR entry voided for invoice ${link.id} (ref ${reference}).`);
                    }
                }
            }

            // Integrator callback (links created with a callback_url). Fired only by the call that performed the
            // ACTIVE->PAID flip, so it is sent once per link whichever path settled it. Detached: never delays or
            // fails settlement; notifyPaymentLinkPaid swallows its own errors.
            if (flipped) {
                const p = notifyPaymentLinkPaid(orgId, (data as any[]).map(l => l.id));
                try { waitUntil(p); } catch { /* not on Vercel: the promise still runs */ }
            }

            return flipped;
        });
    } catch (err: any) {
        console.error(`[ProductRouting] markPaymentLinkPaid error for ref ${reference}:`, err.message);
        return false;
    }
}

/**
 * Confirm any booking reservations tied to this paid collection reference:
 * flip product_bookings PENDING → CONFIRMED so their dates start blocking the
 * calendar. Idempotent (only acts on PENDING rows).
 *
 * Per-row so one collision can't fail the rest. A partial GiST exclusion
 * constraint (`product_bookings_no_overlap`, CONFIRMED-only) rejects a stay whose
 * dates were already confirmed by a concurrent payment — since the money already
 * cleared, we never throw: the row is flagged CONFLICT for the merchant to resolve.
 */
export async function confirmBookingsForReference(orgId: string, reference: string): Promise<void> {
    // Every confirmed payment passes through here (card, webhook, sync). A reward voucher held for this checkout is now used; a no-op for any
    // payment that held none.
    await consumeVoucherForReference(reference).catch((e) => console.error('[ProductRouting] voucher:', e?.message));
    try {
        // Time-slot appointments confirm through an advisory-locked RPC (capacity-aware).
        const { data: pendingAppts } = await supabase
            .from('product_appointments')
            .select('id, product_id, appointment_date, start_time')
            .eq('organization_id', orgId)
            .eq('reference', reference)
            .eq('status', 'PENDING');
        for (const a of (pendingAppts || []) as any[]) {
            try {
                const result = await confirmAppointment(a.id);
                if (result === 'CONFLICT') {
                    console.warn(
                        `[ProductRouting] APPOINTMENT CONFLICT ref ${reference}: product ${a.product_id} ` +
                        `${a.appointment_date} ${a.start_time} was already taken. Payment succeeded — flagged CONFLICT for merchant review.`
                    );
                }
            } catch (e: any) {
                console.error(`[ProductRouting] Failed to confirm appointment ${a.id} for ref ${reference}:`, e.message);
            }
        }

        const { data: pending } = await supabase
            .from('product_bookings')
            .select('id, product_id, check_in, check_out')
            .eq('organization_id', orgId)
            .eq('reference', reference)
            .eq('status', 'PENDING');
        if (!pending || pending.length === 0) return;

        const now = new Date().toISOString();
        for (const b of pending as any[]) {
            const { error } = await supabase
                .from('product_bookings')
                .update({ status: 'CONFIRMED', updated_at: now })
                .eq('id', b.id)
                .eq('status', 'PENDING');
            if (!error) continue;

            const isOverlap = error.code === '23P01' || /exclusion|no_overlap|conflicting key/i.test(error.message || '');
            if (isOverlap) {
                await supabase.from('product_bookings').update({ status: 'CONFLICT', updated_at: now }).eq('id', b.id);
                console.warn(
                    `[ProductRouting] BOOKING CONFLICT ref ${reference}: product ${b.product_id} ` +
                    `${b.check_in}..${b.check_out} was already confirmed for those dates. ` +
                    `Payment succeeded — flagged CONFLICT for merchant review.`
                );
            } else {
                console.error(`[ProductRouting] Failed to confirm booking ${b.id} for ref ${reference}:`, error.message);
            }
        }
    } catch (err: any) {
        console.error(`[ProductRouting] confirmBookingsForReference error for ref ${reference}:`, err.message);
    }
}

/**
 * Route a finalized product sale's revenue to each product's mapped destination
 * wallet and income account. The single finalized inflow is split into one cashbook
 * entry per (wallet, income_account) group: the largest group keeps the original
 * (primary) entry; the rest become sibling INFLOWs with a `::gN` reference suffix.
 * Because the GL posting engine derives each journal from a single cashbook entry's
 * own wallet_id + account_id, this split yields correct per-wallet balances and
 * per-income-account revenue postings with no change to the ledger engine.
 *
 * A group with no mapped income account leaves account_id null so the existing AI
 * sweep still classifies that slice. Idempotent: a no-op once siblings exist or when
 * there is nothing to split.
 */
export async function applyProductRevenueRouting(orgId: string, reference: string): Promise<void> {
    const base = { feature: 'revenue_routing', workflow_id: reference, organization_id: orgId, user_id: 'system' };
    try {
        // withTiming wraps the whole body: early returns below (already-split,
        // no primary entry, no sales, single unchanged group) resolve normally
        // and are recorded as _succeeded even though nothing was posted — a
        // known limitation (see plan), not fixed this pass. A genuine thrown
        // error (e.g. the repostForCashbookEntry call below) is caught by the
        // outer catch, which preserves this function's original contract of
        // never throwing to its own callers.
        return await withTiming('revenue_routing', base, async () => {
        // A payment made through a credit invoice's pay link settles the receivable — the revenue was already
        // recognised when the invoice was issued, so it must not be routed to income again.
        if (await settleCreditInvoiceByReference(orgId, reference)) return;

        // Already split on a prior run? Sibling entries carry a `::g` suffix.
        const { data: existingSiblings } = await supabase
            .from('cashbook_entries')
            .select('id')
            .eq('organization_id', orgId)
            .like('external_reference', `${reference}::g%`)
            .limit(1);
        if (existingSiblings && existingSiblings.length > 0) return;

        // The finalized primary inflow for this reference.
        const { data: entry } = await supabase
            .from('cashbook_entries')
            .select('id, wallet_id, account_id, debit, date, description, created_at, account_type, status')
            .eq('organization_id', orgId)
            .eq('external_reference', reference)
            .eq('entry_type', 'INFLOW')
            .neq('status', 'PENDING')
            .maybeSingle();
        if (!entry) return;

        const { data: sales } = await supabase
            .from('product_sales')
            .select('amount_paid, products(wallet_id, income_account_id)')
            .eq('organization_id', orgId)
            .eq('reference', reference);
        if (!sales || sales.length === 0) return;

        // Group by (destination wallet, income account). Missing wallet ⇒ the entry's
        // existing wallet; missing income account ⇒ null (AI fallback preserved).
        const defaultWallet: string | null = entry.wallet_id;
        const groups = new Map<string, { wallet_id: string | null; account_id: string | null; amount: number }>();
        for (const s of sales as any[]) {
            const w: string | null = s.products?.wallet_id || defaultWallet;
            const a: string | null = s.products?.income_account_id || null;
            const key = `${w || 'NULL'}::${a || 'NULL'}`;
            const g = groups.get(key) || { wallet_id: w, account_id: a, amount: 0 };
            g.amount += Number(s.amount_paid || 0);
            groups.set(key, g);
        }

        const groupList = [...groups.values()].sort((x, y) => y.amount - x.amount);

        // Single group that changes nothing (same wallet, no income mapping) → leave as-is.
        if (groupList.length === 1 &&
            groupList[0].account_id === null &&
            groupList[0].wallet_id === entry.wallet_id) {
            return;
        }

        const primary = groupList[0];
        const oldWallet = entry.wallet_id;
        const affectedWallets = new Set<string>();
        const entriesToRepost: string[] = [entry.id];
        if (oldWallet) affectedWallets.add(oldWallet);

        // Re-point the primary entry to the largest group.
        const primaryUpdate: any = {
            wallet_id: primary.wallet_id,
            debit: primary.amount,
            account_id: primary.account_id
        };
        // A mapped income account is deterministic → mark ACCOUNTED so the AI sweep
        // leaves it alone; otherwise keep the existing status for AI classification.
        if (primary.account_id) primaryUpdate.status = 'ACCOUNTED';
        await supabase.from('cashbook_entries').update(primaryUpdate).eq('id', entry.id);
        if (primary.wallet_id) affectedWallets.add(primary.wallet_id);

        // ACCOUNTED here only means "deterministically categorized" — it isn't posted to
        // QuickBooks yet. Fire that off now instead of leaving qb_sync_status stuck PENDING.
        if (primary.account_id) {
            QuickBooksService.autoPostInflowIfLinked(orgId, entry.id, primary.account_id, 'system-product-routing')
                .catch(err => console.error(`[ProductRouting] Auto-post to QB failed for ${entry.id}:`, err?.message));
        }

        // Sibling entries for the remaining groups.
        for (let i = 1; i < groupList.length; i++) {
            const g = groupList[i];
            const { data: refNum } = await supabase.rpc('generate_sequential_reference', {
                p_org_id: orgId,
                p_entity_type: 'INFLOW',
                p_prefix: 'REC'
            });
            const { data: sibling, error: sibErr } = await supabase
                .from('cashbook_entries')
                .insert({
                    organization_id: orgId,
                    entry_type: 'INFLOW',
                    account_type: entry.account_type || 'MONEYWISE_WALLET',
                    description: entry.description,
                    debit: g.amount,
                    credit: 0,
                    balance_after: 0,
                    date: entry.date,
                    status: g.account_id ? 'ACCOUNTED' : 'COMPLETED',
                    wallet_id: g.wallet_id,
                    account_id: g.account_id,
                    external_reference: `${reference}::g${i + 1}`,
                    reference_number: refNum
                })
                .select('id')
                .single();
            if (sibErr) {
                console.error(`[ProductRouting] Failed to create split inflow for ref ${reference}:`, sibErr.message);
                continue;
            }
            if (sibling?.id) {
                entriesToRepost.push(sibling.id);
                if (g.account_id) {
                    QuickBooksService.autoPostInflowIfLinked(orgId, sibling.id, g.account_id, 'system-product-routing')
                        .catch(err => console.error(`[ProductRouting] Auto-post to QB failed for ${sibling.id}:`, err?.message));
                }
            }
            if (g.wallet_id) affectedWallets.add(g.wallet_id);
        }

        // Recalculate running balances for every wallet touched.
        for (const w of affectedWallets) {
            await cashbookService.recalculateBalancesFrom(
                orgId,
                entry.date,
                entry.created_at,
                entry.account_type || 'MONEYWISE_WALLET',
                w
            );
        }

        // (Re)post each affected entry's GL journal (primary debit/account changed; siblings are new).
        for (const id of entriesToRepost) {
            await ledgerService.repostForCashbookEntry(id);
        }
        });
    } catch (err: any) {
        console.error(`[ProductRouting] applyProductRevenueRouting failed for ref ${reference}:`, err.message);
    }
}
