import { useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, TextInput, ActivityIndicator, Alert, Share, RefreshControl, Platform } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Lock } from 'lucide-react-native';
import { coupleService, formatKwacha } from 'core';
import type { CoupleAccountLevel, CoupleShareLevel, PartnerDetail } from 'core';
import { useGoBack } from '../../src/hooks/useGoBack';
import { usePartnerApproval, ApprovalWaiting, needsApproval } from '../../src/hooks/usePartnerApproval';
import { colors, fonts, radius } from '../../src/theme/tokens';
import { cardShadow } from '../../src/components/home/HomeCard';

const inviteLink = (code: string) => `https://moneywise.blueopus.cloud/couple/join/${code}`;
const monthName = (key: string) => new Date(`${key}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

/** A small segmented choice, in the style of the Home and Grow toggles. */
const Seg: React.FC<{ value: string; options: [string, string][]; onChange: (v: string) => void; disabled?: boolean }> = ({ value, options, onChange, disabled }) => (
    <View style={styles.seg}>
        {options.map(([v, label]) => (
            <Pressable key={v} disabled={disabled} onPress={() => onChange(v)} style={[styles.segBtn, value === v && styles.segBtnOn]} accessibilityRole="radio" accessibilityState={{ selected: value === v }}>
                <Text style={[styles.segText, value === v && styles.segTextOn]}>{label}</Text>
            </Pressable>
        ))}
    </View>
);

/**
 * One connection (your Couple, or a friend). Shows what this person has chosen to share with you, and lets you choose what you
 * show them: spending, income, each wallet or account, each savings goal. Nothing is shared until you choose. Opened with
 * ?setup=1 right after connecting, so the choices come first.
 */
export default function PartnerScreen() {
    const { id, setup } = useLocalSearchParams<{ id: string; setup?: string }>();
    const insets = useSafeAreaInsets();
    const router = useRouter();
    const goBack = useGoBack();
    const qc = useQueryClient();
    const [openAccount, setOpenAccount] = useState<string | null>(null);
    const [action, setAction] = useState('');
    const [setupDone, setSetupDone] = useState(false);

    const key = ['couple', id];
    const q = useQuery({ queryKey: key, queryFn: () => coupleService.get(String(id)), retry: false });
    const refresh = () => { void qc.invalidateQueries({ queryKey: ['couple'] }); };
    // Alert.alert does nothing on the web, so a failed change is also shown on the page.
    const [problem, setProblem] = useState<string | null>(null);
    const fail = (e: Error) => { setProblem(e.message); Alert.alert('Connection', e.message); };

    /**
     * A sharing choice shows at once and is sent in the background. The page itself is slow to rebuild (it adds up this month's
     * figures), so waiting for it made the toggles look dead. If the change is refused, the old choice comes back.
     */
    const optimistic = <V,>(apply: (d: PartnerDetail, v: V) => PartnerDetail) => ({
        onMutate: async (v: V) => {
            setProblem(null);
            await qc.cancelQueries({ queryKey: key });
            const previous = qc.getQueryData<PartnerDetail>(key);
            if (previous) qc.setQueryData<PartnerDetail>(key, apply(previous, v));
            return { previous };
        },
        onError: (e: Error, _v: V, ctx: { previous?: PartnerDetail } | undefined) => { if (ctx?.previous) qc.setQueryData(key, ctx.previous); fail(e); },
    });

    const shareTotals = useMutation({
        mutationFn: (p: { spend?: CoupleShareLevel; income?: CoupleShareLevel }) => coupleService.setShare(String(id), p),
        ...optimistic<{ spend?: CoupleShareLevel; income?: CoupleShareLevel }>((d, p) => ({ ...d, me: { ...d.me, spendLevel: p.spend ?? d.me.spendLevel, incomeLevel: p.income ?? d.me.incomeLevel } })),
    });
    const shareItem = useMutation({
        mutationFn: (v: { key: string; level: CoupleAccountLevel }) => coupleService.setItemShare(String(id), v.key, v.level),
        ...optimistic<{ key: string; level: CoupleAccountLevel }>((d, v) => ({ ...d, myItems: d.myItems.map((i) => (i.key === v.key ? { ...i, level: v.level } : i)) })),
    });
    const checkin = useMutation({ mutationFn: (response: 'AGREE' | 'DISCUSS') => coupleService.setCheckin(String(id), response, action.trim() || undefined), onSuccess: refresh, onError: fail });
    const approval = usePartnerApproval();
    const leave = useMutation({
        mutationFn: async () => {
            try { return await coupleService.leave(String(id)); }
            catch (e: any) {
                if (!needsApproval(e)) throw e;
                const approvalId = await approval.ask({ kind: 'LEAVE', coupleId: String(id) });
                return coupleService.leave(String(id), approvalId);
            }
        },
        onSuccess: () => { refresh(); router.replace('/couple' as any); },
        onError: (e: Error) => { if (e.message !== 'Cancelled') fail(e); },
    });
    // Protecting a goal is free. Taking the protection off asks the partner first.
    const protect = useMutation({
        mutationFn: async (v: { goalId: string; on: boolean }) => {
            try { return await coupleService.setProtection(String(id), v.goalId, v.on); }
            catch (e: any) {
                if (v.on || !needsApproval(e)) throw e;
                const approvalId = await approval.ask({ kind: 'UNPROTECT', goalId: v.goalId });
                return coupleService.setProtection(String(id), v.goalId, false, approvalId);
            }
        },
        onSuccess: refresh,
        onError: (e: Error) => { if (e.message !== 'Cancelled') fail(e); },
    });
    const answer = useMutation({
        mutationFn: (v: { id: string; decision: 'APPROVE' | 'DECLINE' }) => coupleService.decide(v.id, v.decision),
        onSuccess: refresh,
        onError: fail,
    });

    // Alert.alert with buttons does nothing on the web, so the web asks with the browser's own confirm box.
    const confirmLeave = () => {
        const title = 'Leave this connection?';
        const body = 'It ends for both of you. Nothing in either person’s accounts is deleted.';
        if (Platform.OS === 'web') { if (typeof window !== 'undefined' && window.confirm(`${title}

${body}`)) leave.mutate(); return; }
        Alert.alert(title, body, [{ text: 'Cancel', style: 'cancel' }, { text: 'Leave', style: 'destructive', onPress: () => leave.mutate() }]);
    };

    const d = q.data;
    const first = d?.partnerName?.split(' ')[0] ?? 'Your partner';
    const settingUp = setup === '1' && !setupDone;
    const wallets = d?.myItems.filter((i) => i.kind !== 'SAVINGS') ?? [];
    const savings = d?.myItems.filter((i) => i.kind === 'SAVINGS') ?? [];

    const ShareSection = (
        <View style={styles.card}>
            <Text style={styles.cardTitle}>{settingUp ? 'Choose what to share' : 'What you share'}</Text>
            {!!problem && <Text style={styles.error}>{problem}</Text>}
            <Text style={styles.body}>{settingUp ? 'Everything is hidden until you choose. ' : ''}{first} only sees what you pick here. Change it any time.</Text>

            <Text style={styles.sub}>Totals this month</Text>
            <View style={styles.line}><Text style={styles.rowName}>Spending</Text><Seg value={d?.me.spendLevel ?? 'HIDDEN'} options={[['HIDDEN', 'Hidden'], ['TOTALS', 'Shared']]} onChange={(v) => shareTotals.mutate({ spend: v as CoupleShareLevel })} /></View>
            <View style={styles.line}><Text style={styles.rowName}>Income</Text><Seg value={d?.me.incomeLevel ?? 'HIDDEN'} options={[['HIDDEN', 'Hidden'], ['TOTALS', 'Shared']]} onChange={(v) => shareTotals.mutate({ income: v as CoupleShareLevel })} /></View>

            {wallets.length > 0 && <Text style={styles.sub}>Wallets and accounts</Text>}
            {wallets.map((a) => (
                <View key={a.key} style={{ gap: 6 }}>
                    <Text style={styles.rowName} numberOfLines={1}>{a.name}</Text>
                    <Seg value={a.level} options={[['HIDDEN', 'Hidden'], ['TOTALS', 'Totals'], ['FULL', 'Full']]} onChange={(v) => shareItem.mutate({ key: a.key, level: v as CoupleAccountLevel })} />
                </View>
            ))}

            {savings.length > 0 && <Text style={styles.sub}>Savings goals</Text>}
            {savings.map((a) => (
                <View key={a.key} style={{ gap: 6 }}>
                    <View style={styles.line}>
                        <Text style={[styles.rowName, { flex: 1 }]} numberOfLines={1}>{a.name}</Text>
                        <Seg value={a.level === 'HIDDEN' ? 'HIDDEN' : 'TOTALS'} options={[['HIDDEN', 'Hidden'], ['TOTALS', 'Shared']]} onChange={(v) => shareItem.mutate({ key: a.key, level: v as CoupleAccountLevel })} />
                    </View>
                    {!d?.waitingForPartner && a.canProtect && (
                        <View style={styles.line}>
                            <Text style={styles.hint}>{a.protected ? `Every withdrawal needs ${first}'s OK` : 'Withdrawals need no approval'}</Text>
                            <Seg value={a.protected ? 'ON' : 'OFF'} options={[['OFF', 'Open'], ['ON', 'Protected']]} disabled={protect.isPending || !!approval.waiting}
                                onChange={(v) => { const goalId = a.key.slice(2); if ((v === 'ON') !== !!a.protected) protect.mutate({ goalId, on: v === 'ON' }); }} />
                        </View>
                    )}
                </View>
            ))}

            {settingUp && (
                <Pressable style={styles.primary} onPress={() => setSetupDone(true)}><Text style={styles.primaryText}>Done</Text></Pressable>
            )}
        </View>
    );

    return (
        <View style={styles.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
                <Pressable style={styles.iconBtn} onPress={() => goBack()} accessibilityRole="button" accessibilityLabel="Go back"><ChevronLeft size={20} color={colors.textMuted} /></Pressable>
                <Text style={styles.pageTitle} numberOfLines={1}>{d ? (d.partnerName ? first : d.kind === 'COUPLE' ? 'Couple' : 'Friend') : ''}</Text>
            </View>

            <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + 32 }]} showsVerticalScrollIndicator={false}
                refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { void q.refetch(); }} tintColor={colors.blue} />}>
                {q.isPending ? <ActivityIndicator color={colors.blue} style={{ marginTop: 40 }} /> : q.isError || !d ? (
                    <Text style={styles.muted}>Couldn’t load this connection.</Text>
                ) : (
                    <>
                        <ApprovalWaiting waiting={approval.waiting} onCancel={approval.cancel} />

                        {(d.pendingForMe ?? []).map((r) => (
                            <View key={r.id} style={styles.card}>
                                <Text style={styles.cardTitle}>{first} is asking you</Text>
                                <Text style={styles.body}>
                                    {r.kind === 'WITHDRAW' ? `To take ${r.amount != null ? formatKwacha(r.amount) : 'money'} out of “${r.goalName ?? 'a savings goal'}”.`
                                        : r.kind === 'UNPROTECT' ? `To take the protection off “${r.goalName ?? 'a savings goal'}”.` : 'To leave this connection.'}
                                </Text>
                                <View style={{ flexDirection: 'row', gap: 10 }}>
                                    <Pressable style={[styles.primary, { flex: 1 }]} disabled={answer.isPending} onPress={() => answer.mutate({ id: r.id, decision: 'APPROVE' })}><Text style={styles.primaryText}>Approve</Text></Pressable>
                                    <Pressable style={[styles.secondary, { flex: 1 }]} disabled={answer.isPending} onPress={() => answer.mutate({ id: r.id, decision: 'DECLINE' })}><Text style={[styles.secondaryText, { color: colors.text }]}>Decline</Text></Pressable>
                                </View>
                            </View>
                        ))}

                        {settingUp && ShareSection}

                        {d.waitingForPartner && d.inviteCode && (
                            <View style={styles.card}>
                                <Text style={styles.cardTitle}>Invite {d.kind === 'COUPLE' ? 'your partner' : 'your friend'}</Text>
                                <Text style={styles.body}>Send them the link. They can also enter this code under Partners in their app.</Text>
                                <Text style={styles.code} selectable>{d.inviteCode}</Text>
                                <Pressable style={styles.secondary} onPress={() => { void Share.share({ message: `Join me on MoneyWise. Tap to connect: ${inviteLink(d.inviteCode!)} (or open Partners and enter the code ${d.inviteCode})` }); }}>
                                    <Text style={styles.secondaryText}>Share the invite link</Text>
                                </Pressable>
                            </View>
                        )}

                        {!d.waitingForPartner && (
                            <View style={styles.card}>
                                <View style={styles.cardHead}><Text style={styles.cardTitle}>This month</Text><Text style={styles.aside}>{monthName(d.monthKey)}</Text></View>
                                <View style={[styles.row]}>
                                    <Text style={[styles.rowName, { flex: 1 }]}>You · spent</Text>
                                    <Text style={styles.rowAmount}>{d.me.spent != null ? formatKwacha(d.me.spent) : '–'}</Text>
                                </View>
                                {d.me.income != null && d.me.income > 0 && (
                                    <View style={styles.row}><Text style={[styles.rowName, { flex: 1 }]}>You · income</Text><Text style={styles.rowAmount}>{formatKwacha(d.me.income)}</Text></View>
                                )}
                                <View style={[styles.row, styles.rowBorder]}>
                                    <Text style={[styles.rowName, { flex: 1 }]}>{first} · spent</Text>
                                    {d.partner?.spendShared && d.partner.spent != null ? <Text style={styles.rowAmount}>{formatKwacha(d.partner.spent)}</Text> : <View style={styles.private}><Lock size={12} color={colors.textFaint} /><Text style={styles.privateText}>Private</Text></View>}
                                </View>
                                <View style={styles.row}>
                                    <Text style={[styles.rowName, { flex: 1 }]}>{first} · income</Text>
                                    {d.partner?.incomeShared && d.partner.income != null ? <Text style={styles.rowAmount}>{formatKwacha(d.partner.income)}</Text> : <View style={styles.private}><Lock size={12} color={colors.textFaint} /><Text style={styles.privateText}>Private</Text></View>}
                                </View>
                            </View>
                        )}

                        {d.partnerAccounts.length > 0 && (
                            <View style={styles.card}>
                                <Text style={styles.cardTitle}>{first}’s shared accounts</Text>
                                {d.partnerAccounts.map((a, i) => (
                                    <View key={a.key} style={[i > 0 && styles.rowBorder, { paddingVertical: 10 }]}>
                                        <Pressable disabled={!a.transactions} onPress={() => setOpenAccount(openAccount === a.key ? null : a.key)} style={styles.accRow}>
                                            <View style={{ flex: 1 }}>
                                                <Text style={styles.rowName} numberOfLines={1}>{a.name}</Text>
                                                <Text style={styles.hint}>In {formatKwacha(a.moneyIn)} · Out {formatKwacha(a.moneyOut)} this month{a.transactions ? ' · tap to see activity' : ''}</Text>
                                            </View>
                                            <Text style={styles.rowAmount}>{formatKwacha(a.balance)}</Text>
                                        </Pressable>
                                        {openAccount === a.key && a.transactions && (
                                            a.transactions.length === 0 ? <Text style={styles.hint}>No activity yet.</Text> : a.transactions.map((t, j) => (
                                                <View key={`${a.key}-${j}`} style={styles.txRow}>
                                                    <Text style={styles.txDesc} numberOfLines={1}>{t.description}</Text>
                                                    <Text style={[styles.txAmt, t.direction === 'IN' && { color: colors.positiveInk }]}>{t.direction === 'IN' ? '+' : '−'}{formatKwacha(t.amount)}</Text>
                                                </View>
                                            ))
                                        )}
                                    </View>
                                ))}
                            </View>
                        )}

                        {d.partnerSavings.length > 0 && (
                            <View style={styles.card}>
                                <Text style={styles.cardTitle}>{first}’s savings goals</Text>
                                {d.partnerSavings.map((s, i) => {
                                    const pct = Math.round((s.progress ?? 0) * 100);
                                    return (
                                        <View key={s.key} style={[i > 0 && { marginTop: 10 }, { gap: 3 }]}>
                                            <View style={styles.accRow}>
                                                <Text style={[styles.rowName, { flex: 1 }]} numberOfLines={1}>{s.name}</Text>
                                                <Text style={styles.rowAmount}>{s.targetAmount ? `${pct}%` : formatKwacha(s.balance)}</Text>
                                            </View>
                                            {!!s.targetAmount && <View style={styles.track}><View style={[styles.fill, { width: `${Math.min(100, Math.max(0, pct))}%` }]} /></View>}
                                            {!!s.targetAmount && <Text style={styles.hint}>{formatKwacha(s.balance)} of {formatKwacha(s.targetAmount)}</Text>}
                                        </View>
                                    );
                                })}
                            </View>
                        )}

                        {!d.waitingForPartner && (
                            <View style={styles.card}>
                                <View style={styles.cardHead}><Text style={styles.cardTitle}>Monthly check-in</Text><Text style={styles.aside}>{monthName(d.monthKey)}</Text></View>
                                <Text style={styles.body}>Look at the month together. Do you agree with how it went, or do you want to talk about it? Add one thing you will do next month.</Text>
                                <Seg value={d.checkin.mine?.response ?? ''} options={[['AGREE', 'We’re good'], ['DISCUSS', 'Let’s discuss']]} disabled={checkin.isPending} onChange={(v) => checkin.mutate(v as 'AGREE' | 'DISCUSS')} />
                                <TextInput style={styles.input} value={action || d.checkin.mine?.action || ''} onChangeText={setAction} placeholder="One thing I’ll do next month" placeholderTextColor={colors.textFaint} maxLength={160} onEndEditing={() => { if (d.checkin.mine) checkin.mutate(d.checkin.mine.response); }} />
                                {d.checkin.partner ? (
                                    <Text style={styles.hint}>{first}: {d.checkin.partner.response === 'AGREE' ? 'We’re good' : 'Let’s discuss'}{d.checkin.partner.action ? ` · “${d.checkin.partner.action}”` : ''}</Text>
                                ) : <Text style={styles.hint}>{first} hasn’t answered yet.</Text>}
                            </View>
                        )}

                        {!settingUp && ShareSection}

                        <Pressable hitSlop={8} onPress={confirmLeave} disabled={leave.isPending}>
                            <Text style={styles.leave}>Leave</Text>
                        </Pressable>
                    </>
                )}
            </ScrollView>
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvas },
    header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingBottom: 12, marginBottom: 4 },
    pageTitle: { flex: 1, fontFamily: fonts.advercase, fontSize: 30, color: '#000000' },
    iconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
    page: { paddingHorizontal: 20, paddingTop: 4, gap: 16 },
    muted: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, textAlign: 'center', marginTop: 12, paddingHorizontal: 12 },
    card: { backgroundColor: '#FFFFFF', borderRadius: 24, borderWidth: 1, borderColor: '#E5E7EB', paddingHorizontal: 20, paddingVertical: 18, gap: 10, ...cardShadow },
    cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    cardTitle: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#000000' },
    aside: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted },
    body: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, lineHeight: 19 },
    sub: { fontFamily: fonts.bodyBold, fontSize: 11, color: colors.textFaint, letterSpacing: 0.6, textTransform: 'uppercase', marginTop: 6 },
    error: { fontFamily: fonts.bodyMedium, fontSize: 12, color: colors.danger },
    hint: { fontFamily: fonts.body, fontSize: 11, color: colors.textFaint, marginTop: 1 },
    primary: { minHeight: 46, borderRadius: radius.pill, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
    primaryText: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#FFFFFF' },
    secondary: { minHeight: 44, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
    secondaryText: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.blue },
    input: { borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 10, fontFamily: fonts.body, fontSize: 13, color: colors.text },
    code: { fontFamily: fonts.bodyBold, fontSize: 28, letterSpacing: 4, color: '#000000', textAlign: 'center', paddingVertical: 6 },
    line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
    rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#E5E7EB' },
    rowName: { fontFamily: fonts.bodyMedium, fontSize: 13, color: '#000000' },
    rowAmount: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#000000' },
    private: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    privateText: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint },
    accRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    txRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 8, paddingLeft: 4 },
    txDesc: { flex: 1, fontFamily: fonts.body, fontSize: 12, color: colors.textMuted },
    txAmt: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#000000' },
    track: { height: 6, backgroundColor: '#E5E5E5', borderRadius: 12, overflow: 'hidden' },
    fill: { height: 6, backgroundColor: '#3B82F6', borderRadius: 60 },
    seg: { flexDirection: 'row', padding: 3, backgroundColor: colors.chipActiveBg, borderRadius: radius.pill },
    segBtn: { flex: 1, paddingVertical: 7, paddingHorizontal: 10, borderRadius: radius.pill, alignItems: 'center' },
    segBtnOn: { backgroundColor: colors.surface, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
    segText: { fontFamily: fonts.bodyMedium, fontSize: 12, color: colors.textMuted },
    segTextOn: { fontFamily: fonts.bodyBold, color: '#000000' },
    leave: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.textMuted, textAlign: 'center', paddingVertical: 8 },
});
