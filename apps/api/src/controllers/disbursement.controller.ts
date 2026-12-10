import { maybeAutoCategorizePersonal, maybeAutoCategorizePersonalById } from '../services/personalRequisitionClassifier.service';
import { moneyWisePayService } from '../services/moneyWisePay.service';
import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { supabase } from '../lib/supabase';
import { cashbookService } from '../services/cashbook.service';
import { emailService } from '../services/email.service';
import { pushService } from '../services/push.service';
import { ocrService } from '../services/ai/ocr.service';
import { LencoService } from '../services/lenco.service';
import { RequisitionMessageService } from '../services/requisition_message.service';
import { triggerAIReview } from './requisition.controller';
import { getAccountabilityBlock } from '../services/accountability.service';
import { ensureOrgLencoCredentials } from '../services/lencoAccountLink.service';
import * as lipila from '../services/lipila.service';
import { trackFlow, trackPayoutFailure, payoutMethod, type FailureType } from '../lib/moneyFlowTracking';

export const disburseRequisition = async (req: any, res: any): Promise<any> => {
    try {
        const { id } = req.params;
        const { denominations, total_prepared, payment_method, transfer_proof_url, recipient_account, recipient_bank_code, recipient_account_name, narration: customNarration } = req.body;
        const cashier_id = (req as any).user.id;
        // Optional text for the recipient's bank statement (used by automations that must carry a reference).
        const payoutNarration = (typeof customNarration === 'string' && customNarration.trim())
            ? customNarration.replace(/[\r\n]+/g, ' ').trim().slice(0, 100)
            : `Disbursement for Requisition #${id.slice(0, 8)}`;
        const organizationId = (req as any).user.organization_id;
        const isDigital = payment_method !== 'CASH' && payment_method !== 'CASH_PICKUP' && payment_method !== 'OTHER';
        // Paying from the business's Card Wallet (its Lipila account) instead of a MoneyWise wallet.
        const fromCard = req.body.source === 'CARD_WALLET' || (req.body.wallet_id || req.body.walletId) === 'CARD_WALLET';

        if (!organizationId) throw new Error("Missing organization context");

        // The Card Wallet pays to a mobile money number, or to a bank account (which needs the bank's SWIFT code, the holder's name and a phone).
        const cardBankCode = String(recipient_bank_code || '').toLowerCase();
        const cardBankRail = fromCard && !!cardBankCode && !lipila.PAYOUT_NETWORKS.includes(cardBankCode) && !['moneywise', 'moneywise_pay'].includes(cardBankCode);
        const cardSwift = lipila.normalizeSwift(req.body.recipient_swift_code);
        const cardHolderPhone = String(req.body.recipient_phone || '');
        if (fromCard) {
            const bank = cardBankCode;
            if (!isDigital || (!cardBankRail && !lipila.PAYOUT_NETWORKS.includes(bank))) {
                return res.status(400).json({ error: 'The Card Wallet pays out to mobile money numbers (MTN, Airtel or Zamtel) or to a bank account. Choose one of those, or pay from a MoneyWise wallet.' });
            }
            if (!(await lipila.payoutsReady(organizationId))) {
                return res.status(400).json({ error: 'The Card Wallet isn’t connected for this business. Choose a MoneyWise wallet.' });
            }
            // The destination is checked here, before Lipila is called.
            if (cardBankRail) {
                if (!lipila.isSwiftCode(cardSwift)) return res.status(400).json({ error: 'Enter the bank’s SWIFT code (8 or 11 letters and digits, for example SCBLZMLX). A bank transfer from the Card Wallet needs it.' });
                if (!(await lipila.isSupportedBank(organizationId, cardSwift))) return res.status(400).json({ error: `The Card Wallet can’t pay a bank with the code ${cardSwift}. Choose the bank from the list so the right code is used.` });
                if (!lipila.isBankAccountNumber(recipient_account)) return res.status(400).json({ error: 'That doesn’t look like a bank account number (at least 6 digits). Check it and try again.' });
                if (!String(recipient_account_name || '').trim()) return res.status(400).json({ error: 'Enter the account holder’s name. A bank transfer from the Card Wallet needs it.' });
                if (!lipila.isPayableNumber(cardHolderPhone)) return res.status(400).json({ error: 'Enter the account holder’s phone number (260 and nine digits). A bank transfer from the Card Wallet needs it.' });
            } else if (!lipila.isPayableNumber(String(recipient_account || ''))) {
                return res.status(400).json({ error: 'That doesn’t look like a Zambian mobile money number (260 and nine digits). Check it and try again.' });
            }
            // One payout that is still unconfirmed blocks the next from the same wallet, so an uncertain one can never be doubled up.
            const { data: unconfirmed } = await supabase
                .from('disbursements')
                .select('requisition_id, requisitions!inner(status)')
                .eq('organization_id', organizationId)
                .like('external_reference', `${lipila.PAYOUT_REF_PREFIX}%`)
                .eq('requisitions.status', 'PROCESSING')
                .limit(1);
            if (unconfirmed && unconfirmed.length > 0) {
                return res.status(409).json({ error: 'An earlier Card Wallet payout is still being confirmed by Lipila. Wait until it is confirmed, then send this one.' });
            }
            // Stop double clicks: the same amount from this wallet in the last two minutes.
            const asked = Number(total_prepared);
            const { data: justSent } = await supabase
                .from('disbursements')
                .select('id, requisitions!inner(updated_at)')
                .eq('organization_id', organizationId)
                .like('external_reference', `${lipila.PAYOUT_REF_PREFIX}%`)
                .eq('total_prepared', Math.round((asked + lipila.payoutFee(asked, cardBankRail ? 'bank' : 'mobile')) * 100) / 100)
                // A disbursement record has no timestamp of its own; its requisition is stamped when it is disbursed.
                .gte('requisitions.updated_at', new Date(Date.now() - 2 * 60_000).toISOString())
                .limit(1);
            if (justSent && justSent.length > 0) {
                return res.status(409).json({ error: 'A payout of the same amount was just sent from the Card Wallet. If you meant to send it twice, wait two minutes first.' });
            }
        }

        // 0. Idempotency Check: Does a disbursement record already exist?
        const { data: existingDisb } = await supabase
            .from('disbursements')
            .select('id, payment_method, external_reference')
            .eq('requisition_id', id)
            .maybeSingle();

        if (existingDisb) {
            return res.status(200).json({ 
                message: 'Requisition has already been disbursed.',
                disbursement_id: existingDisb.id,
                isDuplicate: true 
            });
        }

        const accountabilityBlock = await getAccountabilityBlock(id, organizationId);
        if (accountabilityBlock) {
            return res.status(400).json({ error: accountabilityBlock });
        }

        // 1. Atomic status check and lock
        // We try to update the status to 'DISBURSED' or 'RECEIVED' (for digital)
        let finalWalletId = fromCard ? undefined : (req.body.wallet_id || req.body.walletId);

        if (isDigital && !finalWalletId && !fromCard) {
            const { data: mainWallet } = await supabase
                .from('organization_wallets')
                .select('id')
                .eq('organization_id', organizationId)
                .eq('is_main', true)
                .maybeSingle();
            
            if (mainWallet) {
                finalWalletId = mainWallet.id;
            }
        }

        const updateParams: any = {
            // Digital wallet transfers start as PROCESSING until Lenco confirms via
            // webhook (handleTransferSuccessful) or the deferred poller; only then
            // do they advance to RECEIVED. Cash stays DISBURSED until acknowledged.
            status: isDigital ? 'PROCESSING' : 'DISBURSED',
            updated_at: new Date().toISOString()
        };
        if (finalWalletId) {
            updateParams.wallet_id = finalWalletId;
        }

        const { data: lockResult, error: lockError } = await supabase
            .from('requisitions')
            .update(updateParams)
            .eq('id', id)
            .eq('status', 'AUTHORISED')
            .eq('organization_id', organizationId)   // ← Org boundary hard-enforced at DB level
            .select('estimated_total, organization_id, wallet_id');

        if (lockError || !lockResult || lockResult.length === 0) {
            return res.status(400).json({ 
                error: 'Requisition cannot be disbursed. It may have already been processed, is not in AUTHORISED status, or does not belong to your organization.' 
            });
        }

        const requisition = lockResult[0];

        // 2. Validate Disbursement Amount
        const estimatedTotal = Number(requisition.estimated_total);
        const totalPreparedNum = Number(total_prepared);
        const isMoneyWisePay = String(recipient_bank_code || '').toUpperCase() === 'MONEYWISE' ||
            String(recipient_bank_code || '').toUpperCase() === 'MONEYWISE_PAY' ||
            payment_method === 'MONEYWISE_PAY' ||
            payment_method === 'MONEYWISE';
        // A Card Wallet payout carries Lipila's own charge, on top of the amount and taken from the wallet.
        const fee = fromCard ? lipila.payoutFee(totalPreparedNum, cardBankRail ? 'bank' : 'mobile') : (isDigital ? (isMoneyWisePay ? 0 : LencoService.calculatePayoutFee(totalPreparedNum, payment_method)) : 0);
        const totalDeduction = totalPreparedNum + fee;

        if (totalPreparedNum < estimatedTotal) {
            return res.status(400).json({
                error: `Disbursement amount (K${total_prepared}) cannot be less than the authorized amount (K${estimatedTotal})`
            });
        }

        // 2b. Validate the selected wallet has enough balance to cover this disbursement
        if (finalWalletId) {
            const walletBalance = await cashbookService.getCurrentBalance(organizationId, 'MONEYWISE_WALLET', finalWalletId);
            if (walletBalance < totalDeduction) {
                await supabase
                    .from('requisitions')
                    .update({ status: 'AUTHORISED' })
                    .eq('id', id);
                return res.status(400).json({
                    error: `Insufficient wallet balance. This wallet has K${walletBalance.toFixed(2)} available, but the disbursement requires K${totalDeduction.toFixed(2)}.`
                });
            }
        }

        // 2c. A Card Wallet payout needs the money to be in that wallet. What Lipila itself says it holds rules (money can sit there that was
        // never booked here); only when Lipila can't be asked do the books stand in.
        if (fromCard) {
            const live = await lipila.liveCardBalance(organizationId, { fresh: true });
            const available = live !== null ? live : await cashbookService.getCurrentBalance(organizationId, lipila.CARD_ACCOUNT_TYPE);
            if (available < totalDeduction) {
                await supabase.from('requisitions').update({ status: 'AUTHORISED' }).eq('id', id);
                return res.status(400).json({ error: `Insufficient Card Wallet balance. It has K${Math.max(0, available).toFixed(2)} available, but the disbursement requires K${totalDeduction.toFixed(2)}.` });
            }
        }

        // 3. Process Lenco Payout if using Wallet
        let lencoReference = null;
        const targetOrgId = requisition.organization_id;
        const stableRef = `REQ-${id.slice(0, 8)}-${estimatedTotal.toFixed(0)}`; // Unique enough but stable
        let resolvedOrgKey: string | undefined; // Will be set inside isDigital block for deferred use

        if (isDigital) {
            try {
                if (isMoneyWisePay) {
                    lencoReference = `MWPAY-${id.slice(0, 8)}-${Date.now().toString(36).toUpperCase()}`;

                    // Resolve Recipient Organization BEFORE marking anything successful —
                    // this used to be resolved after the status was already set to
                    // 'successful', so an unresolvable recipient (typo, deleted account)
                    // silently skipped the credit below while the sender still got
                    // debited: money left the ledger with nowhere to land. Any failure
                    // to resolve or credit now throws, which the outer catch already
                    // handles correctly — it reverts the requisition to AUTHORISED and
                    // returns a clean error, exactly like a real Lenco failure.
                    let recipientOrgId = req.body.recipient_organization_id || req.body.recipient_org_id;
                    if (!recipientOrgId && recipient_account) {
                        const trimmedAcc = String(recipient_account).trim();
                        const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmedAcc);
                        if (isUUID) {
                            const { data: directOrg } = await supabase.from('organizations').select('id').eq('id', trimmedAcc).maybeSingle();
                            if (directOrg) {
                                recipientOrgId = directOrg.id;
                            } else {
                                const { data: userRow } = await supabase.from('users').select('organization_id').eq('id', trimmedAcc).maybeSingle();
                                recipientOrgId = userRow?.organization_id;
                            }
                        } else if (trimmedAcc.includes('@')) {
                            const { data: userRow } = await supabase.from('users').select('organization_id').eq('email', trimmedAcc.toLowerCase()).maybeSingle();
                            recipientOrgId = userRow?.organization_id;
                        } else {
                            const cleanU = trimmedAcc.startsWith('@') ? trimmedAcc.slice(1) : trimmedAcc;
                            const { data: userRow } = await supabase.from('users').select('organization_id').eq('username', cleanU).maybeSingle();
                            recipientOrgId = userRow?.organization_id;
                        }
                    }

                    if (!recipientOrgId) {
                        throw new Error('Could not find a MoneyWise recipient matching the account, email, or username provided.');
                    }
                    if (recipientOrgId === targetOrgId) {
                        throw new Error('Cannot MoneyWise Pay to your own organization.');
                    }

                    // Move the money at Lenco FIRST. Until 2026-10 this branch only wrote ledger rows (an inflow in the
                    // recipient's books, a debit in the sender's) and never moved real money, so the recipient saw a
                    // balance Lenco did not have. The recipient is now credited only once Lenco confirms the transfer
                    // (moneyWisePayService.creditRecipient, from the shared payout-confirmed point).
                    const { data: senderOrg } = await supabase.from('organizations').select('name').eq('id', targetOrgId).maybeSingle();
                    const senderName = senderOrg?.name || (req as any).user?.name || 'MoneyWise User';

                    const transfer = await moneyWisePayService.sendOnUs({
                        senderOrgId: targetOrgId,
                        recipientOrgId,
                        amount: totalPreparedNum,
                        requisitionId: id,
                        narration: `MoneyWise Pay from ${senderName}`,
                    });
                    lencoReference = transfer.reference;
                    await moneyWisePayService.remember(transfer.reference, { recipientOrgId, senderName, amount: totalPreparedNum, txnId: transfer.transactionId });

                    (req as any).lencoStatus = transfer.status;          // 'successful' | 'pending'
                    (req as any).lencoFee = transfer.fee;                // Lenco's own charge for the on-us transfer, booked as a fee
                    (req as any).resolvedRef = transfer.reference;
                    (req as any).lencoTransactionAt = transfer.at || new Date().toISOString();
                    (req as any).orgLencoKey = transfer.senderKey || process.env.LENCO_SECRET_KEY; // a still-pending transfer is polled to completion
                } else if (fromCard) {
                    // Paying from the Card Wallet: Lipila, not Lenco. The same safeguards as a Lenco payout: a stable reference so a retry can
                    // never pay twice, an unclear answer is re-checked (never reported as failed), and a refusal reverts the requisition.
                    if (!recipient_account) throw new Error(cardBankRail ? 'Enter the bank account number to pay.' : 'Enter the mobile money number to pay.');
                    const stableCard = `${lipila.PAYOUT_REF_PREFIX}${id.slice(0, 8)}-${estimatedTotal.toFixed(0)}`;
                    let cardRef = stableCard;
                    let existing: Awaited<ReturnType<typeof lipila.checkPayoutStatus>> | null = null;
                    for (let i = 0; i < 10; i++) {
                        cardRef = i === 0 ? stableCard : `${stableCard}-R${i}`;
                        const st = await lipila.checkPayoutStatus(targetOrgId, cardRef);
                        if (st.notFound) { existing = null; break; }
                        if (!st.exists) throw new Error('Couldn’t check with Lipila whether this payout was already sent, so nothing was sent. Please try again in a moment.');
                        existing = st;
                        if (st.status !== 'failed') break;
                    }
                    // Write before sending: if the server stops right after Lipila is called, there is a record for the poller to settle.
                    const { data: pre, error: preErr } = await supabase.from('disbursements').insert({
                        requisition_id: id, cashier_id: cashier_id, total_prepared: totalDeduction, payment_method: payment_method || 'MOBILE_MONEY',
                        transfer_proof_url: transfer_proof_url, denominations: denominations, organization_id: targetOrgId,
                        recipient_account, recipient_bank_code, recipient_account_name, external_reference: cardRef,
                    }).select('id').single();
                    if (preErr || !pre) throw new Error('Couldn’t record the payout before sending it, so nothing was sent. Please try again.');
                    (req as any).preWrittenDisbursementId = pre.id;

                    let cardPayout: lipila.PayoutAnswer;
                    const cardT0 = Date.now();
                    if (existing && existing.status !== 'failed') {
                        cardPayout = existing; // an earlier attempt for this requisition is already on its way or done
                    } else {
                        const host = req.get?.('x-forwarded-host') || req.get?.('host');
                        const apiBase = process.env.API_PUBLIC_URL || (host ? `${req.get('x-forwarded-proto') || req.protocol}://${host}` : null);
                        try {
                            cardPayout = cardBankRail
                                ? await lipila.createBankPayout({ orgId: targetOrgId, reference: cardRef, amount: totalPreparedNum, accountNumber: recipient_account, swiftCode: cardSwift, accountName: String(recipient_account_name || ''), phone: cardHolderPhone, narration: payoutNarration })
                                : await lipila.createMobileMoneyPayout({ orgId: targetOrgId, reference: cardRef, amount: totalPreparedNum, phone: recipient_account, narration: payoutNarration, apiBase });
                        } catch (createErr: any) {
                            if (!createErr?.outcomeUnknown) throw createErr;
                            console.warn(`[Lipila] Payout ${cardRef} outcome unknown (${createErr.message}); re-checking status`);
                            let recheck: Awaited<ReturnType<typeof lipila.checkPayoutStatus>> | undefined;
                            for (const waitMs of [2000, 4000]) {
                                await new Promise(r => setTimeout(r, waitMs));
                                const st = await lipila.checkPayoutStatus(targetOrgId, cardRef);
                                if (st.exists) { recheck = st; break; }
                            }
                            // Found, or still unknown: never report "failed" on a guess. It goes to PROCESSING and the poller settles it.
                            cardPayout = recheck || { status: 'pending' };
                        }
                    }
                    lencoReference = cardRef;
                    if (cardPayout.status === 'failed') { (req as any).payoutDeclined = true; throw new Error(cardPayout.message || 'Rejected by Lipila'); }
                    trackFlow('started', {
                        provider: 'lipila', flow: 'payout', reference: cardRef, organizationId: targetOrgId, userId: cashier_id,
                        method: cardBankRail ? 'bank' : 'mobile_money', providerMs: Date.now() - cardT0,
                    });
                    (req as any).lencoStatus = cardPayout.status;       // 'successful' | 'pending'
                    (req as any).lencoFee = undefined;
                    (req as any).resolvedRef = cardRef;
                } else {
                    await ensureOrgLencoCredentials(targetOrgId);
                    const { data: org } = await supabase
                        .from('organizations')
                        .select('lenco_subaccount_id, lenco_secret_key, payment_test_mode')
                        .eq('id', targetOrgId)
                        .single();

                    const secretKey = org?.lenco_secret_key || process.env.LENCO_SECRET_KEY;
                    if (!org?.lenco_subaccount_id || !secretKey) {
                        if (!org?.payment_test_mode) {
                            throw new Error("Organization is not properly configured for MoneyWise Wallet");
                        }
                    }

                    if (!recipient_account || !recipient_bank_code) {
                        throw new Error('Recipient account and bank code are required for Wallet transfers');
                    }

                    // Carry the org key forward for deferred finalization
                    resolvedOrgKey = org?.lenco_secret_key;
                    (req as any).orgLencoKey = resolvedOrgKey;

                    if (org?.payment_test_mode) {
                        console.log(`[Payment Test Mode] Bypassing Lenco for Requisition ${id}`);
                        lencoReference = `SIM-PAY-${id.slice(0, 8)}`;
                        (req as any).lencoStatus = 'successful';
                        (req as any).lencoFee = 0;
                    } else {
                        // IDEMPOTENCY CHECK: Find a stable reference that hasn't failed yet
                        const payoutT0 = Date.now();
                        console.log(`[Lenco] Resolving stable reference for: ${stableRef}`);
                        let statusCheck;
                        let payout;
                        let resolvedRef = stableRef;
                        
                        for (let i = 0; i < 10; i++) {
                            resolvedRef = i === 0 ? stableRef : `${stableRef}-R${i}`;
                            statusCheck = await LencoService.getTransferStatus(resolvedRef, org.lenco_secret_key);
                            
                            if (!statusCheck) {
                                break;
                            }
                            if (statusCheck.status !== 'failed') {
                                break;
                            }
                        }

                        if (statusCheck && statusCheck.status !== 'failed') {
                            console.log(`[Lenco] Found existing transfer: ${statusCheck.status}. Using existing reference: ${resolvedRef}`);
                            payout = statusCheck;
                        } else {
                            console.log(`[Lenco] Creating new transfer with reference: ${resolvedRef}`);
                            try {
                                const mobileOps = ['mtn', 'airtel', 'zamtel'];
                                const isMobile = mobileOps.includes(recipient_bank_code?.toLowerCase() || '');
                                if (isMobile) {
                                    payout = await LencoService.createMobileMoneyPayout({
                                        amount: total_prepared,
                                        reference: resolvedRef,
                                        phone: recipient_account,
                                        operator: (recipient_bank_code || '').toLowerCase(),
                                        narration: payoutNarration
                                    }, org.lenco_subaccount_id, org.lenco_secret_key);
                                } else {
                                    const bankId = await LencoService.findBankId(recipient_bank_code || '', org.lenco_secret_key);
                                    payout = await LencoService.createBankPayout({
                                        amount: total_prepared,
                                        reference: resolvedRef,
                                        accountNumber: recipient_account,
                                        bankId,
                                        narration: payoutNarration
                                    }, org.lenco_subaccount_id, org.lenco_secret_key);
                                }
                            } catch (createErr: any) {
                                if (!createErr?.outcomeUnknown) throw createErr;
                                // Lenco did not answer (timeout / network / 5xx). The money may already be on its
                                // way — 2026-11-11 Blue Opus K30 went out while the user was told it failed.
                                // Ask Lenco by reference before deciding anything.
                                console.warn(`[Lenco] Payout ${resolvedRef} outcome unknown (${createErr.message}); re-checking status`);
                                let recheck: any = undefined;
                                for (const waitMs of [2000, 4000]) {
                                    await new Promise(r => setTimeout(r, waitMs));
                                    try { recheck = await LencoService.getTransferStatus(resolvedRef, org.lenco_secret_key); } catch { recheck = undefined; }
                                    if (recheck) break;
                                }
                                if (recheck && recheck.status === 'failed') {
                                    payout = recheck; // a real, terminal failure — handled below
                                } else {
                                    // Found (pending/successful), or still unknown: never report "failed" on a guess.
                                    // Treat as pending → requisition goes to PROCESSING and the poller settles it,
                                    // reverting to AUTHORISED only if Lenco says the transfer does not exist.
                                    payout = recheck || { reference: resolvedRef, status: 'pending' };
                                }
                            }
                        }
                        
                        lencoReference = payout.reference;

                        if (payout.status === 'failed') {
                            (req as any).payoutDeclined = true;
                            const reason = payout.reasonForFailure || payout.message || 'Transfer rejected by Lenco';
                            throw new Error(reason);
                        }
                        
                        // Money-flow telemetry: Lenco accepted the payout. providerMs is how long Lenco's API took to say so.
                        trackFlow('started', {
                            flow: 'payout', reference: String(payout.reference || resolvedRef), organizationId: targetOrgId, userId: cashier_id,
                            method: payoutMethod(recipient_bank_code, payment_method), providerMs: Date.now() - payoutT0,
                        });
                        (req as any).lencoStatus = payout.status || 'pending';
                        (req as any).lencoFee = payout.fee ? parseFloat(payout.fee) : undefined;
                        (req as any).resolvedRef = resolvedRef;
                        (req as any).lencoTransactionAt = payout.createdAt || payout.date || undefined;
                    }
                }

            } catch (payoutError: any) {
                console.error('[Lenco Payout Failed] Error during wallet disbursal:', payoutError);
                // Rejected by Lenco = declined; anything else (timeout, bad config, our own error) = system error.
                trackFlow('failed', {
                    provider: fromCard ? 'lipila' : 'lenco',
                    flow: 'payout', reference: `${stableRef}:${Date.now()}`, organizationId: targetOrgId, userId: cashier_id,
                    method: payoutMethod(recipient_bank_code, payment_method), allowRepeat: true,
                    failureType: (req as any).payoutDeclined ? 'declined' : 'system_error',
                    errorCode: (req as any).payoutDeclined ? 'lenco_rejected' : String(payoutError?.code || payoutError?.name || 'payout_error'),
                });
                console.error(`[Disbursement] CRITICAL ERROR for req ${id}:`, payoutError.message);
                
                // A payout that was written down first but definitely did not go leaves no record behind.
                if ((req as any).preWrittenDisbursementId) {
                    await supabase.from('disbursements').delete().eq('id', (req as any).preWrittenDisbursementId);
                }
                // REVERT TO AUTHORISED so user can retry.
                // Our idempotency check at the top of this function will prevent double-spending
                // if the previous attempt actually succeeded on Lenco but failed to respond.
                await supabase
                    .from('requisitions')
                    .update({ status: 'AUTHORISED' })
                    .eq('id', id);

                return res.status(400).json({ 
                    error: `Disbursal error: ${payoutError.message}. The requisition has been reset to AUTHORISED. Please try again or check the ledger for manual verification.`,
                    details: payoutError.message,
                    stableRef: stableRef
                });
            }
        }


        // 4. Create Disbursement Record
        const preWrittenId = (req as any).preWrittenDisbursementId as string | undefined;
        const { data: disbursementData, error: disbError } = preWrittenId ? ({ data: { id: preWrittenId }, error: null } as any) : await supabase
            .from('disbursements')
            .insert({
                requisition_id: id,
                cashier_id: cashier_id,
                total_prepared: totalDeduction, // Now includes Lenco fee if wallet
                // A MoneyWise Pay payment is always stored as one, even when the screen that disbursed it sent
                // MONEYWISE_WALLET + a MONEYWISE bank code, so every later path (fees, recipient credit) agrees.
                payment_method: isMoneyWisePay ? 'MONEYWISE_PAY' : (payment_method || 'CASH'),
                transfer_proof_url: transfer_proof_url,
                denominations: denominations,
                organization_id: targetOrgId,

                recipient_account,
                recipient_bank_code,
                recipient_account_name,
                external_reference: lencoReference
            })
            .select('id')
            .single();

        if (disbError) {
            // Revert status to AUTHORISED if record creation fails
            console.error('[Disbursement Record Failed] Reverting requisition status:', disbError);
            await supabase
                .from('requisitions')
                .update({ status: 'AUTHORISED', updated_at: new Date().toISOString() })
                .eq('id', id);
            throw disbError;
        }

        // 3. Status is already DISBURSED from step 1

        // 4. Log Cash Disbursement in Cashbook
        const mainDescription = `${payment_method && payment_method !== 'CASH' ? payment_method : 'Cash'} disbursed for Requisition #${id.slice(0, 8)}`;

        if (!isDigital) {
            // ONLY log immediate cashbook entry if it's NOT a wallet transfer.
            // Wallet transfers are logged in verifyDisbursementStatus once confirmed by Lenco.
            await cashbookService.logDisbursement(
                targetOrgId,
                id,
                totalDeduction,
                cashier_id,
                mainDescription,
                payment_method || 'CASH'
            );

        } else if ((req as any).lencoStatus === 'successful') {
            // CRITICAL: If the Wallet payout succeeded IMMEDIATELY during the initial call,
            // finalize the ledger now that the disbursement record has been securely created,
            // and advance the requisition status to RECEIVED.
            console.log(`[Lenco] Payout succeeded immediately for ${id}. Finalizing ledger and marking RECEIVED...`);

            // Extract actual fee and transaction timestamp if returned by Lenco
            const actualFee = (req as any).lencoFee;
            const lencoTxAt = (req as any).lencoTransactionAt;
            if (fromCard) await cashbookService.finalizeCardDisbursementLedger(id, lencoTxAt);
            else await cashbookService.finalizeWalletDisbursementLedger(id, actualFee, lencoTxAt);

            await supabase
                .from('requisitions')
                .update({ status: 'RECEIVED', updated_at: new Date().toISOString() })
                .eq('id', id);
        } else {
            // Transfer is not successful yet (could be pending, processing, etc.)
            // Schedule background polling for any non-terminal status
            const orgKey = (req as any).orgLencoKey;
            const ref = (req as any).resolvedRef || lencoReference;
            const terminalStatuses = ['successful', 'failed', 'reversed'];
            
            if (ref && orgKey && !terminalStatuses.includes((req as any).lencoStatus)) {
                console.log(`[Lenco] Transfer status is ${(req as any).lencoStatus} for ${id}. Scheduling background polling...`);
                scheduleDeferredLedgerFinalization(id, ref, orgKey);
            }
        }

        // 5. Fee application is DEFERRED for Wallet transfers to avoid fake charges if it fails.
        // It will be handled in verifyDisbursementStatus.

        // 5. Log Action
        await supabase
            .from('audit_logs')
            .insert({
                entity_type: 'REQUISITION',
                entity_id: id,
                action: 'DISBURSED',
                user_id: cashier_id,
                changes: {
                    from: 'AUTHORISED',
                    to: 'DISBURSED',
                    disbursement_id: disbursementData.id
                }
            });

        // Create DISBURSAL_SUCCESS message BEFORE EXPENSE_TRACKING to guarantee correct chat ordering.
        // For wallet transfers that are not yet confirmed by Lenco we must NOT claim SUCCESS —
        // mobile-money/bank payouts are asynchronous and frequently start as 'pending'. Reporting
        // a false success here is what previously let a never-completed transfer reach COMPLETED.
        const isUnconfirmedTransfer = isDigital && (req as any).lencoStatus !== 'successful';
        await RequisitionMessageService.createMessage({
            requisitionId: id,
            userId: cashier_id,
            content: `Funds Disbursed: K${totalDeduction.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\nMethod: ${payment_method || 'CASH'}\nRef: ${lencoReference || 'N/A'}\nStatus: ${isUnconfirmedTransfer ? 'PROCESSING' : 'SUCCESS'}`,
            type: 'SYSTEM',
            metadata: {
                isSummary: true,
                stage: 'DISBURSAL_SUCCESS',
                disbursement_id: disbursementData.id,
                payment_method,
                amount: totalDeduction,
                transferStatus: isDigital ? ((req as any).lencoStatus || 'pending') : 'n/a'
            }
        });

        // Brief gap so DB timestamps are strictly ordered before EXPENSE_TRACKING is written.
        await new Promise(resolve => setTimeout(resolve, 500));

        // Trigger the EXPENSE_TRACKING prompt IMMEDIATELY after any disbursement.
        // We no longer wait for manual "acknowledgement" since the transaction is confirmed.
        
        // Idempotency Check: Ensure we don't generate duplicate EXPENSE_TRACKING messages
        const { data: existingMsg } = await supabase
            .from('requisition_messages')
            .select('id')
            .eq('requisition_id', id)
            .contains('metadata', { stage: 'EXPENSE_TRACKING' })
            .limit(1)
            .maybeSingle();

        if (!existingMsg) {
            await RequisitionMessageService.createMessage({
                requisitionId: id,
                userId: cashier_id,
                content: `Funds received. Please record your expenditure and upload receipts.`,
                type: 'SYSTEM',
                metadata: { stage: 'EXPENSE_TRACKING' }
            });
        }
        
        await new Promise(resolve => setTimeout(resolve, 100));

        const lencoStatus = (req as any).lencoStatus;
        const isAwaitingConfirmation = isDigital && lencoStatus && lencoStatus !== 'successful';
        res.json({
            message: isAwaitingConfirmation
                ? `Disbursement initiated. The transfer is being processed by ${fromCard ? 'Lipila' : 'Lenco'} — you will be notified if it fails.`
                : 'Requisition disbursed successfully',
            disbursement_id: disbursementData.id,
            lencoStatus: lencoStatus ?? (isDigital ? 'pending' : 'n/a')
        });

        // 6. Trigger notification
        emailService.notifyRequisitionEvent(id, 'CASH_DISBURSED').catch(err =>
            console.error('[Notification Error] Failed to send CASH_DISBURSED email:', err)
        );
        pushService.notifyRequisitionEvent(id, 'CASH_DISBURSED').catch(err =>
            console.error('[Notification Error] Failed to send CASH_DISBURSED push:', err)
        );

        // 7. For cash disbursements, there is no Lenco webhook to confirm the
        // transfer, so we fire the scheduled Proof of Payment email here directly.
        // Electronic payments are covered by handleTransferSuccessful in the
        // Lenco webhook controller (which has the confirmed txRef from Lenco).
        if (!payment_method || payment_method === 'CASH') {
            emailService.maybeFireScheduledPoP(id, null).catch(err =>
                console.error('[Notification Error] Failed to send scheduled PoP email (cash):', err)
            );
        }

        // 8. Personal accounts: categorise straight away (AI), post to the ledger and reports — no approval step.
        await maybeAutoCategorizePersonal(id, organizationId, cashier_id);

    } catch (error: any) {
        console.error('Error disbursing requisition:', error);
        res.status(500).json({ error: 'Failed to disburse requisition', details: error.message });
    }
};

/**
 * Auto-authorize + disburse in a single request.
 *
 * The separate PATCH /status + POST /disburse flow has an inherent timing
 * window: the DB connection used by the first call is released before the
 * second call starts, and under pgBouncer transaction-mode pooling those
 * two calls can land on different connections, letting the second request
 * briefly see the pre-commit state (DRAFT, not AUTHORISED) and fail with
 * "not in AUTHORISED status". This endpoint eliminates that window by
 * doing the authorize step in the same DB round-trip as the disburse lock.
 */
export const autoAuthorizeAndDisburse = async (req: any, res: any): Promise<any> => {
    try {
        const { id } = req.params;
        const organizationId = (req as any).user.organization_id;
        const userRole = (req as any).user.role;
        const userId = (req as any).user.id;

        if (!organizationId) return res.status(400).json({ error: 'Missing organization context' });

        // Only ADMINs may auto-authorize-and-disburse
        if (userRole !== 'ADMIN') {
            return res.status(403).json({ error: 'Only Admins can auto-authorize and disburse' });
        }

        // 1. Atomically transition: DRAFT/PENDING_APPROVAL → AUTHORISED
        //    (generates reference number if needed)
        const { data: currentReq } = await supabase
            .from('requisitions')
            .select('reference_number, status')
            .eq('id', id)
            .eq('organization_id', organizationId)
            .single();

        if (!currentReq) {
            return res.status(404).json({ error: 'Requisition not found' });
        }

        // Already past AUTHORISED — let the normal disburse endpoint handle it
        if (!['DRAFT', 'PENDING_APPROVAL', 'AUTHORISED'].includes(currentReq.status)) {
            return res.status(400).json({
                error: `Requisition is in ${currentReq.status} status and cannot be auto-authorized`
            });
        }

        // Checked before authorizing so a blocked request stays where it was
        // instead of being left AUTHORISED by a disbursal that then refuses.
        const accountabilityBlock = await getAccountabilityBlock(id, organizationId);
        if (accountabilityBlock) {
            return res.status(400).json({ error: accountabilityBlock });
        }

        // Generate reference number if one hasn't been assigned yet
        let refNum = currentReq.reference_number;
        if (!refNum) {
            const { data: newRef } = await supabase.rpc('generate_sequential_reference', {
                p_org_id: organizationId,
                p_entity_type: 'REQUISITION',
                p_prefix: 'REQ'
            });
            if (newRef) {
                refNum = newRef;
                await supabase
                    .from('requisitions')
                    .update({ reference_number: refNum })
                    .eq('id', id);
            }
        }

        // Set to AUTHORISED if not already there
        if (currentReq.status !== 'AUTHORISED') {
            await supabase
                .from('requisitions')
                .update({ status: 'AUTHORISED', updated_at: new Date().toISOString() })
                .eq('id', id)
                .eq('organization_id', organizationId);
        }

        // Fire the approval email + DISBURSAL message (non-blocking)
        emailService.notifyRequisitionEvent(id, 'REQUISITION_APPROVED').catch(() => {});
        pushService.notifyRequisitionEvent(id, 'REQUISITION_APPROVED').catch(() => {});
        supabase.from('requisition_messages').insert({
            requisition_id: id,
            user_id: userId,
            content: 'How would you like to disburse these funds?',
            type: 'SYSTEM',
            metadata: { status: 'AUTHORISED', stage: 'DISBURSAL' }
        }).then(
            () => {},
            (err) => console.error('[Auto-Authorize] Error inserting message:', err)
        );

        // 2. Immediately hand off to the standard disburse handler in the same
        //    request — no new HTTP round-trip, so the status is guaranteed to be
        //    AUTHORISED when the disburse lock fires.
        return disburseRequisition(req, res);

    } catch (error: any) {
        console.error('[Auto-Authorize] Error:', error);
        res.status(500).json({ error: 'Auto-authorize failed', details: error.message });
    }
};

export const acknowledgeReceipt = async (req: any, res: any): Promise<any> => {
    try {
        const { id } = req.params;
        const requestor_id = (req as any).user.id;
        const { signature } = req.body;

        // 1. Verify Requisition is DISBURSED and user is the requestor
        const { data: requisition, error: reqError } = await supabase
            .from('requisitions')
            .select('status, requestor_id, type, estimated_total, reference_number')
            .eq('id', id)
            .single();

        if (reqError || !requisition) {
            return res.status(404).json({ error: 'Requisition not found' });
        }

        if (requisition.status !== 'DISBURSED') {
            return res.status(400).json({ error: 'Requisition must be DISBURSED to acknowledge receipt' });
        }

        if (requisition.requestor_id !== requestor_id) {
            return res.status(403).json({ error: 'Only the original requestor can acknowledge receipt' });
        }

        // 2. Update Disbursement with Requestor Signature
        const { error: disbError } = await supabase
            .from('disbursements')
            .update({
                requestor_signature: signature || 'DIGITALLY_ACKNOWLEDGED',
                issued_at: new Date().toISOString()
            })
            .eq('requisition_id', id);

        if (disbError) throw disbError;

        const isLoanOrAdvance = requisition.type === 'LOAN' || requisition.type === 'ADVANCE';

        const { data: disbInfo } = await supabase
            .from('disbursements')
            .select('id, cashier_id, total_prepared')
            .eq('requisition_id', id)
            .single();

        const totalPrepared = Number(disbInfo?.total_prepared || 0);
        const estimatedTotal = Number(requisition.estimated_total || 0);

        if (isLoanOrAdvance && totalPrepared <= estimatedTotal) {
            // Auto complete flow for Loans and Advances where NO CHANGE is expected
            // If totalPrepared > estimatedTotal, they essentially received excess cash and need to return change,
            // so we let them fall through to RECEIVED status.

            const cashier_id = disbInfo?.cashier_id || requestor_id;
            const voucherRef = `PV-${requisition.reference_number || id.slice(0, 6)}`;

            // 3. Create Voucher Record
            const { data: voucher, error: voucherError } = await supabase
                .from('vouchers')
                .insert({
                    requisition_id: id,
                    created_by: cashier_id,
                    reference_number: voucherRef,
                    total_credit: estimatedTotal,
                    total_debit: estimatedTotal,
                    status: 'DRAFT'
                })
                .select()
                .single();

            if (voucherError) throw voucherError;

            // 4. Finalize Disbursement details
            await supabase
                .from('disbursements')
                .update({
                    confirmed_change_amount: 0,
                    confirmed_by: cashier_id,
                    confirmed_at: new Date().toISOString(),
                    discrepancy_amount: 0
                })
                .eq('requisition_id', id);

            // 5. Finalize Ledger
            const organizationId = (req as any).user.organization_id;
            if (!organizationId) throw new Error("Missing organization context");

            await cashbookService.finalizeDisbursement(
                organizationId,
                id,
                estimatedTotal,
                voucher.id,
                0,
                voucherRef
            );

            // 6. Update Requisition Status to COMPLETED and set actual_total
            const { error: completeError } = await supabase
                .from('requisitions')
                .update({
                    status: 'COMPLETED',
                    actual_total: estimatedTotal,
                    updated_at: new Date().toISOString()
                })
                .eq('id', id);

            if (completeError) throw completeError;

            // 7. Log Action
            await supabase
                .from('audit_logs')
                .insert({
                    entity_type: 'REQUISITION',
                    entity_id: id,
                    action: 'COMPLETED',
                    user_id: requestor_id,
                    changes: { from: 'DISBURSED', to: 'COMPLETED', auto_completed: true }
                });

            // Trigger system message
            await RequisitionMessageService.createMessage({
                requisitionId: id,
                userId: requestor_id,
                content: 'Requisition completed (Auto-finalized)',
                type: 'SYSTEM'
            });

            res.json({
                message: 'Cash receipt acknowledged and transaction completed (Loan/Advance)',
                status: 'COMPLETED'
            });

            // 8. Trigger Notification
            emailService.notifyRequisitionEvent(id, 'REQUISITION_COMPLETED').catch(err =>
                console.error('[Notification Error] Failed to send REQUISITION_COMPLETED email:', err)
            );
            pushService.notifyRequisitionEvent(id, 'REQUISITION_COMPLETED').catch(err =>
                console.error('[Notification Error] Failed to send REQUISITION_COMPLETED push:', err)
            );

            return;
        }

        // 3. Update Requisition Status to RECEIVED
        const { error: updateError } = await supabase
            .from('requisitions')
            .update({ status: 'RECEIVED', updated_at: new Date().toISOString() })
            .eq('id', id);

        if (updateError) throw updateError;

        // 4. Log Action
        await supabase
            .from('audit_logs')
            .insert({
                entity_type: 'REQUISITION',
                entity_id: id,
                action: 'RECEIVED',
                user_id: requestor_id,
                changes: { from: 'DISBURSED', to: 'RECEIVED' }
            });

        // Idempotency Check for System message
        const { data: existingMsg } = await supabase
            .from('requisition_messages')
            .select('id')
            .eq('requisition_id', id)
            .contains('metadata', { stage: 'EXPENSE_TRACKING' })
            .limit(1)
            .maybeSingle();

        if (!existingMsg) {
            // Trigger system message
            await RequisitionMessageService.createMessage({
                requisitionId: id,
                userId: requestor_id,
                content: 'Funds received and acknowledged',
                type: 'SYSTEM',
                metadata: { stage: 'EXPENSE_TRACKING' }
            });
        }

        res.json({
            message: 'Cash receipt acknowledged successfully',
            status: 'RECEIVED'
        });

    } catch (error: any) {
        console.error('Error acknowledging receipt:', error);
        res.status(500).json({ error: 'Failed to acknowledge receipt', details: error.message });
    }
};

export const getDisbursementHistory = async (req: any, res: any): Promise<any> => {
    try {
        const organization_id = req.user.organization_id;
        
        const { data, error } = await supabase
            .from('disbursements')
            .select(`
                *,
                requisitions!requisition_id (
                    id,
                    description,
                    estimated_total,
                    status,
                    type,
                    requestor_id,
                    department,
                    requestor:users!requestor_id (name),
                    line_items (*)
                ),
                cashier:users!cashier_id (name)
            `)
            .eq('organization_id', organization_id)
            .order('issued_at', { ascending: false })
            .limit(50);

        if (error) throw error;

        // Flatten requestor name for convenience
        const formatted = data.map(d => ({
            ...d,
            requestor_name: d.requisitions?.requestor?.name || d.requisitions?.staff_name,
            cashier_name: d.cashier?.name
        }));

        res.json(formatted);
    } catch (error: any) {
        console.error('Error fetching disbursement history:', error);
        res.status(500).json({ error: 'Failed to fetch disbursement history' });
    }
};

export const updateDisbursement = async (req: any, res: any): Promise<any> => {
    try {
        const { id } = req.params; // Disbursement ID? No, requisition ID might be more consistent with existing API
        const { total_prepared, denominations } = req.body;
        const organization_id = req.user.organization_id;

        // Check if disbursement exists and is not confirmed
        const { data: disbursement, error: findError } = await supabase
            .from('disbursements')
            .select('confirmed_at, requisition_id, organization_id')
            .eq('id', id)
            .single();

        if (findError || !disbursement) {
            return res.status(404).json({ error: 'Disbursement not found' });
        }

        const targetOrgId = disbursement.organization_id;

        if (disbursement.confirmed_at) {
            return res.status(400).json({ error: 'Cannot edit a disbursement that has already been confirmed' });
        }

        // Update cashbook and disbursement record
        await cashbookService.updateDisbursementAmount(
            targetOrgId,
            disbursement.requisition_id,
            total_prepared,
            denominations
        );


        // Log the change
        await supabase
            .from('audit_logs')
            .insert({
                entity_type: 'DISBURSEMENT',
                entity_id: id,
                action: 'UPDATED',
                user_id: req.user.id,
                changes: {
                    total_prepared,
                    denominations
                }
            });

        res.json({ message: 'Disbursement updated successfully' });
    } catch (error: any) {
        console.error('Error updating disbursement:', error);
        res.status(500).json({ error: 'Failed to update disbursement', details: error.message });
    }
};

export const analyzeDisbursementProof = async (req: any, res: Response) => {
    try {
        const { id } = req.params;
        const { data: disbursement, error: fetchError } = await supabase
            .from('disbursements')
            .select('transfer_proof_url, total_prepared')
            .eq('id', id)
            .single();

        if (fetchError || !disbursement) {
            return res.status(404).json({ error: 'Disbursement not found' });
        }

        if (!disbursement.transfer_proof_url) {
            return res.status(400).json({ error: 'No proof of transfer uploaded for this disbursement' });
        }

        const { data: publicUrlData } = supabase.storage
            .from('receipts')
            .getPublicUrl(disbursement.transfer_proof_url);

        const ocrResult = await ocrService.analyzeReceipt(publicUrlData.publicUrl);
        
        return res.json({
            ocrData: ocrResult,
            recordedAmount: disbursement.total_prepared
        });
    } catch (error: any) {
        console.error('[DisbursementController] AI analysis failed:', error);
        return res.status(500).json({ error: error.message || 'AI analysis failed' });
    }
};

/**
 * Shared helper to revert a disbursement and cleanup related database records
 */
/** Lenco's own explanation for a failed transfer (never log secrets: only the status payload is passed in). */
function lencoFailureReason(status: any): string {
    return String(status?.reasonForFailure || status?.failureReason || status?.message || 'no reason given by Lenco');
}

async function revertDisbursementAndCleanup(
    requisitionId: string,
    organizationId: string,
    paymentMethod: string = 'MONEYWISE_WALLET',
    provider: string = 'Lenco',
    failureType: FailureType = 'declined',
    failureReason?: string
): Promise<void> {
    console.warn(`[Revert Disbursement] Starting revert and cleanup for requisition: ${requisitionId}${failureReason ? ` — ${provider} reason: ${failureReason}` : ''}`);
    // Money-flow telemetry. Looked up before the disbursement row is deleted below. A transfer Lenco no longer
    // knows about is not "declined", it is lost; everything else that reaches here failed on Lenco.
    await trackPayoutFailure(requisitionId, failureType, failureType === 'declined' ? `transfer_failed_on_${provider.toLowerCase()}` : `transfer_not_found_on_${provider.toLowerCase()}`);

    // A. Revert Requisition to AUTHORISED
    await supabase
        .from('requisitions')
        .update({ 
            status: 'AUTHORISED', 
            actual_total: null,
            updated_at: new Date().toISOString() 
        })
        .eq('id', requisitionId);

    // B. Delete any disbursement record
    await supabase
        .from('disbursements')
        .delete()
        .eq('requisition_id', requisitionId);

    // C. Delete cashbook entries and recalculate
    const { data: ledgerEntry } = await supabase
        .from('cashbook_entries')
        .select('date, created_at, account_type')
        .eq('requisition_id', requisitionId)
        .maybeSingle();

    if (ledgerEntry) {
        await supabase.from('cashbook_entries').delete().eq('requisition_id', requisitionId);

        // Recalculate balances starting from the point of deletion
        await cashbookService.recalculateBalancesFrom(
            organizationId, 
            ledgerEntry.date, 
            ledgerEntry.created_at,
            ledgerEntry.account_type || paymentMethod
        );
    }

    // D. Delete messages related to disbursement and expense tracking
    const { data: messages } = await supabase
        .from('requisition_messages')
        .select('id, metadata')
        .eq('requisition_id', requisitionId);

    if (messages) {
        const messageIdsToDelete = messages
            .filter(m => m.metadata && ['DISBURSAL_SUCCESS', 'EXPENSE_TRACKING', 'EXPENSE_SUMMARY'].includes((m.metadata as any).stage))
            .map(m => m.id);

        if (messageIdsToDelete.length > 0) {
            await supabase
                .from('requisition_messages')
                .delete()
                .in('id', messageIdsToDelete);
        }
    }

    // E. Notify the user in the requisition chat so the failure is visible
    await supabase
        .from('requisition_messages')
        .insert({
            requisition_id: requisitionId,
            content: `Transfer failed. The ${provider} payout could not be confirmed and the disbursement has been automatically reversed. The requisition is back to AUTHORISED — please retry the disbursement.${failureReason ? ` ${provider} reported: ${failureReason}` : ''}`,
            type: 'SYSTEM',
            metadata: { stage: 'TRANSFER_FAILED' }
        });

    // F. Log audit log
    await supabase
        .from('audit_logs')
        .insert({
            entity_type: 'REQUISITION',
            entity_id: requisitionId,
            action: 'TRANSFER_FAILED',
            changes: { reverted_to: 'AUTHORISED' }
        });
}

export type TransferConfirmation =
    | { confirmed: true }
    | { confirmed: false; status: 'pending' | 'failed' | 'not_found'; message: string };

/**
 * Settles a payout sent from the Card Wallet by asking Lipila where it stands. Called from the Lipila webhook, the poller, the "verify"
 * button and the completion gate, any number of times. Lipila says Successful: the Card Wallet outflow is booked once and the requisition
 * moves PROCESSING -> RECEIVED. Lipila says Failed: the disbursement is reversed and the requisition goes back to AUTHORISED for a retry.
 * Anything else (still pending, no answer, not found) changes nothing: only Lipila's own word moves money records.
 */
export async function settleCardPayout(reference: string): Promise<{ state: 'successful' | 'failed' | 'pending' | 'unknown'; message?: string }> {
    const { data: disb } = await supabase
        .from('disbursements')
        .select('requisition_id, organization_id, payment_method')
        .eq('external_reference', reference)
        .maybeSingle();
    if (!disb) return { state: 'unknown', message: 'No disbursement has this reference.' };
    const reqId = disb.requisition_id as string;
    const orgId = disb.organization_id as string;

    const st = await lipila.checkPayoutStatus(orgId, reference);
    if (st.status === 'successful') {
        await cashbookService.finalizeCardDisbursementLedger(reqId);
        const { data: moved } = await supabase
            .from('requisitions')
            .update({ status: 'RECEIVED', updated_at: new Date().toISOString() })
            .eq('id', reqId)
            .eq('status', 'PROCESSING')
            .select('id');
        if (moved && moved.length > 0) {
            await maybeAutoCategorizePersonalById(reqId);
            emailService.maybeFireScheduledPoP(reqId, st.identifier ?? null).catch(err =>
                console.error('[Lipila payout] Failed to send scheduled PoP email:', err));
        }
        return { state: 'successful' };
    }
    if (st.status === 'failed') {
        // Only a requisition still waiting on this payout is reversed; one that moved on is left alone.
        const { data: cur } = await supabase.from('requisitions').select('status').eq('id', reqId).maybeSingle();
        if (cur?.status === 'PROCESSING') await revertDisbursementAndCleanup(reqId, orgId, disb.payment_method, 'Lipila');
        return { state: 'failed', message: st.message || 'Lipila reported the payout as failed.' };
    }
    return { state: 'pending', message: st.message || 'Still being processed by Lipila.' };
}

/**
 * Authoritative gate that confirms a requisition's wallet (digital) disbursement
 * actually went through on Lenco BEFORE the requisition is allowed to advance to a
 * terminal state (CATEGORIZED / COMPLETED).
 *
 * This deliberately does NOT trust the webhook or the in-memory polling backstop —
 * either can be missed (webhook never delivered, process restarted), which is exactly
 * how a transfer that never completed previously reached COMPLETED. Instead it asks
 * Lenco directly at the moment of completion.
 *
 *   - Cash / non-digital, no reference, or test-mode (SIM-) payouts  -> confirmed
 *   - A finalized DISBURSED ledger entry already exists              -> confirmed
 *   - Lenco reports 'successful'                                     -> finalize ledger, confirmed
 *   - Lenco reports 'failed' or not found                           -> revert disbursement, blocked
 *   - Lenco reports 'pending'/processing (or the check errors)      -> blocked (fail-safe)
 */
export async function ensureWalletTransferConfirmed(
    requisitionId: string,
    organizationId: string
): Promise<TransferConfirmation> {
    const { data: disbursement } = await supabase
        .from('disbursements')
        .select('external_reference, payment_method, organization_id')
        .eq('requisition_id', requisitionId)
        .maybeSingle();

    // Nothing to verify for cash / manual disbursements.
    if (!disbursement) return { confirmed: true };
    const method = (disbursement.payment_method || 'CASH').toUpperCase();
    if (method === 'CASH' || !disbursement.external_reference) return { confirmed: true };

    // Test-mode simulated payouts are always confirmed.
    if (disbursement.external_reference.startsWith('SIM-PAY-')) return { confirmed: true };

    // If a wallet-disbursement ledger row already exists in ANY non-pending state, the transfer
    // was finalized earlier (immediate success, webhook, poller, or periodic sync). The old
    // DISBURSED-only check missed rows already advanced to COMPLETED, so it re-verified and
    // re-finalized already-confirmed transfers — creating duplicate outflows. Do NOT exclude
    // voucher_id — a confirmed change deposit sets voucher_id on this SAME row, so filtering it
    // out made the guard blind to the row it exists to detect (see cashbook.service.ts).
    const { data: existingLedger } = await supabase
        .from('cashbook_entries')
        .select('id')
        .eq('requisition_id', requisitionId)
        .eq('entry_type', 'DISBURSEMENT')
        .neq('status', 'PENDING')
        .limit(1);
    if (existingLedger && existingLedger.length > 0) return { confirmed: true };

    // A Card Wallet payout is confirmed with Lipila, never with Lenco (Lenco has no record of it).
    if (lipila.isCardPayoutRef(disbursement.external_reference)) {
        const o = await settleCardPayout(disbursement.external_reference);
        if (o.state === 'successful') return { confirmed: true };
        if (o.state === 'failed') return { confirmed: false, status: 'failed', message: `The payout failed at Lipila: ${o.message || 'unknown error'}. The disbursement has been reversed and the requisition reset to AUTHORISED — please retry the disbursement.` };
        return { confirmed: false, status: 'pending', message: 'The payout is still being processed by Lipila. This requisition can be completed once the payment is confirmed — please try again shortly.' };
    }

    const targetOrgId = disbursement.organization_id || organizationId;
    const { data: orgKeys } = await supabase
        .from('organizations')
        .select('lenco_secret_key')
        .eq('id', targetOrgId)
        .single();
    const secretKey = orgKeys?.lenco_secret_key || process.env.LENCO_SECRET_KEY;

    let statusCheck;
    try {
        statusCheck = await LencoService.getTransferStatus(disbursement.external_reference, secretKey);
    } catch (err: any) {
        // Network/API error: do NOT complete on a guess — block and let the user retry.
        console.error(`[Transfer Gate] Lenco status check errored for ${requisitionId}:`, err?.message);
        return {
            confirmed: false,
            status: 'pending',
            message: 'Could not confirm the wallet transfer with Lenco right now. Please try completing again in a moment.'
        };
    }

    if (!statusCheck) {
        await revertDisbursementAndCleanup(requisitionId, targetOrgId, disbursement.payment_method, 'Lenco', 'not_found_on_provider');
        return {
            confirmed: false,
            status: 'not_found',
            message: 'The transfer could not be found on Lenco. The disbursement has been reversed and the requisition reset to AUTHORISED — please retry the disbursement.'
        };
    }

    if (statusCheck.status === 'successful') {
        const actualFee = statusCheck.fee ? parseFloat(statusCheck.fee) : undefined;
        await cashbookService.finalizeWalletDisbursementLedger(requisitionId, actualFee);
        return { confirmed: true };
    }

    if (statusCheck.status === 'failed') {
        await revertDisbursementAndCleanup(requisitionId, targetOrgId, disbursement.payment_method);
        return {
            confirmed: false,
            status: 'failed',
            message: `The transfer failed on Lenco: ${statusCheck.reasonForFailure || statusCheck.message || 'unknown error'}. The disbursement has been reversed and the requisition reset to AUTHORISED — please retry the disbursement.`
        };
    }

    // pending / processing / any non-terminal state.
    return {
        confirmed: false,
        status: 'pending',
        message: 'The wallet transfer is still being processed by Lenco. This requisition can be completed once the payment is confirmed — please try again shortly.'
    };
}

/**
 * Verify the status of a Lenco payout and finalize the disbursement if successful
 */
export const verifyDisbursementStatus = async (req: any, res: any): Promise<any> => {
    try {
        const { id } = req.params; // Requisition ID
        const organizationId = req.user.organization_id;

        // Scope the query to the requisition, but we'll fetch the org later for safety
        const { data: disbursement, error: disbError } = await supabase
            .from('disbursements')
            .select('*, requisitions(status, estimated_total, organization_id)')
            .eq('requisition_id', id)
            .single();


        if (disbError || !disbursement) {
            return res.status(404).json({ error: 'Disbursement record not found' });
        }

        if (!disbursement.external_reference) {
            return res.status(400).json({ error: 'Not a Lenco-managed disbursement' });
        }

        const targetOrgId = disbursement.requisitions?.organization_id || disbursement.organization_id;
        if (!targetOrgId) throw new Error("Could not determine organization for this disbursement");

        if (lipila.isCardPayoutRef(disbursement.external_reference)) {
            const o = await settleCardPayout(disbursement.external_reference);
            if (o.state === 'successful') return res.json({ status: 'successful', message: 'Transaction verified as successful' });
            if (o.state === 'failed') return res.status(400).json({ status: 'failed', error: 'Transfer failed at Lipila: ' + (o.message || 'Unknown error') });
            return res.json({ status: 'pending', message: 'Transaction is still processing', details: { message: o.message } });
        }

        const { data: orgKeys } = await supabase.from('organizations').select('lenco_secret_key').eq('id', targetOrgId).single();
        const secretKey = orgKeys?.lenco_secret_key || process.env.LENCO_SECRET_KEY;
        const statusCheck = await LencoService.getTransferStatus(disbursement.external_reference, secretKey);

        console.log(`[Lenco Verify] Reference: ${disbursement.external_reference}, Status: ${statusCheck?.status || 'NOT FOUND'}`);

        if (!statusCheck) {
            console.warn(`[Lenco Verify] Transaction not found on Lenco for reference: ${disbursement.external_reference}. Reverting records.`);
            await revertDisbursementAndCleanup(id, targetOrgId, disbursement.payment_method);
            return res.status(400).json({ 
                status: 'failed', 
                error: 'Transfer was not found on Lenco. The requisition has been reset to AUTHORISED.'
            });
        }

        if (statusCheck.status === 'successful') {
            // CRITICAL: Finalize Ledger and Fees NOW that we are sure it succeeded.
            // Skip if a wallet-disbursement entry already exists in ANY non-pending state
            // (DISBURSED or, once confirmed/synced, COMPLETED) — checking DISBURSED-only let
            // re-verification of an already-completed transfer create a duplicate outflow.
            // Do NOT exclude voucher_id — a confirmed change deposit sets voucher_id on this
            // SAME row, so filtering it out made the guard blind to the row it exists to detect.
            const { data: existingLedger } = await supabase
                .from('cashbook_entries')
                .select('id')
                .eq('requisition_id', id)
                .eq('entry_type', 'DISBURSEMENT')
                .neq('status', 'PENDING')
                .limit(1);

            if (!existingLedger || existingLedger.length === 0) {
                const actualFee = statusCheck?.fee ? parseFloat(statusCheck.fee) : undefined;
                await cashbookService.finalizeWalletDisbursementLedger(id, actualFee);
            }

            // Lenco has confirmed the transfer: advance PROCESSING -> RECEIVED (same guarded
            // transition as the poller). Without this the ledger was booked but the requisition
            // stayed "Processing" forever whenever the cron poller wasn't running.
            const { error: advanceErr } = await supabase
                .from('requisitions')
                .update({ status: 'RECEIVED', updated_at: new Date().toISOString() })
                .eq('id', id)
                .eq('status', 'PROCESSING');
            if (advanceErr) console.error(`[Lenco Verify] Could not advance ${id} to RECEIVED:`, advanceErr.message);
            else await maybeAutoCategorizePersonalById(id);

            return res.json({
                status: 'successful', 
                message: 'Transaction verified as successful',
                details: statusCheck
            });
        }

        if (statusCheck.status === 'failed') {
            // CRITICAL: Revert everything if Lenco now reports failure
            const failReason = lencoFailureReason(statusCheck);
            console.warn(`[Lenco Verify] Transaction FAILED for ${id}. Reason: ${failReason}. Lenco response: ${JSON.stringify(statusCheck)}. Reverting records.`);
            await revertDisbursementAndCleanup(id, targetOrgId, disbursement.payment_method, 'Lenco', 'declined', failReason);

            return res.status(400).json({ 
                status: 'failed', 
                error: 'Transfer failed on Lenco: ' + (statusCheck.reasonForFailure || statusCheck.message || 'Unknown error'),
                details: statusCheck
            });
        }

        return res.json({ 
            status: 'pending', 
            message: 'Transaction is still processing',
            details: statusCheck
        });

    } catch (error: any) {
        console.error('Error verifying disbursement status:', error);
        res.status(500).json({ error: 'Failed to verify status', details: error.message });
    }
};

/**
 * Schedules a fire-and-forget background job that polls Lenco at increasing intervals
 * and finalizes the cashbook entry once the transfer is confirmed successful.
 *
 * This is the safety net for transfers that are still 'pending' after the initial
 * 5-poll synchronous window. It runs entirely in the background — the HTTP response
 * has already been sent to the client before this job does any work.
 *
 * The job is idempotent: finalizeWalletDisbursementLedger guards against double-entry.
 * It abandons automatically after 4 attempts (covering ~43 minutes total wait time).
 */
function scheduleDeferredLedgerFinalization(
    requisitionId: string,
    reference: string,
    lencoSecretKey: string
): void {
    // Retry intervals in milliseconds: 30s, 2min, 10min, 30min
    const RETRY_INTERVALS_MS = [30_000, 120_000, 600_000, 1_800_000];

    const attemptFinalization = async (attemptIndex: number): Promise<void> => {
        if (attemptIndex >= RETRY_INTERVALS_MS.length) {
            console.warn(`[Deferred Finalization] Giving up for ${requisitionId} after ${RETRY_INTERVALS_MS.length} attempts. Reverting records...`);
            const { data: disb } = await supabase
                .from('disbursements')
                .select('organization_id, payment_method')
                .eq('requisition_id', requisitionId)
                .maybeSingle();
            
            const orgId = disb?.organization_id;
            if (orgId) {
                await revertDisbursementAndCleanup(requisitionId, orgId, disb.payment_method);
            } else {
                console.error(`[Deferred Finalization] Could not find disbursement record for ${requisitionId} to revert.`);
            }
            return;
        }

        const delayMs = RETRY_INTERVALS_MS[attemptIndex];
        console.log(`[Deferred Finalization] Scheduled attempt ${attemptIndex + 1}/${RETRY_INTERVALS_MS.length} for ${requisitionId} in ${delayMs / 1000}s...`);

        await new Promise(resolve => setTimeout(resolve, delayMs));

        try {
            console.log(`[Deferred Finalization] Polling Lenco for ref ${reference} (attempt ${attemptIndex + 1})...`);
            const statusCheck = await LencoService.getTransferStatus(reference, lencoSecretKey);

            if (statusCheck?.status === 'successful') {
                console.log(`[Deferred Finalization] Transfer ${reference} confirmed successful. Finalizing ledger for ${requisitionId}...`);
                const actualFee = statusCheck?.fee ? parseFloat(statusCheck.fee) : undefined;
                const txAt = statusCheck?.createdAt || statusCheck?.date || undefined;
                await cashbookService.finalizeWalletDisbursementLedger(requisitionId, actualFee, txAt);

                // Advance requisition to RECEIVED now that Lenco has confirmed the transfer
                await supabase
                    .from('requisitions')
                    .update({ status: 'RECEIVED', updated_at: new Date().toISOString() })
                    .eq('id', requisitionId)
                    .eq('status', 'PROCESSING'); // guard: don't clobber a concurrent state change

                console.log(`[Deferred Finalization] ✅ Ledger finalized and status set to RECEIVED for ${requisitionId}.`);
                await maybeAutoCategorizePersonalById(requisitionId);
                return; // Done — no further retries needed
            }

            if (statusCheck?.status === 'failed') {
                const failReason = lencoFailureReason(statusCheck);
                console.error(`[Deferred Finalization] Transfer ${reference} reported FAILED by Lenco. Reason: ${failReason}. Lenco response: ${JSON.stringify(statusCheck)}. Reverting records for ${requisitionId}.`);
                const { data: disb } = await supabase
                    .from('disbursements')
                    .select('organization_id, payment_method')
                    .eq('requisition_id', requisitionId)
                    .maybeSingle();
                
                const orgId = disb?.organization_id;
                if (orgId) {
                    await revertDisbursementAndCleanup(requisitionId, orgId, disb.payment_method, 'Lenco', 'declined', failReason);
                } else {
                    console.error(`[Deferred Finalization] Could not find disbursement record for ${requisitionId} to revert.`);
                }
                return; // Don't retry a definitively failed transfer
            }

            // Still pending — schedule the next attempt
            console.log(`[Deferred Finalization] Transfer ${reference} still pending. Will retry...`);
            await attemptFinalization(attemptIndex + 1);

        } catch (error: any) {
            console.error(`[Deferred Finalization] Error on attempt ${attemptIndex + 1} for ${requisitionId}:`, error?.message);
            // Retry on transient errors (network issues, etc.)
            await attemptFinalization(attemptIndex + 1);
        }
    };

    // Kick off the chain without awaiting — this is intentionally fire-and-forget
    attemptFinalization(0).catch(err =>
        console.error(`[Deferred Finalization] Unhandled error in finalization chain for ${requisitionId}:`, err)
    );
}

export const disburseExcessRequisition = async (req: any, res: any): Promise<any> => {
    try {
        const { id } = req.params;
        const { payment_method, total_prepared, recipient_account, recipient_bank_code, recipient_account_name } = req.body;
        const cashier_id = req.user.id;
        const organizationId = req.user.organization_id;
        const isDigital = payment_method !== 'CASH' && payment_method !== 'CASH_PICKUP' && payment_method !== 'OTHER';

        if (!organizationId) throw new Error("Missing organization context");

        const { data: requisition, error: reqError } = await supabase
            .from('requisitions')
            .select('*, disbursements(*)')
            .eq('id', id)
            .single();

        if (reqError || !requisition) return res.status(404).json({ error: 'Requisition not found' });
        
        if (requisition.status !== 'EXPENSED') {
            return res.status(400).json({ error: 'Requisition is not in EXPENSED status.' });
        }

        const disbursement = requisition.disbursements?.[0];
        if (!disbursement) {
            return res.status(400).json({ error: 'Original disbursement record not found.' });
        }

        const bodyWalletId = req.body.wallet_id || req.body.walletId;
        if (bodyWalletId && requisition.wallet_id !== bodyWalletId) {
            await supabase
                .from('requisitions')
                .update({ wallet_id: bodyWalletId })
                .eq('id', id);
            requisition.wallet_id = bodyWalletId;
        }

        const totalActual = Number(requisition.actual_total || 0);
        const originalDisbursed = Number(disbursement.total_prepared || 0);
        const excess = totalActual - originalDisbursed;

        if (excess <= 0) {
            return res.status(400).json({ error: 'No excess expenditure to disburse.' });
        }

        const payoutAmount = Number(total_prepared);
        if (Math.abs(payoutAmount - excess) > 0.01) {
            return res.status(400).json({ error: `Disbursement amount must equal the excess amount (K${excess}).` });
        }

        // Validate the selected wallet has enough balance to cover this excess disbursement
        if (requisition.wallet_id) {
            const estimatedFee = isDigital ? LencoService.calculatePayoutFee(payoutAmount, payment_method) : 0;
            const walletBalance = await cashbookService.getCurrentBalance(organizationId, 'MONEYWISE_WALLET', requisition.wallet_id);
            if (walletBalance < payoutAmount + estimatedFee) {
                return res.status(400).json({
                    error: `Insufficient wallet balance. This wallet has K${walletBalance.toFixed(2)} available, but the disbursement requires K${(payoutAmount + estimatedFee).toFixed(2)}.`
                });
            }
        }

        let lencoReference = null;
        const stableRef = `EXC-${id.slice(0, 8)}-${excess.toFixed(0)}`;

        if (isDigital) {
            await ensureOrgLencoCredentials(organizationId);
            const { data: org } = await supabase
                .from('organizations')
                .select('lenco_subaccount_id, lenco_secret_key, payment_test_mode')
                .eq('id', organizationId)
                .single();

            const secretKey = org?.lenco_secret_key || process.env.LENCO_SECRET_KEY;
            if (!org?.lenco_subaccount_id || !secretKey) {
                if (!org?.payment_test_mode) {
                    throw new Error("Organization is not properly configured for MoneyWise Wallet");
                }
            }

            if (!recipient_account || !recipient_bank_code) {
                return res.status(400).json({ error: 'Recipient account and bank code are required for Wallet transfers' });
            }

            try {
                if (org?.payment_test_mode) {
                    console.log(`[Payment Test Mode] Bypassing Lenco for Excess ${id}`);
                    lencoReference = `SIM-EXC-${id.slice(0, 8)}`;
                    (req as any).lencoStatus = 'successful';
                    (req as any).lencoFee = 0;
                } else {
                    let statusCheck;
                    let payout;
                    let resolvedRef = stableRef;
                    
                    for (let i = 0; i < 10; i++) {
                        resolvedRef = i === 0 ? stableRef : `${stableRef}-R${i}`;
                        statusCheck = await LencoService.getTransferStatus(resolvedRef, org.lenco_secret_key);
                        
                        if (!statusCheck) break;
                        if (statusCheck.status !== 'failed') break;
                    }

                    if (statusCheck && statusCheck.status !== 'failed') {
                        payout = statusCheck;
                    } else {
                        const mobileOps = ['mtn', 'airtel', 'zamtel'];
                        const isMobile = mobileOps.includes(recipient_bank_code?.toLowerCase() || '');

                        if (isMobile) {
                            payout = await LencoService.createMobileMoneyPayout({
                                amount: payoutAmount,
                                reference: resolvedRef,
                                phone: recipient_account,
                                // Lenco's transfer API is case-sensitive on operator; the requisition
                                // may have stored it uppercase (UI display convention on both web and
                                // mobile), so normalize here rather than trust every caller to.
                                operator: (recipient_bank_code || '').toLowerCase(),
                                narration: `Excess Disbursement for Req #${id.slice(0, 8)}`
                            }, org.lenco_subaccount_id, org.lenco_secret_key);
                        } else {
                            const bankId = await LencoService.findBankId(recipient_bank_code || '', org.lenco_secret_key);
                            payout = await LencoService.createBankPayout({
                                amount: payoutAmount,
                                reference: resolvedRef,
                                accountNumber: recipient_account,
                                bankId,
                                narration: `Excess Disbursement for Req #${id.slice(0, 8)}`
                            }, org.lenco_subaccount_id, org.lenco_secret_key);
                        }
                    }
                    
                    lencoReference = payout.reference;

                    if (payout.status === 'failed') {
                        throw new Error(payout.reasonForFailure || payout.message || 'Transfer rejected by Lenco');
                    }
                    
                    let attempts = 0;
                    let currentStatus = payout.status;
                    const terminalStatuses = ['successful', 'failed', 'reversed'];

                    while (!terminalStatuses.includes(currentStatus) && attempts < 5) {
                        await new Promise(resolve => setTimeout(resolve, 3000));
                        statusCheck = await LencoService.getTransferStatus(resolvedRef, org.lenco_secret_key);
                        currentStatus = statusCheck?.status || currentStatus;
                        attempts++;
                    }

                    if (currentStatus === 'failed') {
                        throw new Error(statusCheck?.reasonForFailure || statusCheck?.message || payout.reasonForFailure || 'Lenco reported transfer failure');
                    }

                    (req as any).lencoStatus = currentStatus;
                    (req as any).lencoFee = statusCheck?.fee ? parseFloat(statusCheck.fee) : undefined;
                }
            } catch (payoutError: any) {
                console.error('[Lenco Excess Payout Failed]', payoutError);
                return res.status(400).json({ 
                    error: `Excess disbursal error: ${payoutError.message}. Please try again.`,
                });
            }
        }

        const feeToUse = isDigital ? ((req as any).lencoFee || LencoService.calculatePayoutFee(payoutAmount, payment_method)) : 0;
        const totalExcessDeduction = payoutAmount + feeToUse;

        const newExternalRef = disbursement.external_reference 
            ? `${disbursement.external_reference} | EXC: ${lencoReference || payment_method}`
            : (lencoReference || payment_method);

        await supabase
            .from('disbursements')
            .update({
                total_prepared: originalDisbursed + totalExcessDeduction,
                external_reference: newExternalRef
            })
            .eq('id', disbursement.id);

        if (isDigital && feeToUse > 0) {
            const { data: existingFee } = await supabase
                .from('line_items')
                .select('id, estimated_amount, actual_amount, unit_price')
                .eq('requisition_id', id)
                .ilike('description', '%Withdrawal Fee%')
                .maybeSingle();

            if (existingFee) {
                await supabase.from('line_items').update({
                    unit_price: Number(existingFee.unit_price) + feeToUse,
                    estimated_amount: Number(existingFee.estimated_amount) + feeToUse,
                    actual_amount: Number(existingFee.actual_amount) + feeToUse
                }).eq('id', existingFee.id);
            } else {
                const chargesAccountId = await cashbookService.getOrCreateTransactionChargesAccount(organizationId);
                await supabase.from('line_items').insert({
                    requisition_id: id,
                    description: `Withdrawal Fee (Excess via ${payment_method})`,
                    quantity: 1,
                    unit_price: feeToUse,
                    estimated_amount: feeToUse,
                    actual_amount: feeToUse,
                    account_id: chargesAccountId
                });
            }

        } // Close if (isDigital && feeToUse > 0)

        // Always update estimated_total to reflect the new approved amount
        await supabase.from('requisitions').update({
            estimated_total: Number(requisition.estimated_total) + excess + feeToUse,
            actual_total: Number(requisition.actual_total) + feeToUse
        }).eq('id', id);

        const { data: reqUpdated } = await supabase.from('requisitions').select('actual_total').eq('id', id).single();
        const finalActualTotal = Number(reqUpdated?.actual_total || totalActual);

        // Find or Generate Voucher
        const baseVoucherRef = `PV-${requisition.reference_number || id.slice(0, 6)}`;
        let voucher: any = null;

        const { data: existingVoucher } = await supabase
            .from('vouchers')
            .select('*')
            .eq('organization_id', organizationId)
            .eq('requisition_id', id)
            .maybeSingle();

        if (existingVoucher) {
            const { data: updatedVoucher, error: updateErr } = await supabase
                .from('vouchers')
                .update({
                    total_credit: finalActualTotal,
                    total_debit: finalActualTotal,
                    updated_at: new Date().toISOString()
                })
                .eq('id', existingVoucher.id)
                .select()
                .single();
            if (updateErr) throw updateErr;
            voucher = updatedVoucher;
        } else {
            let voucherRef = baseVoucherRef;
            const { data: refCheck } = await supabase
                .from('vouchers')
                .select('id')
                .eq('organization_id', organizationId)
                .eq('reference_number', voucherRef)
                .maybeSingle();

            if (refCheck) {
                voucherRef = `${voucherRef}-${Date.now().toString().slice(-4)}`;
            }

            const { data: newVoucher, error: voucherError } = await supabase
                .from('vouchers')
                .insert({
                    requisition_id: id,
                    organization_id: organizationId,
                    created_by: cashier_id,
                    reference_number: voucherRef,
                    total_credit: finalActualTotal,
                    total_debit: finalActualTotal,
                    status: 'DRAFT'
                })
                .select()
                .single();

            if (voucherError) throw voucherError;
            voucher = newVoucher;
        }

        await cashbookService.finalizeDisbursement(
            organizationId,
            id,
            finalActualTotal,
            voucher.id,
            0,
            voucher.reference_number,
            payment_method
        );

        await supabase.from('requisitions').update({ status: 'CHANGE_SUBMITTED' }).eq('id', id);

        await RequisitionMessageService.createMessage({
            requisitionId: id,
            userId: cashier_id,
            content: `Excess expenditure of K${payoutAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })} has been disbursed via ${payment_method}. The ledger has been updated.`,
            type: 'SYSTEM',
            metadata: { stage: 'CHANGE_SUBMITTED' }
        });

        await triggerAIReview(id, organizationId, cashier_id).catch(err => 
            console.error('[AI Review] Auto-trigger failed after excess:', err)
        );

        res.json({ message: 'Excess disbursed and ledger updated successfully' });

    } catch (error: any) {
        console.error('Error in disburseExcessRequisition:', error);
        res.status(500).json({ error: 'Failed to disburse excess', details: error.message });
    }
};

// How long a single invocation may spend initiating payouts. The Vercel function
// ceiling is 30s (apps/api/vercel.json); the remainder pays for the ledger write,
// the fee line item and the response.
const PAYOUT_BUDGET_MS = 18_000;

// A payout logged more recently than this means another invocation may be mid-batch.
const PAYROLL_RACE_GUARD_MS = 45_000;

/**
 * Record one payroll payout, with the status Lenco reported for it.
 *
 * The status columns come from a migration; if it has not been applied yet, retry
 * without them rather than fail — losing the record of a payout whose money has
 * already left is far worse than losing its status.
 */
async function recordPayrollDisbursement(row: Record<string, any>, lencoStatus?: string | null): Promise<void> {
    const withStatus = lencoStatus
        ? { ...row, lenco_status: lencoStatus, lenco_status_checked_at: new Date().toISOString() }
        : row;

    const { error } = await supabase.from('disbursements').insert(withStatus);
    if (!error) return;

    if (lencoStatus && /lenco_status|failure_reason|schema cache|column/i.test(error.message || '')) {
        console.warn('[Payroll Disbursal] lenco_status columns unavailable — recording payout without status:', error.message);
        const retry = await supabase.from('disbursements').insert(row);
        if (!retry.error) return;
        throw new Error(`Failed to record payout: ${retry.error.message}`);
    }
    throw new Error(`Failed to record payout: ${error.message}`);
}

/** Employee line items on a payroll requisition that still have no payout recorded. */
async function countOutstandingPayrollItems(requisitionId: string): Promise<number> {
    const [{ data: items }, { data: disbs }] = await Promise.all([
        supabase.from('line_items').select('id, description').eq('requisition_id', requisitionId).eq('is_valid', true),
        supabase.from('disbursements').select('line_item_id').eq('requisition_id', requisitionId),
    ]);

    const paid = new Set((disbs || []).map((d: any) => d.line_item_id).filter(Boolean));
    return (items || []).filter((i: any) => {
        const d = (i.description || '').toLowerCase();
        if (d.includes('withdrawal fee') || d.includes('transaction charges')) return false;
        return !paid.has(i.id);
    }).length;
}

/**
 * Give every recorded payroll payout its own ledger row, and only the ones missing it.
 *
 * One row per employee at GROSS (net + payout fee) in the wallet, carrying the
 * requisition_id so the ledger UI folds them back into a single expandable
 * "Payroll Processing" line, and the payout's client reference in reference_number
 * so this is safe to call repeatedly. external_reference stays NULL: the Lenco sync
 * adopts each row by amount+date and stamps the real bank transaction id on it, which
 * is what keeps the wallet reconciling 1:1 instead of double-counting.
 *
 * Split out of the disbursal flow because it must also run on a resumed batch and on
 * a batch whose first invocation was killed before it got this far — writing the rows
 * one createEntry at a time (each triggering a full balance recalculation) is what
 * made that phase slow enough to be killed in the first place.
 *
 * Returns the number of rows written.
 */
async function writeMissingPayrollLedgerRows(
    requisitionId: string,
    organizationId: string,
    cashierId: string
): Promise<number> {
    const { data: allDisbursements } = await supabase
        .from('disbursements')
        .select('total_prepared, payment_method, external_reference, recipient_account_name, issued_at')
        .eq('requisition_id', requisitionId);

    if (!allDisbursements || allDisbursements.length === 0) return 0;

    const { data: existingRows } = await supabase
        .from('cashbook_entries')
        .select('id, date, created_at, reference_number')
        .eq('requisition_id', requisitionId)
        .eq('entry_type', 'DISBURSEMENT');

    // Legacy: a requisition already carrying an old-style consolidated row (no
    // reference_number) keeps being updated in place — don't mix the two shapes.
    const legacyConsolidated = (existingRows || []).find((r: any) => !r.reference_number);
    if (legacyConsolidated) {
        const total = allDisbursements.reduce((sum: number, d: any) => {
            const paid = Number(d.total_prepared);
            return sum + paid + LencoService.calculatePayoutFee(paid, d.payment_method || 'BANK');
        }, 0);

        await supabase
            .from('cashbook_entries')
            .update({
                credit: Math.round(total * 100) / 100,
                // NB: cashbook_entries has no updated_at column — including one makes
                // PostgREST reject the whole update.
                description: `Batch Payroll payout for Requisition #${requisitionId.slice(0, 8)} (${allDisbursements.length} employees)`
            })
            .eq('id', legacyConsolidated.id);

        await cashbookService.recalculateBalancesFrom(
            organizationId,
            legacyConsolidated.date,
            legacyConsolidated.created_at,
            'MONEYWISE_WALLET'
        );
        return 0;
    }

    const loggedRefs = new Set((existingRows || []).map((r: any) => r.reference_number).filter(Boolean));

    const { data: mainWallet } = await supabase
        .from('organization_wallets')
        .select('id')
        .eq('organization_id', organizationId)
        .eq('is_main', true)
        .maybeSingle();

    const rows = allDisbursements
        .filter((d: any) => d.external_reference && !loggedRefs.has(d.external_reference))
        .map((d: any) => {
            const paid = Number(d.total_prepared);
            const fee = LencoService.calculatePayoutFee(paid, d.payment_method || 'BANK');
            return {
                entry_type: 'DISBURSEMENT',
                description: `Payroll for ${d.recipient_account_name || 'employee'} — Requisition #${requisitionId.slice(0, 8)}`,
                debit: 0,
                credit: Math.round((paid + fee) * 100) / 100,
                date: (d.issued_at || new Date().toISOString()).split('T')[0],
                requisition_id: requisitionId,
                created_by: cashierId,
                status: 'DISBURSED',
                account_type: 'MONEYWISE_WALLET',
                wallet_id: mainWallet?.id || null,
                reference_number: d.external_reference,
                external_reference: null // REQUIRED null — the sync adopts by amount+date, then tags the Lenco txn id
            };
        });

    if (rows.length === 0) return 0;

    await cashbookService.createEntriesBulk(organizationId, rows as any);
    return rows.length;
}

/**
 * Disburse batch payroll requisition via MoneyWise wallet (Lenco)
 */
export const disbursePayrollRequisition = async (req: any, res: any): Promise<any> => {
    try {
        const { id } = req.params;
        const cashier_id = (req as any).user.id;
        const organizationId = (req as any).user.organization_id;

        if (!organizationId) throw new Error("Missing organization context");

        // 1. Atomically check and lock status to prevent concurrent double disbursal
        let finalWalletId = req.body.wallet_id || req.body.walletId;

        if (!finalWalletId) {
            const { data: mainWallet } = await supabase
                .from('organization_wallets')
                .select('id')
                .eq('organization_id', organizationId)
                .eq('is_main', true)
                .maybeSingle();
            
            if (mainWallet) {
                finalWalletId = mainWallet.id;
            }
        }

        const updateParams: any = { 
            status: 'RECEIVED', 
            updated_at: new Date().toISOString() 
        };
        if (finalWalletId) {
            updateParams.wallet_id = finalWalletId;
        }

        const { data: lockResult, error: lockError } = await supabase
            .from('requisitions')
            .update(updateParams)
            .eq('id', id)
            .eq('status', 'AUTHORISED')
            .eq('type', 'PAYROLL')
            .eq('organization_id', organizationId)
            .select('*');

        let requisition = (!lockError && lockResult && lockResult.length > 0) ? lockResult[0] : null;
        const isResume = requisition === null;

        // RESUME PATH ─────────────────────────────────────────────────────────
        // A big batch cannot always finish inside the API's 30s function ceiling, so
        // this endpoint is designed to be called again to pick up where it stopped.
        // The lock above only fires on the first (AUTHORISED) call; a continuation
        // arrives while the requisition already sits at RECEIVED. Re-entry is allowed
        // only when valid employee line items still have no disbursement row — an
        // already-complete batch can never be re-paid this way, and every individual
        // payout is additionally guarded by its own disbursement/Lenco-reference check.
        if (!requisition) {
            const { data: current } = await supabase
                .from('requisitions')
                .select('*')
                .eq('id', id)
                .eq('type', 'PAYROLL')
                .eq('organization_id', organizationId)
                .maybeSingle();

            if (!current || current.status !== 'RECEIVED') {
                return res.status(400).json({
                    error: 'Requisition cannot be disbursed. It may have already been processed, is not in AUTHORISED status, is not of type PAYROLL, or does not belong to your organization.'
                });
            }

            const outstanding = await countOutstandingPayrollItems(id);
            if (outstanding === 0) {
                // Nothing left to pay. Repair any ledger rows a killed run never wrote
                // and report success rather than an error the user cannot act on.
                const healed = await writeMissingPayrollLedgerRows(id, organizationId, cashier_id);
                return res.json({
                    message: 'Payroll already fully disbursed.',
                    status: 'COMPLETE',
                    successfulCount: 0,
                    failedCount: 0,
                    pendingCount: 0,
                    alreadyComplete: true,
                    ledgerRowsRepaired: healed
                });
            }

            // Guard against a second browser tab (or an impatient double-click) racing
            // the run that is still in flight: a payout logged seconds ago means another
            // invocation is mid-batch.
            const { data: recent } = await supabase
                .from('disbursements')
                .select('issued_at')
                .eq('requisition_id', id)
                .order('issued_at', { ascending: false })
                .limit(1)
                .maybeSingle();

            // A caller that was just told IN_PROGRESS by the previous pass knows that pass
            // has finished (it got the response), so its continuation is not a race and
            // must not be held back — the guard tripped on exactly this on 2026-09-29 and
            // stranded 16 of 34 employees. Other callers (a second tab, a double-click)
            // never send the flag and stay guarded.
            const isContinuation = req.body?.continuation === true;
            const sinceLastPayoutMs = recent?.issued_at ? Date.now() - new Date(recent.issued_at).getTime() : Infinity;
            if (!isContinuation && sinceLastPayoutMs < PAYROLL_RACE_GUARD_MS) {
                return res.status(409).json({
                    error: 'This payroll batch is still being processed. Please wait a few seconds before continuing.',
                    status: 'IN_PROGRESS',
                    retryAfterMs: PAYROLL_RACE_GUARD_MS - sinceLastPayoutMs
                });
            }

            requisition = current;
            // Keep paying out of the wallet the first pass debited.
            if (requisition.wallet_id) finalWalletId = requisition.wallet_id;
        }
        void requisition;

        // 2. Fetch Lenco keys
        const { data: org } = await supabase
            .from('organizations')
            .select('lenco_subaccount_id, lenco_secret_key, payment_test_mode')
            .eq('id', organizationId)
            .single();

        const testMode = org?.payment_test_mode || false;
        const secretKey = org?.lenco_secret_key || process.env.LENCO_SECRET_KEY || undefined;
        const subaccountId = org?.lenco_subaccount_id || '';

        if (!testMode && (!subaccountId || !secretKey)) {
            if (!isResume) await supabase.from('requisitions').update({ status: 'AUTHORISED' }).eq('id', id);
            return res.status(400).json({ error: 'Organization is not properly configured for MoneyWise Wallet payouts.' });
        }

        // 3. Fetch all valid line items
        const { data: lineItems, error: itemsError } = await supabase
            .from('line_items')
            .select('*')
            .eq('requisition_id', id)
            .eq('is_valid', true);

        if (itemsError || !lineItems || lineItems.length === 0) {
            if (!isResume) await supabase.from('requisitions').update({ status: 'AUTHORISED' }).eq('id', id);
            return res.status(400).json({ error: 'No valid line items found to disburse' });
        }

        // Every payout already on record for this requisition, fetched once. Used both
        // for the balance check (only unpaid employees still need funding) and as the
        // per-employee idempotency guard inside the loop — a resumed batch must never
        // pay the same person twice.
        const { data: priorDisbursements } = await supabase
            .from('disbursements')
            .select('id, line_item_id, external_reference')
            .eq('requisition_id', id);
        const disbByLineItem = new Map<string, any>(
            (priorDisbursements || []).filter((d: any) => d.line_item_id).map((d: any) => [d.line_item_id, d])
        );

        const isEmployeeItem = (item: any) =>
            !item.description.toLowerCase().includes('withdrawal fee') &&
            !item.description.toLowerCase().includes('transaction charges');

        // Validate the selected wallet still covers everything left to pay
        if (finalWalletId) {
            const outstandingAmount = lineItems
                .filter((item: any) => isEmployeeItem(item) && !disbByLineItem.has(item.id))
                .reduce((sum: number, item: any) => {
                    const amt = Number(item.estimated_amount);
                    return sum + amt + LencoService.calculatePayoutFee(amt, item.payment_method || 'BANK');
                }, 0);

            const walletBalance = await cashbookService.getCurrentBalance(organizationId, 'MONEYWISE_WALLET', finalWalletId);
            if (walletBalance < outstandingAmount) {
                if (!isResume) await supabase.from('requisitions').update({ status: 'AUTHORISED' }).eq('id', id);
                return res.status(400).json({
                    error: `Insufficient wallet balance. This wallet has K${walletBalance.toFixed(2)} available, but the payroll payout requires K${outstandingAmount.toFixed(2)}.`
                });
            }
        }

        const successfulDisbursements: Array<{ item: any; amount: number; fee: number; reference: string }> = [];
        const failedDisbursements: Array<{ item: any; error: string }> = [];
        const deferredItems: any[] = [];

        // 4. Process each employee payout, inside a wall-clock budget.
        //
        // Each payout is one or two sequential Lenco HTTP calls (~0.8s), so a 33-employee
        // batch needs ~26s — more than the whole function is allowed to live. Stopping
        // cleanly BEFORE the ceiling lets us persist the ledger, answer the client
        // honestly ("18 of 33 paid, continuing"), and be called again for the rest.
        // Running past it meant the process was killed mid-write: the caller saw a
        // network error for money that had genuinely left (Twalumbu, 2026-07-30).
        const PAYOUT_DEADLINE = Date.now() + PAYOUT_BUDGET_MS;

        for (const item of lineItems) {
            // Skip withdrawal fee items if they already exist
            if (!isEmployeeItem(item)) {
                continue;
            }

            const amount = Number(item.estimated_amount);
            const fee = LencoService.calculatePayoutFee(amount, item.payment_method || 'BANK');
            const stableRef = `P-${id.slice(0, 8)}-${item.id.slice(0, 8)}`;

            // Check if disbursement already exists for this line item (idempotency check)
            const existingDisb = disbByLineItem.get(item.id);

            if (existingDisb) {
                console.log(`[Payroll Disbursal] Disbursement already exists for line item ${item.id}. skipping.`);
                successfulDisbursements.push({
                    item,
                    amount,
                    fee,
                    reference: existingDisb.external_reference || ''
                });
                continue;
            }

            // Out of time — hand the rest back to the next invocation rather than
            // starting a payout we may not live long enough to record.
            if (Date.now() > PAYOUT_DEADLINE) {
                deferredItems.push(item);
                continue;
            }

            try {
                let lencoReference = '';
                let lencoStatus: string | null = null;
                if (testMode) {
                    lencoReference = `SIM-${stableRef}`;
                    console.log(`[Payroll Test Mode] Simulating payout for employee ${item.employee_name} of K${amount}`);
                } else {
                    let statusCheck;
                    let payout;
                    let resolvedRef = stableRef;

                    for (let i = 0; i < 10; i++) {
                        resolvedRef = i === 0 ? stableRef : `${stableRef}-R${i}`;
                        statusCheck = await LencoService.getTransferStatus(resolvedRef, secretKey);

                        if (!statusCheck) break;
                        if (statusCheck.status !== 'failed') break;
                    }

                    if (statusCheck && statusCheck.status !== 'failed') {
                        lencoReference = resolvedRef;
                        lencoStatus = statusCheck.status || null;
                        console.log(`[Payroll Disbursal] Found existing transfer on Lenco for ${resolvedRef}, reusing.`);
                    } else {
                        // Initiate new payout using resolvedRef
                        if (item.payment_method === 'MOBILE_MONEY') {
                            const operator = LencoService.resolveMobileOperator(item.recipient_account || '');
                            if (!operator) throw new Error(`Invalid mobile operator for account ${item.recipient_account}`);

                            payout = await LencoService.createMobileMoneyPayout({
                                amount,
                                reference: resolvedRef,
                                phone: item.recipient_account || '',
                                operator,
                                narration: `Payroll for ${item.employee_name}`
                            }, subaccountId, secretKey);
                            lencoReference = payout.reference || resolvedRef;
                        } else if (item.payment_method === 'BANK') {
                            const bankId = await LencoService.findBankId(item.recipient_bank_code || '', secretKey);
                            payout = await LencoService.createBankPayout({
                                amount,
                                reference: resolvedRef,
                                accountNumber: item.recipient_account || '',
                                bankId,
                                narration: `Payroll for ${item.employee_name}`
                            }, subaccountId, secretKey);
                            lencoReference = payout.reference || resolvedRef;
                        } else if (item.payment_method === 'MONEYWISE_PAY') {
                            // Salary into the employee's MoneyWise personal account: a real Lenco on-us transfer, credited
                            // to them only once Lenco confirms it (see moneyWisePayService).
                            const mwRef = `MWPAY-${stableRef}`;
                            const { data: senderOrg } = await supabase.from('organizations').select('name').eq('id', organizationId).maybeSingle();
                            const transfer = await moneyWisePayService.sendOnUs({
                                senderOrgId: organizationId, recipientOrgId: String(item.recipient_account), amount,
                                requisitionId: id, reference: mwRef, narration: `Salary from ${(senderOrg as any)?.name || 'your employer'}`.slice(0, 60),
                            });
                            await moneyWisePayService.remember(transfer.reference, {
                                recipientOrgId: String(item.recipient_account), senderName: (senderOrg as any)?.name || 'your employer', amount, txnId: transfer.transactionId,
                            });
                            payout = { status: transfer.status, reference: transfer.reference };
                            lencoReference = transfer.reference;
                        } else {
                            throw new Error(`Unsupported payment method: ${item.payment_method}`);
                        }

                        if (payout.status === 'failed') {
                            throw new Error(payout.reasonForFailure || payout.message || 'Transfer rejected by Lenco');
                        }
                        lencoStatus = payout.status || null;
                    }
                }

                // Record individual disbursement for sub-item details, with the status
                // Lenco reported — 'pending' here is NOT the same as paid, and the
                // payroll Verify action re-checks it later.
                await recordPayrollDisbursement({
                    requisition_id: id,
                    line_item_id: item.id,
                    cashier_id,
                    organization_id: organizationId,
                    payment_method: item.payment_method,
                    total_prepared: amount,
                    recipient_account: item.recipient_account,
                    recipient_bank_code: item.recipient_bank_code,
                    recipient_account_name: item.verified_name || item.employee_name,
                    external_reference: lencoReference,
                    issued_at: new Date().toISOString()
                }, testMode ? null : lencoStatus);

                // Update line item actual amount
                await supabase
                    .from('line_items')
                    .update({ actual_amount: amount, updated_at: new Date().toISOString() })
                    .eq('id', item.id);

                // Salary paid into MoneyWise: the employee's inflow is booked as soon as Lenco has confirmed the transfer
                // (a still-pending one is credited by the status poller once it settles).
                if (item.payment_method === 'MONEYWISE_PAY' && !testMode && lencoStatus === 'successful') {
                    await moneyWisePayService.creditByReference(lencoReference).catch((e: any) =>
                        console.error(`[Payroll Disbursal] could not credit ${item.employee_name}'s MoneyWise account for ${lencoReference}:`, e.message));
                }

                successfulDisbursements.push({ item, amount, fee, reference: lencoReference });
            } catch (err: any) {
                // NEVER call a payout failed on the strength of our own error alone.
                // A timeout, a dropped connection or a 5xx from the gateway says nothing
                // about whether Lenco accepted the transfer — and telling a user their
                // staff were not paid when the money has actually left is the worst
                // possible lie: it invites a "try again" that pays everyone twice.
                // The client reference is deterministic, so ask Lenco who is right.
                let confirmed: any = null;
                if (!testMode) {
                    try {
                        confirmed = await LencoService.getTransferStatus(stableRef, secretKey);
                    } catch (verifyErr: any) {
                        console.error(`[Payroll Disbursal] Post-failure verification unavailable for ${stableRef}:`, verifyErr.message);
                    }
                }

                if (confirmed && confirmed.status !== 'failed') {
                    console.warn(`[Payroll Disbursal] ${item.employee_name}: local error "${err.message}" but Lenco reports ${confirmed.status} for ${stableRef} — recording as paid.`);
                    try {
                        await recordPayrollDisbursement({
                            requisition_id: id,
                            line_item_id: item.id,
                            cashier_id,
                            organization_id: organizationId,
                            payment_method: item.payment_method,
                            total_prepared: amount,
                            recipient_account: item.recipient_account,
                            recipient_bank_code: item.recipient_bank_code,
                            recipient_account_name: item.verified_name || item.employee_name,
                            external_reference: confirmed.reference || stableRef,
                            issued_at: new Date().toISOString()
                        }, confirmed.status || null);
                        await supabase
                            .from('line_items')
                            .update({ actual_amount: amount, updated_at: new Date().toISOString() })
                            .eq('id', item.id);
                        successfulDisbursements.push({ item, amount, fee, reference: confirmed.reference || stableRef });
                    } catch (recordErr: any) {
                        // Money left but we could not write it down. Surface it — the
                        // resume/verify path re-adopts it by its deterministic reference.
                        console.error(`[Payroll Disbursal] ${item.employee_name}: paid on Lenco (${stableRef}) but recording failed:`, recordErr.message);
                        failedDisbursements.push({ item, error: `Sent to Lenco but not recorded (${stableRef}) — use Verify with Lenco to record it.` });
                    }
                } else {
                    console.error(`[Payroll Disbursal Failed] Employee: ${item.employee_name}, Error:`, err);
                    failedDisbursements.push({ item, error: err.message || 'Payout failed' });
                }
            }
        }

        // If nothing has ever been paid on this requisition and everything we attempted
        // failed, release the lock so the batch can be retried from scratch.
        if (successfulDisbursements.length === 0 && failedDisbursements.length > 0) {
            await supabase.from('requisitions').update({ status: 'AUTHORISED' }).eq('id', id);
            return res.status(400).json({
                error: 'All payouts failed to process.',
                details: failedDisbursements.map(f => `${f.item.employee_name}: ${f.error}`).join(', ')
            });
        }

        // 5. Finalize Ledger & Transaction Fees based on ALL successful disbursements so far
        const { data: allDisbursements, error: allDisbError } = await supabase
            .from('disbursements')
            .select('total_prepared, payment_method, external_reference, recipient_account_name')
            .eq('requisition_id', id);

        if (allDisbError) {
            throw new Error(`Failed to fetch all disbursements: ${allDisbError.message}`);
        }

        const totalAmountPaid = allDisbursements.reduce((sum, d) => sum + Number(d.total_prepared), 0);
        const totalFees = allDisbursements.reduce((sum, d) => sum + LencoService.calculatePayoutFee(Number(d.total_prepared), d.payment_method || 'BANK'), 0);

        await writeMissingPayrollLedgerRows(id, organizationId, cashier_id);

        // Record or update single withdrawal fee line item if fees > 0
        const chargesAccountId = await cashbookService.getOrCreateTransactionChargesAccount(organizationId);
        const { data: existingFee } = await supabase
            .from('line_items')
            .select('id')
            .eq('requisition_id', id)
            .ilike('description', '%Withdrawal Fee%')
            .maybeSingle();

        if (existingFee) {
            await supabase
                .from('line_items')
                .update({
                    unit_price: totalFees,
                    estimated_amount: totalFees,
                    actual_amount: totalFees,
                    updated_at: new Date().toISOString()
                })
                .eq('id', existingFee.id);
        } else if (totalFees > 0) {
            await supabase.from('line_items').insert({
                requisition_id: id,
                description: `Withdrawal Fee (Payroll Batch)`,
                quantity: 1,
                unit_price: totalFees,
                estimated_amount: totalFees,
                actual_amount: totalFees,
                account_id: chargesAccountId
            });
        }

        // Update requisition totals
        const { data: employeeLineItems } = await supabase
            .from('line_items')
            .select('estimated_amount, actual_amount')
            .eq('requisition_id', id)
            .not('description', 'ilike', '%Withdrawal Fee%');

        const baseEstimatedTotal = employeeLineItems?.reduce((sum, li) => sum + Number(li.estimated_amount), 0) || 0;
        const baseActualTotal = employeeLineItems?.reduce((sum, li) => sum + Number(li.actual_amount || li.estimated_amount), 0) || 0;

        await supabase.from('requisitions').update({
            estimated_total: baseEstimatedTotal + totalFees,
            actual_total: baseActualTotal + totalFees,
            updated_at: new Date().toISOString()
        }).eq('id', id);

        // Employees still waiting: either we ran out of time, or their payout errored.
        // In BOTH cases money has already left for everyone else, so the requisition
        // stays RECEIVED — reverting it to AUTHORISED used to advertise a "retry" of a
        // batch that was mostly paid. Continuing is safe and idempotent: the resume
        // path only touches line items with no disbursement of their own.
        if (deferredItems.length > 0) {
            return res.json({
                message: `Paid ${successfulDisbursements.length} of ${successfulDisbursements.length + deferredItems.length + failedDisbursements.length} employees so far. Continuing with the rest.`,
                status: 'IN_PROGRESS',
                successfulCount: successfulDisbursements.length,
                failedCount: failedDisbursements.length,
                pendingCount: deferredItems.length,
                failedItems: failedDisbursements.map(f => ({ name: f.item.employee_name, error: f.error }))
            });
        }

        if (failedDisbursements.length > 0) {
            // Send notification message for partial success
            await RequisitionMessageService.createMessage({
                requisitionId: id,
                userId: cashier_id,
                content: `Payroll payout partially completed. Paid: ${successfulDisbursements.length} employees. Could not be paid: ${failedDisbursements.length} employees — only these remain outstanding and can be retried; nobody is paid twice.`,
                type: 'SYSTEM',
                metadata: {
                    stage: 'DISBURSAL_PARTIAL',
                    successfulCount: successfulDisbursements.length,
                    failedCount: failedDisbursements.length,
                    failedItems: failedDisbursements.map(f => ({ name: f.item.employee_name, error: f.error }))
                }
            });

            return res.json({
                message: `Paid ${successfulDisbursements.length} employees. ${failedDisbursements.length} could not be paid and remain outstanding.`,
                status: 'PARTIAL',
                successfulCount: successfulDisbursements.length,
                failedCount: failedDisbursements.length,
                pendingCount: 0,
                failedItems: failedDisbursements.map(f => ({ name: f.item.employee_name, error: f.error }))
            });
        } else {
            // All payouts succeeded! Send full success message
            await RequisitionMessageService.createMessage({
                requisitionId: id,
                userId: cashier_id,
                content: `Consolidated Payroll Disbursed successfully for ${successfulDisbursements.length} employees. Total amount: K${totalAmountPaid.toLocaleString(undefined, { minimumFractionDigits: 2 })}. Total transaction fees: K${totalFees.toLocaleString(undefined, { minimumFractionDigits: 2 })}.`,
                type: 'SYSTEM',
                metadata: { 
                    stage: 'DISBURSAL_SUCCESS', 
                    successfulCount: successfulDisbursements.length,
                    failedCount: failedDisbursements.length
                }
            });

            // Trigger AI Review which will automatically bypass and post deterministically
            await triggerAIReview(id, organizationId, cashier_id).catch(err => 
                console.error('[AI Review] Auto-trigger failed after payroll disbursal:', err)
            );

            return res.json({
                message: 'Payroll disbursed successfully',
                status: 'COMPLETE',
                successfulCount: successfulDisbursements.length,
                failedCount: failedDisbursements.length,
                pendingCount: 0
            });
        }

    } catch (error: any) {
        console.error('Error in disbursePayrollRequisition:', error);
        res.status(500).json({ error: 'Failed to process payroll batch disbursal', details: error.message });
    }
};

/**
 * POST /requisitions/:id/verify-payroll
 *
 * Ask Lenco — not our own records — what happened to every employee's payout, and
 * make MoneyWise agree with the answer.
 *
 * A `disbursements` row only ever meant "we asked Lenco to pay". This resolves each
 * employee to exactly one of:
 *   successful  Lenco settled the transfer.
 *   pending     Lenco accepted it but has not settled it. Money is committed; wait.
 *   failed      Lenco rejected it (or has no record of a payout we booked). The money
 *               never left, so the booking is REVERSED and the employee becomes
 *               outstanding again — "Resume payroll" then pays them under a fresh
 *               client reference (Lenco will not reuse a failed one).
 *   not_sent    Never attempted, and Lenco has no transfer for the reference.
 *   unknown     Lenco could not be reached / answered oddly. Nothing is changed.
 *
 * Safety rules, all deliberate:
 *   - Only an explicit Lenco `failed` / "Transfer was not found" reverses anything;
 *     an API error, timeout or 403 never does.
 *   - A ledger row the Lenco sync has already adopted (external_reference set) is tied
 *     to a real bank debit, so it is never deleted — it is flagged for review.
 *   - A transfer found on Lenco with no disbursement row (sent, then our write was
 *     lost) is re-recorded rather than left invisible or paid a second time.
 *   - Reversal only happens while the requisition is still RECEIVED/AUTHORISED; once
 *     it has moved on into accounting we report, but do not rewrite the ledger.
 */
export const verifyPayrollDisbursements = async (req: any, res: any): Promise<any> => {
    try {
        const { id } = req.params;
        const organizationId = req.user.organization_id;
        const cashierId = req.user.id;
        if (!organizationId) throw new Error('Missing organization context');

        const { data: requisition } = await supabase
            .from('requisitions')
            .select('id, status, wallet_id')
            .eq('id', id)
            .eq('type', 'PAYROLL')
            .eq('organization_id', organizationId)
            .maybeSingle();

        if (!requisition) {
            return res.status(404).json({ error: 'Payroll requisition not found.' });
        }

        const { data: org } = await supabase
            .from('organizations')
            .select('lenco_secret_key, payment_test_mode')
            .eq('id', organizationId)
            .single();

        if (org?.payment_test_mode) {
            return res.json({ simulated: true, message: 'Payment simulation is on — payouts are not sent to Lenco, so there is nothing to verify.', items: [], summary: {} });
        }

        const secretKey = org?.lenco_secret_key || process.env.LENCO_SECRET_KEY || undefined;

        const [{ data: lineItems }, { data: disbursements }] = await Promise.all([
            supabase.from('line_items').select('*').eq('requisition_id', id).eq('is_valid', true),
            supabase.from('disbursements').select('*').eq('requisition_id', id),
        ]);

        const employeeItems = (lineItems || []).filter((i: any) => {
            const d = (i.description || '').toLowerCase();
            return !d.includes('withdrawal fee') && !d.includes('transaction charges');
        });
        const disbByLineItem = new Map<string, any>((disbursements || []).filter((d: any) => d.line_item_id).map((d: any) => [d.line_item_id, d]));
        const canRelease = ['RECEIVED', 'AUTHORISED'].includes(requisition.status);

        type Lookup = { ok: true; transfer: any | null } | { ok: false; message: string };
        const lookup = async (ref: string): Promise<Lookup> => {
            try {
                return { ok: true, transfer: await LencoService.getTransferStatus(ref, secretKey) };
            } catch (e: any) {
                return { ok: false, message: e.message || 'Lenco lookup failed' };
            }
        };

        const verifyOne = async (item: any) => {
            const stableRef = `P-${id.slice(0, 8)}-${item.id.slice(0, 8)}`;
            const disb = disbByLineItem.get(item.id);
            const base = {
                lineItemId: item.id,
                name: item.employee_name || item.description,
                amount: Number(item.estimated_amount),
                reference: disb?.external_reference || stableRef,
                lencoStatus: 'unknown' as string,
                action: 'none' as string,
                reason: null as string | null,
            };

            if (disb) {
                const ref = disb.external_reference || stableRef;
                const r = await lookup(ref);
                if (!r.ok) return { ...base, reference: ref, reason: r.message };
                if (!r.transfer) {
                    return { ...base, reference: ref, lencoStatus: 'failed', reason: 'Lenco has no record of this transfer.' };
                }
                const st = r.transfer.status;
                if (st === 'successful') return { ...base, reference: ref, lencoStatus: 'successful' };
                if (st === 'failed') {
                    return { ...base, reference: ref, lencoStatus: 'failed', reason: r.transfer.reasonForFailure || r.transfer.message || 'Rejected by Lenco.' };
                }
                return { ...base, reference: ref, lencoStatus: 'pending' };
            }

            // No booking on our side. Lenco may still hold a transfer for it (sent, then
            // our write was lost) — walk the retry chain the disbursal loop would.
            let lastFailure: string | null = null;
            for (let i = 0; i < 6; i++) {
                const ref = i === 0 ? stableRef : `${stableRef}-R${i}`;
                const r = await lookup(ref);
                if (!r.ok) return { ...base, reference: ref, reason: r.message };
                if (!r.transfer) break;
                if (r.transfer.status !== 'failed') {
                    return { ...base, reference: ref, lencoStatus: r.transfer.status === 'successful' ? 'successful' : 'pending', action: 'adopt', transfer: r.transfer };
                }
                lastFailure = r.transfer.reasonForFailure || r.transfer.message || 'Rejected by Lenco.';
            }
            return { ...base, lencoStatus: 'not_sent', reason: lastFailure };
        };

        // Small worker pool: 30s function ceiling, ~0.4s per Lenco lookup.
        const results: any[] = new Array(employeeItems.length);
        let cursor = 0;
        await Promise.all(Array.from({ length: 6 }, async () => {
            while (cursor < employeeItems.length) {
                const idx = cursor++;
                results[idx] = await verifyOne(employeeItems[idx]);
            }
        }));

        let statusColumnsMissing = false;
        const touchedWallets = new Set<string>();

        for (const r of results) {
            const item = employeeItems.find((i: any) => i.id === r.lineItemId);
            const disb = disbByLineItem.get(r.lineItemId);

            // Sent on Lenco but never booked here: book it.
            if (r.action === 'adopt') {
                try {
                    await recordPayrollDisbursement({
                        requisition_id: id,
                        line_item_id: item.id,
                        cashier_id: cashierId,
                        organization_id: organizationId,
                        payment_method: item.payment_method,
                        total_prepared: r.amount,
                        recipient_account: item.recipient_account,
                        recipient_bank_code: item.recipient_bank_code,
                        recipient_account_name: item.verified_name || item.employee_name,
                        external_reference: r.reference,
                        issued_at: new Date().toISOString()
                    }, r.lencoStatus);
                    await supabase.from('line_items').update({ actual_amount: r.amount, updated_at: new Date().toISOString() }).eq('id', item.id);
                    r.action = 'recorded';
                } catch (e: any) {
                    r.action = 'none';
                    r.reason = `Found on Lenco but could not be recorded: ${e.message}`;
                }
                delete r.transfer;
                continue;
            }
            delete r.transfer;

            if (!disb || !['successful', 'pending', 'failed'].includes(r.lencoStatus)) continue;

            // Persist what Lenco said.
            const { error: stampErr } = await supabase.from('disbursements').update({
                lenco_status: r.lencoStatus,
                lenco_status_checked_at: new Date().toISOString(),
                failure_reason: r.lencoStatus === 'failed' ? r.reason : null,
            }).eq('id', disb.id);
            if (stampErr) statusColumnsMissing = true;

            if (r.lencoStatus !== 'failed') continue;

            // Failed on Lenco: the money never left. Reverse our booking.
            if (!canRelease) {
                r.action = 'needs_review';
                r.reason = `${r.reason} The requisition has moved past disbursal, so the ledger was not changed automatically.`;
                continue;
            }

            const { data: ledgerRow } = await supabase
                .from('cashbook_entries')
                .select('id, date, created_at, account_type, wallet_id, external_reference')
                .eq('requisition_id', id)
                .eq('entry_type', 'DISBURSEMENT')
                .eq('reference_number', r.reference)
                .maybeSingle();

            if (ledgerRow?.external_reference) {
                r.action = 'needs_review';
                r.reason = `${r.reason} Its ledger row is already matched to a bank debit, so it was left untouched — review it manually.`;
                continue;
            }

            if (ledgerRow) {
                await supabase.from('cashbook_entries').delete().eq('id', ledgerRow.id);
                await cashbookService.recalculateBalancesFrom(
                    organizationId, ledgerRow.date, ledgerRow.created_at,
                    ledgerRow.account_type || 'MONEYWISE_WALLET', ledgerRow.wallet_id || undefined
                );
                touchedWallets.add(ledgerRow.wallet_id || '');
            }
            await supabase.from('disbursements').delete().eq('id', disb.id);
            await supabase.from('line_items').update({ actual_amount: null, updated_at: new Date().toISOString() }).eq('id', item.id);
            r.action = 'released';
        }

        // Idempotent: books a ledger row for any confirmed/pending payout that lacks one.
        await writeMissingPayrollLedgerRows(id, organizationId, cashierId);

        const count = (pred: (r: any) => boolean) => results.filter(pred).length;
        const summary = {
            total: results.length,
            successful: count(r => r.lencoStatus === 'successful'),
            pending: count(r => r.lencoStatus === 'pending'),
            failed: count(r => r.lencoStatus === 'failed'),
            notSent: count(r => r.lencoStatus === 'not_sent'),
            unknown: count(r => r.lencoStatus === 'unknown'),
            released: count(r => r.action === 'released'),
            recorded: count(r => r.action === 'recorded'),
            needsReview: count(r => r.action === 'needs_review'),
        };
        // Everyone who still needs (re)sending: never sent, or failed and released.
        const retryable = count(r => r.lencoStatus === 'not_sent' || r.action === 'released');

        return res.json({
            requisitionId: id,
            checkedAt: new Date().toISOString(),
            summary,
            retryable,
            allConfirmed: summary.successful === summary.total,
            statusColumnsMissing,
            items: results,
        });
    } catch (error: any) {
        console.error('Error in verifyPayrollDisbursements:', error);
        return res.status(500).json({ error: 'Failed to verify payroll payouts', details: error.message });
    }
};

/**
 * Re-check payroll payouts Lenco last reported as `pending`, so a transfer that
 * settles (or is rejected) after the disbursal call is reflected without anyone
 * clicking Verify.
 *
 * Deliberately STATUS-ONLY. It never reverses a ledger row or releases a payout for a
 * re-run — that changes money bookkeeping, so it stays a human decision made from the
 * "Verify with Lenco" button, which shows the reason. A payout found failed here is
 * stamped `failed` and shows red in the UI until someone acts.
 *
 * Bounded: oldest-checked first, capped per run, so a backlog can't blow the 30s
 * function ceiling. Fails soft if the lenco_status columns are not migrated yet.
 */
async function refreshPendingPayrollPayouts(): Promise<{ checked: number; successful: number; failed: number; stillPending: number; errors: number }> {
    const summary = { checked: 0, successful: 0, failed: 0, stillPending: 0, errors: 0 };

    const { data: rows, error } = await supabase
        .from('disbursements')
        .select('id, organization_id, external_reference')
        .eq('lenco_status', 'pending')
        .not('external_reference', 'is', null)
        .order('lenco_status_checked_at', { ascending: true, nullsFirst: true })
        .limit(60);

    if (error) {
        console.warn('[Poll-Processing] Payroll payout sweep skipped:', error.message);
        return summary;
    }
    if (!rows || rows.length === 0) return summary;

    const keyByOrg = new Map<string, string | undefined>();
    const keyFor = async (orgId: string) => {
        if (!keyByOrg.has(orgId)) {
            const { data: org } = await supabase.from('organizations').select('lenco_secret_key').eq('id', orgId).single();
            keyByOrg.set(orgId, org?.lenco_secret_key || process.env.LENCO_SECRET_KEY || undefined);
        }
        return keyByOrg.get(orgId);
    };

    const work = rows.filter((r: any) => !String(r.external_reference).startsWith('SIM-'));
    let cursor = 0;
    await Promise.all(Array.from({ length: 5 }, async () => {
        while (cursor < work.length) {
            const row: any = work[cursor++];
            summary.checked++;
            try {
                const transfer = await LencoService.getTransferStatus(row.external_reference, await keyFor(row.organization_id));
                const checkedAt = new Date().toISOString();
                if (!transfer) {
                    // Lenco has no such transfer. Leave the booking for a human to reverse via Verify.
                    await supabase.from('disbursements').update({ lenco_status_checked_at: checkedAt }).eq('id', row.id);
                    summary.errors++;
                } else if (transfer.status === 'successful') {
                    await supabase.from('disbursements').update({ lenco_status: 'successful', lenco_status_checked_at: checkedAt, failure_reason: null }).eq('id', row.id);
                    summary.successful++;
                    if (String(row.external_reference || '').startsWith('MWPAY-')) {
                        await moneyWisePayService.creditByReference(row.external_reference).catch((e: any) =>
                            console.error(`[Poll-Processing] could not credit the recipient of ${row.external_reference}:`, e.message));
                    }
                } else if (transfer.status === 'failed') {
                    await supabase.from('disbursements').update({
                        lenco_status: 'failed',
                        lenco_status_checked_at: checkedAt,
                        failure_reason: transfer.reasonForFailure || transfer.message || 'Rejected by Lenco.'
                    }).eq('id', row.id);
                    summary.failed++;
                    console.warn(`[Poll-Processing] Payroll payout ${row.external_reference} FAILED at Lenco — awaiting manual Verify to release it.`);
                } else {
                    await supabase.from('disbursements').update({ lenco_status_checked_at: checkedAt }).eq('id', row.id);
                    summary.stillPending++;
                }
            } catch (err: any) {
                summary.errors++;
                console.error(`[Poll-Processing] Payroll payout ${row.external_reference} check failed:`, err.message);
            }
        }
    }));

    return summary;
}

/**
 * POST /requisitions/poll-processing  (internal, LENCO_SYNC_SECRET protected)
 *
 * Called by pg_cron every 5 minutes.  Finds every requisition that is stuck
 * in PROCESSING status and checks its Lenco transfer state so it can be
 * finalized (→ RECEIVED) or reverted (→ AUTHORISED) without relying on the
 * setTimeout-based deferred poller that dies when a serverless function ends.
 *
 * Also refreshes payroll payouts still `pending` at Lenco (status only — see
 * refreshPendingPayrollPayouts).
 */
export const pollProcessingDisbursements = async (req: any, res: any): Promise<any> => {
    const authHeader = req.headers['authorization'] || '';
    const secret = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;
    if (!secret || secret !== process.env.LENCO_SYNC_SECRET) {
        return res.status(401).json({ error: 'Unauthorized' });
    }

    try {
        // Independent of the PROCESSING sweep below, so it must run before its early return.
        const payroll = await refreshPendingPayrollPayouts().catch((e: any) => {
            console.error('[Poll-Processing] Payroll payout sweep failed:', e.message);
            return null;
        });

        // Find all requisitions stuck in PROCESSING that have a disbursement record
        const { data: pending, error: fetchErr } = await supabase
            .from('disbursements')
            .select('requisition_id, external_reference, organization_id, payment_method, requisitions!inner(status, organization_id)')
            .eq('requisitions.status', 'PROCESSING')
            .not('external_reference', 'is', null);

        if (fetchErr) throw fetchErr;
        if (!pending || pending.length === 0) {
            return res.json({ message: 'No PROCESSING requisitions found.', processed: 0, payroll });
        }

        console.log(`[Poll-Processing] Found ${pending.length} PROCESSING requisition(s). Checking Lenco...`);

        const results: any[] = [];

        for (const row of pending) {
            const reqId = row.requisition_id;
            const ref = row.external_reference;
            const orgId = (row.requisitions as any)?.organization_id || row.organization_id;

            try {
                // A Card Wallet payout lives at Lipila: ask Lipila, and never revert on "not found".
                if (lipila.isCardPayoutRef(ref)) {
                    if (!(await lipila.payoutCheckDue(ref))) { results.push({ requisitionId: reqId, action: 'waiting', provider: 'lipila' }); continue; }
                    const o = await settleCardPayout(ref);
                    if (o.state === 'successful' || o.state === 'failed') await lipila.forgetPayoutCheck(ref);
                    results.push({ requisitionId: reqId, action: o.state === 'successful' ? 'finalized' : o.state === 'failed' ? 'reverted' : 'skipped', provider: 'lipila', state: o.state });
                    continue;
                }

                const { data: org } = await supabase
                    .from('organizations')
                    .select('lenco_secret_key')
                    .eq('id', orgId)
                    .single();

                const secretKey = org?.lenco_secret_key || process.env.LENCO_SECRET_KEY;
                const statusCheck = await LencoService.getTransferStatus(ref, secretKey);

                if (!statusCheck) {
                    console.warn(`[Poll-Processing] Transfer ${ref} not found on Lenco for req ${reqId}. Reverting.`);
                    await revertDisbursementAndCleanup(reqId, orgId, row.payment_method, 'Lenco', 'not_found_on_provider');
                    results.push({ requisitionId: reqId, action: 'reverted', reason: 'not_found_on_lenco' });
                    continue;
                }

                if (statusCheck.status === 'successful') {
                    console.log(`[Poll-Processing] Transfer ${ref} confirmed SUCCESSFUL for req ${reqId}. Finalizing.`);
                    const actualFee = statusCheck.fee ? parseFloat(statusCheck.fee) : undefined;
                    const txAt = statusCheck.createdAt || statusCheck.date || undefined;
                    await cashbookService.finalizeWalletDisbursementLedger(reqId, actualFee, txAt);
                    await supabase
                        .from('requisitions')
                        .update({ status: 'RECEIVED', updated_at: new Date().toISOString() })
                        .eq('id', reqId)
                        .eq('status', 'PROCESSING');
                    await maybeAutoCategorizePersonalById(reqId);
                    results.push({ requisitionId: reqId, action: 'finalized', lencoStatus: 'successful' });
                    continue;
                }

                if (statusCheck.status === 'failed') {
                    const failReason = lencoFailureReason(statusCheck);
                    console.warn(`[Poll-Processing] Transfer ${ref} FAILED on Lenco for req ${reqId}. Reason: ${failReason}. Lenco response: ${JSON.stringify(statusCheck)}. Reverting.`);
                    await revertDisbursementAndCleanup(reqId, orgId, row.payment_method, 'Lenco', 'declined', failReason);
                    results.push({ requisitionId: reqId, action: 'reverted', reason: 'failed_on_lenco' });
                    continue;
                }

                // Still pending — leave it for the next poll cycle
                console.log(`[Poll-Processing] Transfer ${ref} still ${statusCheck.status} for req ${reqId}. Will check again.`);
                results.push({ requisitionId: reqId, action: 'skipped', lencoStatus: statusCheck.status });

            } catch (err: any) {
                console.error(`[Poll-Processing] Error processing req ${reqId}:`, err.message);
                results.push({ requisitionId: reqId, action: 'error', error: err.message });
            }
        }

        return res.json({
            message: `Processed ${pending.length} PROCESSING requisition(s).`,
            processed: pending.length,
            results,
            payroll,
        });

    } catch (error: any) {
        console.error('[Poll-Processing] Fatal error:', error);
        return res.status(500).json({ error: 'Poll failed', details: error.message });
    }
};
