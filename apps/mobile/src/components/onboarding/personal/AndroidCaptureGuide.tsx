import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, Modal, Image, ScrollView, AppState, Linking, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { X, ChevronLeft, CheckCircle2, ShieldAlert, MoreVertical, BatteryCharging } from 'lucide-react-native';
import {
    getAndroidStatus, setAndroidSources, requestSmsPermission, openNotificationAccessSettings, openAppSettings,
} from '../../../lib/momoCapture';
import { colors, fonts, radius } from '../../../theme/tokens';

/**
 * Hand-holding for the part of Android capture that happens OUTSIDE the app: switching MoneyWise on in the system's
 * Notification access list, allowing SMS, and getting past "Restricted setting" (what Android 13+ shows for an app
 * that wasn't installed from the Play Store). The person is walked through one screen at a time, with a picture of
 * what Android will show; when they come back from Settings the real state is read again and the guide moves on by
 * itself, so there is nothing to confirm by hand.
 */
export type AndroidGuideKind = 'notifications' | 'sms';
type Page = 'notif' | 'restricted' | 'sms' | 'smsBlocked' | 'granted' | 'keepAlive';

const APP_NAME = 'MoneyWise Pro';

export function AndroidCaptureGuide({ visible, kind, onClose, onChanged }: {
    visible: boolean;
    kind: AndroidGuideKind;
    onClose: () => void;
    /** The phone's capture state changed (a source was switched on): the caller reads it again. */
    onChanged: () => void;
}) {
    const insets = useSafeAreaInsets();
    const [page, setPage] = useState<Page>(kind === 'sms' ? 'sms' : 'notif');
    const [busy, setBusy] = useState(false);
    const [note, setNote] = useState<string | null>(null);
    const away = useRef(false);
    const pageRef = useRef(page);
    pageRef.current = page;

    // Opening the guide always starts at its first page.
    useEffect(() => {
        if (visible) { setPage(kind === 'sms' ? 'sms' : 'notif'); setNote(null); setBusy(false); away.current = false; }
    }, [visible, kind]);

    /** Reads the phone; when the thing this guide is about is now on, switches capture on and moves to the "granted" page. */
    const check = useCallback(async (): Promise<boolean> => {
        const s = getAndroidStatus();
        if (!s) return false;
        const p = pageRef.current;
        const wantsNotif = p === 'notif' || p === 'restricted';
        const wantsSms = p === 'sms' || p === 'smsBlocked';
        try {
            if (wantsNotif && s.notificationAccess) {
                await setAndroidSources({ notifications: true, sms: !!s.smsPermission && s.smsEnabled });
                onChanged(); setPage('granted'); return true;
            }
            if (wantsSms && s.smsPermission) {
                await setAndroidSources({ notifications: s.notificationsEnabled, sms: true });
                onChanged(); setPage('granted'); return true;
            }
        } catch (e: any) { setNote(e?.message || 'Could not turn capture on. Try again.'); }
        return false;
    }, [onChanged]);

    // Back from Settings: look again at once, and keep looking while the guide is open (some phones skip the event).
    useEffect(() => {
        if (!visible) return;
        const sub = AppState.addEventListener('change', (st) => {
            if (st !== 'active') return;
            const cameBack = away.current; away.current = false;
            void check().then((ok) => {
                if (!ok && cameBack) {
                    const p = pageRef.current;
                    if (p === 'notif') setNote('Not on yet. If you couldn’t switch it on, tap “It’s greyed out” below.');
                    if (p === 'sms' || p === 'smsBlocked') setNote('SMS isn’t allowed yet. Follow the steps below, then come back.');
                }
            });
        });
        const t = setInterval(() => { void check(); }, 1500);
        return () => { sub.remove(); clearInterval(t); };
    }, [visible, check]);

    const leave = () => { away.current = true; };
    const openNotif = () => { leave(); setNote(null); openNotificationAccessSettings(); };
    const openApp = () => { leave(); setNote(null); openAppSettings(); };
    const openBattery = () => {
        leave();
        Linking.sendIntent('android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS').catch(() => openAppSettings());
    };
    const allowSms = async () => {
        setBusy(true); setNote(null);
        try {
            const r = await requestSmsPermission();
            if (r === 'granted') await check();
            // "blocked" is also what Android reports for a restricted setting, so both lead to the same help page.
            else setPage('smsBlocked');
        } catch (e: any) { setNote(e?.message || 'Something went wrong. Try again.'); }
        finally { setBusy(false); }
    };

    const back = () => {
        setNote(null);
        if (page === 'restricted') setPage('notif');
        else if (page === 'smsBlocked') setPage('sms');
        else onClose();
    };

    const content = (() => {
        switch (page) {
            case 'notif': return (
                <Page
                    chapter="Step 1 of 2" title="Turn on notification access"
                    lead="Android keeps this switch in its own settings. We’ll open them. Find MoneyWise there, switch it on, and come back."
                    art={<NotificationListMock />}
                    steps={[
                        'Tap “Open settings” below.',
                        <>Find <B>{APP_NAME}</B> in the list and switch it <B>on</B>.</>,
                        <>Android asks to confirm. Tap <B>Allow</B>.</>,
                        'Come back to MoneyWise. This screen moves on by itself.',
                    ]}
                    note={note}
                    primary={{ label: 'Open settings', onPress: openNotif }}
                    secondary={{ label: 'It’s greyed out, or says “Restricted setting”', onPress: () => { setNote(null); setPage('restricted'); } }}
                />
            );
            case 'restricted': return (
                <Page
                    chapter="If the switch won’t turn on" title="Allow restricted settings"
                    lead="Android blocks this switch for apps that didn’t come from the Play Store. You allow it once, and it stays allowed."
                    art={<RestrictedMenuMock />}
                    steps={[
                        'Tap “Open app info” below.',
                        <>Tap the <B>⋮</B> (three dots) at the top right.</>,
                        <>Tap <B>Allow restricted settings</B>, then confirm with your fingerprint or PIN.</>,
                        <>Go back and open <B>Notification access</B> again. The switch now works.</>,
                    ]}
                    tip="Don’t see the three dots? Tap the switch in Notification access once. Android then tells you it’s restricted, and the dots appear on App info."
                    note={note}
                    primary={{ label: 'Open app info', onPress: openApp }}
                    secondary={{ label: 'Open notification access', onPress: openNotif }}
                />
            );
            case 'sms': return (
                <Page
                    chapter="Step 2 of 2" title="Allow reading money SMS"
                    lead="This lets MoneyWise see mobile money messages even while notifications are muted. Only MTN, Airtel and Zamtel messages are used."
                    art={<SmsPromptMock />}
                    steps={[
                        'Tap “Allow SMS” below.',
                        <>Android asks to let MoneyWise send and view SMS. Tap <B>Allow</B>.</>,
                    ]}
                    note={note}
                    busy={busy}
                    primary={{ label: 'Allow SMS', onPress: () => void allowSms() }}
                />
            );
            case 'smsBlocked': return (
                <Page
                    chapter="If Android doesn’t ask" title="Allow SMS in settings"
                    lead="Android didn’t show its question, so the permission has to be switched on by hand."
                    art={<RestrictedMenuMock />}
                    steps={[
                        'Tap “Open app info” below.',
                        <>Tap <B>⋮</B> at the top right, then <B>Allow restricted settings</B>, and confirm. If you don’t see it, skip this.</>,
                        <>Tap <B>Permissions</B>, then <B>SMS</B>, then <B>Allow</B>.</>,
                        'Come back to MoneyWise. This screen moves on by itself.',
                    ]}
                    note={note}
                    primary={{ label: 'Open app info', onPress: openApp }}
                />
            );
            case 'granted': return (
                <Page
                    chapter="" title={kind === 'sms' ? 'SMS is on' : 'Notification access is on'}
                    lead="MoneyWise can now read your mobile money messages."
                    art={<View style={styles.bigCheck}><CheckCircle2 size={56} color={colors.positiveInk} /></View>}
                    steps={[]}
                    primary={kind === 'notifications'
                        ? { label: 'One last thing', onPress: () => setPage('keepAlive') }
                        : { label: 'Done', onPress: onClose }}
                    secondary={kind === 'notifications' ? { label: 'Skip', onPress: onClose } : undefined}
                />
            );
            case 'keepAlive': return (
                <Page
                    chapter="Optional" title="Keep it running"
                    lead="Some phones (Tecno, Infinix, Xiaomi, Samsung) close apps to save battery, which can stop capture. Tell Android to leave MoneyWise alone."
                    art={<View style={styles.bigCheck}><BatteryCharging size={56} color={colors.blue} /></View>}
                    steps={[
                        'Tap “Open battery settings” below.',
                        <>Find <B>{APP_NAME}</B> and choose <B>Don’t optimise</B> (or <B>Unrestricted</B>).</>,
                        <>On Tecno, Infinix and Xiaomi also switch on <B>Autostart</B> for MoneyWise in the phone’s security or battery app.</>,
                    ]}
                    primary={{ label: 'Open battery settings', onPress: openBattery }}
                    secondary={{ label: 'Done', onPress: onClose }}
                />
            );
        }
    })();

    return (
        <Modal visible={visible} animationType="slide" onRequestClose={back} statusBarTranslucent>
            <View style={[styles.root, { paddingTop: insets.top + 8, paddingBottom: Math.max(insets.bottom, 12) }]}>
                <View style={styles.header}>
                    <Pressable onPress={back} hitSlop={12} style={styles.circleBtn} accessibilityRole="button" accessibilityLabel={page === 'restricted' || page === 'smsBlocked' ? 'Back' : 'Close'}>
                        {page === 'restricted' || page === 'smsBlocked' ? <ChevronLeft size={24} color={colors.text} /> : <X size={22} color={colors.text} />}
                    </Pressable>
                    <Text style={styles.headerTitle}>Set up on Android</Text>
                    <View style={styles.circleBtn} />
                </View>
                {content}
            </View>
        </Modal>
    );
}

// ── Layout of one page ───────────────────────────────────────────────────────

type Action = { label: string; onPress: () => void };

function Page({ chapter, title, lead, art, steps, tip, note, busy, primary, secondary }: {
    chapter: string; title: string; lead: string; art: React.ReactNode; steps: React.ReactNode[]; tip?: string; note?: string | null;
    busy?: boolean; primary: Action; secondary?: Action;
}) {
    return (
        <>
            <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
                {!!chapter && <Text style={styles.chapter}>{chapter.toUpperCase()}</Text>}
                <Text style={styles.title} accessibilityRole="header">{title}</Text>
                <Text style={styles.lead}>{lead}</Text>
                <View style={{ marginTop: 20 }}>{art}</View>
                {steps.length > 0 && (
                    <View style={styles.steps}>
                        {steps.map((s, i) => (
                            <View key={i} style={styles.stepRow}>
                                <View style={styles.stepNum}><Text style={styles.stepNumText}>{i + 1}</Text></View>
                                <Text style={styles.stepText}>{s}</Text>
                            </View>
                        ))}
                    </View>
                )}
                {!!tip && (
                    <View style={styles.tip}>
                        <ShieldAlert size={18} color={colors.warn} />
                        <Text style={styles.tipText}>{tip}</Text>
                    </View>
                )}
                {!!note && <Text style={styles.note} accessibilityLiveRegion="polite">{note}</Text>}
            </ScrollView>
            <View style={styles.footer}>
                {!!secondary && (
                    <Pressable onPress={secondary.onPress} style={styles.secondaryBtn} accessibilityRole="button">
                        <Text style={styles.secondaryText}>{secondary.label}</Text>
                    </Pressable>
                )}
                <Pressable onPress={primary.onPress} disabled={busy} style={({ pressed }) => [styles.primaryBtn, { opacity: busy ? 0.4 : pressed ? 0.85 : 1 }]} accessibilityRole="button">
                    {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryText}>{primary.label}</Text>}
                </Pressable>
            </View>
        </>
    );
}

const B = ({ children }: { children: React.ReactNode }) => <Text style={{ fontFamily: fonts.bodyBold, color: colors.text }}>{children}</Text>;

// ── Pictures of what Android will show ───────────────────────────────────────

/** A ring that pulses around whatever the person has to tap. */
function Ring({ children, style }: { children: React.ReactNode; style?: object }) {
    const reduced = useReducedMotion();
    const s = useSharedValue(0);
    useEffect(() => {
        if (!reduced) s.value = withRepeat(withSequence(withTiming(1, { duration: 800 }), withTiming(0, { duration: 800 })), -1);
    }, [reduced, s]);
    const ring = useAnimatedStyle(() => ({ opacity: 0.35 + s.value * 0.65, transform: [{ scale: 1 + s.value * 0.03 }] }));
    return (
        <View style={style}>
            {children}
            <Animated.View pointerEvents="none" style={[styles.ring, ring]} />
        </View>
    );
}

function Row({ name, on, strong, ghost }: { name: string; on?: boolean; strong?: boolean; ghost?: boolean }) {
    return (
        <View style={[styles.mockRow, ghost && { opacity: 0.45 }]}>
            {strong
                ? <Image source={require('../../../../assets/icon.png')} style={styles.mockAppIcon} accessibilityIgnoresInvertColors />
                : <View style={styles.mockIcon} />}
            <Text style={[styles.mockName, strong && { fontFamily: fonts.bodyBold }]}>{name}</Text>
            <View style={[styles.mockSwitch, on && styles.mockSwitchOn]}>
                <View style={[styles.mockKnob, on && { alignSelf: 'flex-end', backgroundColor: '#FFFFFF' }]} />
            </View>
        </View>
    );
}

function NotificationListMock() {
    return (
        <View style={styles.mock}>
            <Text style={styles.mockTitle}>Notification access</Text>
            <Row name="Messages" on ghost />
            <Ring style={{ borderRadius: radius.md }}><Row name={APP_NAME} strong /></Ring>
            <Row name="Phone" ghost />
        </View>
    );
}

function RestrictedMenuMock() {
    return (
        <View style={styles.mock}>
            <View style={styles.mockBar}>
                <Text style={styles.mockTitle}>App info</Text>
                <Ring style={{ borderRadius: 20, padding: 4 }}><MoreVertical size={22} color={colors.text} /></Ring>
            </View>
            <View style={styles.menu}>
                <Ring style={{ borderRadius: radius.sm }}><Text style={styles.menuItem}>Allow restricted settings</Text></Ring>
            </View>
        </View>
    );
}

function SmsPromptMock() {
    return (
        <View style={[styles.mock, { alignItems: 'center' }]}>
            <Text style={styles.promptText}>Allow {APP_NAME} to send and view SMS messages?</Text>
            <Ring style={{ borderRadius: radius.pill, marginTop: 12 }}><View style={styles.promptBtn}><Text style={styles.promptBtnText}>Allow</Text></View></Ring>
            <Text style={styles.promptDeny}>Don’t allow</Text>
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.surface },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingBottom: 8 },
    circleBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
    headerTitle: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text },
    body: { paddingHorizontal: 24, paddingTop: 12, paddingBottom: 24 },
    chapter: { fontFamily: fonts.bodyBold, fontSize: 11, letterSpacing: 0.8, color: colors.blue, marginBottom: 6 },
    title: { fontFamily: fonts.bodyBold, fontSize: 26, lineHeight: 32, color: colors.text },
    lead: { fontFamily: fonts.body, fontSize: 15, lineHeight: 22, color: colors.textMuted, marginTop: 8 },
    steps: { marginTop: 22, gap: 14 },
    stepRow: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
    stepNum: { width: 24, height: 24, borderRadius: 12, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center', marginTop: 0 },
    stepNumText: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#FFFFFF' },
    stepText: { flex: 1, fontFamily: fonts.body, fontSize: 15, lineHeight: 22, color: colors.textMuted },
    tip: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', marginTop: 20, padding: 14, borderRadius: radius.md, backgroundColor: '#FFFBEB' },
    tipText: { flex: 1, fontFamily: fonts.body, fontSize: 13, lineHeight: 19, color: colors.warn },
    note: { fontFamily: fonts.bodyBold, fontSize: 13, lineHeight: 19, color: colors.warn, marginTop: 16 },
    footer: { paddingHorizontal: 20, paddingTop: 8, gap: 8 },
    primaryBtn: { minHeight: 52, borderRadius: radius.pill, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center' },
    primaryText: { fontFamily: fonts.bodyBold, fontSize: 16, color: '#FFFFFF' },
    secondaryBtn: { minHeight: 44, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
    secondaryText: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.blue, textAlign: 'center' },
    bigCheck: { alignItems: 'center', paddingVertical: 12 },
    ring: { position: 'absolute', top: -4, left: -4, right: -4, bottom: -4, borderRadius: 14, borderWidth: 2.5, borderColor: colors.blue },
    mock: { padding: 14, borderRadius: radius.lg, backgroundColor: '#F3F4F6', gap: 8 },
    mockTitle: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.text, marginBottom: 4 },
    mockBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    mockRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: radius.md, backgroundColor: '#FFFFFF' },
    mockAppIcon: { width: 36, height: 36, borderRadius: 10 },
    mockIcon: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#D1D5DB' },
    mockName: { flex: 1, fontFamily: fonts.body, fontSize: 15, color: colors.text },
    mockSwitch: { width: 44, height: 26, borderRadius: 13, backgroundColor: '#D1D5DB', padding: 3, justifyContent: 'center' },
    mockSwitchOn: { backgroundColor: colors.blue },
    mockKnob: { width: 20, height: 20, borderRadius: 10, backgroundColor: '#9CA3AF', alignSelf: 'flex-start' },
    menu: { alignSelf: 'flex-end', backgroundColor: '#FFFFFF', borderRadius: radius.md, padding: 12, marginTop: 4 },
    menuItem: { fontFamily: fonts.body, fontSize: 15, color: colors.text, paddingHorizontal: 6, paddingVertical: 6 },
    promptText: { fontFamily: fonts.body, fontSize: 15, lineHeight: 21, color: colors.text, textAlign: 'center' },
    promptBtn: { paddingHorizontal: 40, paddingVertical: 10, borderRadius: radius.pill, backgroundColor: '#FFFFFF' },
    promptBtnText: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.blue },
    promptDeny: { fontFamily: fonts.body, fontSize: 14, color: colors.textMuted, marginTop: 10 },
});
