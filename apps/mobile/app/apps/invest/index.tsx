import { useEffect, useMemo, useState } from 'react';
import { TourTarget } from '../../../src/components/walkthrough/TourTarget';
import { ActivityIndicator, View, Text, TextInput, Pressable, FlatList, StyleSheet } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { Search, ChevronRight, BadgeCheck } from 'lucide-react-native';
import { useInvestLoading, useInvestProviders } from '../../../src/hooks/useInvestProviders';
import { useInvestorAccounts } from '../../../src/hooks/useInvestorAccounts';
import { InvestApplicationsBanner } from '../../../src/components/invest/InvestApplicationsBanner';
import { InvestLogo } from '../../../src/components/invest/InvestLogo';
import { ScreenHeader } from '../../../src/components/ScreenHeader';
import { AnimatedSegmented, AnimatedTabContent } from '../../../src/components/AnimatedTabs';
import { MyPortfolio } from '../../../src/components/invest/MyPortfolio';
import { FundRow } from '../../../src/components/invest/FundRow';
import { cardBorder, colors, fonts, radius, textQuiet } from '../../../src/theme/tokens';

/** Invest browsing home, matching apps/web/src/pages/invest/InvestHome.tsx's mobile layout. */
export default function InvestHomeScreen() {
    const router = useRouter();
    const [search, setSearch] = useState('');
    const [tab, setTab] = useState<'funds' | 'mine'>('funds');
    const providers = useInvestProviders();
    const loading = useInvestLoading();
    const { accounts, accountFor } = useInvestorAccounts();
    // The opening motion plays once, when the funds first arrive. Rows that come back after a search just appear.
    const [opening, setOpening] = useState(true);
    const arrived = providers.length > 0;
    useEffect(() => { if (!arrived) return; const t = setTimeout(() => setOpening(false), 2500); return () => clearTimeout(t); }, [arrived]);

    const groups = useMemo(() => providers.flatMap((provider) => {
        let products = provider.products;
        if (search) {
            const q = search.toLowerCase();
            products = products.filter((p) => p.name.toLowerCase().includes(q) || provider.name.toLowerCase().includes(q));
        }
        return products.length === 0 ? [] : [{ provider, products }];
    }), [providers, search]);

    return (
        <View style={styles.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <ScreenHeader title="Invest" />

            <View style={styles.searchWrap}>
                <Search size={16} color={colors.textFaint} />
                <TextInput
                    style={styles.searchInput}
                    value={search}
                    onChangeText={setSearch}
                    placeholder="Search funds"
                    placeholderTextColor={colors.textFaint}
                />
            </View>

            <AnimatedSegmented
                value={tab} onChange={(v) => setTab(v as 'funds' | 'mine')}
                trackStyle={styles.tabs} itemStyle={styles.tab} indicatorStyle={styles.tabOn}
                items={(['funds', 'mine'] as const).map((v) => ({ value: v, label: v === 'funds' ? 'Investments' : 'My portfolio', content: <Text style={[styles.tabText, tab === v && styles.tabTextOn]}>{v === 'funds' ? 'Investments' : 'My portfolio'}</Text> }))}
            />

            <AnimatedTabContent tabKey={tab} index={tab === 'mine' ? 1 : 0} style={{ flex: 1 }}>
            {tab === 'mine' ? <MyPortfolio providers={providers} search={search} onBrowse={() => setTab('funds')} /> : (
            <TourTarget id="invest-list" style={{ flex: 1 }}>
            <FlatList
                data={groups}
                keyExtractor={(g) => g.provider.id}
                contentContainerStyle={styles.list}
                ListHeaderComponent={<InvestApplicationsBanner accounts={accounts} />}
                ListEmptyComponent={
                    <View style={styles.empty}>
                        {loading ? <ActivityIndicator color={colors.blue} /> : <Text style={styles.emptyText}>{search ? `No funds match “${search}”` : 'No funds to show yet. Please check again later.'}</Text>}
                    </View>
                }
                renderItem={({ item }) => (
                    <View style={styles.group}>
                        <View style={styles.groupHeader}>
                            <View style={styles.groupHeaderMain}>
                                <InvestLogo logo={item.provider.logo} size={32} />
                                <View style={{ flexShrink: 1 }}>
                                    <Text style={styles.providerName} numberOfLines={2}>{item.provider.name}</Text>
                                    {/* The tick is about the person's account, so it sits with the account number. */}
                                    {accountFor(item.provider.investmentTargetId)?.status === 'ACTIVE' && (
                                        <View style={styles.acctRow}>
                                            <Text style={styles.acctNumber} numberOfLines={1}>
                                                {accountFor(item.provider.investmentTargetId)!.accountNumber ? `Account ${accountFor(item.provider.investmentTargetId)!.accountNumber}` : 'Account verified'}
                                            </Text>
                                            <BadgeCheck size={16} color="#FFFFFF" fill={colors.blue} accessibilityLabel="Verified" />
                                        </View>
                                    )}
                                </View>
                            </View>
                            <Pressable style={styles.seeMore} onPress={() => router.push(`/apps/invest/company/${item.provider.id}`)}>
                                <Text style={styles.seeMoreText}>See more</Text>
                                <ChevronRight size={13} color={colors.text} />
                            </Pressable>
                        </View>

                        <View style={styles.card}>
                            {item.products.map((product, idx) => (
                                <FundRow key={product.id} product={product} first={idx === 0} intro={opening ? Math.min(idx, 5) : undefined} />
                            ))}
                        </View>
                    </View>
                )}
            />
            </TourTarget>
            )}
            </AnimatedTabContent>
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvas },
    searchWrap: {
        flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 16, marginTop: 6,
        backgroundColor: colors.chipActiveBg, borderRadius: radius.pill, paddingHorizontal: 16, height: 48,
    },
    searchInput: { flex: 1, fontFamily: fonts.body, fontSize: 14, color: colors.text },
    tabs: { flexDirection: 'row', padding: 4, marginHorizontal: 16, marginTop: 12, backgroundColor: colors.chipActiveBg, borderRadius: radius.pill },
    tab: { flex: 1, paddingVertical: 9, borderRadius: radius.pill, alignItems: 'center' },
    tabOn: { backgroundColor: colors.surface, borderRadius: radius.pill, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
    tabText: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.textMuted },
    tabTextOn: { color: colors.text },
    list: { padding: 16, paddingTop: 12, gap: 24 },
    group: { gap: 8 },
    groupHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 4 },
    groupHeaderMain: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 },
    acctRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
    acctNumber: { flexShrink: 1, fontFamily: fonts.bodyMedium, fontSize: 13, color: textQuiet },
    providerName: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.text, flexShrink: 1 },
    seeMore: { flexDirection: 'row', alignItems: 'center', gap: 1 },
    seeMoreText: { fontFamily: fonts.body, fontSize: 13, color: colors.text },
    card: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: cardBorder, overflow: 'hidden' },
    empty: { paddingVertical: 60, alignItems: 'center' },
    emptyText: { fontFamily: fonts.body, fontSize: 15, color: textQuiet, textAlign: 'center' },
});
