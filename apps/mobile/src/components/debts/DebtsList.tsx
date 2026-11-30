import { useState } from 'react';
import { View, Text, ScrollView, StyleSheet, ActivityIndicator, RefreshControl, Pressable } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { HandCoins } from 'lucide-react-native';
import { apiJson, formatKwacha } from 'core';
import { colors, fonts } from '../../theme/tokens';

interface Debt { id: string; side: 'OWE' | 'OWED'; type: 'PERSON' | 'COMPANY'; name: string; dueDate: string | null; balance: number; entries: number; overdue: boolean }
interface Overview { owe: Debt[]; owed: Debt[]; settled: Debt[]; totals: { owe: number; owed: number; net: number }; mirror: Debt[] }
type Filter = 'ALL' | 'OWE' | 'OWED' | 'SETTLED';

const RED = '#BE123C';
const GREEN = '#047857';
const when = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** One quiet line per debt: who, how many transactions (and when it's due), and the amount with which way it runs. */
const Row: React.FC<{ d: Debt; label?: string; first: boolean }> = ({ d, label, first }) => {
    const settled = d.balance <= 0.004;
    const tone = settled ? '#9CA3AF' : d.side === 'OWE' ? RED : GREEN;
    return (
        <View style={[styles.row, !first && styles.rowBorder]}>
            <View style={{ flex: 1 }}>
                <Text style={styles.rowName} numberOfLines={1}>{label ?? d.name}</Text>
                <Text style={styles.rowSub} numberOfLines={1}>
                    {d.entries} transaction{d.entries === 1 ? '' : 's'}
                    {d.dueDate ? <Text style={d.overdue ? { color: RED } : undefined}>{`  ·  ${d.overdue ? 'Overdue' : 'Due'} ${when(d.dueDate)}`}</Text> : null}
                </Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
                <Text style={[styles.rowAmount, { color: settled ? '#9CA3AF' : colors.text }]}>{formatKwacha(d.balance)}</Text>
                <Text style={[styles.rowSide, { color: tone }]}>{settled ? 'Settled' : d.side === 'OWE' ? 'You owe' : 'Owed to you'}</Text>
            </View>
        </View>
    );
};

/** Net position, a thin bar comparing the two sides, and the two totals: one white card, no colour blocks. */
const Summary: React.FC<{ owe: number; owed: number; net: number; oweCount: number; owedCount: number }> = ({ owe, owed, net, oweCount, owedCount }) => {
    const total = owe + owed;
    const owePct = total > 0 ? (owe / total) * 100 : 0;
    const line = total === 0 ? 'No debts open' : net === 0 ? 'What you owe and are owed cancel out' : net > 0 ? 'You’re owed more than you owe' : 'You owe more than you’re owed';
    return (
        <View style={styles.card}>
            <Text style={styles.cardLabel}>Net position</Text>
            <Text style={[styles.net, net > 0 && { color: GREEN }, net < 0 && { color: RED }]}>{net < 0 ? '−' : ''}{formatKwacha(Math.abs(net))}</Text>
            <Text style={styles.netLine}>{line}</Text>
            <View style={styles.bar}>
                {total > 0 ? <><View style={{ width: `${owePct}%`, backgroundColor: '#FDA4AF' }} /><View style={{ flex: 1, backgroundColor: '#6EE7B7' }} /></> : null}
            </View>
            <View style={styles.sides}>
                <View style={styles.side}>
                    <Text style={styles.sideLabel}>You owe</Text>
                    <Text style={[styles.sideValue, owe > 0 && { color: RED }]}>{formatKwacha(owe)}</Text>
                    <Text style={styles.sideSub}>{oweCount === 0 ? 'Nothing to pay back' : `to ${oweCount}`}</Text>
                </View>
                <View style={styles.sideDivider} />
                <View style={[styles.side, { paddingLeft: 16 }]}>
                    <Text style={styles.sideLabel}>Owed to you</Text>
                    <Text style={[styles.sideValue, owed > 0 && { color: GREEN }]}>{formatKwacha(owed)}</Text>
                    <Text style={styles.sideSub}>{owedCount === 0 ? 'Nobody owes you' : `from ${owedCount}`}</Text>
                </View>
            </View>
        </View>
    );
};

/**
 * Who you owe and who owes you, as a tab of Schedules on the phone: a summary, plain text filters and a row per person or company. Debts are made by tagging a
 * transaction (Loan received, Repayment made, Advance given, ...) from its detail screen. The web also lets you set due dates and untag.
 */
export const DebtsList: React.FC = () => {
    const q = useQuery({ queryKey: ['debts', 'overview'], retry: false, queryFn: () => apiJson<Overview>('/debts') });
    const [filter, setFilter] = useState<Filter>('ALL');
    const d = q.data;
    if (q.isPending) return <ActivityIndicator style={{ marginTop: 40 }} color={colors.blue} />;
    if (q.isError || !d) return <Text style={styles.muted}>Couldn’t load your debts.</Text>;

    const nothing = d.owe.length + d.owed.length + d.settled.length + d.mirror.length === 0;
    const rows = filter === 'OWE' ? d.owe : filter === 'OWED' ? d.owed : filter === 'SETTLED' ? d.settled : [...d.owe, ...d.owed];
    const tabs: { key: Filter; label: string; n: number }[] = [{ key: 'ALL', label: 'All', n: d.owe.length + d.owed.length }, { key: 'OWE', label: 'You owe', n: d.owe.length }, { key: 'OWED', label: 'Owed to you', n: d.owed.length }, { key: 'SETTLED', label: 'Settled', n: d.settled.length }];

    return (
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => q.refetch()} />}>
            <Summary owe={d.totals.owe} owed={d.totals.owed} net={d.totals.net} oweCount={d.owe.length} owedCount={d.owed.length} />
            {nothing ? (
                <View style={styles.empty}>
                    <View style={styles.emptyIcon}><HandCoins size={22} color={colors.blue} /></View>
                    <Text style={styles.emptyTitle}>No debts yet</Text>
                    <Text style={styles.muted}>Open a transaction, tap its category and choose a debt tag such as Loan received, Repayment made or Advance given. Say who it’s with and the balance builds up here.</Text>
                </View>
            ) : (
                <>
                    <View style={styles.tabs}>
                        {tabs.map((t) => (
                            <Pressable key={t.key} onPress={() => setFilter(t.key)} hitSlop={6}>
                                <Text style={[styles.tab, filter === t.key && styles.tabOn]}>{t.label}{t.n > 0 ? `  ${t.n}` : ''}</Text>
                            </Pressable>
                        ))}
                    </View>
                    {rows.length === 0 ? <Text style={styles.muted}>Nothing here.</Text> : (
                        <View style={styles.card}>{rows.map((x, i) => <Row key={x.id} d={x} first={i === 0} />)}</View>
                    )}
                    {d.mirror.length > 0 && (
                        <>
                            <Text style={styles.heading}>With the people in this workspace</Text>
                            <View style={styles.card}>{d.mirror.map((x, i) => <Row key={x.id} d={x} first={i === 0} label={`${x.side === 'OWE' ? 'We owe' : 'Owed to us by'} ${x.name}`} />)}</View>
                        </>
                    )}
                </>
            )}
        </ScrollView>
    );
};

const styles = StyleSheet.create({
    content: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 96, gap: 16 },
    muted: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, textAlign: 'center', marginTop: 12, paddingHorizontal: 12 },
    // The same white card as Home.
    card: { backgroundColor: '#FFFFFF', borderRadius: 24, borderWidth: 1, borderColor: '#E5E7EB', paddingHorizontal: 20, paddingVertical: 16, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 3 },
    cardLabel: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#000000' },
    net: { fontFamily: fonts.bodyBold, fontSize: 28, color: colors.text, marginTop: 8 },
    netLine: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted, marginTop: 2 },
    bar: { flexDirection: 'row', height: 4, borderRadius: 2, overflow: 'hidden', backgroundColor: '#E5E5E5', marginTop: 14 },
    sides: { flexDirection: 'row', marginTop: 16 },
    side: { flex: 1 },
    sideDivider: { width: StyleSheet.hairlineWidth * 2, backgroundColor: '#E5E7EB' },
    sideLabel: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted },
    sideValue: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.text, marginTop: 2 },
    sideSub: { fontFamily: fonts.body, fontSize: 11, color: colors.textFaint, marginTop: 1 },
    tabs: { flexDirection: 'row', gap: 18, paddingHorizontal: 4 },
    tab: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.textFaint },
    tabOn: { fontFamily: fonts.bodyBold, color: '#000000' },
    heading: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text, paddingHorizontal: 4 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
    rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#E5E7EB' },
    rowName: { fontFamily: fonts.bodyMedium, fontSize: 13, color: '#000000' },
    rowSub: { fontFamily: fonts.body, fontSize: 11, color: colors.textFaint, marginTop: 2 },
    rowAmount: { fontFamily: fonts.bodyBold, fontSize: 13 },
    rowSide: { fontFamily: fonts.body, fontSize: 10, marginTop: 2 },
    empty: { alignItems: 'center', paddingVertical: 28 },
    emptyIcon: { width: 48, height: 48, borderRadius: 16, backgroundColor: '#EFF6FF', alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
    emptyTitle: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.text },
});
