import { useCallback, useEffect, useRef } from 'react';
import { View, Text, Pressable, StyleSheet, Alert, AppState, ActivityIndicator } from 'react-native';
import { usePathname } from 'expo-router';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { CheckCircle2, Download, RefreshCw, AlertCircle } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { cacheStore } from '../platform/storage';
import { colors, fonts, radius } from '../theme/tokens';

/** Look again when the app comes back to the front, at most this often. The native launch check covers cold starts. */
const RECHECK_MS = 15 * 60_000;
const DISMISSED_KEY = 'app-update:dismissed';
/** The pop-up waits for one of the main tabs, so it never interrupts a payment or a form. */
const PROMPT_ON = new Set(['/', '/wallet', '/reporting', '/bi', '/menu']);

export type AppUpdateStatus = 'off' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'error';

/**
 * Over-the-air update state for the version row and the pop-up. "available" = a newer update is on the server,
 * "ready" = already downloaded (the launch check usually does this) and applied on restart.
 */
export function useAppUpdate() {
    const u = Updates.useUpdates();
    const enabled = Updates.isEnabled && !__DEV__;

    const status: AppUpdateStatus = !enabled ? 'off'
        : u.isDownloading || u.isRestarting ? 'downloading'
        : u.isUpdatePending ? 'ready'
        : u.isUpdateAvailable ? 'available'
        : u.isChecking || u.isStartupProcedureRunning ? 'checking'
        : u.checkError || u.downloadError ? 'error'
        : 'latest';

    const check = useCallback(async () => {
        if (!enabled) return;
        try { await Updates.checkForUpdateAsync(); } catch { /* shown through checkError */ }
    }, [enabled]);

    const install = useCallback(async () => {
        if (!enabled) return;
        try {
            if (!u.isUpdatePending) {
                const r = await Updates.fetchUpdateAsync();
                if (!r.isNew && !r.isRollBackToEmbedded) return;
            }
            await Updates.reloadAsync();
        } catch (e) {
            Alert.alert('Couldn’t update', e instanceof Error ? e.message : 'Check your connection and try again.');
        }
    }, [enabled, u.isUpdatePending]);

    const running = u.currentlyRunning;
    const newId = u.downloadedUpdate?.updateId ?? u.availableUpdate?.updateId ?? (status === 'ready' || status === 'available' ? 'rollback' : null);
    return { status, check, install, running, newId, lastChecked: u.lastCheckForUpdateTimeSinceRestart, progress: u.downloadProgress };
}

/**
 * Mounted once at the root: looks for an update when the app returns to the front, and offers each new update
 * once in a pop-up (on a main tab, signed in). "Later" keeps it in the Menu's version row.
 */
export function AppUpdatePrompt() {
    const { session } = useAuth();
    const pathname = usePathname();
    const { status, check, install, newId, lastChecked } = useAppUpdate();
    const showing = useRef(false);

    useEffect(() => {
        const sub = AppState.addEventListener('change', (s) => {
            if (s !== 'active') return;
            if (!lastChecked || Date.now() - lastChecked.getTime() > RECHECK_MS) void check();
        });
        return () => sub.remove();
    }, [check, lastChecked]);

    useEffect(() => {
        if (!session || !newId || showing.current || !PROMPT_ON.has(pathname)) return;
        if (status !== 'available' && status !== 'ready') return;
        let cancelled = false;
        void (async () => {
            if ((await cacheStore.get(DISMISSED_KEY)) === newId || cancelled) return;
            showing.current = true;
            Alert.alert(
                'New version available',
                'A newer version of MoneyWise is ready. Updating takes a few seconds and restarts the app.',
                [
                    { text: 'Later', style: 'cancel', onPress: () => { showing.current = false; void cacheStore.set(DISMISSED_KEY, newId); } },
                    { text: 'Update now', onPress: () => { showing.current = false; void install(); } },
                ],
                { cancelable: false },
            );
        })();
        return () => { cancelled = true; };
    }, [session, newId, status, pathname, install]);

    return null;
}

const when = (d?: Date) =>
    d ? d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : null;

/** The bottom of the Menu: app version, which update it runs, and whether it is the latest (tap to check or update). */
export function AppVersionRow() {
    const { status, check, install, running, progress } = useAppUpdate();
    const version = Constants.expoConfig?.version ?? '—';
    const detail = status === 'off' ? 'Development build — updates are off'
        : running.isEmbeddedLaunch ? 'Version from the app store'
        : `Update of ${when(running.createdAt) ?? 'unknown date'} · ${running.updateId?.slice(0, 8) ?? ''}`;

    const pill = {
        off: null,
        checking: { icon: <ActivityIndicator size="small" color={colors.textMuted} />, text: 'Checking…', tone: s.pillMuted, text_: s.pillMutedText },
        latest: { icon: <CheckCircle2 size={13} color="#2F9356" />, text: 'Up to date', tone: s.pillGreen, text_: s.pillGreenText },
        available: { icon: <Download size={13} color="#FFFFFF" />, text: 'Update', tone: s.pillBlue, text_: s.pillBlueText },
        downloading: { icon: <ActivityIndicator size="small" color="#FFFFFF" />, text: progress ? `${Math.round(progress * 100)}%` : 'Updating…', tone: s.pillBlue, text_: s.pillBlueText },
        ready: { icon: <RefreshCw size={13} color="#FFFFFF" />, text: 'Restart to update', tone: s.pillBlue, text_: s.pillBlueText },
        error: { icon: <AlertCircle size={13} color={colors.textMuted} />, text: 'Couldn’t check · Retry', tone: s.pillMuted, text_: s.pillMutedText },
    }[status];

    const onPress = status === 'available' || status === 'ready' ? install : status === 'latest' || status === 'error' ? check : undefined;

    return (
        <Pressable onPress={onPress} disabled={!onPress} style={({ pressed }) => [s.row, pressed && { opacity: 0.6 }]}
            accessibilityRole="button" accessibilityLabel={`MoneyWise Pro version ${version}. ${pill?.text ?? ''}`}>
            <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={s.title}>MoneyWise Pro {version}</Text>
                <Text style={s.sub} numberOfLines={1}>{detail}</Text>
            </View>
            {pill && (
                <View style={[s.pill, pill.tone]}>
                    {pill.icon}
                    <Text style={pill.text_}>{pill.text}</Text>
                </View>
            )}
        </Pressable>
    );
}

const s = StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, paddingHorizontal: 18, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    title: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    sub: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint, marginTop: 2 },
    pill: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 28, paddingHorizontal: 11, borderRadius: radius.pill },
    pillGreen: { backgroundColor: '#E8F5EC' },
    pillGreenText: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#2F9356' },
    pillBlue: { backgroundColor: colors.blue },
    pillBlueText: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#FFFFFF' },
    pillMuted: { backgroundColor: '#F1F3F4' },
    pillMutedText: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.textMuted },
});
