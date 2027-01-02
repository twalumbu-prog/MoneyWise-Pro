import { TourTarget } from '../../src/components/walkthrough/TourTarget';
import { useCallback } from 'react';
import { ActivityIndicator, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { Wallet } from 'lucide-react-native';
import { formatKwacha } from 'core';
import type { BillPayment } from 'core';
import { PurchaseRow, PurchaseSection } from '../../src/components/bills/PurchaseRow';
import { SERVICE_ART, serviceTile, serviceTilePressed } from '../../src/components/icons/serviceArt';
import { StepHeader } from '../../src/components/payments/StepHeader';
import {
    CATEGORIES, STATUS_COLOURS, STATUS_WORDS, holderOf, payAgain, shortDateTime, tokenOf,
    useBillsHistory, useBillsStatus,
} from '../../src/components/bills/shared';
import { useGoBack } from '../../src/hooks/useGoBack';
import { colors, fonts } from '../../src/theme/tokens';

/** Bills: what you can pay for, the ones you pay again and again, and what you have paid lately. */
export default function BillsScreen() {
    const insets = useSafeAreaInsets();
    const router = useRouter();
    const goBack = useGoBack();
    const status = useBillsStatus();
    const ready = !!status.data?.available && !status.data.needsWallet;
    const history = useBillsHistory(ready);
    const { refetch: refetchStatus } = status;
    const { refetch: refetchHistory } = history;
    useFocusEffect(useCallback(() => { void refetchStatus(); if (ready) void refetchHistory(); }, [ready, refetchStatus, refetchHistory]));

    const open = (category: string, again?: BillPayment) =>
        router.push({ pathname: '/bills/pay', params: { category, ...(again ? { account: again.account_number, productId: again.product_id, amount: String(Number(again.amount)) } : {}) } } as any);

    const list = history.data ?? [];
    const again = payAgain(list);

    return (
        <View style={styles.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <StepHeader title="Bills" onBack={goBack} close />
            {status.isLoading ? (
                <ActivityIndicator style={{ marginTop: 60 }} color={colors.textFaint} />
            ) : status.data?.needsWallet ? (
                <Empty title="Activate your wallet to pay bills" body="Airtime, data, electricity, water and TV are paid from your MoneyWise wallet." action="Go to Wallet" onPress={() => router.navigate('/(tabs)/wallet' as any)} />
            ) : status.isError ? (
                <Empty title="Couldn’t load bills" body="Check your connection and try again." action="Try again" onPress={() => { void refetchStatus(); }} />
            ) : !ready ? (
                <Empty title="Bill payments are coming soon" body="They are not switched on for this account yet." />
            ) : (
                <ScrollView
                    contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 32 }]}
                    refreshControl={<RefreshControl refreshing={history.isRefetching} onRefresh={() => { void refetchStatus(); void refetchHistory(); }} tintColor={colors.blue} />}
                >
                    {status.data!.canBuy ? (
                        <TourTarget id="bills-list"><View style={styles.grid}>
                            {CATEGORIES.map(({ value, label }) => (
                                <Pressable key={value} onPress={() => open(value)} style={({ pressed }) => [styles.tile, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={label}>
                                    <Image source={SERVICE_ART[value]} style={styles.art} resizeMode="contain" accessibilityIgnoresInvertColors />
                                    <Text style={styles.tileText}>{label}</Text>
                                </Pressable>
                            ))}
                            <Pressable onPress={() => router.push('/bills/school-fees')} style={({ pressed }) => [styles.tile, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel="School fees">
                                <Image source={SERVICE_ART.school} style={styles.art} resizeMode="contain" accessibilityIgnoresInvertColors />
                                <Text style={styles.tileText}>School fees</Text>
                            </Pressable>
                        </View></TourTarget>
                    ) : <Text style={styles.note}>Only a workspace admin can pay bills. You can see what has been paid.</Text>}

                    {status.data!.canBuy && again.length > 0 && (
                        <PurchaseSection title="Pay again">
                            {again.map((p) => (
                                <View key={p.id} style={styles.again}>
                                    <Pressable onPress={() => open(p.category, p)} style={({ pressed }) => [styles.againMain, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel={`Pay ${p.product_name} ${p.account_number} again`}>
                                        <View style={{ flex: 1 }}>
                                            <Text style={styles.name} numberOfLines={1}>{holderOf(p) ?? p.account_number}</Text>
                                            <Text style={styles.sub} numberOfLines={2}>{p.product_name} · {formatKwacha(Number(p.amount))} · {shortDateTime(p.created_at)}</Text>
                                        </View>
                                        <View style={styles.pay}><Text style={styles.payText}>Pay</Text></View>
                                    </Pressable>
                                </View>
                            ))}
                        </PurchaseSection>
                    )}

                    <PurchaseSection title="Recent transactions">
                        {history.isLoading ? <ActivityIndicator color={colors.textFaint} />
                            : history.isError ? <Text style={styles.sub}>Couldn’t load your payments. Pull down to try again.</Text>
                            : list.length === 0 ? <Text style={styles.sub}>Bills you pay show here, with any electricity tokens.</Text>
                            : list.map((p) => (
                                <PurchaseRow
                                    key={p.id}
                                    payment={p}
                                    title={p.product_name}
                                    subtitle={`${p.account_number} · ${shortDateTime(p.created_at)}`}
                                    alignArrow={list.some((x) => !!tokenOf(x))}
                                    trailing={(
                                        <View style={{ alignItems: 'flex-end' }}>
                                            <Text style={styles.name}>{formatKwacha(Number(p.amount))}</Text>
                                            <Text style={[styles.sub, { color: STATUS_COLOURS[p.status] }]}>{STATUS_WORDS[p.status]}</Text>
                                        </View>
                                    )}
                                />
                            ))}
                    </PurchaseSection>
                </ScrollView>
            )}
        </View>
    );
}

function Empty({ title, body, action, onPress }: { title: string; body: string; action?: string; onPress?: () => void }) {
    return (
        <View style={styles.empty}>
            <View style={styles.emptyIcon}><Wallet size={28} color={colors.blue} /></View>
            <Text style={styles.emptyTitle}>{title}</Text>
            <Text style={styles.emptyBody}>{body}</Text>
            {action && <Pressable onPress={onPress} style={styles.emptyBtn} accessibilityRole="button"><Text style={styles.emptyBtnText}>{action}</Text></Pressable>}
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.surface },
    scroll: { paddingHorizontal: 20, paddingTop: 16, gap: 24 },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
    // Three to a row.
    tile: { width: '30.9%', flexGrow: 1, maxWidth: '33%', paddingVertical: 10, ...serviceTile, alignItems: 'center', justifyContent: 'center', gap: 4 },
    art: { width: 56, height: 56 },
    pressed: { backgroundColor: serviceTilePressed },
    tileText: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.text },
    note: { fontFamily: fonts.bodyMedium, fontSize: 13, color: '#92400E', backgroundColor: '#FFFBEB', borderRadius: 16, padding: 14 },
    name: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    sub: { fontFamily: fonts.body, fontSize: 12, color: '#5B6472', marginTop: 2 },
    again: { flexDirection: 'row' },
    againMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60 },
    pay: { minHeight: 36, paddingHorizontal: 18, borderRadius: 999, backgroundColor: colors.chipActiveBg, alignItems: 'center', justifyContent: 'center' },
    payText: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text },
    empty: { alignItems: 'center', paddingHorizontal: 32, paddingTop: 80, gap: 8 },
    emptyIcon: { width: 64, height: 64, borderRadius: 20, backgroundColor: '#EAF1FF', alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
    emptyTitle: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.text, textAlign: 'center' },
    emptyBody: { fontFamily: fonts.body, fontSize: 14, color: '#5B6472', textAlign: 'center' },
    emptyBtn: { marginTop: 12, minHeight: 48, paddingHorizontal: 28, borderRadius: 999, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
    emptyBtnText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#FFFFFF' },
});
