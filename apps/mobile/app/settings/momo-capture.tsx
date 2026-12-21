import { useCallback, useEffect, useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, Switch, Alert, Platform, AppState, ActivityIndicator } from 'react-native';
import { Stack, router, useFocusEffect } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, MessageSquare, Workflow, Inbox, ChevronRight, Check, ClipboardPaste, Unplug, ScanLine, Wallet, History, Landmark } from 'lucide-react-native';
import { captureService, momoCaptureService } from 'core';
import type { MomoCaptureSettings } from 'core';
import { ScreenHeader } from '../../src/components/ScreenHeader';
import { colors, fonts, radius } from '../../src/theme/tokens';
import {
    androidCaptureAvailable, iosCaptureAvailable, iosIntentAvailable, getIosStatus, getAndroidStatus, setAndroidSources, isIosShortcutSetUp, disconnectCapture, bankMessagesOn, setBankMessages,
    importRecentMessages, importFirstTime, firstImportDone, requestSmsPermission, RECENT_IMPORT_COUNT, FIRST_IMPORT_COUNT, MOMO_SETTINGS_KEY, MOMO_CAPTURES_KEY,
} from '../../src/lib/momoCapture';

/** What the iPhone did with the last thing the Shortcuts automation handed it. */
const IOS_RUN_RESULT = {
    sent: 'sent to MoneyWise',
    saved: 'saved on this iPhone, not sent yet',
    nokey: 'saved on this iPhone because capture isn’t connected',
    off: 'not kept because capture is turned off',
    filtered: 'kept on your phone as not a money message',
    empty: 'it was handed no text',
} as const;

const SOURCE_LABEL: Record<string, string> = {
    ANDROID_SMS: 'SMS', ANDROID_NOTIFICATION: 'notification', IOS_SHORTCUT: 'Shortcut', PASTE: 'pasted message',
};

const ago = (iso: string | null) => {
    if (!iso) return null;
    const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
    return `${Math.round(m / 1440)} days ago`;
};

/**
 * Settings → Preferences → Mobile money capture. Turns each capture source on for this phone (a source that still
 * needs a permission goes through its setup walkthrough first), and holds the account-wide choices: review vs
 * auto-book, and which account captured money is booked to.
 */
export default function MomoCaptureSettingsScreen() {
    const qc = useQueryClient();
    const settings = useQuery({ queryKey: MOMO_SETTINGS_KEY, queryFn: () => momoCaptureService.getSettings() });
    // Capture is free on every plan. The server still says whether the combined list can open (planEligible),
    // so a failed lookup just hides the row.
    const captureSettings = useQuery({ queryKey: ['captures', 'settings'], queryFn: () => captureService.settings(), retry: false });
    const allCapturesAvailable = !!captureSettings.data?.planEligible;
    const balances = useQuery({ queryKey: ['momo-capture', 'balances'], queryFn: () => momoCaptureService.balances(), retry: false });
    const [android, setAndroid] = useState(getAndroidStatus());
    const [iosFlag, setIosFlag] = useState(false);
    const [banks, setBanks] = useState(false);

    const refreshDevice = useCallback(() => {
        setAndroid(getAndroidStatus());
        void bankMessagesOn().then(setBanks);
        // With the built-in action, "set up" also needs the key still on this phone (a 401 drops it).
        void isIosShortcutSetUp().then(setIosFlag);
        void qc.invalidateQueries({ queryKey: MOMO_SETTINGS_KEY });
        void qc.invalidateQueries({ queryKey: ['momo-capture', 'balances'] });
    }, [qc]);

    useFocusEffect(refreshDevice);
    useEffect(() => {
        const sub = AppState.addEventListener('change', (s) => { if (s === 'active') refreshDevice(); });
        return () => sub.remove();
    }, [refreshDevice]);

    const save = useMutation({
        mutationFn: (patch: Partial<Pick<MomoCaptureSettings, 'autoPost' | 'destination'>>) => momoCaptureService.updateSettings(patch),
        onSuccess: (data) => qc.setQueryData(MOMO_SETTINGS_KEY, data),
        onError: (e: Error) => Alert.alert('Could not save', e.message),
    });

    const toggleAndroid = async (source: 'notifications' | 'sms', on: boolean) => {
        const s = getAndroidStatus();
        if (!s) return;
        const ready = source === 'notifications' ? s.notificationAccess : s.smsPermission;
        // Switching on a source that lacks its permission = onboarding; it enables the source when it finishes.
        if (on && !ready) { router.push({ pathname: '/settings/momo-capture-setup', params: { mode: source } }); return; }
        try {
            await setAndroidSources({
                notifications: source === 'notifications' ? on : s.notificationsEnabled,
                sms: source === 'sms' ? on : s.smsEnabled,
            });
        } catch (e: any) { Alert.alert('Could not change capture', e.message); }
        refreshDevice();
        // The first time SMS capture goes on: bring in the newest 300 texts and set balances from them.
        if (source === 'sms' && on && !(await firstImportDone())) {
            try {
                const r = await importFirstTime();
                const set = r.balances.filter((b) => b.found);
                Alert.alert('Past messages imported',
                    `Found ${r.imported} mobile money message(s) in your last ${FIRST_IMPORT_COUNT} texts. They're waiting in Review captured.`
                    + (set.length ? `

Balances set from your newest messages: ${set.map((b) => `${b.name} K${Number(b.balance).toFixed(2)}`).join(', ')}.` : ''));
                void qc.invalidateQueries({ queryKey: MOMO_CAPTURES_KEY });
            } catch (e: any) { Alert.alert('Could not import past messages', e.message); }
            refreshDevice();
        }
    };

    const toggleBanks = (on: boolean) => {
        const apply = async () => {
            try { await setBankMessages(on); } catch (e: any) { Alert.alert('Could not change capture', e.message); }
            refreshDevice();
        };
        if (!on) { void apply(); return; }
        // Said before anything is read: capture was agreed to as mobile money only.
        Alert.alert(
            'Read bank messages too?',
            'MoneyWise will also read texts and notifications that name a bank, such as FNB, Zanaco, Absa or Stanbic, and mention an amount. They are sent to MoneyWise and may include your balance and part of your account number.\n\nNothing is added to your accounts until you confirm it. Other messages stay on your phone. You can switch this off any time.',
            [{ text: 'Not now', style: 'cancel' }, { text: 'Turn on', onPress: () => void apply() }],
        );
    };

    const reimport = useMutation({
        mutationFn: async () => {
            if (!android?.smsPermission) {
                const res = await requestSmsPermission();
                if (res !== 'granted') throw new Error('MoneyWise needs SMS access to catch up on recent messages. You can use notification capture or paste messages instead.');
            }
            return importRecentMessages();
        },
        onSuccess: (n) => {
            Alert.alert(n ? 'Import complete' : 'Nothing new', n ? `Found ${n} message(s) among your newest ${RECENT_IMPORT_COUNT}. Already-captured ones were skipped — review the rest in Review captured.` : `No new mobile money messages among your newest ${RECENT_IMPORT_COUNT} texts.`);
            refreshDevice();
            void qc.invalidateQueries({ queryKey: MOMO_CAPTURES_KEY });
        },
        onError: (e: Error) => Alert.alert('Could not import', e.message),
    });

    const disconnect = () => Alert.alert(
        'Turn off capture?',
        'This stops capture on this phone and switches off your capture key, so any MoneyWise shortcut stops sending too. Messages already captured stay.',
        [{ text: 'Cancel', style: 'cancel' }, {
            text: 'Turn off', style: 'destructive',
            onPress: async () => { try { await disconnectCapture(); } catch (e: any) { Alert.alert('Could not turn off', e.message); } refreshDevice(); },
        }],
    );

    const s = settings.data;
    const lastSeen = s?.lastCaptureAt ? `Last message ${ago(s.lastCaptureAt)} by ${SOURCE_LABEL[s.lastCaptureSource ?? ''] ?? 'capture'}` : null;
    // "Set up" is what actually happened, not a flag that sign-out or a reinstall can wipe: this iPhone holds a key AND
    // either the walkthrough was finished or the server has already received a message from the iPhone automation.
    const iosEverSet = iosFlag || s?.lastCaptureSource === 'IOS_SHORTCUT';
    const iosDone = iosEverSet && (!iosIntentAvailable || !!getIosStatus()?.hasToken);
    const moveHere = useMutation({
        mutationFn: () => momoCaptureService.captureHere(),
        onSuccess: (data) => { qc.setQueryData(MOMO_SETTINGS_KEY, data); void qc.invalidateQueries({ queryKey: MOMO_CAPTURES_KEY }); },
        onError: (e: Error) => Alert.alert('Could not move capture', e.message),
    });
    const elsewhere = (s?.elsewhere.captures ?? 0) + (s?.elsewhere.ignored ?? 0);
    const anyOn = Platform.OS === 'android' ? !!(android?.notificationsEnabled || android?.smsEnabled) : iosDone;

    return (
        <View style={styles.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <ScreenHeader title="Mobile money capture" />
            <ScrollView contentContainerStyle={styles.scroll}>
                <Text style={styles.intro}>
                    Book MTN MoMo, Airtel Money and Zamtel Kwacha transactions automatically from the confirmation messages
                    on this phone. {Platform.OS === 'android' && !banks ? 'Only those messages are read.' : 'Only mobile money and bank messages are read. Bank ones wait for you to confirm them.'} Payments already in MoneyWise through your wallet are never booked twice.
                </Text>

                <Text style={styles.sectionLabel}>ON THIS PHONE</Text>
                <View style={styles.card}>
                    {Platform.OS === 'android' ? (
                        androidCaptureAvailable ? (
                            <>
                                <Row
                                    icon={<Bell size={18} color={colors.blue} />} label="Notifications" badge="Recommended"
                                    sub={android?.notificationsEnabled && !android.notificationAccess ? 'Notification access was turned off. Tap to fix.' : 'Reads mobile money SMS alerts as they arrive'}
                                    warn={!!android?.notificationsEnabled && !android.notificationAccess}
                                    onPress={android?.notificationsEnabled && !android.notificationAccess ? () => router.push({ pathname: '/settings/momo-capture-setup', params: { mode: 'notifications' } }) : undefined}
                                    right={<Switch value={!!android?.notificationsEnabled && !!android.notificationAccess} onValueChange={(on) => toggleAndroid('notifications', on)} trackColor={{ true: colors.blue }} />}
                                />
                                <Row
                                    border icon={<MessageSquare size={18} color={colors.blue} />} label="SMS"
                                    sub="Reads mobile money SMS directly. Also lets you import past messages."
                                    right={<Switch value={!!android?.smsEnabled && !!android.smsPermission} onValueChange={(on) => toggleAndroid('sms', on)} trackColor={{ true: colors.blue }} />}
                                />
                                <Row
                                    border icon={<Landmark size={18} color={colors.blue} />} label="Bank messages"
                                    sub={anyOn ? 'Also reads alerts from banks like FNB and Zanaco. You confirm each one.' : 'Turn on Notifications or SMS first.'}
                                    right={<Switch value={banks && anyOn} disabled={!anyOn} onValueChange={toggleBanks} trackColor={{ true: colors.blue }} />}
                                />
                            </>
                        ) : (
                            <Row icon={<Bell size={18} color={colors.textFaint} />} label="Update needed" sub="This version of MoneyWise can’t capture messages yet. Update the app from the Play Store." />
                        )
                    ) : (
                        <Row
                            icon={<Workflow size={18} color={colors.blue} />} label="Shortcuts automation"
                            sub={iosCaptureAvailable
                                ? (iosDone ? 'Set up. Your iPhone sends mobile money messages to MoneyWise.' : 'Takes about a minute: one automation in the Shortcuts app.')
                                : 'Update MoneyWise to capture on iPhone. You can paste messages for now.'}
                            right={iosDone ? <Check size={18} color={colors.positiveInk} /> : <ChevronRight size={18} color={colors.textFaint} />}
                            onPress={iosCaptureAvailable ? () => router.push({ pathname: '/settings/momo-capture-setup', params: { mode: 'ios' } }) : undefined}
                        />
                    )}
                </View>
                {!!lastSeen && <Text style={styles.hint}>{lastSeen}.</Text>}
                {!!s && !s.capturingHere && (
                    <Pressable onPress={() => moveHere.mutate()} disabled={moveHere.isPending} style={({ pressed }) => [styles.hintBox, pressed && { opacity: 0.7 }]}>
                        <Text style={[styles.hint, { color: colors.warn, marginTop: 0 }]}>Your phone is sending messages to {s.captureWorkspace.name ?? 'another workspace'}, not this one{elsewhere ? ` (${elsewhere} already there)` : ''}.</Text>
                        <Text style={[styles.hint, { color: colors.blue, fontFamily: fonts.bodyBold }]}>{moveHere.isPending ? 'Moving…' : 'Tap to capture into this workspace'}</Text>
                    </Pressable>
                )}
                {Platform.OS === 'android' && !!android?.queued && <Text style={styles.hint}>{android.queued} message(s) waiting for a connection.</Text>}
                {Platform.OS === 'ios' && iosIntentAvailable && (() => {
                    const ios = getIosStatus();
                    if (!ios) return null;
                    return (
                        <>
                            {!!ios.queued && <Text style={styles.hint}>{ios.queued} message{ios.queued === 1 ? '' : 's'} saved on this iPhone, waiting for a connection. They send by themselves.</Text>}
                            {!!ios.lastRunAt && !!ios.lastRunResult && <Text style={styles.hint}>Automation last ran {ago(new Date(ios.lastRunAt).toISOString())}: {IOS_RUN_RESULT[ios.lastRunResult]}{ios.lastRunResult === 'filtered' ? ` (${ios.lastRunLength ?? 0} characters)` : ''}.</Text>}
                            {!ios.hasToken && iosEverSet && <Text style={[styles.hint, { color: colors.warn }]}>This iPhone’s capture key was turned off. Open Shortcuts automation to set it up again. Saved messages wait until then.</Text>}
                            {!!ios.lastError && !!ios.queued && <Text style={[styles.hint, { color: colors.warn }]}>Last try: {ios.lastError}</Text>}
                            {!!ios.filteredCount && <Text style={styles.hint}>{ios.filteredCount} other message{ios.filteredCount === 1 ? '' : 's'} checked and kept on your phone (not money messages).</Text>}
                        </>
                    );
                })()}
                {Platform.OS === 'android' && !!android && anyOn && (
                    <>
                        {!android.hasToken && <Text style={[styles.hint, { color: colors.warn }]}>This phone has no capture key. Switch a source off and on again to reconnect.</Text>}
                        {!!android.lastError && <Text style={[styles.hint, { color: colors.warn }]}>Last send failed: {android.lastError}</Text>}
                        {android.smsEnabled && <Text style={styles.hint}>Last SMS seen: {android.smsSeenAt ? `${ago(new Date(android.smsSeenAt).toISOString())}. ${android.smsSeenResult ?? ''}` : 'none yet'}</Text>}
                        {android.notificationsEnabled && <Text style={styles.hint}>Last SMS alert seen: {android.notifSeenAt ? `${ago(new Date(android.notifSeenAt).toISOString())}. ${android.notifSeenResult ?? ''}` : 'none yet'}{android.listenerState ? ` (listener ${android.listenerState.toLowerCase()})` : ''}</Text>}
                        {android.canPrompt === false && <Text style={[styles.hint, { color: colors.warn }]}>Notifications are off for MoneyWise, so it can’t ask you to record a transaction when it happens. Turn them on in your phone’s settings.</Text>}
                        {!!android.promptResult && <Text style={styles.hint}>Last prompt: {android.promptResult}</Text>}
                    </>
                )}

                {!!balances.data?.length && (
                    <>
                        <Text style={[styles.sectionLabel, { marginTop: 24 }]}>WALLET BALANCES</Text>
                        <Text style={styles.intro}>
                            What each mobile money account holds in MoneyWise. It only changes when you record a transaction —
                            messages waiting for review don't count until you confirm them.
                        </Text>
                        <View style={styles.card}>
                            {balances.data.map((b, i) => (
                                <Row
                                    key={b.provider} border={i > 0} icon={<Wallet size={18} color={colors.blue} />} label={b.name}
                                    sub="Recorded in MoneyWise"
                                    right={<Text style={styles.balance}>K{b.balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</Text>}
                                />
                            ))}
                        </View>
                    </>
                )}

                <Text style={[styles.sectionLabel, { marginTop: 24 }]}>CAPTURED TRANSACTIONS</Text>
                <View style={styles.card}>
                    {allCapturesAvailable && (
                        <Row
                            icon={<ScanLine size={18} color={colors.blue} />} label="All captured transactions"
                            sub="Receipts and messages in one list" onPress={() => router.push('/captures')}
                            right={<ChevronRight size={18} color={colors.textFaint} />}
                        />
                    )}
                    <Row border={allCapturesAvailable}
                        icon={<History size={18} color={colors.blue} />} label="All messages"
                        sub="Every message your phones have sent, booked or not" onPress={() => router.push('/momo-all-messages')}
                        right={<ChevronRight size={18} color={colors.textFaint} />}
                    />
                    <Row border
                        icon={<Inbox size={18} color={colors.blue} />} label="Review captured" onPress={() => router.push('/momo-captures')}
                        sub={s ? (s.pendingCount ? `${s.pendingCount} waiting for you to confirm` : 'Nothing waiting') : ' '}
                        right={<ChevronRight size={18} color={colors.textFaint} />}
                    />
                    <Row
                        border icon={<ClipboardPaste size={18} color={colors.blue} />} label="Paste a message"
                        sub="Copy a confirmation SMS and add it by hand" onPress={() => router.push({ pathname: '/momo-captures', params: { paste: '1' } })}
                        right={<ChevronRight size={18} color={colors.textFaint} />}
                    />
                    {Platform.OS === 'android' && androidCaptureAvailable && (
                        <Row
                            border icon={<History size={18} color={colors.blue} />} label="Import recent messages"
                            sub={`Catch up on the newest ${RECENT_IMPORT_COUNT} — already captured ones are skipped`} onPress={() => reimport.mutate()}
                            right={reimport.isPending ? <ActivityIndicator color={colors.blue} /> : <ChevronRight size={18} color={colors.textFaint} />}
                        />
                    )}
                </View>

                {settings.isLoading ? <ActivityIndicator style={{ marginTop: 24 }} color={colors.blue} /> : s ? (
                    <>
                        <Text style={[styles.sectionLabel, { marginTop: 24 }]}>BOOKING</Text>
                        <View style={styles.card}>
                            <Row
                                label="Classify automatically" sub="Only what you’ve classified the same way at least 5 times. You can undo any of them."
                                right={<Switch value={s.autoPost} onValueChange={(v) => save.mutate({ autoPost: v })} trackColor={{ true: colors.blue }} />}
                            />
                            <Choice border label="A separate account per provider" sub="MTN MoMo, Airtel Money… balances you can match to your phone" selected={s.destination === 'PROVIDER'} onPress={() => save.mutate({ destination: 'PROVIDER' })} />
                            <Choice border label="My Cash account" sub="Treat mobile money like cash in hand" selected={s.destination === 'CASH'} onPress={() => save.mutate({ destination: 'CASH' })} />
                        </View>
                    </>
                ) : null}

                {(anyOn || s?.hasToken) && (
                    <Pressable onPress={disconnect} style={({ pressed }) => [styles.danger, pressed && { opacity: 0.6 }]}>
                        <Unplug size={16} color={colors.danger} /><Text style={styles.dangerText}>Turn off capture</Text>
                    </Pressable>
                )}
            </ScrollView>
        </View>
    );
}

const Row: React.FC<{ icon?: React.ReactNode; label: string; sub?: string; badge?: string; warn?: boolean; right?: React.ReactNode; border?: boolean; onPress?: () => void }> = ({ icon, label, sub, badge, warn, right, border, onPress }) => (
    <Pressable onPress={onPress} disabled={!onPress} style={({ pressed }) => [styles.row, border && styles.rowBorder, pressed && onPress && { opacity: 0.6 }]}>
        {icon}
        <View style={styles.rowMain}>
            <View style={styles.labelLine}>
                <Text style={styles.rowLabel}>{label}</Text>
                {!!badge && <Text style={styles.badge}>{badge}</Text>}
            </View>
            {!!sub && <Text style={[styles.rowSub, warn && { color: colors.warn }]}>{sub}</Text>}
        </View>
        {right}
    </Pressable>
);

const Choice: React.FC<{ label: string; sub: string; selected: boolean; border?: boolean; onPress: () => void }> = ({ label, sub, selected, border, onPress }) => (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, border && styles.rowBorder, pressed && { opacity: 0.6 }]} accessibilityRole="radio" accessibilityState={{ selected }}>
        <View style={styles.rowMain}>
            <Text style={styles.rowLabel}>{label}</Text>
            <Text style={styles.rowSub}>{sub}</Text>
        </View>
        <View style={[styles.radio, selected && styles.radioOn]}>{selected && <Check size={13} color="#FFFFFF" strokeWidth={3} />}</View>
    </Pressable>
);

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvas },
    scroll: { padding: 20, paddingBottom: 48 },
    intro: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, lineHeight: 19, marginBottom: 20, marginHorizontal: 4 },
    sectionLabel: { fontFamily: fonts.bodyBold, fontSize: 12, letterSpacing: 0.6, color: colors.textMuted, marginBottom: 8, marginLeft: 4 },
    card: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border },
    row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 14 },
    rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderStrong },
    rowMain: { flex: 1, gap: 2 },
    labelLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    rowLabel: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    badge: { fontFamily: fonts.bodyBold, fontSize: 10, color: colors.positiveInk, backgroundColor: '#E7FBF2', paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.pill, overflow: 'hidden' },
    rowSub: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint, lineHeight: 17 },
    balance: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text },
    hint: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint, marginTop: 8, marginLeft: 4, lineHeight: 17 },
    hintBox: { marginTop: 4 },
    radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
    radioOn: { backgroundColor: colors.blue, borderColor: colors.blue },
    danger: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 28, paddingVertical: 12 },
    dangerText: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.danger },
});
