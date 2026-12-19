import { supabase } from '../lib/supabase';
import { broadcastInvalidate } from '../lib/realtimeBroadcast';
import { LencoService } from './lenco.service';
import { RequisitionMessageService } from './requisition_message.service';
import { ledgerService } from './ledger.service';
import { alignReferenceCounter, isReferenceCollision } from './referenceCounters';
import { withTiming } from '../utils/analytics';
import { emailService } from './email.service';
import { pushService } from './push.service';
import { recordUsage } from './usage.service';
import { trackFlow, trackPayoutCompleted } from '../lib/moneyFlowTracking';

// Fire-and-forget: never let a notification failure affect the ledger write.
const notifyInflowAsync = (organizationId: string, entry: any) => {
    emailService.notifyWalletInflow(organizationId, entry)
        .catch(err => console.error(`[Cashbook] Inflow notification failed for entry ${entry?.id}:`, err?.message));
    pushService.notifyWalletInflow(organizationId, entry)
        .catch(err => console.error(`[Cashbook] Inflow push failed for entry ${entry?.id}:`, err?.message));
};

// GL posting: a posting error never fails the cash write itself, but the posting is AWAITED by callers.
// It used to be fire-and-forget; on a serverless host a background task can be frozen once the response is
// sent, which left entries missing from the ledger (and Reports out of step with the wallets). The returned
// promise never rejects. withTiming re-throws unchanged and is caught below — instrumentation only observes.
const postJournalAsync = (cashbookEntryId: string, organizationId: string): Promise<void> => {
    return withTiming(
        'accounting_journal_post',
        { feature: 'accounting_journal_post', workflow_id: cashbookEntryId, organization_id: organizationId, user_id: 'system', source_type: 'CASHBOOK' },
        () => ledgerService.repostForCashbookEntry(cashbookEntryId)
    ).then(() => undefined, err => console.error(`[Ledger] async repost failed for entry ${cashbookEntryId}:`, err?.message));
};
const postJournalForRequisitionAsync = (requisitionId: string, organizationId: string): Promise<void> => {
    return withTiming(
        'accounting_journal_post',
        { feature: 'accounting_journal_post', workflow_id: requisitionId, organization_id: organizationId, user_id: 'system', source_type: 'REQUISITION' },
        () => ledgerService.repostForRequisition(requisitionId)
    ).then(() => undefined, err => console.error(`[Ledger] async repost failed for requisition ${requisitionId}:`, err?.message));
};

// Loaded lazily: moneyWisePay.service uses this module, so a top-level import would be circular.
const creditMoneyWisePayRecipient = async (requisitionId: string): Promise<void> => {
    try {
        const { moneyWisePayService } = await import('./moneyWisePay.service');
        await moneyWisePayService.creditRecipient(requisitionId);
    } catch (err: any) {
        console.error(`[MoneyWise Pay] could not credit the recipient for ${requisitionId} (will retry on the next confirmation check):`, err?.message);
    }
};

export interface CashbookEntry {
    id?: string;
    voucher_id?: string;
    date: string;
    description: string;
    debit: number;
    credit: number;
    balance_after: number;
    entry_type: 'DISBURSEMENT' | 'RETURN' | 'ADJUSTMENT' | 'OPENING_BALANCE' | 'CLOSING_BALANCE' | 'INFLOW' | 'EXPENSE';
    requisition_id?: string;
    requisitions?: {
        department?: string;
        [key: string]: any; // Allow other requisition fields
    };
    created_by?: string;
    status?: 'PENDING' | 'COMPLETED' | 'DISBURSED' | 'UNACCOUNTED';
    account_type?: string;
    organization_id?: string;
    reference_number?: string;
    account_id?: string;
    qb_sync_status?: 'PENDING' | 'SUCCESS' | 'FAILED' | 'SKIPPED';
    qb_sync_error?: string;
    qb_sync_at?: string;
    qb_expense_id?: string;
    qb_deposit_id?: string;
    wallet_id?: string;
    external_reference?: string | null;
    sender_name?: string | null;
    sender_phone?: string | null;
    mf_payment_channel?: string;
}

export const cashbookService = {
    /**
     * Get the current cash balance
     */
    async getCurrentBalance(organizationId: string, accountType: string = 'CASH', walletId?: string): Promise<number> {
        if (accountType === 'MONEYWISE_WALLET' && !walletId) {
            const { data: wallets, error: walletsError } = await supabase
                .from('organization_wallets')
                .select('id')
                .eq('organization_id', organizationId);
            
            if (walletsError || !wallets || wallets.length === 0) return 0;
            
            let totalBalance = 0;
            for (const wallet of wallets) {
                const balance = await this.getCurrentBalance(organizationId, 'MONEYWISE_WALLET', wallet.id);
                totalBalance += balance;
            }
            return totalBalance;
        }

        let query = supabase
            .from('cashbook_entries')
            .select('balance_after')
            .eq('organization_id', organizationId)
            .eq('account_type', accountType)
            .neq('status', 'PENDING');

        if (walletId) {
            query = query.eq('wallet_id', walletId);
        } else if (accountType === 'MONEYWISE_WALLET') {
            query = query.is('wallet_id', null);
        }

        // Two entries can share a time (messages only state the minute). recalculate_cashbook_balances runs the balance in
        // date, created_at, id order, so the last row must be picked the same way or a wallet shows a mid-way balance.
        const { data, error } = await query
            .order('date', { ascending: false })
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .limit(1)
            .maybeSingle();

        if (error || !data) return 0;
        return parseFloat(data.balance_after || '0');
    },

    async recalculateBalancesFrom(organizationId: string, targetDate: string, targetCreatedAt: string, accountType: string = 'CASH', walletId?: string) {
        console.log(`[Ledger] Recalculating balances for Org ${organizationId.slice(0, 8)}, Account ${accountType}${walletId ? `, Wallet ${walletId.slice(0, 8)}` : ''} from ${targetDate} ${targetCreatedAt.slice(11, 19)} using RPC`);

        try {
            const { error } = await supabase.rpc('recalculate_cashbook_balances', {
                p_organization_id: organizationId,
                p_target_date: targetDate,
                p_target_created_at: targetCreatedAt,
                p_account_type: accountType,
                p_wallet_id: walletId || null
            });

            if (error) {
                // One retry: a transient failure here silently leaves balance_after stale (the displayed wallet balance).
                await new Promise(r => setTimeout(r, 250));
                const retry = await supabase.rpc('recalculate_cashbook_balances', {
                    p_organization_id: organizationId, p_target_date: targetDate, p_target_created_at: targetCreatedAt,
                    p_account_type: accountType, p_wallet_id: walletId || null
                });
                if (retry.error) {
                    console.error(`[Ledger] RPC Error recalculating balances (after retry) — the Ledger Guardian will rebuild this wallet:`, retry.error);
                    throw retry.error;
                }
            }
            console.log(`[Ledger] Finished recalculating via RPC.`);
        } catch (err: any) {
            console.error(`[Ledger] Failed to recalculate balances:`, err.message);
        }
    },

    /**
     * Create a cashbook entry (disbursement, return, inflow, adjustment, or balance)
     */
    async createEntry(organizationId: string, entryWithOpts: Omit<CashbookEntry, 'id' | 'balance_after'> & { skip_inflow_notification?: boolean }): Promise<CashbookEntry> {
        const { skip_inflow_notification, ...entry } = entryWithOpts as any;
        const accountType = entry.account_type || 'CASH';
        const walletId = (entry as any).wallet_id || null;
        let refNum = (entry as any).reference_number || null;

        // Auto-generate reference for certain types if not provided
        if (!refNum && ['INFLOW', 'RETURN', 'ADJUSTMENT'].includes(entry.entry_type)) {
            let prefix = entry.entry_type === 'INFLOW' ? 'CR' :
                          entry.entry_type === 'RETURN' ? 'RT' : 'ADJ';

            if (entry.entry_type === 'INFLOW' && entry.description &&
                (entry.description.startsWith('Sale:') || entry.description.startsWith('Revenue:'))) {
                prefix = 'REC';
            }

            const { data } = await supabase.rpc('generate_sequential_reference', {
                p_org_id: organizationId,
                p_entity_type: entry.entry_type,
                p_prefix: prefix
            });
            refNum = data;
        }

        // 1. Insert the entry first (we'll fix balance in a moment).
        // If the caller supplies a `transaction_at` (e.g. the actual Lenco
        // transfer timestamp), use it as `created_at` so same-day entries
        // from different Lenco transactions get distinct, accurate timestamps
        // and the recalculate RPC's (date, created_at) sort is deterministic.
        const transactionAt = (entry as any).transaction_at;
        const insertPayload: any = {
            ...entry,
            organization_id: organizationId,
            account_type: accountType,
            wallet_id: walletId,
            reference_number: refNum,
            balance_after: 0
        };
        if (transactionAt) {
            insertPayload.created_at = transactionAt;
        }
        // Remove the helper field — it's not a real DB column
        delete insertPayload.transaction_at;

        let { data, error } = await supabase
            .from('cashbook_entries')
            .insert(insertPayload)
            .select()
            .single();

        // A generated reference (CR-/ADJ-/RT-…) can collide when the counter has fallen behind the numbers already
        // issued (it did after the 2026-09-18 cutover: Kids Paradise inflows were rejected for 13 days). Heal the counter
        // and retry with a fresh number instead of failing — but never when the CALLER chose the reference.
        const callerChoseRef = !!(entryWithOpts as any).reference_number;
        for (let attempt = 0; error && !callerChoseRef && refNum && isReferenceCollision(error) && attempt < 2; attempt++) {
            try {
                const entityType = entry.entry_type === 'INFLOW' ? 'INFLOW' : entry.entry_type === 'RETURN' ? 'RETURN' : 'ADJUSTMENT';
                await alignReferenceCounter(organizationId, entityType, new Date().getUTCFullYear());
                const prefix = refNum.split('-')[0];
                const { data: fresh } = await supabase.rpc('generate_sequential_reference', { p_org_id: organizationId, p_entity_type: entry.entry_type, p_prefix: prefix });
                if (!fresh) break;
                refNum = fresh;
                insertPayload.reference_number = refNum;
                ({ data, error } = await supabase.from('cashbook_entries').insert(insertPayload).select().single());
            } catch (healErr: any) {
                console.error('[Ledger] reference-counter self-heal failed:', healErr?.message);
                break;
            }
        }

        if (error || !data) throw new Error(`Failed to create cashbook entry: ${error?.message}`);

        // 2. Recalculate balances starting from this entry's logical position
        await this.recalculateBalancesFrom(organizationId, data.date, data.created_at, accountType, walletId);

        // 3. Fetch the updated entry
        const { data: updatedData } = await supabase
            .from('cashbook_entries')
            .select('*')
            .eq('id', data.id)
            .single();

        // 4. Post the balanced journal entry for the GL (non-blocking).
        await postJournalAsync(data.id, organizationId);

        const finalEntry = updatedData || data;

        // 5. Notify the org admin of any real (non-PENDING) inflow, unless the caller
        // is already sending a dedicated notification for this same event (e.g. the
        // "Payment Received" email for a payment-link/product-sale collection).
        if (finalEntry.entry_type === 'INFLOW' && finalEntry.status !== 'PENDING' && !skip_inflow_notification) {
            notifyInflowAsync(organizationId, finalEntry);
        }

        // 6. Nudge connected clients to refresh their cached ledger views. This
        // is the service-level hook, so it also covers writes with no HTTP
        // request behind them (background Lenco sync, public payment intents).
        void broadcastInvalidate(organizationId, [
            'cashbook-overview', 'cashbook-entries', 'cashbook-balance',
            'external-balances', 'cashbook-recent', 'inflows', 'wallets',
        ]);

        return finalEntry;
    },

    /**
     * Insert MANY ledger rows for the same account/wallet in one shot.
     *
     * createEntry runs a full balance-recalculation RPC per row. That is fine for a
     * single write but pathological for a batch: a 33-employee payroll paid 33
     * recalcs over the whole wallet history, which alone blew past the API's 30s
     * function ceiling and left the batch half-written (Twalumbu, 2026-07-30 —
     * 1 of 33 rows persisted, the other 32 payouts turned into orphan ledger
     * entries when the Lenco sync later re-imported them).
     *
     * One insert + ONE recalc at the end produces identical balances in a fraction
     * of the time. Rows must share organization/account_type/wallet_id; balances are
     * recalculated from the earliest row inserted.
     */
    async createEntriesBulk(
        organizationId: string,
        entries: Array<Omit<CashbookEntry, 'id' | 'balance_after'>>
    ): Promise<CashbookEntry[]> {
        if (entries.length === 0) return [];

        const accountType = entries[0].account_type || 'CASH';
        const walletId = (entries[0] as any).wallet_id || null;

        // Give every row its OWN created_at, strictly increasing in array order.
        //
        // A multi-row INSERT stamps them all with the same now(), and the balance
        // recalculation orders by (date, created_at) — with ties the running balance was
        // chained through the rows in an arbitrary order, so a 34-employee payroll
        // (K99,162.49 out) showed balances jumping 100,074 → 98,201 → 70,457 → … and
        // closed at K90,009 instead of K4,272 (Twalumbu, 2026-09-29). Distinct
        // timestamps make the order well-defined, and match payout order.
        const baseMs = Date.now();
        const { data, error } = await supabase
            .from('cashbook_entries')
            .insert(entries.map((e, i) => ({
                ...e,
                organization_id: organizationId,
                account_type: e.account_type || accountType,
                wallet_id: (e as any).wallet_id ?? walletId,
                created_at: new Date(baseMs + i).toISOString(),
                balance_after: 0
            })))
            .select();

        if (error) throw new Error(`Failed to create cashbook entries: ${error.message}`);

        const rows = data ?? [];
        if (rows.length === 0) return [];

        // Recalculate once, from the earliest inserted row's logical position.
        const earliest = rows.reduce((a: any, b: any) =>
            (a.date < b.date || (a.date === b.date && a.created_at <= b.created_at)) ? a : b);
        await this.recalculateBalancesFrom(organizationId, earliest.date, earliest.created_at, accountType, walletId);

        for (const row of rows) await postJournalAsync(row.id, organizationId);

        void broadcastInvalidate(organizationId, [
            'cashbook-overview', 'cashbook-entries', 'cashbook-balance',
            'external-balances', 'cashbook-recent', 'inflows', 'wallets',
        ]);

        return rows as CashbookEntry[];
    },

    /**
     * Finalize a PENDING wallet-deposit intent IN PLACE (no delete-then-recreate).
     *
     * The legacy finalize flow deleted the intent row and inserted a fresh entry; if
     * the insert failed (unique-index collision, reference RPC hiccup) the intent was
     * already destroyed and the payment vanished from the ledger until the periodic
     * sync re-logged it as a raw, unmatched inflow. Updating the existing row is
     * atomic: on any failure the intent survives as PENDING and the next webhook
     * retry / sync cycle can try again.
     *
     * Keeps the row's original created_at so its ledger position stays stable.
     */
    async finalizePendingIntent(
        organizationId: string,
        intentId: string,
        opts: {
            description: string;
            debit: number;
            externalReference: string;
            date?: string; // payment date; defaults to the intent's own date
            // Retried on a cross-org unique-index collision (the inflow reference
            // index is global); typically the bank transaction UUID.
            fallbackExternalReference?: string;
            // Skip the generic "New Inflow" notification because the caller is already
            // sending a dedicated one (e.g. the payment-link/product-sale "Payment
            // Received" email).
            skipInflowNotification?: boolean;
            // Sender identity — captured at payment time so the Inbox Inflows panel
            // can show who made the deposit without relying on description parsing.
            sender_name?: string | null;
            sender_phone?: string | null;
            // Pre-classified inflows (e.g. the Blue Opus commission sweep and
            // subscription credits, which have no human judgment call): stamp the
            // income account and status IN THE SAME UPDATE that finalizes the row,
            // so the fire-and-forget journal post below already sees a real contra
            // account instead of racing a later categorization write into Suspense.
            account_id?: string | null;
            status?: string;
        }
    ): Promise<CashbookEntry> {
        const { data: intent, error: intentError } = await supabase
            .from('cashbook_entries')
            .select('*')
            .eq('id', intentId)
            .eq('organization_id', organizationId)
            .single();

        if (intentError || !intent) {
            throw new Error(`Pending intent ${intentId} not found for finalization: ${intentError?.message || 'no row'}`);
        }

        if (intent.status !== 'PENDING') {
            // Already finalized by a concurrent webhook/sync run — idempotent success.
            return intent;
        }

        const prefix = (opts.description.startsWith('Sale:') || opts.description.startsWith('Revenue:')) ? 'REC' : 'CR';
        const { data: firstRef, error: refError } = await supabase.rpc('generate_sequential_reference', {
            p_org_id: organizationId,
            p_entity_type: 'INFLOW',
            p_prefix: prefix
        });
        if (refError) {
            throw new Error(`Failed to generate reference number for intent ${intentId}: ${refError.message}`);
        }
        let refNum: string = firstRef;

        const newDate = opts.date || intent.date;

        const applyUpdate = (externalReference: string) => supabase
            .from('cashbook_entries')
            .update({
                description: opts.description,
                debit: opts.debit,
                credit: 0,
                status: opts.status || 'COMPLETED',
                external_reference: externalReference,
                ...(opts.account_id ? { account_id: opts.account_id } : {}),
                reference_number: refNum,
                date: newDate,
                ...(opts.sender_name  != null ? { sender_name:  opts.sender_name  } : {}),
                ...(opts.sender_phone != null ? { sender_phone: opts.sender_phone } : {}),
            })
            .eq('id', intentId)
            .eq('status', 'PENDING') // guard against concurrent finalization
            .select()
            .maybeSingle();

        let usedExternalRef = opts.externalReference;
        let { data: updated, error: updateError } = await applyUpdate(usedExternalRef);

        if (updateError?.message?.includes('uniq_cashbook_inflow_per_reference')) {
            // The inflow-reference index is GLOBAL across organizations.
            const { data: winner } = await supabase
                .from('cashbook_entries')
                .select('*')
                .eq('external_reference', opts.externalReference)
                .eq('entry_type', 'INFLOW')
                .neq('id', intentId)
                .limit(1)
                .maybeSingle();

            if (winner && winner.organization_id === organizationId && winner.status !== 'PENDING') {
                // Same-org finalized entry already holds this reference (webhook raced
                // the sync): this intent is a redundant twin — remove it, return winner.
                await supabase.from('cashbook_entries').delete().eq('id', intentId).eq('status', 'PENDING');
                return winner;
            }

            if (opts.fallbackExternalReference && opts.fallbackExternalReference !== opts.externalReference) {
                // Cross-org collision (e.g. a commission-sweep credit resolving to the
                // originating org's reference): keep OUR intent, retry with a reference
                // that is unique by construction.
                usedExternalRef = opts.fallbackExternalReference;
                ({ data: updated, error: updateError } = await applyUpdate(usedExternalRef));
            }
        }

        // Same self-heal as createEntry: a generated CR-/REC- number already in use (counter behind the ledger, or —
        // Twalumbu, 31 Oct 2026 — numbers past 9999 truncated to 4 digits) must not leave a paid deposit unbooked.
        for (let attempt = 0; updateError?.message?.includes('cashbook_entries_org_reference_unique') && attempt < 2; attempt++) {
            try {
                await alignReferenceCounter(organizationId, 'INFLOW', new Date().getUTCFullYear());
                const { data: fresh } = await supabase.rpc('generate_sequential_reference', { p_org_id: organizationId, p_entity_type: 'INFLOW', p_prefix: prefix });
                if (!fresh) break;
                refNum = fresh;
                ({ data: updated, error: updateError } = await applyUpdate(usedExternalRef));
            } catch (healErr: any) {
                console.error('[Ledger] reference-counter self-heal failed:', healErr?.message);
                break;
            }
        }

        if (updateError) {
            throw new Error(`Failed to finalize intent ${intentId}: ${updateError.message}`);
        }

        if (!updated) {
            // Status guard hit: another process finalized it between our read and update.
            const { data: current } = await supabase
                .from('cashbook_entries')
                .select('*')
                .eq('id', intentId)
                .single();
            return current || intent;
        }

        // Money-flow telemetry: this is the one place every confirmed customer/user collection passes through
        // (webhook, verify-status and the sync janitor), so the time from the attempt starting (the pending
        // intent's creation) to now is recorded exactly once. Internal pre-classified credits (sweeps) are not attempts.
        if (!opts.account_id) {
            trackFlow('completed', {
                reference: opts.externalReference,
                organizationId,
                durationSeconds: Math.max(0, Math.round((Date.now() - new Date(intent.created_at).getTime()) / 100) / 10),
            });
        }

        // Recalculate from the earlier of the old/new ledger position.
        const recalcDate = newDate < intent.date ? newDate : intent.date;
        await this.recalculateBalancesFrom(
            organizationId,
            recalcDate,
            intent.created_at,
            intent.account_type || 'MONEYWISE_WALLET',
            intent.wallet_id
        );

        const { data: fresh } = await supabase
            .from('cashbook_entries')
            .select('*')
            .eq('id', intentId)
            .single();

        // The PENDING intent is now COMPLETED — post its balanced journal entry.
        await postJournalAsync(intentId, organizationId);

        if (!opts.skipInflowNotification) {
            notifyInflowAsync(organizationId, fresh || updated);
        }

        // Personal accounts have no accountant: categorise the deposit with AI right away. Awaited (but
        // time-boxed) so it isn't cut off when a serverless handler returns; business orgs are untouched.
        if (!opts.account_id) {
            try {
                // Paid from their own phone (the message is already captured)? Then it is a transfer, not money earned.
                const { autoLinkDeposit } = await import('./ownTransfer.service');
                await autoLinkDeposit(organizationId, intentId);
                const { classifyPersonalInflow, classifySavingsEntry } = await import('./inflowClassifier.service');
                // A deposit into a savings pot is deterministic (known destination) — no AI involved.
                if (await classifySavingsEntry(organizationId, fresh || updated)) {
                    console.log(`[Cashbook] Savings deposit ${intentId} classified.`);
                }
                const done = await Promise.race([
                    classifyPersonalInflow(organizationId, fresh || updated),
                    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 8000)),
                ]);
                if (done) console.log(`[Cashbook] Deposit ${intentId} auto-categorised.`);
            } catch { /* never block a deposit on categorisation */ }
        }

        // A PENDING intent just became a real inflow — refresh cached ledger views.
        void broadcastInvalidate(organizationId, [
            'cashbook-overview', 'cashbook-entries', 'cashbook-balance',
            'external-balances', 'cashbook-recent', 'inflows', 'wallets',
        ]);

        return fresh || updated;
    },

    /**
     * Log cash disbursement
     */
    async logDisbursement(
        organizationId: string,
        requisitionId: string,
        amount: number,
        cashierId: string,
        description?: string,
        accountType: string = 'CASH',
        walletId?: string,
        transactionAt?: string   // actual Lenco transfer timestamp; used as created_at
    ): Promise<CashbookEntry> {
        return this.createEntry(organizationId, {
            entry_type: 'DISBURSEMENT',
            description: description || `Cash disbursed for Requisition`,
            debit: 0,
            credit: amount,
            date: new Date().toISOString().split('T')[0],
            requisition_id: requisitionId,
            created_by: cashierId,
            status: 'DISBURSED',  // Fixed: was 'PENDING', must match duplicate guard
            account_type: accountType,
            wallet_id: walletId,
            ...(transactionAt ? { transaction_at: transactionAt } : {})
        } as any);
    },

    /**
     * Log cash return (excess)
     */
    async logReturn(
        organizationId: string,
        requisitionId: string,
        amount: number,
        userId: string,
        description?: string,
        accountType: string = 'CASH'
    ): Promise<CashbookEntry> {
        return this.createEntry(organizationId, {
            entry_type: 'RETURN',
            description: description || `Excess returned for Requisition`,
            debit: amount,
            credit: 0,
            date: new Date().toISOString().split('T')[0],
            requisition_id: requisitionId,
            created_by: userId,
            status: 'PENDING',
            account_type: accountType
        });
    },

    /**
     * Finalize the ledger for a successful Wallet disbursement (Lenco payout)
     * Handles creating the Cashbook Entry and appending the transaction fee to the requisition.
     */
    async finalizeWalletDisbursementLedger(requisitionId: string, actualFee?: number, transactionAt?: string): Promise<void> {
        // 1. Fetch disbursement record
        const { data: disbursement, error: disbError } = await supabase
            .from('disbursements')
            .select('*, requisitions(status, estimated_total, actual_total, wallet_id)')
            .eq('requisition_id', requisitionId)
            .single();

        if (disbError || !disbursement) {
            console.error(`[Ledger Finalization] Disbursement record not found for requisition ${requisitionId}`);
            return;
        }

        // Money-flow telemetry: every confirmed Lenco payout (webhook, verify, deferred poll, immediate) lands here.
        trackPayoutCompleted(disbursement);

        // Determine fee: Use actualFee if provided, else calculate estimate based on the NET amount.
        // We use the requisition's estimated_total because it represents the amount the user 
        // intended to transfer (the net amount) before fees were added.
        const netAmount = Number(disbursement.requisitions?.estimated_total || 0);
        // MoneyWise Pay is an on-us Lenco-to-Lenco transfer: nothing is deducted beyond the amount, even though
        // Lenco's transfer record reports a "fee". Never book one — whichever path (immediate, deferred poll,
        // verify, webhook) reaches this point and whatever actualFee it carries. A phantom fee here made the
        // ledger outflow differ from Lenco's debit and let the sync log the transfer a second time.
        const isOnUsTransfer = disbursement.payment_method === 'MONEYWISE_PAY' ||
            String(disbursement.external_reference || '').startsWith('MWPAY-');
        const feeToUse = isOnUsTransfer ? 0 :
                        actualFee !== undefined ? actualFee :
                        LencoService.calculatePayoutFee(netAmount, disbursement.payment_method || 'BANK');
        if (feeToUse > 0) recordUsage({ category: 'payments', kind: 'payout', provider: 'lenco', organizationId: disbursement.organization_id, cost: Number(feeToUse), currency: 'ZMW', units: netAmount, unit: 'ZMW paid out', reference: requisitionId, meta: { method: disbursement.payment_method } });

        const walletId = disbursement.requisitions?.wallet_id;

        // 2. Prevent Double Entry.
        // Match ANY non-pending wallet-disbursement row for this requisition — not just
        // status='DISBURSED'. Once Lenco confirms/syncs the transfer the row moves to
        // COMPLETED, so the old DISBURSED-only check let a re-trigger (verify-disbursement,
        // periodic Lenco sync, webhook, deferred poll, or the repair script) create a second
        // outflow for an already-disbursed requisition. Do NOT exclude voucher_id — when a
        // change deposit is confirmed, finalizeDisbursement updates THIS SAME row in place
        // (setting voucher_id on it), so filtering on voucher_id IS NULL made the guard blind
        // to the very row it exists to detect, letting the next re-trigger create a phantom
        // duplicate DISBURSEMENT entry for the requisition.
        const { data: existingLedger } = await supabase
            .from('cashbook_entries')
            .select('id')
            .eq('requisition_id', requisitionId)
            .eq('entry_type', 'DISBURSEMENT')
            .neq('status', 'PENDING')
            .limit(1);

        if (existingLedger && existingLedger.length > 0) {
            console.log(`[Ledger Finalization] Disbursement ledger entry already exists for ${requisitionId}, skipping.`);
            await creditMoneyWisePayRecipient(requisitionId); // no-op unless this was a MoneyWise Pay payment still waiting to credit its recipient
            return;
        }

        console.log(`[Ledger Finalization] Finalizing ledger for ${requisitionId} with fee ${feeToUse}...`);
        
        // A. Log Cashbook Entry
        const totalDeduction = netAmount + feeToUse;
        const mainDescription = `${disbursement.payment_method} disbursed for Requisition #${requisitionId.slice(0, 8)}`;
        
        await this.logDisbursement(
            disbursement.organization_id,
            requisitionId,
            totalDeduction,
            disbursement.cashier_id,
            mainDescription,
            'MONEYWISE_WALLET',
            walletId,
            transactionAt  // pin created_at to the actual Lenco transfer time
        );

        // 2. Prevent Double Entry (Line Items)
        const { data: existingFee } = await supabase
            .from('line_items')
            .select('id')
            .eq('requisition_id', requisitionId)
            .ilike('description', '%Withdrawal Fee%')
            .maybeSingle();

        if (!existingFee) {
            // B. Add withdrawal fee line item
            const chargesAccountId = await this.getOrCreateTransactionChargesAccount(disbursement.organization_id);
            
            await supabase.from('line_items').insert({
                requisition_id: requisitionId,
                description: `Withdrawal Fee (${disbursement.payment_method || 'Wallet'})`,
                quantity: 1,
                unit_price: feeToUse,
                estimated_amount: feeToUse,
                actual_amount: feeToUse,
                account_id: chargesAccountId
            });

            // C. Update Requisition header to include the fee
            const currentEstimated = Number(disbursement.requisitions?.estimated_total || 0);
            const currentActual = disbursement.requisitions?.actual_total ? Number(disbursement.requisitions?.actual_total) : null;
            
            await supabase.from('requisitions').update({
                estimated_total: currentEstimated + feeToUse,
                actual_total: currentActual ? currentActual + feeToUse : null
            }).eq('id', requisitionId);
        }

        console.log(`[Ledger Finalization] Ledger finalized for ${requisitionId}.`);

        // MoneyWise Pay: Lenco has confirmed the transfer, so the recipient's inflow can be booked now.
        await creditMoneyWisePayRecipient(requisitionId);

        // Re-post the GL for this requisition so the expense split reflects the fee line item.
        await postJournalForRequisitionAsync(requisitionId, disbursement.organization_id);

        // D. Trigger message repair to show DISBURSAL_SUCCESS card
        await RequisitionMessageService.repairLifecycleMessages(requisitionId).catch(err => 
            console.error(`[Ledger Finalization] Failed to repair messages for ${requisitionId}:`, err)
        );
    },

    /**
     * Books a payout sent from the business's Lipila Card Wallet once Lipila has confirmed it: one DISBURSEMENT outflow on the Card Wallet
     * account (not a MoneyWise wallet), then the same journal posting and message repair as a wallet payout. Safe to call any number of
     * times: an existing disbursement entry stops it. Lipila charges its fee on top of the amount and takes it from the wallet, so the
     * outflow is the amount plus that fee, and the fee is also booked as a transaction-charge line on the requisition.
     */
    async finalizeCardDisbursementLedger(requisitionId: string, transactionAt?: string): Promise<void> {
        const { data: disbursement } = await supabase
            .from('disbursements')
            .select('organization_id, cashier_id, payment_method, total_prepared, external_reference, recipient_bank_code, created_at, requisitions(estimated_total, actual_total)')
            .eq('requisition_id', requisitionId)
            .maybeSingle();
        if (!disbursement) { console.error(`[Card Ledger] Disbursement record not found for requisition ${requisitionId}`); return; }

        const { data: existing } = await supabase
            .from('cashbook_entries').select('id')
            .eq('requisition_id', requisitionId).eq('entry_type', 'DISBURSEMENT').neq('status', 'PENDING').limit(1);
        if (existing && existing.length > 0) return;
        trackPayoutCompleted(disbursement); // Card Wallet payout confirmed by Lipila (provider derived from its LPLPAY- reference)

        // The disbursement record holds what left the wallet: the amount plus Lipila's charge. The charge is the difference.
        const net = Number((disbursement as any).requisitions?.estimated_total || 0);
        const deduction = Number(disbursement.total_prepared || 0) || net;
        const fee = Math.max(0, Math.round((deduction - net) * 100) / 100);
        if (fee > 0) recordUsage({ category: 'payments', kind: 'payout', provider: 'lipila', organizationId: disbursement.organization_id, cost: fee, currency: 'ZMW', units: net, unit: 'ZMW paid out', reference: requisitionId, meta: { method: disbursement.payment_method } });
        await this.logDisbursement(
            disbursement.organization_id, requisitionId, deduction, disbursement.cashier_id,
            `Card Wallet payout (${disbursement.payment_method || 'MOBILE_MONEY'}) for Requisition #${requisitionId.slice(0, 8)}`,
            'LIPILA_WALLET', undefined, transactionAt,
        );

        // Lipila's charge is booked once as a transaction-charge line, the same as a Lenco withdrawal fee.
        if (fee > 0) {
            const { data: existingFee } = await supabase.from('line_items').select('id').eq('requisition_id', requisitionId).ilike('description', '%Withdrawal Fee%').maybeSingle();
            if (!existingFee) {
                const chargesAccountId = await this.getOrCreateTransactionChargesAccount(disbursement.organization_id);
                await supabase.from('line_items').insert({
                    requisition_id: requisitionId, description: 'Withdrawal Fee (Card Wallet)', quantity: 1, unit_price: fee,
                    estimated_amount: fee, actual_amount: fee, account_id: chargesAccountId,
                });
                const est = Number((disbursement as any).requisitions?.estimated_total || 0);
                const act = (disbursement as any).requisitions?.actual_total ? Number((disbursement as any).requisitions.actual_total) : null;
                await supabase.from('requisitions').update({ estimated_total: est + fee, actual_total: act ? act + fee : null }).eq('id', requisitionId);
            }
        }
        await postJournalForRequisitionAsync(requisitionId, disbursement.organization_id);
        await RequisitionMessageService.repairLifecycleMessages(requisitionId).catch(err =>
            console.error(`[Card Ledger] Failed to repair messages for ${requisitionId}:`, err));
    },

    /**
     * Log cash inflow
     */
    async logInflow(
        organizationId: string,
        data: {
            personName: string;
            purpose: string;
            contactDetails?: string;
            date?: string;
            amount: number;
            denominations?: any;
            accountType?: string;
        },
        userId: string
    ): Promise<CashbookEntry> {
        // 1. Create cashbook entry
        const entry = await this.createEntry(organizationId, {
            entry_type: 'INFLOW',
            description: `Cash Inflow: ${data.personName} - ${data.purpose}`,
            debit: data.amount,
            credit: 0,
            date: data.date || new Date().toISOString().split('T')[0],
            created_by: userId,
            account_type: data.accountType || 'CASH',
            sender_name: data.personName || null,
            sender_phone: data.contactDetails || null,
        });

        // 2. Create inflow metadata
        const { error: inflowError } = await supabase
            .from('cash_inflows')
            .insert({
                cashbook_entry_id: entry.id,
                person_name: data.personName,
                purpose: data.purpose,
                contact_details: data.contactDetails,
                denominations: data.denominations
            });

        if (inflowError) {
            console.error('Failed to create inflow metadata:', inflowError);
        }

        return entry;
    },

    /**
     * Get cashbook entries with filters
     */
    async getEntries(organizationId: string, filters: {
        startDate?: string;
        endDate?: string;
        entryType?: string;
        accountType?: string;
        walletId?: string;
        limit?: number;
    } = {}): Promise<CashbookEntry[]> {
        let query = supabase
            .from('cashbook_entries')
            .select(`
                *,
                requisitions!requisition_id (
                    id, reference_number, status, description, type, department,
                    actual_total,
                    payment_method, recipient_name, recipient_account, recipient_bank_code,
                    requestor:users!requestor_id(name),
                    line_items (
                        id, description, quantity, unit_price, estimated_amount, actual_amount, account_id,
                        employee_id, employee_name, payment_method, recipient_account, recipient_bank_code, verified_name, is_valid, error_message,
                        accounts ( id, code, name, category )
                    ),
                    disbursements (
                        id, total_prepared, actual_change_amount, confirmed_change_amount, change_submission_method, confirmed_at,
                        payment_method, recipient_account, recipient_bank_code, recipient_account_name
                    ),
                    qb_sync_status, qb_sync_error
                ),
                accounts!account_id ( id, code, name ),
                users!created_by(name)
            `)
            .eq('organization_id', organizationId)
            // A balance correction that has been emptied (or settled to zero) is not a transaction: never listed.
            .or('entry_type.neq.ADJUSTMENT,debit.gt.0,credit.gt.0')
            .order('date', { ascending: false })
            .order('created_at', { ascending: false })
            .order('id', { ascending: false });

        if (filters?.startDate) {
            query = query.gte('date', filters.startDate);
        }
        if (filters?.endDate) {
            query = query.lte('date', filters.endDate);
        }
        if (filters?.entryType) {
            query = query.eq('entry_type', filters.entryType);
        }
        if (filters?.accountType) {
            query = query.eq('account_type', filters.accountType);
        }
        if (filters?.walletId) {
            query = query.eq('wallet_id', filters.walletId);
        }
        if (filters?.limit) {
            query = query.limit(filters.limit);
        }

        const { data, error } = await query;
        if (error) throw new Error(`Failed to fetch entries: ${error.message}`);
        return data || [];
    },

    /**
     * Get cashbook summary for a date range
     */
    async getSummary(organizationId: string, startDate: string, endDate: string, accountType: string = 'CASH', walletId?: string) {
        if (accountType === 'MONEYWISE_WALLET' && !walletId) {
            const { data: wallets } = await supabase
                .from('organization_wallets')
                .select('id')
                .eq('organization_id', organizationId);
            
            let openingBalance = 0;
            let totalReceipts = 0;
            let totalPayments = 0;
            let closingBalance = 0;
            
            if (wallets && wallets.length > 0) {
                for (const wallet of wallets) {
                    const s = await this.getSummary(organizationId, startDate, endDate, 'MONEYWISE_WALLET', wallet.id);
                    openingBalance += s.openingBalance;
                    totalReceipts += s.totalReceipts;
                    totalPayments += s.totalPayments;
                    closingBalance += s.closingBalance;
                }
            }
            
            return {
                openingBalance,
                totalReceipts,
                totalPayments,
                closingBalance,
                netMovement: totalReceipts - totalPayments
            };
        }

        let summaryQuery = supabase
            .from('cashbook_entries')
            .select('debit, credit, balance_after')
            .eq('organization_id', organizationId)
            .eq('account_type', accountType)
            .gte('date', startDate)
            .lte('date', endDate);

        if (walletId) {
            summaryQuery = summaryQuery.eq('wallet_id', walletId);
        } else if (accountType === 'MONEYWISE_WALLET') {
            summaryQuery = summaryQuery.is('wallet_id', null);
        }

        const { data, error } = await summaryQuery
            .order('date', { ascending: true })
            .order('created_at', { ascending: true })
            .order('id', { ascending: true });

        if (error) throw new Error(`Failed to fetch summary: ${error.message}`);

        const openingBalance = data.length > 0 ? parseFloat(data[0].balance_after) - parseFloat(data[0].debit) + parseFloat(data[0].credit) : 0;
        const totalReceipts = data.reduce((sum: number, entry: any) => sum + parseFloat(entry.debit || '0'), 0);
        const totalPayments = data.reduce((sum: number, entry: any) => sum + parseFloat(entry.credit || '0'), 0);
        const closingBalance = data.length > 0 ? parseFloat(data[data.length - 1].balance_after) : openingBalance;

        return {
            openingBalance,
            totalReceipts,
            totalPayments,
            closingBalance,
            netMovement: totalReceipts - totalPayments
        };
    },

    /**
     * Finalize a disbursement entry once change is confirmed.
     * Updates the original disbursement amount and recalculates subsequent balances.
     */
    async finalizeDisbursement(
        organizationId: string,
        requisitionId: string,
        actualExpenditure: number,
        voucherId: string,
        discrepancy: number = 0,
        voucherNumber?: string,
        changeSubmissionMethod: string = 'CASH'
    ) {
        // 1. Find the original disbursement entry
        const { data: originalEntry, error: findError } = await supabase
            .from('cashbook_entries')
            .select('*')
            .eq('organization_id', organizationId)
            .eq('requisition_id', requisitionId)
            .eq('entry_type', 'DISBURSEMENT')
            .order('created_at', { ascending: false })
            .limit(1)
            .single();

        if (findError || !originalEntry) {
            // No DISBURSEMENT cashbook entry is linked to this requisition. This happens when the
            // ledger was rebuilt from the bank source-of-truth (Lenco reconcile), where the real
            // outflow is recorded as a raw bank expense with requisition_id = null. The money has
            // ALREADY left the wallet, so creating a brand-new DISBURSEMENT here would double-count
            // it — that was the cause of the negative-balance bug (a phantom "Net Effect" outflow).
            //
            // Never fabricate an outflow. Instead try to ADOPT the matching unlinked wallet outflow
            // (matched on the gross prepared amount) and net the change into it. If none matches,
            // leave the ledger untouched and flag for manual reconciliation.
            console.warn(`[finalizeDisbursement] No linked disbursement entry for requisition ${requisitionId}; attempting to adopt an existing unlinked outflow instead of creating one.`);

            const { data: disbursement } = await supabase
                .from('disbursements')
                .select('total_prepared')
                .eq('requisition_id', requisitionId)
                .single();

            const { data: req } = await supabase
                .from('requisitions')
                .select('wallet_id')
                .eq('id', requisitionId)
                .single();

            const walletId = req?.wallet_id || null;
            const grossDisbursed = Number(disbursement?.total_prepared || 0);

            let adoptable: any = null;
            if (walletId && grossDisbursed > 0) {
                const { data } = await supabase
                    .from('cashbook_entries')
                    .select('id, date, created_at, account_type, wallet_id')
                    .eq('organization_id', organizationId)
                    .eq('wallet_id', walletId)
                    .is('requisition_id', null)
                    .in('entry_type', ['DISBURSEMENT', 'EXPENSE'])
                    .gte('credit', grossDisbursed - 0.01)
                    .lte('credit', grossDisbursed + 0.01)
                    .order('date', { ascending: false })
                    .limit(1)
                    .maybeSingle();
                adoptable = data;
            }

            if (adoptable) {
                const newDescription = discrepancy !== 0
                    ? `Voucher ${voucherNumber || ''} (Exp: K${actualExpenditure.toFixed(2)}, Disc: K${discrepancy.toFixed(2)})`
                    : `Voucher ${voucherNumber || ''} (Actual for Req #${requisitionId.slice(0, 8)})`;

                console.warn(`[finalizeDisbursement] Adopting unlinked outflow ${adoptable.id} for requisition ${requisitionId}; netting change into it (new amount K${(actualExpenditure + discrepancy).toFixed(2)}).`);
                await supabase
                    .from('cashbook_entries')
                    .update({
                        requisition_id: requisitionId,
                        credit: actualExpenditure + discrepancy,
                        description: newDescription,
                        status: 'COMPLETED',
                        voucher_id: voucherId
                    })
                    .eq('id', adoptable.id);

                await this.recalculateBalancesFrom(organizationId, adoptable.date, adoptable.created_at, adoptable.account_type || 'CASH', adoptable.wallet_id);
                await postJournalAsync(adoptable.id, organizationId);
            } else {
                console.error(`[finalizeDisbursement] No disbursement ledger entry found for requisition ${requisitionId} and no unlinked outflow (gross K${grossDisbursed.toFixed(2)}) to adopt. Skipping ledger write to avoid double-counting — manual reconciliation required.`);
            }
            return;
        }

        const newDescription = discrepancy !== 0
            ? `Voucher ${voucherNumber || ''} (Exp: K${actualExpenditure.toFixed(2)}, Disc: K${discrepancy.toFixed(2)})`
            : `Voucher ${voucherNumber || ''} (Actual for Req #${requisitionId.slice(0, 8)})`;

        // 2. Update the original entry
        const { error: updateError } = await supabase
            .from('cashbook_entries')
            .update({
                credit: actualExpenditure + discrepancy,
                description: newDescription,
                status: 'COMPLETED',
                voucher_id: voucherId
            })
            .eq('id', originalEntry.id);

        if (updateError) throw updateError;

        // 3. Recalculate ALL subsequent entries for the specific account type and wallet
        await this.recalculateBalancesFrom(organizationId, originalEntry.date, originalEntry.created_at, originalEntry.account_type || 'CASH', originalEntry.wallet_id);

        // 4. Re-post the GL with the finalized (actual) amount.
        await postJournalAsync(originalEntry.id, organizationId);
    },

    /**
     * Update an existing disbursement amount and recalculate balances.
     * Only allowed if the entry status is still PENDING (not yet finalized/received).
     */
    async updateDisbursementAmount(
        organizationId: string,
        requisitionId: string,
        newAmount: number,
        newDenominations?: any
    ) {
        // 1. Find the PENDING disbursement entry
        const { data: entry, error: findError } = await supabase
            .from('cashbook_entries')
            .select('*')
            .eq('organization_id', organizationId)
            .eq('requisition_id', requisitionId)
            .eq('entry_type', 'DISBURSEMENT')
            .eq('status', 'PENDING')
            .order('created_at', { ascending: false })
            .limit(1)
            .single();

        if (findError || !entry) {
            throw new Error(`Active disbursement entry not found or already finalized`);
        }

        // 2. Update the entry
        const { error: updateError } = await supabase
            .from('cashbook_entries')
            .update({
                credit: newAmount,
                updated_at: new Date().toISOString()
            })
            .eq('id', entry.id);

        if (updateError) throw updateError;

        // 3. Update the disbursement record denominations and total
        const { error: disbUpdateError } = await supabase
            .from('disbursements')
            .update({
                total_prepared: newAmount,
                denominations: newDenominations
            })
            .eq('requisition_id', requisitionId);

        if (disbUpdateError) throw disbUpdateError;

        // 4. Recalculate subsequent balances
        await this.recalculateBalancesFrom(organizationId, entry.date, entry.created_at, entry.account_type || 'CASH', entry.wallet_id);

        // 5. Re-post the GL with the updated amount.
        await postJournalAsync(entry.id, organizationId);

        return entry;
    },

    /**
     * Close the cashbook for a specific date
     */
    async closeBook(
        organizationId: string,
        date: string,
        physicalCount: number,
        notes: string,
        userId: string,
        accountType: string = 'CASH',
        walletId?: string
    ) {
        // 1. Calculate system balance FOR THAT SPECIFIC DATE
        // We need the balance after all transactions on that date
        let balanceQuery = supabase
            .from('cashbook_entries')
            .select('balance_after')
            .eq('organization_id', organizationId)
            .eq('date', date)
            .eq('account_type', accountType)
            .neq('status', 'PENDING');

        if (walletId) {
            balanceQuery = balanceQuery.eq('wallet_id', walletId);
        } else if (accountType === 'MONEYWISE_WALLET') {
            balanceQuery = balanceQuery.is('wallet_id', null);
        }

        const { data: lastEntryOnDate } = await balanceQuery
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .limit(1)
            .maybeSingle();

        // If no entries on that date, get the latest overall before this date
        let systemBalanceAtEndOfDay = 0;
        if (lastEntryOnDate) {
            systemBalanceAtEndOfDay = parseFloat(lastEntryOnDate.balance_after);
        } else {
            let beforeQuery = supabase
                .from('cashbook_entries')
                .select('balance_after')
                .eq('organization_id', organizationId)
                .eq('account_type', accountType)
                .lt('date', date)
                .neq('status', 'PENDING');

            if (walletId) {
                beforeQuery = beforeQuery.eq('wallet_id', walletId);
            } else if (accountType === 'MONEYWISE_WALLET') {
                beforeQuery = beforeQuery.is('wallet_id', null);
            }

            const { data: lastEntryBefore } = await beforeQuery
                .order('date', { ascending: false })
                .order('created_at', { ascending: false })
                .order('id', { ascending: false })
                .limit(1)
                .maybeSingle();
            systemBalanceAtEndOfDay = lastEntryBefore ? parseFloat(lastEntryBefore.balance_after) : 0;
        }

        const variance = physicalCount - systemBalanceAtEndOfDay;

        // 2. If variance > 0.01, create ADJUSTMENT entry
        if (Math.abs(variance) > 0.01) {
            await this.createEntry(organizationId, {
                entry_type: 'ADJUSTMENT',
                description: `Closing Adjustment (${variance > 0 ? 'Surplus' : 'Shortage'}): ${notes}`,
                debit: variance > 0 ? variance : 0,
                credit: variance < 0 ? Math.abs(variance) : 0,
                date: date,
                created_by: userId,
                account_type: accountType,
                wallet_id: walletId
            });
        }

        // 3. Create CLOSING_BALANCE entry
        await this.createEntry(organizationId, {
            entry_type: 'CLOSING_BALANCE',
            description: `Closing Balance as at ${date}`,
            debit: 0,
            credit: 0,
            date: date,
            created_by: userId,
            account_type: accountType,
            wallet_id: walletId
        });

        // 4. Create OPENING_BALANCE entry for next day
        const nextDay = new Date(date);
        nextDay.setDate(nextDay.getDate() + 1);
        const nextDayStr = nextDay.toISOString().split('T')[0];

        // Check if opening balance for next day already exists
        let openingQuery = supabase
            .from('cashbook_entries')
            .select('id')
            .eq('organization_id', organizationId)
            .eq('date', nextDayStr)
            .eq('entry_type', 'OPENING_BALANCE')
            .eq('account_type', accountType);

        if (walletId) {
            openingQuery = openingQuery.eq('wallet_id', walletId);
        } else if (accountType === 'MONEYWISE_WALLET') {
            openingQuery = openingQuery.is('wallet_id', null);
        }

        const { data: existingOpening } = await openingQuery
            .limit(1)
            .maybeSingle();

        if (!existingOpening) {
            await this.createEntry(organizationId, {
                entry_type: 'OPENING_BALANCE',
                description: `Opening Balance`,
                debit: 0,
                credit: 0,
                date: nextDayStr,
                created_by: userId,
                account_type: accountType,
                wallet_id: walletId
            });
        }

        return { success: true, closingBalance: physicalCount };
    },

    /**
     * Updates a disbursement's confirmed change amount.
     * Used by the Lenco webhook to handle wallet-based change submissions.
     */
    async updateDisbursementForChange(
        organizationId: string,
        reqId: string,
        amount: number,
        reference: string
    ) {
        let finalReqId = reqId;
        let reqData = null;

        // If the reqId is not a full UUID (old CHG reference format had a short 8-char ID),
        // we must perform a JS-side prefix lookup because Postgres blocks `.ilike()` on UUID columns.
        if (reqId.length < 36) {
            const { data: allReqs, error: fetchError } = await supabase
                .from('requisitions')
                .select('id')
                .eq('organization_id', organizationId);

            if (fetchError || !allReqs) {
                console.error(`[Cashbook Service] Failed to fetch requisitions for shortId lookup:`, fetchError);
                return { data: null, error: fetchError || new Error('Failed to fetch requisitions') };
            }

            const matchingReq = allReqs.find(r => r.id.startsWith(reqId));
            if (matchingReq) {
                finalReqId = matchingReq.id;
                reqData = matchingReq;
            }
        } else {
            // Find the requisition by exact UUID (the new CHG reference format includes the full UUID)
            const { data: req, error: reqError } = await supabase
                .from('requisitions')
                .select('id')
                .eq('organization_id', organizationId)
                .eq('id', reqId)
                .maybeSingle();
                
            if (req) {
                 reqData = req;
            } else if (reqError) {
                 console.error(`[Cashbook Service] Requisition look-up failed for id=${reqId}:`, reqError);
                 return { data: null, error: reqError };
            }
        }

        if (!reqData) {
            console.error(`[Cashbook Service] Requisition not found for id/shortId=${reqId}`);
            return { data: null, error: new Error('Requisition not found') };
        }

        console.log(`[Cashbook Service] Updating disbursement for req ${finalReqId} with confirmedChange=${amount}`);

        // Update the disbursement for this requisition
        const { data, error } = await supabase
            .from('disbursements')
            .update({
                confirmed_change_amount: amount,
                change_external_reference: reference,
                confirmed_at: new Date().toISOString(),
                change_submission_method: 'MONEYWISE_WALLET'
            })
            .eq('requisition_id', finalReqId)
            .select();

        return { data, error };
    },

    /**
     * Finds or creates the standard "Transaction Charges" expense account for an organization.
     */
    async getOrCreateTransactionChargesAccount(organizationId: string): Promise<string> {
        // 1. Try to find the account
        const { data: existing, error } = await supabase
            .from('accounts')
            .select('id')
            .eq('organization_id', organizationId)
            // Look for common variants
            .or('name.ilike.Transaction Charges,name.ilike.Bank charges,name.ilike.Withdrawal charges')
            .limit(1)
            .maybeSingle();

        if (existing) {
            return existing.id;
        }

        // 2. Create if missing
        console.log(`[Ledger] Creating 'Transaction Charges' account for org ${organizationId}`);
        const { data: newAccount, error: createError } = await supabase
            .from('accounts')
            .insert({
                organization_id: organizationId,
                name: 'Transaction Charges',
                type: 'EXPENSE',
                code: 'QB-28', // Standardizing on the QB-28 code the user mentioned
                description: 'Automated bank and transaction fees'
            })
            .select('id')
            .single();

        if (createError) {
            console.error(`[Ledger] FAILED to create charges account for ${organizationId}:`, createError);
            // Even if it fails, the transaction will just be uncategorized (null), handled gracefully in UI.
            return '';
        }

        return newAccount.id;
    },

    /**
     * Finds or creates the standard "Wages and salaries control" liability account for an organization.
     */
    async getOrCreateWagesAndSalariesControlAccount(organizationId: string): Promise<string> {
        // 1. Try to find the account
        const { data: existing } = await supabase
            .from('accounts')
            .select('id')
            .eq('organization_id', organizationId)
            .or('name.ilike.Wages and salaries control,code.eq.QB-48')
            .limit(1)
            .maybeSingle();

        if (existing) {
            return existing.id;
        }

        // 2. Create if missing
        console.log(`[Ledger] Creating 'Wages and salaries control' account for org ${organizationId}`);
        const { data: newAccount, error: createError } = await supabase
            .from('accounts')
            .insert({
                organization_id: organizationId,
                name: 'Wages and salaries control',
                type: 'LIABILITY',
                code: 'QB-48',
                description: 'Automated wages and salaries control account'
            })
            .select('id')
            .single();

        if (createError) {
            console.error(`[Ledger] FAILED to create wages and salaries control account for ${organizationId}:`, createError);
            return '';
        }

        return newAccount.id;
    }
};
