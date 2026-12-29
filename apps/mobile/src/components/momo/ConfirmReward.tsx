import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, ActivityIndicator, Animated, Easing, type LayoutChangeEvent } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowRight } from 'lucide-react-native';
import { useQuery } from '@tanstack/react-query';
import { engagementService } from 'core';
import type { ActivityResult, DisciplineView, ProgressView } from 'core';
import { SuccessMark } from '../payments/SuccessMark';
import { cardShadow } from '../home/HomeCard';
import { StackBar, useCountUp } from './rewardParts';
import { RewardImpact } from './RewardImpact';
import { RewardLeaderboard, type Boards } from './RewardLeaderboard';
import { hapticSuccess } from '../../lib/haptics';
import { DISCIPLINE_QUERY_KEY } from '../../engagement/DisciplineCard';
import { monthMove, signed } from '../../engagement/monthMove';
import { colors, fonts, radius } from '../../theme/tokens';

const WEEK_STEP = 100; // a milestone every 100 points
const AUTO_ADVANCE_MS = 6500; // as the card on Home
const SLIDE_MS = 450; // long enough for the push onto the copy of the first slide to finish
// The same colours as the period bars on Reporting: the soft grey of the year, the purple of the week.
const POINTS_BEFORE = '#D9DCE5';
const POINTS_NEW = '#7657E8';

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
 * a card that slides by itself until you touch it, like the one on Home: what the sitting did to each category, what
 * MoneyWise learned from it, and where it leaves you on the leaderboard, with a reminder for friends who still have
 * transactions to classify.
 */
export function ConfirmReward({ confirmed, left, before, after, results, learned, done, beforeBoards, beforeMonth, settled, onDone }: {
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
    /** This month's score as it stood before this sitting. */
    beforeMonth: DisciplineView | null;
    /** The bookings are through: until then the changes and the leaderboard are not read. */
    settled: boolean;
    onDone: () => void;
}) {
    const insets = useSafeAreaInsets();
    // What the server says each one earned: the day has a limit, so later ones can earn less.
    const gained = results.reduce((t, r) => t + (r.points?.earned ?? 0), 0);
    const month = useQuery<DisciplineView>({ queryKey: DISCIPLINE_QUERY_KEY, queryFn: () => engagementService.discipline(), enabled: settled, staleTime: 0, refetchOnMount: 'always', retry: 1 });
    const move = month.isFetching || !settled ? null : monthMove(beforeMonth, month.data);
    const impact = useQuery({ queryKey: ['classify-impact', done], queryFn: () => engagementService.classifyImpact(done), enabled: settled, staleTime: Infinity, gcTime: 0, retry: 1 });

    // This week's points: what was there already, and what this sitting added.
    const weekBefore = before?.recap.points ?? Math.max(0, (after?.recap.points ?? 0) - gained);
    // Shown straight away from what was confirmed here; the server's total can only add to it (a figure must not drop).
    const weekAfter = Math.max(weekBefore + gained, after?.recap.points ?? 0);
    const added = weekAfter - weekBefore;
    const milestone = (Math.floor(weekAfter / WEEK_STEP) + 1) * WEEK_STEP;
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

    useEffect(() => { hapticSuccess(); }, []);

    const slides = ['What changed', ...(learned.length ? ['What we learned'] : []), 'Leaderboard'];
    const count = slides.length;
    const pager = useRef<ScrollView>(null);
    const [width, setWidth] = useState(0);
    const [slide, setSlide] = useState(0);
    const current = Math.min(slide, count - 1);
    const currentRef = useRef(current);
    currentRef.current = current;

    // Moves along by itself until the person touches the card. After the last slide it pushes on to a copy of the first,
    // then swaps to the real one unseen, so it always travels the same way.
    const reduced = useReducedMotion();
    const [touched, setTouched] = useState(false);
    const wrapping = useRef<ReturnType<typeof setTimeout> | null>(null);
    const goTo = (i: number) => {
        if (wrapping.current) { clearTimeout(wrapping.current); wrapping.current = null; }
        setSlide(i % count);
        pager.current?.scrollTo({ x: i * width, animated: true });
        if (i === count) wrapping.current = setTimeout(() => { wrapping.current = null; pager.current?.scrollTo({ x: 0, animated: false }); }, SLIDE_MS);
    };
    const ready = !!impact.data || impact.isError;
    useEffect(() => {
        if (reduced || touched || !ready || width === 0) return;
        const t = setInterval(() => goTo(currentRef.current + 1), AUTO_ADVANCE_MS);
        return () => clearInterval(t);
    }, [reduced, touched, ready, width, count]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => () => { if (wrapping.current) clearTimeout(wrapping.current); }, []);

    const changes = impact.data ? <RewardImpact impact={impact.data} />
        : impact.isError ? <Text style={s.note}>Couldn’t load the changes. They are in Reporting.</Text>
        : <ActivityIndicator color={colors.blue} style={{ marginTop: 24 }} />;
    const page = (name: string) => (
        name === 'What changed' ? changes
            : name === 'Leaderboard' ? <RewardLeaderboard before={beforeBoards} ready={settled} allClassified={impact.data?.stillWaiting === 0 && left === 0} active={slides[current] === 'Leaderboard'} />
            : (
                <View style={{ gap: 10 }}>
                    <Text style={s.note}>Next time you will get these suggestions:</Text>
                    {learned.map((l) => (
                        <View key={l.who} style={s.lesson}>
                            <Text style={s.lessonWho} numberOfLines={1}>{l.who}</Text>
                            <ArrowRight size={14} color={colors.textFaint} />
                            <Text style={s.lessonLabel} numberOfLines={1}>{l.label}</Text>
                        </View>
                    ))}
                </View>
            )
    );

    return (
        <View style={{ flex: 1 }}>
            <View style={s.page}>
                <View style={s.hero}>
                    <DoneTick />
                    <Text style={s.heroTitle}>{left === 0 ? 'All caught up' : 'Nice work'}</Text>
                    <Text style={s.sub}>{confirmed} transaction{confirmed === 1 ? '' : 's'} confirmed{left > 0 ? `, ${left} still waiting` : ''}</Text>
                    {!!earned && <Text style={s.earned} numberOfLines={1}>{earned}</Text>}
                </View>

                <View style={s.card}>
                    <View style={s.head}><Text style={s.eyebrow}>DISCIPLINE POINTS THIS WEEK</Text><Text style={s.headRight}>{weekShown} points</Text></View>
                    <StackBar base={weekBefore / milestone} added={added / milestone} baseColor={POINTS_BEFORE} addedColor={POINTS_NEW} trackColor="#F4F5F8" delay={500} />
                    <View style={s.legend}>
                        <View style={s.key}><View style={[s.swatch, { backgroundColor: POINTS_BEFORE }]} /><Text style={s.note}>{weekBefore} already</Text></View>
                        <View style={s.key}><View style={[s.swatch, { backgroundColor: POINTS_NEW }]} /><Text style={[s.note, s.addedNote]}>+{added} just now</Text></View>
                    </View>
                    {settled && confirmed > 0 && added === 0 && !!after?.rates.dayLimit && <Text style={s.note}>You’ve had today’s points for this. Confirming still keeps your month on track.</Text>}
                    {!!move && (
                        <View style={s.move} accessible accessibilityLabel={`${move.month} score ${move.to} of ${move.max}`}>
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text style={s.moveTitle}>{move.month} score</Text>
                                <Text style={s.note} numberOfLines={2}>{move.parts.length ? move.parts.map((x) => `${x.label} ${signed(x.change)}`).join(' · ') : 'From your budgets, Grow plan and habits'}</Text>
                            </View>
                            <Text style={s.moveTo}>{move.from !== null && move.from !== move.to ? `${move.from} → ${move.to}` : move.to}<Text style={s.note}> of {move.max}</Text></Text>
                        </View>
                    )}
                </View>

                <View style={[s.card, s.swipeCard]} onTouchStart={() => setTouched(true)}>
                    <Text style={s.cardTitle}>{slides[current]}</Text>
                    <View style={{ flex: 1 }} onLayout={(e: LayoutChangeEvent) => setWidth(Math.round(e.nativeEvent.layout.width))}>
                        {width > 0 && (
                            <ScrollView ref={pager} horizontal pagingEnabled showsHorizontalScrollIndicator={false} bounces={false} scrollEventThrottle={16}
                                onScroll={(e) => { const i = Math.round(e.nativeEvent.contentOffset.x / width); if (i >= 0 && i < count && i !== current && !wrapping.current) setSlide(i); }}
                                onMomentumScrollEnd={(e) => { if (Math.round(e.nativeEvent.contentOffset.x / width) >= count) { pager.current?.scrollTo({ x: 0, animated: false }); setSlide(0); } }}>
                                {/* Each slide scrolls by itself only if a small phone or a long list needs it. */}
                                {slides.map((name) => (
                                    <ScrollView key={name} style={{ width }} contentContainerStyle={s.slide} showsVerticalScrollIndicator={false} nestedScrollEnabled>{page(name)}</ScrollView>
                                ))}
                                <View style={[{ width }, s.slide]} pointerEvents="none" accessibilityElementsHidden>{changes}</View>
                            </ScrollView>
                        )}
                    </View>
                    <View style={s.dots} accessibilityRole="tablist">
                        {slides.map((name, i) => (
                            <Pressable key={name} hitSlop={8} onPress={() => goTo(i)} accessibilityRole="tab" accessibilityLabel={name} accessibilityState={{ selected: i === current }}>
                                <View style={[s.dot, i === current && s.dotActive]} />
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
    slide: { paddingHorizontal: 2, paddingTop: 4, paddingBottom: 4, gap: 10 },
    note: { fontFamily: fonts.body, fontSize: 12, lineHeight: 17, color: colors.textMuted },
    lesson: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#F9FAFB', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 11 },
    lessonWho: { flex: 1, fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.text },
    lessonLabel: { maxWidth: '45%', fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text },
    move: { flexDirection: 'row', alignItems: 'center', gap: 12, borderTopWidth: 1, borderTopColor: '#E5E7EB', paddingTop: 10, marginTop: 2 },
    moveTitle: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#000000' },
    moveTo: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#000000' },
    legend: { flexDirection: 'row', gap: 18 },
    key: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    swatch: { width: 8, height: 8, borderRadius: 4 },
    addedNote: { fontFamily: fonts.bodyBold, color: POINTS_NEW },
    dots: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 5, paddingTop: 2 },
    dot: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: colors.borderStrong },
    dotActive: { backgroundColor: '#404040', width: 14 },
    footer: { paddingHorizontal: 20, paddingTop: 12, backgroundColor: '#FFFFFF', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderStrong },
    done: { height: 51, borderRadius: radius.pill, backgroundColor: '#0047B3', alignItems: 'center', justifyContent: 'center' },
    doneText: { fontFamily: fonts.bodyBold, fontSize: 16, color: '#FFFFFF' },
});
