import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, AppState, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CheckCircle2 } from 'lucide-react-native';
import { useLearn } from '../../hooks/useLearn';
import { learn, takeStart, useGrowShowing } from '../../lib/learn';
import { lessonById, offerFor, type Offer, type Place } from '../../lib/lessons';
import { tour, useTour } from '../../lib/tour';
import { useQuickAddOpen } from '../../lib/barState';
import { track } from '../../lib/analytics';
import { useTabBarSpace } from '../navigation/GlassTabBar';
import { colors, fonts, radius, textQuiet, type } from '../../theme/tokens';

/** Long enough for the page to be looked at before anything is offered on it. */
const SETTLE_MS = 1400;
const PLACES: Record<string, Place> = { '/wallet': 'wallet', '/reporting': 'reporting', '/menu': 'menu', '/bi': 'bi', '/assistant': 'bi' };

/**
 * Offers a lesson the first time a new person opens each part of the app, starts the one they asked for at the end of
 * onboarding, and says so when something from a lesson gets done for real. Each offer is made once.
 */
export const WalkthroughHost: React.FC = () => {
    const { ctx, saved, facts, isNew, ready, start, reload } = useLearn(25_000);
    const { lesson } = useTour();
    const pathname = usePathname();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const barSpace = useTabBarSpace();
    const reduced = useReducedMotion();
    const adding = useQuickAddOpen();
    const grow = useGrowShowing();
    const place: Place | null = pathname === '/' ? (grow ? 'grow' : 'home') : PLACES[pathname] ?? null;

    // ── "Show me around", chosen on the last page of onboarding ──
    useEffect(() => {
        if (pathname !== '/' || !ready) return;
        const t = setTimeout(() => { if (takeStart()) start('start'); }, 900);
        return () => clearTimeout(t);
    }, [pathname, ready, start]);

    // ── The offer ──
    const [offer, setOffer] = useState<(Offer & { place: Place }) | null>(null);
    const show = useRef(new Animated.Value(0)).current;
    const wanted = isNew && ready && !lesson && !adding && !!place && !saved.offers[place];
    useEffect(() => {
        if (!wanted || !place) { setOffer(null); return; }
        const o = offerFor(place, ctx);
        if (!o) return;
        const t = setTimeout(() => {
            setOffer({ ...o, place });
            show.setValue(reduced ? 1 : 0);
            if (!reduced) Animated.timing(show, { toValue: 1, duration: 260, easing: Easing.out(Easing.quad), useNativeDriver: false }).start();
            AccessibilityInfo.announceForAccessibility(`${o.title} ${o.body}`);
            track('lesson_offered', { lesson: o.lesson, place });
        }, SETTLE_MS);
        // Seen and walked away from is an answer too: it isn't asked again.
        return () => { clearTimeout(t); setOffer((now) => { if (now) setTimeout(() => { if (!learn.get().offers[now.place]) learn.answer(now.place, false); }, 0); return null; }); };
    }, [wanted, place]); // eslint-disable-line react-hooks/exhaustive-deps
    const answer = (yes: boolean) => {
        if (!offer) return;
        track('lesson_offer_answered', { lesson: offer.lesson, place: offer.place, yes });
        learn.answer(offer.place, yes);
        if (yes) start(offer.lesson);
    };

    // ── Lessons finished ──
    useEffect(() => tour.onEnd((l, how, step, did) => {
        track(how === 'finished' ? 'lesson_finished' : 'lesson_stopped', { lesson: l.id, step: step + 1, steps: l.steps.length });
        if (how === 'finished') learn.finished([l.id, ...(lessonById(l.id)?.covers ?? []), ...(did.has('sorted') ? ['sort'] : [])]);
        reload();
    }), [reload]);

    // ── Something got done for real ──
    useEffect(() => { const sub = AppState.addEventListener('change', (s) => { if (s === 'active') reload(); }); return () => sub.remove(); }, [reload]);
    const known = useRef<Set<string> | null>(null);
    const [note, setNote] = useState<string | null>(null);
    useEffect(() => { known.current = null; }, [ctx.role]);
    useEffect(() => {
        if (!facts) return;
        const now = new Set<string>();
        // From the facts alone: a lesson taken isn't a thing done.
        for (const id of ['save', 'invest', 'send', 'budget', 'team', 'profile', 'bizwallet', 'request']) { const l = lessonById(id); if (l?.roles.includes(ctx.role) && l.done?.(facts)) now.add(id); }
        const before = known.current;
        known.current = now;
        if (!before || !isNew) return;
        const fresh = [...now].filter((id) => !before.has(id)).map((id) => lessonById(id)?.achieved).filter(Boolean);
        if (fresh.length) setNote(`You ${fresh[0]}`);
    }, [facts, ctx.role, isNew]);
    useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(null), 6000); return () => clearTimeout(t); }, [note]);

    return (
        <>
            {!!note && (
                <Pressable style={[styles.note, { top: insets.top + 8 }]} onPress={() => { setNote(null); router.push('/learn' as any); }} accessibilityRole="button" accessibilityLabel={`${note}. See what’s next`}>
                    <CheckCircle2 size={22} color={colors.positiveInk} />
                    <Text style={styles.noteText} numberOfLines={2}>{note}</Text>
                    <Text style={styles.noteLink}>What’s next</Text>
                </Pressable>
            )}
            {!!offer && !lesson && (
                <Animated.View style={[styles.offer, { bottom: barSpace + 12, opacity: show, transform: [{ translateY: show.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }] }]}>
                    <Text style={styles.title} accessibilityRole="header">{offer.title}</Text>
                    <Text style={styles.body}>{offer.body}</Text>
                    <View style={styles.actions}>
                        <Pressable onPress={() => answer(true)} style={({ pressed }) => [styles.yes, pressed && { opacity: 0.85 }]} accessibilityRole="button"><Text style={styles.yesText}>{offer.place === 'home' ? 'Show me around' : 'Show me'}</Text></Pressable>
                        <Pressable onPress={() => answer(false)} style={({ pressed }) => [styles.no, pressed && { opacity: 0.6 }]} accessibilityRole="button"><Text style={styles.noText}>No thanks</Text></Pressable>
                    </View>
                </Animated.View>
            )}
        </>
    );
};

const shadow = { shadowColor: '#000', shadowOpacity: 0.16, shadowRadius: 18, shadowOffset: { width: 0, height: 6 }, elevation: 12 } as const;

const styles = StyleSheet.create({
    offer: { position: 'absolute', left: 20, right: 20, zIndex: 8000, backgroundColor: '#FFFFFF', borderRadius: 24, padding: 18, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(0,0,0,0.08)', ...shadow },
    title: { fontFamily: fonts.bodyBold, fontSize: type.heading, color: colors.text },
    body: { fontFamily: fonts.body, fontSize: type.title, lineHeight: 20, color: textQuiet, marginTop: 3 },
    actions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14 },
    yes: { minHeight: 42, paddingHorizontal: 22, borderRadius: radius.pill, backgroundColor: colors.blue, justifyContent: 'center' },
    yesText: { fontFamily: fonts.bodyBold, fontSize: type.title, color: '#FFFFFF' },
    no: { minHeight: 42, paddingHorizontal: 14, justifyContent: 'center' },
    noText: { fontFamily: fonts.bodyMedium, fontSize: type.title, color: textQuiet },
    note: { position: 'absolute', left: 16, right: 16, zIndex: 9500, flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#FFFFFF', borderRadius: 18, paddingHorizontal: 16, minHeight: 54, ...shadow },
    noteText: { flex: 1, fontFamily: fonts.bodyBold, fontSize: type.title, color: colors.text },
    noteLink: { fontFamily: fonts.bodyBold, fontSize: type.body, color: colors.blue },
});
