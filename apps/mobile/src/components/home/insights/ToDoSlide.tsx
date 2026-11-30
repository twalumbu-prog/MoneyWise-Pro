import { useCallback, useState } from 'react';
import { View, Text, Pressable, StyleSheet, AppState } from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowDownLeft, Scale, ChevronRight, Radio, BellOff, Shuffle } from 'lucide-react-native';
import { momoCaptureService } from 'core';
import type { MomoCapture } from 'core';
import { useAuth } from '../../../context/AuthContext';
import {
    MOMO_CAPTURES_KEY, androidCaptureAvailable, getAndroidStatus, iosCaptureAvailable, getIosStatus, isIosShortcutSetUp, iosIntentAvailable,
} from '../../../lib/momoCapture';
import { colors, fonts, radius } from '../../../theme/tokens';

/** At most this many tasks on the slide; the rest wait until the first ones are done. */
const MAX_TASKS = 3;

type Href = string | { pathname: string; params?: Record<string, string> };
export interface ToDoTask {
    key: string;
    title: string;
    sub: string;
    href: Href;
    tone: 'urgent' | 'money' | 'setup';
}

/** Re-reads what only the phone knows (is capture on?) each time Home shows and when the app comes back to the front. */
function usePhoneTick() {
    const [tick, setTick] = useState(0);
    useFocusEffect(useCallback(() => {
        setTick((t) => t + 1);
        const sub = AppState.addEventListener('change', (s) => { if (s === 'active') setTick((t) => t + 1); });
        return () => sub.remove();
    }, []));
    return tick;
}

/**
 * Everything the person should do next, most important first: fix capture if Android turned it off, book the
 * transactions waiting, check a balance that doesn't match, switch automatic capture on if it isn't. Each one opens
 * the page where it gets done, so the app teaches itself. (Skipped onboarding steps live in the Finish setting up card.)
 * The captures use the same query keys as the Captured transactions page, so booking there updates this straight away.
 */
export function useToDo() {
    const { organizationId } = useAuth();
    const tick = usePhoneTick();
    const pending = useQuery({
        queryKey: [...MOMO_CAPTURES_KEY, 'PENDING'],
        queryFn: () => momoCaptureService.list('PENDING'),
        enabled: !!organizationId, retry: false, staleTime: 30_000,
    });
    const checks = useQuery({
        queryKey: [...MOMO_CAPTURES_KEY, 'balance-checks'],
        queryFn: () => momoCaptureService.balanceChecks(),
        enabled: !!organizationId, retry: false, staleTime: 30_000,
    });
    // A made-up "Mobile Money" account from before the provider could always be told (fixed only with the person's OK).
    const misfiled = useQuery({
        queryKey: ['momo-capture', 'misfiled'],
        queryFn: () => momoCaptureService.misfiled(),
        enabled: !!organizationId, retry: false, staleTime: 60_000,
    });
    const iosShortcut = useQuery({
        queryKey: ['momo-capture', 'ios-shortcut', tick],
        queryFn: () => isIosShortcutSetUp(),
        enabled: iosCaptureAvailable && !iosIntentAvailable,
    });

    const captures: MomoCapture[] = Array.isArray(pending.data) ? pending.data : [];
    const balanceChecks = Array.isArray(checks.data) ? checks.data.length : 0;
    const tasks: ToDoTask[] = [];

    // Capture on this phone. `tick` is read so this is worked out again each time Home is shown.
    void tick;
    let captureOn: boolean | null = null; // null = this phone can't capture at all, so don't ask
    let accessLost = false;
    if (androidCaptureAvailable) {
        // On means a source is switched on, Android still allows it, AND the phone holds a capture key (without one
        // nothing is ever sent, so it isn't really capturing). A status that can't be read counts as off.
        const s = getAndroidStatus();
        const notif = !!s && s.notificationsEnabled && s.notificationAccess;
        const sms = !!s && s.smsEnabled && s.smsPermission;
        captureOn = !!s && s.hasToken && (notif || sms);
        accessLost = !!s && s.hasToken && s.notificationsEnabled && !s.notificationAccess && !sms;
    } else if (iosCaptureAvailable) {
        captureOn = iosIntentAvailable ? !!getIosStatus()?.hasToken : iosShortcut.data ?? true;
    }

    if (accessLost) {
        tasks.push({
            key: 'capture-fix', tone: 'urgent', title: 'Capture stopped working',
            sub: 'Android turned off notification access. Tap to switch it back on.',
            href: { pathname: '/settings/momo-capture-setup', params: { mode: 'notifications' } },
        });
    }
    const misfiledList = Array.isArray(misfiled.data) ? misfiled.data : [];
    if (misfiledList.length > 0) {
        const m = misfiledList[0];
        const n = m.kind === 'MADE_UP' ? m.entries.length : 0;
        tasks.push({
            key: 'misfiled', tone: 'urgent', title: `Fix your “${m.wallet.name}” account`,
            sub: m.kind === 'DUPLICATE'
                ? 'You have two accounts for the same provider. Keep one.'
                : `${n} transaction${n === 1 ? ' is' : 's are'} in the wrong account. Check and move ${n === 1 ? 'it' : 'them'}.`,
            href: '/momo-misfiled',
        });
    }
    if (captures.length > 0) {
        const n = captures.length;
        tasks.push({
            key: 'book', tone: 'money', title: `Book ${n} transaction${n === 1 ? '' : 's'}`,
            sub: 'Tap a category for each one, one after another.', href: '/momo-captures?queue=1',
        });
    }
    if (balanceChecks > 0) {
        tasks.push({
            key: 'balance', tone: 'money', title: `Check ${balanceChecks === 1 ? 'a balance' : `${balanceChecks} balances`}`,
            sub: 'What your phone says doesn’t match MoneyWise.', href: '/momo-captures',
        });
    }
    if (captureOn === false && !accessLost) {
        tasks.push({
            key: 'capture-on', tone: 'setup', title: 'Turn on automatic capture',
            sub: 'MoneyWise reads your mobile money messages so you don’t type them in.', href: '/settings/momo-capture',
        });
    }

    return { tasks, captures, balanceChecks, count: tasks.length };
}

const ICON: Record<ToDoTask['tone'], { bg: string; node: (k: string) => React.ReactNode }> = {
    urgent: { bg: '#FEF2F2', node: (k) => (k === 'misfiled' ? <Shuffle size={14} color={colors.danger} /> : <BellOff size={14} color={colors.danger} />) },
    money: { bg: colors.tabActiveBg, node: (k) => (k === 'balance' ? <Scale size={14} color={colors.warn} /> : <ArrowDownLeft size={14} color={colors.blue} />) },
    setup: { bg: '#F3F4F6', node: () => <Radio size={14} color="#000000" /> },
};

/**
 * The first slide on the Home card whenever there's something to do: the next few tasks, each a tap away from the page
 * that does it. The first one is the main button.
 */
export const ToDoSlide: React.FC = () => {
    const router = useRouter();
    const { tasks } = useToDo();
    const shown = tasks.slice(0, MAX_TASKS);
    const go = (t: ToDoTask) => router.push(t.href as any);

    return (
        <View style={{ gap: 12 }}>
            {shown.map((t, i) => (
                <Pressable key={t.key} onPress={() => go(t)} style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel={`${t.title}. ${t.sub}`}>
                    <View style={[styles.icon, { backgroundColor: ICON[t.tone].bg }]}>{ICON[t.tone].node(t.key)}</View>
                    <View style={{ flex: 1 }}>
                        <Text style={[styles.title, i === 0 && t.tone === 'urgent' && { color: colors.danger }]} numberOfLines={1}>{t.title}</Text>
                        <Text style={styles.sub} numberOfLines={2}>{t.sub}</Text>
                    </View>
                    <ChevronRight size={16} color="#000000" />
                </Pressable>
            ))}
            {tasks.length > MAX_TASKS && <Text style={styles.more}>+{tasks.length - MAX_TASKS} more after these</Text>}
            {shown[0] && (
                <Pressable onPress={() => go(shown[0])} style={({ pressed }) => [styles.button, pressed && { opacity: 0.85 }]} accessibilityRole="button">
                    <Text style={styles.buttonText}>{shown[0].key === 'book' ? 'Start booking' : 'Do this first'}</Text>
                    <ChevronRight size={16} color="#FFFFFF" />
                </Pressable>
            )}
        </View>
    );
};

const styles = StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    icon: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
    title: { fontFamily: fonts.bodyMedium, fontSize: 14, color: '#000000' },
    sub: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint, marginTop: 1 },
    more: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint },
    button: { marginTop: 2, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, height: 40, borderRadius: radius.pill, backgroundColor: colors.blue },
    buttonText: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#FFFFFF' },
});
