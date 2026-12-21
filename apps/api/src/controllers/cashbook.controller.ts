import { recordReconciliation } from '../services/reconciliationRecord.service';
import { CARD_ACCOUNT_TYPE, walletConnected, liveCardBalance } from '../services/lipila.service';
import { trackFlow } from '../lib/moneyFlowTracking';
import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { cashbookService } from '../services/cashbook.service';
import { decisionRouter } from '../services/ai/decision.router';
import { recordManualEntry as recordManualEntryService, ManualEntryError } from '../services/manualEntry.service';
import { recordManualSale as recordManualSaleService, ManualSaleError } from '../services/manualSale.service';
import { supabase } from '../lib/supabase';
import { QuickBooksService } from '../services/quickbooks.service';
import { ledgerService } from '../services/ledger.service';
import { releaseAllocationsIfNotReceivable } from '../services/customerInvoice.service';
import { calculatePlatformFee } from '../utils/platformFee';
import { liveLencoStatus, applyLiveBalance } from '../services/liveWalletBalance.service';
import { ensureWalletAssetAccount, ensurePassThroughAccount, ensureTransferClearingAccount } from '../services/walletAccount.service';
import { listHeldMoney } from '../services/heldMoney.service';
import { OwnTransferError, markAsTransfer, unlinkTransfer, transferOptions, transferOf, ownAccountForLedgerAccount } from '../services/ownTransfer.service';

/**
 * Get all cashbook entries with optional filters
 */
/**
 * Helper to sanitize cashbook entries by removing the reference suffix from the description.
 * This ensures raw references used for backend deduplication are hidden from the UI.
 */
const sanitizeEntry = (entry: any) => {
    if (!entry) return entry;
    if (entry.description) {
        entry.description = entry.description.split(' | Ref:')[0];
    }
    if (entry.requisitions && entry.requisitions.description) {
        entry.requisitions.description = entry.requisitions.description.split(' | Ref:')[0];
    }
    return entry;
};

/**
 * Get all cashbook entries with optional filters
 */
export const getCashbookEntries = async (req: any, res: any): Promise<any> => {
    // ... existing entries logic ... (simplified for brevity, assume unchanged or just import updated)
    try {
        const { startDate, endDate, entryType, accountType, walletId, limit } = req.query;
        const organizationId = (req as any).user.organization_id;

        if (!organizationId) {
            return res.status(400).json({ error: 'User organization context missing' });
        }

        const entries = await cashbookService.getEntries(organizationId, {
            startDate: startDate as string,
            endDate: endDate as string,
            entryType: entryType as string,
            accountType: accountType as string,
            walletId: walletId as string,
            limit: limit ? parseInt(limit as string) : undefined
        });

        const sanitizedEntries = entries.map(sanitizeEntry);
        res.json(sanitizedEntries);
    } catch (error: any) {
        console.error('Error fetching cashbook entries:', error);
        res.status(500).json({ error: 'Failed to fetch cashbook entries', details: error.message });
    }
};

/**
 * Get current cash balance
 */
export const getCashBalance = async (req: any, res: any): Promise<any> => {
    try {
        const { accountType, walletId, organizationId } = req.query;
        const userOrgId = (req as any).user.organization_id;
        const userRole = (req as any).user.role;

        // Use requested org if provided and user is authorized (Admin/Accountant), else fallback to user's org
        let targetOrgId = userOrgId;
        if (organizationId && (userRole === 'ADMIN' || userRole === 'ACCOUNTANT' || userRole === 'CASHIER')) {
            targetOrgId = organizationId;
        }

        if (!targetOrgId) {
            return res.status(400).json({ error: 'Organization context missing' });
        }

        const balance = await cashbookService.getCurrentBalance(targetOrgId, accountType as string, walletId as string);
        res.json({ balance });
    } catch (error: any) {
        console.error('Error fetching cash balance:', error);
        res.status(500).json({ error: 'Failed to fetch cash balance', details: error.message });
    }
};

/**
 * Get cashbook summary for a date range
 */
export const getCashbookSummary = async (req: any, res: any): Promise<any> => {
    try {
        const { startDate, endDate, accountType, walletId } = req.query;
        const organizationId = (req as any).user.organization_id;

        if (!startDate || !endDate) {
            return res.status(400).json({ error: 'startDate and endDate are required' });
        }

        if (!organizationId) {
            return res.status(400).json({ error: 'User organization context missing' });
        }

        const summary = await cashbookService.getSummary(
            organizationId,
            startDate as string,
            endDate as string,
            accountType as string,
            walletId as string
        );

        res.json(summary);
    } catch (error: any) {
        console.error('Error fetching cashbook summary:', error);
        res.status(500).json({ error: 'Failed to fetch cashbook summary', details: error.message });
    }
};

/**
 * Reconcile cash (compare system balance vs physical count)
 */
export const reconcileCash = async (req: any, res: any): Promise<any> => {
    try {
        const { physicalCount, denominations, notes, accountType } = req.body;
        const userId = (req as any).user.id;
        const organizationId = (req as any).user.organization_id;

        if (typeof physicalCount !== 'number' || physicalCount < 0) {
            return res.status(400).json({ error: 'Valid physicalCount is required' });
        }

        if (!organizationId) {
            return res.status(400).json({ error: 'User organization context missing' });
        }

        const systemBalance = await cashbookService.getCurrentBalance(organizationId, accountType);
        const variance = physicalCount - systemBalance;

        // If there's a variance, create an adjustment entry
        if (Math.abs(variance) > 0.01) { // Allow for floating point rounding
            await cashbookService.createEntry(organizationId, {
                entry_type: 'ADJUSTMENT',
                description: `Cash reconciliation adjustment (${variance > 0 ? 'Over' : 'Short'}: K${Math.abs(variance).toFixed(2)})${notes ? ' - ' + notes : ''}`,
                debit: variance > 0 ? variance : 0,
                credit: variance < 0 ? Math.abs(variance) : 0,
                date: new Date().toISOString().split('T')[0],
                created_by: userId,
                account_type: accountType || 'CASH'
            });
        }

        res.json({
            systemBalance,
            physicalCount,
            variance,
            isBalanced: Math.abs(variance) < 0.01,
            denominations,
            notes
        });
    } catch (error: any) {
        console.error('Error reconciling cash:', error);
        res.status(500).json({ error: 'Failed to reconcile cash', details: error.message });
    }
};

/**
 * Log cash return (excess)
 */
export const returnExcessCash = async (req: any, res: any): Promise<any> => {
    try {
        const { requisitionId, amount, description } = req.body;
        const userId = (req as any).user.id;
        const organizationId = (req as any).user.organization_id;

        if (!requisitionId || typeof amount !== 'number' || amount <= 0) {
            return res.status(400).json({ error: 'Valid requisitionId and amount are required' });
        }

        if (!organizationId) {
            return res.status(400).json({ error: 'User organization context missing' });
        }

        // We no longer call cashbookService.logReturn to avoid duplicate entries.
        // Instead, we let the finalization logic handle the netting.
        // We just ensure the disbursement record is updated with the returned amount.
        const { error: updateError } = await supabase
            .from('disbursements')
            .update({
                actual_change_amount: amount,
                change_submission_method: 'CASH'
            })
            .eq('requisition_id', requisitionId);

        if (updateError) throw updateError;

        res.json({ message: 'Cash return recorded for netting.' });
    } catch (error: any) {
        console.error('Error logging cash return:', error);
        res.status(500).json({ error: 'Failed to log cash return', details: error.message });
    }
};

/**
 * Log cash inflow
 */
export const logCashInflow = async (req: any, res: any): Promise<any> => {
    try {
        const { personName, purpose, contactDetails, date, amount, denominations, accountType } = req.body;
        const userId = (req as any).user.id;
        const organizationId = (req as any).user.organization_id;

        if (!personName || !purpose || typeof amount !== 'number' || amount <= 0) {
            return res.status(400).json({ error: 'personName, purpose, and a valid amount are required' });
        }

        if (!organizationId) {
            return res.status(400).json({ error: 'User organization context missing' });
        }

        const entry = await cashbookService.logInflow(
            organizationId,
            { personName, purpose, contactDetails, date, amount, denominations, accountType },
            userId
        );

        res.json(sanitizeEntry(entry));
    } catch (error: any) {
        console.error('Error logging cash inflow:', error);
        res.status(500).json({ error: 'Failed to log cash inflow', details: error.message });
    }
};

/**
 * Record a manual (non-Lenco) product sale paid by cash / mobile money / bank.
 * The booking logic lives in services/manualSale.service.ts, shared with the public API (POST /api/v1/sales).
 */
export const recordManualSale = async (req: any, res: any): Promise<any> => {
    try {
        const { items, amount, paymentDate, accountType, methodLabel, customerName, customerPhone } = req.body;
        const userId = (req as any).user.id;
        const organizationId = (req as any).user.organization_id;

        if (!organizationId) {
            return res.status(400).json({ error: 'User organization context missing' });
        }

        const result = await recordManualSaleService({
            organizationId, userId, items, amount, paymentDate, accountType, methodLabel, customerName, customerPhone,
        });
        return res.json({
            reference: result.reference,
            referenceNumber: result.referenceNumber,
            amount: result.amount,
            entryId: result.entryId
        });
    } catch (error: any) {
        if (error instanceof ManualSaleError) return res.status(error.httpStatus).json({ error: error.message });
        console.error('Error recording manual sale:', error);
        res.status(500).json({ error: 'Failed to record manual sale', details: error.message });
    }
};

/**
 * Manual entry for an external account (bank / mobile money tracked by hand), used mainly
 * by personal accounts: money that moved outside MoneyWise that the user wants on the books.
 *
 * The user gives direction, amount, what it was and which external account; the AI picks the
 * accounting treatment — an INCOME category for money in, an EXPENSE category for money out —
 * and createEntry posts the balanced journal against the external account, so it lands in
 * Reporting under that category. If the AI isn't confident the entry is still saved (so the
 * balance is right) but left uncategorised for the user to pick; the app offers that straight away.
 */
export const recordManualEntry = async (req: any, res: any): Promise<any> => {
    try {
        const { direction, amount, description, date, externalWalletId, accountId, clientId } = req.body ?? {};
        // An entry made offline carries an id the phone generated, so sending it twice (a retry after a dropped connection) books it once.
        const safeClientId = typeof clientId === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(clientId) ? clientId : null;
        const organizationId = req.user.organization_id;
        if (!organizationId) return res.status(400).json({ error: 'User organization context missing' });
        const result = await recordManualEntryService({ orgId: organizationId, userId: req.user.id, direction, amount, description, date, externalWalletId, accountId, ...(safeClientId ? { externalReference: `MOBILE-${safeClientId}` } : {}) });
        res.status(201).json(result);
    } catch (error: any) {
        if (error instanceof ManualEntryError) return res.status(error.httpStatus).json({ error: error.message });
        console.error('Error recording manual entry:', error);
        res.status(500).json({ error: 'Failed to record the entry', details: error.message });
    }
};

/**
 * Log wallet deposit intent
 */
export const logWalletDepositIntent = async (req: any, res: any): Promise<any> => {
    try {
        const { reference, purpose, amount, walletId } = req.body;
        const organizationId = (req as any).user.organization_id;

        if (!reference || !purpose) {
            return res.status(400).json({ error: 'reference and purpose are required' });
        }

        if (!organizationId) {
            return res.status(400).json({ error: 'User organization context missing' });
        }

        const { error } = await supabase.from('cashbook_entries').insert({
            organization_id: organizationId,
            entry_type: 'INFLOW',
            account_type: 'MONEYWISE_WALLET',
            description: `PENDING_INTENT: ${purpose} | Ref: ${reference}`,
            debit: amount || 0,
            credit: 0,
            balance_after: 0,
            date: new Date().toISOString().split('T')[0],
            status: 'PENDING',
            wallet_id: walletId || null,
            // Store the merchant reference on the indexed column so the webhook and
            // periodic sync match this intent directly instead of via description LIKE.
            external_reference: reference
        });

        if (error) {
            // Unique index uniq_cashbook_inflow_per_reference: a retried initiation
            // with the same reference means the intent is already logged — idempotent.
            if (error.message?.includes('uniq_cashbook_inflow_per_reference')) {
                return res.json({ message: 'Intent already logged' });
            }
            throw error;
        }

        trackFlow('started', { reference, organizationId, userId: (req as any).user?.id, flow: 'deposit' });
        res.json({ message: 'Intent logged successfully' });
    } catch (error: any) {
        console.error('Error logging wallet deposit intent:', error);
        res.status(500).json({ error: 'Failed to log wallet deposit intent', details: error.message });
    }
};

/**
 * Close the cashbook
 */
export const closeBook = async (req: any, res: any): Promise<any> => {
    try {
        const { date, physicalCount, notes, accountType, walletId } = req.body;
        const userId = (req as any).user.id;
        const organizationId = (req as any).user.organization_id;

        if (!date || physicalCount === undefined) {
            return res.status(400).json({ error: 'Date and physicalCount are required' });
        }

        if (!organizationId) {
            return res.status(400).json({ error: 'User organization context missing' });
        }

        const result = await cashbookService.closeBook(
            organizationId,
            date,
            parseFloat(physicalCount),
            notes || '',
            userId,
            accountType || 'CASH',
            walletId
        );

        res.json(result);
    } catch (error: any) {
        console.error('Error closing book:', error);
        res.status(500).json({ error: 'Failed to close book', details: error.message });
    }
};

/**
 * Bulk classify transactions with Hybrid Intelligent Engine
 */
export const classifyBulk = async (req: any, res: any): Promise<any> => {
    try {
        const { requisitionIds } = req.body;
        const organizationId = (req as any).user.organization_id;

        // 1. Fetch unclassified items
        let query = supabase
            .from('line_items')
            .select(`
                id, 
                description, 
                estimated_amount, 
                requisition:requisitions!inner(id, status, type, department, organization_id)
            `)
            .is('account_id', null)
            .eq('requisition.organization_id', organizationId);

        if (requisitionIds && requisitionIds.length > 0) {
            query = query.in('requisition_id', requisitionIds);
        } else {
            query = query.eq('requisition.status', 'COMPLETED');
        }

        const { data: items, error } = await query;
        if (error) throw error;
        if (!items || items.length === 0) {
            return res.json({ message: 'No unclassified items found.', count: 0 });
        }

        // 2. Fetch Accounts
        const { data: accounts } = await supabase
            .from('accounts')
            .select('*')
            .eq('is_active', true)
            .eq('organization_id', organizationId);

        const accountByCode = new Map(accounts?.map((a: any) => [String(a.code || a.AcctNum || '').toLowerCase(), a]));

        console.log(`[Hybrid AI] Bulk processing ${items.length} items...`);

        // 3. Process each item through Decision Router (Parallelized in suggestBatch but Router handles 1-by-1)
        // Note: For extreme bulk, we'd parallelize even the Router calls
        const results = [];
        const updates = [];

        for (const item of items) {
            const decision = await decisionRouter.classify(accounts || [], {
                description: item.description,
                amount: item.estimated_amount || 0,
                department: (item.requisition as any).department
            }, organizationId);

            if (decision.account_code) {
                const account = accountByCode.get(decision.account_code.toLowerCase());

                if (account) {
                    updates.push(
                        supabase
                            .from('line_items')
                            .update({
                                account_id: (account as any).id,
                                ai_reasoning: decision.reasoning,
                                ai_rule_id: decision.rule_id,
                                ai_similarity_score: decision.similarity_score,
                                ai_decision_path: decision.decision_path,
                                ai_risk_level: decision.risk.riskLevel
                            })
                            .eq('id', item.id)
                    );

                    results.push({
                        line_item_id: item.id,
                        description: item.description,
                        account_name: (account as any).name || (account as any).Name,
                        confidence: decision.confidence,
                        risk: decision.risk.riskLevel,
                        reasoning: decision.reasoning,
                        path: decision.decision_path
                    });
                }
            }
        }

        if (updates.length > 0) {
            await Promise.all(updates);

            // Re-post the GL for each affected requisition so the new categorizations
            // move out of Suspense into the proper expense/asset accounts in real time.
            const affectedReqIds = [...new Set(items.map((i: any) => (i.requisition as any).id))];
            for (const reqId of affectedReqIds) {
                ledgerService.repostForRequisition(reqId as string)
                    .catch(err => console.error(`[Ledger] repost after bulk classify failed for req ${reqId}:`, err?.message));
            }
        }

        res.json({
            message: `Hybrid engine classified ${updates.length} items.`,
            count: updates.length,
            total: items.length,
            results
        });

    } catch (error: any) {
        console.error('[Hybrid AI] Error in classifyBulk:', error);
        res.status(500).json({ error: 'AI processing failed', details: error.message });
    }
};

/**
 * Create a QuickBooks Online account for an existing local chart-of-accounts row
 * that isn't linked yet, and save the returned QB Id back onto it.
 */
export const createQbAccount = async (req: any, res: any): Promise<any> => {
    try {
        const { accountId } = req.body;
        const organizationId = (req as any).user.organization_id;

        if (!accountId) {
            return res.status(400).json({ error: 'accountId is required' });
        }

        const result = await QuickBooksService.createAccount(organizationId, accountId);

        if (result.success) {
            res.json(result);
        } else {
            res.status(400).json(result);
        }
    } catch (error: any) {
        console.error('Error creating QuickBooks account:', error);
        res.status(500).json({ error: 'Failed to create QuickBooks account', details: error.message });
    }
};

/**
 * Post a specific cashbook entry to QuickBooks
 */
export const postEntryToQuickBooks = async (req: any, res: any): Promise<any> => {
    try {
        const { entryId, accountId } = req.body;
        const organizationId = (req as any).user.organization_id;
        const userId = (req as any).user.id;

        if (!entryId || !accountId) {
            return res.status(400).json({ error: 'entryId and accountId are required' });
        }

        // Fetch entry to determine type
        const { data: entry } = await supabase
            .from('cashbook_entries')
            .select('entry_type')
            .eq('id', entryId)
            .single();

        if (!entry) return res.status(404).json({ error: 'Entry not found' });

        // Resolve QuickBooks ID for the account (Frontend sends UUID)
        const { data: account } = await supabase
            .from('accounts')
            .select('qb_account_id')
            .eq('id', accountId)
            .single();

        if (!account?.qb_account_id) {
            console.error(`[Ledger] ❌ Account ${accountId} has no linked QuickBooks ID`);
            return res.status(400).json({ 
                success: false, 
                error: 'The selected account is not linked to QuickBooks. Please map it first in Settings -> Chart of Accounts.' 
            });
        }

        let result;
        if (entry.entry_type === 'INFLOW') {
            result = await QuickBooksService.createDeposit(organizationId, entryId, account.qb_account_id, userId);
        } else {
            result = await QuickBooksService.createLedgerPurchase(organizationId, entryId, account.qb_account_id, userId);
        }

        if (result.success) {
            res.json(result);
        } else {
            res.status(400).json(result);
        }
    } catch (error: any) {
        console.error('Error posting to QuickBooks:', error);
        res.status(500).json({ error: 'Failed to post to QuickBooks', details: error.message });
    }
};

/**
 * Update the account_id for a cashbook entry
 */
const accountBelongsToOrg = async (accountId: string, organizationId: string): Promise<boolean> => {
    const { data } = await supabase.from('accounts').select('id').eq('id', accountId).eq('organization_id', organizationId).maybeSingle();
    return !!data;
};

export const updateEntryAccount = async (req: any, res: any): Promise<any> => {
    try {
        const { entryId } = req.params;
        const { accountId } = req.body;

        if (!entryId || !accountId) {
            return res.status(400).json({ error: 'entryId and accountId are required' });
        }

        const organizationId = req.user?.organization_id;
        if (!(await accountBelongsToOrg(accountId, organizationId))) {
            return res.status(404).json({ error: 'Account not found' });
        }

        // Another of their own accounts chosen as the "category" is a transfer: book it as one.
        const target = await ownAccountForLedgerAccount(organizationId, accountId);
        if (target) {
            const result = await markAsTransfer(organizationId, req.user.id, entryId, target.id);
            const { data: fresh } = await supabase.from('cashbook_entries').select().eq('id', entryId).eq('organization_id', organizationId).maybeSingle();
            return res.json({ success: true, transfer: result.status, data: fresh ? sanitizeEntry(fresh) : null });
        }
        // Re-categorising one side of a transfer takes the transfer apart first.
        if ((await transferOf(entryId)) && accountId !== await ensureTransferClearingAccount(organizationId)) {
            await unlinkTransfer(organizationId, entryId);
        }

        console.log(`[Ledger] Updating account for Entry ${entryId} to ${accountId}...`);
        const { data, error } = await supabase
            .from('cashbook_entries')
            .update({ account_id: accountId })
            .eq('id', entryId)
            .eq('organization_id', organizationId)
            .select();

        if (error) {
            console.error('[Ledger] ❌ Error updating entry account:', error);
            throw error;
        }
        if (!data?.length) return res.status(404).json({ error: 'Entry not found' });

        console.log(`[Ledger] ✅ Successfully updated entry account. Data:`, data);

        // An inflow that had customer invoices applied must stop settling them once it leaves Accounts Receivable.
        if (data?.[0]?.organization_id) {
            await releaseAllocationsIfNotReceivable(data[0].organization_id, entryId, accountId)
                .catch(err => console.error(`[Invoices] release after reclassification failed for ${entryId}:`, err?.message));
        }

        // Re-post the GL so this categorization moves out of Suspense in real time.
        ledgerService.repostForCashbookEntry(entryId)
            .catch(err => console.error(`[Ledger] repost after categorization failed for ${entryId}:`, err?.message));

        res.json({ success: true, data: sanitizeEntry(data?.[0]) });
    } catch (error: any) {
        if (error instanceof OwnTransferError) return res.status(error.httpStatus).json({ error: error.message });
        console.error('Error updating entry account:', error);
        res.status(500).json({ error: 'Failed to update entry account', details: error.message });
    }
};

const transferFailed = (res: any, error: any) => {
    if (error instanceof OwnTransferError) return res.status(error.httpStatus).json({ error: error.message });
    console.error('[Cashbook] transfer', error);
    return res.status(500).json({ error: 'Could not record this as a transfer' });
};

/** The accounts an entry could be a transfer to or from, with the records that look like the other side. */
export const getTransferOptions = async (req: any, res: any): Promise<any> => {
    try { res.json(await transferOptions(req.user.organization_id, req.params.entryId)); }
    catch (error: any) { transferFailed(res, error); }
};

/** This money moved between two of the organisation's own accounts. */
export const markEntryTransfer = async (req: any, res: any): Promise<any> => {
    try {
        const { walletId, counterpartEntryId } = req.body ?? {};
        if (typeof walletId !== 'string' || !walletId) return res.status(400).json({ error: 'walletId is required' });
        res.json(await markAsTransfer(req.user.organization_id, req.user.id, req.params.entryId, walletId, typeof counterpartEntryId === 'string' ? counterpartEntryId : null));
    } catch (error: any) { transferFailed(res, error); }
};

export const undoEntryTransfer = async (req: any, res: any): Promise<any> => {
    try { res.json(await unlinkTransfer(req.user.organization_id, req.params.entryId)); }
    catch (error: any) { transferFailed(res, error); }
};

/** The people money has been held for, and how much is still held for each. */
export const getHeldMoney = async (req: any, res: any): Promise<any> => {
    try {
        const organizationId = req.user?.organization_id;
        if (!organizationId) return res.status(400).json({ error: 'User organization context missing' });
        res.json({ people: await listHeldMoney(organizationId) });
    } catch (error: any) {
        console.error('[Cashbook] held money', error);
        res.status(500).json({ error: 'Could not load who you have held money for' });
    }
};

/** Marks money in or out as only passing through: not income or spending, and no longer waiting to be classified. */
export const markPassThrough = async (req: any, res: any): Promise<any> => {
    try {
        const organizationId = req.user?.organization_id;
        if (!organizationId) return res.status(400).json({ error: 'User organization context missing' });
        const { data: entry } = await supabase.from('cashbook_entries').select('id, entry_type, status, requisition_id')
            .eq('id', req.params.entryId).eq('organization_id', organizationId).maybeSingle();
        if (!entry) return res.status(404).json({ error: 'Entry not found' });
        if (!['INFLOW', 'EXPENSE'].includes(entry.entry_type) || entry.requisition_id) {
            return res.status(400).json({ error: 'Only money received or paid on its own can be marked as passing through' });
        }
        if (entry.status === 'PENDING') return res.status(400).json({ error: 'This payment has not completed yet' });

        await unlinkTransfer(organizationId, entry.id);
        const accountId = await ensurePassThroughAccount(organizationId);
        const { data, error } = await supabase.from('cashbook_entries').update({ account_id: accountId, status: 'ACCOUNTED' })
            .eq('id', entry.id).eq('organization_id', organizationId).select();
        if (error) throw error;
        await releaseAllocationsIfNotReceivable(organizationId, entry.id, accountId)
            .catch(err => console.error(`[Invoices] release after pass-through failed for ${entry.id}:`, err?.message));
        await ledgerService.repostForCashbookEntry(entry.id)
            .catch(err => console.error(`[Ledger] repost after pass-through failed for ${entry.id}:`, err?.message));
        res.json({ success: true, data: sanitizeEntry(data?.[0]) });
    } catch (error: any) {
        console.error('Error marking entry as passing through:', error);
        res.status(500).json({ error: 'Failed to mark this as passing through', details: error.message });
    }
};

/**
 * Update narration and account category for an entry (accounts it)
 */
/**
 * Changes only an entry's wording (a note added while classifying it). Unlike narrateEntry it leaves the category and the
 * status alone, so it is safe before the entry is tagged as a loan or marked as a transfer.
 */
export const describeEntry = async (req: any, res: any): Promise<any> => {
    try {
        const description = typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 500) : '';
        if (description.length < 2) return res.status(400).json({ error: 'A description is required' });
        const { data, error } = await supabase.from('cashbook_entries').update({ description })
            .eq('id', req.params.entryId).eq('organization_id', req.user?.organization_id).select('id');
        if (error) throw error;
        if (!data?.length) return res.status(404).json({ error: 'Entry not found' });
        res.json({ success: true });
    } catch (error: any) {
        console.error('[Cashbook] describe entry', error);
        res.status(500).json({ error: 'Could not save the note' });
    }
};

export const narrateEntry = async (req: any, res: any): Promise<any> => {
    try {
        const { entryId } = req.params;
        const { description, accountId } = req.body;

        if (!entryId || !description) {
            return res.status(400).json({ error: 'entryId and description are required' });
        }

        console.log(`[Ledger] Accounting Entry ${entryId}: description="${description}", account=${accountId || 'none'}...`);
        
        const updateData: any = {
            description
        };
        if (accountId) {
            updateData.account_id = accountId;
            updateData.status = 'COMPLETED';
        } else {
            updateData.status = 'UNACCOUNTED';
        }

        const organizationId = req.user?.organization_id;
        if (accountId && !(await accountBelongsToOrg(accountId, organizationId))) {
            return res.status(404).json({ error: 'Account not found' });
        }

        // Same rule as choosing the account directly: one of their own accounts means a transfer.
        const target = accountId ? await ownAccountForLedgerAccount(organizationId, accountId) : null;
        if (target) {
            await markAsTransfer(organizationId, req.user.id, entryId, target.id);
            delete updateData.account_id;
            delete updateData.status;
        } else if (accountId && (await transferOf(entryId))) {
            await unlinkTransfer(organizationId, entryId);
        }

        const { data, error } = await supabase
            .from('cashbook_entries')
            .update(updateData)
            .eq('id', entryId)
            .eq('organization_id', organizationId)
            .select();

        if (error) {
            console.error('[Ledger] ❌ Error accounting entry:', error);
            throw error;
        }
        if (!data?.length) return res.status(404).json({ error: 'Entry not found' });

        if (data?.[0]?.organization_id) {
            await releaseAllocationsIfNotReceivable(data[0].organization_id, entryId, accountId || null)
                .catch(err => console.error(`[Invoices] release after narration failed for ${entryId}:`, err?.message));
        }

        // Re-post the GL so the new categorization (or de-categorization) reflects immediately.
        ledgerService.repostForCashbookEntry(entryId)
            .catch(err => console.error(`[Ledger] repost after narrate failed for ${entryId}:`, err?.message));

        res.json({ success: true, data: sanitizeEntry(data?.[0]) });
    } catch (error: any) {
        console.error('Error accounting entry:', error);
        res.status(500).json({ error: 'Failed to update transaction details', details: error.message });
    }
};

/**
 * Get all subwallets for an organization.
 * Shared by GET /wallets and GET /overview: seeds the Main Wallet on the fly
 * for brand-new organizations and returns each wallet with its live balance.
 */
const fetchOrgWallets = async (organizationId: string): Promise<any[]> => {
    let { data: wallets, error } = await supabase
        .from('organization_wallets')
        .select('*')
        .eq('organization_id', organizationId)
        .order('is_main', { ascending: false })
        .order('name', { ascending: true });

    if (error) throw error;

    // If no wallets found (e.g. new organization), seed Main Wallet on the fly
    if (!wallets || wallets.length === 0) {
        const { data: newWallet, error: seedError } = await supabase
            .from('organization_wallets')
            .insert({
                organization_id: organizationId,
                name: 'Main Wallet',
                is_main: true
            })
            .select()
            .single();

        if (seedError) throw seedError;
        wallets = [newWallet];
    }

    // Fetch balances for each wallet dynamically (the books), and ask Lenco what is really in the account.
    const [withBooks, live] = await Promise.all([
        Promise.all((wallets || []).map(async (wallet: any) => {
            const balance = await cashbookService.getCurrentBalance(organizationId, 'MONEYWISE_WALLET', wallet.id);
            return {
                ...wallet,
                balance
            };
        })),
        liveLencoStatus(organizationId),
    ]);
    // The Main Wallet shows Lenco's live figure when it can be had, so nobody pays out against a stale books balance.
    const withLive = applyLiveBalance(withBooks, live.live, live.reason);

    // A wallet that belongs to a savings group (or goal or wishlist) is the savings feature's own money, not a place to spend from, so it
    // is never listed here (the Wallets page, "send from" pickers, etc.). It is hidden only AFTER the live balance above is worked out,
    // because the Main Wallet's figure takes out what other wallets hold, savings wallets included. Savings screens read their own wallets.
    const savings = await supabase.from('savings_goals').select('wallet_id').eq('organization_id', organizationId).not('wallet_id', 'is', null);
    const savingsIds = new Set<string>((savings.data ?? []).map((g: any) => String(g.wallet_id)));
    return savingsIds.size ? withLive.filter((w: any) => !savingsIds.has(String(w.id))) : withLive;
};

export const getWallets = async (req: any, res: any): Promise<any> => {
    try {
        const organizationId = (req as any).user.organization_id;

        if (!organizationId) {
            return res.status(400).json({ error: 'User organization context missing' });
        }

        const list: any = await fetchOrgWallets(organizationId);
        // For a "pay from" picker only: the business's Card Wallet (its Lipila account) is offered too, flagged so the screen knows it pays
        // out to mobile money numbers only. Every other caller gets the MoneyWise wallets exactly as before.
        if (req.query.for === 'disbursement' && Array.isArray(list) && (await walletConnected(organizationId))) {
            // What can be paid out is what Lipila holds (money can sit there that was never booked here), the same way the Main Wallet
            // shows Lenco's live figure. Only when Lipila can't be asked in a few seconds does the books figure stand in.
            const [booked, live] = await Promise.all([
                cashbookService.getCurrentBalance(organizationId, CARD_ACCOUNT_TYPE),
                liveCardBalance(organizationId, { waitMs: 6000 }),
            ]);
            return res.json([...list, { id: 'CARD_WALLET', name: 'Card Wallet', balance: live ?? booked, ledger_balance: booked, balance_source: live !== null ? 'LIPILA_LIVE' : 'BOOKS', is_main: false, is_card_wallet: true }]);
        }
        res.json(list);
    } catch (error: any) {
        console.error('Error fetching wallets:', error);
        res.status(500).json({ error: 'Failed to fetch wallets', details: error.message });
    }
};

/**
 * One-round-trip payload for the Wallet page. The web app used to fan out
 * seven-plus requests on every visit (entries, selected balance, three
 * external balances, wallets, recent samples) — brutal on high-latency mobile
 * links where each round trip costs hundreds of ms. Everything here runs in
 * parallel server-side, in-region with the database.
 */
export const getCashbookOverview = async (req: any, res: any): Promise<any> => {
    try {
        const { startDate, endDate, accountType, walletId } = req.query;
        const organizationId = (req as any).user.organization_id;

        if (!organizationId) {
            return res.status(400).json({ error: 'User organization context missing' });
        }

        const effectiveWalletId = accountType === 'MONEYWISE_WALLET' ? (walletId as string | undefined) : undefined;

        // Fetch custom external wallets first
        const { data: extWallets } = await supabase
            .from('external_wallets')
            .select('*')
            .eq('organization_id', organizationId)
            .order('name', { ascending: true });

        const extWalletList = extWallets || [];

        const [
            entries, balance, cashBal, airtelBal, bankBal, wallets,
            recentMoneywise, recentCash, recentAirtel, recentBank,
            mfIntegration,
            extBalances,
            recentExts
        ] = await Promise.all([
            cashbookService.getEntries(organizationId, {
                startDate: startDate as string,
                endDate: endDate as string,
                accountType: accountType as string,
                walletId: effectiveWalletId,
            }),
            cashbookService.getCurrentBalance(organizationId, accountType as string, effectiveWalletId),
            cashbookService.getCurrentBalance(organizationId, 'CASH'),
            cashbookService.getCurrentBalance(organizationId, 'AIRTEL_MONEY'),
            cashbookService.getCurrentBalance(organizationId, 'BANK'),
            fetchOrgWallets(organizationId),
            // Org-wide samples powering the "new transaction" toggle dots.
            cashbookService.getEntries(organizationId, { accountType: 'MONEYWISE_WALLET', limit: 20 }),
            cashbookService.getEntries(organizationId, { accountType: 'CASH', limit: 10 }),
            cashbookService.getEntries(organizationId, { accountType: 'AIRTEL_MONEY', limit: 10 }),
            cashbookService.getEntries(organizationId, { accountType: 'BANK', limit: 10 }),
            supabase.from('integrations').select('config').eq('provider', 'MASTERFEES').eq('organization_id', organizationId).maybeSingle(),
            Promise.all(extWalletList.map(w => cashbookService.getCurrentBalance(organizationId, w.id))),
            Promise.all(extWalletList.map(w => cashbookService.getEntries(organizationId, { accountType: w.id, limit: 10 })))
        ]);

        // Master Fees external accounts are only relevant to orgs that actually use
        // the integration, so they're fetched conditionally rather than joining the
        // fixed Cash/Airtel/Bank set every org gets. "Separate Lenco" collections
        // gets its own tile only in that mode; the manual bucket applies whenever
        // Master Fees is connected, since manual entries never touch a real wallet.
        const additionalExternalAccounts: { id: string; name: string; provider_type?: string | null; provider_name?: string | null }[] = [];
        // The built-in Mobile Money and Bank accounts lost their fixed tiles when custom external wallets arrived,
        // but sales (Kaizen/API, New Sale "Mobile money", manual sales) still post to them — so show each one
        // whenever it has activity, otherwise that money is booked but invisible on the Wallets page.
        if (recentAirtel.length > 0 || Math.abs(airtelBal) > 0.004) additionalExternalAccounts.push({ id: 'AIRTEL_MONEY', name: 'Mobile Money' });
        if (recentBank.length > 0 || Math.abs(bankBal) > 0.004) additionalExternalAccounts.push({ id: 'BANK', name: 'Bank Account' });
        let masterFeesBal = 0, masterFeesManualBal = 0;
        let recentMasterFees: any[] = [], recentMasterFeesManual: any[] = [];
        const mfConfig = mfIntegration?.data?.config as { lencoMode?: string } | undefined;
        if (mfConfig) {
            const separate = mfConfig.lencoMode === 'separate';
            const [mfBal, mfManualBal, mfRecent, mfManualRecent] = await Promise.all([
                separate ? cashbookService.getCurrentBalance(organizationId, 'MASTERFEES') : Promise.resolve(0),
                cashbookService.getCurrentBalance(organizationId, 'MASTERFEES_MANUAL'),
                separate ? cashbookService.getEntries(organizationId, { accountType: 'MASTERFEES', limit: 10 }) : Promise.resolve([]),
                cashbookService.getEntries(organizationId, { accountType: 'MASTERFEES_MANUAL', limit: 10 }),
            ]);
            masterFeesBal = mfBal;
            masterFeesManualBal = mfManualBal;
            recentMasterFees = mfRecent;
            recentMasterFeesManual = mfManualRecent;
            if (separate) additionalExternalAccounts.push({ id: 'MASTERFEES', name: 'Master Fees Collections (Lenco)' });
            additionalExternalAccounts.push({ id: 'MASTERFEES_MANUAL', name: 'Master Fees Manual' });
        }

        // A business that has connected Lipila gets a wallet tile for it, with the card sales recorded against it.
        let lipilaBal = 0;
        let recentLipila: any[] = [];
        if (await walletConnected(organizationId)) {
            [lipilaBal, recentLipila] = await Promise.all([
                cashbookService.getCurrentBalance(organizationId, CARD_ACCOUNT_TYPE),
                cashbookService.getEntries(organizationId, { accountType: CARD_ACCOUNT_TYPE, limit: 10 }),
            ]);
            additionalExternalAccounts.push({ id: CARD_ACCOUNT_TYPE, name: 'Card Wallet' });
        }

        // Add custom external wallets to additionalExternalAccounts so frontend renders them
        extWalletList.forEach(w => {
            additionalExternalAccounts.push({ id: w.id, name: w.name, provider_type: w.provider_type ?? null, provider_name: w.provider_name ?? null });
        });

        // Construct external balances map
        const externalBalancesMap: Record<string, number> = {
            CASH: cashBal,
            AIRTEL_MONEY: airtelBal,
            BANK: bankBal,
            MASTERFEES: masterFeesBal,
            MASTERFEES_MANUAL: masterFeesManualBal,
            [CARD_ACCOUNT_TYPE]: lipilaBal,
        };
        // Every external account, mobile money included, shows its booked balance: it only moves when the person
        // records a transaction, never from a captured message on its own.
        extWalletList.forEach((w, idx) => {
            externalBalancesMap[w.id] = extBalances[idx];
        });

        const flatRecentExt = recentExts.flat();

        // When a MoneyWise wallet is selected, its headline balance is the same figure its card shows (live for the Main Wallet).
        const selectedWallet = accountType === 'MONEYWISE_WALLET'
            ? (wallets.find((w: any) => w.id === effectiveWalletId) ?? (effectiveWalletId ? undefined : wallets.find((w: any) => w.is_main)))
            : undefined;

        res.json({
            entries: entries.map(sanitizeEntry),
            balance: selectedWallet ? selectedWallet.balance : balance,
            externalBalances: externalBalancesMap,
            additionalExternalAccounts,
            wallets,
            recent: {
                moneywise: recentMoneywise.map(sanitizeEntry),
                external: [...recentCash, ...recentAirtel, ...recentBank, ...recentMasterFees, ...recentMasterFeesManual, ...recentLipila, ...flatRecentExt].map(sanitizeEntry),
            },
        });
    } catch (error: any) {
        console.error('Error fetching cashbook overview:', error);
        res.status(500).json({ error: 'Failed to fetch cashbook overview', details: error.message });
    }
};

/**
 * Create a new subwallet
 */
export const createWallet = async (req: any, res: any): Promise<any> => {
    try {
        const { name, qbAccountId, qbAccountName } = req.body;
        const organizationId = (req as any).user.organization_id;
        const userId = (req as any).user.id;

        if (!name || name.trim() === '') {
            return res.status(400).json({ error: 'Wallet name is required' });
        }

        if (!organizationId) {
            return res.status(400).json({ error: 'User organization context missing' });
        }

        // Insert wallet
        const { data: wallet, error } = await supabase
            .from('organization_wallets')
            .insert({
                organization_id: organizationId,
                name: name.trim(),
                qb_account_id: qbAccountId || null,
                qb_account_name: qbAccountName || null,
                is_main: false
            })
            .select()
            .single();

        if (error) {
            if (error.code === '23505') {
                return res.status(400).json({ error: 'A wallet with this name already exists' });
            }
            throw error;
        }

        // Create opening balance entry for the wallet
        await cashbookService.createEntry(organizationId, {
            entry_type: 'OPENING_BALANCE',
            description: `Opening Balance for ${wallet.name}`,
            debit: 0,
            credit: 0,
            date: new Date().toISOString().split('T')[0],
            created_by: userId,
            account_type: 'MONEYWISE_WALLET',
            wallet_id: wallet.id
        } as any);

        res.status(201).json(wallet);
    } catch (error: any) {
        console.error('Error creating wallet:', error);
        res.status(500).json({ error: 'Failed to create wallet', details: error.message });
    }
};

/**
 * Transfer funds between subwallets
 */
export const transferSubwalletFunds = async (req: any, res: any): Promise<any> => {
    try {
        const { sourceWalletId, destinationWalletId, amount, description } = req.body;
        const organizationId = (req as any).user.organization_id;
        const userId = (req as any).user.id;

        if (!sourceWalletId || !destinationWalletId || typeof amount !== 'number' || amount <= 0) {
            return res.status(400).json({ error: 'Source wallet, destination wallet, and a valid amount are required' });
        }

        if (sourceWalletId === destinationWalletId) {
            return res.status(400).json({ error: 'Source and destination wallets must be different' });
        }

        if (!organizationId) {
            return res.status(400).json({ error: 'User organization context missing' });
        }

        // 1. Verify source wallet has sufficient balance
        const sourceBalance = await cashbookService.getCurrentBalance(organizationId, 'MONEYWISE_WALLET', sourceWalletId);
        if (sourceBalance < amount) {
            return res.status(400).json({ error: `Insufficient funds in source wallet. Available: K${sourceBalance.toFixed(2)}` });
        }

        // 2. Fetch wallet details for descriptions
        const { data: wallets, error: fetchError } = await supabase
            .from('organization_wallets')
            .select('id, name')
            .in('id', [sourceWalletId, destinationWalletId]);

        if (fetchError || !wallets || wallets.length !== 2) {
            return res.status(404).json({ error: 'One or both wallets were not found' });
        }

        const sourceWallet = wallets.find(w => w.id === sourceWalletId)!;
        const destWallet = wallets.find(w => w.id === destinationWalletId)!;

        // 3. Log credit/debit adjustment entries
        const transferDesc = description || `Transfer: ${sourceWallet.name} ➡️ ${destWallet.name}`;

        // Debit source subwallet (reduce funds: credit = amount)
        const creditEntry = await cashbookService.createEntry(organizationId, {
            entry_type: 'ADJUSTMENT',
            description: `${transferDesc} (Outflow)`,
            debit: 0,
            credit: amount,
            date: new Date().toISOString().split('T')[0],
            created_by: userId,
            account_type: 'MONEYWISE_WALLET',
            wallet_id: sourceWalletId,
            status: 'COMPLETED'
        } as any);

        // Credit destination subwallet (increase funds: debit = amount)
        const debitEntry = await cashbookService.createEntry(organizationId, {
            entry_type: 'ADJUSTMENT',
            description: `${transferDesc} (Inflow)`,
            debit: amount,
            credit: 0,
            date: new Date().toISOString().split('T')[0],
            created_by: userId,
            account_type: 'MONEYWISE_WALLET',
            wallet_id: destinationWalletId,
            status: 'COMPLETED'
        } as any);

        res.json({
            message: 'Transfer completed successfully',
            creditEntry: sanitizeEntry(creditEntry),
            debitEntry: sanitizeEntry(debitEntry)
        });
    } catch (error: any) {
        console.error('Error transferring funds:', error);
        res.status(500).json({ error: 'Failed to transfer funds', details: error.message });
    }
};

/**
 * Compute the fee breakdown for a "Transfer to MoneyWise", working BACKWARDS from
 * the gross amount the user entered (which is the total charged / deducted):
 *
 *   net to wallet  = gross − platform fee − Lenco fee
 *   deposit charge = platform fee (tiered, calculatePlatformFee) + Lenco fee (1%)
 *
 * so net + depositCharge === gross exactly. Kept here (not just on the client) so
 * the ledger amounts are authoritative.
 */
export const computeTransferFees = (gross: number) => {
    const platformFee = calculatePlatformFee(gross);
    const lencoFee = Math.round(gross * 0.01 * 100) / 100;
    const depositCharge = Math.round((platformFee + lencoFee) * 100) / 100;
    const net = Math.round((gross - depositCharge) * 100) / 100;
    return { platformFee, lencoFee, depositCharge, net };
};

/**
 * Record the CASH-side legs of a "Transfer to MoneyWise" once the funding Lenco
 * deposit has actually cleared.
 *
 * `amount` is the GROSS the user entered = the total charged. The wallet is
 * credited the NET (gross − fees) by the real Lenco deposit, so here we only book
 * the outgo from the external account, split into two lines so it always sums to
 * the entered amount:
 *   • a transfer Outflow of `net` (the part that actually reaches the wallet)
 *   • a Deposit charge of `depositCharge` (the platform + Lenco fees), as an EXPENSE
 * Total reduction = net + depositCharge = gross. Idempotent on the deposit
 * `reference` so a retried / double-fired success callback never deducts twice.
 */
export const transferCashToWallet = async (req: any, res: any): Promise<any> => {
    try {
        const { amount, reference, sourceAccountType, walletName } = req.body;
        const organizationId = (req as any).user.organization_id;
        const userId = (req as any).user.id;

        if (!organizationId) {
            return res.status(400).json({ error: 'User organization context missing' });
        }
        if (!reference) {
            return res.status(400).json({ error: 'A deposit reference is required' });
        }

        const gross = Number(amount);
        if (!Number.isFinite(gross) || gross <= 0) {
            return res.status(400).json({ error: 'A valid transfer amount is required' });
        }

        const EXTERNAL_TYPES: Record<string, string> = { CASH: 'Cash', AIRTEL_MONEY: 'Mobile Money', BANK: 'Bank' };
        const srcType = EXTERNAL_TYPES[sourceAccountType] ? sourceAccountType : 'CASH';
        const cashOutRef = `${reference}-CASHOUT`;

        // Idempotent: only deduct once per funding deposit, even if the success
        // callback fires multiple times or the request is retried.
        const { data: existing } = await supabase
            .from('cashbook_entries')
            .select('id')
            .eq('organization_id', organizationId)
            .eq('external_reference', cashOutRef)
            .maybeSingle();
        if (existing) {
            return res.json({ message: 'Cash transfer leg already recorded', outEntry: sanitizeEntry(existing) });
        }

        // Ensure the external account still holds enough to cover the full (gross) charge.
        const srcBalance = await cashbookService.getCurrentBalance(organizationId, srcType);
        if (srcBalance < gross) {
            return res.status(400).json({ error: `Insufficient ${EXTERNAL_TYPES[srcType]} balance. Available: K${srcBalance.toFixed(2)}` });
        }

        const { depositCharge, net } = computeTransferFees(gross);
        const today = new Date().toISOString().split('T')[0];
        const dest = (walletName || 'MoneyWise Wallet').toString().slice(0, 60);

        // 1. Transfer outflow — the net that actually reaches the wallet (matches the
        //    Lenco deposit credit). The wallet inflow itself is created by the deposit
        //    finalization, not here.
        const outEntry = await cashbookService.createEntry(organizationId, {
            entry_type: 'ADJUSTMENT',
            description: `Transfer to MoneyWise: ${EXTERNAL_TYPES[srcType]} ➡️ ${dest} (Outflow)`,
            debit: 0,
            credit: net,
            date: today,
            created_by: userId,
            account_type: srcType,
            external_reference: cashOutRef,
            status: 'COMPLETED'
        } as any);

        // If the wallet deposit already landed it was posted unclassified (Suspense); re-post it now that its partner
        // exists so it takes the transfers account. A deposit that lands later picks it up when it is first posted.
        const { data: landed } = await supabase.from('cashbook_entries').select('id').eq('organization_id', organizationId)
            .eq('account_type', 'MONEYWISE_WALLET').eq('entry_type', 'INFLOW').is('account_id', null).eq('external_reference', reference);
        for (const d of landed || []) await ledgerService.repostForCashbookEntry(d.id).catch((e: any) => console.error('[TransferToWallet] deposit re-post failed', d.id, e?.message));

        // 2. Deposit charge — the platform + Lenco fees, booked as an expense so the
        //    total leaving the account equals the amount the user entered.
        let chargeEntry: any = null;
        if (depositCharge > 0) {
            chargeEntry = await cashbookService.createEntry(organizationId, {
                entry_type: 'EXPENSE',
                description: `Deposit charge — Lenco + platform fees (Transfer to ${dest})`,
                debit: 0,
                credit: depositCharge,
                date: today,
                created_by: userId,
                account_type: srcType,
                external_reference: `${reference}-FEE`,
                status: 'COMPLETED'
            } as any);
        }

        res.json({
            message: 'Cash transfer legs recorded',
            net,
            depositCharge,
            outEntry: sanitizeEntry(outEntry),
            chargeEntry: chargeEntry ? sanitizeEntry(chargeEntry) : null
        });
    } catch (error: any) {
        console.error('Error recording cash transfer leg:', error);
        res.status(500).json({ error: 'Failed to record cash transfer', details: error.message });
    }
};

// External wallets CRUD
export const getExternalWallets = async (req: any, res: any): Promise<any> => {
    try {
        const organizationId = req.user.organization_id;
        if (!organizationId) {
            return res.status(400).json({ error: 'User organization context missing' });
        }

        const { data: wallets, error } = await supabase
            .from('external_wallets')
            .select('*')
            .eq('organization_id', organizationId)
            .order('name', { ascending: true });

        if (error) throw error;

        // Fetch balances dynamically
        const walletsWithBalances = await Promise.all((wallets || []).map(async (wallet: any) => {
            const balance = await cashbookService.getCurrentBalance(organizationId, wallet.id);
            return {
                ...wallet,
                balance
            };
        }));

        res.json(walletsWithBalances);
    } catch (error: any) {
        console.error('Error fetching external wallets:', error);
        res.status(500).json({ error: 'Failed to fetch external wallets', details: error.message });
    }
};

export const createExternalWallet = async (req: any, res: any): Promise<any> => {
    try {
        const { name, providerType, providerName, qbAccountId } = req.body;
        const organizationId = req.user.organization_id;

        if (!name || name.trim() === '') {
            return res.status(400).json({ error: 'Wallet name is required' });
        }

        if (!organizationId) {
            return res.status(400).json({ error: 'User organization context missing' });
        }

        const { data: wallet, error } = await supabase
            .from('external_wallets')
            .insert({
                organization_id: organizationId,
                name: name.trim(),
                provider_type: providerType || 'CUSTOM',
                provider_name: providerName || null,
                qb_account_id: qbAccountId || null
            })
            .select()
            .single();

        if (error) {
            if (error.code === '23505') {
                return res.status(400).json({ error: 'A wallet with this name already exists' });
            }
            throw error;
        }

        // Every wallet has its own ASSET account in the chart, so its money is posted there and shows in Net worth. A wallet
        // linked to an existing account from the picker keeps that link.
        try { await ensureWalletAssetAccount(organizationId, wallet as any); }
        catch (e: any) { console.error('[Wallets] created the wallet but not its chart account (made on first posting):', e.message); }

        res.status(201).json(wallet);
    } catch (error: any) {
        console.error('Error creating external wallet:', error);
        res.status(500).json({ error: 'Failed to create external wallet', details: error.message });
    }
};

export const deleteExternalWallet = async (req: any, res: any): Promise<any> => {
    try {
        const { id } = req.params;
        const organizationId = req.user.organization_id;

        if (!organizationId) {
            return res.status(400).json({ error: 'User organization context missing' });
        }

        const { error } = await supabase
            .from('external_wallets')
            .delete()
            .eq('id', id)
            .eq('organization_id', organizationId);

        if (error) throw error;

        res.json({ message: 'Wallet deleted successfully' });
    } catch (error: any) {
        console.error('Error deleting external wallet:', error);
        res.status(500).json({ error: 'Failed to delete external wallet', details: error.message });
    }
};

// Bank statement import preview and confirmation
export const previewStatementImport = async (req: any, res: any): Promise<any> => {
    try {
        const { id: externalWalletId } = req.params;
        const { rows } = req.body;
        const organizationId = req.user.organization_id;

        if (!organizationId) {
            return res.status(400).json({ error: 'User organization context missing' });
        }

        if (!rows || !Array.isArray(rows)) {
            return res.status(400).json({ error: 'Invalid rows data' });
        }

        const { data: wallet, error: walletError } = await supabase
            .from('external_wallets')
            .select('*')
            .eq('id', externalWalletId)
            .eq('organization_id', organizationId)
            .maybeSingle();

        if (walletError || !wallet) {
            return res.status(404).json({ error: 'External wallet not found' });
        }

        const dates = rows.map(r => new Date(r.date)).filter(d => !isNaN(d.getTime()));
        if (dates.length === 0) {
            return res.status(400).json({ error: 'No valid dates found in statement' });
        }
        const minDate = new Date(Math.min(...dates.map(d => d.getTime()))).toISOString().split('T')[0];
        const maxDate = new Date(Math.max(...dates.map(d => d.getTime()))).toISOString().split('T')[0];

        const { data: existingEntries, error: entriesError } = await supabase
            .from('cashbook_entries')
            .select('*')
            .eq('organization_id', organizationId)
            .eq('account_type', externalWalletId)
            .gte('date', minDate)
            .lte('date', maxDate)
            .neq('status', 'PENDING');

        if (entriesError) throw entriesError;

        const results = [];
        const dateDiffDays = (d1: string, d2: string) => {
            const diffTime = Math.abs(new Date(d1).getTime() - new Date(d2).getTime());
            return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
        };

        for (const row of rows) {
            const rowDate = row.date;
            const rowDebit = parseFloat(row.debit) || 0;
            const rowCredit = parseFloat(row.credit) || 0;
            const rowBalance = parseFloat(row.balance) || 0;

            const expectedDebit = rowCredit;
            const expectedCredit = rowDebit;

            const exactDup = existingEntries?.find(e => 
                e.date === rowDate &&
                parseFloat(e.debit) === expectedDebit &&
                parseFloat(e.credit) === expectedCredit &&
                e.description === row.details &&
                e.external_reference !== null
            );

            if (exactDup) {
                results.push({
                    row,
                    status: 'DUPLICATE',
                    reason: 'Transaction already imported'
                });
                continue;
            }

            const manualMatch = existingEntries?.find(e => 
                dateDiffDays(e.date, rowDate) <= 3 &&
                parseFloat(e.debit) === expectedDebit &&
                parseFloat(e.credit) === expectedCredit &&
                e.external_reference === null
            );

            if (manualMatch) {
                results.push({
                    row,
                    status: 'MATCHED',
                    matchId: manualMatch.id,
                    matchDescription: manualMatch.description,
                    matchDate: manualMatch.date,
                    reason: 'Matches manual transaction'
                });
                continue;
            }

            results.push({
                row,
                status: 'NEW',
                reason: 'Will be imported'
            });
        }

        res.json({ results });
    } catch (err: any) {
        console.error('Error previewing statement:', err);
        res.status(500).json({ error: 'Failed to preview statement', details: err.message });
    }
};

export const importStatement = async (req: any, res: any): Promise<any> => {
    try {
        const { id: externalWalletId } = req.params;
        const { items } = req.body;
        const organizationId = req.user.organization_id;
        const userId = req.user.id;

        if (!organizationId) {
            return res.status(400).json({ error: 'User organization context missing' });
        }

        if (!items || !Array.isArray(items)) {
            return res.status(400).json({ error: 'Invalid items data' });
        }

        const { data: wallet } = await supabase
            .from('external_wallets')
            .select('*')
            .eq('id', externalWalletId)
            .eq('organization_id', organizationId)
            .single();

        if (!wallet) return res.status(404).json({ error: 'Wallet not found' });

        let earliestDate = '9999-12-31';
        let earliestCreatedAt = new Date().toISOString();

        for (const item of items) {
            if (item.status === 'DUPLICATE') continue;

            const row = item.row;
            const rowDate = row.date;
            const rowDebit = parseFloat(row.debit) || 0;
            const rowCredit = parseFloat(row.credit) || 0;

            if (rowDate < earliestDate) {
                earliestDate = rowDate;
            }

            if (item.status === 'MATCHED' && item.matchId) {
                const { data: existing } = await supabase
                    .from('cashbook_entries')
                    .select('description, created_at')
                    .eq('id', item.matchId)
                    .single();

                const desc = existing 
                    ? `${existing.description} (Matched to statement)`
                    : `${row.details} (Matched to statement)`;

                const { data: updatedEntry } = await supabase
                    .from('cashbook_entries')
                    .update({
                        external_reference: `STMT:${externalWalletId}:${rowDate}:${Date.now()}`,
                        description: desc
                    })
                    .eq('id', item.matchId)
                    .select('created_at')
                    .single();
                
                if (updatedEntry && updatedEntry.created_at < earliestCreatedAt) {
                    earliestCreatedAt = updatedEntry.created_at;
                }
            } else if (item.status === 'NEW') {
                const entryType = rowCredit > 0 ? 'INFLOW' : 'EXPENSE';
                const debit = rowCredit;
                const credit = rowDebit;

                const newEntry = await cashbookService.createEntry(organizationId, {
                    entry_type: entryType,
                    description: row.details,
                    debit,
                    credit,
                    date: rowDate,
                    created_by: userId,
                    account_type: externalWalletId,
                    external_reference: `STMT:${externalWalletId}:${rowDate}:${Date.now()}`,
                    status: 'COMPLETED'
                } as any);

                if ((newEntry as any).created_at < earliestCreatedAt) {
                    earliestCreatedAt = (newEntry as any).created_at;
                }
            }
        }

        if (earliestDate !== '9999-12-31') {
            await cashbookService.recalculateBalancesFrom(
                organizationId,
                earliestDate,
                earliestCreatedAt,
                externalWalletId
            );
        }

        // Does the statement's closing balance agree with our books for that day?
        const reconciliation = await recordReconciliation({ organizationId, externalWalletId, userId, items });

        res.json({ success: true, message: 'Statement imported successfully', reconciliation });
    } catch (err: any) {
        console.error('Error importing statement:', err);
        res.status(500).json({ error: 'Failed to import statement', details: err.message });
    }
};
