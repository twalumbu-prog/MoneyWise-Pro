import { View, Text, FlatList, StyleSheet } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { BadgeCheck } from 'lucide-react-native';
import { FundRow } from '../../../../src/components/invest/FundRow';
import { useInvestProviders } from '../../../../src/hooks/useInvestProviders';
import { useInvestorAccounts } from '../../../../src/hooks/useInvestorAccounts';
import { InvestLogo } from '../../../../src/components/invest/InvestLogo';
import { ScreenHeader } from '../../../../src/components/ScreenHeader';
import { cardBorder, colors, fonts, radius } from '../../../../src/theme/tokens';

/** Provider profile + product list, matching apps/web/src/pages/invest/InvestCompany.tsx. */
export default function InvestCompanyScreen() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const providers = useInvestProviders();
    const provider = providers.find((p) => p.id === id) ?? providers[0];
    const { accountFor } = useInvestorAccounts();
    const account = accountFor(provider.investmentTargetId);
    const verified = account?.status === 'ACTIVE';

    return (
        <View style={styles.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <ScreenHeader title={provider.name} />

            <FlatList
                data={provider.products}
                keyExtractor={(p) => p.id}
                contentContainerStyle={styles.list}
                ListHeaderComponent={
                    <>
                        <View style={styles.banner} />
                        <View style={styles.headerCard}>
                            <View style={styles.logoWrap}><InvestLogo logo={provider.logo} size={64} /></View>
                            <View style={styles.nameRow}>
                                <Text style={styles.name}>{provider.name}</Text>
                            </View>
                            {verified && (
                                <View style={styles.acctRow}>
                                    <Text style={styles.acct}>{account?.accountNumber ? `Account ${account.accountNumber}` : 'Account verified'}</Text>
                                    <BadgeCheck size={17} color="#FFFFFF" fill={colors.blue} accessibilityLabel="Verified" />
                                </View>
                            )}
                        </View>
                        <Text style={styles.sectionTitle}>Funds</Text>
                    </>
                }
                renderItem={({ item: product, index }) => (
                    <View style={[styles.card, index === 0 && styles.cardFirst, index === provider.products.length - 1 && styles.cardLast]}><FundRow product={product} first={index === 0} /></View>
                )}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvas },
    list: { paddingBottom: 32 },
    banner: { height: 96, backgroundColor: colors.navy },
    headerCard: { paddingHorizontal: 20, marginTop: -32, gap: 8 },
    logoWrap: {
        width: 72, height: 72, borderRadius: 18, backgroundColor: colors.surface,
        alignItems: 'center', justifyContent: 'center', padding: 6,
        borderWidth: 2, borderColor: colors.surface,
        shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 4,
    },
    nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
    name: { fontFamily: fonts.bodyBold, fontSize: 19, color: colors.text },
    acct: { fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.textMuted },
    acctRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: -4 },
    sectionTitle: { fontFamily: fonts.bodyBold, fontSize: 18, color: colors.text, marginHorizontal: 20, marginTop: 20, marginBottom: 10 },
    card: { marginHorizontal: 16, backgroundColor: colors.surface, borderLeftWidth: 1, borderRightWidth: 1, borderColor: cardBorder, overflow: 'hidden' },
    cardFirst: { borderTopWidth: 1, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
    cardLast: { borderBottomWidth: 1, borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg },
});
