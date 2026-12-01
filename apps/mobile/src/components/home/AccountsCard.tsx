import { useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Check, ChevronRight, TriangleAlert } from 'lucide-react-native';
import { SheetModal } from '../SheetModal';
import { cacheStoreSync } from '../../platform/storage';
import { hapticImpact, hapticTick } from '../../lib/haptics';
import { cashbookService, formatKwacha } from 'core';
import { useAuth } from '../../context/AuthContext';
import { MoneywiseMark } from '../icons/MoneywiseMark';
import { HomeCard } from './HomeCard';
import { OutlineWalletLogo } from './OutlineWalletLogo';
import { useUnclassified } from '../../hooks/useUnclassified';
import { colors, fonts } from '../../theme/tokens';

const MAX_ROWS = 8;
/** Which accounts the person hid from this card, kept on the phone per workspace. Hiding changes only this card, never the account. */
const hiddenKey = (orgId: string | null) => `home-accounts-hidden-v1:${orgId ?? ''}`;
const readHidden = (orgId: string | null): string[] => { try { return JSON.parse(cacheStoreSync.getItem(hiddenKey(orgId)) ?? '[]'); } catch { return []; } };
const LOGO = 28;

/** The MoneyWise wallet's own mark on a soft tile — these are all MoneyWise wallets, so they all carry the MoneyWise logo. */
const WalletLogo: React.FC = () => (
    <View style={styles.logo}><MoneywiseMark color={colors.navy} height={13} /></View>
);

/** An outside account's company mark in black outline (MTN, Airtel, banks, cash, cards); see OutlineWalletLogo. */
const ExternalLogo: React.FC<{ name: string; providerType?: string | null; providerName?: string | null }> = (p) => (
    <OutlineWalletLogo name={p.name} providerType={p.providerType} providerName={p.providerName} size={32} />
);

/** Accounts: the person's MoneyWise wallets (main first), then their outside accounts (banks, Airtel, MTN, cash), each with its logo and balance; "See all" opens the Wallet tab. */
export const AccountsCard: React.FC = () => {
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { organizationId } = useAuth();
    const [hidden, setHidden] = useState<string[]>(() => readHidden(organizationId));
    const [picking, setPicking] = useState(false);
    useEffect(() => { setHidden(readHidden(organizationId)); }, [organizationId]);
    const saveHidden = (next: string[]) => { setHidden(next); try { cacheStoreSync.setItem(hiddenKey(organizationId), JSON.stringify(next)); } catch { /* keep in memory */ } };
    const { data, isLoading } = useQuery({
        queryKey: ['cashbook-entries', 'overview', organizationId],
        queryFn: () => cashbookService.getOverview(),
        enabled: !!organizationId,
    });

    const moneywise = ((data?.wallets ?? []) as any[])
        .map((w) => ({ id: String(w.id), name: String(w.name ?? 'Wallet'), balance: Number(w.balance ?? 0), isMain: !!w.is_main, external: false }))
        .sort((a, b) => Number(b.isMain) - Number(a.isMain));
    // Outside accounts the person tracks (banks, mobile money, cash): same list and balances the Wallet tab shows under "External".
    const externalBalances: Record<string, number> = (data as any)?.externalBalances ?? {};
    const outside = (data?.additionalExternalAccounts ?? [])
        .map((a) => ({ id: String(a.id), name: String(a.name), balance: Number(externalBalances[a.id] ?? 0), isMain: false, external: true, providerType: a.provider_type ?? null, providerName: a.provider_name ?? null }));
    const all = [...moneywise, ...outside];
    const rows = all.filter((a) => !hidden.includes(a.id)).slice(0, MAX_ROWS);
    const openPicker = () => { hapticImpact('Medium'); setPicking(true); };
    const toggle = (id: string) => {
        hapticTick();
        const isHidden = hidden.includes(id);
        // At least one account always stays on the card.
        if (!isHidden && all.filter((a) => !hidden.includes(a.id)).length <= 1) return;
        saveHidden(isHidden ? hidden.filter((h) => h !== id) : [...hidden, id]);
    };
    const goWallets = () => router.navigate('/wallet');
    // A warning sign beside an account with transactions still to classify (captured or booked without a category); tapping it opens that account.
    const unclassified = useUnclassified();
    const openAccount = (w: { id: string; external: boolean }) => router.navigate({ pathname: '/wallet', params: { group: w.external ? 'EXTERNAL' : 'MONEYWISE', account: w.id } });

    return (
        <>
        <HomeCard title="Accounts" actionLabel="See All" onAction={goWallets}>
            {isLoading ? (
                <ActivityIndicator color={colors.blue} style={{ paddingVertical: 12 }} />
            ) : rows.length === 0 ? (
                <Text style={styles.empty}>No accounts yet.</Text>
            ) : (
                <View style={{ gap: 14 }}>
                    {rows.map((w) => (
                        <Pressable key={w.id} onPress={() => openAccount(w)} onLongPress={openPicker} delayLongPress={350} style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]} accessibilityRole="button"
                            accessibilityLabel={`${w.name}, ${formatKwacha(w.balance)}${unclassified.count(w.id) > 0 ? `, ${unclassified.count(w.id)} to classify` : ''}`}>
                            {w.external ? <ExternalLogo name={w.name} providerType={(w as any).providerType} providerName={(w as any).providerName} /> : <WalletLogo />}
                            <View style={styles.nameRow}>
                                <Text style={styles.nameText} numberOfLines={1}>{w.name}</Text>
                                {unclassified.count(w.id) > 0 && <TriangleAlert size={15} color={colors.danger} strokeWidth={2} />}
                            </View>
                            <Text style={styles.amount}>{formatKwacha(w.balance)}</Text>
                            <ChevronRight size={14} color="#000000" />
                        </Pressable>
                    ))}
                </View>
            )}
        </HomeCard>
            <SheetModal visible={picking} onRequestClose={() => setPicking(false)}>
                <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
                    <View style={styles.handle} />
                    <Text style={styles.sheetTitle}>Accounts on Home</Text>
                    <Text style={styles.sheetHint}>Choose which accounts show on this card. Hiding one only removes it from here; nothing else changes.</Text>
                    <ScrollView style={{ maxHeight: 380 }}>
                        {all.map((a) => {
                            const on = !hidden.includes(a.id);
                            return (
                                <Pressable key={a.id} onPress={() => toggle(a.id)} style={styles.pickRow} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={a.name}>
                                    {a.external ? <ExternalLogo name={a.name} providerType={(a as any).providerType} providerName={(a as any).providerName} /> : <WalletLogo />}
                                    <Text style={styles.name} numberOfLines={1}>{a.name}</Text>
                                    <Text style={[styles.amount, { marginRight: 10 }]}>{formatKwacha(a.balance)}</Text>
                                    <View style={[styles.box, on && styles.boxOn]}>{on && <Check size={14} color="#FFFFFF" strokeWidth={3} />}</View>
                                </Pressable>
                            );
                        })}
                    </ScrollView>
                    <View style={styles.sheetActions}>
                        <Pressable onPress={() => saveHidden([])} hitSlop={8}><Text style={styles.link}>Show all</Text></Pressable>
                        <Pressable onPress={() => setPicking(false)} style={styles.done}><Text style={styles.doneText}>Done</Text></Pressable>
                    </View>
                </View>
            </SheetModal>
        </>
    );
};

const styles = StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    logo: { width: LOGO, height: LOGO, borderRadius: 9, backgroundColor: colors.tabActiveBg, alignItems: 'center', justifyContent: 'center' },
    name: { flex: 1, fontFamily: fonts.bodyMedium, fontSize: 13, color: '#000000' },
    nameRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
    nameText: { flexShrink: 1, fontFamily: fonts.bodyMedium, fontSize: 13, color: '#000000' },
    amount: { fontFamily: fonts.bodyMedium, fontSize: 13, color: '#000000' },
    visaTile: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E4E4E7' },
    visa: { fontSize: 9.5, fontStyle: 'italic', fontWeight: '900', color: '#1A1F71', letterSpacing: -0.4 },
    sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: '#FFFFFF', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20 },
    handle: { width: 48, height: 5, borderRadius: 3, backgroundColor: colors.border, alignSelf: 'center', marginTop: 10, marginBottom: 12 },
    sheetTitle: { fontFamily: fonts.bodyBold, fontSize: 18, color: colors.navy },
    sheetHint: { fontFamily: fonts.body, fontSize: 12.5, color: colors.textMuted, marginTop: 4, marginBottom: 10 },
    pickRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
    box: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, borderColor: '#C9CED6', alignItems: 'center', justifyContent: 'center' },
    boxOn: { backgroundColor: colors.blue, borderColor: colors.blue },
    sheetActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 12 },
    link: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.blue },
    done: { backgroundColor: colors.blue, borderRadius: 999, paddingHorizontal: 28, paddingVertical: 12 },
    doneText: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#FFFFFF' },
    empty: { fontFamily: fonts.body, fontSize: 13, color: colors.textFaint },
});
