import { useEffect, useRef, useState } from 'react';
import {
    View, Text, TextInput, Pressable, ScrollView, StyleSheet, Modal, ActivityIndicator, KeyboardAvoidingView,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { X, Repeat, Smartphone, Wallet } from 'lucide-react-native';
import { cashbookService, lencoService, investmentService, formatKwacha } from 'core';
import type { InvestProduct, InvestProvider } from '../../data/investCatalog';
import { PaymentWaitingScreen, type PaymentPhase } from '../payments/PaymentWaitingScreen';
import { AmountDisplay, Keypad } from '../payments/AmountPad';
import { WalletDropdown } from '../payments/WalletDropdown';
import { StepHeader } from '../payments/StepHeader';
import { StepTransition } from '../payments/StepTransition';
import { PrimaryButton } from '../payments/PrimaryButton';
import { RecipientCard } from '../payments/RecipientCard';
import { useMomoHolder } from '../payments/MobileMoneyNumberField';
import { FIELD_ICON, fieldStyles } from '../payments/fields';
import { AnimatedSegmented, AnimatedTabContent } from '../AnimatedTabs';
import { InvestLogo } from './InvestLogo';
import { InvestSuccess } from './InvestSuccess';
import { useMobileMoneyCollection } from '../../hooks/useMobileMoneyCollection';
import { hapticImpact, hapticTick } from '../../lib/haptics';
import { colors, fonts, radius, textQuiet } from '../../theme/tokens';
import { useFinishToGrow } from '../../lib/goToGrow';

type Step = 'METHOD' | 'AMOUNT' | 'PAY' | 'WAITING' | 'ACTIVATING' | 'SUCCESS';
type Method = 'AUTO_INVEST' | 'DEPOSIT';
type PayMethod = 'WALLET' | 'MOBILE_MONEY' | 'CARD';

interface WalletOption { id: string; name: string; balance: number }

function parsePrice(priceStr: string): number {
    return parseFloat(priceStr.replace(/[K,]/g, '')) || 0;
}

function genReference(): string {
    return `INV${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
}

const QUICK_AMOUNTS = [100, 500, 1000, 2500];
const STEP_ORDER: Step[] = ['METHOD', 'AMOUNT', 'PAY', 'WAITING', 'ACTIVATING', 'SUCCESS'];
const PAY_METHODS: { value: PayMethod; label: string }[] = [{ value: 'WALLET', label: 'MoneyWise' }, { value: 'MOBILE_MONEY', label: 'Mobile money' }, { value: 'CARD', label: 'Card' }];
/** What was typed or pasted, as a local number: 0971234567. */
const localPhone = (text: string) => { const d = text.replace(/\D/g, '').replace(/^260/, '0'); return (d && !d.startsWith('0') ? `0${d}` : d).slice(0, 10); };

/**
 * Paying into a fund, laid out like Send: the amount and the wallet it comes from, then how to pay, then the result.
 * Companies that aren't real yet still use timers in place of a payment.
 */
export const InvestPaymentFlow: React.FC<{
    visible: boolean;
    onClose: () => void;
    product: InvestProduct;
    provider: InvestProvider;
    /** The investor's account number with this company, shown so they can see what they're investing under. */
    accountNumber?: string | null;
}> = ({ visible, onClose, product, provider, accountNumber }) => {
    const insets = useSafeAreaInsets();
    const router = useRouter();
    const [step, setStep] = useState<Step>('METHOD');
    const [method, setMethod] = useState<Method>('DEPOSIT');
    const [amountStr, setAmountStr] = useState('');
    const [shake, setShake] = useState(0);
    const [payMethod, setPayMethod] = useState<PayMethod>('WALLET');
    const [selectedWalletId, setSelectedWalletId] = useState<string>('');
    const [phone, setPhone] = useState('');
    const [phase, setPhase] = useState<PaymentPhase>('initiating');
    const [elapsed, setElapsed] = useState(0);
    const [reference, setReference] = useState('');
    const [payError, setPayError] = useState<string | null>(null);
    const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
    const elapsedInterval = useRef<ReturnType<typeof setInterval> | null>(null);
    const cancelledRef = useRef(false);
    const collection = useMobileMoneyCollection({
        storageKey: `invest:${provider.investmentTargetId || provider.walletId || provider.name}`,
        // Book it now; if the deposit hasn't reconciled yet the server sweep does it.
        onConfirmed: (ref) => investmentService.confirm(ref),
    });

    const { data: wallets = [] } = useQuery({
        queryKey: ['wallets-payment-flow'],
        queryFn: async (): Promise<WalletOption[]> => {
            const data = await cashbookService.getWallets();
            return (data || []).map((w: any) => ({ id: w.id, name: w.name, balance: Number(w.balance) || 0 }));
        },
        enabled: visible,
    });

    const unitPrice = parsePrice(product.price);
    const isUnitTrust = product.type === 'UNIT_TRUST';
    const amount = parseFloat(amountStr) || 0;
    const minimum = Number(product.minDeposit) || 0;
    const belowMinimum = amount > 0 && amount < minimum;
    const units = isUnitTrust && unitPrice > 0 ? amount / unitPrice : 0;
    const phoneReady = phone.length === 10;
    const { operator, holder, resolving, resolveFailed } = useMomoHolder(phoneReady ? phone : '', step === 'PAY' && payMethod === 'MOBILE_MONEY');
    const selectedWallet = wallets.find((w) => w.id === selectedWalletId) || null;
    const shortBy = selectedWallet ? Math.max(0, Math.round((amount - selectedWallet.balance) * 100) / 100) : 0;

    useEffect(() => {
        if (!visible) return;
        // Monthly investing isn't ready for real companies, so there is only one way to pay in: go straight to the amount.
        setStep(provider.isReal ? 'AMOUNT' : 'METHOD');
        setMethod('DEPOSIT');
        setAmountStr('');
        setPayMethod('WALLET');
        setPhone('');
        setPhase('initiating');
        setElapsed(0);
        setReference('');
        setPayError(null);
        cancelledRef.current = false;
        return () => {
            timers.current.forEach(clearTimeout);
            timers.current = [];
            if (elapsedInterval.current) clearInterval(elapsedInterval.current);
        };
    }, [visible]);

    // A real deposit still in flight from last time: go straight back to watching it.
    useEffect(() => {
        if (!visible || !provider.isReal || !collection.phase) return;
        setStep((st) => (st === 'WAITING' || st === 'SUCCESS' ? st : 'WAITING'));
        setPayMethod('MOBILE_MONEY');
        if (collection.reference) setReference(collection.reference);
        if (collection.amount && !amountStr) setAmountStr(String(collection.amount));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [visible, collection.phase]);

    useEffect(() => {
        if (wallets.length > 0 && !selectedWalletId) setSelectedWalletId(wallets[0].id);
    }, [wallets, selectedWalletId]);

    // One celebration, not two: once the money arrives, go straight to the result.
    useEffect(() => {
        if (step === 'WAITING' && provider.isReal && collection.phase === 'success') setStep('SUCCESS');
    }, [step, collection.phase, provider.isReal]);

    const clearTimers = () => {
        timers.current.forEach(clearTimeout);
        timers.current = [];
        if (elapsedInterval.current) clearInterval(elapsedInterval.current);
    };

    const startDepositSimulation = () => {
        setReference(genReference());
        setStep('WAITING');
        setPhase('initiating');
        setElapsed(0);
        elapsedInterval.current = setInterval(() => setElapsed((e) => e + 1), 1000);
        timers.current.push(setTimeout(() => setPhase('confirm'), 1400));
        timers.current.push(setTimeout(() => setPhase('polling'), 3200));
        timers.current.push(setTimeout(() => { clearTimers(); setStep('SUCCESS'); }, 5800));
    };

    /**
     * Real deposit into provider.walletId — same server-initiated mobile-money
     * collection QuickPay/lenco-transfer.tsx use, just against the investment
     * target's wallet (cross-org, hence the public/*-scoped endpoints) instead
     * of the caller's own.
     */
    const startRealDeposit = async () => {
        if (!provider.walletId || !provider.organizationId || !operator) return;
        setPayError(null);
        setStep('WAITING');
        const ok = await collection.start({
            tag: 'INV',
            organizationId: provider.organizationId,
            walletId: provider.walletId,
            amount,
            phone,
            operator,
            prepare: async (ref) => {
                setReference(ref);
                // Register who is paying first, so the deposit is booked to this organization
                // (asset + owner contribution) automatically once it lands.
                if (provider.investmentTargetId) {
                    await investmentService.recordIntent(ref, provider.investmentTargetId, amount, product.name);
                }
                await lencoService.logPublicWalletDepositIntent(ref, `Investment deposit into ${provider.name}`, amount, provider.walletId!);
            },
        });
        if (!ok) setStep('PAY');
    };

    const startAutoInvestActivation = () => {
        setReference(genReference());
        setStep('ACTIVATING');
        timers.current.push(setTimeout(() => setStep('SUCCESS'), 1400));
    };

    const startWalletPayment = () => {
        setReference(genReference());
        setStep('ACTIVATING');
        timers.current.push(setTimeout(() => setStep('SUCCESS'), 1200));
    };

    /** Real ledger transfer from the caller's own wallet into the investment target's wallet. */
    const startRealWalletPayment = async () => {
        if (!selectedWallet || !provider.investmentTargetId) return;
        const ref = genReference();
        setReference(ref);
        setPayError(null);
        setStep('ACTIVATING');
        try {
            await investmentService.walletTransfer(
                selectedWallet.id,
                provider.investmentTargetId,
                amount,
                `Investment: ${selectedWallet.name} ➜ ${provider.name}`,
                product.name,
            );
            setStep('SUCCESS');
        } catch (e: any) {
            setPayError(e?.message ?? 'Failed to transfer funds. Please try again.');
            setStep('PAY');
        }
    };

    const handleAmountCta = (pay: PayMethod = 'WALLET') => {
        if (amount <= 0 || belowMinimum) return;
        if (method !== 'DEPOSIT') { startAutoInvestActivation(); return; }
        setPayError(null); setPayMethod(pay); setStep('PAY');
    };

    const handlePayCta = () => {
        if (provider.isReal) {
            if (payMethod === 'WALLET') startRealWalletPayment();
            else if (payMethod === 'MOBILE_MONEY') startRealDeposit();
            return;
        }
        if (payMethod === 'WALLET') startWalletPayment();
        else if (payMethod === 'MOBILE_MONEY') startDepositSimulation();
    };

    const handleCancelWaiting = () => {
        cancelledRef.current = true;
        clearTimers();
        if (provider.isReal) lencoService.cancelCollection(reference).catch(() => {});
        setStep('PAY');
    };

    const finishToGrow = useFinishToGrow();
    const handleClose = () => { cancelledRef.current = true; clearTimers(); if (collection.phase !== 'confirm' && collection.phase !== 'polling') collection.reset(); onClose(); };

    const charge = Math.max(1, Math.round(amount * 0.01 * 100) / 100);
    const payDisabled =
        payMethod === 'CARD' ||
        (payMethod === 'MOBILE_MONEY' && (!operator || !holder || resolving)) ||
        (payMethod === 'WALLET' && (!selectedWallet || shortBy > 0));

    const methodLabel = method === 'AUTO_INVEST'
        ? 'Auto-Invest'
        : payMethod === 'WALLET' ? selectedWallet?.name ?? 'MoneyWise'
        : payMethod === 'MOBILE_MONEY' ? 'Mobile money' : 'Card';

    const units2 = units.toLocaleString(undefined, { maximumFractionDigits: 2 });
    const logo = <View style={styles.logo} accessible accessibilityLabel={provider.name}><InvestLogo logo={provider.logo} size={40} /></View>;

    return (
        <Modal visible={visible} animationType="slide" onRequestClose={handleClose} presentationStyle="fullScreen">
            <View style={styles.root}>
            <StepTransition step={step} index={STEP_ORDER.indexOf(step)}>
                {step === 'METHOD' && (
                    <View style={styles.methodSheet}>
                        <View style={styles.sheetHandle} />
                        <View style={styles.sheetHeader}>
                            <Text style={styles.sheetTitle} numberOfLines={1}>Invest in {product.name}</Text>
                            <Pressable onPress={handleClose} hitSlop={8}><X size={18} color={colors.textFaint} /></Pressable>
                        </View>
                        <Text style={styles.sheetSub}>
                            {accountNumber ? `Account ${accountNumber} · ` : ''}Choose how you'd like to fund this investment.
                        </Text>

                        {/* Recurring contributions aren't wired to real money yet, so a real company
                            can't offer them — better an honest "coming soon" than a fake success. */}
                        <Pressable
                            style={[styles.methodOption, provider.isReal && { opacity: 0.5 }]}
                            disabled={!!provider.isReal}
                            onPress={() => { setMethod('AUTO_INVEST'); setStep('AMOUNT'); }}
                        >
                            <View style={[styles.methodIcon, { backgroundColor: colors.tabActiveBg }]}>
                                <Repeat size={20} color={colors.blue} />
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={styles.methodTitle}>Auto-Invest</Text>
                                <Text style={styles.methodDesc}>{provider.isReal ? 'Coming soon' : 'Recurring scheduled contributions'}</Text>
                            </View>
                        </Pressable>

                        <Pressable style={styles.methodOption} onPress={() => { setMethod('DEPOSIT'); setStep('AMOUNT'); }}>
                            <View style={[styles.methodIcon, { backgroundColor: '#ECFDF5' }]}>
                                <Wallet size={20} color={colors.blue} />
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={styles.methodTitle}>Deposit</Text>
                                <Text style={styles.methodDesc}>Fund instantly via mobile money</Text>
                            </View>
                        </Pressable>
                    </View>
                )}

                {step === 'AMOUNT' && (
                    <>
                        <StepHeader title={product.name} close={!!provider.isReal} onBack={() => (provider.isReal ? handleClose() : setStep('METHOD'))} right={logo} />
                        <View style={[styles.padScreen, { paddingBottom: insets.bottom + 12 }]}>
                            <View style={styles.amountArea}>
                                <AmountDisplay value={amountStr} shake={shake} tone={shortBy > 0 ? 'over' : 'normal'} />
                                {/* One line that says the most useful thing right now, so the page never jumps. */}
                                <Text style={[styles.hint, shortBy > 0 && styles.over]}>
                                    {belowMinimum ? `The smallest amount is K${minimum.toLocaleString()}`
                                        : shortBy > 0 ? `${formatKwacha(shortBy)} more than this wallet has`
                                            : units > 0 ? `About ${units2} units at ${product.price}`
                                                : isUnitTrust && unitPrice > 0 ? `One unit is ${product.price}` : minimum > 0 ? `From K${minimum.toLocaleString()}` : ' '}
                                </Text>
                                <WalletDropdown wallets={wallets} selectedId={selectedWalletId} onSelect={setSelectedWalletId} />
                                <View style={styles.chips}>
                                    {QUICK_AMOUNTS.filter((q) => q >= minimum).slice(0, 4).map((q) => (
                                        <Pressable key={q} onPress={() => { hapticImpact('Light'); setAmountStr(String(q)); }} style={[styles.chip, amount === q && styles.chipOn]} accessibilityRole="button" accessibilityLabel={`K${q}`}>
                                            <Text style={[styles.chipText, amount === q && styles.chipTextOn]}>K{q.toLocaleString()}</Text>
                                        </Pressable>
                                    ))}
                                </View>
                            </View>
                            <Keypad value={amountStr} onChange={setAmountStr} onRefused={() => setShake((n) => n + 1)} />
                            {shortBy > 0 && !belowMinimum && method === 'DEPOSIT'
                                ? <PrimaryButton label="Pay with mobile money" onPress={() => handleAmountCta('MOBILE_MONEY')} />
                                : <PrimaryButton label={amount <= 0 ? 'Enter an amount' : method === 'DEPOSIT' ? 'Next' : 'Start'} disabled={amount <= 0 || belowMinimum} onPress={() => handleAmountCta()} />}
                        </View>
                    </>
                )}

                {step === 'PAY' && (
                    <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
                        <StepHeader title={`Invest ${formatKwacha(amount)}`} onBack={() => setStep('AMOUNT')} right={logo} />
                        <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.payScroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
                            <AnimatedSegmented
                                value={payMethod}
                                onChange={(v) => { hapticTick(); setPayError(null); collection.setError(null); setPayMethod(v as PayMethod); }}
                                trackStyle={styles.track} indicatorStyle={styles.indicator} itemStyle={styles.trackItem}
                                items={PAY_METHODS.map((m) => ({ value: m.value, label: m.label, content: <Text style={[styles.trackText, payMethod === m.value && styles.trackTextOn]}>{m.label}</Text> }))}
                            />
                            <AnimatedTabContent tabKey={payMethod} index={PAY_METHODS.findIndex((m) => m.value === payMethod)} style={{ gap: 16 }}>
                                {payMethod === 'WALLET' && (
                                    <View style={{ gap: 8 }}>
                                        <Text style={styles.label}>Pay from</Text>
                                        <WalletDropdown align="stretch" wallets={wallets} selectedId={selectedWalletId} onSelect={setSelectedWalletId} />
                                        {shortBy > 0 && <Text style={styles.over}>{formatKwacha(shortBy)} more than this wallet has</Text>}
                                    </View>
                                )}

                                {payMethod === 'MOBILE_MONEY' && (
                                    <View style={{ gap: 8 }}>
                                        <Text style={styles.label}>Your mobile money number</Text>
                                        {phoneReady ? (
                                            <RecipientCard
                                                name={holder || (operator ? 'We couldn’t check this number' : 'This isn’t a Zambian mobile number')}
                                                kind={operator ? { method: 'MOBILE', bankCode: operator } : undefined}
                                                line={phone}
                                                state={holder ? 'verified' : operator && (resolving || !resolveFailed) ? 'checking' : 'problem'}
                                                onClear={() => setPhone('')}
                                            />
                                        ) : (
                                            <View style={fieldStyles.box}>
                                                <Smartphone size={FIELD_ICON} color={colors.textFaint} />
                                                <TextInput
                                                    style={[fieldStyles.input, styles.number]} value={phone} onChangeText={(t) => setPhone(localPhone(t))} keyboardType="phone-pad" autoFocus
                                                    placeholder="097XXXXXXX" placeholderTextColor={colors.textFaint} accessibilityLabel="Mobile money number"
                                                />
                                            </View>
                                        )}
                                        <Text style={styles.quiet}>{phoneReady && holder ? 'This phone will ask for your PIN to pay.' : 'Airtel, MTN or Zamtel'}</Text>
                                    </View>
                                )}

                                {payMethod === 'CARD' && <Text style={[styles.quiet, { textAlign: 'center', paddingVertical: 24 }]}>You can’t pay by card yet. Use MoneyWise or mobile money for now.</Text>}
                            </AnimatedTabContent>

                            {payMethod !== 'CARD' && (
                                <View style={styles.summary}>
                                    <SummaryRow label="Fund" value={product.name} />
                                    {isUnitTrust && units > 0 && <SummaryRow label="Units, about" value={units2} />}
                                    {!!accountNumber && <SummaryRow label={`${provider.name.split(' ')[0]} account`} value={accountNumber} />}
                                    {payMethod === 'MOBILE_MONEY' && <SummaryRow label="Mobile money fee, about" value={formatKwacha(charge)} />}
                                </View>
                            )}

                            {!!(payError || collection.error) && (
                                <View style={styles.payErrorCard} accessibilityRole="alert"><Text style={styles.payErrorText}>{payError || collection.error}</Text></View>
                            )}
                        </ScrollView>
                        <View style={[styles.payFooter, { paddingBottom: insets.bottom + 12 }]}>
                            {payMethod === 'WALLET' && shortBy > 0
                                ? <PrimaryButton label="Add money" onPress={() => { handleClose(); setTimeout(() => router.push({ pathname: '/wallet/deposit', params: { amount: String(Math.ceil(shortBy)) } }), 500); }} />
                                : <PrimaryButton label={payMethod === 'MOBILE_MONEY' && !phoneReady ? 'Enter your number' : `Invest ${formatKwacha(amount)}`} disabled={payDisabled} onPress={handlePayCta} />}
                        </View>
                    </KeyboardAvoidingView>
                )}

                {step === 'WAITING' && (
                    provider.isReal ? (
                        collection.phase ? (
                            <PaymentWaitingScreen
                                phase={collection.phase}
                                amount={collection.amount || amount}
                                businessName={provider.name}
                                payerPhone={collection.phone || phone}
                                operator={collection.operator || operator}
                                elapsedSeconds={collection.elapsed}
                                reference={collection.reference}
                                headerLabel="Invest"
                                doneLabel="Continue"
                                failureMessage={collection.failureMessage}
                                declined={collection.declined}
                                rechecking={collection.rechecking}
                                recheckNote={collection.recheckNote}
                                onRecheck={collection.recheck}
                                onRetry={() => { collection.reset(); setStep('PAY'); }}
                                onCancel={collection.cancel}
                                onDone={() => { collection.reset(); handleClose(); }}
                            />
                        ) : (
                            <View style={[styles.activatingRoot, { paddingTop: insets.top }]}>
                                <ActivityIndicator size="large" color={colors.blue} />
                                <Text style={styles.activatingText}>Starting payment…</Text>
                            </View>
                        )
                    ) : (
                        <PaymentWaitingScreen
                            phase={phase}
                            amount={amount}
                            businessName={provider.name}
                            payerPhone={phone}
                            operator={operator}
                            elapsedSeconds={elapsed}
                            reference={reference}
                            onCancel={handleCancelWaiting}
                            onDone={() => setStep('SUCCESS')}
                        />
                    )
                )}

                {step === 'ACTIVATING' && (
                    <View style={[styles.activatingRoot, { paddingTop: insets.top }]}>
                        <ActivityIndicator size="large" color={colors.blue} />
                        <Text style={styles.activatingText}>
                            {method === 'AUTO_INVEST' ? 'Activating Auto-Invest…' : `Paying from ${selectedWallet?.name || 'wallet'}…`}
                        </Text>
                    </View>
                )}

                {step === 'SUCCESS' && (
                    <InvestSuccess
                        title={method === 'AUTO_INVEST' ? 'Auto-invest is on' : 'Payment sent'}
                        amount={amount}
                        line={method === 'AUTO_INVEST' ? `to ${product.name} each month` : `to ${product.name}`}
                        note={method === 'AUTO_INVEST' ? undefined : `Your units are an estimate until ${provider.name} receives the money and confirms them.`}
                        rows={[
                            ...(isUnitTrust && units > 0 ? [{ label: 'Units, about', value: units2 }] : []),
                            { label: 'Paid with', value: methodLabel },
                            { label: 'Reference', value: reference },
                        ]}
                        onDone={() => { handleClose(); finishToGrow(() => undefined); }}
                    />
                )}
            </StepTransition>
            </View>
        </Modal>
    );
};

const SummaryRow: React.FC<{ label: string; value: string }> = ({ label, value }) => (
    <View style={styles.summaryRow}>
        <Text style={styles.summaryLabel}>{label}</Text>
        <Text style={styles.summaryValue} numberOfLines={1}>{value}</Text>
    </View>
);

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.surface },

    // METHOD
    methodSheet: { flex: 1, justifyContent: 'flex-end', paddingHorizontal: 24, paddingTop: 12, paddingBottom: 40, gap: 4 },
    sheetHandle: { width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border, alignSelf: 'center', marginBottom: 20 },
    sheetHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    sheetTitle: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 17, color: colors.text },
    sheetSub: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint, marginBottom: 18 },
    methodOption: {
        flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: radius.lg,
        borderWidth: 1, borderColor: colors.border, marginBottom: 12,
    },
    methodIcon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
    methodTitle: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    methodDesc: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint, marginTop: 2 },

    logo: { width: 44, height: 44, borderRadius: 14, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },

    // AMOUNT
    padScreen: { flex: 1, paddingHorizontal: 20, gap: 8 },
    amountArea: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 },
    hint: { minHeight: 20, fontFamily: fonts.body, fontSize: 14, lineHeight: 20, color: textQuiet, textAlign: 'center' },
    over: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#B42318' },
    chips: { flexDirection: 'row', gap: 8 },
    chip: { minHeight: 40, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
    chipOn: { backgroundColor: colors.chipActiveBg, borderColor: colors.textFaint },
    chipText: { fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.text },
    chipTextOn: { fontFamily: fonts.bodyBold },

    // PAY
    payScroll: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 24, gap: 20 },
    track: { flexDirection: 'row', padding: 4, backgroundColor: '#EDEEF2', borderRadius: radius.pill },
    trackItem: { flex: 1, minHeight: 42, justifyContent: 'center', borderRadius: radius.pill, alignItems: 'center' },
    indicator: { borderRadius: radius.pill, backgroundColor: colors.surface, shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
    trackText: { fontFamily: fonts.bodyBold, fontSize: 14, color: textQuiet },
    trackTextOn: { color: colors.text },
    label: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    number: { fontFamily: fonts.bodyMedium, fontSize: 17 },
    quiet: { fontFamily: fonts.body, fontSize: 14, lineHeight: 20, color: textQuiet },
    summary: { borderRadius: 20, borderWidth: 1, borderColor: colors.borderStrong, paddingHorizontal: 16, paddingVertical: 6 },
    summaryRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16, minHeight: 44 },
    summaryLabel: { fontFamily: fonts.body, fontSize: 14, color: textQuiet },
    summaryValue: { flexShrink: 1, fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text, textAlign: 'right' },
    payErrorCard: { backgroundColor: '#FEF2F2', borderRadius: radius.md, padding: 14 },
    payErrorText: { fontFamily: fonts.bodyMedium, fontSize: 14, color: '#B42318', lineHeight: 20 },
    payFooter: { paddingHorizontal: 20, paddingTop: 12, backgroundColor: colors.surface },

    // ACTIVATING
    activatingRoot: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 },
    activatingText: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text },

});
