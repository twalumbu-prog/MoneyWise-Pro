import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Pressable, StyleSheet, LayoutChangeEvent } from 'react-native';
import Animated, { type SharedValue, interpolateColor, runOnJS, useAnimatedRef, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useRouter, useFocusEffect } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useQuery } from '@tanstack/react-query';
import { investmentService, scheduleService, type ScheduledItem } from 'core';
import { useAuth } from '../../context/AuthContext';
import { usePersonalAccount } from '../../hooks/usePersonalAccount';
import { HomeCardHead, cardShadow } from './HomeCard';
import { OverviewSlide } from './insights/OverviewSlide';
import { InboxSlide, useInboxAttention } from './insights/InboxSlide';
import { OrdersSlide, useCustomerOrders } from './insights/OrdersSlide';
import { GetStartedSlide, START_TONE, TONES, startCard, useGetStarted, type Tone } from './insights/GetStartedSlide';
import { SavingsSlide } from './insights/SavingsSlide';
import { UpcomingSlide } from './insights/UpcomingSlide';
import { InvestmentsSlide, INVESTMENTS_KEY } from './insights/InvestmentsSlide';
import { ToDoSlide, useToDo, type ToDoTask } from './insights/ToDoSlide';
import { LeaderboardSlide } from './insights/ProgressSlides';
import { SlideActiveContext } from './insights/shared';
import { TourTarget } from '../walkthrough/TourTarget';
import { useTourReady } from '../../lib/tour';
import { cardBorder, navyGradient } from '../../theme/tokens';

/** Room between two cards, and how much narrower a card is than the page so the next one shows at the edge. */
const GAP = 12;
const PEEK = 16;
/** The Home page's side margin: the row runs past it to the edges of the screen, so cards slide in from the edge. */
const EDGE = 20;

type Route = '/reporting' | '/inbox' | '/inbox?mode=inflows' | '/savings' | '/schedules' | '/apps/invest' | '/progress?tab=leaderboard' | ToDoTask['href'];

/** One dot. It widens as its card comes in, following the finger. */
function Dot({ index, step, offset }: { index: number; step: number; offset: SharedValue<number> }) {
    const style = useAnimatedStyle(() => {
        const near = 1 - Math.min(1, Math.abs((step ? offset.value / step : 0) - index));
        return { width: 5 + 9 * near, backgroundColor: interpolateColor(near, [0, 1], ['#C9CED6', '#404040']) };
    }, [index, step]);
    return <Animated.View style={[styles.dot, style]} />;
}

/**
 * The Home information cards, side by side: To do → Calendar → Financial Overview → Leaderboard → Savings → Investments. They move only
 * when the person swipes (or taps a dot), and the next card shows at the edge so it is clear there is more. A section not started yet
 * has a coloured card (navy or peach) inviting the person to start it; while money in or spending is still to do, those lead.
 * Business accounts have no Leaderboard or Savings, and get Inbox and Orders cards: before Calendar when something is waiting.
 * Every card is as tall as the tallest one, so nothing below them jumps.
 */
export const HomeInsightsCard: React.FC = () => {
    const router = useRouter();
    const { organizationId } = useAuth();
    const { isPersonal } = usePersonalAccount();
    const scroll = useAnimatedRef<Animated.ScrollView>();
    const offset = useSharedValue(0);
    const lastIndex = useSharedValue(0);
    const [width, setWidth] = useState(0);
    const [active, setActive] = useState(0);
    const [focused, setFocused] = useState(true);

    // A card replays its entrance when Home comes back into view.
    useFocusEffect(useCallback(() => { setFocused(true); return () => setFocused(false); }, []));

    const { data: portfolio } = useQuery({ queryKey: [...INVESTMENTS_KEY, organizationId], queryFn: () => investmentService.getPortfolio(), enabled: !!organizationId, retry: false, staleTime: 60_000 });
    const hasInvestments = (portfolio?.holdings.length ?? 0) > 0;
    // Whether the calendar has anything in it yet (the same figures its slide reads).
    const { data: schedules, isSuccess: schedulesIn } = useQuery({ queryKey: ['schedules', organizationId, 'ALL'], queryFn: () => scheduleService.getAll('ALL'), enabled: !!organizationId });
    const noBills = schedulesIn && !(Array.isArray(schedules) ? schedules : []).some((i: ScheduledItem) => i.status === 'ACTIVE');
    // "See more" on To do opens the first task.
    const firstTask = useToDo().tasks[0]?.href ?? null;
    const hasToDo = firstTask !== null;
    const firstTaskKey = JSON.stringify(firstTask);

    // Business only: requisitions waiting on this person. With some waiting, Inbox sits up front; empty, it moves back.
    const inboxWaiting = useInboxAttention(!isPersonal).items.length > 0;

    const hasOrders = useCustomerOrders(!isPersonal).items.length > 0;

    const { pending, capture, hasSpending, hasSavings, onBoard } = useGetStarted(isPersonal);
    const pendingKey = [...pending, capture.href, capture.count, capture.off].join();

    const slides = useMemo(() => {
        // The essentials (money in, spending tracked) come before everything; the rest wait behind what's already in use.
        const starting = pending.includes('deposit') || pending.includes('track');
        const waiting = (k: string) => pending.includes(k as any);
        const orders = { key: 'orders', title: 'Orders', route: '/inbox?mode=inflows' as Route, node: <OrdersSlide /> };
        const inbox = { key: 'inbox', title: 'Inbox', route: '/inbox' as Route, node: <InboxSlide /> };
        const promos = pending.map((k) => {
            const card = startCard(k, isPersonal, capture);
            return { key: `start-${k}`, title: card.section, route: card.route as Route | null, tone: START_TONE[k], node: <GetStartedSlide card={k} art={card} full /> };
        });
        const todo = { key: 'todo', title: 'Needs your Attention', route: firstTask as Route, node: <ToDoSlide /> };
        const bills = startCard('calendar', isPersonal);
        const list: { key: string; title: string; route: Route | null; tone?: Tone; node: React.ReactNode }[] = [
            ...(starting ? promos : []),
            ...(hasToDo ? [todo] : []),
            ...(!isPersonal && inboxWaiting ? [inbox] : []),
            ...(!isPersonal && hasOrders ? [orders] : []),
            // Coming up leads whenever nothing needs attention, so it is the card Home opens on (and returns to).
            noBills
                ? { key: 'upcoming', title: 'Calendar', route: '/schedules', tone: START_TONE.calendar, node: <GetStartedSlide card="calendar" art={bills} full /> }
                : { key: 'upcoming', title: 'Calendar', route: '/schedules', node: <UpcomingSlide /> },
            // A section with nothing to show yet is left to its own card.
            ...(!waiting('track') ? [{ key: 'overview', title: 'Financial Overview', route: '/reporting' as Route, node: <OverviewSlide /> }] : []),
            ...(!isPersonal && !inboxWaiting && !starting ? [inbox] : []),
            ...(!isPersonal && !hasOrders && !waiting('getpaid') ? [orders] : []),
            // Personal only — business (Pro) accounts have no leaderboard or savings goals.
            ...(isPersonal && (onBoard || !waiting('board')) ? [{ key: 'leaderboard', title: 'Leaderboard', route: '/progress?tab=leaderboard' as Route, node: <LeaderboardSlide /> }] : []),
            ...(isPersonal && hasSavings ? [{ key: 'savings', title: 'Savings', route: '/savings' as Route, node: <SavingsSlide /> }] : []),
        ];
        if (hasInvestments && portfolio) list.push({ key: 'investments', title: 'Investments', route: '/apps/invest', node: <InvestmentsSlide holdings={portfolio.holdings} totals={portfolio.totals} /> });
        if (!starting) list.push(...promos);
        return list;
    }, [hasInvestments, portfolio, hasToDo, firstTaskKey, isPersonal, inboxWaiting, hasOrders, pendingKey, hasSpending, hasSavings, onBoard, noBills]); // eslint-disable-line react-hooks/exhaustive-deps

    const count = slides.length;
    // With one card there is nothing to peek at, so it takes the full width.
    const cardWidth = count > 1 ? width - PEEK : width;
    const step = cardWidth + GAP;
    // With many cards only a window of dots shows, moving with the current one, so the row never gets too long.
    const dotsFrom = Math.max(0, Math.min(active - Math.floor(MAX_DOTS / 2), count - MAX_DOTS));

    const goTo = useCallback((i: number, animated = true) => scroll.current?.scrollTo({ x: i * step, y: 0, animated }), [scroll, step]);

    useTourReady(['home-track'], () => { const i = slides.findIndex((s) => s.key === 'start-track'); if (i >= 0) goTo(i, false); });

    // If a card disappears (e.g. the investments one), never point past the end.
    useEffect(() => { if (active > count - 1) { setActive(count - 1); goTo(count - 1, false); } }, [active, count, goTo]);

    const onScroll = useAnimatedScrollHandler({
        onScroll: (e) => {
            offset.value = e.contentOffset.x;
            if (step <= GAP) return;
            const i = Math.min(count - 1, Math.max(0, Math.round(e.contentOffset.x / step)));
            if (i !== lastIndex.value) { lastIndex.value = i; runOnJS(setActive)(i); }
        },
    }, [count, step]);

    /** A whole card, title row and content: coloured from edge to edge for a section not started yet, white otherwise. */
    const face = (s: (typeof slides)[number]) => {
        const tone = s.tone ? TONES[s.tone] : null;
        const navy = s.tone === 'navy';
        const Face = (navy ? LinearGradient : View) as React.ComponentType<any>;
        // The walkthrough points at the card that opens what came in.
        const Card = (s.key === 'start-track' ? TourTarget : View) as React.ComponentType<any>;
        return (
            <Card {...(s.key === 'start-track' ? { id: 'home-track' } : {})} style={[styles.card, { width: cardWidth }, tone && { backgroundColor: tone.face }, s.tone === 'peach' && styles.flat]}>
                {/* The colour is a view of its own: clipping the card itself would cut off its shadow. */}
                <Face {...(navy ? navyGradient : {})} style={[styles.face, tone && { backgroundColor: tone.face, borderColor: 'transparent' }]}>
                    <HomeCardHead title={s.title} light={navy} actionLabel="See more" onAction={() => (s.route ? router.navigate(s.route as any) : router.push('/learn' as any))} />
                    {s.node}
                </Face>
            </Card>
        );
    };

    return (
        <View onLayout={(e: LayoutChangeEvent) => setWidth(Math.round(e.nativeEvent.layout.width))}>
            {width > 0 && (
                <Animated.ScrollView
                    ref={scroll}
                    horizontal
                    style={styles.strip}
                    contentContainerStyle={styles.cards}
                    snapToInterval={step}
                    decelerationRate="fast"
                    disableIntervalMomentum
                    showsHorizontalScrollIndicator={false}
                    scrollEventThrottle={16}
                    onScroll={onScroll}
                    scrollEnabled={count > 1}
                    nestedScrollEnabled
                >
                    {/* Every card stretches to the tallest one, so the row keeps one height whichever is showing. */}
                    {slides.map((s, i) => <SlideActiveContext.Provider key={s.key} value={focused && i === active}>{face(s)}</SlideActiveContext.Provider>)}
                </Animated.ScrollView>
            )}

            {count > 1 && <View style={styles.dots} accessibilityRole="tablist">
                {slides.map((s, i) => i < dotsFrom || i >= dotsFrom + MAX_DOTS ? null : (
                    <Pressable key={s.key} hitSlop={10} onPress={() => goTo(i)} accessibilityRole="tab" accessibilityLabel={s.title} accessibilityState={{ selected: i === active }}>
                        <Dot index={i} step={step} offset={offset} />
                    </Pressable>
                ))}
            </View>}
        </View>
    );
};

const MAX_DOTS = 7;

const styles = StyleSheet.create({
    // Out to both edges of the screen, with room above and below for the cards' shadows.
    strip: { marginHorizontal: -EDGE, marginVertical: -8, overflow: 'visible' },
    cards: { paddingHorizontal: EDGE, paddingVertical: 8, gap: GAP },
    card: { borderRadius: 24, backgroundColor: '#FFFFFF', ...cardShadow },
    // A shadow round a pale colour reads as a dirty edge.
    flat: { shadowOpacity: 0, elevation: 0 },
    face: { flex: 1, borderRadius: 24, borderWidth: 1, borderColor: cardBorder, overflow: 'hidden', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 20 },
    dots: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 5, marginTop: 12 },
    dot: { height: 5, borderRadius: 2.5 },
});
