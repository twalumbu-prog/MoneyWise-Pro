import { Platform } from 'react-native';
import * as Haptics from 'expo-haptics';
import { engagementService } from 'core';
import type { ActivityKind, ActivityResult, PointsNow } from 'core';

/**
 * Feedback for doing something good with your money. Call `celebrate(...)` where an action succeeds: it gives an instant haptic and a
 * toast (tick, burst with confetti, or the milestone card), and — when `activity` is given — counts the action toward today's streak,
 * then follows up with the streak result (day count, freeze used, milestone). Fire and forget: it never throws and never blocks.
 */
export type Tier = 'tick' | 'burst';

export interface CelebrateOptions {
    tier?: Tier;
    title: string;
    detail?: string;
    /** Counts toward today's streak. */
    activity?: ActivityKind;
    /** The server already counted this one when it saved (a budget, a bill, a debt): only ask what it earned. */
    counted?: boolean;
}

export type CelebrationEvent =
    | { type: 'toast'; id: number; tier: Tier; title: string; detail?: string }
    | { type: 'streak'; id: number; result: ActivityResult }
    | { type: 'points'; id: number; now: PointsNow };

type Listener = (e: CelebrationEvent) => void;
const listeners = new Set<Listener>();
let seq = 0;

export const subscribeCelebrations = (fn: Listener) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const emit = (e: CelebrationEvent) => listeners.forEach((l) => l(e));

const haptic = (tier: Tier) => {
    if (Platform.OS === 'web') return;
    (tier === 'burst'
        ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
        : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)).catch(() => undefined);
};

export function celebrate(opts: CelebrateOptions): void {
    const tier = opts.tier ?? 'tick';
    const id = ++seq;
    haptic(tier);
    emit({ type: 'toast', id, tier, title: opts.title, detail: opts.detail });
    // The server counts after it has answered the save, so give it a moment.
    if (opts.counted) setTimeout(() => { engagementService.points().then((now) => emit({ type: 'points', id, now })).catch(() => undefined); }, 900);
    if (!opts.activity) return;
    engagementService.activity(opts.activity)
        .then((result) => emit({ type: 'streak', id, result }))
        .catch(() => undefined); // offline or not signed in: the action still succeeded, the streak just waits for the next one
}

/** A deliberate, rewarding tap for people who have nothing to log today. */
export const checkIn = () => celebrate({ tier: 'burst', title: 'Checked in', detail: 'You looked after your money today', activity: 'CHECKIN' });
