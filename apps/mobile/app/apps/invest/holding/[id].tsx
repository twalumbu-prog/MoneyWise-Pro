import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react-native';
import { investmentService, type InvestmentWithdrawal } from 'core';
import { useMyInvestments, WITHDRAWALS_KEY } from '../../../../src/hooks/useMyInvestments';
import { INVESTMENTS_KEY } from '../../../../src/components/home/insights/InvestmentsSlide';
import { useInvestorAccounts } from '../../../../src/hooks/useInvestorAccounts';
import { useInvestProviders } from '../../../../src/hooks/useInvestProviders';
import { useFundSeries } from '../../../../src/hooks/useFundSeries';
import { changeInk, formatDay, formatNav, parseFundFacts } from '../../../../src/lib/fundFacts';
import { money, signedMoney, signedPct } from '../../../../src/lib/holdingFacts';
import { DepositRow } from '../../../../src/components/invest/DepositRow';
import { WithdrawalRow } from '../../../../src/components/invest/WithdrawalRow';
import { WithdrawFlow } from '../../../../src/components/invest/WithdrawFlow';
import { ValueChart } from '../../../../src/components/invest/ValueChart';
import { FundSections } from '../../../../src/components/invest/FundSections';
import { InvestLogo } from '../../../../src/components/invest/InvestLogo';
import { AnimatedSegmented, AnimatedTabContent } from '../../../../src/components/AnimatedTabs';
import { PrimaryButton } from '../../../../src/components/payments/PrimaryButton';
import { ScreenHeader } from '../../../../src/components/ScreenHeader';
import { hapticTick } from '../../../../src/lib/haptics';
import { cardBorder, colors, fonts, radius, textQuiet } from '../../../../src/theme/tokens';

const TABS = [{ value: 'history', label: 'History' }, { value: 'fund', label: 'About the fund' }] as const;

/** One fund the person holds: what it is worth and how it got there, every deposit and withdrawal, and what the fund is. */
export default function HoldingScreen() {
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const qc = useQueryClient();
    const { id } = useLocalSearchParams<{ id: string }>();
    const { portfolio, withdrawals } = useMyInvestments();
    const position = portfolio.data?.positions?.find((p) => p.fundId === id);
    const providers = useInvestProviders();
    const mine = withdrawals.filter((w) => w.fundId === id && w.status !== 'CANCELLED');
    const provider = providers.find((p) => p.investmentTargetId === (position?.targetId ?? mine[0]?.targetId));
    const { accountFor } = useInvestorAccounts();
    const account = accountFor(provider?.investmentTargetId);
    const { data: series } = useFundSeries(id);
    const [open, setOpen] = useState(false);
    const [closing, setClosing] = useState(false);
    const [tab, setTab] = useState<'history' | 'fund'>('history');

    const company = provider?.name ?? series?.company?.name ?? 'the company';
    const short = company.split(' ')[0];
    const facts = parseFundFacts(series?.facts?.description);
    const pending = mine.find((w) => w.status === 'PENDING');
    const canAsk = account?.status === 'ACTIVE' && !!account.accountNumber;
    const purchases = position?.purchases ?? [];

    const run = (w: InvestmentWithdrawal, action: 'CONFIRM' | 'CANCEL' | 'REOPEN') => {
        setClosing(true);
        investmentService.closeWithdrawal(w.id, action)
            .then(() => Promise.all([qc.invalidateQueries({ queryKey: [WITHDRAWALS_KEY] }), qc.invalidateQueries({ queryKey: INVESTMENTS_KEY })]))
            .catch((e: any) => Alert.alert('That didn’t work', e?.message || 'Please try again.'))
            .finally(() => setClosing(false));
    };
    const ASK = {
        CONFIRM: ['Is the money in your bank?', `This marks ${'{amount}'} as received and takes it off your investment.`, 'Yes, it is'],
        CANCEL: ['Cancel this request?', `We’ll email ${company} to cancel it.`, 'Cancel request'],
        REOPEN: ['Put this back to pending?', 'It goes back on your investment, and any payment we matched won’t be used again.', 'Put back to pending'],
    } as const;
    const close = (w: InvestmentWithdrawal) => (action: keyof typeof ASK) => {
        const [title, body, yes] = ASK[action];
        Alert.alert(title, body.replace('{amount}', money(w.amount)), [{ text: 'Not now', style: 'cancel' }, { text: yes, style: action === 'CANCEL' ? 'destructive' : 'default', onPress: () => run(w, action) }]);
    };

    return (
        <View style={s.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <ScreenHeader
                title={position?.name ?? series?.fund.name ?? 'My investment'}
                right={provider && <View style={s.logo} accessible accessibilityLabel={company}><InvestLogo logo={provider.logo} size={34} /></View>}
            />
            {!position && !mine.length ? (
                <View style={s.empty}>
                    {portfolio.isPending ? <ActivityIndicator color={colors.blue} /> : <Text style={s.quiet}>We couldn’t find this investment.</Text>}
                </View>
            ) : (
                <>
                    <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
                        <View style={s.hero}>
                            <Text style={s.quiet}>Current value</Text>
                            <Text style={s.big} numberOfLines={1} adjustsFontSizeToFit>{money(position?.value ?? 0)}</Text>
                            {!!position && (
                                <Text style={[s.quiet, position.stale && { color: colors.warn }]}>
                                    <Text style={{ fontFamily: fonts.bodyBold, color: changeInk(position.gain) }}>{signedMoney(position.gain)} ({signedPct(position.gainPct)})</Text> · price of {formatDay(position.asOf)}
                                </Text>
                            )}
                        </View>

                        {!!position && <ValueChart purchases={purchases} points={series?.points ?? []} />}

                        {!!position && (
                            <View style={s.stats}>
                                <Stat label="Put in" value={money(position.invested)} />
                                <Stat label="Units" value={position.units.toLocaleString('en-ZM', { maximumFractionDigits: 2 })} />
                                <Stat label="Price now" value={formatNav(position.latestNav)} />
                            </View>
                        )}

                        <AnimatedSegmented
                            value={tab} onChange={(v) => { hapticTick(); setTab(v as 'history' | 'fund'); }}
                            trackStyle={s.track} itemStyle={s.trackItem} indicatorStyle={s.indicator}
                            items={TABS.map((t) => ({ value: t.value, label: t.label, content: <Text style={[s.trackText, tab === t.value && s.trackTextOn]}>{t.label}</Text> }))}
                        />

                        <AnimatedTabContent tabKey={tab} index={tab === 'fund' ? 1 : 0}>
                            {tab === 'history' ? (
                                <View style={s.card}>
                                    {mine.map((w, i) => <WithdrawalRow key={w.id} w={w} company={short} busy={closing} first={i === 0} onClose={close(w)} />)}
                                    {[...purchases].reverse().map((p, i) => <DepositRow key={`${p.date}-${i}`} p={p} nav={position!.latestNav} points={series?.points ?? []} first={i === 0 && !mine.length} />)}
                                    {!mine.length && !purchases.length && <Text style={[s.quiet, { padding: 16 }]}>Your deposits aren’t listed yet.</Text>}
                                </View>
                            ) : (
                                <View>
                                    <Pressable onPress={() => router.push(`/apps/invest/product/${id}`)} style={s.more} accessibilityRole="button">
                                        <Text style={s.strong}>Price chart</Text>
                                        <ChevronRight size={16} color={colors.textFaint} />
                                    </Pressable>
                                    {!!series && <FundSections series={series} company={short} />}
                                </View>
                            )}
                        </AnimatedTabContent>
                    </ScrollView>
                    {!!position && (
                        <View style={[s.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
                            {!canAsk && <Text style={[s.quiet, { textAlign: 'center' }]}>Connect your {company} account number to withdraw.</Text>}
                            <PrimaryButton label={pending ? 'Withdrawal pending' : 'Withdraw'} disabled={!!pending || !canAsk} onPress={() => setOpen(true)} />
                        </View>
                    )}
                    {!!position && <WithdrawFlow visible={open} onClose={() => setOpen(false)} position={position} company={company} logo={provider?.logo} period={facts.period} earlyFee={facts.fees.find((f) => f.label === 'early withdrawal')?.value} />}
                </>
            )}
        </View>
    );
}

const Stat = ({ label, value }: { label: string; value: string }) => (
    <View style={s.stat}>
        <Text style={s.statLabel}>{label}</Text>
        <Text style={s.statValue} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
    </View>
);

const s = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.surface },
    logo: { width: 42, height: 42, borderRadius: 13, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
    scroll: { paddingBottom: 32, gap: 18 },
    empty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    hero: { alignItems: 'center', gap: 2, paddingHorizontal: 20, paddingTop: 4 },
    big: { fontFamily: fonts.bodyBold, fontSize: 44, lineHeight: 54, color: colors.text, fontVariant: ['tabular-nums'] },
    quiet: { fontFamily: fonts.body, fontSize: 14, lineHeight: 20, color: textQuiet },
    strong: { fontFamily: fonts.bodyMedium, fontSize: 16, color: colors.text },
    stats: { flexDirection: 'row', marginHorizontal: 16, paddingVertical: 14, borderRadius: radius.lg, borderWidth: 1, borderColor: cardBorder },
    stat: { flex: 1, alignItems: 'center', gap: 2, paddingHorizontal: 6 },
    statLabel: { fontFamily: fonts.body, fontSize: 13, color: textQuiet },
    statValue: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.text, fontVariant: ['tabular-nums'] },
    track: { flexDirection: 'row', marginHorizontal: 16, padding: 4, backgroundColor: '#EDEEF2', borderRadius: radius.pill },
    trackItem: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill },
    indicator: { backgroundColor: colors.surface, borderRadius: radius.pill, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
    trackText: { fontFamily: fonts.bodyBold, fontSize: 14, color: textQuiet },
    trackTextOn: { color: colors.text },
    card: { marginHorizontal: 16, borderRadius: radius.lg, borderWidth: 1, borderColor: cardBorder, overflow: 'hidden' },
    more: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 10 },
    footer: { paddingHorizontal: 20, paddingTop: 12, gap: 8 },
});
