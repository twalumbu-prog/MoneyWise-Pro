import { useEffect, useState } from 'react';
import { ActivityIndicator, Animated, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Landmark } from 'lucide-react-native';
import { investmentService, type FundPosition } from 'core';
import { useStrongConfirm } from '../../hooks/useStrongConfirm';
import { WITHDRAWALS_KEY } from '../../hooks/useMyInvestments';
import { insideMinimumTime, money } from '../../lib/holdingFacts';
import { hapticImpact, hapticSuccess } from '../../lib/haptics';
import { AmountDisplay, Keypad } from '../payments/AmountPad';
import { StepHeader } from '../payments/StepHeader';
import { StepTransition } from '../payments/StepTransition';
import { SuccessMark } from '../payments/SuccessMark';
import { PrimaryButton } from '../payments/PrimaryButton';
import { InvestLogo } from './InvestLogo';
import { colors, fonts, radius, textQuiet } from '../../theme/tokens';

type Step = 'AMOUNT' | 'REVIEW' | 'SENT';
const STEPS: Step[] = ['AMOUNT', 'REVIEW', 'SENT'];
const masked = (n: string) => (n.length > 4 ? `•••• ${n.slice(-4)}` : n);

/** Taking money out of a fund, laid out like Invest and Send: the amount, where it will be paid, then a request the company answers. */
export function WithdrawFlow({ visible, onClose, position, company, logo, period, earlyFee }: {
    visible: boolean; onClose: () => void; position: FundPosition; company: string; logo?: string; period?: string; earlyFee?: string;
}) {
    const insets = useSafeAreaInsets();
    const qc = useQueryClient();
    const { confirm, sheet } = useStrongConfirm();
    const [step, setStep] = useState<Step>('AMOUNT');
    const [typed, setTyped] = useState('');
    const [everything, setEverything] = useState(false);
    const [shake, setShake] = useState(0);
    const [error, setError] = useState<string | null>(null);
    const [draw] = useState(() => new Animated.Value(0));
    const registered = useQuery({ queryKey: ['withdrawal-bank', position.targetId], queryFn: () => investmentService.getRegisteredBank(position.targetId), enabled: visible, retry: false, staleTime: 60_000 });
    const bank = registered.data?.bank;

    useEffect(() => { if (visible) { setStep('AMOUNT'); setTyped(''); setEverything(false); setError(null); draw.setValue(0); } }, [visible, draw]);

    const value = everything ? position.value : Number(typed) || 0;
    const tooMuch = value > position.value + 0.005;
    const early = (position.purchases ?? []).some((p) => insideMinimumTime(p.date, period));
    const fee = earlyFee && !/^(0(\.0+)?%|no fee)$/i.test(earlyFee) ? earlyFee : null;

    const send = useMutation({
        mutationFn: () => investmentService.requestWithdrawal({ fundId: position.fundId, amount: value, everything }),
        onSuccess: () => {
            setStep('SENT'); hapticSuccess();
            Animated.timing(draw, { toValue: 1, duration: 600, delay: 200, useNativeDriver: false }).start();
            void qc.invalidateQueries({ queryKey: [WITHDRAWALS_KEY] });
        },
        onError: (e: any) => setError(e?.message || 'We couldn’t send the request. Please try again.'),
    });
    const submit = async () => {
        setError(null);
        if (await confirm(`Ask ${company} to pay you ${money(value)}`, 'You can cancel the request while it’s pending.')) send.mutate();
    };

    // Only the account registered with the company can be paid, so there is nothing to choose or type.
    const payTo = (
        <View style={s.bank} accessible>
            <View style={s.bankIcon}><Landmark size={20} color={colors.blue} /></View>
            <View style={{ flex: 1, gap: 2 }}>
                {registered.isPending ? <ActivityIndicator color={colors.blue} style={{ alignSelf: 'flex-start' }} />
                    : bank?.accountNumber ? <>
                        <Text style={s.strong}>{bank.bankName} {masked(bank.accountNumber)}</Text>
                        <Text style={s.quiet}>{bank.accountName || 'Your registered account'}</Text>
                    </> : <>
                        <Text style={s.strong}>Your registered bank account</Text>
                        <Text style={s.quiet}>The one {company} holds for you</Text>
                    </>}
            </View>
        </View>
    );
    const art = !!logo && <View style={s.logo}><InvestLogo logo={logo} size={34} /></View>;

    return (
        <Modal visible={visible} animationType="slide" onRequestClose={onClose} presentationStyle="fullScreen">
            <View style={s.root}>
                <StepTransition step={step} index={STEPS.indexOf(step)}>
                    {step === 'AMOUNT' && (
                        <>
                            <StepHeader title="Withdraw" close onBack={onClose} right={art} />
                            <View style={[s.pad, { paddingBottom: insets.bottom + 12 }]}>
                                <View style={s.amountArea}>
                                    <AmountDisplay value={everything ? String(position.value) : typed} shake={shake} tone={tooMuch ? 'over' : 'normal'} />
                                    <Text style={[s.hint, tooMuch && s.over]}>{tooMuch ? `${money(value - position.value)} more than you have here` : `${money(position.value)} in ${position.name}`}</Text>
                                    <Pressable onPress={() => { hapticImpact('Light'); setEverything(!everything); setTyped(''); }} style={[s.chip, everything && s.chipOn]} accessibilityRole="button" accessibilityState={{ selected: everything }}>
                                        <Text style={[s.chipText, everything && { color: colors.blue }]}>Withdraw everything</Text>
                                    </Pressable>
                                </View>
                                <Keypad value={everything ? '' : typed} onChange={(v) => { setEverything(false); setTyped(v); }} onRefused={() => setShake((n) => n + 1)} />
                                <PrimaryButton label={value > 0 ? 'Next' : 'Enter an amount'} disabled={!(value > 0) || tooMuch} onPress={() => setStep('REVIEW')} />
                            </View>
                        </>
                    )}

                    {step === 'REVIEW' && (
                        <>
                            <StepHeader title={`Withdraw ${money(value)}`} onBack={() => setStep('AMOUNT')} right={art} />
                            <ScrollView style={{ flex: 1 }} contentContainerStyle={s.review}>
                                <View style={{ gap: 8 }}>
                                    <Text style={s.label}>Paid to</Text>
                                    {payTo}
                                </View>
                                <View style={s.summary}>
                                    <Row label="From" value={position.name} />
                                    <Row label="Amount" value={everything ? `Everything, about ${money(value)}` : money(value)} />
                                    {!!period && <Row label="Minimum time" value={period} />}
                                    {!!fee && <Row label="Early withdrawal fee" value={fee} />}
                                </View>
                                {early && <Text style={[s.quiet, { color: colors.warn }]}>Some of this went in less than {period} ago, so {company} may charge a fee.</Text>}
                                <Text style={s.quiet}>We email this request to {company}. It stays pending until the money reaches your bank.</Text>
                                {!!error && <Text style={s.over}>{error}</Text>}
                            </ScrollView>
                            <View style={[s.footer, { paddingBottom: insets.bottom + 12 }]}>
                                <PrimaryButton label="Send request" busy={send.isPending} onPress={() => { void submit(); }} />
                            </View>
                        </>
                    )}

                    {step === 'SENT' && (
                        <View style={[s.sent, { paddingBottom: insets.bottom + 12 }]}>
                            <View style={s.sentBody}>
                                <SuccessMark draw={draw} size={84} />
                                <Text style={s.sentTitle}>Request sent</Text>
                                <Text style={s.sentText}>{money(value)} from {position.name} is pending. {company} pays your bank directly, and we’ve sent you a copy of the request.</Text>
                            </View>
                            <PrimaryButton label="Done" onPress={onClose} />
                        </View>
                    )}
                </StepTransition>
                {sheet}
            </View>
        </Modal>
    );
}

const Row = ({ label, value }: { label: string; value: string }) => (
    <View style={s.row}>
        <Text style={s.quiet}>{label}</Text>
        <Text style={s.rowValue}>{value}</Text>
    </View>
);

const s = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.surface },
    logo: { width: 44, height: 44, borderRadius: 14, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
    pad: { flex: 1, paddingHorizontal: 20, gap: 8 },
    amountArea: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 },
    hint: { minHeight: 20, fontFamily: fonts.body, fontSize: 14, lineHeight: 20, color: textQuiet, textAlign: 'center' },
    over: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#B42318' },
    chip: { minHeight: 40, paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
    chipOn: { borderColor: colors.blue },
    chipText: { fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.text },
    review: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 24, gap: 20 },
    label: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    bank: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 20, borderWidth: 1, borderColor: colors.borderStrong },
    bankIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.tabActiveBg, alignItems: 'center', justifyContent: 'center' },
    strong: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text },
    quiet: { fontFamily: fonts.body, fontSize: 14, lineHeight: 20, color: textQuiet },
    summary: { borderRadius: 20, borderWidth: 1, borderColor: colors.borderStrong, paddingHorizontal: 16, paddingVertical: 6 },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16, minHeight: 44 },
    rowValue: { flexShrink: 1, fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text, textAlign: 'right' },
    footer: { paddingHorizontal: 20, paddingTop: 12 },
    sent: { flex: 1, paddingHorizontal: 24 },
    sentBody: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
    sentTitle: { fontFamily: fonts.bodyBold, fontSize: 24, color: colors.text, marginTop: 8 },
    sentText: { fontFamily: fonts.body, fontSize: 15, lineHeight: 22, color: textQuiet, textAlign: 'center', borderRadius: radius.md },
});
