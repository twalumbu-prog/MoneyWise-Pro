import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet, Platform, AppState, ActivityIndicator, Switch } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { CheckCircle2, Circle, ShieldCheck } from 'lucide-react-native';
import { momoCaptureService, formatKwacha } from 'core';
import { PersonalStepShell } from './PersonalStepShell';
import type { StepContext } from './stepContext';
import { AndroidCaptureGuide, type AndroidGuideKind } from './AndroidCaptureGuide';
import {
    androidCaptureAvailable, iosIntentAvailable, iosCaptureAvailable, getAndroidStatus, getIosStatus, setAndroidSources,
    connectIphone, captureElsewhere, isIosShortcutSetUp, bankMessagesOn, setBankMessages,
    importFirstTime, importStarter, smsReadingInBuild, FIRST_IMPORT_COUNT, type OpeningBalance,
} from '../../../lib/momoCapture';
import { STARTER_COUNT } from '../../../lib/starterImport';
import { askToReadBankMessages } from '../../../lib/bankConsent';
import { colors, fonts, radius } from '../../../theme/tokens';


/**
 * Step "capture": turn mobile money confirmation messages into transactions.
 *   Android — notification access (no restricted permission) and, in builds that include it, SMS. The state shown is
 *             read back from the phone when the person returns from Settings, not assumed from the tap.
 *   iPhone  — connect this iPhone (capture key into the Keychain), then the guided Shortcuts setup (/capture-guide).
 */
const PROVIDER_LABEL: Record<string, string> = { MTN: 'MTN', AIRTEL: 'Airtel', ZAMTEL: 'Zamtel' };

/**
 * The capture set-up itself, shared by Personal's "capture" step and the last step of business onboarding.
 *
 * `starter` (Personal, Android): past messages come in as just the newest few payments, sorted there and then on the
 * same page as every day, so the person starts with something of their own in the app and has done it once.
 */
export function useCaptureSetup(preview: boolean, starter = false) {
    const router = useRouter();
    const [android, setAndroid] = useState(() => (preview ? null : getAndroidStatus()));
    const [ios, setIos] = useState(() => (preview ? null : getIosStatus()));
    const [previewOn, setPreviewOn] = useState(false);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const [guideOpened, setGuideOpened] = useState(false);
    const [banks, setBanks] = useState(false);
    const [autoPost, setAutoPost] = useState(false);
    const [imported, setImported] = useState<number | null>(null);
    const [balances, setBalances] = useState<OpeningBalance[]>([]);
    // Sign-up's few payments: how many came in, how many still wait, and whether they have been offered for sorting.
    const [ready, setReady] = useState<{ found: number; waiting: number } | null>(null);
    const [unsent, setUnsent] = useState(false);
    const [opened, setOpened] = useState(false);
    const [bringing, setBringing] = useState(false);
    const small = starter && Platform.OS === 'android' && !preview;
    const recount = useCallback(async () => {
        const waiting = Math.min(STARTER_COUNT, (await momoCaptureService.list('PENDING')).length);
        // None waiting and none brought in yet: still to be offered. (Not read from the phone's own "first import done"
        // mark: someone else may have signed up on this phone before.)
        setReady((r) => (r || waiting ? { found: Math.max(r?.found ?? 0, waiting), waiting } : null));
    }, []);
    // Back from sorting, or back in the app after closing it half way through this step.
    useFocusEffect(useCallback(() => {
        if (small) void recount().catch(() => undefined);
    }, [small, recount]));
    const openSorting = useCallback(() => { setOpened(true); router.push('/momo-confirm?setup=1' as any); }, [router]);

    // Android: the guided walkthrough for the switches that live in system settings.
    const [guide, setGuide] = useState<AndroidGuideKind | null>(null);

    const reread = useCallback(() => {
        if (preview) return;
        setAndroid(getAndroidStatus());
        setIos(getIosStatus());
        if (Platform.OS === 'android') void bankMessagesOn().then(setBanks);
        if (Platform.OS === 'ios') void isIosShortcutSetUp().then((done) => { if (done) setGuideOpened(true); });
    }, [preview]);

    useEffect(() => { reread(); }, [reread]);

    // Notification access was switched on in Settings but capture was never configured (the person did it by hand, or
    // an earlier try stopped half way): finish it, so "done" on screen means messages really are being read.
    useEffect(() => {
        if (preview || Platform.OS !== 'android' || !android?.notificationAccess || android.notificationsEnabled || captureElsewhere()) return;
        void setAndroidSources({ notifications: true, sms: !!android.smsPermission && android.smsEnabled }).then(reread).catch(() => undefined);
    }, [preview, android, reread]);

    // Coming back from Settings / Shortcuts: read the real state again.
    useEffect(() => {
        const sub = AppState.addEventListener('change', (s) => { if (s === 'active') reread(); });
        return () => sub.remove();
    }, [reread]);

    const supported = preview || (Platform.OS === 'android' ? androidCaptureAvailable : iosCaptureAvailable);
    const androidOn = !!android && (android.notificationAccess || android.smsPermission);
    const iosOn = !!ios?.hasToken;
    const connected = preview ? previewOn : Platform.OS === 'android' ? androidOn : iosOn;

    const act = async (fn: () => Promise<void>) => {
        setBusy(true); setErr(null);
        try { await fn(); } catch (e: any) { setErr(e?.message || 'Something went wrong. Try again.'); } finally { setBusy(false); reread(); }
    };

    const androidNotifications = () => { if (preview) { setPreviewOn(true); return; } setGuide('notifications'); };
    const androidSms = () => { if (preview) { setPreviewOn(true); return; } setGuide('sms'); };
    // Past messages: only offered once both notification access and SMS access are on (the button stays disabled until then).
    const bothOn = !!android?.notificationAccess && !!android?.smsPermission;
    const readBanks = () => askToReadBankMessages(() => void act(() => setBankMessages(true)));
    const importPast = () => act(async () => {
        if (preview) { setImported(3); setBalances([{ provider: 'MTN', name: 'MTN MoMo', found: true, balance: 245.5 }]); return; }
        if (!bothOn) return;
        if (small) {
            setBringing(true);
            const s = await importStarter().finally(() => setBringing(false));
            setBalances(s.balances);
            setUnsent(s.unsent);
            if (!s.unsent || s.waiting > 0) setReady({ found: Math.min(STARTER_COUNT, s.waiting), waiting: Math.min(STARTER_COUNT, s.waiting) });
            return;
        }
        // Reads the newest 300 texts, waits for the money ones to reach MoneyWise, then sets each mobile money account
        // from the newest balance its messages state (this replaces asking for accounts and balances on Android).
        const r = await importFirstTime();
        setImported(r.imported);
        setBalances(r.balances);
    });
    const iphoneConnect = () => act(async () => {
        if (preview) { setPreviewOn(true); return; }
        await connectIphone();
    });
    const openGuide = () => {
        setGuideOpened(true);
        router.push('/capture-guide' as any);
    };

    const body = (
        <>
            <View style={styles.privacy}>
                <ShieldCheck size={20} color={colors.textMuted} />
                <Text style={styles.privacyText}>{Platform.OS === 'ios' ? 'Only mobile money and bank messages are kept. Nothing else leaves your phone.' : banks ? 'Only mobile money and bank messages are kept. Nothing else leaves your phone.' : 'Only messages from MTN, Airtel and Zamtel are kept. Nothing else leaves your phone.'}</Text>
            </View>

            {!supported ? (
                <Text style={styles.muted}>This version of the app can’t capture messages yet. Update MoneyWise, then turn this on from Settings.</Text>
            ) : Platform.OS === 'android' && !preview ? (
                <View style={{ gap: 12, marginTop: 20 }}>
                    <Item done={!!android?.notificationAccess} title="Read money notifications" body="Works with any SMS app. We’ll show you where to switch it on in Android settings." action="Show me" onPress={androidNotifications} busy={busy} />
                    <Item done={!!android?.smsPermission} title="Read money SMS" body="Also catches messages that arrive while notifications are muted." action="Allow" onPress={androidSms} busy={busy} />
                    <Item done={banks} disabled={!androidOn || bringing} title="Read bank messages (optional)" body={androidOn ? 'Also picks up alerts from banks like FNB and Zanaco. You sort each one.' : 'Turn on one of the steps above first.'} action="Turn on" onPress={readBanks} busy={busy && !bringing} />
                    {smsReadingInBuild && small && (ready && ready.waiting > 0 ? (
                        <Item
                            done={false} title={ready.waiting === 1 ? 'Sort your latest payment' : `Sort your latest ${ready.waiting} payments`}
                            body="Say what each one was for. It’s how MoneyWise shows you where your money goes." action="Sort" onPress={openSorting} busy={busy}
                        />
                    ) : (
                        <Item
                            done={!!ready} disabled={!bothOn}
                            title={ready?.found ? (ready.found === 1 ? 'You sorted your first payment' : `You sorted your first ${ready.found} payments`) : 'Bring in your latest payments'}
                            body={ready ? (ready.found > 0 ? 'New ones arrive by themselves. You can bring in older ones later from Settings.' : 'No mobile money payments in your recent messages. New ones will arrive as they come in.')
                                : !bothOn ? 'Turn on the two steps above first.'
                                    : unsent ? 'We couldn’t send them just now. Check your connection and try again.'
                                        : `Only your newest ${STARTER_COUNT}, to sort now so you have something to start with. It also sets your balances.`}
                            action={unsent ? 'Try again' : 'Bring in'} onPress={importPast} busy={busy}
                        />
                    ))}
                    {smsReadingInBuild && !small && (
                        <Item
                            done={imported !== null}
                            disabled={!bothOn}
                            title="Bring in past messages"
                            body={!bothOn && imported === null
                                ? 'Turn on the two steps above first, then you can bring in your past messages.'
                                : imported === null
                                ? `Reads your last ${FIRST_IMPORT_COUNT} texts for mobile money messages and sets your balances from the newest ones. This can take a minute.`
                                : imported
                                    ? `Found ${imported} message${imported === 1 ? '' : 's'}. They’re waiting for you in Review captured.`
                                    : `No mobile money messages in your last ${FIRST_IMPORT_COUNT} texts. New ones will arrive as they come in.`}
                            action="Import" onPress={importPast} busy={busy}
                        />
                    )}
                    {balances.length > 0 && (
                        <View style={styles.balances}>
                            <Text style={styles.itemTitle}>Your balances</Text>
                            {balances.map((b) => (
                                <View key={b.provider} style={styles.balanceRow}>
                                    <Text style={styles.balanceName}>{b.name}</Text>
                                    <Text style={b.found ? styles.balanceValue : styles.balanceMissing}>
                                        {b.found ? formatKwacha(Number(b.balance)) : 'Not in your messages yet'}
                                    </Text>
                                </View>
                            ))}
                            <Text style={styles.itemBody}>From the newest message that states a balance. It updates by itself as new messages arrive.</Text>
                        </View>
                    )}
                </View>
            ) : (
                <View style={{ gap: 12, marginTop: 20 }}>
                    <Item done={connected} title="Connect this iPhone" body="So MoneyWise can read your mobile money messages and keep your balance up to date." action="Connect" onPress={iphoneConnect} busy={busy} />
                    {(iosIntentAvailable || preview) && (
                        <Item done={guideOpened} disabled={!connected} title="Add the automation" body="About a minute in the Shortcuts app. We’ll show you every tap." action="Start" onPress={openGuide} busy={false} />
                    )}
                </View>
            )}

            <AndroidCaptureGuide visible={guide !== null} kind={guide ?? 'notifications'} onClose={() => { setGuide(null); reread(); }} onChanged={reread} />

            {connected && (
                <View style={styles.autoRow}>
                    <View style={{ flex: 1 }}>
                        <Text style={styles.itemTitle}>Sort automatically</Text>
                        <Text style={styles.itemBody}>Only what you’ve sorted the same way at least 5 times. You can undo any of them.</Text>
                    </View>
                    <Switch value={autoPost} onValueChange={setAutoPost} accessibilityLabel="Sort automatically" />
                </View>
            )}
        </>
    );
    return { body, connected, supported, autoPost, error: err, toSort: small && !opened ? ready?.waiting ?? 0 : 0, openSorting, importing: small && busy, androidOn: small && connected };
}

export function StepCapture({ ctx }: { ctx: StepContext }) {
    const momo = (ctx.money?.accounts ?? []).filter((a) => a.providerType === 'MOBILE_MONEY');
    const names = [...new Set(momo.map((a) => PROVIDER_LABEL[a.providerCode ?? ''] ?? a.name))];
    const title = names.length ? `Keep ${names.join(' and ')} up to date automatically` : ctx.def.title;
    const { body, connected, autoPost, error, toSort, openSorting, importing, androidOn } = useCaptureSetup(ctx.preview, true);

    const finish = () => void ctx.run('continue', async () => {
        if (!ctx.preview && autoPost) await momoCaptureService.updateSettings({ autoPost: true }).catch(() => undefined);
        return ctx.service.saveStep('capture', 'done', { platform: Platform.OS, autoPost });
    });

    return (
        <PersonalStepShell
            def={{ ...ctx.def, title }} progress={ctx.progress} onBack={ctx.onBack}
            // On Android, once capture is on the step is done, whatever is passed over after that.
            onSkip={androidOn ? finish : ctx.skip}
            onContinue={toSort > 0 ? openSorting : finish} continueDisabled={!connected || importing} saving={ctx.saving} error={ctx.error ?? error}
            continueLabel={toSort > 0 ? (toSort === 1 ? 'Sort 1 payment' : `Sort ${toSort} payments`) : ctx.single ? 'Done' : 'Continue'}
        >
            {body}
        </PersonalStepShell>
    );
}

function Item({ done, title, body, action, onPress, busy, disabled }: { done: boolean; title: string; body: string; action: string; onPress: () => void; busy: boolean; disabled?: boolean }) {
    return (
        <View style={[styles.item, disabled && { opacity: 0.5 }]}>
            {done ? <CheckCircle2 size={22} color={colors.positive} /> : <Circle size={22} color={colors.textFaint} />}
            <View style={{ flex: 1 }}>
                <Text style={styles.itemTitle}>{title}</Text>
                <Text style={styles.itemBody}>{body}</Text>
            </View>
            {!done && (
                <Pressable onPress={onPress} disabled={busy || disabled} style={styles.itemBtn} accessibilityRole="button" accessibilityLabel={`${action}: ${title}`}>
                    {busy ? <ActivityIndicator color="#FFFFFF" size="small" /> : <Text style={styles.itemBtnText}>{action}</Text>}
                </Pressable>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    privacy: { flexDirection: 'row', gap: 10, alignItems: 'center', padding: 14, borderRadius: radius.md, backgroundColor: '#F3F4F6' },
    privacyText: { flex: 1, fontFamily: fonts.body, fontSize: 13, lineHeight: 18, color: colors.text },
    muted: { fontFamily: fonts.body, fontSize: 14, color: colors.textMuted, marginTop: 20 },
    item: { flexDirection: 'row', gap: 12, alignItems: 'center', padding: 14, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderStrong },
    itemTitle: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text },
    itemBody: { fontFamily: fonts.body, fontSize: 13, lineHeight: 18, color: colors.textMuted, marginTop: 2 },
    itemBtn: { minHeight: 38, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
    itemBtnText: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#FFFFFF' },
    autoRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 16 },
    balances: { padding: 14, borderRadius: radius.md, backgroundColor: '#F3F4F6', gap: 8 },
    balanceRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    balanceName: { fontFamily: fonts.body, fontSize: 14, color: colors.text },
    balanceValue: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text },
    balanceMissing: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted },
});
