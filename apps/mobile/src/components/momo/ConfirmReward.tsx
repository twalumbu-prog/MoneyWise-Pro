import { useEffect, useMemo, useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet } from 'react-native';
import Animated, { FadeInDown, useSharedValue, useAnimatedStyle, withDelay, withTiming, withSpring, Easing, useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Flame, Check, Brain } from 'lucide-react-native';
import { formatKwacha } from 'core';
import type { ActivityResult, ProgressView } from 'core';
import { ConfettiOverlay } from '../onboarding/ConfettiOverlay';
import { hapticSuccess } from '../../lib/haptics';
import { colors, fonts, radius } from '../../theme/tokens';

/** Discipline points: 10 for every good thing done with your money (an action the streak already counts). Not money, not XP. */
export const POINTS_PER_ACTION = 10;
const WEEK_STEP = 100; // a milestone every 100 points

const TIER_EMOJI: Record<string, string> = { BRONZE: '🥉', SILVER: '🥈', GOLD: '🥇', PLATINUM: '💎' };
const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const letterOf = (day: string) => DAY_LETTERS[new Date(`${day}T12:00:00Z`).getUTCDay()];

/** 0 → `to`, easing out, once `delay` has passed (straight to `to` under reduced motion). */
function useCountUp(to: number, delay = 350, ms = 1000): number {
    const reduced = useReducedMotion();
    const [v, setV] = useState(reduced ? to : 0);
    useEffect(() => {
        if (reduced) { setV(to); return; }
        let raf = 0;
        const start = Date.now() + delay;
        const tick = () => {
            const t = Math.min(1, Math.max(0, (Date.now() - start) / ms));
            setV(Math.round(to * (1 - Math.pow(1 - t, 3))));
            if (t < 1) raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [to, delay, ms, reduced]);
    return v;
}

/** A bar that grows from `from` to `to` (0–1) after `delay`. */
function GrowBar({ from, to, color = '#1F2433', delay = 500 }: { from: number; to: number; color?: string; delay?: number }) {
    const reduced = useReducedMotion();
    const w = useSharedValue(reduced ? to : from);
    useEffect(() => { w.value = reduced ? to : withDelay(delay, withTiming(to, { duration: 900, easing: Easing.out(Easing.cubic) })); }, [to, delay, reduced, w]);
    const style = useAnimatedStyle(() => ({ width: `${Math.max(0.02, Math.min(1, w.value)) * 100}%` }));
    return <View style={s.track}><Animated.View style={[s.fill, { backgroundColor: color }, style]} /></View>;
}

const Card: React.FC<{ n: number; children: React.ReactNode }> = ({ n, children }) => (
    <Animated.View entering={FadeInDown.delay(300 + n * 180).springify().damping(18)} style={s.card}>{children}</Animated.View>
);

/**
 * What you get for finishing: the Hooked loop's reward and investment. Everything is real: the points are 10 for each good
 * action (the same actions the streak counts) over the last 7 days, the streak and badges are the progress system's own,
 * and the "learning" lines are what MoneyWise will now suggest next time (the category last used with that contact).
 * Variable by nature: what you filed, the day your streak is on, and the badge you are closest to are different each time.
 */
export function ConfirmReward({ confirmed, left, before, after, results, inflow, outflow, learned, onDone }: {
    confirmed: number;
    /** Still waiting after this session. */
    left: number;
    before: ProgressView | null;
    after: ProgressView | null;
    results: ActivityResult[];
    inflow: number;
    outflow: number;
    learned: { who: string; label: string }[];
    onDone: () => void;
}) {
    const insets = useSafeAreaInsets();
    const gained = confirmed * POINTS_PER_ACTION;
    const shownGain = useCountUp(gained);

    // This week's points, before and after.
    const weekBefore = (before?.recap.actions ?? 0) * POINTS_PER_ACTION;
    const weekAfter = Math.max(weekBefore + 0, after ? after.recap.actions * POINTS_PER_ACTION : weekBefore + gained);
    const milestone = (Math.floor(weekAfter / WEEK_STEP) + 1) * WEEK_STEP;
    const base = milestone - WEEK_STEP;
    const crossed = Math.floor(weekBefore / WEEK_STEP) < Math.floor(weekAfter / WEEK_STEP);
    const barFrom = Math.max(0, Math.min(1, (weekBefore - base) / WEEK_STEP));
    const barTo = Math.max(0.02, Math.min(1, (weekAfter - base) / WEEK_STEP));

    // Streak.
    const last = results[results.length - 1];
    const streak = after?.streak.current ?? last?.current ?? 0;
    const extended = results.some((r) => r.extended);
    const week = after?.week ?? last?.week ?? [];
    const streakMilestone = results.find((r) => r.milestone)?.milestone ?? null;

    // Badges earned now, and the one to chase.
    const unlocked = useMemo(() => {
        const seen = new Set<string>();
        return results.flatMap((r) => r.newlyEarned ?? []).filter((b) => (seen.has(b.id) ? false : (seen.add(b.id), true)));
    }, [results]);
    const levelUp = results.some((r) => r.levelUp);
    const level = after?.level.level ?? last?.level;
    const chase = useMemo(() => {
        const pool = (after?.badges ?? []).filter((b) => !b.earned && b.progress && b.progress.need > 0 && b.progress.have > 0);
        pool.sort((a, b) => b.progress!.have / b.progress!.need - a.progress!.have / a.progress!.need);
        const pick = pool[0];
        if (!pick) return null;
        const was = before?.badges.find((b) => b.id === pick.id)?.progress?.have ?? Math.max(0, pick.progress!.have - confirmed);
        return { badge: pick, from: Math.max(0, was) / pick.progress!.need, to: pick.progress!.have / pick.progress!.need, have: pick.progress!.have, need: pick.progress!.need };
    }, [after, before, confirmed]);

    const celebrate = unlocked.length > 0 || levelUp || !!streakMilestone || crossed || (left === 0 && confirmed >= 5);
    useEffect(() => { hapticSuccess(); }, []);

    const flame = useSharedValue(extended ? 0.4 : 1);
    useEffect(() => { if (extended) flame.value = withDelay(1100, withSpring(1, { damping: 6, stiffness: 160 })); }, [extended, flame]);
    const flameStyle = useAnimatedStyle(() => ({ transform: [{ scale: flame.value }] }));

    return (
        <View style={{ flex: 1 }}>
            {celebrate && <View pointerEvents="none" style={StyleSheet.absoluteFill}><ConfettiOverlay /></View>}
            <ScrollView contentContainerStyle={s.page} showsVerticalScrollIndicator={false}>
                <Animated.View entering={FadeInDown.springify().damping(16)} style={s.hero}>
                    <Text style={s.heroEmoji}>{left === 0 ? '🎉' : '👏'}</Text>
                    <Text style={s.heroTitle}>{left === 0 ? 'All caught up' : 'Nice work'}</Text>
                    <View style={s.pointsRow}><Text style={s.plus}>+</Text><Text style={s.points}>{shownGain}</Text></View>
                    <Text style={s.pointsLabel}>financial discipline points</Text>
                    <Text style={s.sub}>{confirmed} transaction{confirmed === 1 ? '' : 's'} confirmed{left > 0 ? `, ${left} still waiting` : ''}</Text>
                </Animated.View>

                {unlocked.map((b, i) => (
                    <Card key={b.id} n={i}>
                        <View style={s.row}>
                            <Text style={s.bigEmoji}>{TIER_EMOJI[b.tier] ?? '🏅'}</Text>
                            <View style={{ flex: 1 }}>
                                <Text style={s.eyebrow}>BADGE UNLOCKED</Text>
                                <Text style={s.cardTitle}>{b.name}</Text>
                                <Text style={s.note}>+{b.xp} XP{b.gift > 0 ? `  ·  +${b.gift} points gifted` : ''}</Text>
                            </View>
                        </View>
                    </Card>
                ))}
                {levelUp && level !== undefined && (
                    <Card n={unlocked.length}>
                        <View style={s.row}><Text style={s.bigEmoji}>⭐</Text><View style={{ flex: 1 }}><Text style={s.eyebrow}>LEVEL UP</Text><Text style={s.cardTitle}>You reached level {level}</Text></View></View>
                    </Card>
                )}

                <Card n={unlocked.length + (levelUp ? 1 : 0)}>
                    <View style={s.head}><Text style={s.eyebrow}>THIS WEEK</Text><Text style={s.headRight}>{weekAfter} points</Text></View>
                    <GrowBar from={barFrom} to={barTo} />
                    <Text style={s.note}>{crossed ? `You passed ${base}. Next milestone: ${milestone}.` : `${Math.max(0, milestone - weekAfter)} more to ${milestone}`}</Text>
                </Card>

                <Card n={unlocked.length + (levelUp ? 1 : 0) + 1}>
                    <View style={s.head}>
                        <View style={s.row}>
                            <Animated.View style={flameStyle}><Flame size={22} color="#F97316" fill="#F97316" /></Animated.View>
                            <Text style={s.cardTitle}>{streak}-day streak</Text>
                        </View>
                        {extended && <View style={s.pill}><Text style={s.pillText}>+1 day</Text></View>}
                    </View>
                    {week.length > 0 && (
                        <View style={s.week}>
                            {week.map((d, i) => (
                                <View key={d.day} style={s.dayCol}>
                                    <View style={[s.dot, d.done && s.dotDone, i === week.length - 1 && s.dotToday]}>{d.done && <Check size={13} color="#FFFFFF" strokeWidth={3} />}</View>
                                    <Text style={s.dayLetter}>{letterOf(d.day)}</Text>
                                </View>
                            ))}
                        </View>
                    )}
                    <Text style={s.note}>{streakMilestone ? `${streakMilestone} days in a row. That is a real habit now.` : extended ? 'Come back tomorrow to keep it going.' : 'Already counted today. Come back tomorrow to keep it going.'}</Text>
                </Card>

                {chase && (
                    <Card n={unlocked.length + (levelUp ? 1 : 0) + 2}>
                        <View style={s.head}><Text style={s.eyebrow}>NEXT BADGE</Text><Text style={s.headRight}>{chase.have} / {chase.need}</Text></View>
                        <Text style={s.cardTitle}>{TIER_EMOJI[chase.badge.tier]}  {chase.badge.name}</Text>
                        <GrowBar from={chase.from} to={chase.to} color="#16A34A" delay={900} />
                        <Text style={s.note}>{chase.badge.description} Worth +{chase.badge.xp} XP.</Text>
                    </Card>
                )}

                {learned.length > 0 && (
                    <Card n={unlocked.length + (levelUp ? 1 : 0) + 3}>
                        <View style={s.row}><Brain size={18} color={colors.blue} /><Text style={s.eyebrow}>MONEYWISE IS LEARNING</Text></View>
                        {learned.slice(0, 3).map((l) => <Text key={l.who} style={s.body}>Next time with <Text style={s.bold}>{l.who}</Text> we will suggest <Text style={s.bold}>{l.label}</Text>.</Text>)}
                        <Text style={s.note}>Every one you confirm makes the next one quicker.</Text>
                    </Card>
                )}

                {(inflow > 0 || outflow > 0) && (
                    <Card n={unlocked.length + (levelUp ? 1 : 0) + 4}>
                        <Text style={s.eyebrow}>YOU JUST FILED</Text>
                        <View style={s.stats}>
                            {inflow > 0 && <View style={s.stat}><Text style={[s.statValue, { color: '#16A34A' }]}>{formatKwacha(inflow)}</Text><Text style={s.note}>coming in</Text></View>}
                            {outflow > 0 && <View style={s.stat}><Text style={s.statValue}>{formatKwacha(outflow)}</Text><Text style={s.note}>going out</Text></View>}
                        </View>
                        <Text style={s.note}>Your budgets and reports now include these.</Text>
                    </Card>
                )}
            </ScrollView>
            <View style={[s.footer, { paddingBottom: Math.max(insets.bottom, 12) }]}>
                <Pressable onPress={onDone} style={({ pressed }) => [s.done, pressed && { opacity: 0.85 }]} accessibilityRole="button"><Text style={s.doneText}>Done</Text></Pressable>
            </View>
        </View>
    );
}

const s = StyleSheet.create({
    page: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 24, gap: 14 },
    hero: { alignItems: 'center', paddingVertical: 18, gap: 4 },
    heroEmoji: { fontSize: 44 },
    heroTitle: { fontFamily: fonts.bodyBold, fontSize: 17, color: colors.text, marginTop: 4 },
    pointsRow: { flexDirection: 'row', alignItems: 'flex-start', marginTop: 6 },
    plus: { fontFamily: fonts.display, fontSize: 28, color: '#16A34A', marginTop: 10, marginRight: 2 },
    points: { fontFamily: fonts.display, fontSize: 64, lineHeight: 72, color: '#16A34A' },
    pointsLabel: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text, letterSpacing: 0.2 },
    sub: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, marginTop: 6, textAlign: 'center' },
    card: { backgroundColor: colors.surface, borderRadius: 18, borderWidth: 1, borderColor: colors.border, padding: 16, gap: 10 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    eyebrow: { fontFamily: fonts.bodyBold, fontSize: 10, letterSpacing: 0.8, color: colors.textMuted },
    headRight: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text },
    cardTitle: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.text },
    note: { fontFamily: fonts.body, fontSize: 12, lineHeight: 17, color: colors.textMuted },
    body: { fontFamily: fonts.body, fontSize: 13, lineHeight: 19, color: colors.text },
    bold: { fontFamily: fonts.bodyBold },
    bigEmoji: { fontSize: 32 },
    track: { height: 8, borderRadius: 4, backgroundColor: '#E5E7EB', overflow: 'hidden' },
    fill: { height: 8, borderRadius: 4 },
    pill: { backgroundColor: '#FFF1E6', borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 },
    pillText: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#C2410C' },
    week: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 },
    dayCol: { alignItems: 'center', gap: 6 },
    dot: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#F1F3F4', alignItems: 'center', justifyContent: 'center' },
    dotDone: { backgroundColor: '#F97316' },
    dotToday: { borderWidth: 2, borderColor: '#F97316' },
    dayLetter: { fontFamily: fonts.bodyMedium, fontSize: 11, color: colors.textFaint },
    stats: { flexDirection: 'row', gap: 28 },
    stat: { gap: 2 },
    statValue: { fontFamily: fonts.display, fontSize: 22, color: colors.text },
    footer: { paddingHorizontal: 20, paddingTop: 12, backgroundColor: '#FFFFFF', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderStrong },
    done: { height: 51, borderRadius: radius.pill, backgroundColor: '#0047B3', alignItems: 'center', justifyContent: 'center' },
    doneText: { fontFamily: fonts.bodyBold, fontSize: 16, color: '#FFFFFF' },
});
