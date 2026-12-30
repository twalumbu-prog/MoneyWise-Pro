import { useCallback, useState } from 'react';
import { View, Text, Pressable, StyleSheet, AppState } from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { momoCaptureService, captureService, isPersonalOrgName } from 'core';
import type { MomoCapture } from 'core';
import { useAuth } from '../../../context/AuthContext';
import {
    MOMO_CAPTURES_KEY, captureElsewhere, androidCaptureAvailable, getAndroidStatus, iosCaptureAvailable, getIosStatus, isIosShortcutSetUp, iosIntentAvailable,
} from '../../../lib/momoCapture';
import { colors, fonts } from '../../../theme/tokens';
import { TEXT, SUB, SUB_INK } from './shared';

/** At most this many tasks on the slide; the rest wait until the first ones are done. */
const MAX_TASKS = 4;
/** More waiting than this: offer auto-categorise (sure ones filed, the rest one tap per person) instead of one by one. */
export const AUTO_CATEGORIZE_FROM = 10;

type Href = string | { pathname: string; params?: Record<string, string> };
export interface ToDoTask {
    key: string;
    title: string;
    sub: string;
    href: Href;
    tone: 'urgent' | 'money' | 'setup';
    /** The button beside it. */
    action: string;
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
    const { organizationId, organizationName } = useAuth();
    // A business workspace: payments captured from WhatsApp (and receipts, email) waiting to be approved.
    const business = !!organizationId && !isPersonalOrgName(organizationName);
    const toApprove = useQuery({
        queryKey: ['captures', 'count', organizationId],
        queryFn: () => captureService.count(),
        enabled: business, retry: false, staleTime: 30_000,
    });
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
    if (captureElsewhere()) {
        // The phone already captures for another login: don't nag this one into taking it over.
    } else if (androidCaptureAvailable) {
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
            key: 'capture-fix', tone: 'urgent', title: 'Capture stopped working', action: 'Fix it',
            sub: 'Android turned off notification access. Tap to switch it back on.',
            href: { pathname: '/settings/momo-capture-setup', params: { mode: 'notifications' } },
        });
    }
    const misfiledList = Array.isArray(misfiled.data) ? misfiled.data : [];
    if (misfiledList.length > 0) {
        const m = misfiledList[0];
        const n = m.kind === 'MADE_UP' ? m.entries.length : 0;
        tasks.push({
            key: 'misfiled', tone: 'urgent', title: `Fix your “${m.wallet.name}” account`, action: 'Fix it',
            sub: m.kind === 'DUPLICATE'
                ? 'You have two accounts for the same provider. Keep one.'
                : `${n} transaction${n === 1 ? ' is' : 's are'} in the wrong account. Check and move ${n === 1 ? 'it' : 'them'}.`,
            href: '/momo-misfiled',
        });
    }
    if (captures.length > 0) {
        const n = captures.length;
        tasks.push({
            key: 'book', tone: 'money', title: 'Classify Pending Transactions',
            // A long list: offer to file the ones MoneyWise is sure about in one go, instead of one SMS at a time.
            ...(n > AUTO_CATEGORIZE_FROM
                ? { action: 'Auto-file', sub: `You have ${n} pending. MoneyWise can file most of them for you.`, href: '/momo-auto-categorize' }
                : { action: 'Get Started', sub: `You have ${n} transaction${n === 1 ? '' : 's'} pending`, href: '/momo-confirm' }),
        });
    }
    const approvals = business ? Number(toApprove.data?.needsReview ?? 0) : 0;
    if (approvals > 0) {
        tasks.push({
            key: 'approve-captures', tone: 'money', title: `Approve ${approvals} payment${approvals === 1 ? '' : 's'}`, action: 'Review',
            sub: 'Proofs of payment from WhatsApp and receipts, ready to book.', href: '/captures',
        });
    }
    if (balanceChecks > 0) {
        tasks.push({
            key: 'balance', tone: 'money', title: `Check ${balanceChecks === 1 ? 'a balance' : `${balanceChecks} balances`}`, action: 'Check',
            sub: 'What your phone says doesn’t match MoneyWise.', href: '/momo-captures',
        });
    }
    if (captureOn === false && !accessLost) {
        tasks.push({
            key: 'capture-on', tone: 'setup', title: 'Turn on automatic capture', action: 'Turn on',
            sub: 'MoneyWise reads your mobile money messages so you don’t type them in.', href: '/settings/momo-capture',
        });
    }

    return { tasks, captures, balanceChecks, count: tasks.length };
}

/**
 * The first slide on the Home card ("Needs your Attention") whenever there's something to do: the next few tasks, each
 * with a bar on the left (red when something is broken), what it is and how many, and a button that opens the page
 * that does it.
 */
export const ToDoSlide: React.FC = () => {
    const router = useRouter();
    const { tasks } = useToDo();
    const shown = tasks.slice(0, MAX_TASKS);
    const go = (t: ToDoTask) => router.push(t.href as any);

    return (
        <View style={{ gap: 12 }}>
            {shown.map((t) => (
                <Pressable key={t.key} onPress={() => go(t)} style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel={`${t.title}. ${t.sub}. ${t.action}`}>
                    <View style={[styles.bar, t.tone === 'urgent' && { backgroundColor: colors.danger }]} />
                    <View style={{ flex: 1 }}>
                        <Text style={[styles.title, t.tone === 'urgent' && { color: colors.danger }]} numberOfLines={1}>{t.title}</Text>
                        <Text style={styles.sub} numberOfLines={2}>{t.sub}</Text>
                    </View>
                    <View style={styles.button}>
                        <Text style={styles.buttonText}>{t.action}</Text>
                    </View>
                </Pressable>
            ))}
            {tasks.length > MAX_TASKS && <Text style={styles.more}>+{tasks.length - MAX_TASKS} more after these</Text>}
        </View>
    );
};

const styles = StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    bar: { width: 3, alignSelf: 'stretch', minHeight: 28, borderRadius: 2, backgroundColor: '#1F2433' },
    title: { fontFamily: fonts.bodyMedium, fontSize: TEXT, color: '#000000' },
    sub: { fontFamily: fonts.body, fontSize: SUB, color: SUB_INK, marginTop: 1 },
    more: { fontFamily: fonts.body, fontSize: SUB, color: SUB_INK },
    button: { paddingHorizontal: 12, height: 32, borderRadius: 8, borderWidth: 1, borderColor: '#1F2433', alignItems: 'center', justifyContent: 'center' },
    buttonText: { fontFamily: fonts.bodyBold, fontSize: SUB, color: '#1F2433' },
});
