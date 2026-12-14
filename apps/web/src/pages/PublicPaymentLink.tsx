import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useParams } from 'react-router-dom';
import axios from 'axios';
import posthog from '../lib/posthog';
import { SaveReceiptCard } from '../components/SaveReceiptCard';
import { trackEvent, trackVerificationTimeout } from '../lib/analytics';
import {
    Loader2,
    AlertCircle,
    RefreshCw,
    Building2,
    Smartphone,
    CreditCard,
    ArrowLeft,
    XCircle,
    BadgeCheck,
    Check,
    Wallet,
    ClipboardList,
    ChevronDown,
} from 'lucide-react';
import jsPDF from 'jspdf';
import { calculatePlatformFee } from 'shared';
import { CheckoutErrorInfo, diagnoseCheckoutError } from '../utils/checkoutError';
import { PaymentWaitingScreen, PaymentPhase } from '../components/PaymentWaitingScreen';
import { isValidZambiaMobile, normalizeZambiaPhone } from '../lib/zambiaPhone';
import { buildReturnUrl } from '../lib/returnToMerchant';
import { StoreMoneyWisePay } from '../components/StoreMoneyWisePay';
import { savePendingPayment, loadPendingPayment, clearPendingPayment, initiateMobileMoneyCollection } from '../lib/paymentRecovery';

const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:3000').replace(/\/$/, '');

// Detect the Zambian mobile money operator from a phone prefix.
// Mirrors LencoService.resolveMobileOperator on the API.
function detectOperator(phone: string): 'airtel' | 'mtn' | 'zamtel' | null {
    const clean = (phone || '').replace(/[^0-9]/g, '');
    const normalized = clean.startsWith('260') ? '0' + clean.slice(3) : clean;
    if (normalized.startsWith('097') || normalized.startsWith('077')) return 'airtel';
    if (normalized.startsWith('096') || normalized.startsWith('076')) return 'mtn';
    if (normalized.startsWith('095') || normalized.startsWith('075')) return 'zamtel';
    return null;
}

const OPERATOR_COLORS: Record<string, string> = {
    airtel: 'text-red-500',
    mtn: 'text-amber-500',
    zamtel: 'text-emerald-500',
};

// Latency threshold (measured from the account-name lookup, which shares the
// customer's current network path) above which the waiting screen warns that
// confirmation may take longer than usual.
const SLOW_LATENCY_MS = 1200;

interface LinkProduct {
    id: string;
    name: string;
    description?: string;
    image_url?: string | null;
    product_type?: string;
}

interface LinkItem {
    product_id: string;
    name: string;
    image_url?: string | null;
    quantity: number;
    unit_price: number;
    check_in?: string;
    check_out?: string;
}

interface LinkContext {
    status: 'ACTIVE' | 'PAID' | 'CANCELLED';
    organization: { id: string; name: string; logo_url: string | null };
    wallet: {
        id: string;
        lenco_subaccount_id: string | null;
        lenco_public_key: string | null;
        payment_test_mode: boolean;
    };
    product: LinkProduct;
    /** Multi-item invoice links carry the basket here; single-product links use `product`. */
    items?: LinkItem[] | null;
    customer_name: string;
    customer_phone: string;
    amount: number;
    /** Set when the business priced this in US dollars: the kwacha `amount` is that price at today's rate. */
    usd_price?: number | null;
    usd_rate?: number | null;
    collections_api_enabled?: boolean;
    card_enabled?: boolean;
    /** Set by an integrating app; the payer is offered a way back once the payment is confirmed. */
    link_id?: string;
    redirect_url?: string | null;
}

const RETURN_SECONDS = 5;

/** "Back to the merchant" after a confirmed payment: a button plus an automatic redirect after a few seconds. */
const ReturnToMerchant: React.FC<{ href: string; merchant: string }> = ({ href, merchant }) => {
    const [left, setLeft] = useState(RETURN_SECONDS);
    const [stopped, setStopped] = useState(false);
    useEffect(() => {
        if (stopped) return;
        if (left <= 0) { window.location.assign(href); return; }
        const t = setTimeout(() => setLeft(l => l - 1), 1000);
        return () => clearTimeout(t);
    }, [left, stopped, href]);
    return (
        <div data-testid="return-to-merchant" className="fixed inset-x-0 bottom-0 z-50 bg-white border-t border-slate-200 shadow-[0_-8px_24px_rgba(0,0,0,0.08)] px-5 py-4 flex flex-col items-center gap-2">
            <a href={href} className="w-full max-w-md text-center bg-[#0B57D0] text-white font-bold text-sm rounded-2xl py-3">Back to {merchant}</a>
            {stopped
                ? <span className="text-[11px] text-slate-400">Automatic return cancelled.</span>
                : <button type="button" onClick={() => setStopped(true)} className="text-[11px] text-slate-500 underline">Returning in {left}s — stay here</button>}
        </div>
    );
};

export const PublicPaymentLink: React.FC<{ tokenOverride?: string }> = ({ tokenOverride }) => {
    const { token: routeToken } = useParams<{ token: string }>();
    const token = tokenOverride ?? routeToken;

    const [step, setStep] = useState<'LOADING' | 'READY' | 'CHECKOUT' | 'INACTIVE' | 'VERIFYING' | 'SUCCESS' | 'ERROR'>('LOADING');
    const [ctx, setCtx] = useState<LinkContext | null>(null);
    const [error, setError] = useState<string | null>(null);
    // Structured, actionable diagnosis for the full-screen ERROR step (load failures).
    const [errorInfo, setErrorInfo] = useState<CheckoutErrorInfo | null>(null);
    const [verificationStep, setVerificationStep] = useState<'POLLING' | 'FAILED'>('POLLING');
    const [verificationReason, setVerificationReason] = useState('');
    const [receiptNumber, setReceiptNumber] = useState<string | null>(null);
    const [currentReference, setCurrentReference] = useState('');

    // Own-UX checkout (Collections API). Gated by ctx.collections_api_enabled — when
    // off, the READY step keeps the LencoPay widget button unchanged.
    const [checkoutMethod, setCheckoutMethod] = useState<'mobile-money' | 'card' | 'moneywise'>('mobile-money');
    const [phone, setPhone] = useState('');
    const [resolvedAccountName, setResolvedAccountName] = useState('');
    const [resolvingAccountName, setResolvingAccountName] = useState(false);
    const [resolveFailed, setResolveFailed] = useState(false);
    const [submitting, setSubmitting] = useState(false);

    // Distinguishes the "approve on your phone" wait from the post-approval ledger sync.
    const [awaitingApproval, setAwaitingApproval] = useState(false);
    // Own-UX payment lifecycle phase (null = not on the premium screen, e.g. widget path).
    const [paymentPhase, setPaymentPhase] = useState<PaymentPhase | null>(null);
    const [failureIsDeclined, setFailureIsDeclined] = useState(false);
    const [elapsedSeconds, setElapsedSeconds] = useState(0);
    const [networkLatencyMs, setNetworkLatencyMs] = useState<number | null>(null);
    const [cancelling, setCancelling] = useState(false);
    // "Check payment status" re-query state (failed / cancelled screens).
    const [rechecking, setRechecking] = useState(false);
    const [recheckNote, setRecheckNote] = useState<string | null>(null);
    // On resume-after-reload the amount comes from the persisted payment.
    const [resumedPayment, setResumedPayment] = useState<{ amount: number; phone: string } | null>(null);
    // Flipped on Cancel so an in-flight poll loop stops recursing instead of racing
    // a fresh attempt (each retry uses a brand-new setTimeout chain).
    const pollCancelledRef = useRef(false);
    // Lenco widget transaction id, so "Check payment status" can verify a widget payment too.
    const widgetTransactionIdRef = useRef<string | null>(null);
    // Set once we've resumed an in-flight payment on load, so a second loadContext
    // run (StrictMode double-invoke, or an ERROR-screen retry) can't clobber it.
    const resumedRef = useRef(false);
    // Set if the tab goes hidden (screen lock, app switch) while the context
    // fetch is in flight — the single biggest cause of a false "timed out" on
    // mobile, since the request keeps running in the background but the payer
    // sees an interrupted page. See diagnoseCheckoutError's PL-BACKGROUNDED.
    const wasBackgroundedDuringFetchRef = useRef(false);

    // Re-runnable from the ERROR screen's Try Again.
    const loadContext = useCallback(async () => {
        setErrorInfo(null);
        setStep('LOADING');

        if (!token) {
            setErrorInfo({
                code: 'PL-INCOMPLETE-OTL',
                title: 'Incomplete link',
                message: 'This payment link looks incomplete, so the checkout can’t open.',
                tips: ['Make sure the entire link was copied, then try again.', 'Ask the business to resend the link.'],
                retry: false,
            });
            setStep('ERROR');
            return;
        }
        const startFetchTime = performance.now();
        console.log(`[Diagnostic] Starting public payment link context fetch for token ${token} at ${new Date().toISOString()}`);
        posthog.capture('payment_link_opened', { link_token: token, link_type: 'payment_link' });

        wasBackgroundedDuringFetchRef.current = false;
        const onVisibilityChange = () => {
            if (document.hidden) wasBackgroundedDuringFetchRef.current = true;
        };
        document.addEventListener('visibilitychange', onVisibilityChange);

        try {
            // 45s, not 30s: the API's Vercel function has a 30s maxDuration (see
            // apps/api/vercel.json), so a client timeout equal to that races the
            // server's own hard kill — whichever fires first, the user sees
            // "Connection timed out" even on requests that would've completed.
            // Giving the client real margin means the server error (if any) wins.
            const res = await axios.get<LinkContext>(`${API_URL}/lenco/public-payment-link/${token}`, { timeout: 45000 });
            const duration = Math.round(performance.now() - startFetchTime);
            console.log(`[Diagnostic] Successfully fetched payment link context in ${duration}ms`);
            posthog.capture('payment_link_loaded', { link_token: token, link_type: 'payment_link', duration_ms: duration });
            setCtx(res.data);
            // Pre-fill only a complete number — a truncated one saved on the invoice
            // would just fail verification; let the payer type their own instead.
            setPhone(isValidZambiaMobile(res.data.customer_phone) ? normalizeZambiaPhone(res.data.customer_phone) : '');

            if (res.data.status !== 'ACTIVE') {
                setStep('INACTIVE');
                return;
            }
            if (!res.data.wallet.lenco_subaccount_id) {
                setErrorInfo({
                    code: 'PL-NO-PROVIDER-OTL',
                    title: 'Payments not set up yet',
                    message: 'This business hasn’t finished connecting their payment provider, so checkout isn’t available yet.',
                    tips: ['Please let the business know so they can finish their payment setup.', 'You can try again once they’ve completed it.'],
                    retry: true,
                });
                setStep('ERROR');
                return;
            }

            // Resume an in-flight payment if the customer reloaded mid-wait.
            if (!resumedRef.current && res.data.collections_api_enabled && token) {
                const saved = loadPendingPayment(token);
                if (saved) {
                    resumedRef.current = true;
                    const elapsedAtResume = Math.max(0, Math.floor((Date.now() - saved.startedAt) / 1000));
                    setCurrentReference(saved.reference);
                    setPhone(saved.phone);
                    setResumedPayment({ amount: saved.amount, phone: saved.phone });
                    setVerificationStep('POLLING');
                    setAwaitingApproval(true);
                    setPaymentPhase('polling');
                    setElapsedSeconds(elapsedAtResume);
                    setStep('VERIFYING');
                    trackEvent('payment_link_checkout', 'resume', 'started', {
                        workflow_id: saved.reference,
                        organization_id: saved.orgId,
                        elapsed_seconds_at_resume: elapsedAtResume,
                    });
                    startCompletionPoll(saved.reference, saved.orgId, saved.startedAt);
                    return;
                }
            }

            // Don't drop a resumed payment back to the ready screen on a second run.
            if (!resumedRef.current) setStep('READY');
        } catch (err: any) {
            const duration = Math.round(performance.now() - startFetchTime);
            console.error(`[Diagnostic] Error fetching payment-link context after ${duration}ms:`, err);
            const conn = (navigator as any).connection;
            const errorDiagnosis = diagnoseCheckoutError(err, {
                entryPoint: 'payment_link',
                wasBackgrounded: wasBackgroundedDuringFetchRef.current,
                isOnline: navigator.onLine,
                connection: conn ? { effectiveType: conn.effectiveType, downlink: conn.downlink, rtt: conn.rtt } : null,
                userAgent: navigator.userAgent,
            });
            posthog.capture('payment_link_failed', {
                link_token: token,
                link_type: 'payment_link',
                duration_ms: duration,
                error_type: errorDiagnosis.title,
                error_code: errorDiagnosis.code,
            });
            setErrorInfo(errorDiagnosis);
            setStep('ERROR');
        } finally {
            document.removeEventListener('visibilitychange', onVisibilityChange);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [token]);

    useEffect(() => {
        loadContext();
    }, [loadContext]);

    const subtotal = ctx?.amount || 0;
    // Bookings are paid in the browser (the MoneyWise app can't pick dates), as on the store page.
    const hasBooking = !!ctx?.items?.some((i) => i.check_in && i.check_out);
    const processingFee = subtotal > 0 ? calculatePlatformFee(subtotal) : 0;
    const totalPayable = subtotal > 0 ? subtotal + processingFee : 0;

    // CHECKOUT has its own full-screen early return; VERIFYING and SUCCESS fill the
    // screen too (handled via isRemainingAppStep defined just before the main return).

    // Normalize both link shapes (multi-item invoice vs legacy single product) into
    // one list, so the display + intent payload + analytics never touch a null product.
    const linkItems: LinkItem[] = (ctx?.items && ctx.items.length > 0)
        ? ctx.items
        : (ctx?.product
            ? [{ product_id: ctx.product.id, name: ctx.product.name, image_url: ctx.product.image_url, quantity: 1, unit_price: ctx.amount || 0 }]
            : []);
    const linkLabel = linkItems.map(it => `${it.name}${it.quantity > 1 ? ` x${it.quantity}` : ''}`).join(', ') || 'Payment';
    const intentItems = linkItems.map(it => ({
        id: it.product_id,
        quantity: it.quantity,
        price: it.unit_price,
        ...(it.check_in && it.check_out ? { check_in: it.check_in, check_out: it.check_out } : {}),
    }));

    // Resolve the mobile money account holder's name as the customer types a valid
    // number — the same trust signal shown on the internal disbursement wizard. Also
    // doubles as our network-speed probe: its round-trip latency estimates how long
    // the upcoming status polling is likely to take.
    useEffect(() => {
        if (step !== 'CHECKOUT' || checkoutMethod !== 'mobile-money' || !ctx) return;
        const operator = detectOperator(phone);
        if (!operator || !isValidZambiaMobile(phone)) {
            setResolvedAccountName('');
            setResolveFailed(false);
            return;
        }
        let cancelled = false;
        const timer = setTimeout(async () => {
            setResolvingAccountName(true);
            setResolveFailed(false);
            const startedAt = Date.now();
            try {
                const res = await axios.post(`${API_URL}/lenco/public-collection/resolve-momo`, {
                    phone, operator, walletId: ctx.wallet.id,
                });
                if (cancelled) return;
                setNetworkLatencyMs(Date.now() - startedAt);
                setResolvedAccountName(res.data?.accountName || '');
                if (!res.data?.accountName) setResolveFailed(true);
            } catch {
                if (cancelled) return;
                setNetworkLatencyMs(Date.now() - startedAt);
                setResolvedAccountName('');
                setResolveFailed(true);
            } finally {
                if (!cancelled) setResolvingAccountName(false);
            }
        }, 500);
        return () => { cancelled = true; clearTimeout(timer); };
    }, [phone, checkoutMethod, step, ctx]);

    // Tick the elapsed-time counter while waiting for the customer to approve on their phone.
    useEffect(() => {
        if (!awaitingApproval) return;
        const interval = setInterval(() => setElapsedSeconds(s => s + 1), 1000);
        return () => clearInterval(interval);
    }, [awaitingApproval]);

    const isSlowNetwork = networkLatencyMs !== null && networkLatencyMs > SLOW_LATENCY_MS;

    // The premium screen shows the USSD-approval prompt (confirm) briefly, then a
    // cosmetic "confirming" (polling) pass for the remainder of the wait — matching
    // the design handoff's own timing proportions.
    const displayPaymentPhase: PaymentPhase | null =
        paymentPhase === 'confirm' && elapsedSeconds >= 6 ? 'polling' : paymentPhase;

    const handlePay = async () => {
        if (!ctx || !token) return;

        const LencoPay: any = (window as any).LencoPay;
        if (!LencoPay) {
            setError('Payment gateway SDK failed to load. Please reload the page or check your connection.');
            return;
        }

        const purpose = `Sale: ${linkLabel} | Cust: ${ctx.customer_phone}`;
        const ref = `DEP-${Date.now()}-${ctx.wallet.lenco_subaccount_id!.substring(0, 8)}-PL`;
        setCurrentReference(ref);
        setError(null);

        const checkoutStartedAt = Date.now();
        trackEvent('payment_link_checkout', 'payment', 'started', {
            workflow_id: ref,
            organization_id: ctx.organization.id,
            product_name: linkLabel,
            subtotal,
            total_payable: totalPayable,
            payment_link_token: token,
        });

        try {
            await axios.post(`${API_URL}/lenco/public-wallet-deposit-intent`, {
                reference: ref,
                purpose,
                amount: subtotal,
                walletId: ctx.wallet.id,
                customerName: ctx.customer_name,
                customerPhone: ctx.customer_phone,
                paymentLinkToken: token,
                items: intentItems
            });

            LencoPay.getPaid({
                key: ctx.wallet.lenco_public_key || 'pub-f3a595efda03948ae5dcd2effe073ef0aa2b333457a6c80d',
                amount: totalPayable.toFixed(2),
                currency: 'ZMW',
                reference: ref,
                accountId: ctx.wallet.lenco_subaccount_id!,
                email: 'customer@moneywise.co',
                name: ctx.customer_name,
                description: purpose,
                narration: purpose,
                meta: {
                    purpose,
                    customerPhone: ctx.customer_phone,
                    isPublicPortal: true,
                    paymentLinkToken: token
                },
                channels: ['card', 'mobile-money'],
                onSuccess: async (response: any) => {
                    const transactionId = response.id || response.transactionId;
                    widgetTransactionIdRef.current = transactionId || null;
                    // Same branded waiting screen as the own-UX checkout: the widget has already taken
                    // the payment, so it starts straight at "confirming" while we wait for the ledger.
                    pollCancelledRef.current = false;
                    setElapsedSeconds(0);
                    setFailureIsDeclined(false);
                    setRecheckNote(null);
                    setPaymentPhase('polling');
                    setStep('VERIFYING');
                    setVerificationStep('POLLING');
                    setAwaitingApproval(true);

                    let attempts = 0;
                    const maxAttempts = 15;
                    const pollStatus = async () => {
                        if (pollCancelledRef.current) return;
                        attempts++;
                        try {
                            const verifyRes = await axios.get(
                                `${API_URL}/lenco/public-verify-status/${ref}?transactionId=${transactionId}&organizationId=${ctx.organization.id}`
                            );
                            if (pollCancelledRef.current) return;
                            if (verifyRes.data.verified) {
                                setReceiptNumber(verifyRes.data.referenceNumber || null);
                                setAwaitingApproval(false);
                                setPaymentPhase('success');
                                trackEvent('payment_link_checkout', 'payment', 'succeeded', {
                                    workflow_id: ref,
                                    organization_id: ctx.organization.id,
                                    product_name: linkLabel,
                                    subtotal,
                                    total_payable: totalPayable,
                                    receipt_number: verifyRes.data.referenceNumber,
                                    duration_ms: Date.now() - checkoutStartedAt,
                                });
                                return;
                            }
                        } catch (err) {
                            console.error('Payment-link verification attempt failed:', err);
                        }
                        if (pollCancelledRef.current) return;
                        if (attempts < maxAttempts) {
                            setTimeout(pollStatus, 3000);
                        } else {
                            setVerificationStep('FAILED');
                            setVerificationReason('Your payment was submitted but confirming it is taking longer than usual. Check its status below, or contact the business.');
                            setAwaitingApproval(false);
                            setPaymentPhase('failed');
                            trackVerificationTimeout('payment_link_checkout', {
                                workflow_id: ref,
                                organization_id: ctx.organization.id,
                                attempts,
                                duration_ms: Date.now() - checkoutStartedAt,
                            });
                        }
                    };
                    pollStatus();
                },
                onClose: () => {
                    console.log('Payment-link window closed');
                }
            });
        } catch (err: any) {
            setError(err.response?.data?.error || 'Failed to initiate payment. Please try again.');
            trackEvent('payment_link_checkout', 'payment', 'failed', {
                workflow_id: ref,
                organization_id: ctx.organization.id,
                error_code: err?.response?.status || 'NETWORK_ERROR',
                error_message: err?.response?.data?.error || err.message,
                duration_ms: Date.now() - checkoutStartedAt,
            });
        }
    };

    // Phase 2: server-held long-poll replaces the 2 s client-side timer loop.
    // One request stays open for up to 22 s while the server polls Lenco at 1 s
    // intervals from Frankfurt (EU→EU).  On still-pending the client reconnects
    // immediately — max 8 reconnects ≈ ~3 min total ceiling.
    //
    // Phase 1: on verified:true the success screen flips immediately, then a
    // background POST to /public-collection-finalize runs ledger writes while the
    // payer reads the confirmation.  On poll timeout the saved recovery record is
    // kept so a reload or manual re-check can still recover the payment.
    const startCompletionPoll = (ref: string, orgId: string, startedAt: number, analytics?: Record<string, any>) => {
        pollCancelledRef.current = false;
        let reconnects = 0;
        const maxReconnects = 8;
        console.log(`[Diagnostic] Starting long-poll for ref ${ref} at ${new Date(startedAt).toISOString()}`);

        const attemptLongPoll = async () => {
            if (pollCancelledRef.current) return;
            reconnects++;
            const attemptStart = performance.now();
            try {
                const res = await axios.get(
                    `${API_URL}/lenco/public-collection-longpoll/${ref}?organizationId=${orgId}`,
                    { timeout: 30_000 }
                );
                const attemptMs = Math.round(performance.now() - attemptStart);
                const elapsedMs = Date.now() - startedAt;
                console.log(`[Diagnostic] Long-poll attempt ${reconnects} (ref ${ref}): responded in ${attemptMs}ms — status=${res.data.status || (res.data.verified ? 'verified' : 'pending')}, elapsed=${elapsedMs}ms`);

                if (pollCancelledRef.current) return;

                if (res.data.verified) {
                    setAwaitingApproval(false);
                    setPaymentPhase('success');
                    clearPendingPayment();

                    const completedAt = res.data.completedAt ? new Date(res.data.completedAt).getTime() : null;
                    const initiatedAt = res.data.initiatedAt ? new Date(res.data.initiatedAt).getTime() : null;
                    const carrierMs = completedAt && initiatedAt ? completedAt - initiatedAt : null;
                    const pipelineMs = completedAt ? Date.now() - completedAt : null;
                    console.log(
                        `[Diagnostic] Payment CONFIRMED for ref ${ref} after ${elapsedMs}ms total (${reconnects} long-poll reconnects).` +
                        (carrierMs !== null ? ` Carrier latency: ${carrierMs}ms.` : '') +
                        (pipelineMs !== null ? ` Pipeline latency: ${pipelineMs}ms.` : '')
                    );
                    trackEvent('payment_link_checkout', 'payment', 'succeeded', {
                        workflow_id: ref, organization_id: orgId, ...(analytics || {}),
                        payment_method: 'mobile-money', duration_ms: elapsedMs,
                        carrier_latency_ms: carrierMs, pipeline_latency_ms: pipelineMs,
                    });

                    if (res.data.referenceNumber) {
                        setReceiptNumber(res.data.referenceNumber);
                        return;
                    }

                    axios.post(`${API_URL}/lenco/public-collection-finalize/${ref}?organizationId=${orgId}`)
                        .then(fin => {
                            if (fin.data?.referenceNumber) setReceiptNumber(fin.data.referenceNumber);
                        })
                        .catch(err => console.error(`[Diagnostic] Background finalize error for ref ${ref}:`, err));
                    return;
                }

                if (res.data.status === 'failed') {
                    const elapsedMs = Date.now() - startedAt;
                    setVerificationStep('FAILED');
                    setVerificationReason(res.data.message || 'The payment was declined or not approved on your phone. You can go back and try again.');
                    setAwaitingApproval(false);
                    setFailureIsDeclined(true);
                    setPaymentPhase('failed');
                    clearPendingPayment();
                    console.log(`[Diagnostic] Payment FAILED for ref ${ref} after ${elapsedMs}ms (${reconnects} reconnects). Reason: ${res.data.reason || 'declined'}`);
                    trackEvent('payment_link_checkout', 'payment', 'failed', {
                        workflow_id: ref, organization_id: orgId, ...(analytics || {}),
                        payment_method: 'mobile-money',
                        error_code: res.data.reasonCode || 'declined',
                        error_message: res.data.reason || 'Customer declined or did not approve the mobile money prompt',
                        duration_ms: elapsedMs,
                    });
                    return;
                }

                // still-pending: reconnect immediately.
                if (!pollCancelledRef.current && reconnects < maxReconnects) {
                    console.log(`[Diagnostic] Long-poll still-pending for ref ${ref}, reconnecting (${reconnects}/${maxReconnects})`);
                    attemptLongPoll();
                } else {
                    const elapsedMs = Date.now() - startedAt;
                    setVerificationStep('FAILED');
                    setVerificationReason('This is taking longer than usual. If you approved the prompt, your payment may still be processing — check its status below.');
                    setAwaitingApproval(false);
                    setFailureIsDeclined(false);
                    setPaymentPhase('failed');
                    console.log(`[Diagnostic] Long-poll TIMED OUT for ref ${ref} after ${elapsedMs}ms (${reconnects} reconnects). Payment may still complete server-side.`);
                    trackVerificationTimeout('payment_link_checkout', { workflow_id: ref, organization_id: orgId, attempts: reconnects, duration_ms: elapsedMs });
                }

            } catch (err) {
                const elapsedMs = Date.now() - startedAt;
                console.error(`[Diagnostic] Long-poll attempt ${reconnects} network error for ref ${ref} (${elapsedMs}ms elapsed):`, err);
                if (!pollCancelledRef.current && reconnects < maxReconnects) {
                    setTimeout(attemptLongPoll, 2000);
                } else {
                    setVerificationStep('FAILED');
                    setVerificationReason('This is taking longer than usual. If you approved the prompt, your payment may still be processing — check its status below.');
                    setAwaitingApproval(false);
                    setFailureIsDeclined(false);
                    setPaymentPhase('failed');
                    console.log(`[Diagnostic] Long-poll gave up for ref ${ref} after network errors (${reconnects} attempts).`);
                    trackVerificationTimeout('payment_link_checkout', { workflow_id: ref, organization_id: orgId, attempts: reconnects, duration_ms: elapsedMs });
                }
            }
        };

        attemptLongPoll();
    };

    // Own-UX mobile money checkout: initiate the collection server-side, then poll
    // the same verify-status endpoint the widget path used. The customer approves on
    // their phone — no widget, no redirect — so closing/reloading this page can't lose
    // the payment (the reference is server-tracked from the moment it's initiated).
    const handlePayMobileMoney = async () => {
        if (!ctx || !token) return;
        setError(null);

        const operator = detectOperator(phone);
        if (!operator) {
            setError('Enter a valid Zambian mobile money number (Airtel, MTN, or Zamtel).');
            return;
        }

        const purpose = `Sale: ${linkLabel} | Cust: ${ctx.customer_phone}`;
        const ref = `DEP-${Date.now()}-${ctx.wallet.lenco_subaccount_id!.substring(0, 8)}-PL`;
        setCurrentReference(ref);
        setSubmitting(true);
        pollCancelledRef.current = false;
        // Enter the premium processing screen at the "initiating" phase while the
        // intent + collection calls run.
        setElapsedSeconds(0);
        setAwaitingApproval(false);
        setPaymentPhase('initiating');
        setStep('VERIFYING');

        const checkoutStartedAt = Date.now();
        trackEvent('payment_link_checkout', 'payment', 'started', {
            workflow_id: ref,
            organization_id: ctx.organization.id,
            product_name: linkLabel,
            subtotal,
            total_payable: totalPayable,
            payment_link_token: token,
            payment_method: 'mobile-money',
        });

        try {
            // 1. Log the PENDING intent (net subtotal) — same as the widget flow.
            await axios.post(`${API_URL}/lenco/public-wallet-deposit-intent`, {
                reference: ref,
                purpose,
                amount: subtotal,
                walletId: ctx.wallet.id,
                customerName: ctx.customer_name,
                customerPhone: ctx.customer_phone,
                paymentLinkToken: token,
                items: intentItems
            });

            // 2. Initiate the collection server-side (gross = subtotal + platform fee).
            const { status } = await initiateMobileMoneyCollection(API_URL, {
                reference: ref,
                amount: totalPayable,
                phone,
                operator,
                walletId: ctx.wallet.id,
            });
            if (status !== 'pay-offline' && status !== 'pending' && status !== 'successful') {
                throw new Error(`Payment could not be started (status: ${status || 'unknown'}). Please try again.`);
            }

            // 3. Prompt dispatched — persist a recovery record (so a reload can resume),
            // move to the "confirm" phase and poll verify-status via the shared poller.
            savePendingPayment({
                reference: ref,
                contextId: token,
                orgId: ctx.organization.id,
                phone,
                amount: totalPayable,
                businessName: ctx.organization.name,
                startedAt: checkoutStartedAt,
            });
            setResumedPayment(null);
            setRecheckNote(null);
            setVerificationStep('POLLING');
            setPaymentPhase('confirm');
            setAwaitingApproval(true);
            setElapsedSeconds(0);
            setSubmitting(false);

            startCompletionPoll(ref, ctx.organization.id, checkoutStartedAt, {
                product_name: linkLabel,
                subtotal,
                total_payable: totalPayable,
                payment_link_token: token,
            });
        } catch (err: any) {
            clearPendingPayment();
            setSubmitting(false);
            setAwaitingApproval(false);
            setPaymentPhase(null);
            setStep('CHECKOUT');
            setError(err.response?.data?.error || err.message || 'Failed to start the payment. Please try again.');
            trackEvent('payment_link_checkout', 'payment', 'failed', {
                workflow_id: ref,
                organization_id: ctx.organization.id,
                error_code: err?.response?.status || 'NETWORK_ERROR',
                error_message: err?.response?.data?.error || err.message,
                payment_method: 'mobile-money',
                duration_ms: Date.now() - checkoutStartedAt,
            });
        }
    };

    // ── Card (Lipila): the customer types their card on Lipila's own page. We record the sale first, start the card payment, then wait for the
    // result exactly as for mobile money (the status check recognises card payments). Desktop gets a popup; phones go to the card page in this tab.
    const CARD_RATE = 0.04;
    // A link priced in dollars charges the card in real dollars (the server decides from the link); anything else in kwacha.
    const cardInDollars = !!ctx?.usd_price;
    const cardBase = cardInDollars ? Number(ctx?.usd_price) : subtotal;
    const cardCharged = Math.round((cardBase / (1 - CARD_RATE)) * 100) / 100;
    const cardFee = Math.round((cardCharged - cardBase) * 100) / 100;
    const cardSymbol = cardInDollars ? '$' : 'K';
    // The kwacha figure the books and the waiting screen use (a dollar card payment is recorded at the day's kwacha equivalent).
    const cardChargedZmw = Math.round((subtotal / (1 - CARD_RATE)) * 100) / 100;
    const onPhoneBrowser = typeof navigator !== 'undefined' && /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent);

    const handlePayCard = async () => {
        if (!ctx || !token) return;
        setError(null);
        // The popup is opened inside the click, before anything is awaited, or the browser blocks it.
        const popup = !onPhoneBrowser ? window.open('about:blank', 'lipila_card', 'width=440,height=760') : null;
        const purpose = `Sale: ${linkLabel} | Cust: ${ctx.customer_phone}`;
        const ref = `LPL-DEP-${Date.now()}-${ctx.organization.id.substring(0, 8)}-PL`;
        setCurrentReference(ref);
        setSubmitting(true);
        pollCancelledRef.current = false;
        setElapsedSeconds(0);
        setAwaitingApproval(false);
        setPaymentPhase('initiating');
        setStep('VERIFYING');
        const checkoutStartedAt = Date.now();
        trackEvent('payment_link_checkout', 'payment', 'started', { workflow_id: ref, organization_id: ctx.organization.id, product_name: linkLabel, subtotal, total_payable: cardChargedZmw, payment_link_token: token, payment_method: 'card' });
        try {
            await axios.post(`${API_URL}/lenco/public-wallet-deposit-intent`, { reference: ref, purpose, amount: subtotal, walletId: ctx.wallet.id, customerName: ctx.customer_name, customerPhone: ctx.customer_phone, paymentLinkToken: token, items: intentItems });
            const [firstName, ...rest] = String(ctx.customer_name || '').trim().split(/\s+/);
            const init = await axios.post(`${API_URL}/lipila/public/card`, { organizationId: ctx.organization.id, reference: ref, firstName: firstName || undefined, lastName: rest.join(' ') || undefined, phone: ctx.customer_phone, kind: 'payment_link', token, returnUrl: window.location.href });
            const url: string | undefined = init.data?.redirectUrl;
            if (init.data?.alreadyPaid) { setPaymentPhase('success'); setStep('VERIFYING'); return; }
            if (!url) throw new Error('The card payment could not be started. Please try again.');

            savePendingPayment({ reference: ref, contextId: token, orgId: ctx.organization.id, phone: ctx.customer_phone || '', amount: cardChargedZmw, businessName: ctx.organization.name, startedAt: checkoutStartedAt });
            setResumedPayment(null);
            setRecheckNote(null);
            setVerificationStep('POLLING');
            setPaymentPhase('confirm');
            setAwaitingApproval(true);
            setElapsedSeconds(0);
            setSubmitting(false);
            startCompletionPoll(ref, ctx.organization.id, checkoutStartedAt, { product_name: linkLabel, subtotal, total_payable: cardChargedZmw, payment_link_token: token });

            if (onPhoneBrowser || !popup || popup.closed) window.location.href = url;
            else popup.location.href = url;
        } catch (err: any) {
            try { popup?.close(); } catch { /* already closed */ }
            clearPendingPayment();
            setSubmitting(false);
            setAwaitingApproval(false);
            setPaymentPhase(null);
            setStep('CHECKOUT');
            setError(err.response?.data?.error || err.message || 'Failed to start the card payment. Please try again.');
            trackEvent('payment_link_checkout', 'payment', 'failed', { workflow_id: ref, organization_id: ctx.organization.id, error_code: err?.response?.status || 'NETWORK_ERROR', error_message: err?.response?.data?.error || err.message, payment_method: 'card', duration_ms: Date.now() - checkoutStartedAt });
        }
    };

    // Customer-initiated "stop waiting" on a pending mobile money attempt. This only
    // stops OUR polling and returns them to the checkout form — Lenco has no API to
    // cancel a mobile money prompt already sent to the telco, so if they approve it
    // anyway after "cancelling" here, the webhook still finalizes it correctly (we
    // deliberately do NOT delete the PENDING intent server-side; see the /cancel
    // endpoint's comment for why that used to lose product-level bookkeeping).
    const handleCancelPayment = async () => {
        setCancelling(true);
        pollCancelledRef.current = true;
        trackEvent('payment_link_checkout', 'cancel', 'started', {
            workflow_id: currentReference,
            organization_id: ctx?.organization.id || 'unknown',
            payment_method: 'mobile-money',
        });
        try {
            // Widget payments have no mobile money prompt to withdraw — just stop waiting.
            if (ctx?.collections_api_enabled) await axios.post(`${API_URL}/lenco/public-collection/cancel`, { reference: currentReference });
        } catch (err) {
            console.error('Failed to cancel payment intent:', err);
        } finally {
            setCancelling(false);
            setAwaitingApproval(false);
            setElapsedSeconds(0);
            setRecheckNote(null);
            // Show a "Payment stopped" state that sets expectations about the lingering
            // prompt (Lenco can't recall it). Saved recovery record kept so "Check payment
            // status" / a reload can still catch a late approval.
            setPaymentPhase('cancelled');
            trackEvent('payment_link_checkout', 'cancel', 'succeeded', {
                workflow_id: currentReference,
                organization_id: ctx?.organization.id || 'unknown',
                payment_method: 'mobile-money',
            });
        }
    };

    // Re-query whether the collection actually went through (failed/cancelled screens).
    const handleRecheckPayment = async () => {
        if (!ctx || !currentReference) return;
        setRechecking(true);
        setRecheckNote(null);
        const startedAt = Date.now();
        trackEvent('payment_link_checkout', 'recheck', 'started', {
            workflow_id: currentReference,
            organization_id: ctx.organization.id,
            from_phase: paymentPhase || 'unknown',
        });
        try {
            const verifyRes = await axios.get(
                `${API_URL}/lenco/public-verify-status/${currentReference}?organizationId=${ctx.organization.id}${widgetTransactionIdRef.current ? `&transactionId=${widgetTransactionIdRef.current}` : ''}`
            );
            let outcome: 'verified' | 'declined' | 'pending' = 'pending';
            if (verifyRes.data.verified) {
                outcome = 'verified';
                setReceiptNumber(verifyRes.data.referenceNumber || null);
                setAwaitingApproval(false);
                setPaymentPhase('success');
                clearPendingPayment();
            } else if (verifyRes.data.status === 'failed') {
                outcome = 'declined';
                setRecheckNote(verifyRes.data.message || 'This payment was declined — nothing has been charged. You can try again.');
                clearPendingPayment();
            } else {
                setRecheckNote('Not confirmed yet. If you just approved it, wait a few seconds and check again.');
            }
            trackEvent('payment_link_checkout', 'recheck', 'succeeded', {
                workflow_id: currentReference,
                organization_id: ctx.organization.id,
                from_phase: paymentPhase || 'unknown',
                recheck_outcome: outcome,
                duration_ms: Date.now() - startedAt,
            });
        } catch (err) {
            console.error('Recheck failed:', err);
            setRecheckNote('Couldn’t check right now — please try again in a moment.');
            trackEvent('payment_link_checkout', 'recheck', 'failed', {
                workflow_id: currentReference,
                organization_id: ctx.organization.id,
                from_phase: paymentPhase || 'unknown',
                duration_ms: Date.now() - startedAt,
            });
        } finally {
            setRechecking(false);
        }
    };

    // Paid from a MoneyWise wallet (here or in the app): straight to the receipt.
    const handleMoneyWisePaid = (r: { reference: string | null; referenceNumber: string | null }) => {
        if (r.reference) setCurrentReference(r.reference);
        setReceiptNumber(r.referenceNumber);
        setVerificationStep('POLLING');
        clearPendingPayment();
        if (ctx) trackEvent('payment_link_checkout', 'payment', 'succeeded', { workflow_id: r.reference || 'moneywise-pay', organization_id: ctx.organization.id, subtotal, total_payable: totalPayable, payment_link_token: token, payment_method: 'moneywise' });
        setStep('SUCCESS');
    };

    // Success "View receipt" → the existing full receipt screen.
    const handleViewReceipt = () => {
        setPaymentPhase(null);
        setResumedPayment(null);
        setStep('SUCCESS');
    };

    // Failed "Try again" → back to the payment form with a fresh attempt.
    const handleRetryPayment = () => {
        pollCancelledRef.current = true;
        clearPendingPayment();
        setPaymentPhase(null);
        setResumedPayment(null);
        setRecheckNote(null);
        setVerificationStep('POLLING');
        setError(null);
        setStep('CHECKOUT');
    };

    // Failed "Cancel" / cancelled "Close" → leave the flow back to the link's ready screen.
    const handleDismissFailed = () => {
        pollCancelledRef.current = true;
        clearPendingPayment();
        setPaymentPhase(null);
        setResumedPayment(null);
        setRecheckNote(null);
        setVerificationStep('POLLING');
        setError(null);
        setStep('READY');
    };

    const handleDownloadInvoice = () => {
        if (!ctx) return;
        const invoiceNumber = token
            ? token.replace(/-/g, '').toUpperCase().slice(0, 12).replace(/^(.{6})(.{6})$/, '$1-$2')
            : '—';
        const invoiceDate = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
        const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5' });
        const pageW = 148;
        const margin = 20;
        let y = margin;

        doc.setFontSize(14); doc.setFont('helvetica', 'bold'); doc.setTextColor(0);
        doc.text(ctx.organization.name.toUpperCase(), margin, y);
        y += 8;
        doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.setTextColor(110);
        doc.text('E-Invoice', margin, y);
        y += 10;
        doc.setFontSize(22); doc.setFont('helvetica', 'bold'); doc.setTextColor(0);
        doc.text(`K${totalPayable.toFixed(2)}`, margin, y);
        y += 10;
        doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.setTextColor(90);
        doc.text(`Invoice Number: ${invoiceNumber}`, margin, y); y += 5;
        doc.text(`Invoice Date:   ${invoiceDate}`, margin, y); y += 10;

        doc.setDrawColor(220); doc.line(margin, y, pageW - margin, y); y += 7;
        doc.setFontSize(9); doc.setFont('helvetica', 'bold'); doc.setTextColor(0);
        doc.text('Order Summary', margin, y); y += 6;

        doc.setFont('helvetica', 'normal'); doc.setTextColor(60);
        linkItems.forEach(it => {
            const label = it.quantity > 1 ? `${it.name} x${it.quantity}` : it.name;
            doc.text(label, margin, y);
            doc.text(`K${(it.unit_price * it.quantity).toFixed(2)}`, pageW - margin, y, { align: 'right' });
            y += 5;
        });
        if (processingFee > 0) {
            doc.text('Platform Fee', margin, y);
            doc.text(`K${processingFee.toFixed(2)}`, pageW - margin, y, { align: 'right' });
            y += 5;
        }
        doc.setDrawColor(220); doc.line(margin, y, pageW - margin, y); y += 5;
        doc.setFont('helvetica', 'bold'); doc.setTextColor(0);
        doc.text('Invoice Total', margin, y);
        doc.text(`K${totalPayable.toFixed(2)}`, pageW - margin, y, { align: 'right' });
        y += 14;
        doc.setFontSize(7); doc.setFont('helvetica', 'normal'); doc.setTextColor(160);
        doc.text('Powered by MoneyWise', pageW / 2, y, { align: 'center' });

        doc.save(`invoice-${invoiceNumber}.pdf`);
    };

    const operator = detectOperator(phone);

    // ── READY: Figma-matching E-Invoice landing page ───────────────────────────
    if (step === 'READY' && ctx) {
        const invoiceNumber = token
            ? token.replace(/-/g, '').toUpperCase().slice(0, 12).replace(/^(.{6})(.{6})$/, '$1-$2')
            : '—';
        const invoiceDate = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

        // Shared logo/avatar element
        const orgAvatar = ctx.organization.logo_url ? (
            <img src={ctx.organization.logo_url} alt={ctx.organization.name}
                 className="w-8 h-8 rounded-lg object-cover flex-shrink-0" />
        ) : (
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-blue-600 to-indigo-700 flex items-center justify-center text-white font-black text-sm uppercase flex-shrink-0">
                {ctx.organization.name.charAt(0)}
            </div>
        );

        // Shared pay/checkout handler
        const handlePayNow = () => {
            // With the card option on, the customer first lands on the Mobile Money / Card choice instead of straight in the Lenco window.
            if (ctx.collections_api_enabled || ctx.card_enabled) {
                setError(null);
                setResolvedAccountName('');
                setResolveFailed(false);
                setCheckoutMethod('mobile-money');
                setStep('CHECKOUT');
            } else {
                handlePay();
            }
        };

        return (
            <div className="bg-neutral-50 min-h-[100dvh] flex flex-col
                            sm:min-h-screen sm:items-center sm:justify-center sm:px-4 sm:py-10">

                {/* ── Mobile: top navbar (hidden on sm+) ───────────────────────── */}
                <div className="sm:hidden px-4 h-14 flex items-center gap-3 flex-shrink-0">
                    {orgAvatar}
                    <div className="flex items-center gap-2 min-w-0">
                        <span className="text-sm font-bold text-black truncate">{ctx.organization.name}</span>
                        <BadgeCheck size={18} fill="#0B57D0" className="text-white flex-shrink-0" strokeWidth={2} />
                    </div>
                </div>

                {/* ── Content wrapper ───────────────────────────────────────────── */}
                {/* Mobile: flex-1 column with padding creating space around card   */}
                {/* Desktop: shifted slightly above viewport centre                 */}
                <div className="flex-1 flex flex-col items-center w-full px-4 pt-4 pb-4
                                sm:flex-none sm:px-0 sm:pt-0 sm:pb-0 sm:-mt-[6vh]">

                    {/* Desktop only: business header above card */}
                    <div className="hidden sm:flex items-center gap-4 mb-6 w-full max-w-md">
                        {orgAvatar}
                        <div className="flex items-center gap-2">
                            <span className="text-base font-bold text-black">{ctx.organization.name}</span>
                            <BadgeCheck size={20} fill="#0B57D0" className="text-white" strokeWidth={2} />
                        </div>
                    </div>

                    {/* ── E-Invoice card ───────────────────────────────────────── */}
                    {/* Mobile: flex-1 so it fills the padded area top-to-bottom   */}
                    {/* Desktop: naturally sized, max-w-md centred                 */}
                    <div className="w-full sm:max-w-md bg-white rounded-xl
                                    shadow-[0px_4px_4px_0px_rgba(0,0,0,0.10)] border border-zinc-200
                                    flex-1 sm:flex-none flex flex-col overflow-hidden
                                    p-6 sm:p-8">

                        {/* Amount block */}
                        <div className="flex flex-col gap-2 flex-shrink-0">
                            <div className="flex flex-col items-center gap-1">
                                <span className="text-xs font-bold text-zinc-600 text-center">E-Invoice</span>
                                <span className="text-4xl font-bold text-black text-center">
                                    K{subtotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                </span>
                                {ctx?.usd_price ? <span className="text-xs font-bold text-zinc-600 text-center">Priced at ${ctx.usd_price.toLocaleString(undefined, { minimumFractionDigits: 2 })}{ctx.usd_rate ? ` · K${ctx.usd_rate.toFixed(2)} to $1 today` : ''}</span> : null}
                            </div>
                            <p className="text-xs text-zinc-600 text-center">View Invoice and Payment Details</p>
                        </div>

                        {/* Middle section — grows to fill height on mobile */}
                        <div className="flex-1 sm:flex-none min-h-0 flex flex-col py-6">

                            {/* Metadata */}
                            <div className="flex flex-col gap-2 flex-shrink-0 mb-4 sm:mb-0">
                                <div className="flex justify-between items-center">
                                    <span className="flex-1 text-xs text-zinc-600">Invoice Number</span>
                                    <span className="flex-1 text-right text-xs font-bold text-zinc-600">{invoiceNumber}</span>
                                </div>
                                <div className="flex justify-between items-center">
                                    <span className="flex-1 text-xs text-zinc-600">Invoice Date</span>
                                    <span className="flex-1 text-right text-xs font-bold text-zinc-600">{invoiceDate}</span>
                                </div>
                            </div>

                            {/* Divider below Invoice Date — mobile only */}
                            <div className="h-[0.5px] bg-gray-200 flex-shrink-0 sm:hidden" />

                            {/* Order summary — flex-1 so invoice total is pushed to bottom on mobile */}
                            <div className="flex-1 sm:flex-none min-h-0 flex flex-col gap-2 mt-6">
                                <span className="text-xs font-bold text-zinc-600 flex-shrink-0">Order Summary</span>
                                <div className="flex-1 sm:flex-none flex flex-col min-h-0">
                                    {/* Items — scrollable if overflow */}
                                    <div className="flex flex-col gap-1 overflow-y-auto">
                                        {linkItems.map((it, i) => (
                                            <div key={i} className="flex justify-between items-center gap-2.5 min-h-4">
                                                <span className="flex-1 text-xs text-zinc-600 truncate">
                                                    {it.name}{it.quantity > 1 ? ` x${it.quantity}` : ''}
                                                    {it.check_in && it.check_out ? ` · ${it.check_in} → ${it.check_out}` : ''}
                                                </span>
                                                <span className="text-xs text-zinc-600 flex-shrink-0">
                                                    K{(it.unit_price * it.quantity).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                    {/* Divider + total — pinned to bottom of this section on mobile */}
                                    <div className="mt-auto pt-4 flex-shrink-0">
                                        <div className="h-[0.5px] bg-gray-200 mb-3" />
                                        <div className="flex justify-between items-center gap-2.5">
                                            <span className="flex-1 text-xs font-bold text-black">Invoice Total</span>
                                            <span className="text-xs font-bold text-black flex-shrink-0">
                                                K{subtotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                            </span>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Action buttons — always at bottom of card */}
                        <div className="flex gap-2.5 flex-shrink-0">
                            <button
                                onClick={handleDownloadInvoice}
                                className="flex-1 h-10 px-3 bg-white rounded-lg border border-stone-900 flex items-center justify-center gap-2"
                            >
                                <span className="text-xs font-normal text-black">Download Invoice</span>
                            </button>
                            <button
                                onClick={handlePayNow}
                                className="flex-1 h-10 px-3 bg-black rounded-lg flex items-center justify-center gap-2"
                            >
                                <CreditCard size={12} className="text-white" />
                                <span className="text-xs font-bold text-white">Pay Now</span>
                            </button>
                        </div>
                    </div>

                    {/* Powered by footer */}
                    <div className="mt-4 sm:mt-8 flex items-center justify-center flex-shrink-0">
                        <span className="text-xs text-zinc-500">Powered by </span>
                        <span className="text-xs text-zinc-500 ml-1 font-advercase">MoneyWise</span>
                    </div>
                </div>
            </div>
        );
    }

    // ── CHECKOUT: QuickPay-style phone-entry layout ────────────────────────────
    if (step === 'CHECKOUT' && ctx) {
        const phoneComplete = isValidZambiaMobile(phone);
        const canPay = !submitting && operator !== null && phoneComplete && !resolvingAccountName;
        return (
            <div className="h-[100dvh] bg-white flex flex-col overflow-hidden
                            sm:h-auto sm:min-h-screen sm:bg-neutral-50 sm:items-center sm:justify-center sm:px-4 sm:py-10">

                {/* Card wrapper — full-screen on mobile, constrained card on desktop */}
                <div className="flex flex-col flex-1 overflow-hidden
                                sm:flex-none sm:w-full sm:max-w-md sm:min-h-[560px] sm:bg-white sm:rounded-xl
                                sm:border sm:border-zinc-200 sm:shadow-[0px_4px_4px_0px_rgba(0,0,0,0.10)]
                                sm:overflow-hidden">

                {/* Header — back button + title */}
                <div className="px-7 py-3 flex items-center gap-6 bg-white">
                    <button
                        onClick={() => { setStep('READY'); setError(null); }}
                        className="p-1 -ml-1 rounded-lg hover:bg-slate-100 transition-colors"
                    >
                        <ArrowLeft size={20} className="text-black" />
                    </button>
                    <h3 className="text-base font-semibold text-black">Payment</h3>
                </div>

                {/* Payment method toggle — pill style (matching QuickPay) */}
                <div className="px-4 pt-4">
                    <div className="p-0.5 bg-neutral-100 rounded-full flex items-center">
                        <button
                            onClick={() => { setCheckoutMethod('mobile-money'); setError(null); }}
                            className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-full text-xs leading-4 transition-all ${
                                checkoutMethod === 'mobile-money'
                                    ? 'bg-white text-gray-800 font-normal shadow-sm'
                                    : 'text-gray-800 font-normal'
                            }`}
                        >
                            <Smartphone size={16} /> Mobile Money
                        </button>
                        <button
                            onClick={() => { setCheckoutMethod('card'); setError(null); }}
                            className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-full text-xs leading-4 transition-all ${
                                checkoutMethod === 'card'
                                    ? 'bg-white text-gray-800 font-normal shadow-sm'
                                    : 'text-gray-800 font-normal'
                            }`}
                        >
                            <CreditCard size={16} /> Debit Card
                        </button>
                        {!hasBooking && (
                            <button
                                onClick={() => { setCheckoutMethod('moneywise'); setError(null); }}
                                className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-full text-xs leading-4 transition-all ${
                                    checkoutMethod === 'moneywise'
                                        ? 'bg-white text-gray-800 font-normal shadow-sm'
                                        : 'text-gray-800 font-normal'
                                }`}
                            >
                                <Wallet size={16} /> MoneyWise
                            </button>
                        )}
                    </div>
                </div>

                {/* Scrollable content */}
                <div className="flex-1 min-h-0 overflow-y-auto px-6 pt-6 pb-2">
                    {checkoutMethod === 'moneywise' ? (
                        <StoreMoneyWisePay token={token} cartKey={token || ''} onPaid={handleMoneyWisePaid} />
                    ) : checkoutMethod === 'mobile-money' && !ctx.collections_api_enabled ? (
                        <div className="rounded-2xl border border-slate-200 bg-white p-5">
                            <div className="flex items-center gap-3">
                                <div className="w-10 h-10 rounded-full bg-[#E8F0FE] text-[#0B57D0] flex items-center justify-center"><Smartphone size={20} /></div>
                                <div>
                                    <p className="text-sm font-bold text-gray-800">Pay with Mobile Money</p>
                                    <p className="text-[11px] text-gray-500">You’ll choose your network and approve on your phone in the next window.</p>
                                </div>
                            </div>
                        </div>
                    ) : checkoutMethod === 'mobile-money' ? (
                        <>
                            <label className="block text-sm font-semibold text-gray-800 mb-2">
                                Enter your mobile money number
                            </label>
                            {/* Phone input — flag + country code pill (matching QuickPay) */}
                            <div className="min-h-12 bg-white rounded-full border border-slate-300 flex items-center overflow-hidden">
                                <div className="self-stretch px-3 bg-neutral-100 border-r border-slate-300 flex items-center gap-1.5">
                                    <span className="text-base leading-none" role="img" aria-label="Zambia">🇿🇲</span>
                                    <ChevronDown size={14} className="text-slate-400" />
                                </div>
                                <div className="flex-1 px-5 py-3 flex items-center gap-1.5 min-w-0">
                                    <span className="text-base font-semibold text-gray-600 flex-shrink-0">+260</span>
                                    <input
                                        type="tel"
                                        value={phone}
                                        onChange={(e) => setPhone(e.target.value)}
                                        placeholder="(971) 234 - 567"
                                        className="flex-1 min-w-0 text-base text-gray-600 outline-none bg-transparent placeholder:text-gray-400"
                                    />
                                    {operator && (
                                        <span className={`text-xs font-semibold uppercase tracking-tighter flex-shrink-0 ${OPERATOR_COLORS[operator]}`}>
                                            {operator}
                                        </span>
                                    )}
                                </div>
                            </div>

                            {/* Account holder verification */}
                            {!phone && ctx.customer_phone && !isValidZambiaMobile(ctx.customer_phone) && (
                                <p className="mt-3 px-1 text-xs font-semibold text-amber-600">
                                    The number saved on this invoice looks incomplete — please enter your mobile money number.
                                </p>
                            )}
                            {phone.length > 0 && !phoneComplete && (
                                <p className="mt-3 px-1 text-xs font-semibold text-amber-600">
                                    Enter your full 10-digit number, e.g. 0971234567.
                                </p>
                            )}
                            {phoneComplete && (
                                <div className="mt-3 px-4 py-3 rounded-2xl bg-white border border-slate-200 flex items-center gap-3">
                                    {resolvingAccountName ? (
                                        <Loader2 size={16} className="text-[#0B57D0] animate-spin flex-shrink-0" />
                                    ) : resolvedAccountName ? (
                                        <Check size={16} className="text-emerald-500 flex-shrink-0" />
                                    ) : (
                                        <AlertCircle size={16} className="text-amber-500 flex-shrink-0" />
                                    )}
                                    <div className="flex-1 min-w-0">
                                        <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Account Holder</p>
                                        <p className="text-sm font-semibold text-gray-800 truncate">
                                            {resolvingAccountName
                                                ? 'Verifying number…'
                                                : resolvedAccountName || (resolveFailed ? 'Could not verify — check the number' : 'Waiting for a valid number…')}
                                        </p>
                                    </div>
                                </div>
                            )}

                            {error && (
                                <div className="mt-4 p-3.5 bg-rose-50 text-rose-600 rounded-xl flex items-start gap-2">
                                    <AlertCircle className="flex-shrink-0 mt-0.5" size={14} />
                                    <span className="text-[11px] font-semibold leading-normal">{error}</span>
                                </div>
                            )}
                        </>
                    ) : ctx.card_enabled ? (
                        <div className="px-1">
                            <div className="rounded-2xl border border-slate-200 bg-white p-5">
                                <div className="flex items-center gap-3">
                                    <div className="w-10 h-10 rounded-full bg-[#E8F0FE] text-[#0B57D0] flex items-center justify-center"><CreditCard size={20} /></div>
                                    <div>
                                        <p className="text-sm font-bold text-gray-800">Pay with a Visa, Mastercard or Amex</p>
                                        <p className="text-[11px] text-gray-500">You’ll enter your card on a secure page. Your card details never touch this site.</p>
                                    </div>
                                </div>
                                <div className="mt-4 space-y-1 text-xs text-gray-600">
                                    <div className="flex justify-between"><span>Invoice amount</span><span>{cardSymbol}{cardBase.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span></div>
                                    <div className="flex justify-between"><span>Card fee</span><span>{cardSymbol}{cardFee.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span></div>
                                    <div className="flex justify-between border-t border-slate-100 pt-1 font-bold text-gray-800"><span>You pay</span><span>{cardSymbol}{cardCharged.toLocaleString(undefined, { minimumFractionDigits: 2 })}{cardInDollars ? ' USD' : ''}</span></div>
                                </div>
                            </div>
                            {error && (
                                <div className="mt-4 p-3.5 bg-rose-50 text-rose-600 rounded-xl flex items-start gap-2">
                                    <AlertCircle className="flex-shrink-0 mt-0.5" size={14} />
                                    <span className="text-[11px] font-semibold leading-normal">{error}</span>
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className="text-center py-10 px-4 bg-white border border-slate-100 rounded-2xl">
                            <div className="mx-auto w-12 h-12 bg-slate-200 text-slate-500 rounded-full flex items-center justify-center mb-3">
                                <CreditCard size={22} />
                            </div>
                            <h4 className="text-sm font-black text-slate-700 uppercase tracking-wider">Card — Coming Soon</h4>
                            <p className="text-[11px] font-semibold text-slate-400 mt-2 max-w-[220px] mx-auto leading-relaxed">
                                Card payments aren't available here yet. Please use Mobile Money for now.
                            </p>
                        </div>
                    )}
                </div>

                {/* Bottom bar — fee breakdown + pay button (matching QuickPay) */}
                <div className="bg-white border-t border-gray-100 px-7 py-6 flex flex-col gap-3">
                    <div className="flex flex-col gap-1">
                        <div className="flex justify-between items-center">
                            <span className="text-xs font-bold text-zinc-600">Invoice Amount</span>
                            <span className="text-xs font-bold text-zinc-600">K{subtotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                        </div>
                        {processingFee > 0 && (
                            <div className="flex justify-between items-center">
                                <span className="text-[10px] text-zinc-600">Withdraw Fee</span>
                                <span className="text-[10px] text-zinc-600">K{processingFee.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                            </div>
                        )}
                    </div>
                    {checkoutMethod === 'moneywise' ? null : checkoutMethod === 'mobile-money' && !ctx.collections_api_enabled ? (
                        <button
                            onClick={handlePay}
                            disabled={submitting}
                            className={`w-full h-14 rounded-xl font-bold text-base transition-all flex items-center justify-center gap-2 ${!submitting ? 'bg-[#0B57D0] hover:bg-[#0842A0] text-white' : 'bg-neutral-100 text-zinc-400 cursor-not-allowed'}`}
                        >
                            {submitting ? <Loader2 size={16} className="animate-spin" /> : null}
                            <span>{submitting ? 'Starting…' : `Pay K${totalPayable.toLocaleString(undefined, { minimumFractionDigits: 2 })}`}</span>
                        </button>
                    ) : checkoutMethod === 'mobile-money' ? (
                        <button
                            onClick={handlePayMobileMoney}
                            disabled={!canPay}
                            className={`w-full h-14 rounded-xl font-bold text-base transition-all flex items-center justify-center gap-2 ${
                                canPay ? 'bg-[#0B57D0] hover:bg-[#0842A0] text-white' : 'bg-neutral-100 text-zinc-400 cursor-not-allowed'
                            }`}
                        >
                            {submitting ? <Loader2 size={16} className="animate-spin" /> : null}
                            <span>{submitting ? 'Starting…' : `Pay K${totalPayable.toLocaleString(undefined, { minimumFractionDigits: 2 })}`}</span>
                        </button>
                    ) : ctx.card_enabled ? (
                        <button
                            onClick={handlePayCard}
                            disabled={submitting}
                            className={`w-full h-14 rounded-xl font-bold text-base transition-all flex items-center justify-center gap-2 ${!submitting ? 'bg-[#0B57D0] hover:bg-[#0842A0] text-white' : 'bg-neutral-100 text-zinc-400 cursor-not-allowed'}`}
                        >
                            {submitting ? <Loader2 size={16} className="animate-spin" /> : null}
                            <span>{submitting ? 'Starting…' : `Pay ${cardSymbol}${cardCharged.toLocaleString(undefined, { minimumFractionDigits: 2 })} by card`}</span>
                        </button>
                    ) : (
                        <button disabled className="w-full h-14 rounded-xl font-bold text-base bg-neutral-100 text-zinc-400 cursor-not-allowed">
                            Coming Soon
                        </button>
                    )}
                </div>

                </div>{/* end card wrapper */}

                {/* Powered by footer — desktop only */}
                <div className="hidden sm:flex mt-8 items-center justify-center">
                    <span className="text-xs text-zinc-500">Powered by </span>
                    <span className="text-xs text-zinc-500 ml-1 font-advercase">MoneyWise</span>
                </div>
            </div>
        );
    }

    // ── Remaining steps: LOADING, INACTIVE, VERIFYING, SUCCESS, ERROR ─────────
    const isRemainingAppStep = step === 'VERIFYING' || step === 'SUCCESS';

    return (
        <div className={`flex flex-col ${isRemainingAppStep
            ? 'h-[100dvh] bg-white sm:h-auto sm:min-h-screen sm:bg-neutral-50 sm:justify-between sm:py-10 sm:px-4'
            : 'min-h-screen bg-neutral-50 justify-between py-10 px-4'}`}
        >
            <div className={`w-full bg-white overflow-hidden flex flex-col sm:max-w-md sm:mx-auto sm:my-auto sm:rounded-[32px] sm:border sm:border-slate-100 sm:shadow-2xl sm:justify-between transition-all duration-300 ${isRemainingAppStep ? 'flex-1 min-h-0' : 'rounded-[32px] border border-slate-100 shadow-2xl'}`}>

                {step === 'LOADING' && (
                    <div className="p-10 flex flex-col items-center justify-center min-h-[450px]">
                        <div className="p-4 bg-blue-50 text-[#0B57D0] rounded-2xl animate-spin mb-4">
                            <Loader2 size={32} />
                        </div>
                        <h3 className="text-sm font-bold text-slate-700 uppercase tracking-widest">Loading Payment Link</h3>
                    </div>
                )}

                {step === 'INACTIVE' && ctx && (
                    <div className="p-8 text-center min-h-[450px] flex flex-col justify-center">
                        <div className="mx-auto w-16 h-16 bg-slate-100 text-slate-500 rounded-full flex items-center justify-center mb-4">
                            <XCircle size={32} />
                        </div>
                        <h3 className="text-base font-black text-slate-900 uppercase tracking-wider">
                            {ctx.status === 'PAID' ? 'Already Paid' : 'Link Inactive'}
                        </h3>
                        <p className="text-xs text-slate-400 max-w-xs mx-auto leading-relaxed font-semibold mt-3">
                            {ctx.status === 'PAID'
                                ? 'This payment link has already been used and is no longer active.'
                                : 'This payment link is no longer active. Please request a new one from the business.'}
                        </p>
                    </div>
                )}

                {/* Waiting for USSD approval — premium live-narration screen */}
                {step === 'VERIFYING' && displayPaymentPhase && ctx && (
                    <div className="flex flex-col flex-1 min-h-0 sm:min-h-[520px]">
                        <PaymentWaitingScreen
                            phase={displayPaymentPhase}
                            amount={resumedPayment ? resumedPayment.amount : totalPayable}
                            businessName={ctx.organization.name}
                            payerPhone={resumedPayment ? resumedPayment.phone : phone}
                            operator={detectOperator(resumedPayment ? resumedPayment.phone : phone)}
                            isSlowNetwork={isSlowNetwork}
                            elapsedSeconds={elapsedSeconds}
                            reference={receiptNumber || currentReference}
                            failureIsDeclined={failureIsDeclined}
                            failureReason={verificationReason}
                            cancelling={cancelling}
                            rechecking={rechecking}
                            recheckNote={recheckNote}
                            dismissLabel="Close"
                            onCancel={handleCancelPayment}
                            onRetry={handleRetryPayment}
                            onDismiss={handleDismissFailed}
                            onDone={handleViewReceipt}
                            onRecheck={handleRecheckPayment}
                        />
                    </div>
                )}

                {step === 'VERIFYING' && !displayPaymentPhase && (
                    <div className="flex-1 min-h-0 p-10 flex flex-col items-center justify-center sm:min-h-[450px]">
                        {verificationStep === 'POLLING' ? (
                            <>
                                <div className="p-4 bg-amber-50 text-amber-600 rounded-2xl animate-spin mb-4">
                                    <Loader2 size={32} />
                                </div>
                                <h3 className="text-sm font-bold text-slate-700 uppercase tracking-widest text-center">Verifying Payment</h3>
                                <p className="text-xs text-slate-400 mt-2 text-center max-w-xs leading-relaxed font-semibold">
                                    Please wait while we sync your payment with the business ledger...
                                </p>
                            </>
                        ) : (
                            <>
                                <div className="p-4 bg-rose-50 text-rose-600 rounded-2xl mb-4">
                                    <AlertCircle size={32} />
                                </div>
                                <h3 className="text-sm font-bold text-slate-700 uppercase tracking-widest text-center">Reconciliation Pending</h3>
                                <p className="text-xs text-slate-400 mt-3 text-center max-w-xs leading-relaxed font-medium">
                                    {verificationReason}
                                </p>
                                <button
                                    onClick={() => { setStep('CHECKOUT'); setVerificationStep('POLLING'); }}
                                    className="mt-5 px-5 py-2.5 rounded-xl bg-slate-950 hover:bg-[#0B57D0] text-white text-[11px] font-black uppercase tracking-wider transition-all"
                                >
                                    Try Again
                                </button>
                            </>
                        )}
                    </div>
                )}

                {step === 'SUCCESS' && ctx && (
                    <div className="flex-1 min-h-0 flex flex-col overflow-y-auto px-6 pb-6 sm:min-h-[450px]">
                        {/* Success seal + headline — matches the open catalogue portal's Congratulations screen */}
                        <div className="flex flex-col items-center text-center pt-8 pb-1">
                            <div className="relative w-24 h-24 animate-in zoom-in-75 duration-300">
                                <BadgeCheck
                                    className="w-24 h-24 text-[#002962]"
                                    fill="#0B57D0"
                                    strokeWidth={1.5}
                                    style={{ filter: 'drop-shadow(-5px 5px 0 rgba(0,41,98,1))' }}
                                />
                                {/* White tick overlaid on top of the seal's own check — no shadow, sits flat above it */}
                                <Check className="absolute inset-0 m-auto w-9 h-9 text-white" strokeWidth={3} />
                            </div>
                            <h2 className="text-2xl font-black text-slate-900 mt-6">Congratulations</h2>
                            <p className="text-xs font-medium text-slate-500 mt-2 leading-relaxed">
                                Your payment was successful.<br />Thank you for your business.
                            </p>
                        </div>

                        {/* Offer a free account to keep this receipt (not shown to someone already signed in) */}
                        <SaveReceiptCard businessName={ctx.organization?.name || ''} source="payment_link" className="mt-6" />

                        {/* Payment Details */}
                        <div className="mt-7 bg-gray-50 border border-neutral-200 rounded-2xl px-6 pt-4 pb-5">
                            <div className="flex items-center gap-2 mb-3">
                                <Wallet size={15} className="text-slate-900" />
                                <span className="text-xs font-bold text-zinc-600">Payment Details</span>
                            </div>
                            <div className="space-y-3">
                                <div className="flex justify-between items-center">
                                    <span className="text-xs text-zinc-600">Payment Method</span>
                                    <span className="text-xs font-semibold text-zinc-600">{checkoutMethod === 'card' ? 'Card' : checkoutMethod === 'moneywise' ? 'MoneyWise Pay' : 'Mobile Money'}</span>
                                </div>
                                {checkoutMethod !== 'moneywise' && <div className="flex justify-between items-center">
                                    <span className="text-xs text-zinc-600">Account Number</span>
                                    <span className="text-xs font-semibold text-zinc-600">{phone || ctx.customer_phone}</span>
                                </div>}
                                <div className="flex justify-between items-center">
                                    <span className="text-xs text-zinc-600">Account Name</span>
                                    <span className="text-xs font-bold text-zinc-600 text-right truncate max-w-[55%]">{ctx.customer_name}</span>
                                </div>
                            </div>
                        </div>

                        {/* Order Summary */}
                        <div className="mt-4 bg-gray-50 border border-gray-200 rounded-2xl px-6 py-4">
                            <div className="flex items-center gap-2 mb-3">
                                <ClipboardList size={15} className="text-slate-900" />
                                <span className="text-xs font-bold text-zinc-600">Order Summary</span>
                            </div>
                            <div className="space-y-2">
                                {linkItems.map((it, i) => (
                                    <div key={i} className="flex justify-between items-center gap-3">
                                        <span className="text-xs text-zinc-600 truncate">
                                            {it.name}
                                            {it.check_in && it.check_out ? ` · ${it.check_in} → ${it.check_out}` : it.quantity > 1 ? ` (x${it.quantity})` : ''}
                                        </span>
                                        <span className="text-xs text-zinc-600 flex-shrink-0">
                                            K{(it.unit_price * it.quantity).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                        </span>
                                    </div>
                                ))}
                                <div className="flex justify-between items-center gap-3">
                                    <span className="text-xs text-zinc-600">Transaction Cost</span>
                                    <span className="text-xs text-zinc-600 flex-shrink-0">
                                        K{processingFee.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                    </span>
                                </div>
                                <div className="border-t border-neutral-200 my-1" />
                                <div className="flex justify-between items-center gap-3">
                                    <span className="text-xs font-bold text-slate-900">Payment Total</span>
                                    <span className="text-xs font-bold text-slate-900 flex-shrink-0">
                                        K{totalPayable.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                    </span>
                                </div>
                            </div>
                        </div>

                        <p className="text-center text-[10px] font-semibold text-slate-300 mt-4">
                            Receipt No: {receiptNumber ? `#${receiptNumber}` : currentReference.replace('-PL', '')}
                        </p>
                    </div>
                )}

                {step === 'ERROR' && (
                    <div className="p-8 text-center min-h-[450px] flex flex-col justify-center">
                        <div className="mx-auto w-16 h-16 bg-rose-100 text-rose-600 rounded-full flex items-center justify-center mb-4">
                            <AlertCircle size={32} />
                        </div>
                        <h3 className="text-base font-black text-slate-900 uppercase tracking-wider">
                            {errorInfo?.title || 'Unable to load link'}
                        </h3>
                        <p className="text-xs text-slate-500 max-w-xs mx-auto leading-relaxed font-semibold mt-3">
                            {errorInfo?.message || 'We couldn’t load this payment link right now. Please try again in a moment.'}
                        </p>

                        {errorInfo?.tips && errorInfo.tips.length > 0 && (
                            <div className="text-left bg-slate-50 border border-slate-100/50 rounded-2xl p-4 max-w-xs mx-auto space-y-2 mt-5">
                                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">What you can try</p>
                                <ul className="space-y-1.5">
                                    {errorInfo.tips.map((tip, i) => (
                                        <li key={i} className="flex items-start gap-2 text-[11px] font-medium text-slate-500 leading-relaxed">
                                            <span className="mt-1.5 h-1 w-1 rounded-full bg-slate-300 flex-shrink-0" />
                                            <span>{tip}</span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}

                        {(errorInfo?.retry ?? true) && (
                            <button
                                onClick={loadContext}
                                className="mt-6 w-full bg-slate-950 hover:bg-[#0B57D0] text-white py-4 rounded-2xl font-black text-xs uppercase tracking-[0.15em] transition-all shadow-lg flex items-center justify-center gap-2"
                            >
                                <RefreshCw size={14} /> Try Again
                            </button>
                        )}
                        {errorInfo?.code && (
                            <p className="mt-3 text-[9px] font-mono text-slate-300 tracking-wide select-all">{errorInfo.code}</p>
                        )}
                    </div>
                )}
            </div>

            {/* Hidden on the premium processing screen (own header) and on mobile during
                the full-bleed post-pay steps, where it would push past the viewport. */}
            {!(step === 'VERIFYING' && displayPaymentPhase) && (
                <div className={`mt-8 text-center space-y-2 ${isRemainingAppStep ? 'hidden sm:block' : ''}`}>
                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center justify-center space-x-1.5">
                        <Building2 size={12} />
                        <span>Secured by MoneyWise Ledger Gateway</span>
                    </p>
                    <p className="text-[9px] font-medium text-slate-400">
                        Terms & Privacy Apply. Payments are processed securely via Lenco.
                    </p>
                </div>
            )}

            {(() => {
                const paid = (step === 'VERIFYING' && paymentPhase === 'success') || step === 'SUCCESS';
                const back = paid && ctx ? buildReturnUrl(ctx.redirect_url, ctx.link_id) : null;
                return back && ctx ? <ReturnToMerchant href={back} merchant={ctx.organization.name || 'the merchant'} /> : null;
            })()}
        </div>
    );
};
