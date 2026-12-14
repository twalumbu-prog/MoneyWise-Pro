import { useState } from 'react';
import { View, Text, ScrollView, StyleSheet, ActivityIndicator, Pressable, Alert } from 'react-native';
import { useLocalSearchParams, Stack } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, ChevronDown, Building2 } from 'lucide-react-native';
import { momoCaptureService, formatKwacha, formatShortDate } from 'core';
import { ScreenHeader } from '../../../src/components/ScreenHeader';
import { MomoReviewModal, type MomoReviewChoice } from '../../../src/components/momo/MomoReviewModal';
import { MOMO_CAPTURES_KEY } from '../../../src/lib/momoCapture';
import { bookCapture } from '../../../src/lib/cashWithdrawal';
import { useGoBack } from '../../../src/hooks/useGoBack';
import { colors, fonts, radius } from '../../../src/theme/tokens';
import { useFinishToGrow } from '../../../src/lib/goToGrow';

const PROVIDER: Record<string, string> = { MTN: 'MTN MoMo', AIRTEL: 'Airtel Money', ZAMTEL: 'Zamtel Money', OTHER: 'Bank / other' };

const Field: React.FC<{ label: string; value: string }> = ({ label, value }) => (
    <View style={styles.field}><Text style={styles.fieldLabel}>{label}</Text><Text style={styles.fieldValue}>{value}</Text></View>
);

/** A captured transaction that is not categorized yet, laid out like a booked transaction's page (wallet/entry/[id]). */
export default function CaptureDetailScreen() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const qc = useQueryClient();
    const goBack = useGoBack('/(tabs)/wallet');
    const finishToGrow = useFinishToGrow();
    const [open, setOpen] = useState(false);
    const [overviewOpen, setOverviewOpen] = useState(true);
    const [itemsOpen, setItemsOpen] = useState(true);

    const list = useQuery({ queryKey: [...MOMO_CAPTURES_KEY, 'PENDING'], queryFn: () => momoCaptureService.list('PENDING') });
    const capture = (list.data ?? []).find((c) => String(c.id) === String(id));

    const book = useMutation({
        // A transfer or a cash withdrawal is booked as such (bookCapture), not only a category.
        mutationFn: (c: MomoReviewChoice) => bookCapture({ id: String(id), occurred_at: capture?.occurred_at ?? new Date().toISOString() }, c),
        onSuccess: () => { void qc.invalidateQueries({ queryKey: MOMO_CAPTURES_KEY }); void qc.invalidateQueries({ queryKey: ['cashbook-entries'] }); finishToGrow(goBack); },
        onError: (e: Error) => { Alert.alert('Could not record it', e.message); void qc.invalidateQueries({ queryKey: MOMO_CAPTURES_KEY }); },
    });

    const inflow = capture?.direction === 'IN';
    const who = (capture?.counterparty || '').replace(/\+?\d[\d ]{6,}/g, '').trim();
    const label = who ? (inflow ? `From ${who}` : `To ${who}`) : inflow ? 'Money received' : 'Money sent';

    return (
        <View style={styles.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <ScreenHeader
                title="Transaction"
                right={<Pressable onPress={() => Alert.alert('Not ready yet', 'You can download the receipt once this is categorized.')} hitSlop={10} accessibilityLabel="Download transaction receipt"><Download size={20} color={colors.textMuted} /></Pressable>}
            />
            {list.isLoading && !capture && <View style={styles.centre}><ActivityIndicator color={colors.blue} /></View>}
            {!list.isLoading && !capture && <View style={styles.centre}><Text style={styles.missing}>This transaction has already been confirmed.</Text></View>}
            {capture && (
                <ScrollView contentContainerStyle={styles.scroll}>
                    <View style={styles.card}>
                        <View style={styles.pillRow}>
                            <View style={[styles.pill, inflow ? styles.pillIn : styles.pillOut]}>
                                <Text style={[styles.pillText, { color: inflow ? '#059669' : colors.textMuted }]}>{inflow ? 'RECEIVED' : 'PAID OUT'}</Text>
                            </View>
                            <View style={[styles.pill, styles.pillPending]}><Text style={[styles.pillText, { color: '#B45309' }]}>NOT CATEGORIZED</Text></View>
                        </View>
                        <Text style={[styles.amount, inflow && { color: colors.positiveInk }]}>{formatKwacha(Number(capture.amount))}</Text>
                        <Text style={styles.description}>{label}</Text>
                        {capture.balance_after != null && <Text style={styles.balanceAfter}>Balance after · {formatKwacha(Number(capture.balance_after))}</Text>}
                    </View>

                    <View style={styles.card}>
                        <Pressable style={styles.toggleRow} onPress={() => setOverviewOpen((e) => !e)}>
                            <Text style={styles.sectionTitle}>Transaction Overview</Text>
                            <View style={{ padding: 2 }}><ChevronDown size={18} color={colors.textMuted} style={!overviewOpen && { transform: [{ rotate: '-90deg' }] }} /></View>
                        </Pressable>
                        {overviewOpen && <View style={{ gap: 8, marginTop: 4 }}>
                            <Field label="Date" value={formatShortDate(capture.occurred_at)} />
                            <Field label="Type" value={inflow ? 'INFLOW' : 'OUTFLOW'} />
                            <Field label="Account" value={PROVIDER[capture.provider] ?? capture.provider} />
                            <Field label="Status" value="PENDING" />
                            {!!who && <Field label={inflow ? 'From' : 'To'} value={who} />}
                            {capture.fee != null && Number(capture.fee) > 0 && <Field label="Fee" value={formatKwacha(Number(capture.fee))} />}
                            {!!capture.provider_reference && <Field label="Reference" value={capture.provider_reference} />}
                        </View>}
                    </View>

                    <View style={styles.card}>
                        <Pressable style={styles.toggleRow} onPress={() => setItemsOpen((e) => !e)}>
                            <Text style={styles.sectionTitle}>Line Items</Text>
                            <View style={{ padding: 2 }}><ChevronDown size={18} color={colors.textMuted} style={!itemsOpen && { transform: [{ rotate: '-90deg' }] }} /></View>
                        </Pressable>
                        {itemsOpen && (
                            <View style={{ gap: 6, marginTop: 4 }}>
                                <View style={styles.itemTopRow}>
                                    <Text style={styles.itemTitle} numberOfLines={2}>{label}</Text>
                                    <Text style={styles.itemTotal}>{formatKwacha(Number(capture.amount))}</Text>
                                </View>
                                <Pressable style={styles.accountChip} onPress={() => setOpen(true)} accessibilityRole="button">
                                    <Building2 size={13} color={colors.textFaint} />
                                    <Text style={styles.accountChipText} numberOfLines={1}>Assign General Ledger Account…</Text>
                                    <Text style={styles.accountChipChange}>Change</Text>
                                </Pressable>
                            </View>
                        )}
                    </View>
                </ScrollView>
            )}
            <MomoReviewModal capture={open ? capture ?? null : null} busy={book.isPending} onClose={() => setOpen(false)} onConfirm={(c) => { setOpen(false); book.mutate(c); }} />
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvasAlt },
    centre: { paddingVertical: 64, alignItems: 'center', paddingHorizontal: 32 },
    missing: { fontFamily: fonts.body, fontSize: 14, color: colors.textFaint, textAlign: 'center' },
    scroll: { padding: 20, gap: 14, paddingBottom: 48 },
    card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: 20, borderWidth: 1, borderColor: colors.border, gap: 8 },
    pillRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill, borderWidth: 1 },
    pillIn: { backgroundColor: '#ECFDF5', borderColor: '#D1FAE5' },
    pillOut: { backgroundColor: colors.canvasAlt, borderColor: colors.border },
    pillPending: { backgroundColor: '#FFFBEB', borderColor: '#FDE68A' },
    pillText: { fontFamily: fonts.bodyBold, fontSize: 9, letterSpacing: 0.5 },
    amount: { fontFamily: fonts.display, fontSize: 32, color: colors.navy, marginTop: 4 },
    description: { fontFamily: fonts.body, fontSize: 15, color: colors.text, marginTop: 4, lineHeight: 21 },
    balanceAfter: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint, marginTop: 4 },
    sectionTitle: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    field: { flexDirection: 'row', justifyContent: 'space-between', gap: 16, paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
    fieldLabel: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted },
    fieldValue: { flex: 1, fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.text, textAlign: 'right' },
    toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    itemTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 },
    itemTitle: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text },
    itemTotal: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text },
    accountChip: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.canvasAlt, paddingHorizontal: 10, paddingVertical: 7, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, marginTop: 4 },
    accountChipText: { flex: 1, fontFamily: fonts.bodyMedium, fontSize: 11, color: colors.textFaint },
    accountChipChange: { fontFamily: fonts.bodyBold, fontSize: 10, color: colors.blue },
    hint: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, lineHeight: 19 },
    btn: { height: 46, borderRadius: radius.pill, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
    btnText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#FFFFFF' },
});
