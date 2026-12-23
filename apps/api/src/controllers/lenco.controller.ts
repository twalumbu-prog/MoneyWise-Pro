import { normalizeZambiaPhone } from '../utils/zambiaPhone';
import { resolveShortLink } from '../services/invoiceShortLink.service';
import { matchesRecordedInternalTransfer } from '../services/internalTransferMatch.service';
import { findBookedTxns } from '../services/syncBooked.service';
import { isPlatformSweepDebit, findUnclaimedMerchantRow } from '../services/ledgerGuardian/core';
import { recordSyncFailure, claimDebitBooking, releaseDebitClaim, runGuardianCycle, guardianMode, runOrgGuardian } from '../services/ledgerGuardian/guardian.service';
import { Request, Response } from 'express';
import { LencoService, classifyLencoFailureReason } from '../services/lenco.service';
import { BLOCKED_MESSAGE, IP_MESSAGE, blockSeenSince, lencoGate, syncEveryMin, lencoMetered, METERED_FULL_PASS_MS, dueForSync, hasRecentActivity } from '../services/lencoBlock';
import { trackFlow, failureTypeFromCode } from '../lib/moneyFlowTracking';
import { isLencoAccountId, ensureValidLencoAccountId } from '../services/lencoAccountLink.service';
import { emailService } from '../services/email.service';
import { supabase } from '../lib/supabase';
import pool from '../db';
import { handleCollectionSuccessful } from './lenco.webhook.controller';
import { computeDebitGross, MAX_PLAUSIBLE_FEE } from '../utils/lencoGross';
import { cashbookService } from '../services/cashbook.service';
import { ledgerService } from '../services/ledger.service';
import { applyProductRevenueRouting, markPaymentLinkPaid, confirmBookingsForReference } from '../services/product_routing.service';
import { resolveConfig, computeSlots, fetchConfirmedForDate, isSlotAvailable, nowInTz } from '../services/appointment.service';
import { calculatePlatformFee } from '../utils/platformFee';
import { QuickBooksService } from '../services/quickbooks.service';
import { captureEvent, withTiming } from '../utils/analytics';
import { ensureWalletTransferConfirmed } from './disbursement.controller';
import { getCachedOrgSecretKey } from '../lib/orgSecretKeyCache';
import { CARD_REF_PREFIX, cardsEnabledFor, finalizeCard, dollarRate, usdToZmw, productPrices } from '../services/lipila.service';
import { rewardsService, RewardsError } from '../services/rewards.service';
import { allocateDiscount } from '../services/rewardDiscount';
import { SalonError, staffForService, serviceDuration, publicSlots, assignStaff, sanitizeDepositOptions, checkDeposit } from '../services/salon.service';
import { status as lipilaCardStatus } from './lipila.controller';
import { extractSubRef } from '../utils/subscriptionRef';
import { sanitizeCheckoutFields } from './product.controller';

// MoneyWise's own Lenco settlement merchant (receives the commission-sweep
// credit leg of every external payment link). See categorizeSplitPaymentRevenue.
const BLUE_OPUS_ORG_ID = 'fa99669d-6160-44fd-94ac-8ff1f065003f';

export const listLencoAccounts = async (req: Request, res: Response) => {
    try {
        const organizationId = (req as any).user?.organization_id;
        let secretKey: string | undefined = undefined;
        if (organizationId) {
            const { data: orgData } = await supabase
                .from('organizations')
                .select('lenco_secret_key')
                .eq('id', organizationId)
                .single();
            if (orgData?.lenco_secret_key) {
                secretKey = orgData.lenco_secret_key;
            }
        }

        const accounts = await LencoService.listAccounts(secretKey);
        res.json(accounts);
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};


export const provisionOrganizationLencoAccount = async (req: Request, res: Response) => {
    const { id } = req.params;
    console.log(`[Lenco] Provisioning request for organization ${id}`);

    try {
        // 1. Get organization
        const { data: org, error: orgError } = await supabase
            .from('organizations')
            .select('name, lenco_subaccount_id, lenco_secret_key')
            .eq('id', id)
            .single();

        if (orgError || !org) {
            return res.status(404).json({ error: 'Organization not found' });
        }

        if (org.lenco_subaccount_id) {
            console.log(`[Lenco] Organization ${id} already has a linked account: ${org.lenco_subaccount_id}`);
            return res.status(400).json({ error: 'Organization already has a linked Lenco account. Please refresh your page.' });
        }

        // 2. Create Lenco account
        console.log(`[Lenco] Attempting to create Lenco account for: ${org.name}`);
        let lencoAccount;
        try {
            lencoAccount = await LencoService.createAccount(org.name, 'ZMW', org.lenco_secret_key || undefined);
        } catch (lencoError: any) {
            console.error('[Lenco] Account creation failed:', lencoError.message);
            return res.status(502).json({ 
                error: `Lenco API Error: ${lencoError.message}. The subaccount may need to be created manually in the Lenco dashboard until programmatic creation is supported for ZMW accounts.`,
                details: lencoError.message
            });
        }

        // 3. Update organization
        const { error: updateError } = await supabase
            .from('organizations')
            .update({ lenco_subaccount_id: lencoAccount.id })
            .eq('id', id);

        if (updateError) throw updateError;

        console.log(`[Lenco] Successfully provisioned account ${lencoAccount.id} for organization ${id}`);
        res.json({ success: true, lenco_subaccount_id: lencoAccount.id });
    } catch (error: any) {
        console.error('Provisioning error in controller:', error);
        res.status(500).json({ error: `Internal server error during provisioning${error?.message ? `: ${String(error.message).slice(0, 200)}` : ''}` });
    }
};

export const listAvailableAccounts = async (req: Request, res: Response) => {
    try {
        const organizationId = (req as any).user?.organization_id;
        let secretKey: string | undefined = undefined;
        if (organizationId) {
            const { data: orgData } = await supabase
                .from('organizations')
                .select('lenco_secret_key')
                .eq('id', organizationId)
                .single();
            if (orgData?.lenco_secret_key) {
                secretKey = orgData.lenco_secret_key;
            }
        }

        // 1. Get all Lenco accounts
        const allAccounts = await LencoService.listAccounts(secretKey);

        // 2. Get all currently linked account IDs from our DB
        const { data: linkedOrgs, error: dbError } = await supabase
            .from('organizations')
            .select('lenco_subaccount_id')
            .not('lenco_subaccount_id', 'is', null);

        if (dbError) throw dbError;

        const linkedIds = new Set(linkedOrgs.map(org => org.lenco_subaccount_id));

        // 3. Filter out linked accounts
        const availableAccounts = allAccounts.filter((acc: any) => !linkedIds.has(acc.id));

        res.json(availableAccounts);
    } catch (error: any) {
        console.error('[Lenco] Error listing available accounts:', error);
        res.status(500).json({ error: error.message || 'Internal server error' });
    }
};

export const linkOrganizationLencoAccount = async (req: Request, res: Response) => {
    const { id } = req.params; // organization id
    const { lenco_subaccount_id } = req.body;

    if (!lenco_subaccount_id) {
        return res.status(400).json({ error: 'lenco_subaccount_id is required' });
    }

    try {
        // Match organization in database
        const { data: organization, error: orgError } = await supabase
            .from('organizations')
            .select('id, lenco_subaccount_id')
            .eq('id', id)
            .single();

        if (orgError || !organization) {
            return res.status(404).json({ error: 'Organization not found' });
        }

        if (organization.lenco_subaccount_id) {
            return res.status(400).json({ error: 'Organization already has a linked Lenco account' });
        }

        // Check if this Lenco account is already in use by another organization
        const { data: usedAccount, error: checkError } = await supabase
            .from('organizations')
            .select('id')
            .eq('lenco_subaccount_id', lenco_subaccount_id)
            .maybeSingle();

        if (checkError) throw checkError;
        if (usedAccount) {
            return res.status(400).json({ error: 'This Lenco account is already linked to another organization' });
        }

        // Link the account
        const { error: updateError } = await supabase
            .from('organizations')
            .update({ lenco_subaccount_id })
            .eq('id', id);

        if (updateError) throw updateError;
        
        res.json({ success: true, lenco_subaccount_id });
    } catch (error: any) {
        console.error('[Lenco] Error linking account:', error);
        res.status(500).json({ error: 'Internal server error during account linking' });
    }
};

export const verifyCollectionStatus = async (req: Request, res: Response) => {
    const { reference } = req.params;
    if (String(reference).startsWith(CARD_REF_PREFIX)) return lipilaCardStatus(req, res);
    const { transactionId, organizationId: queryOrgId } = req.query;
    const organizationId = typeof queryOrgId === 'string' ? queryOrgId : null;

    console.log(`[Lenco Verify] Request: ref=${reference}, txId=${transactionId}, orgId=${organizationId}`);
    
    // Fetch organization specific secret key if available. Cached — this endpoint
    // is polled up to ~90 times over a single payment's wait, so a per-request DB
    // round trip here adds up across the whole waiting period, not just once.
    let secretKey: string | undefined = undefined;
    if (organizationId) {
        try {
            secretKey = await getCachedOrgSecretKey(organizationId);
        } catch (err) {
            console.error('[Lenco Verify] Error fetching org secret key:', err);
        }
    }

    try {
        // 1. Check if the entry already exists and is finalized in our database.
        // Multi-row-safe: a finalized entry can coexist with a stale PENDING twin,
        // and .maybeSingle() errors out on >1 match. Prefer the finalized row.
        const { data: existingRows, error: dbError } = await supabase
            .from('cashbook_entries')
            .select('id, status, reference_number')
            .or(`external_reference.eq.${reference},description.like.%${reference}%`)
            .limit(5);

        if (dbError) throw dbError;

        const existingEntry = (existingRows || []).find(r => r.status !== 'PENDING')
            || (existingRows || [])[0]
            || null;

        if (existingEntry && existingEntry.status !== 'PENDING') {
            console.log(`[Lenco Verify] Found in local DB and finalized: ${existingEntry.id}`);
            return res.json({ 
                verified: true, 
                source: 'database',
                status: existingEntry.status,
                stage: 'CONFIRMED_IN_DB',
                referenceNumber: existingEntry.reference_number
            });
        }

        // 2. Check by Transaction ID if provided
        if (transactionId && typeof transactionId === 'string') {
            console.log(`[Lenco Verify] Checking by transactionId: ${transactionId}`);
            try {
                const transaction = await LencoService.getTransactionById(transactionId, secretKey);
                
                // CRITICAL: Robust null-check for Lenco API response
                if (!transaction) throw new Error('Empty transaction response from Lenco');
                
                console.log(`[Lenco Verify] Transaction status: ${transaction.status || 'N/A'}`);
                
                if (transaction.status === 'successful' || transaction.type === 'credit') {
                    // Trigger processing with forced organizationId
                    console.log(`[Lenco Verify] Triggering ledger entry via txId. Forced Org: ${organizationId || 'None'}`);
                    const success = await handleCollectionSuccessful(
                        { ...transaction, reference: reference },
                        organizationId
                    );
                    
                    if (success) {
                        // Fetch the created reference number
                        const { data: createdEntry } = await supabase
                            .from('cashbook_entries')
                            .select('reference_number')
                            .like('description', `%${reference}%`)
                            .maybeSingle();

                        return res.json({ 
                            verified: true, 
                            source: 'lenco_transaction_api',
                            status: 'COMPLETED',
                            stage: 'PROCESSED_VIA_TX_ID',
                            referenceNumber: createdEntry?.reference_number || null
                        });
                    }
                }
            } catch (txError: any) {
                console.warn(`[Lenco Verify] Transaction check failed (stage 2):`, txError.message);
            }
        }

        // 3. Fallback to Collection Status
        console.log(`[Lenco Verify] Falling back to collection status check for ref: ${reference}`);
        try {
            const lencoStatus = await LencoService.getCollectionStatus(reference, secretKey);
            
            // Robust null-check
            if (!lencoStatus) throw new Error('Empty collection status response from Lenco');
            
            console.log(`[Lenco Verify] Collection status: ${lencoStatus.status || 'N/A'}`);

            if (lencoStatus.status === 'successful') {
                try {
                    console.log(`[Lenco Verify] Triggering ledger entry via ref. Forced Org: ${organizationId || 'None'}`);
                    const success = await handleCollectionSuccessful(lencoStatus, organizationId);
                    
                    if (success) {
                        // Fetch the created reference number
                        const { data: createdEntry } = await supabase
                            .from('cashbook_entries')
                            .select('reference_number')
                            .like('description', `%${reference}%`)
                            .maybeSingle();

                        return res.json({
                            verified: true,
                            source: 'lenco_collection_api',
                            status: 'COMPLETED',
                            stage: 'PROCESSED_VIA_COLLECTION_REF',
                            referenceNumber: createdEntry?.reference_number || null,
                            // Lenco's own timestamps for this collection — lets the client split
                            // total wait into carrier latency (completedAt - initiatedAt, outside
                            // our control) vs our pipeline latency (client success - completedAt).
                            initiatedAt: lencoStatus.initiatedAt || null,
                            completedAt: lencoStatus.completedAt || null
                        });
                    }
                } catch (procError: any) {
                    console.error('[Lenco Verify] Error triggering processing:', procError);
                    return res.status(500).json({ error: 'Transaction found but failed to record in ledger' });
                }
            } else if (lencoStatus.status === 'failed') {
                // Lenco's reasonForFailure is free text (e.g. "Insufficient funds in
                // wallet") — classify it into a stable code + friendly message instead
                // of the generic "declined" copy every failure used to get, so both the
                // customer and our own diagnostics can tell an insufficient-funds
                // decline apart from an expired prompt, wrong PIN, etc.
                const { code, message } = classifyLencoFailureReason(lencoStatus.reasonForFailure);
                trackFlow('failed', { reference: String(reference), organizationId, failureType: failureTypeFromCode(code), errorCode: code });
                console.log(`[Lenco Verify] Collection failed for ref ${reference}: reason="${lencoStatus.reasonForFailure || 'N/A'}" code=${code}`);
                return res.json({
                    verified: false,
                    status: 'failed',
                    reasonCode: code,
                    reason: lencoStatus.reasonForFailure || null,
                    message
                });
            } else {
                return res.json({
                    verified: false,
                    status: lencoStatus.status || 'pending',
                    message: 'Transaction is not successful yet on Lenco.'
                });
            }
        } catch (lencoError: any) {
            console.warn(`[Lenco Verify] Collection check failed:`, lencoError.message);
            // If the error indicates that the transaction was not found/generated on Lenco:
            const errMsg = lencoError.message || '';
            if (errMsg.toLowerCase().includes('not found') || errMsg.toLowerCase().includes('invalid') || errMsg.toLowerCase().includes('404')) {
                // "Not found" can be transient: right after initiation the collection
                // record may not have propagated on Lenco's side yet, while the customer
                // is still authorizing on their phone. Deleting here used to destroy
                // intents for payments that succeeded seconds later — the money then
                // resurfaced as an unmatched raw inflow via the periodic sync. Only
                // clean up PENDING rows, and only after a grace window.
                const GRACE_MINUTES = 15;
                const { data: intents } = await supabase
                    .from('cashbook_entries')
                    .select('id, created_at')
                    .eq('status', 'PENDING')
                    .or(`external_reference.eq.${reference},description.like.%${reference}%`)
                    .limit(5);

                const cutoffMs = Date.now() - GRACE_MINUTES * 60 * 1000;
                const stale = (intents || []).filter(i => new Date(i.created_at).getTime() < cutoffMs);

                if (!intents || intents.length === 0 || stale.length === intents.length) {
                    console.log(`[Lenco Verify] Reference ${reference} not found on Lenco and intents are stale. Cleaning up pending entries.`);
                    for (const i of stale) {
                        trackFlow('failed', {
                            reference: String(reference), organizationId, failureType: 'not_found_on_provider', errorCode: 'not_found',
                            durationSeconds: Math.round((Date.now() - new Date(i.created_at).getTime()) / 1000),
                        });
                        await supabase.from('cashbook_entries').delete().eq('id', i.id).eq('status', 'PENDING');
                    }
                    await supabase.from('product_sales').delete().eq('reference', reference).eq('status', 'PENDING');
                    // Release any held booking reservation (PENDING never blocked dates).
                    await supabase.from('product_bookings').delete().eq('reference', reference).eq('status', 'PENDING');
                    await supabase.from('product_appointments').delete().eq('reference', reference).eq('status', 'PENDING');
                    return res.json({
                        verified: false,
                        status: 'DELETED',
                        message: 'Payment intent was not generated on Lenco. Cleaned up pending entries.'
                    });
                }

                console.log(`[Lenco Verify] Reference ${reference} not found on Lenco yet, but intent is < ${GRACE_MINUTES}min old. Keeping it (payment may still be authorizing).`);
                return res.json({
                    verified: false,
                    status: 'pending',
                    message: 'Payment not visible on Lenco yet. Intent kept pending.'
                });
            }
            throw lencoError;
        }

    } catch (error: any) {
        console.error('[Lenco Verify] Critical error during verification:', error);
        res.status(500).json({ error: error.message || 'Verification system error' });
    }
};

// ─────────────────────────────────────────────────────────────────────────────
// Phase 2 — Server-held long-poll
//
// The client makes ONE request and the server polls Lenco at 1-second intervals
// from Frankfurt (fast EU→EU hop) for up to 22 s, well inside the 30 s Vercel
// maxDuration.  As soon as Lenco flips to successful the server returns
// {verified:true} — the client never has to make another round-trip from Zambia
// for a "not yet" answer.  If the window closes without resolution the client
// receives {status:'still-pending'} and reconnects immediately.
//
// Deliberately does NOT run handleCollectionSuccessful.  Finalization is a
// separate POST (below) so the payer sees the success screen the instant status
// flips rather than waiting for ledger writes, routing, bookings and notifications.
// ─────────────────────────────────────────────────────────────────────────────
export const longPollCollectionStatus = async (req: Request, res: Response) => {
    const { reference } = req.params;
    if (String(reference).startsWith(CARD_REF_PREFIX)) {
        // Card payments are checked with Lipila a few times a second apart, then the browser is told to ask again.
        for (let i = 0; i < 6; i++) {
            const o = await finalizeCard(reference).catch(() => null);
            if (o?.state === 'successful') return res.json({ verified: true, source: 'lipila', status: 'COMPLETED' });
            if (o?.state === 'failed') return res.json({ verified: false, status: 'failed', reasonCode: 'CARD_DECLINED', message: o.message });
            await new Promise((r) => setTimeout(r, 3000));
        }
        return res.json({ verified: false, status: 'still-pending' });
    }
    const { organizationId: queryOrgId } = req.query;
    const organizationId = typeof queryOrgId === 'string' ? queryOrgId : null;

    let secretKey: string | undefined;
    if (organizationId) {
        try { secretKey = await getCachedOrgSecretKey(organizationId); } catch { /* fall through */ }
    }

    // Fast path: already finalized in our DB (e.g. webhook fired first).
    const { data: existingRows } = await supabase
        .from('cashbook_entries')
        .select('id, status, reference_number')
        .or(`external_reference.eq.${reference},description.like.%${reference}%`)
        .limit(5);

    const finalized = (existingRows || []).find(r => r.status !== 'PENDING');
    if (finalized) {
        console.log(`[LongPoll] ${reference} already finalized in DB — fast path.`);
        return res.json({
            verified: true,
            source: 'database',
            status: finalized.status,
            referenceNumber: finalized.reference_number,
        });
    }

    // Hold the connection: poll Lenco every 1 s for up to 22 s.
    const MAX_HOLD_MS = 22_000;
    const POLL_INTERVAL_MS = 1_000;
    const holdStart = Date.now();
    const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

    let pollCount = 0;
    console.log(`[LongPoll] Holding for ref ${reference} (org=${organizationId}, max=${MAX_HOLD_MS}ms)`);

    while (Date.now() - holdStart < MAX_HOLD_MS) {
        pollCount++;
        try {
            const lencoStatus = await LencoService.getCollectionStatus(reference, secretKey);

            if (!lencoStatus) {
                await sleep(POLL_INTERVAL_MS);
                continue;
            }

            console.log(`[LongPoll] Poll ${pollCount} for ${reference}: status=${lencoStatus.status} elapsed=${Date.now() - holdStart}ms`);

            if (lencoStatus.status === 'successful') {
                return res.json({
                    verified: true,
                    source: 'lenco_longpoll',
                    status: 'COMPLETED',
                    initiatedAt: lencoStatus.initiatedAt || null,
                    completedAt: lencoStatus.completedAt || null,
                });
            }

            if (lencoStatus.status === 'failed') {
                const { code, message } = classifyLencoFailureReason(lencoStatus.reasonForFailure);
                trackFlow('failed', { reference: String(reference), organizationId, failureType: failureTypeFromCode(code), errorCode: code });
                console.log(`[LongPoll] ${reference} failed: ${lencoStatus.reasonForFailure || 'unknown'}`);
                return res.json({
                    verified: false,
                    status: 'failed',
                    reasonCode: code,
                    reason: lencoStatus.reasonForFailure || null,
                    message,
                });
            }

            // Still pending — wait 1 s then retry.
            await sleep(POLL_INTERVAL_MS);

        } catch (err: any) {
            // Transient Lenco error — back off 1 s and retry rather than aborting.
            console.warn(`[LongPoll] Poll ${pollCount} error for ${reference}: ${err.message}`);
            await sleep(POLL_INTERVAL_MS);
        }
    }

    // 22-second hold exhausted — client reconnects immediately.
    console.log(`[LongPoll] ${reference} still pending after ${pollCount} server polls. Telling client to reconnect.`);
    return res.json({ verified: false, status: 'still-pending' });
};

// ─────────────────────────────────────────────────────────────────────────────
// Phase 1+4 — Background finalization (idempotent)
//
// Called by the client AFTER longPollCollectionStatus returns {verified:true},
// while the payer is already looking at the success screen.  Runs
// handleCollectionSuccessful and returns the generated receipt reference_number
// so the UI can populate it without the payer waiting.
//
// Safe to call multiple times: the DB unique constraint on external_reference
// turns any duplicate into a no-op.  The webhook path and the janitor cron both
// converge on the same guard, so whichever source writes first wins cleanly.
//
// Phase 3 broadcast: after a successful write, sends a Supabase Realtime
// broadcast on channel `payment:<reference>` so authenticated surfaces
// (QuickPay, NewSale, CashierDashboard) that hold an open socket can receive
// the receipt number without waiting for the HTTP finalize response.
// ─────────────────────────────────────────────────────────────────────────────
export const finalizeCollection = async (req: Request, res: Response) => {
    const { reference } = req.params;
    if (String(reference).startsWith(CARD_REF_PREFIX)) {
        const o = await finalizeCard(reference).catch(() => null);
        if (o?.state === 'successful') return res.json({ success: true, source: 'lipila', referenceNumber: o.referenceNumber ?? null });
        return res.status(422).json({ error: 'Card payment not yet confirmed', status: o?.state ?? 'pending' });
    }
    const { organizationId: queryOrgId } = req.query;
    const organizationId = typeof queryOrgId === 'string' ? queryOrgId : null;

    let secretKey: string | undefined;
    if (organizationId) {
        try { secretKey = await getCachedOrgSecretKey(organizationId); } catch { }
    }

    // Idempotency check — already finalized?
    const { data: existingRows } = await supabase
        .from('cashbook_entries')
        .select('id, status, reference_number')
        .or(`external_reference.eq.${reference},description.like.%${reference}%`)
        .limit(5);

    const finalized = (existingRows || []).find(r => r.status !== 'PENDING');
    if (finalized) {
        console.log(`[Finalize] ${reference} already finalized — returning early.`);
        return res.json({
            success: true,
            source: 'already_finalized',
            referenceNumber: finalized.reference_number,
        });
    }

    try {
        const lencoStatus = await LencoService.getCollectionStatus(reference, secretKey);

        if (!lencoStatus) {
            return res.status(503).json({ error: 'Could not reach Lenco to confirm collection status.' });
        }

        if (lencoStatus.status !== 'successful') {
            console.warn(`[Finalize] ${reference} not yet successful on Lenco (status: ${lencoStatus.status})`);
            return res.status(422).json({
                error: 'Collection not yet successful on Lenco',
                status: lencoStatus.status,
            });
        }

        console.log(`[Finalize] Running handleCollectionSuccessful for ${reference}`);
        const success = await handleCollectionSuccessful(lencoStatus, organizationId);

        if (!success) {
            // handleCollectionSuccessful returns false only when it detects the entry
            // was already written (the unique-constraint guard).  Treat as idempotent.
            const { data: raceRow } = await supabase
                .from('cashbook_entries')
                .select('reference_number')
                .or(`external_reference.eq.${reference},description.like.%${reference}%`)
                .neq('status', 'PENDING')
                .maybeSingle();

            return res.json({
                success: true,
                source: 'already_finalized',
                referenceNumber: raceRow?.reference_number || null,
            });
        }

        const { data: createdEntry } = await supabase
            .from('cashbook_entries')
            .select('reference_number')
            .or(`external_reference.eq.${reference},description.like.%${reference}%`)
            .neq('status', 'PENDING')
            .maybeSingle();

        const referenceNumber = createdEntry?.reference_number || null;

        // Phase 3: broadcast over Supabase Realtime so any page holding an open
        // socket (QuickPay, NewSale, CashierDashboard) can update its receipt
        // number without waiting for this HTTP response to arrive.
        supabase.channel(`payment:${reference}`).send({
            type: 'broadcast',
            event: 'finalized',
            payload: { reference, referenceNumber },
        }).catch((err: any) => {
            console.warn(`[Finalize] Realtime broadcast failed (non-fatal):`, err?.message);
        });

        return res.json({
            success: true,
            source: 'finalized_now',
            referenceNumber,
        });

    } catch (err: any) {
        console.error(`[Finalize] Error for ${reference}:`, err);
        return res.status(500).json({ error: err.message || 'Finalization error' });
    }
};

/**
 * Compares Lenco API balance with MoneyWise Ledger balance for reconciliation
 */
export const getReconciliationSummary = async (req: Request, res: Response) => {
    const { organizationId } = req.params;

    try {
        console.log(`[Lenco Reconcile] Fetching summary for org: ${organizationId}`);
        
        console.log(`[Recon Debug] Stage 1: Fetching org ${organizationId}`);
        const { data: orgData, error: orgError } = await supabase
            .from('organizations')
            .select('lenco_subaccount_id, lenco_secret_key')
            .eq('id', organizationId)
            .single();

        if (orgError || !orgData) {
            console.warn(`[Lenco Reconcile] Organization not found: ${organizationId}`);
            return res.status(404).json({ error: 'Organization not found' });
        }

        const { lenco_subaccount_id: subaccountId, lenco_secret_key: secretKey } = orgData;
        console.log(`[Recon Debug] Subaccount: ${subaccountId}, Key present: ${!!secretKey}`);
        if (!subaccountId) {
            console.warn(`[Lenco Reconcile] No subaccount linked for org: ${organizationId}`);
            return res.status(400).json({ error: 'No Lenco account linked to this organization' });
        }

        // 2. Fetch balance from Lenco API
        let externalBalance = 0;
        let lencoBalanceData: any = {};
        try {
            console.log(`[Recon Debug] Stage 2: Lenco API call for ${subaccountId}`);
            lencoBalanceData = await LencoService.getAccountBalance(subaccountId, secretKey);
            console.log(`[Recon Debug] Lenco response:`, JSON.stringify(lencoBalanceData));
            const rawBalance = lencoBalanceData?.availableBalance || lencoBalanceData?.balance || '0';
            externalBalance = parseFloat(rawBalance);
            
            if (isNaN(externalBalance)) {
                console.warn(`[Lenco Reconcile] Received non-numeric balance for ${subaccountId}:`, rawBalance);
                externalBalance = 0;
            }
        } catch (lencoErr: any) {
            console.error(`[Lenco Reconcile] Lenco API error for ${subaccountId}:`, lencoErr.message);
            // We don't 500 here, we just return what we have or a specific error
            return res.status(502).json({ error: `Lenco API Error: ${lencoErr.message}` });
        }

        // 3. Fetch balance from MoneyWise Ledger
        let internalBalance = 0;
        try {
            console.log(`[Recon Debug] Stage 3: DB ledger fetch for org ${organizationId} via Supabase`);
            const { data: ledgerData, error: ledgerError } = await supabase
                .from('cashbook_entries')
                .select('balance_after')
                .eq('organization_id', organizationId)
                .eq('account_type', 'MONEYWISE_WALLET')
                .order('date', { ascending: false })
                .order('created_at', { ascending: false })
                .order('id', { ascending: false })
                .limit(1)
                .maybeSingle();
            
            if (!ledgerError && ledgerData) {
                internalBalance = Number(ledgerData.balance_after) || 0;
            }
            
            if (isNaN(internalBalance)) internalBalance = 0;
        } catch (dbErr: any) {
            console.error(`[Lenco Reconcile] Database error fetching ledger for ${organizationId}:`, dbErr.message);
            // Don't 500, just return with 0 internal balance and a warning
            return res.json({
                organizationId,
                subaccountId,
                externalBalance,
                internalBalance: 0,
                discrepancy: externalBalance,
                isReconciled: false,
                error: `Ledger error: ${dbErr.message}`,
                lastCheckedAt: new Date().toISOString()
            });
        }


        // 4. Return summary
        const discrepancy = externalBalance - internalBalance;
        
        console.log(`[Lenco Reconcile] Summary for ${organizationId}: Lenco=${externalBalance}, Ledger=${internalBalance}, Diff=${discrepancy}`);

        res.json({
            organizationId,
            subaccountId,
            externalBalance,
            internalBalance,
            discrepancy,
            isReconciled: Math.abs(discrepancy) < 0.01,
            currency: lencoBalanceData?.currency || 'ZMW',
            lastCheckedAt: new Date().toISOString()
        });

    } catch (error: any) {
        console.error('[Lenco Reconcile] UNEXPECTED CRITICAL ERROR:', error);
        res.status(500).json({ 
            error: error.message || 'Internal reconciliation system error',
            stack: process.env.NODE_ENV === 'development' ? error.stack : undefined,
            details: error.toString()
        });
    }
};

/**
 * Fetch list of banks for a specific country (Zambia default)
 */
// The list of banks is the same for everyone, so it is kept for six hours instead of asking Lenco on every screen open.
let banksCache: { at: number; list: any[] } | null = null;
export const getBanks = async (req: Request, res: Response) => {
    if (banksCache && Date.now() - banksCache.at < 6 * 3_600_000) return res.json(banksCache.list);
    try {
        // While Lenco is blocking us, don't send it a request for every screen that opens.
        if (!(await lencoGate(() => LencoService.getBanks())).open) {
            if (banksCache) return res.json(banksCache.list);
            return res.status(503).json({ error: BLOCKED_MESSAGE });
        }
        const asked = Date.now();
        let banks: any[];
        try {
            banks = await LencoService.getBanks();
        } catch (platformErr: any) {
            if (blockSeenSince(asked)) throw platformErr; // another key would be blocked too
            // The platform key was refused (or isn't set on this server): ask with the business's own connected Lenco key instead.
            const orgId = (req as any).user?.organization_id;
            const { data: org } = orgId ? await supabase.from('organizations').select('lenco_secret_key').eq('id', orgId).maybeSingle() : { data: null as any };
            if (!org?.lenco_secret_key) throw platformErr;
            banks = await LencoService.getBanks(org.lenco_secret_key);
        }
        banksCache = { at: Date.now(), list: banks };
        res.json(banks);
    } catch (error: any) {
        if (banksCache) return res.json(banksCache.list); // Lenco is down or refusing: an older list is better than none
        res.status(500).json({ error: error.message });
    }
};

/**
 * Resolve a bank account name
 */
export const resolveBankAccount = async (req: Request, res: Response) => {
    const { accountNumber, bankId } = req.body;
    const organizationId = req.headers['x-organization-id'] as string;

    if (!accountNumber || !bankId) {
        return res.status(400).json({ error: 'accountNumber and bankId are required' });
    }

    let secretKey: string | undefined = undefined;
    if (organizationId) {
        const { data: orgData } = await supabase
            .from('organizations')
            .select('lenco_secret_key')
            .eq('id', organizationId)
            .single();
        if (orgData?.lenco_secret_key) secretKey = orgData.lenco_secret_key;
    }

    try {
        const resolution = await LencoService.resolveBankAccount(accountNumber, bankId, secretKey);
        res.json(resolution);
    } catch (error: any) {
        res.status(400).json({ error: error.message });
    }
};

/**
 * Resolve a mobile money account name
 */
export const resolveMobileMoney = async (req: Request, res: Response) => {
    const { phone, operator } = req.body;
    const organizationId = req.headers['x-organization-id'] as string;

    if (!phone || !operator) {
        return res.status(400).json({ error: 'phone and operator are required' });
    }

    let secretKey: string | undefined = undefined;
    if (organizationId) {
        const { data: orgData } = await supabase
            .from('organizations')
            .select('lenco_secret_key')
            .eq('id', organizationId)
            .single();
        if (orgData?.lenco_secret_key) secretKey = orgData.lenco_secret_key;
    }

    try {
        const resolution = await LencoService.resolveMobileMoney(phone, operator, secretKey);
        res.json(resolution);
    } catch (error: any) {
        res.status(400).json({ error: error.message });
    }
};

/**
 * Fetch public context for a wallet (organization name, logo, products, and wallet settings)
 */
export const getPublicWalletContext = async (req: Request, res: Response) => {
    let { wallet_id } = req.params;

    if (!wallet_id) {
        return res.status(400).json({ error: 'wallet_id is required' });
    }

    try {
        // Friendly store links (/<business>/store) pass the org's public username instead of a
        // wallet UUID; resolve it to that org's Main wallet (or the wallet named by ?wallet=<slug>). Legacy /pay/<uuid> links are untouched.
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(wallet_id)) {
            const { data: usernameOrg, error: usernameErr } = await supabase
                .from('organizations')
                .select('id')
                .eq('public_username', wallet_id.toLowerCase())
                .maybeSingle();
            if (usernameErr) {
                return res.status(503).json({ error: 'Payment service is busy, please try again', details: usernameErr.message });
            }
            if (!usernameOrg) {
                return res.status(404).json({ error: 'Wallet not found' });
            }
            // /<business>/store → Main wallet; /<business>/store/<slug> → that wallet's stable slug.
            const slugParam = typeof req.query.wallet === 'string' ? req.query.wallet.toLowerCase() : '';
            let walletQuery = supabase
                .from('organization_wallets')
                .select('id')
                .eq('organization_id', usernameOrg.id);
            walletQuery = slugParam ? walletQuery.eq('store_slug', slugParam) : walletQuery.eq('is_main', true);
            const { data: mainWallet, error: mainErr } = await walletQuery.maybeSingle();
            if (mainErr) {
                return res.status(503).json({ error: 'Payment service is busy, please try again', details: mainErr.message });
            }
            if (!mainWallet) {
                return res.status(404).json({ error: 'Wallet not found' });
            }
            wallet_id = mainWallet.id;
        }

        console.log('[Lenco Public Context] Fetching wallet ID:', wallet_id);
        // 1. Fetch wallet details
        const { data: wallet, error: walletError } = await supabase
            .from('organization_wallets')
            .select('id, name, organization_id')
            .eq('id', wallet_id)
            .single();

        console.log('[Lenco Public Context] Wallet query result:', { wallet, walletError });

        // Distinguish a genuine "no such wallet" (PGRST116 = 0 rows) from a DB
        // failure (timeout/connection). A timed-out query under load must NOT be
        // reported to the customer as an invalid link — return 503 so the client
        // shows a retry-able "temporarily busy" state instead of "not found".
        if (walletError && walletError.code !== 'PGRST116') {
            console.error('[Lenco Public Context] Wallet lookup DB error:', walletError);
            return res.status(503).json({ error: 'Payment service is busy, please try again', details: walletError.message });
        }
        if (!wallet) {
            return res.status(404).json({ error: 'Wallet not found' });
        }

        // Server-side timing/outcome, independent of whether the client's own
        // request ever completes — this is the only place that can tell "the
        // backend was slow/broken" apart from "the customer's connection died"
        // when a payer reports a timed-out checkout.
        const { org, products } = await withTiming(
            'public_wallet_context_fetch',
            { feature: 'public_wallet_context', workflow_id: wallet_id, organization_id: wallet.organization_id },
            async () => {
                // 2 & 3. Fetch organization details and products concurrently
                const [orgResult, productsResult] = await Promise.all([
                    supabase
                        .from('organizations')
                        .select('name, logo_url, lenco_subaccount_id, lenco_public_key, lenco_secret_key, payment_test_mode')
                        .eq('id', wallet.organization_id)
                        .single(),
                    supabase
                        .from('products')
                        .select('id, name, description, price, image_url, additional_images, whats_included, category, product_type, requires_delivery, allow_external_delivery, own_delivery_charge, checkout_fields')
                        .eq('organization_id', wallet.organization_id)
                        .eq('is_active', true)
                        .order('name', { ascending: true })
                ]);

                const { data: org, error: orgError } = orgResult;
                // Never log the organization row: it carries the business's Lenco secret key.
                console.log('[Lenco Public Context] Org query result:', { found: !!org, orgError: orgError?.message ?? null });

                if (orgError || !org) {
                    throw Object.assign(new Error('Organization not found'), { code: 'ORG_NOT_FOUND' });
                }

                const { data: products, error: productsError } = productsResult;
                if (productsError) throw productsError;

                // Attach completed-sale counts so the store detail page can show "X Sold".
                const productIds = (products || []).map((p: any) => p.id);
                let salesCounts: Record<string, number> = {};
                if (productIds.length > 0) {
                    const { data: salesRows } = await supabase
                        .from('product_sales')
                        .select('product_id')
                        .in('product_id', productIds)
                        .eq('status', 'COMPLETED');
                    (salesRows || []).forEach((r: any) => {
                        salesCounts[r.product_id] = (salesCounts[r.product_id] || 0) + 1;
                    });
                }
                // The store works in kwacha. A product priced in dollars goes out at today's kwacha equivalent, with its dollar price alongside
                // so the page can show it; one that can't be converted (no dollar rate) is left out rather than sold at its dollar number.
                const kw = await productPrices(productIds as string[], wallet.organization_id);
                const productsWithCounts = (products || []).flatMap((p: any) => {
                    const k = kw.get(p.id);
                    if (!k) return [];
                    return [{
                        ...p,
                        price: k.zmw,
                        ...(k.currency === 'USD' ? { currency: 'USD', usd_price: k.usd, usd_rate: k.rate } : {}),
                        sales_count: salesCounts[p.id] || 0,
                    }];
                });

                return { org, products: productsWithCounts };
            }
        );

        res.json({
            organization: {
                id: wallet.organization_id,
                name: org.name,
                logo_url: org.logo_url || null
            },
            wallet: {
                id: wallet.id,
                name: wallet.name,
                lenco_subaccount_id: org.lenco_subaccount_id || null,
                lenco_public_key: org.lenco_public_key || null,
                payment_test_mode: org.payment_test_mode || false
            },
            products: products || [],
            // Kill-switch for the own-UX mobile money checkout — see getPaymentLinkContext.
            collections_api_enabled: collectionsApiEnabledFor(org),
            // Card payments through the business's own Lipila wallet (on for businesses that have saved a key and switched cards on).
            card_enabled: await cardsEnabledFor(wallet.organization_id)
        });
    } catch (error: any) {
        console.error('[Lenco Public Context] Error:', error);
        if (error?.code === 'ORG_NOT_FOUND') {
            return res.status(404).json({ error: 'Organization not found' });
        }
        res.status(500).json({ error: 'Internal server error', details: error.message });
    }
};

/** Public: GET /lenco/public-invoice-link/:code/:no — resolves a short invoice link (/<code>/invoice/<n>) to its payment-link token. */
export const resolveInvoiceShortLink = async (req: Request, res: Response) => {
    const no = Number(req.params.no);
    if (!req.params.code || !Number.isInteger(no) || no <= 0) return res.status(404).json({ error: 'Invoice link not found' });
    try {
        const token = await resolveShortLink(req.params.code, no);
        if (!token) return res.status(404).json({ error: 'Invoice link not found' });
        res.json({ token });
    } catch (error: any) {
        console.error('[Lenco Invoice Short Link] resolve failed:', error?.message);
        res.status(503).json({ error: 'Payment service is busy, please try again' });
    }
};

/**
 * Public context for a one-time payment link (Share button flow). Returns the org
 * branding, the linked product, the pre-filled customer + amount, the destination
 * wallet's Lenco config, and the link status so the page can refuse non-ACTIVE links.
 */
export const getPaymentLinkContext = async (req: Request, res: Response) => {
    const { token } = req.params;

    if (!token) {
        return res.status(400).json({ error: 'token is required' });
    }

    try {
        const { data: link, error: linkError } = await supabase
            .from('payment_links')
            .select('*, products(id, name, description, image_url, product_type)')
            .eq('token', token)
            .single();

        // Distinguish a genuine "no such link" (PGRST116 = 0 rows) from a DB
        // failure (timeout/connection). A timed-out query under load must NOT be
        // reported to the customer as an invalid link — return 503 so the client
        // shows a retry-able "temporarily busy" state instead of "not found".
        if (linkError && linkError.code !== 'PGRST116') {
            console.error('[Lenco Payment Link Context] Link lookup DB error:', linkError);
            return res.status(503).json({ error: 'Payment service is busy, please try again', details: linkError.message });
        }
        if (!link) {
            return res.status(404).json({ error: 'Payment link not found' });
        }

        // Server-side timing/outcome, independent of whether the client's own
        // request ever completes — this is the only place that can tell "the
        // backend was slow/broken" apart from "the customer's connection died"
        // when a payer reports a timed-out checkout.
        const { org, wallet, items } = await withTiming(
            'payment_link_context_fetch',
            { feature: 'payment_link_context', workflow_id: token, organization_id: link.organization_id },
            async () => {
                const [orgResult, walletResult] = await Promise.all([
                    supabase
                        .from('organizations')
                        .select('name, logo_url, lenco_subaccount_id, lenco_public_key, lenco_secret_key, payment_test_mode')
                        .eq('id', link.organization_id)
                        .single(),
                    supabase
                        .from('organization_wallets')
                        .select('id, name')
                        .eq('id', link.wallet_id)
                        .single()
                ]);

                const { data: org, error: orgError } = orgResult;
                if (orgError || !org) {
                    throw Object.assign(new Error('Organization not found'), { code: 'ORG_NOT_FOUND' });
                }

                const { data: wallet, error: walletError } = walletResult;
                if (walletError || !wallet) {
                    throw Object.assign(new Error('Wallet not found'), { code: 'WALLET_NOT_FOUND' });
                }

                // Multi-item invoice link: hydrate the snapshotted basket with product images.
                let items: any[] | null = null;
                if (Array.isArray(link.items) && link.items.length > 0) {
                    const ids = [...new Set(link.items.map((it: any) => it.product_id).filter(Boolean))];
                    const { data: prods } = ids.length
                        ? await supabase.from('products').select('id, image_url').in('id', ids)
                        : { data: [] as any[] };
                    const imgById: Record<string, string | null> = {};
                    for (const p of (prods || []) as any[]) imgById[p.id] = p.image_url || null;
                    items = link.items.map((it: any) => ({
                        product_id: it.product_id,
                        name: it.name,
                        image_url: imgById[it.product_id] || null,
                        quantity: Number(it.quantity) || 1,
                        unit_price: Number(it.unit_price) || 0,
                        ...(it.check_in && it.check_out ? { check_in: it.check_in, check_out: it.check_out } : {})
                    }));
                }

                return { org, wallet, items };
            }
        );

        res.json({
            status: link.status,
            // Integrator return target (already validated against the org allowlist at creation). The checkout only
            // offers it after the payment is confirmed PAID; integrators must still verify via GET /v1/payment-links/:id.
            link_id: link.id,
            redirect_url: link.redirect_url ?? null,
            organization: {
                id: link.organization_id,
                name: org.name,
                logo_url: org.logo_url || null
            },
            wallet: {
                id: link.wallet_id,
                lenco_subaccount_id: org.lenco_subaccount_id || null,
                lenco_public_key: org.lenco_public_key || null,
                payment_test_mode: org.payment_test_mode || false
            },
            product: link.products,
            items,
            customer_name: link.customer_name,
            customer_phone: link.customer_phone,
            // A dollar link is charged in kwacha at today's rate (the dollar price is shown beside it).
            amount: await (async () => { try { return link.currency === 'USD' && Number(link.foreign_amount) > 0 ? usdToZmw(Number(link.foreign_amount), await dollarRate()) : Number(link.amount); } catch { return Number(link.amount); } })(),
            usd_price: link.currency === 'USD' && Number(link.foreign_amount) > 0 ? Number(link.foreign_amount) : null,
            usd_rate: link.currency === 'USD' ? await dollarRate().catch(() => null) : null,
            // Kill-switch for the own-UX mobile money checkout. When false/unset the
            // frontend uses the existing LencoPay widget. Flip LENCO_COLLECTIONS_API_ENABLED
            // on the API to switch every client instantly (no frontend redeploy).
            collections_api_enabled: collectionsApiEnabledFor(org),
            // Card payments through the business's own Lipila wallet (on for businesses that have saved a key and switched cards on).
            card_enabled: await cardsEnabledFor(link.organization_id)
        });
    } catch (error: any) {
        console.error('[Lenco Payment Link Context] Error:', error);
        if (error?.code === 'ORG_NOT_FOUND') {
            return res.status(404).json({ error: 'Organization not found' });
        }
        if (error?.code === 'WALLET_NOT_FOUND') {
            return res.status(404).json({ error: 'Wallet not found' });
        }
        res.status(500).json({ error: 'Internal server error', details: error.message });
    }
};

/**
 * Log public wallet deposit intent (before external customer checkout redirects/initiates Lenco)
 */
/**
 * Public: confirmed (paid) booked date ranges for a bookable product, so the
 * portal calendar can grey out unavailable nights. Returns only current/future
 * stays (check_out >= today). Half-open ranges → the check_out day stays bookable.
 */
export const getProductAvailability = async (req: Request, res: Response) => {
    try {
        const { productId } = req.params;
        if (!productId) {
            return res.status(400).json({ error: 'productId is required' });
        }
        const todayStr = new Date().toISOString().split('T')[0];
        const { data, error } = await supabase
            .from('product_bookings')
            .select('check_in, check_out')
            .eq('product_id', productId)
            .eq('status', 'CONFIRMED')
            .gte('check_out', todayStr)
            .order('check_in', { ascending: true });
        if (error) throw error;
        res.json({ bookings: data || [] });
    } catch (error: any) {
        console.error('[Lenco Public Availability] Error:', error);
        res.status(500).json({ error: 'Failed to fetch availability', details: error.message });
    }
};

/**
 * Public: calendar-level info for a SERVICE_APPOINTMENT product — which weekdays
 * are open, the bookable date window, closed dates and the service duration — so
 * the portal calendar can grey out days. Slots for a chosen day come from
 * `getProductSlots`.
 */
export const getAppointmentInfo = async (req: Request, res: Response) => {
    try {
        const { productId } = req.params;
        const { data: p } = await supabase.from('products')
            .select('id, product_type, is_active, appointment_config').eq('id', productId).maybeSingle();
        if (!p || p.product_type !== 'SERVICE_APPOINTMENT' || !p.is_active) {
            return res.status(404).json({ error: 'Appointment service not found' });
        }
        const cfg = resolveConfig(p.appointment_config);
        const today = nowInTz(cfg.timezone).date;
        const last = new Date(Date.parse(`${today}T00:00:00Z`) + cfg.max_advance_days * 86400000).toISOString().slice(0, 10);
        // A service with hairdressers: show who can do it, and use the duration the salon set for the service.
        const { data: pFull } = await supabase.from('products').select('organization_id, duration_minutes, price, deposit_options').eq('id', productId).maybeSingle();
        const staffRows = pFull ? await staffForService(pFull.organization_id, productId) : [];
        res.json({
            staff: staffRows.map((s) => ({ id: s.id, name: s.display_name })),
            price: Number(pFull?.price) || 0,
            deposit_options: (sanitizeDepositOptions(pFull?.deposit_options) ?? []).filter((o) => o < (Number(pFull?.price) || 0)),
            duration_minutes: staffRows.length ? serviceDuration(pFull as any, cfg) : cfg.duration_minutes,
            open_weekdays: Object.keys(cfg.hours).map(Number),
            closed_dates: cfg.closed_dates,
            min_date: today,
            max_date: last,
            timezone: cfg.timezone,
        });
    } catch (error: any) {
        console.error('[Lenco Public Appointment Info] Error:', error);
        res.status(500).json({ error: 'Failed to fetch appointment info', details: error.message });
    }
};

/** Public: bookable time slots for one day (`?date=YYYY-MM-DD`) of an appointment product. */
export const getProductSlots = async (req: Request, res: Response) => {
    try {
        const { productId } = req.params;
        const date = String(req.query.date || '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'date (YYYY-MM-DD) is required' });
        const { data: p } = await supabase.from('products')
            .select('id, product_type, is_active, appointment_config').eq('id', productId).maybeSingle();
        if (!p || p.product_type !== 'SERVICE_APPOINTMENT' || !p.is_active) {
            return res.status(404).json({ error: 'Appointment service not found' });
        }
        const cfg = resolveConfig(p.appointment_config);
        try {
            const st = await publicSlots(productId, date, typeof req.query.staff === 'string' ? req.query.staff : undefined);
            if (st.staffed) return res.json({ date, staffed: true, staff: st.staff, duration_minutes: st.duration, slots: st.slots.map(s => ({ start: s.start, end: s.end })) });
        } catch (e: any) {
            if (e instanceof SalonError) return res.status(e.httpStatus).json({ error: e.message });
            throw e;
        }
        const slots = computeSlots(cfg, date, await fetchConfirmedForDate(productId, date));
        res.json({ date, slots: slots.map(s => ({ start: s.start, end: s.end })) });
    } catch (error: any) {
        console.error('[Lenco Public Slots] Error:', error);
        res.status(500).json({ error: 'Failed to fetch slots', details: error.message });
    }
};

/**
 * Shared core for logging a wallet-deposit intent (PENDING cashbook entry +
 * PENDING product_sales/product_bookings) ahead of a Lenco checkout.
 *
 * `allowPastBooking` lets the internal, authenticated dashboard flow (New Sale →
 * MoneyWise POS) log a booking with a check-in date in the past — e.g. a guest
 * who already checked in is now paying via mobile money. The public, anonymous
 * customer portal (PublicPay / PublicPaymentLink) always books forward, so it
 * keeps the restriction. Either way, double-booking is still blocked: the
 * overlap check against existing CONFIRMED stays always runs.
 */
const logWalletDepositIntentCore = async (req: Request, res: Response, allowPastBooking: boolean) => {
    // Hoisted above the try block so the catch handler can still capture a
    // `_failed` event with the right feature/workflow_id if something throws.
    let feature = 'wallet_deposit';
    let analyticsBase: { feature: string; workflow_id: string; organization_id: string; user_id: string; [key: string]: any } =
        { feature, workflow_id: 'unknown', organization_id: 'unknown', user_id: (req as any).user?.id || 'anonymous' };
    try {
        const { reference, purpose, amount, walletId, customerName, customerPhone, customerEmail, items, paymentLinkToken, orderDetails, voucherCode } = req.body;

        if (!reference || !purpose || !walletId) {
            return res.status(400).json({ error: 'reference, purpose, and walletId are required' });
        }

        // Fetch organization_id from wallet
        const { data: wallet, error: walletError } = await supabase
            .from('organization_wallets')
            .select('organization_id')
            .eq('id', walletId)
            .single();

        if (walletError || !wallet) {
            return res.status(404).json({ error: 'Wallet not found' });
        }

        // Derive the feature bucket from context: a one-time payment link, the
        // authenticated POS flow, or the general public/internal wallet deposit.
        feature = paymentLinkToken ? 'payment_link_checkout' : allowPastBooking ? 'pos_sale' : 'wallet_deposit';
        analyticsBase = {
            feature,
            workflow_id: reference,
            organization_id: wallet.organization_id,
            user_id: (req as any).user?.id || 'anonymous',
        };
        captureEvent(`${feature}_intent_started`, {
            ...analyticsBase,
            status: 'started',
            amount: amount || 0,
            item_count: Array.isArray(items) ? items.length : 0,
        });

        // --- Booking pre-validation (before logging anything) --------------------
        // Booking items carry check_in/check_out. Validate the dates, recompute the
        // price server-side (anti-tamper), and reject early if the range overlaps an
        // already-CONFIRMED stay — so a rejection never leaves an orphan intent.
        const bookingItems: any[] = Array.isArray(items) ? items.filter((it: any) => it?.check_in && it?.check_out) : [];
        const bookingPrices: Record<string, number> = {};
        const nightsOf = (ci: string, co: string) =>
            Math.round((Date.parse(`${co}T00:00:00Z`) - Date.parse(`${ci}T00:00:00Z`)) / 86400000);
        if (bookingItems.length > 0) {
            const ids = [...new Set(bookingItems.map((b: any) => b.id))];
            // In kwacha (a dollar product at today's rate). A dollar product with no rate to convert it is refused, never priced at its dollar number.
            const kwPrices = await productPrices(ids as string[]);
            for (const id of ids as string[]) {
                const k = kwPrices.get(id);
                if (k) bookingPrices[id] = k.zmw;
                else if (kwPrices.size < ids.length) return res.status(503).json({ error: 'Dollar prices can’t be charged right now (no dollar rate is set). Please try again later.' });
            }

            const todayStr = new Date().toISOString().split('T')[0];
            for (const b of bookingItems) {
                const ci = String(b.check_in), co = String(b.check_out);
                if (!/^\d{4}-\d{2}-\d{2}$/.test(ci) || !/^\d{4}-\d{2}-\d{2}$/.test(co) || co <= ci) {
                    return res.status(400).json({ error: 'Invalid booking dates.' });
                }
                if (ci < todayStr && !allowPastBooking) {
                    return res.status(400).json({ error: 'Check-in date cannot be in the past.' });
                }
                // Half-open overlap against confirmed stays for this product.
                const { data: clashes } = await supabase
                    .from('product_bookings')
                    .select('id')
                    .eq('product_id', b.id)
                    .eq('status', 'CONFIRMED')
                    .lt('check_in', co)
                    .gt('check_out', ci)
                    .limit(1);
                if (clashes && clashes.length > 0) {
                    return res.status(409).json({ error: 'Sorry, those dates have just been booked. Please choose different dates.' });
                }
            }
        }

        // --- Appointment pre-validation -----------------------------------------
        // Appointment lines carry appointment_date + appointment_time. The slot must
        // still be offered (open hours, notice, capacity); price is server-side.
        const apptItems: any[] = Array.isArray(items) ? items.filter((it: any) => it?.appointment_date && it?.appointment_time) : [];
        const apptInfo: Record<string, { price: number; duration: number; cfg: any }> = {};
        // For a service with hairdressers: who will do each booked slot (chosen by the client, or the free one for "any").
        const apptStaff: Record<string, { staffId: string; any: boolean; duration: number } | null> = {};
        // A deposit the client chose to pay now instead of the full price (checked against what the service offers), by booked slot.
        const apptDeposit: Record<string, number | null> = {};
        const apptDepositOptions: Record<string, unknown> = {};
        if (apptItems.length > 0) {
            const ids = [...new Set(apptItems.map((a: any) => a.id))];
            const { data: prods } = await supabase.from('products')
                .select('id, price, product_type, is_active, appointment_config, deposit_options').in('id', ids).eq('organization_id', wallet.organization_id);
            const apptKw = await productPrices(ids as string[], wallet.organization_id);
            for (const p of (prods || []) as any[]) {
                if (p.product_type !== 'SERVICE_APPOINTMENT' || !p.is_active) continue;
                const k = apptKw.get(p.id);
                if (!k) return res.status(503).json({ error: 'Dollar prices can’t be charged right now (no dollar rate is set). Please try again later.' });
                apptInfo[p.id] = { price: k.zmw, duration: resolveConfig(p.appointment_config).duration_minutes, cfg: p.appointment_config };
                apptDepositOptions[p.id] = p.deposit_options;
            }
            for (const a of apptItems) {
                if (!apptInfo[a.id]) return res.status(400).json({ error: 'This service is not available for appointments.' });
                let assigned: Awaited<ReturnType<typeof assignStaff>> = null;
                try { assigned = await assignStaff(wallet.organization_id, a.id, String(a.appointment_date), String(a.appointment_time), typeof a.staff_profile_id === 'string' ? a.staff_profile_id : null); }
                catch (e: any) { if (e instanceof SalonError) return res.status(e.httpStatus).json({ error: e.message }); throw e; }
                apptStaff[`${a.id}|${a.appointment_date}|${a.appointment_time}`] = assigned;
                try { apptDeposit[`${a.id}|${a.appointment_date}|${a.appointment_time}`] = checkDeposit({ price: apptInfo[a.id].price, deposit_options: apptDepositOptions[a.id] }, a.deposit_amount); }
                catch (e: any) { if (e instanceof SalonError) return res.status(e.httpStatus).json({ error: e.message }); throw e; }
                if (assigned) continue; // a staffed service is checked against the hairdresser's own time
                const slot = await isSlotAvailable(a.id, apptInfo[a.id].cfg, String(a.appointment_date), String(a.appointment_time));
                if (!slot) return res.status(409).json({ error: 'Sorry, that time slot is no longer available. Please choose another.' });
            }
        }

        // Buyer answers to each product's checkout_fields. Validated against the stored field
        // definitions (never trusted from the client) before any intent is written.
        const responsesByProduct: Record<string, { id: string; label: string; value: string }[]> = {};
        if (Array.isArray(items) && items.length > 0) {
            const pids = [...new Set(items.map((it: any) => it?.id).filter(Boolean))];
            const { data: fprods } = await supabase.from('products').select('id, name, checkout_fields').in('id', pids).eq('organization_id', wallet.organization_id);
            for (const p of (fprods || []) as any[]) {
                const defs = sanitizeCheckoutFields(p.checkout_fields);
                if (defs.length === 0) continue;
                const item = items.find((it: any) => it?.id === p.id);
                const given = (item?.responses && typeof item.responses === 'object') ? item.responses : {};
                const answers: { id: string; label: string; value: string }[] = [];
                for (const f of defs) {
                    const value = String(given[f.id] ?? '').trim().slice(0, 200);
                    if (!value) {
                        if (f.required) return res.status(400).json({ error: `Please fill in "${f.label}" for ${p.name}.` });
                        continue;
                    }
                    if (f.type === 'select' && !(f.options || []).includes(value)) {
                        return res.status(400).json({ error: `Invalid choice for "${f.label}" on ${p.name}.` });
                    }
                    answers.push({ id: f.id, label: f.label, value });
                }
                responsesByProduct[p.id] = answers;
            }
        }

        // --- Reward voucher (the public store only) -----------------------------------------------------------
        // The discount is worked out HERE from the database's prices and the voucher's own terms, never from what the browser says it
        // is, and the voucher is held for this reference (released if recording the sale fails, used when the payment is confirmed).
        let voucherNet: number | null = null;
        let voucherUnits: number[] = [];
        let voucherShare: number[] = [];
        let voucherApplied: { title: string; discount: number } | null = null;
        if (voucherCode) {
            if (allowPastBooking || paymentLinkToken) return res.status(400).json({ error: 'A reward can’t be used on this kind of payment yet.' });
            if (bookingItems.length > 0 || apptItems.length > 0) return res.status(400).json({ error: 'A reward can’t be used on a booking or appointment yet.' });
            try {
                const lines = await rewardsService.trustedLines(wallet.organization_id, (Array.isArray(items) ? items : []).map((i: any) => ({ id: i?.id, quantity: i?.quantity })));
                if (lines.length !== (Array.isArray(items) ? items.length : 0)) return res.status(400).json({ error: 'Some items in your order aren’t valid.' });
                const held = await rewardsService.reserveVoucher(wallet.organization_id, String(voucherCode), reference, lines);
                voucherUnits = lines.map((l) => l.unit_price);
                voucherShare = allocateDiscount(held.terms, lines, held.discount);
                voucherNet = Math.round((lines.reduce((s, l) => s + l.unit_price * l.quantity, 0) - held.discount) * 100) / 100;
                voucherApplied = { title: held.title, discount: held.discount };
            } catch (e: any) {
                if (e instanceof RewardsError) return res.status(e.httpStatus).json({ error: e.message });
                throw e;
            }
        }

        // --- A plain public-store order is never recorded for less than the products cost -----------------------------------
        // The browser sends the price of each item and the order total; a customer (or a script) could send less than the price and the sale
        // would be recorded, and the goods released, for that smaller amount. Every plain item (no booking, appointment or voucher, and not a
        // pay link or till sale) must be at least its database price (a dollar product at today's rate, 2% slack), and the total at least the
        // sum of those. Items with no fixed price (donations, open quotes) are the payer's choice and are left alone.
        if (!voucherCode && !paymentLinkToken && !allowPastBooking && Array.isArray(items) && items.length > 0) {
            const plain = items.filter((it: any) => it?.id && !(it.check_in && it.check_out) && !(it.appointment_date && it.appointment_time));
            if (plain.length > 0) {
                const kw = await productPrices([...new Set(plain.map((it: any) => String(it.id)))], wallet.organization_id);
                let floor = 0;
                for (const it of plain) {
                    const k = kw.get(String(it.id));
                    if (!k || !(k.zmw > 0)) continue;
                    const slack = k.currency === 'USD' ? 0.98 : 1;
                    const qty = Math.max(0, Number(it.quantity) || 0);
                    if ((Number(it.price) || 0) + 0.01 < k.zmw * slack) return res.status(409).json({ error: 'A price in your order has changed. Please refresh the page and try again.' });
                    floor += k.zmw * slack * qty;
                }
                if ((Number(amount) || 0) + 0.01 < Math.round(floor * 100) / 100) return res.status(409).json({ error: 'The order total doesn’t match the prices. Please refresh the page and try again.' });
            }
        }

        const { error } = await supabase.from('cashbook_entries').insert({
            organization_id: wallet.organization_id,
            entry_type: 'INFLOW',
            account_type: 'MONEYWISE_WALLET',
            description: `PENDING_INTENT: ${purpose} | Ref: ${reference}`,
            debit: voucherNet ?? (amount || 0),
            credit: 0,
            balance_after: 0,
            date: new Date().toISOString().split('T')[0],
            status: 'PENDING',
            wallet_id: walletId,
            // Store the merchant reference on the indexed column so the webhook and
            // periodic sync match this intent directly instead of via description LIKE.
            external_reference: reference
        });

        if (error) {
            // Unique index uniq_cashbook_inflow_per_reference: a retried initiation
            // with the same reference means the intent is already logged — idempotent.
            if (error.message?.includes('uniq_cashbook_inflow_per_reference')) {
                return res.json({ message: 'Intent already logged', ...(voucherApplied ? { voucher: { ...voucherApplied, net: voucherNet } } : {}) });
            }
            if (voucherApplied) await rewardsService.releaseVoucherForReference(reference).catch(() => undefined);
            throw error;
        }

        // A credit invoice's pay link: the sale + any stay were recorded when the invoice was issued, so paying it
        // must not log them a second time.
        let isCreditInvoiceLink = false;
        if (paymentLinkToken) {
            const { data: cl } = await supabase.from('payment_links').select('credit_invoice_id').eq('token', paymentLinkToken).maybeSingle();
            isCreditInvoiceLink = !!cl?.credit_invoice_id;
        }

        // Log pending product sales + booking reservations if present
        if (!isCreditInvoiceLink && items && Array.isArray(items) && items.length > 0) {
            // Booking lines store nights as quantity and a server-recomputed amount.
            const salesData = items.map((item: any, idx: number) => {
                const isBooking = !!(item.check_in && item.check_out);
                const isAppt = !isBooking && !!apptInfo[item.id] && !!(item.appointment_date && item.appointment_time);
                const qty = isBooking ? nightsOf(String(item.check_in), String(item.check_out)) : isAppt ? 1 : Number(item.quantity);
                const deposit = isAppt ? apptDeposit[`${item.id}|${item.appointment_date}|${item.appointment_time}`] ?? null : null;
                const unit = isBooking ? (bookingPrices[item.id] ?? (Number(item.price) || 0)) : isAppt ? (deposit ?? apptInfo[item.id].price) : Number(item.price);
                return {
                    is_deposit: deposit != null,
                    organization_id: wallet.organization_id,
                    product_id: item.id,
                    customer_name: customerName || 'Anonymous',
                    customer_phone: customerPhone || 'N/A',
                    customer_email: (customerEmail && String(customerEmail).trim()) || null,
                    quantity: qty,
                    // With a voucher: the database's price less this line's share of the discount (the lines add up to what is paid).
                    amount_paid: voucherNet !== null ? Math.round((voucherUnits[idx] * qty - voucherShare[idx]) * 100) / 100 : Math.round(unit * qty * 100) / 100,
                    reference: reference,
                    status: 'PENDING',
                    // Store the delivery details captured at checkout (address, mode, rider service).
                    // Stored on every line item in the purchase so the inflow drawer can surface them.
                    order_details: orderDetails ? JSON.parse(JSON.stringify(orderDetails)) : null,
                    customer_responses: responsesByProduct[item.id]?.length ? responsesByProduct[item.id] : null,
                };
            });

            const { error: salesError } = await supabase
                .from('product_sales')
                .insert(salesData);

            if (salesError) {
                console.error('[Lenco Public Intent] Error logging product sales:', salesError);
            }

            // Hold the booking reservations as PENDING. These do NOT block dates yet —
            // confirmBookingsForReference flips them to CONFIRMED only once paid.
            if (bookingItems.length > 0) {
                const bookingsData = bookingItems.map((b: any) => {
                    const nights = nightsOf(String(b.check_in), String(b.check_out));
                    const unit = bookingPrices[b.id] ?? (Number(b.price) || 0);
                    return {
                        organization_id: wallet.organization_id,
                        product_id: b.id,
                        reference: reference,
                        customer_name: customerName || 'Anonymous',
                        customer_phone: customerPhone || 'N/A',
                        check_in: b.check_in,
                        check_out: b.check_out,
                        nights,
                        amount: Math.round(unit * nights * 100) / 100,
                        status: 'PENDING'
                    };
                });
                const { error: bookingErr } = await supabase
                    .from('product_bookings')
                    .insert(bookingsData);
                if (bookingErr) {
                    console.error('[Lenco Public Intent] Error logging product bookings:', bookingErr);
                }
            }

            // Hold appointment slots as PENDING (nothing is blocked until paid).
            if (apptItems.length > 0) {
                const minToTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
                const apptData = apptItems.map((a: any) => {
                    const [h, m] = String(a.appointment_time).split(':').map(Number);
                    const startMin = h * 60 + m;
                    const assigned = apptStaff[`${a.id}|${a.appointment_date}|${a.appointment_time}`];
                    return {
                        organization_id: wallet.organization_id,
                        product_id: a.id,
                        reference,
                        customer_name: customerName || 'Anonymous',
                        customer_phone: customerPhone || 'N/A',
                        appointment_date: a.appointment_date,
                        start_time: minToTime(startMin),
                        end_time: minToTime(startMin + (assigned?.duration ?? apptInfo[a.id].duration)),
                        staff_profile_id: assigned?.staffId ?? null,
                        staff_any: assigned?.any ?? false,
                        // What is paid now (the deposit or the whole price) and the deposit chosen; the amount stays the full price.
                        paid_amount: apptDeposit[`${a.id}|${a.appointment_date}|${a.appointment_time}`] ?? apptInfo[a.id].price,
                        deposit_amount: apptDeposit[`${a.id}|${a.appointment_date}|${a.appointment_time}`] ?? null,
                        amount: apptInfo[a.id].price,
                        status: 'PENDING',
                    };
                });
                const { error: apptErr } = await supabase.from('product_appointments').insert(apptData);
                if (apptErr) console.error('[Lenco Public Intent] Error logging product appointments:', apptErr);
            }
        }

        // One-time payment link: tie this checkout's reference to the link so the
        // finalization can flip it to PAID (single-use auto-deactivation).
        if (paymentLinkToken) {
            const { error: linkError } = await supabase
                .from('payment_links')
                .update({ reference })
                .eq('token', paymentLinkToken)
                .eq('status', 'ACTIVE');
            if (linkError) {
                console.error('[Lenco Public Intent] Error stamping payment link reference:', linkError);
            }
        }

        captureEvent(`${feature}_intent_logged`, { ...analyticsBase, status: 'succeeded', ...(voucherApplied ? { voucher: true } : {}) });
        trackFlow('started', {
            reference, organizationId: wallet.organization_id, userId: (req as any).user?.id,
            flow: paymentLinkToken ? 'payment_link' : allowPastBooking ? 'pos_sale' : undefined,
        });
        res.json({ message: 'Intent logged successfully', ...(voucherApplied ? { voucher: { ...voucherApplied, net: voucherNet } } : {}) });
    } catch (error: any) {
        console.error('[Lenco Public Intent] Error:', error);
        captureEvent(`${feature}_intent_failed`, {
            ...analyticsBase,
            status: 'failed',
            error_code: error?.code || 'UNKNOWN',
            error_message: String(error?.message || error).slice(0, 500),
        });
        res.status(500).json({ error: 'Failed to log wallet deposit intent', details: error.message });
    }
};

/** Public, anonymous customer checkout (PublicPay / PublicPaymentLink) — forward-booking only. */
export const logPublicWalletDepositIntent = (req: Request, res: Response) =>
    logWalletDepositIntentCore(req, res, false);

/**
 * Authenticated dashboard checkout (New Sale → MoneyWise POS) — allows a past
 * check-in date for retrospective bookings. Verifies the target wallet belongs
 * to the caller's own organization before logging anything, since the public
 * core trusts `walletId` from the request body.
 */
export const logInternalWalletDepositIntent = async (req: Request, res: Response) => {
    const organizationId = (req as any).user?.organization_id;
    const { walletId } = req.body;
    if (!organizationId) {
        return res.status(400).json({ error: 'User organization context missing' });
    }
    if (!walletId) {
        return res.status(400).json({ error: 'walletId is required' });
    }
    const { data: wallet, error } = await supabase
        .from('organization_wallets')
        .select('organization_id')
        .eq('id', walletId)
        .single();
    if (error || !wallet || wallet.organization_id !== organizationId) {
        return res.status(404).json({ error: 'Wallet not found' });
    }
    return logWalletDepositIntentCore(req, res, true);
};

/**
 * Public: server-initiate a mobile money collection for the own-UX checkout
 * (replacing the LencoPay widget). The caller has already logged the PENDING
 * intent via /public-wallet-deposit-intent, so this only fires the Lenco charge
 * and returns the pay-offline collection; the frontend then polls the existing
 * /public-verify-status/:reference, which finalizes the ledger + commission sweep
 * exactly as the widget path did.
 *
 * Amount is the GROSS the customer pays (subtotal + platform fee), matching what
 * the widget charged — the intent stores the net subtotal, so finalization
 * derives and sweeps the same commission.
 */
const VALID_MOMO_OPERATORS = ['airtel', 'mtn', 'zamtel', 'tnm'];

/** Resolve {organizationId, secretKey} from a public walletId — shared by every public-collection endpoint. */
async function resolveOrgFromWallet(walletId: string): Promise<{ organizationId: string; secretKey?: string; hasOwnKey?: boolean } | null> {
    const { data: wallet, error: walletError } = await supabase
        .from('organization_wallets')
        .select('organization_id')
        .eq('id', walletId)
        .single();
    if (walletError || !wallet) return null;

    const { data: org } = await supabase
        .from('organizations')
        .select('lenco_secret_key')
        .eq('id', wallet.organization_id)
        .maybeSingle();

    return { organizationId: wallet.organization_id, secretKey: org?.lenco_secret_key || process.env.LENCO_SECRET_KEY, hasOwnKey: !!org?.lenco_secret_key };
}

/**
 * The Collections API has no account parameter — funds settle into whichever Lenco
 * account owns the secret key. An org without its own key would fall back to the
 * master key and its customers' money would land in the master's default account
 * (Blue Opus, Jul–Sep 2026: payments settled into the "BLUE OPUS DEMO" account
 * instead of the merchant's own till). Only offer the own-UX checkout to orgs that
 * have their own key; everyone else stays on the LencoPay widget.
 */
function collectionsApiEnabledFor(org: { lenco_secret_key?: string | null } | null | undefined): boolean {
    return process.env.LENCO_COLLECTIONS_API_ENABLED === 'true' && !!org?.lenco_secret_key;
}

export const initiatePublicMobileMoneyCollection = async (req: Request, res: Response) => {
    try {
        const { reference, amount, phone, operator, walletId } = req.body;

        if (!reference || !amount || !phone || !operator || !walletId) {
            return res.status(400).json({ error: 'reference, amount, phone, operator, and walletId are required' });
        }
        if (!VALID_MOMO_OPERATORS.includes(operator)) {
            return res.status(400).json({ error: `operator must be one of: ${VALID_MOMO_OPERATORS.join(', ')}` });
        }

        const resolved = await resolveOrgFromWallet(walletId);
        if (!resolved) return res.status(404).json({ error: 'Wallet not found' });
        // Never charge a customer through the master key: the money would settle
        // into the master's default account, not this merchant's (see collectionsApiEnabledFor).
        // This includes Blue Opus: the master key's default settlement account is the Lenco "BLUE OPUS- MONEYWISE
        // BLUE OPUS DEMO" account (till 3760162), NOT Blue Opus's own account (till 9838830) — exempting it
        // misrouted K404 on 2026-11-09/10. Blue Opus needs its own secret key (organizations.lenco_secret_key)
        // for the merchant behind c567f569 before it can use direct checkout.
        if (!resolved.hasOwnKey) {
            return res.status(409).json({ error: 'Direct mobile money checkout is not available for this business. Please pay with the standard checkout.' });
        }

        let collection: any;
        try {
            collection = await LencoService.initiateMobileMoneyCollection({
                amount: Number(amount),
                reference,
                phone,
                operator
            }, resolved.secretKey);
        } catch (initError: any) {
            if (!initError?.outcomeUnknown) throw initError;
            // Lenco didn't answer in time (or 5xx) — the charge may exist and the prompt may
            // already be on the customer's phone. Re-check by reference; only treat it as a
            // failure when Lenco confirms it. Otherwise hand the client a pending collection so
            // it polls verify-status like any other prompt.
            let rechecked: any = null;
            try {
                // Capped: the initiate call already spent up to 25s of the 45s function budget.
                rechecked = await Promise.race([
                    LencoService.getCollectionStatus(reference, resolved.secretKey),
                    new Promise((_, reject) => setTimeout(() => reject(new Error('re-check timed out after 8s')), 8000)),
                ]);
            } catch (checkError: any) {
                console.error('[Lenco Public Collection] Re-check after timeout failed:', checkError.message);
            }
            if (rechecked?.status === 'failed') {
                throw new Error(rechecked.reasonForFailure || 'Mobile money payment could not be started');
            }
            console.warn(`[Lenco Public Collection] Initiate outcome unknown for ${reference}; re-check status=${rechecked?.status || 'not found yet'} — returning pending`);
            captureEvent('payment_link_collection_initiated', {
                feature: 'payment_link_checkout', workflow_id: reference, organization_id: resolved.organizationId,
                user_id: 'anonymous', status: 'started', amount: Number(amount), payment_method: 'mobile-money',
                outcome_unknown: true,
            });
            return res.status(202).json({
                success: true,
                outcomeUnknown: true,
                data: rechecked && rechecked.status ? rechecked : { status: 'pending', reference },
            });
        }

        captureEvent('payment_link_collection_initiated', {
            feature: 'payment_link_checkout', workflow_id: reference, organization_id: resolved.organizationId,
            user_id: 'anonymous', status: 'started', amount: Number(amount), payment_method: 'mobile-money',
        });

        return res.json({ success: true, data: collection });
    } catch (error: any) {
        console.error('[Lenco Public Collection] Initiate error:', error.message);
        const upstream = Number(error?.upstreamStatus);
        trackFlow('failed', {
            reference: String(req.body?.reference || ''),
            failureType: upstream >= 400 && upstream < 500 ? 'declined' : 'system_error',
            errorCode: upstream ? `lenco_${upstream}` : 'initiate_failed',
        });
        return res.status(500).json({ error: error.message || 'Failed to initiate mobile money collection' });
    }
};

/**
 * Public: resolve the account holder name for a mobile money number before
 * charging it — same trust signal the internal disbursement wizard shows
 * ("Account Holder: ..."), so the customer can confirm it's really their line
 * before we send a prompt to it.
 */
export const resolvePublicMobileMoneyName = async (req: Request, res: Response) => {
    try {
        const { phone, operator, walletId } = req.body;
        if (!phone || !operator || !walletId) {
            return res.status(400).json({ error: 'phone, operator, and walletId are required' });
        }
        if (!VALID_MOMO_OPERATORS.includes(operator)) {
            return res.status(400).json({ error: `operator must be one of: ${VALID_MOMO_OPERATORS.join(', ')}` });
        }

        const resolved = await resolveOrgFromWallet(walletId);
        if (!resolved) return res.status(404).json({ error: 'Wallet not found' });

        const account = await LencoService.resolveMobileMoney(phone, operator, resolved.secretKey);
        return res.json({ success: true, accountName: account.accountName });
    } catch (error: any) {
        console.error('[Lenco Public Collection] Resolve name error:', error.message);
        const upstream = Number(error.upstreamStatus);
        if (upstream >= 400 && upstream < 500) {
            return res.status(400).json({
                error: /invalid phone/i.test(error.message || '')
                    ? 'This mobile money number looks incomplete or invalid. Check it and try again.'
                    : (error.message || 'Could not verify this number'),
                code: 'INVALID_PHONE',
            });
        }
        return res.status(500).json({ error: error.message || 'Could not verify this number' });
    }
};

/**
 * Public: explicit customer-initiated "give up waiting" on a not-yet-confirmed
 * collection attempt.
 *
 * IMPORTANT: this does NOT cancel anything on Lenco's side — the Collections API
 * has no cancel-collection endpoint, so once a mobile money prompt has been sent
 * to the telco it will still arrive on the customer's phone regardless of what
 * happens here. This endpoint therefore does not delete the PENDING intent
 * (cashbook entry / product sales / bookings): if the customer approves the
 * prompt anyway after "cancelling" in our UI, the webhook must still be able to
 * find the PENDING row and finalize it in place (ledger + product revenue
 * routing + booking confirmation + payment-link PAID flip). Deleting it early
 * previously caused a late approval to land as an orphaned generic inflow with
 * none of that product-level bookkeeping. Genuine abandonment is still cleaned
 * up later by the existing 15-minute grace-window logic in verifyCollectionStatus.
 */
export const cancelPublicCollectionIntent = async (req: Request, res: Response) => {
    try {
        const { reference } = req.body;
        if (!reference) {
            return res.status(400).json({ error: 'reference is required' });
        }

        trackFlow('failed', { reference: String(reference), failureType: 'customer_cancelled', errorCode: 'cancelled_by_customer' });
        captureEvent('payment_collection_cancelled_by_customer', {
            feature: 'payment_collection', workflow_id: reference, organization_id: 'unknown', user_id: 'anonymous',
        });

        return res.json({ success: true });
    } catch (error: any) {
        console.error('[Lenco Public Collection] Cancel error:', error.message);
        return res.status(500).json({ error: error.message || 'Failed to cancel payment' });
    }
};

/**
 * ===========================================================================
 * Quick Link — a lightweight, amount-first payment link keyed by a friendly
 * per-org username (e.g. /pay/blueopus) rather than a wallet UUID. Always
 * resolves to the organization's Main wallet (every org has exactly one,
 * created at signup — see onboarding.controller.ts). No product catalogue.
 * See supabase/migrations/20260728160000_quick_link.sql.
 * ===========================================================================
 */

/** Public context for a Quick Link: org branding + Main wallet's Lenco config. */
export const getQuickLinkContext = async (req: Request, res: Response) => {
    const { username } = req.params;
    if (!username) {
        return res.status(400).json({ error: 'username is required' });
    }

    try {
        const { data: org, error: orgError } = await supabase
            .from('organizations')
            .select('id, name, logo_url, lenco_subaccount_id, lenco_public_key, lenco_secret_key, payment_test_mode')
            .eq('public_username', username)
            .maybeSingle();

        if (orgError) {
            console.error('[Lenco Quick Link] Org lookup error:', orgError);
            return res.status(503).json({ error: 'Payment service is busy, please try again' });
        }
        if (!org) {
            return res.status(404).json({ error: 'This payment link could not be found' });
        }

        const { data: wallet, error: walletError } = await supabase
            .from('organization_wallets')
            .select('id, name')
            .eq('organization_id', org.id)
            .eq('is_main', true)
            .maybeSingle();

        if (walletError || !wallet) {
            return res.status(404).json({ error: 'This business has no payment wallet set up yet' });
        }

        res.json({
            organization: { id: org.id, name: org.name, logo_url: org.logo_url || null },
            wallet: {
                id: wallet.id,
                name: wallet.name,
                lenco_subaccount_id: org.lenco_subaccount_id || null,
                lenco_public_key: org.lenco_public_key || null,
                payment_test_mode: org.payment_test_mode || false
            },
            collections_api_enabled: collectionsApiEnabledFor(org),
            // Card payments through the business's own Lipila wallet (on for businesses that have saved a key and switched cards on).
            card_enabled: await cardsEnabledFor(org.id)
        });
    } catch (error: any) {
        console.error('[Lenco Quick Link] Context error:', error);
        res.status(500).json({ error: 'Internal server error', details: error.message });
    }
};

// Seeded once per org, the first time its purpose list is empty. Ranking after
// that is driven entirely by increment_quick_link_purpose_usage (usage_count).
const DEFAULT_QUICK_LINK_PURPOSES: Array<{ label: string; bucket: 'REVENUE' | 'ASSET' | 'LIABILITY' | 'OTHER' }> = [
    { label: 'Buying Products/Services', bucket: 'REVENUE' },
    { label: 'Paying Back Debt', bucket: 'ASSET' },
    { label: 'Advance / Deposit Payment', bucket: 'LIABILITY' },
    { label: 'Donation / Gift', bucket: 'REVENUE' },
];

/** Public: the org's purpose tags, ranked by usage (seeds sensible defaults on first use). */
export const getQuickLinkPurposes = async (req: Request, res: Response) => {
    const { username } = req.params;
    if (!username) {
        return res.status(400).json({ error: 'username is required' });
    }

    try {
        const { data: org } = await supabase
            .from('organizations')
            .select('id')
            .eq('public_username', username)
            .maybeSingle();

        if (!org) {
            return res.status(404).json({ error: 'This payment link could not be found' });
        }

        let { data: purposes } = await supabase
            .from('quick_link_purposes')
            .select('id, label')
            .eq('organization_id', org.id)
            .order('usage_count', { ascending: false })
            .order('is_default', { ascending: false })
            .order('created_at', { ascending: true });

        if (!purposes || purposes.length === 0) {
            const { data: seeded, error: seedError } = await supabase
                .from('quick_link_purposes')
                .insert(DEFAULT_QUICK_LINK_PURPOSES.map(p => ({
                    organization_id: org.id,
                    label: p.label,
                    bucket: p.bucket,
                    is_default: true
                })))
                .select('id, label');

            if (seedError) {
                console.error('[Lenco Quick Link] Seed purposes error:', seedError);
            } else {
                purposes = seeded;
            }
        }

        res.json({ purposes: purposes || [] });
    } catch (error: any) {
        console.error('[Lenco Quick Link] Purposes error:', error);
        res.status(500).json({ error: 'Internal server error', details: error.message });
    }
};

/**
 * Public: log a Quick Link payment intent. Same PENDING cashbook-entry shape
 * as logWalletDepositIntentCore, minus any product/booking handling (Quick
 * Link never has products), plus a quick_link_payments tracking row so the
 * webhook can learn the chosen purpose and classify the inflow *after* the
 * payment is confirmed — never on the payer's critical path.
 */
export const initiateQuickLinkIntent = async (req: Request, res: Response) => {
    try {
        const { reference, amount, walletId, purpose, isCustomPurpose, payerPhone, referralCode } = req.body;
        if (!reference || !amount || !walletId || !purpose) {
            return res.status(400).json({ error: 'reference, amount, walletId, and purpose are required' });
        }

        const { data: wallet, error: walletError } = await supabase
            .from('organization_wallets')
            .select('organization_id')
            .eq('id', walletId)
            .single();

        if (walletError || !wallet) {
            return res.status(404).json({ error: 'Wallet not found' });
        }

        const { error: entryError } = await supabase.from('cashbook_entries').insert({
            organization_id: wallet.organization_id,
            entry_type: 'INFLOW',
            account_type: 'MONEYWISE_WALLET',
            description: `PENDING_INTENT: ${purpose} | Ref: ${reference}`,
            debit: amount,
            credit: 0,
            balance_after: 0,
            date: new Date().toISOString().split('T')[0],
            status: 'PENDING',
            wallet_id: walletId,
            external_reference: reference
        });

        if (entryError) {
            // Unique index uniq_cashbook_inflow_per_reference: a retried initiation
            // with the same reference means the intent is already logged — idempotent.
            if (entryError.message?.includes('uniq_cashbook_inflow_per_reference')) {
                return res.json({ message: 'Intent already logged' });
            }
            throw entryError;
        }

        const trackingRow = {
            reference,
            organization_id: wallet.organization_id,
            wallet_id: walletId,
            purpose_label: purpose,
            is_custom: !!isCustomPurpose
        };
        // Who paid and which friend's invite brought them (Rewards). Kept optional: if those columns aren't there yet,
        // the purpose-tracking row is still written exactly as before.
        const payer = normalizeZambiaPhone(typeof payerPhone === 'string' ? payerPhone : '');
        const refCode = typeof referralCode === 'string' ? referralCode.trim().toUpperCase().slice(0, 12) : '';
        let { error: trackingError } = await supabase.from('quick_link_payments').insert({
            ...trackingRow,
            ...(/^0\d{9}$/.test(payer) ? { payer_phone: payer } : {}),
            ...(refCode ? { referral_code: refCode } : {}),
        });
        if (trackingError && (payer || refCode)) {
            ({ error: trackingError } = await supabase.from('quick_link_payments').insert(trackingRow));
        }
        if (trackingError) {
            // Non-fatal — the payment intent itself is already logged; worst case
            // is this one transaction doesn't get learned/auto-classified.
            console.error('[Lenco Quick Link] Failed to log purpose tracking row:', trackingError);
        }

        trackFlow('started', { reference, organizationId: wallet.organization_id, flow: 'quick_pay' });
        captureEvent('quick_link_intent_logged', {
            feature: 'quick_link_checkout', workflow_id: reference, organization_id: wallet.organization_id,
            user_id: 'anonymous', status: 'succeeded', amount: Number(amount),
        });

        res.json({ message: 'Intent logged successfully' });
    } catch (error: any) {
        console.error('[Lenco Quick Link] Intent error:', error);
        res.status(500).json({ error: 'Failed to log quick link intent', details: error.message });
    }
};

/**
 * Fetch details of a completed product sale to regenerate a receipt
 */
export const getSaleReceiptDetails = async (req: Request, res: Response) => {
    try {
        const { entryId } = req.params;
        const organizationId = (req as any).user.organization_id;

        if (!organizationId) {
            return res.status(400).json({ error: 'User organization context missing' });
        }

        // 1. Fetch cashbook entry
        const { data: entry, error: entryError } = await supabase
            .from('cashbook_entries')
            .select('*')
            .eq('id', entryId)
            .eq('organization_id', organizationId)
            .single();

        if (entryError || !entry) {
            return res.status(404).json({ error: 'Cashbook entry not found' });
        }

        // 2. Parse reference from unsanitized description
        // Standard format is: "... | Ref: TKT-MPZZEJOS"
        const refMatch = entry.description.match(/\|\s*Ref:\s*([^\s|]+)/i) || entry.description.match(/Ref:\s*([^\s|]+)/i);
        const reference = refMatch ? refMatch[1].trim() : null;

        if (!reference) {
            return res.status(400).json({ error: 'No transaction reference found in this entry description' });
        }

        // 3. Fetch product sales with this reference
        const { data: sales, error: salesError } = await supabase
            .from('product_sales')
            .select(`
                *,
                products (
                    name,
                    price
                )
            `)
            .eq('reference', reference)
            .eq('organization_id', organizationId);

        if (salesError) {
            return res.status(500).json({ error: 'Failed to fetch product sales details', details: salesError.message });
        }

        if (!sales || sales.length === 0) {
            return res.status(404).json({ error: 'No matching product sales found for this reference' });
        }

        // 4. Fetch organization details
        const { data: org, error: orgError } = await supabase
            .from('organizations')
            .select('name, logo_url')
            .eq('id', organizationId)
            .single();

        if (orgError || !org) {
            return res.status(404).json({ error: 'Organization not found' });
        }

        // Extract customer info (from the first sale item)
        const customerName = sales[0].customer_name || 'Anonymous';
        const customerPhone = sales[0].customer_phone || 'N/A';

        // Format items list
        const items = sales.map((sale: any) => ({
            id: sale.product_id,
            name: sale.products?.name || 'Unknown Product',
            price: Number(sale.products?.price) || Number(sale.amount_paid) / Number(sale.quantity),
            quantity: sale.quantity,
            total: Number(sale.amount_paid)
        }));

        // Calculate subtotal from products
        const subtotal = items.reduce((sum, item) => sum + item.total, 0);
        // Processing fee (tiered platform fee) paid by client
        const processingFee = calculatePlatformFee(subtotal);
        const totalPaid = subtotal + processingFee;

        res.json({
            org: {
                name: org.name,
                logo_url: org.logo_url
            },
            receiptNumber: entry.reference_number || reference.replace('-PUB', ''),
            date: entry.created_at || entry.date,
            reference: reference,
            customerName,
            customerPhone,
            subtotal,
            processingFee,
            totalPaid,
            items
        });
    } catch (error: any) {
        console.error('Error in getSaleReceiptDetails:', error);
        res.status(500).json({ error: 'Internal server error', details: error.message });
    }
};

/**
 * Public endpoint to fetch completed receipts for a phone number under a specific wallet
 */
export const getPublicSalesByPhone = async (req: Request, res: Response) => {
    try {
        const { phone } = req.params;
        const { walletId } = req.query;

        if (!walletId) {
            return res.status(400).json({ error: 'walletId parameter is required' });
        }

        // Find organization linked to the wallet
        const { data: wallet, error: walletError } = await supabase
            .from('organization_wallets')
            .select('organization_id')
            .eq('id', walletId)
            .single();

        if (walletError || !wallet) {
            return res.status(404).json({ error: 'Wallet not found' });
        }

        const organizationId = wallet.organization_id;

        // Clean/normalize the input phone number
        const cleanPhone = phone.replace(/[^0-9]/g, '');
        if (!cleanPhone) {
            return res.status(400).json({ error: 'Invalid phone number format' });
        }

        // Search by raw match or suffix (last 9 digits) to handle international/national formatting
        const phoneSuffix = cleanPhone.length >= 9 ? cleanPhone.substring(cleanPhone.length - 9) : cleanPhone;

        const { data: sales, error: salesError } = await supabase
            .from('product_sales')
            .select(`
                id,
                customer_name,
                customer_phone,
                amount_paid,
                quantity,
                reference,
                created_at,
                products (
                    name
                )
            `)
            .eq('organization_id', organizationId)
            .eq('status', 'COMPLETED')
            .or(`customer_phone.like.%${phoneSuffix}%,customer_phone.eq.${cleanPhone}`);

        if (salesError) {
            return res.status(500).json({ error: 'Failed to fetch receipts', details: salesError.message });
        }

        if (!sales || sales.length === 0) {
            return res.json([]);
        }

        // Group sales by reference (since a single purchase reference can have multiple items)
        const groupedMap: Record<string, any> = {};
        sales.forEach((sale: any) => {
            const ref = sale.reference;
            if (!groupedMap[ref]) {
                groupedMap[ref] = {
                    reference: ref,
                    date: sale.created_at,
                    customerName: sale.customer_name,
                    customerPhone: sale.customer_phone,
                    items: [],
                    totalPaid: 0
                };
            }
            groupedMap[ref].items.push(`${sale.products?.name || 'Product'} (x${sale.quantity})`);
            groupedMap[ref].totalPaid += Number(sale.amount_paid);
        });

        // Convert to array, add the tiered platform fee, and sort by date descending
        const receiptsList = Object.values(groupedMap).map((receipt: any) => {
            const subtotal = receipt.totalPaid;
            const fee = calculatePlatformFee(subtotal);
            receipt.totalPaid = subtotal + fee;
            receipt.itemsText = receipt.items.join(', ');
            return receipt;
        }).sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime());

        res.json(receiptsList);
    } catch (error: any) {
        console.error('Error in getPublicSalesByPhone:', error);
        res.status(500).json({ error: 'Internal server error', details: error.message });
    }
};

/**
 * Public endpoint to fetch receipt details by payment reference
 */
export const getPublicSaleReceiptDetails = async (req: Request, res: Response) => {
    try {
        const { reference } = req.params;

        if (!reference) {
            return res.status(400).json({ error: 'Reference parameter is required' });
        }

        // 1. Fetch completed product sales with this reference
        const { data: sales, error: salesError } = await supabase
            .from('product_sales')
            .select(`
                *,
                products (
                    name,
                    price
                )
            `)
            .eq('reference', reference)
            .eq('status', 'COMPLETED');

        if (salesError) {
            return res.status(500).json({ error: 'Failed to fetch product sales details', details: salesError.message });
        }

        if (!sales || sales.length === 0) {
            return res.status(404).json({ error: 'Receipt not found or payment not completed' });
        }

        const organizationId = sales[0].organization_id;

        // 2. Fetch cashbook entry to retrieve sequence reference number and date
        const { data: entry } = await supabase
            .from('cashbook_entries')
            .select('reference_number, created_at, date')
            .like('description', `%${reference}%`)
            .maybeSingle();

        // 3. Fetch organization details
        const { data: org, error: orgError } = await supabase
            .from('organizations')
            .select('name, logo_url')
            .eq('id', organizationId)
            .single();

        if (orgError || !org) {
            return res.status(404).json({ error: 'Organization not found' });
        }

        const customerName = sales[0].customer_name || 'Anonymous';
        const customerPhone = sales[0].customer_phone || 'N/A';

        const items = sales.map((sale: any) => ({
            id: sale.product_id,
            name: sale.products?.name || 'Unknown Product',
            price: Number(sale.products?.price) || Number(sale.amount_paid) / Number(sale.quantity),
            quantity: sale.quantity,
            total: Number(sale.amount_paid)
        }));

        const subtotal = items.reduce((sum, item) => sum + item.total, 0);
        const processingFee = calculatePlatformFee(subtotal);
        const totalPaid = subtotal + processingFee;

        res.json({
            org: {
                name: org.name,
                logo_url: org.logo_url
            },
            receiptNumber: (entry && entry.reference_number) || reference.replace('-PUB', ''),
            date: (entry && (entry.created_at || entry.date)) || sales[0].created_at,
            reference: reference,
            customerName,
            customerPhone,
            subtotal,
            processingFee,
            totalPaid,
            items
        });
    } catch (error: any) {
        console.error('Error in getPublicSaleReceiptDetails:', error);
        res.status(500).json({ error: 'Internal server error', details: error.message });
    }
};

/**
 * For "Split payment" commission-sweep credits (the MoneyWise platform fee
 * forwarded out of a merchant's collecting sub-account into the settlement
 * merchant's wallet), auto-categorize the resulting inflow as
 * "Transaction Service Revenue" if that account exists in the receiving
 * organization's chart of accounts. This only ever applies to the MoneyWise
 * settlement merchant (Blue Opus Software), since it's the only org that both
 * receives "Split payment" credits and has this account.
 */
/**
 * Look up one of Blue Opus's auto-classified revenue accounts by name.
 *
 * Used to stamp `account_id` ON the ledger row as it is created, rather than
 * patching it in afterwards. createEntry/finalizePendingIntent post the GL
 * journal fire-and-forget; a post-hoc categorization re-post races that async
 * post, and whichever finishes last wins — which is why roughly a third of the
 * commission sweeps ended up credited to Uncategorised / Suspense instead of
 * Transaction Service Revenue. Classifying up front makes both writers produce
 * the same journal, so the race no longer matters.
 */
async function resolveAutoRevenueAccount(orgId: string, name: string): Promise<{ id: string; qb_account_id: string | null } | null> {
    if (orgId !== BLUE_OPUS_ORG_ID) return null;
    const { data } = await supabase
        .from('accounts')
        .select('id, qb_account_id')
        .eq('organization_id', orgId)
        .ilike('name', name)
        .maybeSingle();
    return data || null;
}

async function categorizeSplitPaymentRevenue(orgId: string, entryId: string) {
    if (orgId !== BLUE_OPUS_ORG_ID) return;

    const { data: account } = await supabase
        .from('accounts')
        .select('id, qb_account_id')
        .eq('organization_id', orgId)
        .ilike('name', 'Transaction Service Revenue')
        .maybeSingle();

    if (!account) return;

    await supabase
        .from('cashbook_entries')
        .update({ account_id: account.id, status: 'ACCOUNTED' })
        .eq('id', entryId);

    // Re-post the GL journal now that the entry carries a real income account.
    // createEntry/finalizePendingIntent already posted a journal when this row was
    // created, but back then account_id was null so the contra landed in Suspense
    // (equity). Without this re-post the revenue is stranded in Suspense and never
    // reaches the P&L on the double-entry reporting path — the manual categorization
    // paths (updateEntryAccount/narrateEntry) re-post for exactly this reason.
    try {
        await ledgerService.repostForCashbookEntry(entryId);
    } catch (glErr: any) {
        console.warn(`[Lenco Sync] Journal re-post failed for split-inflow entry ${entryId}:`, glErr.message);
    }

    // Auto-post to QuickBooks immediately instead of waiting for a manual
    // "Post to QB" click - this is Blue Opus's own commission revenue, so
    // there's never a categorization judgment call for a human to make.
    if (account.qb_account_id) {
        try {
            const result = await QuickBooksService.createDeposit(orgId, entryId, account.qb_account_id, 'system-lenco-sync');
            if (!result.success) {
                console.warn(`[Lenco Sync] Auto QB post failed for split-inflow entry ${entryId}:`, result.error);
            }
        } catch (qbErr: any) {
            console.warn(`[Lenco Sync] Auto QB post threw for split-inflow entry ${entryId}:`, qbErr.message);
        }
    }
}

/**
 * Auto-categorize a PG-SUB-... inflow in the Blue Opus settlement account as
 * "Subscription Revenue". Mirrors categorizeSplitPaymentRevenue exactly: look up
 * the account by name, stamp it, re-post the GL journal, and auto-QB if mapped.
 */
async function categorizeSubscriptionRevenue(orgId: string, entryId: string, reference: string) {
    if (orgId !== BLUE_OPUS_ORG_ID) return;

    const { data: account } = await supabase
        .from('accounts')
        .select('id, qb_account_id')
        .eq('organization_id', orgId)
        .ilike('name', 'Subscription Revenue')
        .maybeSingle();

    if (!account) {
        console.warn(`[Lenco Sync] "Subscription Revenue" account not found for Blue Opus — entry ${entryId} (${reference}) left as UNACCOUNTED`);
        return;
    }

    await supabase
        .from('cashbook_entries')
        .update({
            account_id: account.id,
            status: 'ACCOUNTED',
            description: `Subscription Payment | Ref: ${reference}`,
        })
        .eq('id', entryId);

    try {
        await ledgerService.repostForCashbookEntry(entryId);
    } catch (glErr: any) {
        console.warn(`[Lenco Sync] GL re-post failed for subscription entry ${entryId}:`, glErr.message);
    }

    if (account.qb_account_id) {
        try {
            const result = await QuickBooksService.createDeposit(orgId, entryId, account.qb_account_id, 'system-lenco-sync');
            if (!result.success) {
                console.warn(`[Lenco Sync] Auto QB post failed for subscription entry ${entryId}:`, result.error);
            }
        } catch (qbErr: any) {
            console.warn(`[Lenco Sync] Auto QB post threw for subscription entry ${entryId}:`, qbErr.message);
        }
    }

    console.log(`[Lenco Sync] Subscription inflow ${entryId} (${reference}) auto-categorized as Subscription Revenue`);
}

/**
 * Syncs Lenco transactions for all organizations that have a linked Lenco subaccount.
 */
/**
 * Reconstruct the sale ledger description + face amount for a merchant reference
 * from product_sales. Lets the sync recover the full "Sale: Products: ..." entry
 * (product, customer, receipt-compatible format) even when the pending intent was
 * lost, instead of logging the raw bank narration.
 */
async function buildSaleFinalization(orgId: string, reference: string): Promise<{ description: string; amount: number; senderName: string | null; senderPhone: string | null } | null> {
    const { data: sales } = await supabase
        .from('product_sales')
        .select('quantity, amount_paid, customer_name, customer_phone, products(name)')
        .eq('organization_id', orgId)
        .eq('reference', reference);

    if (!sales || sales.length === 0) return null;

    const itemsText = sales.map((s: any) => `${s.products?.name || 'Product'} (x${s.quantity})`).join(', ');
    const customer = (sales[0].customer_name || '').trim() || sales[0].customer_phone || 'Anonymous';
    const total = sales.reduce((sum: number, s: any) => sum + Number(s.amount_paid || 0), 0);

    return {
        description: `Sale: Products: ${itemsText} | Cust: ${customer} | Ref: ${reference}`,
        amount: Math.round(total * 100) / 100,
        senderName: (sales[0].customer_name || '').trim() || null,
        senderPhone: sales[0].customer_phone || null,
    };
}

/**
 * Last line of defence before a bank debit is logged as a standalone expense.
 *
 * Batch payroll pays each employee individually, and Lenco's transaction list carries
 * no client reference, so none of the reference-based matchers above can pair those
 * debits with the requisition that ordered them. Normally that is fine: the disbursal
 * flow has already written a matching ledger row and the amount+date adopter finds it.
 * But if that flow was interrupted (function timeout, deploy, crash), the rows are
 * missing — and the sync would then log 32 anonymous "Payroll for Linda Kaunda /
 * 2621104496" expenses that belong to no requisition, are categorised nowhere, and
 * make the batch's ledger line disagree with its own breakdown (Twalumbu, 2026-07-30).
 *
 * So before creating an orphan, look for a payout we DID record for this org at this
 * amount and date whose ledger row never got written, and write it properly: linked to
 * its requisition, tagged with the payout reference, stamped with the bank txn id.
 *
 * Returns true when the debit was logged this way.
 */
async function linkDebitToRecordedPayout(
    orgId: string,
    walletId: string | null,
    txn: any,
    txnGross: number,
    txnDate: string,
    txnId: string
): Promise<boolean> {
    // Payouts recorded for this org on this date, on PAYROLL requisitions (the batch
    // shape this repairs; single disbursements carry their own bundled ledger row).
    const { data: candidates } = await supabase
        .from('disbursements')
        .select('id, requisition_id, total_prepared, payment_method, external_reference, recipient_account_name, cashier_id, requisitions!inner(organization_id, type)')
        .eq('organization_id', orgId)
        .eq('requisitions.organization_id', orgId)
        .eq('requisitions.type', 'PAYROLL')
        .gte('issued_at', `${txnDate}T00:00:00Z`)
        .lte('issued_at', `${txnDate}T23:59:59Z`);

    if (!candidates || candidates.length === 0) return false;

    const match = candidates.find((d: any) => {
        if (!d.external_reference) return false;
        const paid = Number(d.total_prepared);
        const gross = Math.round((paid + LencoService.calculatePayoutFee(paid, d.payment_method || 'BANK')) * 100) / 100;
        return Math.abs(gross - txnGross) <= 0.01;
    });

    if (!match) return false;

    // Already has its ledger row? Then this debit is a different payment of the same
    // size — leave it to the caller to log normally rather than double-linking.
    const { data: alreadyLogged } = await supabase
        .from('cashbook_entries')
        .select('id')
        .eq('organization_id', orgId)
        .eq('reference_number', match.external_reference)
        .limit(1)
        .maybeSingle();

    if (alreadyLogged) return false;

    await cashbookService.createEntry(orgId, {
        entry_type: 'DISBURSEMENT',
        description: `Payroll for ${match.recipient_account_name || 'employee'} — Requisition #${String(match.requisition_id).slice(0, 8)}`,
        debit: 0,
        credit: txnGross,
        date: (txn.datetime || new Date().toISOString()).split('T')[0],
        requisition_id: match.requisition_id,
        created_by: match.cashier_id || null,
        status: 'DISBURSED',
        account_type: 'MONEYWISE_WALLET',
        wallet_id: walletId,
        reference_number: match.external_reference,
        external_reference: txnId
    } as any);

    console.log(`[Lenco Sync] Debit ${txnId} linked to payroll requisition ${String(match.requisition_id).slice(0, 8)} (${match.recipient_account_name}) instead of being logged as an orphan expense.`);
    return true;
}

async function completeSalesForReference(orgId: string, reference: string): Promise<void> {
    const { error } = await supabase
        .from('product_sales')
        .update({ status: 'COMPLETED', updated_at: new Date().toISOString() })
        .eq('organization_id', orgId)
        .eq('reference', reference)
        .eq('status', 'PENDING');
    if (error) {
        console.error(`[Lenco Sync] Failed to complete product_sales for ref ${reference}:`, error.message);
    }

    // Route revenue to each product's mapped wallet + income account, confirm any
    // booking reservations, and flip any one-time payment link tied to this
    // reference to PAID. All idempotent.
    await applyProductRevenueRouting(orgId, reference);
    await confirmBookingsForReference(orgId, reference);
    await markPaymentLinkPaid(orgId, reference);
}

/**
 * The Lenco → ledger sync. Two entry points share it:
 *   - syncAllLencoTransactions: the 5-minute cron, secret-protected, every organization.
 *   - syncMyOrganizationLencoTransactions: the ledger's "Cycle" button, normal login auth,
 *     ONLY the caller's organization (scopeOrgId set).
 */
// ─────────────────────────────────────────────────────────────────────────────
// Incremental sync marker
//
// Every run used to re-download the last page of Lenco transactions, re-check each one against the
// ledger (~0.7 s/txn) and page through ALL of the org's Lenco collections (~9 s) to resolve
// references — even when nothing had happened. With 16 orgs and a 15 s budget, a run reached 1–2 of
// them, so an org was only synced every ~50 minutes.
//
// Now each org remembers how far it has been synced ("through" = its newest transaction seen) in
// app_settings (key/value, no migration needed). A run only re-examines transactions from
// SYNC_OVERLAP_MS before its last completed sync — or from before its oldest still-PENDING deposit, whichever is
// earlier, so an unbooked payment is never skipped — and only fetches as many collections pages as
// that window needs. Once a day each org still gets a FULL pass as a safety net (the old behaviour),
// and an org with no marker yet does a full pass, which seeds it.
// ─────────────────────────────────────────────────────────────────────────────
const SYNC_OVERLAP_MS = 3 * 24 * 3600 * 1000;      // re-check this much history every run
const SYNC_FULL_PASS_MS = 24 * 3600 * 1000;        // …and everything, once a day
const fullPassEveryMs = () => lencoMetered() ? METERED_FULL_PASS_MS : SYNC_FULL_PASS_MS;   // less often where Lenco requests are counted
const SYNC_MAP_MARGIN_MS = 7 * 24 * 3600 * 1000;   // collections settle up to days after they start
const syncMarkerKey = (orgId: string) => `lenco_sync_marker:${orgId}`;

async function readSyncMarker(orgId: string): Promise<{ throughMs: number; fullAtMs: number; syncedAtMs: number } | null> {
    try {
        const { data } = await supabase.from('app_settings').select('value').eq('key', syncMarkerKey(orgId)).maybeSingle();
        const v: any = data?.value;
        const throughMs = v?.through ? Date.parse(v.through) : NaN;
        const fullAtMs = v?.fullAt ? Date.parse(v.fullAt) : NaN;
        // syncedAt = when the last completed pass STARTED. Markers written before it existed fall back
        // to fullAt (a moment everything was known to be synced).
        const syncedAtRaw = v?.syncedAt ? Date.parse(v.syncedAt) : NaN;
        const syncedAtMs = Number.isFinite(syncedAtRaw) ? syncedAtRaw : fullAtMs;
        return Number.isFinite(throughMs) && Number.isFinite(fullAtMs) ? { throughMs, fullAtMs, syncedAtMs } : null;
    } catch { return null; }
}

async function writeSyncMarker(orgId: string, throughMs: number, fullAtMs: number, syncedAtMs: number): Promise<void> {
    try {
        await supabase.from('app_settings').upsert({
            key: syncMarkerKey(orgId),
            value: { through: new Date(throughMs).toISOString(), fullAt: new Date(fullAtMs).toISOString(), syncedAt: new Date(syncedAtMs).toISOString() },
            description: 'Lenco sync: how far this organization has been synced (incremental sync marker). Safe to delete — the next run does a full pass.',
            updated_at: new Date().toISOString(),
        }, { onConflict: 'key' });
    } catch (e: any) {
        console.warn(`[Lenco Sync] Could not save sync marker for ${orgId.slice(0, 8)}: ${e?.message}`);
    }
}

const IP_WAIT = 'lenco_ip_wait:';
const IP_RETRY_MS = 60 * 60_000;

const runLencoSync = async (req: Request, res: Response, scopeOrgId?: string) => {
    console.log(`[Lenco Sync] ${scopeOrgId ? `On-demand synchronization for org ${scopeOrgId.slice(0, 8)}` : 'Background synchronization triggered'}`);

    const authHeader = req.headers['authorization'];
    const syncSecret = process.env.LENCO_SYNC_SECRET;

    // The shared secret only guards the cron path; the scoped path is already authenticated
    // (requireAuth + role check on its route) and can only ever touch the caller's own org.
    if (!scopeOrgId && syncSecret && authHeader !== `Bearer ${syncSecret}`) {
        console.warn('[Lenco Sync] Unauthorized attempt to trigger sync');
        return res.status(401).json({ error: 'Unauthorized: Invalid sync secret' });
    }

    // Vercel kills this function at maxDuration (30s) regardless of what's still
    // in flight. With enough orgs, and up to 40 pages of collections fetched per
    // org, total processing time can exceed that ceiling — and an unordered org
    // list meant whichever orgs happened to sort last after the cutoff simply
    // never got synced, cycle after cycle (this is how Blue Opus Software's
    // inflows went unrecorded for days). Bail out gracefully with time to spare
    // instead of letting Vercel hard-kill mid-write, and always process the
    // least-recently-synced orgs first so a time-budget bailout rotates fairly
    // instead of permanently starving the same orgs.
    // 15s (was 25s): the between-org check below only stops STARTING new orgs —
    // it can't interrupt an org already in flight. A single org's settlement-map
    // build fetches its Lenco collections sequentially (16 pages observed), which
    // alone can run ~10-15s, so a budget of 25s left too little headroom and the
    // in-flight org overran Vercel's 30s hard-kill (the recurring "Task timed out
    // after 30 seconds" we saw in the drain logs). 15s reserves a full ~15s for
    // the current org to finish cleanly. We deliberately do NOT truncate the
    // collections pagination to save time — an incomplete settlement map re-logs
    // duplicate inflows (incident CR-2026-0085/0086), so correctness wins over
    // squeezing more orgs into one cycle; deferred orgs rotate in next run.
    const SYNC_START_MS = Date.now();
    // 32 s (was 15 s). That ceiling existed because ONE org's run could take 15 s on its own (the
    // full ~9 s collections download + ~0.7 s per transaction). With the incremental sync an org
    // typically takes 1–3 s, so 32 s lets every org be reached each run and still leaves ~13 s
    // under the 45 s function limit for the org in flight when the budget runs out. The daily full
    // pass is the one slow case — see the deferral below, which keeps it near the front of a run.
    const SYNC_TIME_BUDGET_MS = 32_000;
    // Stop part-way through an org rather than be killed at 45 s; what was booked stays booked and is skipped next time.
    const SYNC_HARD_STOP_MS = 38_000;

    const everyMin = scopeOrgId ? null : syncEveryMin();
    if (everyMin === 0) return res.json({ success: true, paused: true, processed: 0, results: [] });

    try {
        // 1. Fetch all organizations with a linked Lenco subaccount, oldest-synced first
        let orgsQuery = supabase
            .from('organizations')
            .select('id, name, lenco_subaccount_id, lenco_secret_key, lenco_sync_cutoff_date, last_lenco_synced_at')
            .not('lenco_subaccount_id', 'is', null)
            .order('last_lenco_synced_at', { ascending: true, nullsFirst: true });
        if (scopeOrgId) orgsQuery = orgsQuery.eq('id', scopeOrgId);
        const { data: orgs, error: orgsError } = await orgsQuery;

        if (orgsError) {
            console.error('[Lenco Sync] Error fetching organizations:', orgsError);
            return res.status(500).json({ error: 'Failed to fetch organizations' });
        }

        if (!orgs || orgs.length === 0) {
            console.log('[Lenco Sync] No organizations with linked Lenco subaccounts found.');
            return res.json({ success: true, processed: 0, message: 'No organizations to sync' });
        }

        // A button can be mashed: a run that started moments ago (cron or another click) has
        // already pulled everything Lenco has, so don't hammer Lenco again.
        if (scopeOrgId) {
            const last = (orgs[0] as any).last_lenco_synced_at;
            if (last && Date.now() - new Date(last).getTime() < 5_000) {
                return res.json({ success: true, throttled: true, results: [{ orgId: scopeOrgId, success: true, syncedCount: 0, finalizedCount: 0 }] });
            }
        }

        // On a metered fixed-IP proxy, each organisation is visited only when it is due; quiet ones less often than busy ones.
        const due = everyMin ? await dueForSync(orgs as any[], everyMin, hasRecentActivity) : orgs;
        if (due.length === 0) return res.json({ success: true, processed: 0, results: [] });

        // Blocked by Lenco's protection: don't try every organisation. One test every 15 minutes finds out when it lifts.
        const gate = await lencoGate(() => LencoService.getBanks());
        if (!gate.open) {
            console.warn(`[Lenco Sync] Skipped: Lenco has been blocking this server since ${gate.since}.`);
            return res.json({ success: true, blocked: true, since: gate.since, processed: 0, results: scopeOrgId ? [{ orgId: scopeOrgId, success: false, error: BLOCKED_MESSAGE }] : [] });
        }

        console.log(`[Lenco Sync] Found ${orgs.length} organizations to process.`);
        const syncResults: any[] = [];

        // Accounts that haven't approved our address yet are asked again hourly, not every five minutes. Someone pressing refresh asks at once.
        const { data: waits } = scopeOrgId ? { data: [] as any[] } : await supabase.from('app_settings').select('key, value').like('key', `${IP_WAIT}%`);
        const waiting = new Set((waits ?? []).filter((w: any) => Date.now() - Date.parse(w.value?.at ?? '') < IP_RETRY_MS).map((w: any) => String(w.key).slice(IP_WAIT.length)));

        for (const org of due) {
            if (waiting.has(org.id)) continue;
            if (Date.now() - SYNC_START_MS > SYNC_TIME_BUDGET_MS) {
                console.warn(`[Lenco Sync] Time budget exceeded — deferring remaining ${due.length - syncResults.length} org(s) to the next cycle.`);
                break;
            }

            const orgId = org.id;
            let subaccountId = org.lenco_subaccount_id;
            const secretKey = org.lenco_secret_key || process.env.LENCO_SECRET_KEY;

            // A due daily FULL pass can take ~25–30 s on a big org. If this run is already well in, put it
            // off WITHOUT stamping the org: it stays first in line (oldest-synced), so the next run starts
            // with it while there is plenty of time. Orgs with no marker yet must still do their first pass.
            if (Date.now() - SYNC_START_MS > 8_000) {
                const early = await readSyncMarker(org.id);
                if (early && Date.now() - early.fullAtMs > fullPassEveryMs()) {
                    console.log(`[Lenco Sync] ${org.name}: full pass is due — deferring to the start of the next run.`);
                    continue;
                }
            }

            // Stamp every attempted org immediately so a hung/slow org doesn't
            // keep re-sorting to the front of the next cycle's queue.
            await supabase.from('organizations').update({ last_lenco_synced_at: new Date().toISOString() }).eq('id', orgId);

            if (!subaccountId) continue;
            if (!secretKey) {
                console.warn(`[Lenco Sync] Missing API key for organization ${org.name} (${orgId}). Skipping.`);
                continue;
            }

            // A Lenco account id is a UUID. If this org was linked with something else (its till number),
            // Lenco answers "Invalid accountId" forever — repair the link now (verified) or say so clearly.
            if (!isLencoAccountId(subaccountId)) {
                const link = await ensureValidLencoAccountId(orgId);
                if (!link.ok) {
                    console.error(`[Lenco Sync] ${org.name}: invalid Lenco account id "${subaccountId}" and it could not be repaired (${link.reason}). Skipping.`);
                    syncResults.push({ orgId, orgName: org.name, success: false, error: 'invalid Lenco account id' });
                    continue;
                }
                subaccountId = link.accountId;
            }

            console.log(`[Lenco Sync] Processing organization: ${org.name} (${orgId}) | Subaccount: ${subaccountId}`);

            // Fetch main wallet for this organization
            const { data: mainWallet, error: walletError } = await supabase
                .from('organization_wallets')
                .select('id')
                .eq('organization_id', orgId)
                .eq('is_main', true)
                .maybeSingle();

            if (walletError || !mainWallet) {
                console.error(`[Lenco Sync] Main wallet not found for org ${org.name}. Skipping.`);
                continue;
            }

            const walletId = mainWallet.id;

            // ─────────────────────────────────────────────────────────────────
            // Reconciliation cutoff: if this wallet has an OPENING_BALANCE entry,
            // its date marks the start of the reconciled ledger. Lenco transactions
            // dated before that opening balance must NOT be re-logged (they are
            // already represented by the opening balance figure). Without this, a
            // periodic sync would keep re-creating historical pre-opening entries
            // and break a wallet that was reconciled to a fixed opening balance.
            let syncCutoffDate: string | null = null;
            const { data: openingEntry } = await supabase
                .from('cashbook_entries')
                .select('date')
                .eq('organization_id', orgId)
                .eq('wallet_id', walletId)
                .eq('account_type', 'MONEYWISE_WALLET')
                .eq('entry_type', 'OPENING_BALANCE')
                .order('date', { ascending: true })
                .limit(1)
                .maybeSingle();
            if (openingEntry?.date) {
                syncCutoffDate = openingEntry.date;
                console.log(`[Lenco Sync] Reconciliation cutoff for ${org.name}: ${syncCutoffDate} — transactions before this date are ignored.`);
            }

            // Forward-only override: if this org has an explicit lenco_sync_cutoff_date,
            // the sync must ignore everything dated before it, even if it post-dates the
            // opening balance. This freezes a manually-reconciled ledger so the periodic
            // sync only ingests NEW transactions from that date onward (it never reaches
            // back and re-creates historical entries we have already balanced by hand).
            // Date strings are ISO ('YYYY-MM-DD') so lexical comparison is chronological.
            const cutoffOverride: string | null = (org as any).lenco_sync_cutoff_date || null;
            if (cutoffOverride && (!syncCutoffDate || cutoffOverride > syncCutoffDate)) {
                syncCutoffDate = cutoffOverride;
                console.log(`[Lenco Sync] Forward-only cutoff for ${org.name}: ${syncCutoffDate} — only transactions on/after this date are synced.`);
            }

            // Fetch latest transactions from Lenco API (Page 1 is enough for periodic sync)
            let txns: any[] = [];
            try {
                const resp = await LencoService.getAccountTransactions(subaccountId, { page: 1 }, secretKey);
                txns = resp?.data || resp?.transactions || resp || [];
            } catch (err: any) {
                console.error(`[Lenco Sync] Failed to fetch Lenco transactions for org ${org.name}:`, err.message);
                syncResults.push({ orgId, orgName: org.name, success: false, error: err.message });
                if (err.message === IP_MESSAGE) await supabase.from('app_settings').upsert({ key: IP_WAIT + orgId, value: { at: new Date().toISOString() } }, { onConflict: 'key' });
                if (blockSeenSince(SYNC_START_MS)) break; // every other organisation would be turned away too
                continue;
            }

            if (!Array.isArray(txns) || txns.length === 0) {
                console.log(`[Lenco Sync] No transactions found on Lenco for org ${org.name}.`);
                syncResults.push({ orgId, orgName: org.name, success: true, syncedCount: 0 });
                continue;
            }

            // Sort chronologically (oldest first) so that running balance is calculated correctly
            txns.sort((a, b) => new Date(a.datetime || 0).getTime() - new Date(b.datetime || 0).getTime());

            // Pre-compute the "gross" amount that actually moved the Lenco balance for each
            // transaction. For debits this is amount + bank fee (the balance drops by more than
            // the stated amount); for credits it equals the credited amount. The wallet ledger
            // mirrors the bank, so outflows are logged at this gross figure.
            //
            // The delta is only trustworthy when THIS transaction is genuinely the one
            // that followed its neighbour in the balance chain. A batch payout issues
            // dozens of transfers within the same second, and Lenco settles them in a
            // different order than it timestamps them — so sorting by `datetime` can
            // straddle the wrong pair and produce nonsense: a 33-employee payroll
            // (Twalumbu, 2026-07-30) logged one employee at K6,549.46, another at
            // K6,192.17 and a third at MINUS K3,778. The total came out right, which is
            // exactly why it went unnoticed, but every per-employee figure was wrong.
            //
            // So: accept the balance delta only when it looks like "amount + a bank fee",
            // and otherwise fall back to the published fee tariff for that amount.
            for (let i = 0; i < txns.length; i++) {
                const prevBal = i > 0 && txns[i - 1].balance != null ? parseFloat(txns[i - 1].balance) : null;
                const curBal = txns[i].balance != null ? parseFloat(txns[i].balance) : null;
                const amt = parseFloat(txns[i].amount || '0');
                const isDebit = (txns[i].type || '').toLowerCase() === 'debit';

                if (!isDebit) {
                    txns[i]._gross = amt;
                    continue;
                }

                // Pure helper (utils/lencoGross.ts, unit-tested): accepts the balance drop when it is "amount + fee", treats
                // sub-2-ngwee rounding as no fee, and never charges the bank tariff to an on-us forward / MWPAY- transfer.
                const priorDelta = (prevBal != null && curBal != null) ? Math.round((prevBal - curBal) * 100) / 100 : null;
                txns[i]._gross = computeDebitGross({
                    amount: amt, prevBalance: prevBal, curBalance: curBal,
                    narration: txns[i].narration || txns[i].description, reference: txns[i].reference || txns[i].clientReference,
                    tariff: (a: number) => LencoService.calculatePayoutFee(a, 'BANK'),
                });
                if (priorDelta != null && Math.abs(priorDelta - amt) > MAX_PLAUSIBLE_FEE) {
                    console.warn(`[Lenco Sync] Implausible balance delta for debit ${txns[i].id} (amount ${amt}, delta ${priorDelta}) — settlement order differs from timestamp order. Using the non-balance fallback.`);
                }
            }

            // ── Incremental window (see the marker notes above runLencoSync) ──────────────────────
            // Computed AFTER the balance-chain maths above, which needs neighbouring transactions.
            const syncNowMs = Date.now();
            const marker = await readSyncMarker(orgId);
            const isFullPass = !marker || syncNowMs - marker.fullAtMs > fullPassEveryMs();
            let windowStartMs: number | null = null;
            if (!isFullPass && marker) {
                // Anchored to the last completed sync, NOT the newest transaction: an org whose last
                // activity was a big burst must not re-examine that burst on every run.
                windowStartMs = marker.syncedAtMs - SYNC_OVERLAP_MS;
                const { data: oldestPending } = await supabase
                    .from('cashbook_entries')
                    .select('created_at')
                    .eq('organization_id', orgId)
                    .eq('entry_type', 'INFLOW')
                    .eq('status', 'PENDING')
                    .order('created_at', { ascending: true })
                    .limit(1)
                    .maybeSingle();
                if (oldestPending?.created_at) {
                    // Capped at 14 days: an abandoned intent from months ago must not turn every run into a
                    // full pass (the stale-intent janitor below checks those by reference instead).
                    const pendingFromMs = Math.max(Date.parse(oldestPending.created_at) - 24 * 3600 * 1000, syncNowMs - 14 * 24 * 3600 * 1000);
                    windowStartMs = Math.min(windowStartMs, pendingFromMs);
                }
            }
            const newestTxnMs = txns.reduce((m, t) => {
                const ms = t.datetime ? Date.parse(t.datetime) : NaN;
                return Number.isFinite(ms) && ms > m ? ms : m;
            }, 0);
            const windowTxns = windowStartMs === null
                ? txns
                : txns.filter((t) => { const ms = t.datetime ? Date.parse(t.datetime) : NaN; return !Number.isFinite(ms) || ms >= windowStartMs!; });
            console.log(`[Lenco Sync] ${org.name}: ${isFullPass ? 'FULL pass' : 'incremental'} — ${windowTxns.length}/${txns.length} transactions to examine.`);

            // Build a lookup map of all disbursements for this org to pair matching transactions
            const { data: disbursements, error: disbError } = await supabase
                .from('disbursements')
                .select('requisition_id, external_reference, cashier_id, payment_method, requisitions!inner(status, estimated_total, actual_total)')
                .eq('requisitions.organization_id', orgId);

            const refToDisb = new Map<string, any>();
            const reqIdToDisb = new Map<string, any>();

            if (!disbError && disbursements) {
                for (const d of disbursements) {
                    if (d.external_reference) {
                        refToDisb.set(d.external_reference.trim().toLowerCase(), d);
                    }
                    if (d.requisition_id) {
                        reqIdToDisb.set(d.requisition_id.slice(0, 8).toLowerCase(), d);
                    }
                }
            }

            // ─────────────────────────────────────────────────────────────────
            // KEY FIX: Build a settlement-ID → merchant-reference map
            // ─────────────────────────────────────────────────────────────────
            // The /transactions API returns only the raw bank transaction UUID and
            // the narration (payer name). It does NOT include the DEP-... merchant
            // reference that our webhook saves to external_reference.
            //
            // The /collections API returns objects with BOTH:
            //   - reference     (e.g. "DEP-...") — what the webhook stores
            //   - settlement.id (e.g. "db47b07b-...") — the bank transaction UUID
            //
            // By mapping settlement.id → reference, we can resolve the correct
            // merchant reference for each bank credit transaction before doing
            // the dedup check against our cashbook_entries table.
            //
            const settlementToRef = new Map<string, string>();
            // reference → collection object; lets the stale-intent janitor below check
            // collection status without an extra API call per intent.
            const refToCollection = new Map<string, any>();
            // Nothing new to examine → the map is only ever consulted per-transaction, and the janitor
            // falls back to a per-reference lookup when a payment isn't in it, so skip the ~9 s build.
            const mapBoundMs = windowStartMs === null ? null : windowStartMs - SYNC_MAP_MARGIN_MS;
            if (windowTxns.length > 0) try {
                // Lenco's collections page size is NOT 100 (observed ~50). The old
                // `length < 100` break stopped after page 1, so the map only covered
                // the newest page — older same-day payments became unresolvable and
                // the sync re-logged them as duplicate raw inflows (CR-2026-0085/0086
                // on 2026-06-12). Page until no new references appear, hard-capped.
                let colPage = 1;
                while (colPage <= 40) {
                    // A page that fails or comes back short leaves a hole in the map, and every credit in the hole is then
                    // booked a second time (22 on 3 Nov 2026). Retry a page before giving up on it.
                    let collectionsResp: any;
                    for (let attempt = 1; ; attempt++) {
                        try { collectionsResp = await LencoService.getCollections({ page: colPage }, secretKey); break; }
                        catch (pageErr: any) {
                            if (attempt >= 3 || blockSeenSince(SYNC_START_MS)) throw pageErr;
                            console.warn(`[Lenco Sync] collections page ${colPage} failed (attempt ${attempt}/3) for org ${org.name}: ${pageErr.message}. Retrying.`);
                            await new Promise((r) => setTimeout(r, 400 * attempt));
                        }
                    }
                    const collections: any[] = collectionsResp?.data || [];
                    if (collections.length === 0) break;
                    let newRefs = 0;
                    for (const col of collections) {
                        if (col.reference && !refToCollection.has(col.reference)) newRefs++;
                        if (col.settlement?.id && col.reference) {
                            settlementToRef.set(col.settlement.id, col.reference);
                        }
                        if (col.reference) {
                            refToCollection.set(col.reference, col);
                        }
                    }
                    if (newRefs === 0) break; // page param ignored or repeating data
                    // Incremental runs stop once a whole page is older than any transaction we'll look at
                    // (full passes still page to the end — an incomplete map re-logs duplicate inflows).
                    if (mapBoundMs !== null) {
                        const dated = collections
                            .map((c: any) => Date.parse(c.completedAt || c.initiatedAt || c.createdAt || ''))
                            .filter((ms: number) => Number.isFinite(ms));
                        if (dated.length === collections.length && dated.every((ms: number) => ms < mapBoundMs)) break;
                    }
                    colPage++;
                }
                console.log(`[Lenco Sync] Built settlement→ref map with ${settlementToRef.size} entries (${colPage} page(s)) for org ${org.name}`);
            } catch (err: any) {
                // Non-fatal: we can still sync, just with less deduplication accuracy
                console.warn(`[Lenco Sync] Could not fetch collections for org ${org.name}: ${err.message}. Proceeding without settlement map.`);
            }
            // Blocked part-way: booking without the settlement map risks logging money twice, so stop here and do it next time.
            if (blockSeenSince(SYNC_START_MS)) {
                syncResults.push({ orgId, orgName: org.name, success: false, error: BLOCKED_MESSAGE });
                break;
            }

            let newEntriesCount = 0;
            let finalizedCount = 0;
            // Merchant references some resolvable transaction already points at, and the rows paired by amount this run
            // (see findUnclaimedMerchantRow — the safety net for a settlement map that is missing entries).
            const linkedMerchantRefs = new Set<string>([...settlementToRef.values()].map((r) => r.toLowerCase()));
            const pairedMerchantRows = new Set<string>();

            // What the ledger already holds, asked once for the whole window instead of per transaction.
            const booked = await findBookedTxns(orgId, windowTxns.map((t) => {
                const txnId = t.id || t.transactionId;
                const own = String(t.reference || t.clientReference || extractSubRef(t.remarks || t.narration || t.description || '') || '').trim();
                return { txnId, ref: own || ((t.type || '').toLowerCase() === 'credit' ? settlementToRef.get(txnId) || '' : '') };
            }));
            console.log(`[Lenco Sync] ${org.name}: ${booked.settled.size}/${windowTxns.length} already in the ledger.`);
            let ranOutOfTime = false;

            for (const txn of windowTxns) {
                const txnId = txn.id || txn.transactionId;
                const txnType = (txn.type || '').toLowerCase(); // 'credit' or 'debit'
                const txnDesc = txn.remarks || txn.narration || txn.description || '';
                const txnStatus = (txn.status || '').toLowerCase();
                const txnAmount = parseFloat(txn.amount || '0');
                const txnGross = typeof txn._gross === 'number' ? txn._gross : txnAmount;

                if (!txnId || txnStatus === 'failed' || txnStatus === 'reversed') {
                    continue;
                }

                if (booked.settled.has(txnId)) {
                    // Booked already. Only a sale left PENDING, or a recent payment whose follow-up may have been cut off, needs work.
                    const ref = String(txn.reference || txn.clientReference || settlementToRef.get(txnId) || '').trim();
                    const recent = Date.now() - Date.parse(txn.datetime || '') < SYNC_OVERLAP_MS;
                    if (txnType === 'credit' && ref && (booked.pendingSaleRefs.has(ref) || (recent && Date.now() - SYNC_START_MS < SYNC_HARD_STOP_MS))) {
                        await completeSalesForReference(orgId, ref);
                    }
                    continue;
                }

                if (Date.now() - SYNC_START_MS > SYNC_HARD_STOP_MS) {
                    ranOutOfTime = true;
                    break;
                }

                // Transactions before the reconciliation cutoff must never CREATE new
                // ledger entries (that history is frozen). But a pre-cutoff CREDIT may
                // still need to FINALIZE an existing PENDING intent — skipping outright
                // left intents stuck forever whenever the webhook missed the payment.
                // Defer the decision for credits; debits remain fully skipped.
                const txnDate = (txn.datetime || '').split('T')[0];
                const isPreCutoff = !!(syncCutoffDate && txnDate && txnDate < syncCutoffDate);
                if (isPreCutoff && txnType !== 'credit') {
                    continue;
                }

                const descLower = txnDesc.toLowerCase();
                // Subscription payments swept to Blue Opus carry their PG-SUB-… reference only in the
                // narration (Lenco returns no reference for on-us merchant transfers), so recover it
                // there — lets the payer's debit dedup against the row we booked and lets Blue Opus's
                // inflow be categorised as Subscription Revenue.
                const narrationSubRef = extractSubRef(txnDesc);
                const txnRefRaw = (txn.reference || txn.clientReference || narrationSubRef || '').trim();

                // A wallet-to-wallet investment / savings transfer we already booked ourselves: don't log it twice.
                if (await matchesRecordedInternalTransfer(orgId, walletId, {
                    id: txnId, type: txnType, amount: txnType === 'credit' ? txnAmount : txnGross, date: txnDate, datetime: txn.datetime, description: txnDesc,
                })) {
                    continue;
                }

                // Skip ONLY the OUTFLOW leg of the MoneyWise platform-fee sweep (the debit
                // leaving the merchant's collecting sub-account). The merchant wallet already
                // reflects the NET amount (the fee was never posted there), so logging this
                // outflow would understate the merchant.
                //
                // We intentionally do NOT filter the matching CREDIT into the Blue Opus
                // settlement account — that inflow is MoneyWise fee revenue and must remain
                // recorded. Hence this guard is debit-only.
                //
                // Covers the per-transaction sweep (narration "Split payment" / reference
                // "SPLIT-...") and the legacy native split-inflow markers.
                // One shared predicate (ledgerGuardian/core.ts, also used by the reconciliation dashboard and the Ledger
                // Guardian). A forward to ANOTHER MoneyWise org ("To BLUE OPUS- EAGLES NEST / Split-Inflow Payment") is a real
                // outflow and is booked — the old substring test skipped it (Blue Opus, K582 on 3–5 Oct 2026).
                if (txnType === 'debit' && isPlatformSweepDebit(txnDesc, txnRefRaw)) {
                    continue;
                }

                // Resolve merchant reference:
                // For credit transactions, look up the DEP-... reference via the
                // settlement map. Fall back to any reference the API gives us.
                let resolvedRef = (txn.reference || txn.clientReference || narrationSubRef || '').trim();
                if (txnType === 'credit' && !resolvedRef && settlementToRef.has(txnId)) {
                    resolvedRef = settlementToRef.get(txnId)!;
                    console.log(`[Lenco Sync] Resolved merchant ref for txn ${txnId}: ${resolvedRef}`);
                }

                // ─── Change-return deposits (CHG-...) must NOT be logged as standalone inflows ───
                // When a requestor submits change via the wallet, the deposit comes back as a real
                // Lenco credit whose reference is the requisition's change_external_reference
                // (CHG-<ts>-<reqId>). It is pure netting against the requisition's disbursement, NOT
                // new income. Mirror the webhook's CHG- branch (handleCollectionSuccessful): record
                // the change on the disbursement so it nets into the original outflow, and skip the
                // ledger entry entirely. Without this, the periodic sync re-creates the change as an
                // "Unaccounted" inflow and the wallet balance is overstated/double-counted.
                if (txnType === 'credit') {
                    const chgRef = (txnRefRaw || resolvedRef || '').trim();
                    if (chgRef.toUpperCase().startsWith('CHG-')) {
                        const parts = chgRef.split('-');
                        // Formats: CHG-<ts>-<uuid> (7 parts) or CHG-<ts>-<uuid>-<shortId> (8 parts)
                        const reqIdToUse = parts.length >= 8 ? parts[parts.length - 1] : parts.slice(2).join('-');
                        try {
                            await cashbookService.updateDisbursementForChange(orgId, reqIdToUse, txnAmount, chgRef);
                            console.log(`[Lenco Sync] Change return ${chgRef} netted into requisition ${reqIdToUse}; no standalone inflow logged.`);
                        } catch (chgErr) {
                            console.error(`[Lenco Sync] Failed to net change return ${chgRef}:`, chgErr);
                        }
                        continue;
                    }
                }

                // A "Split payment" commission-sweep credit landing in the settlement
                // merchant's (Blue Opus) sub-account — see categorizeSplitPaymentRevenue.
                // Lenco's own narration for these inflows is inconsistent ("Split payment"
                // vs "Split-Inflow Payment - <txnId>"), so match both variants.
                const isSplitPaymentSweep = txnType === 'credit' && (
                    descLower.includes('split payment') ||
                    descLower.includes('split-inflow') ||
                    resolvedRef.toUpperCase().startsWith('SPLIT-')
                );

                // Subscription revenue: paywall payments from the Blue Opus product
                // gateway arrive with reference PG-SUB-{timestamp}-{id}.
                const isSubscriptionPayment = txnType === 'credit' &&
                    (resolvedRef.toUpperCase().startsWith('PG-SUB-') || txnRefRaw.toUpperCase().startsWith('PG-SUB-'));

                // Resolve the income account BEFORE the row is written so the ledger
                // row carries its contra account from the very first journal post.
                const autoRevenueAccount = isSplitPaymentSweep
                    ? await resolveAutoRevenueAccount(orgId, 'Transaction Service Revenue')
                    : isSubscriptionPayment
                        ? await resolveAutoRevenueAccount(orgId, 'Subscription Revenue')
                        : null;

                // ─── Check if cashbook entry already exists for this transaction ───
                // Multi-row-safe: .maybeSingle() errors out (data=null) when more than
                // one row matches — e.g. a finalized entry plus a stale PENDING twin —
                // which previously read as "no match" and created duplicate raw inflows.
                // Collect candidates and pick explicitly instead.
                let candidates: any[] = [];

                // 1. Check by the bank transaction UUID (txnId)
                const { data: byTxnId, error: byTxnIdErr } = await supabase
                    .from('cashbook_entries')
                    .select('id, status, description, wallet_id, debit, credit, date')
                    .eq('organization_id', orgId)
                    .eq('account_type', 'MONEYWISE_WALLET')
                    .eq('external_reference', txnId)
                    .limit(5);
                // A FAILED duplicate check must never read as "no duplicate": that is exactly how a row gets booked twice
                // (the 18 Sep 2026 cutover). Leave the transaction for the next cycle and make the failure visible.
                if (byTxnIdErr) {
                    await recordSyncFailure(orgId, txnId, `duplicate check failed: ${byTxnIdErr.message}`);
                    continue;
                }
                candidates = byTxnId || [];

                // 2. Check by the resolved merchant reference (e.g. DEP-...)
                if (resolvedRef) {
                    const { data: byRef, error: byRefErr } = await supabase
                        .from('cashbook_entries')
                        .select('id, status, description, wallet_id, debit, credit, date')
                        .eq('organization_id', orgId)
                        .eq('account_type', 'MONEYWISE_WALLET')
                        .eq('external_reference', resolvedRef)
                        .limit(5);
                    if (byRefErr) {
                        await recordSyncFailure(orgId, txnId, `reference duplicate check failed: ${byRefErr.message}`);
                        continue;
                    }
                    for (const row of byRef || []) {
                        if (!candidates.some((c) => c.id === row.id)) candidates.push(row);
                    }

                    // 3. Fallback: merchant reference substring in description (legacy
                    // intents created before external_reference was set at intent time)
                    if (candidates.length === 0) {
                        const { data: byDesc } = await supabase
                            .from('cashbook_entries')
                            .select('id, status, description, wallet_id, debit, credit, date')
                            .eq('organization_id', orgId)
                            .eq('account_type', 'MONEYWISE_WALLET')
                            .like('description', `%${resolvedRef}%`)
                            .limit(5);
                        candidates = byDesc || [];
                    }
                }

                const finalizedExisting = candidates.find((c) => c.status !== 'PENDING') || null;
                const pendingIntent = candidates.find((c) => c.status === 'PENDING') || null;

                if (finalizedExisting) {
                    // Already in the ledger. Heal partial prior runs: drop a redundant
                    // PENDING twin and make sure the sale isn't stuck PENDING.
                    if (pendingIntent) {
                        await supabase.from('cashbook_entries').delete().eq('id', pendingIntent.id).eq('status', 'PENDING');
                        console.log(`[Lenco Sync] Removed stale duplicate intent ${pendingIntent.id} (ref ${resolvedRef || txnId}).`);
                    }
                    if (txnType === 'credit' && resolvedRef) {
                        await completeSalesForReference(orgId, resolvedRef);
                    }
                    continue;
                }

                if (pendingIntent) {
                    if (txnType === 'credit') {
                        // Finalize the intent IN PLACE, preserving its sale description.
                        // (The old flow deleted the intent and recreated the entry from the
                        // raw bank narration — losing the product/customer detail, breaking
                        // receipt generation, and orphaning the payment entirely whenever
                        // the recreate failed.)
                        //
                        // NOTE: The MoneyWise platform charge is intentionally NOT posted to
                        // the wallet ledger. The wallet must mirror the actual Lenco balance.
                        try {
                            const sale = resolvedRef ? await buildSaleFinalization(orgId, resolvedRef) : null;
                            const intentDesc = (pendingIntent.description || '')
                                .replace('PENDING_INTENT: ', '')
                                .replace('PENDING_INTENT:', '')
                                .trim();
                            const finalDescription = sale?.description
                                || intentDesc
                                || txnDesc
                                || `Wallet Deposit | Ref: ${resolvedRef || txnId}`;

                            const isPublicSale = !!sale || resolvedRef.endsWith('-PUB') || descLower.startsWith('sale:') || descLower.startsWith('revenue:');
                            const inflowAmount = sale ? sale.amount
                                : (Number(pendingIntent.debit) > 0 ? Number(pendingIntent.debit)
                                : (isPublicSale ? Math.round(txnAmount * 0.975 * 100) / 100 : txnAmount));

                            const finalizedEntry = await cashbookService.finalizePendingIntent(orgId, pendingIntent.id, {
                                description: finalDescription,
                                debit: inflowAmount,
                                externalReference: resolvedRef || txnId,
                                fallbackExternalReference: txnId,
                                date: txnDate || undefined,
                                sender_name: sale?.senderName || null,
                                sender_phone: sale?.senderPhone || null,
                                account_id: autoRevenueAccount?.id || null,
                                ...(autoRevenueAccount ? { status: 'ACCOUNTED' } : {}),
                            });

                            if (resolvedRef) {
                                await completeSalesForReference(orgId, resolvedRef);
                            }
                            if (isSplitPaymentSweep && finalizedEntry?.id) {
                                await categorizeSplitPaymentRevenue(orgId, finalizedEntry.id);
                            }
                            if (isSubscriptionPayment && finalizedEntry?.id) {
                                await categorizeSubscriptionRevenue(orgId, finalizedEntry.id, resolvedRef || txnRefRaw);
                            }

                            finalizedCount++;
                            console.log(`[Lenco Sync] Finalized pending inflow intent ${pendingIntent.id} for ref ${resolvedRef || txnId}`);
                        } catch (entryErr: any) {
                            console.error(`[Lenco Sync] Failed to finalize pending inflow ${pendingIntent.id} for org ${org.name}:`, entryErr.message);
                        }
                    }
                    continue;
                }

                // No trace of this transaction in the ledger. Past the cutoff, history
                // is frozen: finalizing an existing intent (above) is allowed, creating
                // brand-new entries is not.
                if (isPreCutoff) {
                    continue;
                }

                // Last line of defence against booking money twice. A credit we could not link to any reference (the settlement
                // map had no entry for it) is only "new" if no sale we already booked accounts for it. If an unclaimed
                // DEP-… row of the same amount and day exists, that row IS this credit: pair it instead of booking again.
                if (txnType === 'credit' && !resolvedRef && !isSplitPaymentSweep && !isSubscriptionPayment) {
                    const dayMs = Date.parse(txnDate);
                    if (Number.isFinite(dayMs)) {
                        const from = new Date(dayMs - 86400000).toISOString().slice(0, 10);
                        const to = new Date(dayMs + 86400000).toISOString().slice(0, 10);
                        const { data: nearRows, error: nearErr } = await supabase
                            .from('cashbook_entries')
                            .select('id, date, debit, external_reference')
                            .eq('organization_id', orgId)
                            .eq('account_type', 'MONEYWISE_WALLET')
                            .eq('entry_type', 'INFLOW')
                            .neq('status', 'PENDING')
                            .like('external_reference', 'DEP-%')
                            .gte('date', from).lte('date', to)
                            .limit(500);
                        if (nearErr) {
                            // Cannot rule out an existing row → do not book (same stance as the duplicate checks above).
                            await recordSyncFailure(orgId, txnId, `merchant-row check failed: ${nearErr.message}`);
                            continue;
                        }
                        const twin = findUnclaimedMerchantRow(nearRows || [], { amount: txnAmount, day: txnDate }, linkedMerchantRefs, pairedMerchantRows);
                        if (twin) {
                            pairedMerchantRows.add(twin.id);
                            console.warn(`[Lenco Sync] Credit ${txnId} (K${txnAmount}, ${txnDate}) had no reference in the settlement map but row ${twin.id.slice(0, 8)} (${twin.external_reference}) already accounts for it — not booking it again.`);
                            continue;
                        }
                    }
                }

                // If not found, log it as a new transaction!
                if (txnType === 'credit') {
                    // New Inflow
                    console.log(`[Lenco Sync] Logging new inflow transaction: ID=${txnId}, Amt=K${txnAmount}`);

                    // Recover the sale from product_sales when the merchant reference
                    // resolves to one. The intent may have been lost (cleanup race,
                    // failed prior finalize), but the sale row still tells us the
                    // product, customer, and face amount — log a proper receiptable
                    // "Sale:" entry instead of the raw bank narration.
                    const sale = resolvedRef ? await buildSaleFinalization(orgId, resolvedRef) : null;

                    const isPublicSale = resolvedRef.endsWith('-PUB') || descLower.startsWith('sale:') || descLower.startsWith('revenue:');
                    const inflowAmount = sale ? sale.amount : (isPublicSale ? txnAmount * 0.975 : txnAmount);
                    const entryDescription = sale?.description || txnDesc || `Wallet Deposit | Ref: ${resolvedRef || txnId}`;
                    const entryStatus = sale ? 'COMPLETED' : 'UNACCOUNTED';
                    // Use the merchant reference as external_reference if available so that
                    // the unique index (uniq_cashbook_inflow_per_reference) matches what the
                    // webhook would have stored, preventing future duplicates.
                    const entryExternalRef = resolvedRef || txnId;

                    // NOTE: The MoneyWise platform charge is intentionally NOT posted to the
                    // wallet ledger. The wallet must mirror the actual Lenco balance, which does
                    // not deduct this fee. Any real fee settlement appears as its own Lenco debit.
                    try {
                        let newEntry;
                        try {
                            newEntry = await cashbookService.createEntry(orgId, {
                                date: (txn.datetime || new Date().toISOString()).split('T')[0],
                                description: entryDescription,
                                debit: inflowAmount,
                                credit: 0,
                                entry_type: 'INFLOW',
                                account_type: 'MONEYWISE_WALLET',
                                status: autoRevenueAccount ? 'ACCOUNTED' : entryStatus,
                                wallet_id: walletId,
                                external_reference: entryExternalRef,
                                sender_name: sale?.senderName || null,
                                sender_phone: sale?.senderPhone || null,
                                ...(autoRevenueAccount ? { account_id: autoRevenueAccount.id } : {}),
                            } as any);
                        } catch (createErr: any) {
                            // The resolved merchant reference can collide with another
                            // organization's INFLOW row under the GLOBAL
                            // uniq_cashbook_inflow_per_reference index (e.g. a "Split payment"
                            // sweep credit resolving to the originating org's own DEP-... ref).
                            // Fall back to the bank transaction ID, which is unique by construction.
                            if (createErr?.message?.includes('uniq_cashbook_inflow_per_reference') && entryExternalRef !== txnId) {
                                console.warn(`[Lenco Sync] external_reference '${entryExternalRef}' collided globally; retrying with txnId '${txnId}' for org ${org.name}`);
                                newEntry = await cashbookService.createEntry(orgId, {
                                    date: (txn.datetime || new Date().toISOString()).split('T')[0],
                                    description: entryDescription,
                                    debit: inflowAmount,
                                    credit: 0,
                                    entry_type: 'INFLOW',
                                    account_type: 'MONEYWISE_WALLET',
                                    status: autoRevenueAccount ? 'ACCOUNTED' : entryStatus,
                                    wallet_id: walletId,
                                    external_reference: txnId,
                                    sender_name: sale?.senderName || null,
                                    sender_phone: sale?.senderPhone || null,
                                    ...(autoRevenueAccount ? { account_id: autoRevenueAccount.id } : {}),
                                } as any);
                            } else {
                                throw createErr;
                            }
                        }

                        if (sale && resolvedRef) {
                            await completeSalesForReference(orgId, resolvedRef);
                        }
                        if (isSplitPaymentSweep && newEntry?.id) {
                            await categorizeSplitPaymentRevenue(orgId, newEntry.id);
                        }
                        if (isSubscriptionPayment && newEntry?.id) {
                            await categorizeSubscriptionRevenue(orgId, newEntry.id, resolvedRef || txnRefRaw);
                        }

                        newEntriesCount++;
                    } catch (entryErr: any) {
                        console.error(`[Lenco Sync] Failed to log new inflow ${txnId} for org ${org.name}:`, entryErr.message);
                        await recordSyncFailure(orgId, txnId, entryErr.message);
                    }

                } else if (txnType === 'debit') {
                  try {
                    // New Outflow (Debit)
                    console.log(`[Lenco Sync] Logging new debit transaction: ID=${txnId}, Amt=K${txnAmount}`);

                    // Match to an existing requisition / disbursement
                    let matchedDisb: any = null;
                    const refLower = resolvedRef.toLowerCase();
                    
                    if (refLower && refToDisb.has(refLower)) {
                        matchedDisb = refToDisb.get(refLower);
                    }
                    
                    if (!matchedDisb && refLower) {
                        for (const [key, disb] of refToDisb.entries()) {
                            if (key && (refLower.includes(key) || key.includes(refLower))) {
                                matchedDisb = disb;
                                break;
                            }
                        }
                    }
                    
                    if (!matchedDisb) {
                        const reqMatch = txnDesc.match(/#([a-f0-9]{8})/i);
                        if (reqMatch) {
                            const shortId = reqMatch[1].toLowerCase();
                            matchedDisb = reqIdToDisb.get(shortId);
                        }
                    }

                    const requisitionId = matchedDisb?.requisition_id || null;

                    if (requisitionId) {
                        // Check if a wallet-disbursement ledger entry already exists for this
                        // requisition in ANY non-pending state. Matching DISBURSED-only missed rows
                        // already advanced to COMPLETED, so the sync re-finalized confirmed
                        // disbursements into duplicate outflows. (finalizeWalletDisbursementLedger
                        // self-guards too; this avoids the redundant call.) Do NOT exclude
                        // voucher_id — a confirmed change deposit sets voucher_id on this SAME
                        // row, so filtering it out made the guard blind to the row it exists to detect.
                        const { data: existingLedger } = await supabase
                            .from('cashbook_entries')
                            .select('id')
                            .eq('requisition_id', requisitionId)
                            .eq('entry_type', 'DISBURSEMENT')
                            .neq('status', 'PENDING')
                            .limit(1);

                        if (!existingLedger || existingLedger.length === 0) {
                            console.log(`[Lenco Sync] Finalizing ledger for matched requisition ${requisitionId}`);
                            await cashbookService.finalizeWalletDisbursementLedger(requisitionId);
                            finalizedCount++;
                        }

                        // Tag the requisition's disbursement entry with the Lenco transaction id so
                        // future syncs dedup against it (preventing a duplicate raw expense entry).
                        await supabase
                            .from('cashbook_entries')
                            .update({ external_reference: txnId })
                            .eq('requisition_id', requisitionId)
                            .eq('status', 'DISBURSED')
                            .is('external_reference', null);
                    } else {
                        // The debit may already be represented by a requisition disbursement whose
                        // line items reference this Lenco transaction. This covers requisitions paid
                        // via MULTIPLE Lenco transactions, where a single bundled disbursement entry
                        // already accounts for this txn's amount (so external_reference on that entry
                        // can only point at one of the txns). Without this check the other txn(s)
                        // would be re-logged as duplicate expenses.
                        const refDigits = (txnDesc.match(/\b(\d{6,})\b/) || [])[1];
                        if (refDigits) {
                            const { data: liHit } = await supabase
                                .from('line_items')
                                .select('requisition_id, requisitions!inner(organization_id)')
                                .eq('requisitions.organization_id', orgId)
                                .ilike('description', `%${refDigits}%`)
                                .limit(1)
                                .maybeSingle();
                            if (liHit) {
                                console.log(`[Lenco Sync] Debit ${txnId} (ref ${refDigits}) already covered by requisition ${String(liHit.requisition_id).slice(0, 8)} disbursement. Skipping.`);
                                continue;
                            }
                        }

                        // Otherwise, try to ADOPT an existing unlinked outflow (e.g. a requisition
                        // disbursement created by the payout flow) for the same money-out, to avoid
                        // duplicate entries. Match on the gross amount (payment + bank fee) and date.
                        const { data: adoptable } = await supabase
                            .from('cashbook_entries')
                            .select('id')
                            .eq('organization_id', orgId)
                            .eq('wallet_id', walletId)
                            .eq('account_type', 'MONEYWISE_WALLET')
                            .is('external_reference', null)
                            .in('entry_type', ['DISBURSEMENT', 'EXPENSE'])
                            .eq('date', txnDate)
                            .gte('credit', txnGross - 0.01)
                            .lte('credit', txnGross + 0.01)
                            .limit(1)
                            .maybeSingle();

                        if (adoptable) {
                            await supabase
                                .from('cashbook_entries')
                                .update({ external_reference: txnId })
                                .eq('id', adoptable.id);
                        } else if (await linkDebitToRecordedPayout(orgId, walletId, txn, txnGross, txnDate, txnId)) {
                            // Logged against the requisition that paid it — see the helper.
                        } else {
                            // Genuinely new direct outflow -> log at gross so the wallet mirrors Lenco.
                            // Outflows have no unique index on external_reference (inflows do), so two overlapping runs — or a run
                            // against a stale copy of the ledger — could book the same debit twice. Claim the transaction first:
                            // the claim is an insert-once marker, so only one run can ever book it.
                            if (await claimDebitBooking(orgId, txnId)) {
                                await cashbookService.createEntry(orgId, {
                                    date: (txn.datetime || new Date().toISOString()).split('T')[0],
                                    description: txnDesc || `Wallet Outflow | Ref: ${resolvedRef || txnId}`,
                                    debit: 0,
                                    credit: txnGross,
                                    entry_type: 'EXPENSE',
                                    account_type: 'MONEYWISE_WALLET',
                                    status: 'COMPLETED',
                                    wallet_id: walletId,
                                    external_reference: txnId
                                } as any);
                                newEntriesCount++;
                            }
                        }
                    }
                  } catch (debitErr: any) {
                      console.error(`[Lenco Sync] Failed to process debit transaction ${txnId} for org ${org.name}:`, debitErr.message);
                      await releaseDebitClaim(orgId, txnId);              // nothing was booked: let the next cycle retry
                      await recordSyncFailure(orgId, txnId, debitErr.message);
                  }
                }
            }

            if (ranOutOfTime) {
                // No marker: the next run goes over the same window and carries on where this one stopped.
                console.warn(`[Lenco Sync] ${org.name}: out of time — the next run continues (${newEntriesCount} new, ${finalizedCount} finalized so far).`);
                syncResults.push({ orgId, orgName: org.name, success: true, partial: true, syncedCount: newEntriesCount, finalizedCount });
                break;
            }

            // ─── Stale-intent janitor (redundancy layer) ─────────────────────
            // The webhook can miss a payment AND the transaction-matching above can
            // miss it too (settlement not yet listed, page-1 window passed, txn dated
            // before the cutoff). A paid intent must still never stay PENDING forever:
            // re-check old intents directly against Lenco collections by reference.
            //   successful            → finalize (description/amount from the sale)
            //   failed / never-found  → after 24h, remove the dead intent and mark
            //                           its sale FAILED (no money ever moved)
            //   anything ambiguous    → leave for the next cycle
            try {
                const JANITOR_MIN_AGE_MS = 30 * 60 * 1000;        // ignore in-flight payments
                const JANITOR_DELETE_AGE_MS = 24 * 60 * 60 * 1000; // only declare dead after a day

                const { data: staleIntents } = await supabase
                    .from('cashbook_entries')
                    .select('id, description, debit, date, created_at, external_reference')
                    .eq('organization_id', orgId)
                    .eq('account_type', 'MONEYWISE_WALLET')
                    .eq('entry_type', 'INFLOW')
                    .eq('status', 'PENDING')
                    .lt('created_at', new Date(Date.now() - JANITOR_MIN_AGE_MS).toISOString())
                    .order('created_at', { ascending: true })
                    .limit(20);

                for (const intent of staleIntents || []) {
                    if (Date.now() - SYNC_START_MS > SYNC_HARD_STOP_MS) break;
                    const refMatch = (intent.description || '').match(/\|\s*Ref:\s*([^\s|]+)/i);
                    const intentRef = (intent.external_reference || (refMatch ? refMatch[1] : '') || '').trim();
                    if (!intentRef || intentRef.toUpperCase().startsWith('CHG-')) continue;

                    let collection: any = refToCollection.get(intentRef) || null;
                    let definitiveNotFound = false;
                    if (!collection) {
                        try {
                            collection = await LencoService.getCollectionStatus(intentRef, secretKey);
                        } catch (statusErr: any) {
                            const msg = (statusErr?.message || '').toLowerCase();
                            if (msg.includes('not found') || msg.includes('invalid') || msg.includes('404')) {
                                definitiveNotFound = true;
                            } else {
                                continue; // transient error — retry next cycle
                            }
                        }
                    }

                    const colStatus = (collection?.status || '').toLowerCase();

                    if (collection && (colStatus === 'successful' || colStatus === 'settled')) {
                        try {
                            const sale = await buildSaleFinalization(orgId, intentRef);
                            const intentDesc = (intent.description || '')
                                .replace('PENDING_INTENT: ', '')
                                .replace('PENDING_INTENT:', '')
                                .trim();
                            const description = sale?.description || intentDesc || `Wallet Deposit | Ref: ${intentRef}`;

                            const grossAmount = parseFloat(collection.amount || '0');
                            const isPub = intentRef.endsWith('-PUB') || description.startsWith('Sale:') || description.startsWith('Revenue:');
                            const amount = sale ? sale.amount
                                : (Number(intent.debit) > 0 ? Number(intent.debit)
                                : (isPub ? Math.round(grossAmount * 0.975 * 100) / 100 : grossAmount));

                            await cashbookService.finalizePendingIntent(orgId, intent.id, {
                                description,
                                debit: amount,
                                externalReference: intentRef,
                                sender_name: sale?.senderName || null,
                                sender_phone: sale?.senderPhone || null,
                            });
                            await completeSalesForReference(orgId, intentRef);
                            finalizedCount++;
                            console.log(`[Lenco Sync][Janitor] Finalized stale PAID intent ${intent.id} (ref ${intentRef}).`);
                        } catch (finalizeErr: any) {
                            console.error(`[Lenco Sync][Janitor] Failed to finalize stale intent ${intent.id}:`, finalizeErr.message);
                        }
                    } else if (
                        (definitiveNotFound || colStatus === 'failed' || colStatus === 'expired' || colStatus === 'cancelled') &&
                        (Date.now() - new Date(intent.created_at).getTime()) > JANITOR_DELETE_AGE_MS
                    ) {
                        // Authoritative dropped/declined attempt: Lenco says it never completed and it is long past
                        // its window. Emitted here (not from the client) so it counts even if the payer just left.
                        trackFlow('failed', {
                            reference: intentRef, organizationId: orgId,
                            failureType: definitiveNotFound ? 'not_found_on_provider' : colStatus === 'expired' ? 'expired' : colStatus === 'cancelled' ? 'customer_cancelled' : 'declined',
                            errorCode: definitiveNotFound ? 'not_found' : String(colStatus),
                            durationSeconds: Math.round((Date.now() - new Date(intent.created_at).getTime()) / 1000),
                        });
                        await supabase.from('cashbook_entries').delete().eq('id', intent.id).eq('status', 'PENDING');
                        await supabase
                            .from('product_sales')
                            .update({ status: 'FAILED', updated_at: new Date().toISOString() })
                            .eq('organization_id', orgId)
                            .eq('reference', intentRef)
                            .eq('status', 'PENDING');
                        console.log(`[Lenco Sync][Janitor] Removed dead intent ${intent.id} (ref ${intentRef}, lenco status: ${definitiveNotFound ? 'not-found' : colStatus}).`);
                    }
                }
            } catch (janitorErr: any) {
                console.error(`[Lenco Sync][Janitor] Error for org ${org.name}:`, janitorErr.message);
            }

            // ─── Stuck wallet-disbursement janitor ────────────────────────────
            // A requisition's status flips to RECEIVED at disbursal time, before
            // Lenco confirms anything — it's an optimistic lock, not a confirmed
            // outcome. Confirmation normally happens via the initial synchronous
            // poll, an in-memory deferred retry, or the transfer webhook. All three
            // can miss: the deferred retry is fire-and-forget in-process and does
            // not survive a serverless function ending; the webhook can be missed
            // or (previously) rejected for orgs signing with their own key; and a
            // FAILED transfer never appears in the account transaction feed above
            // (no money moved), so the debit-matching loop can never catch it.
            // This re-checks each unconfirmed digital disbursement directly against
            // /transfers/status, which is the only reliable source for a failure —
            // finalizing successes and reverting failures so the requisition status
            // never drifts from what actually happened on Lenco.
            try {
                const CANDIDATE_MIN_AGE_MS = 2 * 60 * 1000; // let the live disbursal flow finish first
                const candidateCutoff = new Date(Date.now() - CANDIDATE_MIN_AGE_MS).toISOString();

                const { data: pendingDisbursements } = await supabase
                    .from('disbursements')
                    .select('requisition_id, external_reference, requisitions!inner(status, organization_id, updated_at)')
                    .eq('requisitions.organization_id', orgId)
                    .in('requisitions.status', ['RECEIVED', 'DISBURSED'])
                    .not('external_reference', 'is', null)
                    .lt('requisitions.updated_at', candidateCutoff)
                    .limit(25);

                const candidates = (pendingDisbursements || []).filter(
                    (d: any) => !d.external_reference.startsWith('SIM-PAY-') && !d.external_reference.startsWith('SIM-EXC-')
                );

                if (candidates.length > 0) {
                    const reqIds = candidates.map((d: any) => d.requisition_id);
                    // Do NOT exclude voucher_id — a confirmed change deposit sets voucher_id on
                    // this SAME row, so filtering it out made the janitor blind to requisitions
                    // that were already disbursed, re-triggering ensureWalletTransferConfirmed
                    // (which can even revert an already-completed disbursement on a stale Lenco lookup).
                    const { data: finalizedEntries } = await supabase
                        .from('cashbook_entries')
                        .select('requisition_id')
                        .in('requisition_id', reqIds)
                        .eq('entry_type', 'DISBURSEMENT')
                        .neq('status', 'PENDING');
                    const finalizedSet = new Set((finalizedEntries || []).map((e: any) => e.requisition_id));

                    for (const disb of candidates) {
                        if (finalizedSet.has(disb.requisition_id)) continue;
                        // Each iteration is a live Lenco API call; up to 25 of them could
                        // alone exceed the function's time budget. Bail with time to spare
                        // — same shared clock as the org loop and the ledger sweep below.
                        if (Date.now() > SYNC_START_MS + SYNC_TIME_BUDGET_MS) {
                            console.warn(`[Lenco Sync][Disbursement Janitor] Time budget exceeded for org ${org.name} — deferring remaining candidates to the next cycle.`);
                            break;
                        }
                        try {
                            const result = await ensureWalletTransferConfirmed(disb.requisition_id, orgId);
                            if (result.confirmed) {
                                console.log(`[Lenco Sync][Disbursement Janitor] Confirmed requisition ${String(disb.requisition_id).slice(0, 8)}.`);
                            } else if (result.status === 'failed' || result.status === 'not_found') {
                                console.warn(`[Lenco Sync][Disbursement Janitor] Reverted requisition ${String(disb.requisition_id).slice(0, 8)} — transfer ${result.status} on Lenco.`);
                            }
                        } catch (reconErr: any) {
                            console.error(`[Lenco Sync][Disbursement Janitor] Error reconciling requisition ${disb.requisition_id}:`, reconErr.message);
                        }
                    }
                }
            } catch (disbJanitorErr: any) {
                console.error(`[Lenco Sync][Disbursement Janitor] Error for org ${org.name}:`, disbJanitorErr.message);
            }

            // GL reconciliation safety net: re-post any cashbook entries whose journal is
            // missing or stale (e.g. line items recategorized, or a path that skipped the
            // live hooks). Idempotent and a no-op when everything is already posted.
            // Shares this request's own clock/budget (not runSweep's standalone default)
            // so a slow or pathological org's sweep can never itself blow the function's
            // maxDuration — see [[vercel-cost-pause]] for the 2026-07-10 504 this fixes.
            try {
                await ledgerService.runSweep(orgId, Math.min(SYNC_START_MS + SYNC_TIME_BUDGET_MS, Date.now() + 3_000)); // capped per org: one backlog must not starve the rest
            } catch (sweepErr: any) {
                console.error(`[Lenco Sync][Ledger Sweep] Error for org ${org.name}:`, sweepErr.message);
            }

            // Done: move the marker forward (never backwards) so the next run only looks at what's new.
            await writeSyncMarker(
                orgId,
                Math.max(newestTxnMs, marker?.throughMs ?? 0),
                isFullPass ? syncNowMs : (marker?.fullAtMs ?? syncNowMs),
                syncNowMs,
            );

            syncResults.push({
                orgId,
                orgName: org.name,
                success: true,
                syncedCount: newEntriesCount,
                finalizedCount: finalizedCount
            });
        }

        // ── Ledger Guardian: re-verify what this cycle touched, repair what is provably safe, record health ──
        // Runs AFTER the booking loop and inside its own time box, so it can never starve the sync. See ledgerGuardian/.
        let guardianSummary: any = undefined;
        if (guardianMode() !== 'off' && !blockSeenSince(SYNC_START_MS)) {
            try {
                const touched = syncResults.filter(r => r.success && r.orgId).map(r => r.orgId as string);
                const results = await runGuardianCycle(touched, SYNC_START_MS + 38_000);   // never start work that could outlive the function's hard limit
                guardianSummary = results.map(r => ({ org: r.org.slice(0, 8), status: r.health.status, kind: r.health.kind, issues: r.health.issues.length, healed: r.health.healed.length, skipped: r.skipped }));
            } catch (guardErr: any) {
                console.warn('[Lenco Sync] Ledger Guardian cycle failed (non-fatal):', guardErr?.message);
            }
        }

        return res.json({
            success: true,
            results: syncResults,
            ...(guardianSummary ? { guardian: guardianSummary } : {})
        });

    } catch (error: any) {
        console.error('[Lenco Sync] Critical sync error:', error);
        return res.status(500).json({ error: 'Internal server error during synchronization', details: error.message });
    }
};

export const syncAllLencoTransactions = (req: Request, res: Response) => runLencoSync(req, res);

/**
 * Ledger Guardian on demand (secret-protected like /sync): POST /lenco/guardian  { orgId?, full?, heal? }
 *  - with orgId: verifies that one organization now (full pass when `full`), healing when mode=heal (or `heal` is true).
 *  - without: runs one guardian cycle over every Lenco-linked organization within a time box (one FULL pass at most).
 */
export const runLedgerGuardian = async (req: Request, res: Response) => {
    const syncSecret = process.env.LENCO_SYNC_SECRET;
    if (syncSecret && req.headers['authorization'] !== `Bearer ${syncSecret}`) return res.status(401).json({ error: 'Unauthorized' });
    try {
        const { orgId, full, heal } = { ...(req.query as any), ...(req.body || {}) };
        if (orgId) {
            const r = await runOrgGuardian(String(orgId), { full: full === true || full === 'true' || full === '1', heal: heal === undefined ? undefined : (heal === true || heal === 'true' || heal === '1') });
            return res.json({ success: true, result: r.health, skipped: r.skipped });
        }
        const { data: orgs } = await supabase.from('organizations').select('id').not('lenco_subaccount_id', 'is', null);
        const results = await runGuardianCycle((orgs || []).map((o: any) => o.id), Date.now() + 38_000);
        return res.json({ success: true, results: results.map(r => ({ org: r.org, status: r.health.status, kind: r.health.kind, issues: r.health.issues.length, healed: r.health.healed.length, skipped: r.skipped })) });
    } catch (e: any) {
        return res.status(500).json({ error: e?.message || 'guardian failed' });
    }
};

export const syncMyOrganizationLencoTransactions = (req: Request, res: Response) => {
    const orgId = (req as any).user?.organization_id;
    if (!orgId) return res.status(400).json({ error: 'Missing organization context' });
    return runLencoSync(req, res, orgId);
};

/**
 * TEMPORARY diagnostic endpoints for validating the Collections API migration
 * (own-UX mobile money checkout, replacing the LencoPay widget). Runs the real
 * Lenco call from the deployed API's IP, since /collections/status gets
 * Cloudflare-403'd from some dev networks. Gated the same way as /sync — remove
 * once the migration is validated.
 */
function checkSyncSecret(req: Request, res: Response): boolean {
    const authHeader = req.headers['authorization'];
    const syncSecret = process.env.LENCO_SYNC_SECRET;
    if (syncSecret && authHeader !== `Bearer ${syncSecret}`) {
        res.status(401).json({ error: 'Unauthorized' });
        return false;
    }
    return true;
}

export const testInitiateCollection = async (req: Request, res: Response) => {
    if (!checkSyncSecret(req, res)) return;
    try {
        const { amount, phone, operator, reference } = req.body;
        if (!amount || !phone || !operator) {
            return res.status(400).json({ error: 'amount, phone, and operator are required' });
        }
        const result = await LencoService.initiateMobileMoneyCollection({
            amount: Number(amount),
            reference: reference || `TEST-COLLECT-${Date.now()}`,
            phone,
            operator
        });
        return res.json({ success: true, data: result });
    } catch (error: any) {
        return res.status(500).json({ error: error.message });
    }
};

export const testCollectionStatus = async (req: Request, res: Response) => {
    if (!checkSyncSecret(req, res)) return;
    try {
        const { reference } = req.params;
        const result = await LencoService.getCollectionStatus(reference);
        return res.json({ success: true, data: result });
    } catch (error: any) {
        return res.status(500).json({ error: error.message });
    }
};

export const reportDiagnosticLogs = async (req: Request, res: Response) => {
    try {
        const { walletId, errorType, logs } = req.body;
        // Hardcoded support email based on user's instruction
        const to = 'masterfees101@gmail.com';

        await emailService.sendDiagnosticReport({
            walletId: walletId || 'Unknown',
            errorType: errorType || 'Unknown Error',
            logs: logs || {},
            to
        });

        return res.json({ success: true });
    } catch (error: any) {
        console.error('[DiagnosticReport] Failed to send:', error);
        return res.status(500).json({ error: 'Failed to send diagnostic report' });
    }
};
