import { View, Text, Pressable, ScrollView, StyleSheet, ActivityIndicator, Alert, Switch, Platform } from 'react-native';
import { Stack, router } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Smartphone, Mail, Wallet, Check, MessageSquareText, ChevronRight, TrendingUp, HandCoins, ListChecks } from 'lucide-react-native';
import { userService } from 'core';
import type { NotifyChannel, SalaryDestination, PreferencesResponse, PushTopic } from 'core';
import { ScreenHeader } from '../../src/components/ScreenHeader';
import { InlineSearchSelect } from '../../src/components/InlineSearchSelect';
import { colors, fonts, radius } from '../../src/theme/tokens';

/** Versioned so a response saved by an older build (a different shape) is never read back from the persisted cache. */
const PREFS_KEY = ['preferences', 'v2'];
const DEFAULT_ID = '__default__';
const WALLET_ID = '__wallet__';
const PAYROLL_ID = '__payroll__';

/**
 * Settings → Preferences (personal accounts): where notifications arrive, which AI models do what, and — for people on an
 * employer's payroll — where the salary is paid. Every change saves immediately.
 */
export default function PreferencesScreen() {
    const qc = useQueryClient();
    const { data, isLoading, isError, refetch } = useQuery({ queryKey: PREFS_KEY, queryFn: () => userService.getMyPreferences() });

    const save = useMutation({
        mutationFn: (patch: Parameters<typeof userService.updateMyPreferences>[0]) => userService.updateMyPreferences(patch),
        onMutate: async (patch) => {
            await qc.cancelQueries({ queryKey: PREFS_KEY });
            const prev = qc.getQueryData<PreferencesResponse>(PREFS_KEY);
            if (prev) {
                qc.setQueryData<PreferencesResponse>(PREFS_KEY, {
                    ...prev,
                    preferences: {
                        notifications: {
                            ...prev.preferences.notifications,
                            ...patch.notifications,
                            topics: { ...prev.preferences.notifications.topics, ...patch.notifications?.topics },
                        } as any,
                        ai: { ...prev.preferences.ai, ...patch.ai },
                        payroll: { ...prev.preferences.payroll, account_id: null, ...patch.payroll } as any,
                    },
                });
            }
            return { prev };
        },
        onError: (e: Error, _v, ctx) => { if (ctx?.prev) qc.setQueryData(PREFS_KEY, ctx.prev); Alert.alert('Could not save', e.message); },
        onSettled: () => { void qc.invalidateQueries({ queryKey: PREFS_KEY }); },
    });

    const test = useMutation({
        mutationFn: (topic: PushTopic) => userService.sendTestPush(topic),
        onSuccess: (r) => {
            if (r.devices === 0) Alert.alert('No phone to send to', 'This phone has not registered for notifications yet. Allow notifications for MoneyWise, then sign out and back in.');
        },
        onError: (e: Error) => Alert.alert('Could not send a test', e.message),
    });

    const p = data?.preferences;
    const pushOff = p?.notifications.channel === 'EMAIL';
    const topics: { id: PushTopic; label: string; sub: string; icon: React.ReactNode }[] = [
        { id: 'to_confirm', label: 'Transactions to confirm', sub: 'A daily nudge to categorise captured transactions', icon: <ListChecks size={18} color={colors.blue} /> },
        { id: 'reminders', label: 'Money owed', sub: 'When someone owes you, or you owe someone', icon: <HandCoins size={18} color={colors.blue} /> },
        { id: 'insights', label: 'Progress updates', sub: 'How your spending, saving and growth are going', icon: <TrendingUp size={18} color={colors.blue} /> },
    ];
    const channels: { id: NotifyChannel; label: string; sub: string; icon: React.ReactNode }[] = [
        { id: 'BOTH', label: 'App and email', sub: 'Get a push notification and an email', icon: <Bell size={18} color={colors.blue} /> },
        { id: 'APP', label: 'App only', sub: 'Push notifications on your phone, no emails', icon: <Smartphone size={18} color={colors.blue} /> },
        { id: 'EMAIL', label: 'Email only', sub: 'Emails only, no push notifications', icon: <Mail size={18} color={colors.blue} /> },
    ];

    const salaryItems = [
        ...(data?.salary.personalAccount ? [{ id: WALLET_ID, label: 'My MoneyWise personal account' }] : []),
        ...(data?.salary.accounts ?? []).map((a) => ({ id: a.id, label: `${a.kind === 'BANK' ? 'Bank' : 'Mobile money'}: ${a.label}${a.is_default ? ' (primary)' : ''}` })),
        { id: PAYROLL_ID, label: 'Use the details my employer has on file' },
    ];
    const salarySelected = !p ? null : p.payroll.destination === 'PERSONAL_WALLET' ? WALLET_ID : p.payroll.account_id ?? PAYROLL_ID;

    const modelItems = (list: { id: string; label: string }[]) => [{ id: DEFAULT_ID, label: 'Automatic (recommended)' }, ...list.map((m) => ({ id: m.id, label: m.label }))];

    return (
        <View style={styles.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <ScreenHeader title="Preferences" />
            {isLoading ? (
                <View style={styles.centre}><ActivityIndicator color={colors.blue} /></View>
            ) : isError || !data || !p ? (
                <View style={styles.centre}>
                    <Text style={styles.muted}>We couldn’t load your preferences.</Text>
                    <Pressable onPress={() => refetch()} style={styles.retry}><Text style={styles.retryText}>Try again</Text></Pressable>
                </View>
            ) : (
                <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
                    <Text style={styles.sectionLabel}>NOTIFICATIONS</Text>
                    <View style={styles.card}>
                        {channels.map((c, i) => (
                            <Choice key={c.id} icon={c.icon} label={c.label} sub={c.sub} selected={p.notifications.channel === c.id} border={i > 0}
                                onPress={() => save.mutate({ notifications: { channel: c.id } })} />
                        ))}
                    </View>
                    <Text style={styles.hint}>Applies to updates about your personal account — payments in, money sent and requests.</Text>

                    <Text style={[styles.sectionLabel, { marginTop: 24 }]}>PUSH NOTIFICATIONS ABOUT</Text>
                    <View style={styles.card}>
                        {topics.map((t, i) => {
                            const on = p.notifications.topics?.[t.id] !== false;
                            const testing = test.isPending && test.variables === t.id;
                            return (
                                <View key={t.id} style={[styles.row, i > 0 && styles.rowBorder, pushOff && { opacity: 0.45 }]}>
                                    {t.icon}
                                    <View style={styles.rowMain}>
                                        <Text style={styles.rowLabel}>{t.label}</Text>
                                        <Text style={styles.rowSub}>{t.sub}</Text>
                                        {on && !pushOff && (
                                            <Pressable onPress={() => test.mutate(t.id)} disabled={test.isPending} hitSlop={6} style={({ pressed }) => [styles.testBtn, pressed && { opacity: 0.6 }]}>
                                                {testing ? <ActivityIndicator size="small" color={colors.blue} /> : <Text style={styles.testText}>Send a test</Text>}
                                            </Pressable>
                                        )}
                                    </View>
                                    <Switch
                                        value={on && !pushOff}
                                        disabled={pushOff}
                                        onValueChange={(v) => save.mutate({ notifications: { topics: { [t.id]: v } } })}
                                        trackColor={{ true: colors.blue, false: colors.borderStrong }}
                                        thumbColor={Platform.OS === 'android' ? '#FFFFFF' : undefined}
                                        accessibilityLabel={t.label}
                                    />
                                </View>
                            );
                        })}
                    </View>
                    <Text style={styles.hint}>
                        {pushOff ? 'You chose email only, so no push notifications are sent. Choose "App only" or "App and email" to use these.' : 'You can also mute each of these from your phone’s notification settings.'}
                    </Text>

                    <Text style={[styles.sectionLabel, { marginTop: 24 }]}>MOBILE MONEY AND BANK MESSAGES</Text>
                    <View style={styles.card}>
                        <Pressable onPress={() => router.push('/settings/momo-capture')} style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
                            <MessageSquareText size={18} color={colors.blue} />
                            <View style={styles.rowMain}>
                                <Text style={styles.rowLabel}>Record from messages</Text>
                                <Text style={styles.rowSub}>Mobile money and bank transactions from this phone’s messages</Text>
                            </View>
                            <ChevronRight size={18} color={colors.textFaint} />
                        </Pressable>
                    </View>

                    <Text style={[styles.sectionLabel, { marginTop: 24 }]}>AI MODELS</Text>
                    <View style={[styles.card, { padding: 16 }]}>
                        <View style={styles.aiHead}><Text style={styles.aiTitle}>Assistant</Text></View>
                        <Text style={styles.aiSub}>The model the Assistant answers with by default.</Text>
                        <InlineSearchSelect
                            items={modelItems(data.options.assistantModels)} selectedId={p.ai.assistant_model ?? DEFAULT_ID}
                            placeholder="Automatic (recommended)" searchPlaceholder="Search models…" maxVisible={8}
                            onSelect={(i) => save.mutate({ ai: { assistant_model: i.id === DEFAULT_ID ? null : i.id } })}
                        />
                        <View style={[styles.aiHead, { marginTop: 18 }]}><Text style={styles.aiTitle}>Categorising transactions</Text></View>
                        <Text style={styles.aiSub}>The model that sorts your payments into categories.</Text>
                        <InlineSearchSelect
                            items={modelItems(data.options.categorizationModels)} selectedId={p.ai.categorization_model ?? DEFAULT_ID}
                            placeholder="Automatic (recommended)" searchPlaceholder="Search models…" maxVisible={8}
                            onSelect={(i) => save.mutate({ ai: { categorization_model: i.id === DEFAULT_ID ? null : i.id } })}
                        />
                    </View>

                    {data.salary.available && (
                        <>
                            <Text style={[styles.sectionLabel, { marginTop: 24 }]}>SALARY</Text>
                            <View style={[styles.card, { padding: 16 }]}>
                                <View style={styles.aiHead}><Wallet size={16} color={colors.blue} /><Text style={styles.aiTitle}>Pay my salary into</Text></View>
                                <Text style={styles.aiSub}>
                                    Where {(data.salary.employers ?? []).length ? data.salary.employers.join(', ') : 'your employer'} pays you. Takes effect from the next payroll.
                                </Text>
                                <InlineSearchSelect
                                    items={salaryItems}
                                    selectedId={salarySelected}
                                    placeholder="Choose where to be paid"
                                    searchPlaceholder="Search…"
                                    maxVisible={12}
                                    onSelect={(i) => {
                                        if (i.id === WALLET_ID) save.mutate({ payroll: { destination: 'PERSONAL_WALLET' as SalaryDestination } });
                                        else if (i.id === PAYROLL_ID) save.mutate({ payroll: { destination: 'BANK' as SalaryDestination, account_id: null } });
                                        else {
                                            const acc = (data.salary.accounts ?? []).find((x) => x.id === i.id);
                                            if (acc) save.mutate({ payroll: { destination: acc.kind as SalaryDestination, account_id: acc.id } });
                                        }
                                    }}
                                />
                                {(data.salary.accounts ?? []).length === 0 && (
                                    <Text style={styles.hint}>Add bank or mobile money accounts in My Profile to choose them here.</Text>
                                )}
                            </View>
                        </>
                    )}
                </ScrollView>
            )}
        </View>
    );
}

const Choice: React.FC<{ icon: React.ReactNode; label: string; sub?: string; selected: boolean; border?: boolean; disabled?: boolean; onPress: () => void }> = ({ icon, label, sub, selected, border, disabled, onPress }) => (
    <Pressable onPress={onPress} disabled={disabled} style={({ pressed }) => [styles.row, border && styles.rowBorder, disabled && { opacity: 0.45 }, pressed && { opacity: 0.6 }]} accessibilityRole="radio" accessibilityState={{ selected, disabled }}>
        {icon}
        <View style={styles.rowMain}>
            <Text style={styles.rowLabel}>{label}</Text>
            {!!sub && <Text style={styles.rowSub}>{sub}</Text>}
        </View>
        <View style={[styles.radio, selected && styles.radioOn]}>{selected && <Check size={13} color="#FFFFFF" strokeWidth={3} />}</View>
    </Pressable>
);

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvas },
    centre: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
    muted: { fontFamily: fonts.body, fontSize: 14, color: colors.textMuted },
    retry: { paddingHorizontal: 18, paddingVertical: 10, borderRadius: radius.pill, backgroundColor: colors.blue },
    retryText: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#FFFFFF' },
    scroll: { padding: 20, paddingBottom: 48 },
    sectionLabel: { fontFamily: fonts.bodyBold, fontSize: 12, letterSpacing: 0.6, color: colors.textMuted, marginBottom: 8, marginLeft: 4 },
    card: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, overflow: 'visible' },
    row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 14 },
    rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderStrong },
    rowMain: { flex: 1, gap: 2 },
    rowLabel: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    rowSub: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint, lineHeight: 17 },
    radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
    radioOn: { backgroundColor: colors.blue, borderColor: colors.blue },
    hint: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint, marginTop: 8, marginLeft: 4, lineHeight: 17 },
    testBtn: { alignSelf: 'flex-start', marginTop: 8, paddingHorizontal: 12, paddingVertical: 5, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.blue, minWidth: 92, alignItems: 'center' },
    testText: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.blue },
    aiHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    aiTitle: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    aiSub: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint, marginTop: 3, marginBottom: 10 },
});
