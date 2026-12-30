import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { investmentService, type FundPurchase } from 'core';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { findProduct } from '../../../../src/data/investCatalog';
import { useInvestProviders } from '../../../../src/hooks/useInvestProviders';
import { useInvestorAccounts } from '../../../../src/hooks/useInvestorAccounts';
import { useFundSeries } from '../../../../src/hooks/useFundSeries';
import { useAuth } from '../../../../src/context/AuthContext';
import { changeBetween, changeInk, dayNumber, formatChange, formatDay, formatNav } from '../../../../src/lib/fundFacts';
import { hapticTick } from '../../../../src/lib/haptics';
import { AnimatedSegmented } from '../../../../src/components/AnimatedTabs';
import { INVESTMENTS_KEY } from '../../../../src/components/home/insights/InvestmentsSlide';
import { FundChart, type FundChartView } from '../../../../src/components/invest/FundChart';
import { FundSections } from '../../../../src/components/invest/FundSections';
import { InvestLogo } from '../../../../src/components/invest/InvestLogo';
import { TypeLabel } from '../../../../src/components/invest/TypeLabel';
import { InvestPaymentFlow } from '../../../../src/components/invest/InvestPaymentFlow';
import { InvestAccountGate } from '../../../../src/components/invest/InvestAccountGate';
import { PrimaryButton } from '../../../../src/components/payments/PrimaryButton';
import { ScreenHeader } from '../../../../src/components/ScreenHeader';
import { colors, fonts, textQuiet } from '../../../../src/theme/tokens';

const RANGES: { label: string; say: string; days: number | null }[] = [
    { label: '1M', say: '1 month', days: 31 }, { label: '3M', say: '3 months', days: 92 }, { label: '6M', say: '6 months', days: 183 },
    { label: '1Y', say: '1 year', days: 365 }, { label: 'All', say: 'All prices', days: null },
];

const NONE: never[] = [];
const NO_PURCHASES: FundPurchase[] = [];
const EVERYTHING = { days: null }, THREE_MONTHS = { days: 92 };

/** One fund: its real prices behind the top of the page, then what the company says about it under headings. */
export default function InvestProductScreen() {
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { width, height } = useWindowDimensions();
    const { id } = useLocalSearchParams<{ id: string }>();
    const providers = useInvestProviders();
    const found = useMemo(() => findProduct(id ?? '', providers), [id, providers]);
    const { accountFor, isPending: accountsPending } = useInvestorAccounts();
    const { data: series, isPending, isError, refetch } = useFundSeries(id);
    const { organizationId } = useAuth();
    const { data: portfolio } = useQuery({ queryKey: [...INVESTMENTS_KEY, organizationId], queryFn: () => investmentService.getPortfolio(), enabled: !!organizationId, retry: false, staleTime: 60_000 });
    const position = portfolio?.positions?.find((p) => p.fundId === id);
    const purchases = position?.purchases ?? NO_PURCHASES;
    const [flowOpen, setFlowOpen] = useState(false);
    const [gateOpen, setGateOpen] = useState(false);

    /** Highlighted range, and where the chart was last told to go. Zooming with two fingers clears only the first. */
    const [label, setLabel] = useState<string | null>(null);
    const [glide, setGlide] = useState<{ days: number | null } | null>(null);
    const [view, setView] = useState<FundChartView | null>(null);
    const [zoomed, setZoomed] = useState(false);
    const onZoom = useCallback(() => setZoomed(true), []);

    const points = series?.points ?? NONE;
    const heroH = Math.round(Math.min(520, Math.max(360, height * 0.52)));

    if (!found && !series) {
        return (
            <View style={s.root}>
                <Stack.Screen options={{ headerShown: false }} />
                <ScreenHeader title="Invest" />
                <View style={s.empty}>
                    {isPending ? <ActivityIndicator color={colors.blue} /> : <>
                        <Text style={s.emptyText}>We couldn’t open this fund.</Text>
                        <Pressable onPress={() => { void refetch(); }} hitSlop={12}><Text style={s.retry}>Try again</Text></Pressable>
                    </>}
                </View>
            </View>
        );
    }

    const provider = found?.provider, product = found?.product;
    const company = provider?.name ?? series?.company?.name ?? 'the company';
    const short = company.split(' ')[0];
    const account = accountFor(provider?.investmentTargetId);
    const canInvest = !!provider?.isReal && (provider.requiresAccount === false || account?.status === 'ACTIVE');
    const minimum = series?.fund.minDeposit;

    const name = product?.name ?? series?.fund.name ?? 'Invest';
    const risk = series?.fund.risk?.replace(/\s*risk$/i, '');
    const last = points[points.length - 1];
    const buy = view?.bought != null ? purchases[view.bought] : null;
    const held = view?.held != null ? points[view.held] : null;
    const shown = held ?? last;
    const from = view && view.from >= 0 ? points[view.from] : points[0], to = view && view.to >= 0 ? points[view.to] : last;
    const days = points.length > 1 ? dayNumber(last.date) - dayNumber(points[0].date) : 0;
    const ranges = RANGES.filter((r) => r.days == null || r.days < days);

    // Opens on the last three months when there is more history than that; an older gap would otherwise fill the first view.
    const start = ranges.find((r) => r.label === '3M') ?? ranges[ranges.length - 1];
    const on = zoomed ? null : label ?? start.label;

    // Growth is always between two real prices, and always says which.
    let growth = '', pct: number | null = null;
    if (buy) growth = `You put in K${buy.amount.toLocaleString()} on ${formatDay(buy.date)}`;
    else if (held) growth = `Price on ${formatDay(held.date)}`;
    else if (view && view.from < 0) growth = 'No prices in this period';
    else if (from && to && from !== to) {
        pct = changeBetween(from, to);
        growth = to === last ? `since ${formatDay(from.date)}` : `from ${formatDay(from.date)} to ${formatDay(to.date)}`;
    }
    else if (from) growth = 'One price in this period';

    const note = !provider ? '' : !provider.isReal ? `${company} isn’t open for investing here yet`
        : accountsPending ? ' '
            : canInvest ? ''
                : account?.status === 'PENDING_REVIEW' ? `${short} is reviewing your application`
                    : account ? `Your ${short} account needs attention` : `You need a ${short} account. You can apply here.`;

    return (
        <GestureHandlerRootView style={s.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <ScreenHeader
                title={name}
                right={provider && <View style={s.logo} accessible accessibilityLabel={company}><InvestLogo logo={provider.logo} size={40} /></View>}
            />

            <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
                <View style={{ height: heroH }}>
                    {points.length > 1 && (
                        <FundChart points={points} purchases={purchases} width={width} height={heroH} top={128} bottom={58} range={glide ?? (start.days == null ? EVERYTHING : THREE_MONTHS)} onView={setView} onZoom={onZoom} />
                    )}
                    <View style={s.head} pointerEvents="none">
                        <Text style={s.price} numberOfLines={1} adjustsFontSizeToFit>{buy ? formatNav(buy.price) : shown ? formatNav(shown.nav) : product?.price}</Text>
                        {points.length > 1
                            ? <Text style={s.growth} numberOfLines={1} adjustsFontSizeToFit>{pct != null && <Text style={{ fontFamily: fonts.bodyBold, color: changeInk(pct) }}>{formatChange(pct)} </Text>}{growth}</Text>
                            : !isPending && !isError && !last && <Text style={s.growth}>No prices sent yet</Text>}
                        {!held && !buy && series?.demo && <Text style={s.flag}>Demo fund. These prices are made up.</Text>}
                        {!held && !buy && !series?.demo && series?.stale && !!last && <Text style={s.flag}>{short} hasn’t sent a newer price.</Text>}
                    </View>
                    {points.length < 2 && (
                        <View style={s.noChart}>
                            {isPending ? <ActivityIndicator color={colors.blue} /> : isError ? <>
                                <Text style={s.emptyText}>We couldn’t load the prices.</Text>
                                <Pressable onPress={() => { void refetch(); }} hitSlop={12}><Text style={s.retry}>Try again</Text></Pressable>
                            </> : <Text style={s.emptyText}>The chart starts once {short} has sent two prices.</Text>}
                        </View>
                    )}
                </View>

                {points.length > 1 && (
                    <AnimatedSegmented
                        value={on ?? ''}
                        onChange={(v) => { const r = ranges.find((x) => x.label === v)!; hapticTick(); setZoomed(false); setLabel(r.label); setGlide({ days: r.days }); }}
                        items={ranges.map((r) => ({ value: r.label, label: r.say, content: <Text style={[s.rangeText, on === r.label && s.rangeTextOn]}>{r.label}</Text> }))}
                        trackStyle={s.track} itemStyle={s.range}
                        // After a pinch no range is the right one, so none is picked.
                        indicatorStyle={[s.indicator, !on && { opacity: 0 }]}
                    />
                )}

                {(!!risk || !!minimum || !!last) && (
                    <View style={s.facts}>
                        {!!risk && <Fact label="Risk" value={risk}>{!!product && <TypeLabel type={product.type} />}</Fact>}
                        {!!minimum && <Fact label="From" value={`K${Number(minimum).toLocaleString()}`} />}
                        {!!last && <Fact label="Price from" value={formatDay(last.date, false)} />}
                    </View>
                )}

                {!!series && <FundSections series={series} company={short} position={position} />}
            </ScrollView>

            {!!provider && !!product && (
                <View style={[s.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
                    {!!note && <Text style={s.footerNote}>{note}</Text>}
                    <PrimaryButton label="Invest" busy={provider.isReal && accountsPending} onPress={() => (canInvest ? setFlowOpen(true) : setGateOpen(true))} />
                </View>
            )}

            {!!provider && !!product && (
                <>
                    <InvestPaymentFlow visible={flowOpen} onClose={() => setFlowOpen(false)} product={product} provider={provider} accountNumber={account?.accountNumber ?? null} />
                    <InvestAccountGate
                        visible={gateOpen} onClose={() => setGateOpen(false)} provider={provider} account={account}
                        onRegister={() => { setGateOpen(false); router.push(`/apps/invest/register/${provider.investmentTargetId}`); }}
                        onConnected={() => {
                            setGateOpen(false);
                            // iOS silently drops a page opened while another sheet is still closing.
                            setTimeout(() => setFlowOpen(true), 500);
                        }}
                    />
                </>
            )}
        </GestureHandlerRootView>
    );
}

const Fact = ({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) => (
    <View style={s.fact}>
        <Text style={s.factLabel}>{label}</Text>
        <Text style={s.factValue} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
        {!!children && <View style={{ marginTop: 6 }}>{children}</View>}
    </View>
);

const s = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.surface },
    scroll: { paddingBottom: 32 },
    empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
    emptyText: { fontFamily: fonts.body, fontSize: 15, color: textQuiet, textAlign: 'center' },
    retry: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.blue },
    head: { position: 'absolute', top: 0, left: 20, right: 20 },
    logo: { width: 42, height: 42, borderRadius: 13, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
    price: { fontFamily: fonts.bodyBold, fontSize: 44, lineHeight: 54, color: colors.text, fontVariant: ['tabular-nums'] },
    growth: { fontFamily: fonts.body, fontSize: 16, lineHeight: 22, color: textQuiet },
    flag: { fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.warn, marginTop: 4 },
    noChart: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 40, paddingTop: 100 },
    track: { marginTop: 10, marginHorizontal: 20, padding: 4, borderRadius: 26, backgroundColor: '#EDEEF2' },
    indicator: { backgroundColor: colors.surface, borderRadius: 22, ...Platform.select({ ios: { shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 4, shadowOffset: { width: 0, height: 1 } }, default: { elevation: 2 } }) },
    range: { flex: 1, height: 44, alignItems: 'center', justifyContent: 'center' },
    rangeText: { fontFamily: fonts.bodyBold, fontSize: 15, color: textQuiet },
    rangeTextOn: { color: colors.text },
    facts: { flexDirection: 'row', gap: 12, paddingHorizontal: 20, marginTop: 16, marginBottom: 24 },
    fact: { flex: 1, gap: 2 },
    factLabel: { fontFamily: fonts.body, fontSize: 14, color: textQuiet },
    factValue: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.text },
    footer: { paddingHorizontal: 20, paddingTop: 12, gap: 10, backgroundColor: colors.surface },
    footerNote: { fontFamily: fonts.body, fontSize: 14, color: textQuiet, textAlign: 'center' },
});
