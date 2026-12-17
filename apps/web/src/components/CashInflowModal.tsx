import React, { useState, useEffect } from 'react';
import { X, User, Phone, FileText, Wallet, ArrowDownToLine, CheckCircle, AlertCircle, Calendar, Loader2, Smartphone, CreditCard } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { cashbookService } from '../services/cashbook.service';
import { organizationService } from '../services/organization.service';
import { lencoService } from '../services/lenco.service';
import { DenominationInput } from './DenominationInput';
import { trackEvent, trackVerificationTimeout } from '../lib/analytics';

interface CashInflowModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSuccess: () => void;
    initialInflowType?: 'CASH' | 'WALLET';
    isReadOnlyType?: boolean;
    walletId?: string;
    walletName?: string;
}

const CashInflowModal: React.FC<CashInflowModalProps> = ({
    isOpen,
    onClose,
    onSuccess,
    initialInflowType = 'CASH',
    isReadOnlyType = false,
    walletId,
    walletName
}) => {
    const [personName, setPersonName] = useState('');
    const [purpose, setPurpose] = useState('');
    const [contactDetails, setContactDetails] = useState('');
    const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
    const [denominations, setDenominations] = useState<any[]>([
        { value: 500, count: 0 }, { value: 200, count: 0 }, { value: 100, count: 0 }, { value: 50, count: 0 }, { value: 20, count: 0 }, { value: 10, count: 0 }, { value: 5, count: 0 }, { value: 2, count: 0 }, { value: 1, count: 0 }, { value: 0.50, count: 0 }
    ]);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [inflowType, setInflowType] = useState<'CASH' | 'WALLET'>(initialInflowType);
    const [walletAmount, setWalletAmount] = useState<string>('');
    const [lencoSubaccountId, setLencoSubaccountId] = useState<string | null>(null);
    const [lencoPublicKey, setLencoPublicKey] = useState<string | null>(null);
    const [organizationId, setOrganizationId] = useState<string | null>(null);
    const [loadingOrg, setLoadingOrg] = useState(false);
    const [isVerifying, setIsVerifying] = useState(false);
    const [verificationStep, setVerificationStep] = useState<'IDLE' | 'STARTED' | 'POLLING' | 'SUCCESS' | 'FAILED'>('IDLE');
    const [verificationReason, setVerificationReason] = useState<string | null>(null);
    const [reconSummary, setReconSummary] = useState<any>(null);
    const [currentReference, setCurrentReference] = useState<string | null>(null);

    // Card deposit (Lipila): the money lands in the business's Card Wallet, not the Lenco wallet.
    const [walletMethod, setWalletMethod] = useState<'MOBILE' | 'CARD'>('MOBILE');
    const [cardAvailable, setCardAvailable] = useState(false);
    const [cardRef, setCardRef] = useState<string | null>(null);
    const [cardNote, setCardNote] = useState<string | null>(null);

    useEffect(() => {
        if (!isOpen || inflowType !== 'WALLET') return;
        let live = true;
        apiFetch('/lipila/settings').then((r) => r.ok ? r.json() : null).then((s) => { if (live) setCardAvailable(!!(s && s.available && s.enabled)); }).catch(() => { if (live) setCardAvailable(false); });
        return () => { live = false; };
    }, [isOpen, inflowType]);

    // After the card page is opened, ask for the result until it is decided.
    useEffect(() => {
        if (!cardRef) return;
        let stop = false;
        const tick = async () => {
            try {
                const r = await apiFetch(`/lipila/public/status/${encodeURIComponent(cardRef)}`);
                const d = await r.json().catch(() => null);
                if (stop) return;
                if (d?.verified) { setCardRef(null); setCardNote(null); setWalletAmount(''); onSuccess(); onClose(); return; }
                if (d?.status === 'failed') { setCardRef(null); setCardNote(null); setError(d.message || 'The card payment did not go through. Nothing was charged.'); return; }
            } catch { /* keep waiting */ }
        };
        const t = setInterval(tick, 3000);
        return () => { stop = true; clearInterval(t); };
    }, [cardRef]);

    const handleCardDeposit = async () => {
        const popup = window.open('about:blank', 'lipila_card', 'width=440,height=760');
        setIsSubmitting(true);
        setError(null);
        try {
            const r = await apiFetch('/lipila/deposit', { method: 'POST', body: JSON.stringify({ amount: Number(walletAmount), returnUrl: window.location.href }) });
            const d = await r.json().catch(() => ({}));
            if (!r.ok || !d.redirectUrl) throw new Error(d.error || 'Could not start the card deposit.');
            if (popup && !popup.closed) popup.location.href = d.redirectUrl; else window.location.href = d.redirectUrl;
            setCardNote('Finish the payment in the card window. This page updates by itself.');
            setCardRef(d.reference);
        } catch (e: any) {
            try { popup?.close(); } catch { /* already closed */ }
            setError(e?.message || 'Could not start the card deposit.');
        } finally {
            setIsSubmitting(false);
        }
    };

    useEffect(() => {
        if (isOpen) {
            loadOrganization();
            setInflowType(initialInflowType);
        }
    }, [isOpen, initialInflowType]);

    useEffect(() => {
        setCurrentReference(null);
    }, [walletAmount, purpose]);

    // The window stays mounted while closed, so a finished deposit is cleared here; otherwise it would open on "Deposit Confirmed"
    // again (and reuse the old payment reference). A deposit still being checked is left alone.
    useEffect(() => {
        if (isOpen || verificationStep === 'POLLING' || cardRef) return;
        if (verificationStep === 'SUCCESS') onSuccess();
        setIsVerifying(false);
        setVerificationStep('IDLE');
        setVerificationReason(null);
        setReconSummary(null);
        setCurrentReference(null);
        setWalletAmount('');
        setError(null);
        if (verificationStep !== 'IDLE') { setPurpose(''); setPersonName(''); }
    }, [isOpen, verificationStep, cardRef]);

    const loadOrganization = async () => {
        try {
            setLoadingOrg(true);
            const org = await organizationService.getOrganization();
            setLencoSubaccountId(org.lenco_subaccount_id || null);
            setLencoPublicKey(org.lenco_public_key || null);
            setOrganizationId(org.id || null);
        } catch (err) {
            console.error('Failed to load organization for wallet deposit:', err);
        } finally {
            setLoadingOrg(false);
        }
    };

    const totalAmount = denominations.reduce(
        (sum, d) => sum + d.value * d.count,
        0
    );

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        
        if (inflowType === 'WALLET') {
            handleWalletDeposit();
            return;
        }

        if (totalAmount <= 0) {
            setError('Please enter denominations to specify the amount.');
            return;
        }

        // No gateway reference for a cash entry — generate a client-side
        // correlation id purely to tie the started/succeeded/failed triad together.
        const clientCorrelationId = crypto.randomUUID();
        const inflowStartedAt = Date.now();
        trackEvent('wallet_deposit', 'cash_inflow', 'started', {
            workflow_id: clientCorrelationId,
            organization_id: organizationId || 'unknown',
            amount: totalAmount,
            purpose,
        });
        try {
            setIsSubmitting(true);
            setError(null);
            await cashbookService.logInflow({
                personName,
                purpose,
                contactDetails,
                date,
                amount: totalAmount,
                denominations
            });
            trackEvent('wallet_deposit', 'cash_inflow', 'succeeded', {
                workflow_id: clientCorrelationId,
                organization_id: organizationId || 'unknown',
                amount: totalAmount,
                purpose,
                duration_ms: Date.now() - inflowStartedAt,
            });
            onSuccess();
            onClose();
            // Reset form
            setPersonName('');
            setPurpose('');
            setContactDetails('');
            setDate(new Date().toISOString().split('T')[0]);
            setDenominations([
                { value: 500, count: 0 }, { value: 200, count: 0 }, { value: 100, count: 0 }, { value: 50, count: 0 }, { value: 20, count: 0 }, { value: 10, count: 0 }, { value: 5, count: 0 }, { value: 2, count: 0 }, { value: 1, count: 0 }, { value: 0.50, count: 0 }
            ]);
        } catch (err: any) {
            setError(err.response?.data?.error || 'Failed to log cash inflow');
            trackEvent('wallet_deposit', 'cash_inflow', 'failed', {
                workflow_id: clientCorrelationId,
                organization_id: organizationId || 'unknown',
                amount: totalAmount,
                error_code: err?.response?.status || 'UNKNOWN',
                error_message: err?.response?.data?.error || err.message,
                duration_ms: Date.now() - inflowStartedAt,
            });
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleWalletDeposit = async () => {
        if (!walletAmount || Number(walletAmount) <= 0) {
            setError('Please enter a valid deposit amount.');
            return;
        }
        if (walletMethod === 'CARD') { await handleCardDeposit(); return; }

        if (!lencoSubaccountId) {
            setError('This organization does not have a linked Lenco Wallet. Please configure it in Settings > General.');
            return;
        }

        const LencoPay: any = (window as any).LencoPay;
        if (!LencoPay) {
            setError('Lenco Payment SDK is not currently loaded. Please ensure you have the correct SDK URL configured in index.html or contact support.');
            return;
        }

        const targetNet = Number(walletAmount);
        // Previously grossed up by /0.99, assuming Lenco always deducts 1% on
        // collection. That stopped being true for direct deposits at some point
        // (confirmed via reconciliation 2026-08-15 — a clean cutover around
        // 2026-08-01 after which zero deposits had any fee swept) — grossing up on a
        // deduction that may not happen just overcharges the payer. Charge exactly
        // what the org asked for; the webhook now books whatever Lenco actually
        // confirms was received (see lenco.webhook.controller.ts), and any real fee
        // that does land gets caught and posted separately by the reconciliation
        // engine's self-healing pass (healMissingPlatformFees) — never guessed here.
        const payableGross = targetNet;
        const depositStartedAt = Date.now();

        let ref = currentReference;
        if (!ref) {
            ref = `DEP-${Date.now()}-${lencoSubaccountId}-${organizationId}`;
            setCurrentReference(ref);
            trackEvent('wallet_deposit', 'checkout', 'started', {
                workflow_id: ref,
                organization_id: organizationId || 'unknown',
                target_net: targetNet,
            });

            try {
                await cashbookService.logWalletDepositIntent(ref, purpose || 'Wallet Deposit', targetNet, walletId);
            } catch (err) {
                console.error('Failed to log deposit intent:', err);
            }
        }

        console.log('Initiating Lenco deposit', {
            targetNet: targetNet.toFixed(2),
            payableGross: payableGross.toFixed(2),
            reference: ref,
            accountId: lencoSubaccountId,
            email: 'customer@example.com'
        });
 
        LencoPay.getPaid({
            key: lencoPublicKey || 'pub-f3a595efda03948ae5dcd2effe073ef0aa2b333457a6c80d',
            amount: payableGross.toFixed(2), 
            currency: 'ZMW',
            reference: ref,
            accountId: lencoSubaccountId,
            email: 'customer@example.com',
            name: personName || 'MoneyWise User',
            description: purpose || 'Wallet Deposit',
            narration: purpose || 'Wallet Deposit',
            meta: {
                purpose: purpose || 'Wallet Deposit'
            },
            channels: ['card', 'mobile-money'],
            onSuccess: async (response: any) => {
                console.log('Payment window success reported', response);
                const transactionId = response.id || response.transactionId;
                setIsVerifying(true);
                setVerificationStep('POLLING');
                setError(null);
                
                // Poll for up to 15 times with 3-second intervals
                let attempts = 0;
                const maxAttempts = 15;
                
                const pollStatus = async () => {
                    attempts++;
                    try {
                        const result = await lencoService.verifyStatus(ref, transactionId, organizationId || undefined);
                        console.log(`[Lenco Verify] Frontend poll result (Attempt ${attempts}):`, result);

                        if (result.verified) {
                            setVerificationStep('SUCCESS');
                            console.log('Confirmed: Transaction has been logged in the cash ledger of the MoneyWise Wallet.');
                            trackEvent('wallet_deposit', 'checkout', 'succeeded', {
                                workflow_id: ref,
                                organization_id: organizationId || 'unknown',
                                target_net: targetNet,
                                duration_ms: Date.now() - depositStartedAt,
                            });

                            // Fetch reconciliation summary for added layer of confirmation
                            try {
                                if (organizationId) {
                                    const summary = await lencoService.getReconciliationSummary(organizationId);
                                    setReconSummary(summary);
                                }
                            } catch (err) {
                                console.warn('Failed to fetch recon summary:', err);
                            }

                            // We don't close immediately, we let the user see the success
                            return true;
                        } else {
                            // Still pending
                            setVerificationStep('POLLING');
                        }
                    } catch (err: any) {
                        console.error('Verification attempt failed:', err);
                        // We don't fail immediately, we keep polling unless it's a 4xx error that's terminal
                    }
                    
                    if (attempts < maxAttempts) {
                        setTimeout(pollStatus, 3000);
                    } else {
                        setVerificationStep('FAILED');
                        setVerificationReason('We confirmed the payment with Lenco, but it hasn\'t appeared in your ledger yet. This could be due to a delay in the banking network.');
                        setIsVerifying(false);
                        trackVerificationTimeout('wallet_deposit', {
                            workflow_id: ref,
                            organization_id: organizationId || 'unknown',
                            attempts,
                            duration_ms: Date.now() - depositStartedAt,
                        });
                    }
                    return false;
                };
                
                pollStatus();
            },
            onClose: () => {
                console.log('Payment window closed');
                // The modal stays open!
            }
        });
    };

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm transition-opacity animate-in fade-in duration-200">
            {/* Backdrop */}
            <div
                className="absolute inset-0"
                onClick={onClose}
            />

            {/* Modal Container */}
            <div className={`relative w-full ${inflowType === 'WALLET' ? 'max-w-md' : 'max-w-2xl'} bg-white rounded-3xl shadow-2xl border border-slate-100 overflow-hidden animate-in zoom-in-95 duration-200 flex flex-col max-h-[90vh]`}>
                {/* Header - Fixed */}
                <div className="p-6 border-b border-slate-50 flex justify-between items-center shrink-0 bg-slate-50/50">
                    <div className="flex items-center space-x-2.5">
                        <div className={`p-2.5 rounded-xl ${inflowType === 'WALLET' ? 'bg-blue-50 text-blue-600' : 'bg-emerald-50 text-emerald-600'}`}>
                            <ArrowDownToLine size={20} strokeWidth={2.5} />
                        </div>
                        <div>
                            <h2 className="text-base font-black text-slate-950 uppercase tracking-wider">
                                {inflowType === 'WALLET' ? 'Deposit to Wallet' : 'Log Cash Inflow'}
                            </h2>
                            <p className="text-xs font-semibold text-slate-400 mt-0.5">
                                {inflowType === 'WALLET' ? (walletName || 'Add funds via card or mobile money') : 'Record funds coming into the ledger'}
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-all"
                    >
                        <X size={20} />
                    </button>
                </div>

                {!isReadOnlyType && (
                    <div className="flex bg-slate-50 p-1.5 m-4 rounded-2xl shrink-0">
                        <button
                            type="button"
                            onClick={() => setInflowType('CASH')}
                            className={`flex-1 py-2.5 text-xs font-black uppercase tracking-wider rounded-xl transition-all ${inflowType === 'CASH' ? 'bg-white text-emerald-600 shadow-sm' : 'text-slate-400 hover:text-slate-600'}`}
                        >
                            Cash Inflow
                        </button>
                        <button
                            type="button"
                            onClick={() => setInflowType('WALLET')}
                            className={`flex-1 py-2.5 text-xs font-black uppercase tracking-wider rounded-xl transition-all ${inflowType === 'WALLET' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-400 hover:text-slate-600'}`}
                        >
                            Deposit to Wallet
                        </button>
                    </div>
                )}

                <form onSubmit={handleSubmit} className="flex flex-col overflow-hidden">
                    {/* Scrollable Content */}
                    <div className={inflowType === 'WALLET' ? "p-6 overflow-y-auto custom-scrollbar" : "p-8 overflow-y-auto custom-scrollbar"}>
                        {loadingOrg ? (
                            <div className="py-20 flex flex-col items-center justify-center space-y-4">
                                <Loader2 className={`h-10 w-10 animate-spin ${inflowType === 'WALLET' ? 'text-[#0B57D0]' : 'text-[#0B57D0]'}`} />
                                <p className="text-gray-500 font-bold">Synchronizing with Lenco Wallet...</p>
                            </div>
                        ) : isVerifying ? (
                            <div className="py-20 flex flex-col items-center justify-center space-y-6 text-center">
                                {verificationStep === 'POLLING' ? (
                                    <>
                                        <div className="relative">
                                            <div className="h-20 w-20 border-4 border-[#0B57D0] border-t-[#0B57D0] rounded-full animate-spin" />
                                            <Wallet className="h-8 w-8 text-blue-600 absolute inset-0 m-auto animate-pulse" />
                                        </div>
                                        <div>
                                            <h3 className="text-xl font-bold text-gray-900">Verifying Transaction...</h3>
                                            <p className="text-gray-500 mt-2 max-w-xs mx-auto">We're confirming your deposit with Lenco. This usually takes just a few seconds.</p>
                                        </div>
                                    </>
                                ) : verificationStep === 'SUCCESS' ? (
                                    <>
                                        <div className="h-24 w-24 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center animate-in zoom-in duration-500">
                                            <CheckCircle className="h-14 w-14" />
                                        </div>
                                        <div>
                                            <h3 className="text-2xl font-black text-emerald-600">Deposit Confirmed!</h3>
                                            <p className="text-gray-500 mt-2">Your wallet balance has been updated successfully.</p>
                                            
                                            {reconSummary && (
                                                <div className="mt-4 p-4 bg-emerald-50 rounded-2xl border border-emerald-100 flex flex-col items-center">
                                                    <span className="text-[10px] uppercase font-bold text-emerald-600 tracking-wider">Account Reconciled</span>
                                                    <div className="flex items-center space-x-3 mt-1">
                                                        <div className="text-center">
                                                            <p className="text-[10px] text-gray-400 font-bold uppercase">Lenco Balance</p>
                                                            <p className="font-black text-emerald-700">K {reconSummary.externalBalance.toLocaleString()}</p>
                                                        </div>
                                                        <div className="h-8 w-[1px] bg-emerald-200" />
                                                        <div className="text-center">
                                                            <p className="text-[10px] text-gray-400 font-bold uppercase">MoneyWise Ledger</p>
                                                            <p className="font-black text-emerald-700">K {reconSummary.internalBalance.toLocaleString()}</p>
                                                        </div>
                                                    </div>
                                                    {reconSummary.isReconciled && (
                                                        <div className="mt-2 flex items-center text-[10px] font-black text-emerald-600 bg-white px-3 py-1 rounded-full shadow-sm">
                                                            <CheckCircle className="h-3 w-3 mr-1" />
                                                            BALANCES MATCH
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                        <button
                                            type="button"
                                            onClick={onClose}
                                            className="px-10 py-4 bg-[#0B57D0] text-white rounded-2xl font-black shadow-xl shadow-[#0B57D0]/20 hover:bg-[#0842A0] transition-all hover:scale-105 active:scale-95 mt-4"
                                        >
                                            Finish
                                        </button>
                                    </>
                                ) : verificationStep === 'FAILED' ? (
                                    <>
                                        <div className="h-24 w-24 bg-red-100 text-red-600 rounded-full flex items-center justify-center animate-in zoom-in duration-500">
                                            <X className="h-14 w-14" />
                                        </div>
                                        <div className="px-10">
                                            <h3 className="text-2xl font-black text-red-600">Verification Delayed</h3>
                                            <p className="text-gray-500 mt-2 text-sm leading-relaxed">
                                                {verificationReason || "We're having trouble confirming the transaction automatically."}
                                            </p>
                                            <div className="mt-4 p-4 bg-gray-50 rounded-2xl text-[10px] font-mono text-gray-400 text-left">
                                                Ref: {currentReference}
                                            </div>
                                        </div>
                                        <div className="flex space-x-3 mt-4">
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setVerificationStep('IDLE');
                                                    setIsVerifying(false);
                                                }}
                                                className="px-8 py-4 bg-white border-2 border-gray-100 text-gray-600 rounded-2xl font-bold hover:bg-gray-50 transition-all"
                                            >
                                                Try Again
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    onSuccess();
                                                    onClose();
                                                }}
                                                className="px-8 py-4 bg-[#0B57D0] text-white rounded-2xl font-black hover:bg-[#0B57D0] transition-all"
                                            >
                                                Close & Check Later
                                            </button>
                                        </div>
                                    </>
                                ) : null}
                            </div>
                        ) : (
                            <>
                                {error && (
                                    <div className="mb-6 p-4 bg-red-50 border border-red-100 rounded-2xl flex items-center text-red-700 text-sm animate-in shake-1">
                                        <AlertCircle className="h-5 w-5 mr-3 flex-shrink-0" />
                                        {error}
                                    </div>
                                )}

                                {inflowType === 'WALLET' ? (
                                    <div className="space-y-5">
                                        <div>
                                            <label className="block text-xs font-black text-slate-400 uppercase tracking-wider mb-2 px-1">
                                                Depositor Name
                                            </label>
                                            <div className="relative group">
                                                <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-slate-400 group-focus-within:text-blue-600 transition-colors">
                                                    <User size={18} />
                                                </div>
                                                <input
                                                    type="text"
                                                    required
                                                    value={personName}
                                                    onChange={(e) => setPersonName(e.target.value)}
                                                    className="w-full pl-11 pr-4 py-3.5 bg-slate-50/70 border border-slate-100 rounded-2xl focus:border-blue-500 focus:bg-white outline-none transition-all placeholder:text-slate-400 font-semibold text-slate-900"
                                                />
                                            </div>
                                        </div>

                                        <div>
                                            <label className="block text-xs font-black text-slate-400 uppercase tracking-wider mb-2 px-1">
                                                Purpose
                                            </label>
                                            <div className="relative group overflow-hidden">
                                                <div className="absolute top-4 left-0 pl-4 flex items-start pointer-events-none text-slate-400 group-focus-within:text-blue-600 transition-colors">
                                                    <FileText size={18} />
                                                </div>
                                                <textarea
                                                    required
                                                    value={purpose}
                                                    onChange={(e) => setPurpose(e.target.value)}
                                                    rows={2}
                                                    className="w-full pl-11 pr-4 py-3.5 bg-slate-50/70 border border-slate-100 rounded-2xl focus:border-blue-500 focus:bg-white outline-none transition-all placeholder:text-slate-400 resize-none font-semibold text-slate-900"
                                                />
                                            </div>
                                        </div>

                                        {cardAvailable && (
                                            <div className="p-0.5 bg-slate-100 rounded-full flex items-center">
                                                <button type="button" onClick={() => { setWalletMethod('MOBILE'); setError(null); }} className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-full text-xs font-bold transition-all ${walletMethod === 'MOBILE' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}><Smartphone size={15} /> Mobile Money</button>
                                                <button type="button" onClick={() => { setWalletMethod('CARD'); setError(null); }} className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-full text-xs font-bold transition-all ${walletMethod === 'CARD' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}><CreditCard size={15} /> Card</button>
                                            </div>
                                        )}
                                        {walletMethod === 'CARD' && (
                                            <p className="text-[11px] text-slate-500 bg-blue-50 border border-blue-100 rounded-xl px-3 py-2">Card deposits go to your <strong>Card Wallet</strong>, not the Lenco wallet.</p>
                                        )}
                                        {cardNote && (
                                            <div className="flex items-center gap-3 text-sm font-semibold text-slate-700 bg-slate-50 border border-slate-100 rounded-xl px-3 py-3"><Loader2 size={16} className="animate-spin text-[#0B57D0]" />{cardNote}</div>
                                        )}
                                        <div className="rounded-2xl p-5 border border-slate-100">
                                            <label className="block text-xs font-black text-slate-400 uppercase tracking-wider mb-3">
                                                Amount to Deposit (K)
                                            </label>
                                            <div className="relative group">
                                                <div className="absolute inset-y-0 left-0 pl-5 flex items-center pointer-events-none text-blue-600 font-black text-xl">
                                                    K
                                                </div>
                                                <input
                                                    type="number"
                                                    value={walletAmount}
                                                    onChange={(e) => setWalletAmount(e.target.value)}
                                                    placeholder="0.00"
                                                    className="w-full pl-11 pr-5 py-4 bg-white border border-slate-100 rounded-2xl focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 outline-none transition-all text-2xl font-black text-slate-950 placeholder:text-slate-300"
                                                />
                                            </div>
                                            <div className="mt-3 space-y-2">
                                                <div className="flex justify-between items-center bg-slate-50/70 p-3.5 rounded-xl text-sm">
                                                    <span className="text-slate-500 font-semibold">{walletMethod === 'CARD' ? 'Card fee (4%)' : 'Transaction Fee (1%)'}</span>
                                                    <span className="text-blue-600 font-bold">+ K {((Number(walletAmount) / (walletMethod === 'CARD' ? 0.96 : 0.99) - Number(walletAmount)) || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                                </div>
                                                <p className="text-[10px] text-slate-400 italic px-1">
                                                    You'll be redirected to the secure Lenco payment gateway to pay the total of <strong>K {((Number(walletAmount) / 0.99) || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong> via Card or Mobile Money.
                                                </p>
                                            </div>
                                        </div>
                                    </div>
                                ) : (
                                <div className="space-y-6 mb-2">
                                    {/* Source Details & Purpose */}
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                        <div className="space-y-4">
                                            <label className="block text-xs font-bold text-gray-500 uppercase tracking-widest mb-2 px-1">
                                                Source Details
                                            </label>
                                            <div className="space-y-3">
                                                <div className="relative group">
                                                    <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-gray-400 group-focus-within:text-emerald-500 transition-colors">
                                                        <User size={18} />
                                                    </div>
                                                    <input
                                                        type="text"
                                                        required
                                                        value={personName}
                                                        onChange={(e) => setPersonName(e.target.value)}
                                                        placeholder="Depositor Name"
                                                        className="w-full pl-11 pr-4 py-3 bg-gray-50 border-2 border-gray-100 rounded-2xl focus:border-emerald-500 focus:bg-white outline-none transition-all placeholder:text-gray-400"
                                                    />
                                                </div>
                                                <div className="relative group">
                                                    <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-gray-400 group-focus-within:text-emerald-500 transition-colors">
                                                        <Calendar size={18} />
                                                    </div>
                                                    <input
                                                        type="date"
                                                        required
                                                        value={date}
                                                        onChange={(e) => setDate(e.target.value)}
                                                        className="w-full pl-11 pr-4 py-3 bg-gray-50 border-2 border-gray-100 rounded-2xl focus:border-emerald-500 focus:bg-white outline-none transition-all"
                                                    />
                                                </div>
                                                <div className="relative group">
                                                    <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-gray-400 group-focus-within:text-emerald-500 transition-colors">
                                                        <Phone size={18} />
                                                    </div>
                                                    <input
                                                        type="text"
                                                        value={contactDetails}
                                                        onChange={(e) => setContactDetails(e.target.value)}
                                                        placeholder="Contact Details (Optional)"
                                                        className="w-full pl-11 pr-4 py-3 bg-gray-50 border-2 border-gray-100 rounded-2xl focus:border-emerald-500 focus:bg-white outline-none transition-all placeholder:text-gray-400"
                                                    />
                                                </div>
                                            </div>
                                        </div>

                                        <div>
                                            <label className="block text-xs font-bold text-gray-500 uppercase tracking-widest mb-2 px-1">
                                                Purpose
                                            </label>
                                            <div className="relative group overflow-hidden">
                                                <div className="absolute top-4 left-0 pl-4 flex items-start pointer-events-none text-gray-400 group-focus-within:text-emerald-500 transition-colors">
                                                    <FileText size={18} />
                                                </div>
                                                <textarea
                                                    required
                                                    value={purpose}
                                                    onChange={(e) => setPurpose(e.target.value)}
                                                    placeholder="Reason for inflow..."
                                                    rows={3}
                                                    className="w-full pl-11 pr-4 py-3 bg-gray-50 border-2 border-gray-100 rounded-2xl focus:border-emerald-500 focus:bg-white outline-none transition-all placeholder:text-gray-400 resize-none h-[142px]"
                                                />
                                            </div>
                                        </div>
                                    </div>

                                    <div className="bg-gray-50/50 rounded-3xl p-6 border-2 border-gray-100">
                                        <label className="block text-xs font-bold text-gray-500 uppercase tracking-widest mb-4">
                                            Cash Denominations
                                        </label>
                                        <DenominationInput
                                            denominations={denominations}
                                            onChange={setDenominations}
                                        />
                                    </div>
                                </div>
                                )}
                            </>
                        )}
                    </div>

                    {/* Footer Actions - Fixed (Hidden on Success) */}
                    {verificationStep !== 'SUCCESS' && (
                        <div className={`${inflowType === 'WALLET' ? 'px-6 py-5' : 'px-8 py-6'} border-t border-slate-50 flex items-center justify-between shrink-0 bg-white`}>
                            <div className="flex flex-col">
                                <span className="text-slate-400 text-[10px] font-black uppercase tracking-wider">Total {inflowType === 'CASH' ? 'Inflow' : 'Deposit'} Amount</span>
                                <span className="text-2xl font-black text-slate-950">
                                    K {(inflowType === 'CASH' ? totalAmount : (Number(walletAmount) / (walletMethod === 'CARD' ? 0.96 : 0.99)) || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                </span>
                            </div>
                            <div className="flex space-x-2">
                                {inflowType === 'CASH' && (
                                    <button
                                        type="button"
                                        onClick={onClose}
                                        className="px-5 py-3 text-slate-500 text-xs font-black uppercase tracking-wider hover:bg-slate-100 rounded-2xl transition-colors"
                                    >
                                        Cancel
                                    </button>
                                )}
                                {inflowType === 'CASH' ? (
                                    <button
                                        type="submit"
                                        disabled={isSubmitting || totalAmount <= 0 || loadingOrg}
                                        className="flex items-center px-7 py-3 bg-slate-950 text-white text-xs font-black uppercase tracking-wider rounded-2xl shadow-md shadow-slate-950/10 hover:bg-[#0B57D0] disabled:opacity-50 disabled:shadow-none transition-all active:scale-95"
                                    >
                                        {isSubmitting ? (
                                            <div className="h-4 w-4 border-2 border-white/30 border-t-white rounded-full animate-spin mr-2" />
                                        ) : (
                                            <CheckCircle size={16} className="mr-2" />
                                        )}
                                        Submit Inflow
                                    </button>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={handleWalletDeposit}
                                        disabled={Number(walletAmount) <= 0 || loadingOrg || isSubmitting || !!cardRef}
                                        className="flex items-center px-7 py-3 bg-slate-950 text-white text-xs font-black uppercase tracking-wider rounded-2xl shadow-md shadow-slate-950/10 hover:bg-[#0B57D0] disabled:opacity-50 disabled:shadow-none transition-all active:scale-95"
                                    >
                                        <ArrowDownToLine size={16} className="mr-2" />
                                        Deposit
                                    </button>
                                )}
                            </div>
                        </div>
                    )}
                </form>
            </div>
        </div>
    );
};

export default CashInflowModal;
