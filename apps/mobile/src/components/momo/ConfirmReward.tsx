import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, ActivityIndicator, Animated, Easing, type LayoutChangeEvent } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { engagementService } from 'core';
import type { ActivityResult, ProgressView } from 'core';
import { ConfettiOverlay } from '../onboarding/ConfettiOverlay';
import { SuccessMark } from '../payments/SuccessMark';
import { cardShadow } from '../home/HomeCard';
import { StackBar, useCountUp } from './rewardParts';
import { RewardImpact } from './RewardImpact';
import { RewardLeaderboard, type Boards } from './RewardLeaderboard';
import { hapticSuccess } from '../../lib/haptics';
import { colors, fonts, radius } from '../../theme/tokens';

/** Discipline points: 10 for every good thing done with your money (an action the streak already counts). Not money, not XP. */
export const POINTS_PER_ACTION = 10;
const WEEK_STEP = 100; // a milestone every 100 points
const SLIDES = ['What changed', 'Leaderboard'];

/** The "money sent" tick: it fades in and draws itself (no bounce). */
function DoneTick() {
    const reduced = useReducedMotion();
    const show = useRef(new Animated.Value(reduced ? 1 : 0)).current;
    const draw = useRef(new Animated.Value(reduced ? 1 : 0)).current;
    useEffect(() => {
        if (reduced) return;
        Animated.timing(show, { toValue: 1, duration: 200, useNativeDriver: true }).start();
        Animated.sequence([
            Animated.delay(150),
            Animated.timing(draw, { toValue: 1, duration: 400, easing: Easing.bezier(0, 0, 0.58, 1), useNativeDriver: false }),
        ]).start();
    }, [reduced, show, draw]);
    return <Animated.View style={{ opacity: show }}><SuccessMark draw={draw} size={56} /></Animated.View>;
}

/**
 * What you get for finishing, on one screen: the tick, this week's points (what this sitting added in its own colour), then
 * a card you swipe, like the one on Home: what the sitting did to each category, and where it leaves you on the leaderboard,
 * with a reminder for friends who still have transactions to classify.
 */
export function ConfirmReward({ confirmed, left, before, after, results, learned, done, beforeBoards, onDone }: {
    confirmed: number;
    /** Still waiting after this session. */
    left: number;
    before: ProgressView | null;
    after: ProgressView | null;
    results: ActivityResult[];
    learned: { who: string; label: string }[];
    /** What was classified: captured messages, or booked entries. */
    done: { captureIds?: string[]; entryIds?: string[] };
    /** The leaderboard as it stood before this sitting. */
    beforeBoards: Boards | null;
    onDone: () => void;
}) {
    const insets = useSafeAreaInsets();
    const gained = confirmed * POINTS_PER_ACTION;
    const impact = useQuery({ queryKey: ['classify-impact', done], queryFn: () => engagementService.classifyImpact(done), staleTime: Infinity, gcTime: 0, retry: 1 });

    // This week's points: what was there already, and what this sitting added.
    const weekBefore = (before?.recap.actions ?? Math.max(0, (after?.recap.actions ?? confirmed) - confirmed)) * POINTS_PER_ACTION;
    const weekAfter = after ? Math.max(weekBefore, after.recap.actions * POINTS_PER_ACTION) : weekBefore + gained;
    const added = weekAfter - weekBefore;
    const milestone = (Math.floor(weekAfter / WEEK_STEP) + 1) * WEEK_STEP;
    const crossed = Math.floor(weekBefore / WEEK_STEP) < Math.floor(weekAfter / WEEK_STEP);
    const weekShown = Math.round(useCountUp(weekBefore, weekAfter, 500, 1100));

    // A badge or a level earned just now gets one line under the title.
    const unlocked = useMemo(() => {
        const seen = new Set<string>();
        return results.flatMap((r) => r.newlyEarned ?? []).filter((b) => (seen.has(b.id) ? false : (seen.add(b.id), true)));
    }, [results]);
    const levelUp = results.some((r) => r.levelUp);
    const level = after?.level.level ?? results[results.length - 1]?.level;
    const earned = [
        unlocked.length ? `🏅 ${unlocked[0].name}${unlocked.length > 1 ? ` +${unlocked.length - 1} more` : ''}` : null,
        levelUp && level !== undefined ? `⭐ Level ${level}` : null,
    ].filter(Boolean).join('  ·  ');

    const celebrate = unlocked.length > 0 || levelUp || crossed || (left === 0 && confirmed >= 5);
    useEffect(() => { hapticSuccess(); }, []);

    const pager = useRef<ScrollView>(null);
    const [width, setWidth] = useState(0);
    const [slide, setSlide] = useState(0);
    const goTo = (i: number) => { setSlide(i); pager.current?.scrollTo({ x: i * width, animated: true }); };
    const other = slide === 0 ? 1 : 0;
    const teach = learned[0];

    return (
        <View style={{ flex: 1 }}>
            {celebrate && <View pointerEvents="none" style={StyleSheet.absoluteFill}><ConfettiOverlay /></View>}
            <View style={s.page}>
                <View style={s.hero}>
                    <DoneTick />
                    <Text style={s.heroTitle}>{left === 0 ? 'All caught up' : 'Nice work'}</Text>
                    <Text style={s.sub}>{confirmed} transaction{confirmed === 1 ? '' : 's'} confirmed{left > 0 ? `, ${left} still waiting` : ''}</Text>
                    {!!earned && <Text style={s.earned} numberOfLines={1}>{earned}</Text>}
                </View>

                <View style={s.card}>
                    <View style={s.head}><Text style={s.eyebrow}>POINTS THIS WEEK</Text><Text style={s.headRight}>{weekShown} points</Text></View>
                    <StackBar base={weekBefore / milestone} added={added / milestone} baseColor="#1F2433" addedColor="#16A34A" delay={500} />
                    <View style={s.legend}>
                        <View style={s.key}><View style={[s.swatch, { backgroundColor: '#1F2433' }]} /><Text style={s.note}>{weekBefore} already</Text></View>
                        <View style={s.key}><View style={[s.swatch, { backgroundColor: '#16A34A' }]} /><Text style={[s.note, s.addedNote]}>+{added} just now</Text></View>
                    </View>
                </View>

                <View style={[s.card, s.swipeCard]}>
                    <View style={s.head}>
                        <Text style={s.cardTitle}>{SLIDES[slide]}</Text>
                        <Pressable onPress={() => goTo(other)} hitSlop={10} accessibilityRole="button"><Text style={s.link}>{SLIDES[other]}</Text></Pressable>
                    </View>
                    <View style={{ flex: 1 }} onLayout={(e: LayoutChangeEvent) => setWidth(Math.round(e.nativeEvent.layout.width))}>
                        {width > 0 && (
                            <ScrollView ref={pager} horizontal pagingEnabled showsHorizontalScrollIndicator={false} bounces={false} scrollEventThrottle={16}
                                onScroll={(e) => { const i = Math.round(e.nativeEvent.contentOffset.x / width); if (i !== slide && i >= 0 && i < SLIDES.length) setSlide(i); }}>
                                {/* Each slide scrolls by itself only if a small phone or a long list needs it. */}
                                <ScrollView style={{ width }} contentContainerStyle={s.slide} showsVerticalScrollIndicator={false} nestedScrollEnabled>
                                    {impact.data ? <RewardImpact impact={impact.data} />
                                        : impact.isError ? <Text style={s.note}>Couldn’t load the changes. They are in Reporting.</Text>
                                        : <ActivityIndicator color={colors.blue} style={{ marginTop: 24 }} />}
                                    {!!teach && <Text style={s.note}>Next time with <Text style={s.bold}>{teach.who}</Text> we will suggest <Text style={s.bold}>{teach.label}</Text>.</Text>}
                                </ScrollView>
                                <ScrollView style={{ width }} contentContainerStyle={s.slide} showsVerticalScrollIndicator={false} nestedScrollEnabled>
                                    <RewardLeaderboard before={beforeBoards} allClassified={impact.data?.stillWaiting === 0 && left === 0} active={slide === 1} />
                                </ScrollView>
                            </ScrollView>
                        )}
                    </View>
                    <View style={s.dots} accessibilityRole="tablist">
                        {SLIDES.map((name, i) => (
                            <Pressable key={name} hitSlop={8} onPress={() => goTo(i)} accessibilityRole="tab" accessibilityLabel={name} accessibilityState={{ selected: i === slide }}>
                                <View style={[s.dot, i === slide && s.dotActive]} />
                            </Pressable>
                        ))}
                    </View>
                </View>
            </View>
            <View style={[s.footer, { paddingBottom: Math.max(insets.bottom, 12) }]}>
                <Pressable onPress={onDone} style={({ pressed }) => [s.done, pressed && { opacity: 0.85 }]} accessibilityRole="button"><Text style={s.doneText}>Done</Text></Pressable>
            </View>
        </View>
    );
}

const s = StyleSheet.create({
    page: { flex: 1, paddingHorizontal: 20, paddingBottom: 12, gap: 12 },
    hero: { alignItems: 'center', paddingBottom: 2, gap: 3 },
    heroTitle: { fontFamily: fonts.bodyBold, fontSize: 18, color: colors.text, marginTop: 6 },
    sub: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, textAlign: 'center' },
    earned: { fontFamily: fonts.bodyBold, fontSize: 12.5, color: colors.text, marginTop: 2 },
    card: { backgroundColor: '#FFFFFF', borderRadius: 20, borderWidth: 1, borderColor: '#E5E7EB', padding: 14, gap: 8, ...cardShadow },
    swipeCard: { flex: 1 },
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    eyebrow: { fontFamily: fonts.bodyBold, fontSize: 10, letterSpacing: 0.8, color: colors.textMuted },
    headRight: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text },
    cardTitle: { fontFamily: fonts.bodyBold, fontSize: 16, color: '#000000' },
    link: { fontFamily: fonts.bodyBold, fontSize: 12.5, color: '#000000' },
    slide: { paddingHorizontal: 2, paddingTop: 4, paddingBottom: 4, gap: 10 },
    note: { fontFamily: fonts.body, fontSize: 12, lineHeight: 17, color: colors.textMuted },
    bold: { fontFamily: fonts.bodyBold },
    legend: { flexDirection: 'row', gap: 18 },
    key: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    swatch: { width: 8, height: 8, borderRadius: 4 },
    addedNote: { fontFamily: fonts.bodyBold, color: '#16A34A' },
    dots: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 5, paddingTop: 2 },
    dot: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: colors.borderStrong },
    dotActive: { backgroundColor: '#404040', width: 14 },
    footer: { paddingHorizontal: 20, paddingTop: 12, backgroundColor: '#FFFFFF', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderStrong },
    done: { height: 51, borderRadius: radius.pill, backgroundColor: '#0047B3', alignItems: 'center', justifyContent: 'center' },
    doneText: { fontFamily: fonts.bodyBold, fontSize: 16, color: '#FFFFFF' },
});
