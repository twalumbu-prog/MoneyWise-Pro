import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, Animated, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Check, Flame, Share2, Snowflake, Star } from 'lucide-react-native';
import { engagementService } from 'core';
import { useAuth } from '../context/AuthContext';
import { ConfettiOverlay } from '../components/onboarding/ConfettiOverlay';
import { colors, fonts } from '../theme/tokens';
import { subscribeCelebrations, type CelebrationEvent } from './celebrate';
import { openShareCard } from './shareCard';
import { ShareCardHost } from './ShareCardSheet';
import { DISCIPLINE_QUERY_KEY } from './DisciplineCard';
import { monthMove, moveLine } from './monthMove';
import type { ActivityResult, DisciplineView, ProgressView, StepWin } from 'core';

export const STREAK_QUERY_KEY = ['streak'];
export const PROGRESS_QUERY_KEY = ['progress'];
const TOAST_MS = 2600;

interface ToastState { id: number; tier: 'tick' | 'burst'; title: string; detail?: string; streak?: number; note?: string; /** Discipline points: '+13', or the day's total when what this added isn't known. */ points?: string }
/** A big moment that gets a full card: a streak milestone, a level, a badge, a finished challenge. */
interface Moment { emoji: string; title: string; sub: string; extra?: string; /** What "Share my progress" sends. */ share: string }

const APP_LINK = 'https://moneywise.blueopus.cloud';
const shareLine = (what: string) => `${what} on MoneyWise. Come and build your money habit: ${APP_LINK}`;

/** A finished step on the challenge path. */
function stepMoment(w: StepWin): Moment {
    return {
        emoji: w.quarterDone ? '🏁' : w.chest ? '🎁' : '✅',
        title: w.quarterDone ? `Quarter ${w.quarter} complete!` : w.chest ? 'Chest opened!' : 'Step complete!',
        sub: `${w.title}. ${w.quarterDone ? 'The next quarter is open.' : 'On to the next step.'}`,
        extra: w.freeze ? `+${w.xp} bonus points and a streak freeze` : `+${w.xp} bonus points`,
        share: shareLine(w.quarterDone ? `I finished quarter ${w.quarter} (${w.quarterName})` : `I just completed a challenge: ${w.title.toLowerCase()}`),
    };
}

const TIER_EMOJI: Record<string, string> = { BRONZE: '🥉', SILVER: '🥈', GOLD: '🥇', PLATINUM: '💎' };

/** The moments a result earns, in the order they are shown. */
function momentsOf(r: ActivityResult): Moment[] {
    const out: Moment[] = [];
    // The first thing done today: the day's goal is hit.
    if (r.extended && !r.milestone) {
        out.push({ emoji: '🎯', title: 'Today’s goal hit!', sub: r.current > 1 ? `That is ${r.current} days in a row.` : 'Your streak has started. Come back tomorrow to grow it.', extra: r.points?.earned ? `+${r.points.earned} discipline points` : undefined, share: shareLine(`I hit today’s money goal, day ${r.current} of my streak,`) });
    }
    if (r.extended && r.milestone) {
        out.push({
            emoji: '🔥', title: `${r.milestone}-day streak!`,
            sub: `You have looked after your money ${r.milestone} days in a row. That is a real habit now.`,
            extra: r.freezeEarned ? 'You earned a streak freeze' : undefined,
            share: shareLine(`I’m on a ${r.milestone}-day money streak 🔥`),
        });
    }
    if (r.quest) out.push(stepMoment(r.quest));
    if (r.challengeCompleted) out.push({ emoji: '🚀', title: 'Challenge complete!', sub: 'You saved on 7 different days. This is how it starts.', extra: '+100 discipline points', share: shareLine('I saved on 7 different days') });
    if (r.levelUp) out.push({ emoji: '⭐', title: `Level ${r.level}`, sub: 'You moved up a level. Keep it up.', share: shareLine(`I reached level ${r.level}`) });
    for (const b of r.newlyEarned ?? []) {
        if (r.challengeCompleted && b.id === 'tiny_start') continue; // the challenge card already says it
        out.push({ emoji: TIER_EMOJI[b.tier] ?? '🏅', title: 'Award unlocked', sub: `${b.name} · +${b.xp} discipline points`, extra: b.gift > 0 ? `+${b.gift} reward points gifted` : undefined, share: shareLine(`I earned the ${b.name} award`) });
    }
    return out;
}

/**
 * Draws what `celebrate()` asks for, above everything: a toast that drops from the top (a check that pops, the title, the detail, and
 * the streak day once it is counted), confetti for the bigger moments, and a full card, one after another, for streak
 * milestones, new levels, badges and finished challenges. Mounted once at the root.
 */
export function CelebrationHost() {
    const insets = useSafeAreaInsets();
    const qc = useQueryClient();
    const [toast, setToast] = useState<ToastState | null>(null);
    const [confetti, setConfetti] = useState(0);
    const [moments, setMoments] = useState<Moment[]>([]);
    const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const confettiTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const drop = useRef(new Animated.Value(0)).current;       // toast slide
    const pop = useRef(new Animated.Value(0)).current;        // check pop
    const card = useRef(new Animated.Value(0)).current;       // moment card

    const hide = useCallback(() => {
        Animated.timing(drop, { toValue: 0, duration: 220, useNativeDriver: true }).start(({ finished }) => { if (finished) setToast(null); });
    }, [drop]);

    const arm = useCallback(() => {
        if (hideTimer.current) clearTimeout(hideTimer.current);
        hideTimer.current = setTimeout(hide, TOAST_MS);
    }, [hide]);

    const rain = useCallback((ms: number) => {
        setConfetti((k) => k + 1);
        if (confettiTimer.current) clearTimeout(confettiTimer.current);
        confettiTimer.current = setTimeout(() => setConfetti(0), ms);
    }, []);

    const showCard = useCallback(() => {
        card.setValue(0);
        Animated.spring(card, { toValue: 1, useNativeDriver: true, damping: 11, stiffness: 150 }).start();
        rain(4200);
        if (Platform.OS !== 'web') {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
            setTimeout(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => undefined), 220);
        }
    }, [card, rain]);

    /** Today's points as last heard, to tell what a save the server counted by itself added. */
    const lastToday = useRef<{ day: string; n: number } | null>(null);
    const dayKey = () => new Date().toDateString();
    /** What the action did to this month's score, added to the toast when it is known. */
    const showMonth = useCallback((id: number) => {
        // Only against a score read just now: an older one would credit this action with everything since.
        const known = qc.getQueryState<DisciplineView>(DISCIPLINE_QUERY_KEY);
        const before = known && Date.now() - known.dataUpdatedAt < 10 * 60_000 ? known.data : null;
        engagementService.discipline().then((after) => {
            qc.setQueryData(DISCIPLINE_QUERY_KEY, after);
            const m = monthMove(before, after);
            if (!m) return;
            setToast((t) => (t && t.id === id ? { ...t, note: t.note ?? moveLine(m) } : t));
            arm();
        }).catch(() => undefined);
    }, [arm, qc]);

    useEffect(() => subscribeCelebrations((e: CelebrationEvent) => {
        if (e.type === 'toast') {
            setToast({ id: e.id, tier: e.tier, title: e.title, detail: e.detail });
            drop.setValue(0); pop.setValue(0);
            Animated.parallel([
                Animated.spring(drop, { toValue: 1, useNativeDriver: true, damping: 14, stiffness: 190 }),
                Animated.sequence([
                    Animated.delay(120),
                    Animated.spring(pop, { toValue: 1, useNativeDriver: true, damping: 6, stiffness: 240, mass: 0.7 }),
                ]),
            ]).start();
            if (e.tier === 'burst') rain(3200);
            arm();
            return;
        }
        if (e.type === 'points') {
            const known = qc.getQueryState<ProgressView>(PROGRESS_QUERY_KEY);
            const fresh = known?.data && new Date(known.dataUpdatedAt).toDateString() === dayKey() ? known.data.recap.pointsToday ?? null : null;
            const was = lastToday.current?.day === dayKey() ? lastToday.current.n : fresh;
            lastToday.current = { day: dayKey(), n: e.now.today };
            const gained = was === null ? null : e.now.today - was;
            void qc.invalidateQueries({ queryKey: PROGRESS_QUERY_KEY });
            void qc.invalidateQueries({ queryKey: ['leaderboard'] });
            setToast((t) => (t && t.id === e.id && (gained === null ? e.now.today > 0 : gained > 0) ? { ...t, points: gained === null ? `${e.now.today} today` : `+${gained}` } : t));
            arm();
            showMonth(e.id);
            return;
        }
        // The result arrives a moment after the toast: add the streak day and points to it, and give big moments their own card.
        const r = e.result;
        qc.setQueryData(STREAK_QUERY_KEY, { current: r.current, longest: r.longest, totalDays: r.totalDays, freezes: r.freezes, doneToday: r.doneToday, atRisk: r.atRisk, week: r.week });
        void qc.invalidateQueries({ queryKey: PROGRESS_QUERY_KEY });
        void qc.invalidateQueries({ queryKey: ['challenge-path'] });
        void qc.invalidateQueries({ queryKey: ['leaderboard'] });
        if (r.quest) void engagementService.pathSeen([r.quest.step]).catch(() => undefined);
        const big = momentsOf(r);
        if (big.length > 0) {
            setMoments((m) => { const wasEmpty = m.length === 0; if (wasEmpty) setTimeout(showCard, 0); return [...m, ...big]; });
        }
        setToast((t) => (t && t.id === e.id ? {
            ...t,
            streak: r.extended ? r.current : undefined,
            points: r.points?.earned ? `+${r.points.earned}` : undefined,
            note: r.freezeUsed ? 'A freeze saved your streak' : r.restarted ? 'New streak started' : undefined,
        } : t));
        if (r.points) lastToday.current = { day: dayKey(), n: r.points.today };
        arm();
        showMonth(e.id);
    }), [arm, drop, pop, qc, rain, showCard, showMonth]);

    // Wins not yet shown (earned on another device, or the app closed first): the first thing seen on opening the app.
    const { organizationId } = useAuth();
    useEffect(() => {
        if (!organizationId) return;
        let gone = false;
        const t = setTimeout(() => {
            engagementService.path().then((p) => {
                if (gone || p.unseen.length === 0) return;
                const wins = p.unseen.slice(-3);
                setMoments((m) => { if (m.length === 0) setTimeout(showCard, 0); return [...m, ...wins.map(stepMoment)]; });
                void engagementService.pathSeen(p.unseen.map((w) => w.step)).catch(() => undefined);
            }).catch(() => undefined);
        }, 1500);
        return () => { gone = true; clearTimeout(t); };
    }, [organizationId, showCard]);

    useEffect(() => () => { if (hideTimer.current) clearTimeout(hideTimer.current); if (confettiTimer.current) clearTimeout(confettiTimer.current); }, []);

    const nextMoment = () => {
        Animated.timing(card, { toValue: 0, duration: 160, useNativeDriver: true }).start(() => {
            setMoments((m) => { const rest = m.slice(1); if (rest.length > 0) setTimeout(showCard, 60); return rest; });
        });
    };

    const moment = moments[0];
    return (
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
            {confetti > 0 && <ConfettiOverlay key={confetti} />}

            {toast && (
                <Animated.View
                    pointerEvents="box-none"
                    style={[s.toastWrap, { top: insets.top + 8, opacity: drop, transform: [{ translateY: drop.interpolate({ inputRange: [0, 1], outputRange: [-70, 0] }) }] }]}
                >
                    <Pressable style={s.toast} onPress={hide} accessibilityRole="alert" accessibilityLabel={`${toast.title}${toast.detail ? `. ${toast.detail}` : ''}`}>
                        <Animated.View style={[s.check, { transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.2, 1] }) }] }]}>
                            <Check size={16} color="#FFFFFF" strokeWidth={3} />
                        </Animated.View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={s.title} numberOfLines={1}>{toast.title}</Text>
                            {!!(toast.note || toast.detail) && <Text style={s.detail} numberOfLines={2}>{toast.note ?? toast.detail}</Text>}
                        </View>
                        {!!toast.points && <View style={s.pointsChip} accessibilityLabel={`${toast.points} discipline points`}><Star size={12} color="#F59E0B" fill="#FBBF24" /><Text style={s.pointsText}>{toast.points}</Text></View>}
                        {toast.streak != null && toast.streak > 0 && (
                            <View style={s.streakChip}><Flame size={14} color="#F97316" fill="#F97316" /><Text style={s.streakNum}>{toast.streak}</Text></View>
                        )}
                    </Pressable>
                </Animated.View>
            )}

            <ShareCardHost />

            {moment && (
                <View style={s.scrim} pointerEvents="auto">
                    <Pressable style={StyleSheet.absoluteFill} onPress={nextMoment} accessibilityLabel="Close" />
                    <Animated.View style={[s.card, { opacity: card, transform: [{ scale: card.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] }) }] }]}>
                        <View style={s.emojiCircle}><Text style={s.emoji}>{moment.emoji}</Text></View>
                        <Text style={s.big}>{moment.title}</Text>
                        <Text style={s.sub}>{moment.sub}</Text>
                        {!!moment.extra && (
                            <View style={s.earned}>{moment.extra.includes('freeze') && <Snowflake size={14} color={colors.blue} />}<Text style={s.earnedText}>{moment.extra}</Text></View>
                        )}
                        <Pressable style={s.share} onPress={() => openShareCard({ headline: moment.title, message: moment.share })} accessibilityRole="button"><Share2 size={16} color={colors.blue} /><Text style={s.shareText}>Share my progress</Text></Pressable>
                        <Pressable style={s.cta} onPress={nextMoment} accessibilityRole="button"><Text style={s.ctaText}>Continue</Text></Pressable>
                    </Animated.View>
                </View>
            )}
        </View>
    );
}

const s = StyleSheet.create({
    toastWrap: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
    toast: {
        flexDirection: 'row', alignItems: 'center', gap: 10, maxWidth: 420, width: '100%', backgroundColor: '#FFFFFF', borderRadius: 20,
        paddingHorizontal: 14, paddingVertical: 12, borderWidth: StyleSheet.hairlineWidth * 2, borderColor: 'rgba(0,0,0,0.06)',
        shadowColor: '#000', shadowOpacity: 0.16, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 10,
    },
    check: { width: 30, height: 30, borderRadius: 15, backgroundColor: '#16A34A', alignItems: 'center', justifyContent: 'center' },
    title: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#000000' },
    detail: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted, marginTop: 1 },
    pointsChip: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#FFF7E6', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 5 },
    pointsText: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#000000' },
    streakChip: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#FFF4E8', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
    streakNum: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#C2410C' },
    scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(8,10,14,0.55)', alignItems: 'center', justifyContent: 'center', padding: 28 },
    card: { width: '100%', maxWidth: 340, backgroundColor: '#FFFFFF', borderRadius: 28, padding: 24, alignItems: 'center', gap: 8 },
    emojiCircle: { width: 84, height: 84, borderRadius: 42, backgroundColor: '#F4F6FA', alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
    emoji: { fontSize: 42 },
    big: { fontFamily: fonts.bodyBold, fontSize: 26, color: '#000000', textAlign: 'center' },
    sub: { fontFamily: fonts.body, fontSize: 14, color: colors.textMuted, textAlign: 'center', lineHeight: 20 },
    earned: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#EAF1FF', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, marginTop: 4 },
    earnedText: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.blue },
    cta: { alignSelf: 'stretch', marginTop: 2, minHeight: 50, borderRadius: 999, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
    share: { alignSelf: 'stretch', flexDirection: 'row', gap: 8, marginTop: 10, minHeight: 46, borderRadius: 999, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
    shareText: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.blue },
    ctaText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#FFFFFF' },
});
