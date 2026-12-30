import { View, Text, Image, Pressable, StyleSheet, Alert } from 'react-native';
import { useRouter } from 'expo-router';
import { SERVICE_ART, serviceTile } from '../icons/serviceArt';
import { HomeCard } from './HomeCard';
import { fonts, type } from '../../theme/tokens';
import { CATEGORIES, useBillsStatus } from '../bills/shared';
import { hapticImpact } from '../../lib/haptics';

/** Invest, loans, the marketplace and the bills you can pay. A business's Home shows the bills only. */
export const OtherServicesCard: React.FC<{ billsOnly?: boolean }> = ({ billsOnly }) => {
    const router = useRouter();
    const bills = useBillsStatus().data;
    const soon = (name: string) => Alert.alert(name, `${name} is on the MoneyWise website for now. Sign in there with the same account to use it.`);
    const items = [
        ...(billsOnly ? [] : [
            { art: SERVICE_ART.invest, label: 'Invest', go: () => router.push('/apps/invest') },
            { art: SERVICE_ART.loans, label: 'Loans', go: () => soon('Loans') },
            { art: SERVICE_ART.marketplace, label: 'Marketplace', go: () => soon('Marketplace') },
        ]),
        ...(bills?.available || bills?.needsWallet
            ? CATEGORIES.map(({ value, label }) => ({
                art: SERVICE_ART[value], label,
                // Without a wallet, or the right to pay, the Bills screen says why.
                go: () => router.push((bills.needsWallet || !bills.canBuy ? '/bills' : `/bills/pay?category=${value}`) as any),
            }))
            : []),
    ];
    if (!items.length) return null;
    return (
        <HomeCard title="Services">
            <View style={styles.grid}>
                {items.map(({ art, label, go }) => (
                    <View key={label} style={styles.cell}>
                        <Pressable onPress={() => { hapticImpact('Light'); go(); }} style={({ pressed }) => [styles.item, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel={label}>
                            <Image source={art} style={styles.art} resizeMode="contain" accessibilityIgnoresInvertColors />
                            <Text style={styles.label} numberOfLines={1}>{label}</Text>
                        </Pressable>
                    </View>
                ))}
            </View>
        </HomeCard>
    );
};

const styles = StyleSheet.create({
    grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -6, rowGap: 12 },
    cell: { width: '33.333%', paddingHorizontal: 6 },
    item: { alignItems: 'center', paddingVertical: 8, ...serviceTile, gap: 4 },
    art: { width: 56, height: 56 },
    label: { fontFamily: fonts.bodyMedium, fontSize: type.caption, color: '#000000' },
});
