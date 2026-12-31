import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { useMyInvestments } from '../../hooks/useMyInvestments';
import type { InvestProvider } from '../../data/investCatalog';
import { changeInk } from '../../lib/fundFacts';
import { money, signedMoney, signedPct } from '../../lib/holdingFacts';
import { InvestLogo } from './InvestLogo';
import { cardBorder, colors, fonts, radius, textQuiet } from '../../theme/tokens';

/** The funds the person has money in: what each is worth now and what it has made. */
export function MyPortfolio({ providers, search, onBrowse }: { providers: InvestProvider[]; search: string; onBrowse: () => void }) {
    const router = useRouter();
    const { portfolio, withdrawals } = useMyInvestments();
    const positions = portfolio.data?.positions ?? [];
    const holdings = portfolio.data?.holdings ?? [];
    const of = (targetId: string) => providers.find((p) => p.investmentTargetId === targetId);
    // Companies that haven't sent prices have no fund-by-fund figures, only what went in.
    const cards = [
        ...positions.map((p) => ({ key: p.fundId, fundId: p.fundId, targetId: p.targetId, name: p.name, value: p.value, gain: p.gain as number | null, pct: p.gainPct })),
        ...holdings.filter((h) => !positions.some((p) => p.targetId === h.targetId)).map((h) => ({ key: h.targetId, fundId: null as string | null, targetId: h.targetId, name: h.name, value: h.currentValue, gain: h.valued ? h.gain : null, pct: h.gainPct })),
    ].map((c) => ({ ...c, company: of(c.targetId)?.name ?? holdings.find((h) => h.targetId === c.targetId)?.name ?? '', logo: of(c.targetId)?.logo ?? holdings.find((h) => h.targetId === c.targetId)?.logoUrl ?? null }));
    const q = search.trim().toLowerCase();
    const shown = q ? cards.filter((c) => c.name.toLowerCase().includes(q) || c.company.toLowerCase().includes(q)) : cards;

    return (
        // One card for everything held, running to the bottom of the page.
        <View style={s.sheet}>
        <ScrollView
            contentContainerStyle={s.list} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
            refreshControl={<RefreshControl refreshing={portfolio.isRefetching} onRefresh={() => { void portfolio.refetch(); }} tintColor={colors.blue} />}
        >
            {shown.map((c, i) => (
                <Pressable
                    key={c.key} disabled={!c.fundId} accessibilityRole={c.fundId ? 'button' : undefined}
                    onPress={() => router.push(`/apps/invest/holding/${c.fundId}` as any)}
                    style={({ pressed }) => [s.row, i > 0 && s.line, pressed && { backgroundColor: colors.canvas }]}
                >
                    <View style={s.top}>
                        {!!c.logo && <InvestLogo logo={c.logo} size={36} />}
                        <View style={s.names}>
                            <Text style={s.name}>{c.name}</Text>
                            {c.company !== c.name && !!c.company && <Text style={s.quiet}>{c.company}</Text>}
                        </View>
                        {!!c.fundId && <ChevronRight size={16} color={colors.textFaint} />}
                    </View>
                    <View style={s.figures}>
                        <View style={s.figure}>
                            <Text style={s.quiet}>Current value</Text>
                            <Text style={s.value} numberOfLines={1} adjustsFontSizeToFit>{money(c.value)}</Text>
                        </View>
                        <View style={[s.figure, s.right]}>
                            <Text style={s.quiet}>Total profit</Text>
                            {c.gain == null ? <Text style={s.quiet}>Not updated yet</Text> : (
                                <Text style={[s.value, { color: changeInk(c.gain) }]} numberOfLines={1} adjustsFontSizeToFit>{signedMoney(c.gain)} <Text style={s.pct}>{signedPct(c.pct)}</Text></Text>
                            )}
                        </View>
                    </View>
                    {withdrawals.some((w) => w.status === 'PENDING' && w.fundId === c.fundId) && <Text style={s.waiting}>Withdrawal pending</Text>}
                </Pressable>
            ))}
            {!shown.length && (
                <View style={s.empty}>
                    {portfolio.isPending ? <ActivityIndicator color={colors.blue} />
                        : portfolio.isError ? <><Text style={s.emptyText}>We couldn’t load your investments.</Text><Pressable onPress={() => { void portfolio.refetch(); }} hitSlop={12}><Text style={s.link}>Try again</Text></Pressable></>
                            : q ? <Text style={s.emptyText}>No funds match “{search}”</Text>
                                : <><Text style={s.emptyText}>Funds you invest in show up here.</Text><Pressable onPress={onBrowse} hitSlop={12}><Text style={s.link}>See investments</Text></Pressable></>}
                </View>
            )}
        </ScrollView>
        </View>
    );
}

const s = StyleSheet.create({
    sheet: { flex: 1, marginTop: 14, marginHorizontal: 16, backgroundColor: colors.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, borderWidth: 1, borderBottomWidth: 0, borderColor: cardBorder, overflow: 'hidden' },
    list: { flexGrow: 1, paddingBottom: 40 },
    row: { padding: 16, gap: 14 },
    line: { borderTopWidth: 1, borderTopColor: cardBorder },
    top: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    names: { flex: 1, gap: 2 },
    name: { fontFamily: fonts.bodyMedium, fontSize: 16, lineHeight: 21, color: colors.text },
    quiet: { fontFamily: fonts.body, fontSize: 13, lineHeight: 18, color: textQuiet },
    figures: { flexDirection: 'row', gap: 12 },
    figure: { flex: 1, gap: 2 },
    right: { alignItems: 'flex-end' },
    value: { fontFamily: fonts.bodyBold, fontSize: 18, color: colors.text, fontVariant: ['tabular-nums'] },
    pct: { fontSize: 13 },
    waiting: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.warn },
    empty: { paddingVertical: 60, alignItems: 'center', gap: 12 },
    emptyText: { fontFamily: fonts.body, fontSize: 15, color: textQuiet, textAlign: 'center' },
    link: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.blue },
});
