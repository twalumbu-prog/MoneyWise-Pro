import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Pressable, StyleSheet, LayoutChangeEvent } from 'react-native';
import Animated, {
    type SharedValue,
    Easing, cancelAnimation, interpolate, interpolateColor, runOnJS, scrollTo, useAnimatedRef, useAnimatedScrollHandler, useAnimatedStyle, useDerivedValue, useSharedValue, withTiming,
} from 'react-native-reanimated';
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
import { GetStartedSlide, startCard, useGetStarted } from './insights/GetStartedSlide';
import { SavingsSlide } from './insights/SavingsSlide';
import { UpcomingSlide } from './insights/UpcomingSlide';
import { InvestmentsSlide, INVESTMENTS_KEY } from './insights/InvestmentsSlide';
import { ToDoSlide, useToDo, type ToDoTask } from './insights/ToDoSlide';
import { LeaderboardSlide } from './insights/ProgressSlides';
import { SlideActiveContext } from './insights/shared';
import { walkthroughUi } from '../../lib/walkthroughUi';
import { colors, navyGradient } from '../../theme/tokens';

/** How long each slide stays before the card moves on by itself. */
const AUTO_ADVANCE_MS = 6500;
/**
 * The "push" page transition (Animate UI): the new slide pushes the old one out. It runs on Animate UI's ease-out curve, and always
 * pushes forward — from the last slide it carries on into a copy of the first rather than rewinding through all of them.
 */
const PUSH_MS = 750;
// Eases in as well as out, so a card sets off gently instead of jumping.
const PUSH_EASING = Easing.bezier(0.45, 0, 0.2, 1);

type Route = '/reporting' | '/inbox' | '/inbox?mode=inflows' | '/savings' | '/schedules' | '/apps/invest' | '/progress?tab=leaderboard' | ToDoTask['href'];

/**
 * The Home information card. Each slide is a whole face of the card, so a swipe carries the title and all with it: To do → Calendar →
 * Financial Overview → Leaderboard → Savings → Investments. A section not started yet takes over the card in navy, inviting the
 * person to start it; while money in or spending is still to do, those cards lead. Business accounts
 * have no Leaderboard or Savings, and get Inbox and Orders slides: before Calendar when something is waiting.
 * The card keeps the height of its tallest slide, so nothing below it jumps. It moves on by itself every few seconds, and stops
 * for good the moment the person swipes — until they leave Home and come back (or sign out and in again).
 */
/** One page of the carousel. It dims and settles back as it leaves the middle, and comes up to full as it arrives. */
function SlidePage({ index, width, offset, inert, children }: { index: number; width: number; offset: SharedValue<number>; inert?: boolean; children: React.ReactNode }) {
    const style = useAnimatedStyle(() => {
        const away = Math.min(1, Math.abs(offset.value / width - index));
        return { opacity: 1 - away, transform: [{ scale: 1 - 0.05 * away }] };
    });
    return <Animated.View style={[{ width }, style]} pointerEvents={inert ? 'none' : 'auto'}>{children}</Animated.View>;
}

/** One dot. It widens as its page comes in, and turns light over a navy page, following the finger. */
function Dot({ index, count, width, offset, dark }: { index: number; count: number; width: number; offset: SharedValue<number>; dark: boolean[] }) {
    const style = useAnimatedStyle(() => {
        const page = width ? offset.value / width : 0;
        const from = Math.max(0, Math.floor(page));
        // Past the last page is the copy of the first.
        const navy = interpolate(page - from, [0, 1], [dark[from % count] ? 1 : 0, dark[(from + 1) % count] ? 1 : 0], 'clamp');
        const near = 1 - Math.min(1, Math.abs(page - index), Math.abs(page - count - index));
        return {
            width: 5 + 9 * near,
            backgroundColor: interpolateColor(navy, [0, 1], [interpolateColor(near, [0, 1], [colors.borderStrong, '#404040']), interpolateColor(near, [0, 1], ['rgba(255,255,255,0.35)', '#FFFFFF'])]),
        };
    }, [index, count, width, dark]);
    return <Animated.View style={[styles.dot, style]} />;
}

export const HomeInsightsCard: React.FC = () => {
    const router = useRouter();
    const { organizationId } = useAuth();
    const { isPersonal } = usePersonalAccount();
    const scroll = useAnimatedRef<Animated.ScrollView>();
    // Shared with the UI thread: the scroll offset, the animated target, and the slide width.
    const offset = useSharedValue(0);
    const driver = useSharedValue(0);
    const driving = useSharedValue(false);
    const widthSV = useSharedValue(0);
    const lastIndex = useSharedValue(0);
    const activeRef = useRef(0);
    const [width, setWidth] = useState(0);
    const [active, setActive] = useState(0);
    const [focused, setFocused] = useState(true);
    const [stopped, setStopped] = useState(false);

    // Coming back to Home (from another tab or page) lets the card move by itself again; leaving it pauses it.
    useFocusEffect(useCallback(() => { setFocused(true); setStopped(false); return () => setFocused(false); }, []));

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
            return { key: `start-${k}`, title: card.section, route: card.route as Route | null, dark: true, node: <GetStartedSlide card={k} art={card} full /> };
        });
        const todo = { key: 'todo', title: 'Needs your Attention', route: firstTask as Route, node: <ToDoSlide /> };
        const bills = startCard('calendar', isPersonal);
        const list: { key: string; title: string; route: Route | null; dark?: boolean; node: React.ReactNode }[] = [
            ...(starting ? promos : []),
            ...(hasToDo ? [todo] : []),
            ...(!isPersonal && inboxWaiting ? [inbox] : []),
            ...(!isPersonal && hasOrders ? [orders] : []),
            // Coming up leads whenever nothing needs attention, so it is the card Home opens on (and returns to).
            noBills
                ? { key: 'upcoming', title: 'Calendar', route: '/schedules', dark: true, node: <GetStartedSlide card="calendar" art={bills} full /> }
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
    const looping = count > 1;
    const dark = useMemo(() => slides.map((s) => !!s.dark), [slides]);
    // With many slides only a window of dots shows, moving with the current one, so the row never runs past the card.
    const dotsFrom = Math.max(0, Math.min(active - Math.floor(MAX_DOTS / 2), count - MAX_DOTS));

    // The animated scroll: while `driving`, the scroll position follows the eased value.
    useDerivedValue(() => { if (driving.value) scrollTo(scroll, driver.value, 0, false); });

    /** Back to the real first slide, silently, once the copy of it has been pushed into view. */
    const settleOnFirst = useCallback(() => {
        scroll.current?.scrollTo({ x: 0, y: 0, animated: false });
        offset.value = 0; lastIndex.value = 0;
        activeRef.current = 0; setActive(0);
    }, [scroll, offset, lastIndex]);

    const finishedPush = useCallback((i: number) => { if (i >= count) settleOnFirst(); }, [count, settleOnFirst]);

    /** Push to slide `i` (`count` means the copy of the first). Direction follows from where we are. */
    const goTo = useCallback((i: number, animated = true) => {
        const logical = i >= count ? 0 : i;
        activeRef.current = logical;
        setActive(logical);
        if (!animated || width === 0) { scroll.current?.scrollTo({ x: i * width, y: 0, animated: false }); offset.value = i * width; return; }
        cancelAnimation(driver);
        driver.value = offset.value;
        driving.value = true;
        driver.value = withTiming(i * width, { duration: PUSH_MS, easing: PUSH_EASING }, (done) => {
            driving.value = false;
            if (done) runOnJS(finishedPush)(i);
        });
    }, [width, count, scroll, offset, driver, driving, finishedPush]);

    useEffect(() => {
        if (!focused || stopped || width === 0 || count < 2) return;
        const timer = setInterval(() => goTo(activeRef.current + 1), AUTO_ADVANCE_MS);
        return () => clearInterval(timer);
    }, [focused, stopped, width, count, goTo]);

    // If a slide disappears (e.g. the investments one), never point past the end.
    useEffect(() => { if (active > count - 1) goTo(count - 1, false); }, [active, count, goTo]);

    const showIndex = useCallback((i: number) => { const logical = i >= count ? 0 : i; if (logical !== activeRef.current) { activeRef.current = logical; setActive(logical); } }, [count]);
    const stopForGood = useCallback(() => setStopped(true), []);

    const onScroll = useAnimatedScrollHandler({
        onScroll: (e) => {
            offset.value = e.contentOffset.x;
            if (widthSV.value === 0) return;
            const i = Math.max(0, Math.round(e.contentOffset.x / widthSV.value));
            if (i !== lastIndex.value) { lastIndex.value = i; runOnJS(showIndex)(i); }
        },
        // The person took over: stop any push in progress, and the card stops moving by itself.
        onBeginDrag: () => { cancelAnimation(driver); driving.value = false; runOnJS(stopForGood)(); },
        // A swipe that landed on the copy of the first slide: carry on from the real one.
        onMomentumEnd: (e) => {
            if (widthSV.value > 0 && Math.round(e.contentOffset.x / widthSV.value) >= count) runOnJS(settleOnFirst)();
        },
    }, [count, showIndex, settleOnFirst, stopForGood]);

    /** A whole face of the card, title row and slide: navy from edge to edge for a section not started yet, white otherwise. */
    const face = (s: (typeof slides)[number]) => {
        const Face = (s.dark ? LinearGradient : View) as React.ComponentType<any>;
        return (
            <Face {...(s.dark ? navyGradient : {})} style={styles.face}>
                <HomeCardHead title={s.title} light={s.dark} actionLabel="See more" onAction={() => (s.route ? router.navigate(s.route as any) : walkthroughUi.openList())} />
                {s.node}
            </Face>
        );
    };

    return (
        <View style={styles.card}>
            {/* The clip is a view of its own: on the card itself it would cut off the shadow. */}
            <View style={styles.clip} onLayout={(e: LayoutChangeEvent) => { const w = Math.round(e.nativeEvent.layout.width); setWidth(w); widthSV.value = w; }}>
                {width > 0 && (
                    <Animated.ScrollView
                        ref={scroll}
                        horizontal
                        pagingEnabled
                        showsHorizontalScrollIndicator={false}
                        scrollEventThrottle={16}
                        onScroll={onScroll}
                        nestedScrollEnabled
                        bounces={false}
                    >
                        {/* Every slide stretches to the tallest one, so the card keeps one height whichever slide is showing. */}
                        {slides.map((s, i) => <SlidePage key={s.key} index={i} width={width} offset={offset}><SlideActiveContext.Provider value={focused && i === active}>{face(s)}</SlideActiveContext.Provider></SlidePage>)}
                        {looping && <SlidePage key="loop" index={count} width={width} offset={offset} inert><SlideActiveContext.Provider value={false}>{face(slides[0])}</SlideActiveContext.Provider></SlidePage>}
                    </Animated.ScrollView>
                )}

                <View style={styles.dots} accessibilityRole="tablist" pointerEvents="box-none">
                    {slides.map((s, i) => i < dotsFrom || i >= dotsFrom + MAX_DOTS ? null : (
                        <Pressable key={s.key} hitSlop={8} onPress={() => { setStopped(true); goTo(i); }} accessibilityRole="tab" accessibilityLabel={s.title} accessibilityState={{ selected: i === active }}>
                            <Dot index={i} count={count} width={width} offset={offset} dark={dark} />
                        </Pressable>
                    ))}
                </View>
            </View>
        </View>
    );
};

const MAX_DOTS = 7;

const styles = StyleSheet.create({
    card: { borderRadius: 24, backgroundColor: '#FFFFFF', ...cardShadow },
    clip: { borderRadius: 24, overflow: 'hidden' },
    // Each face has the other Home cards' edges, and leaves room at the foot for the dots.
    face: { flex: 1, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 39 },
    // Over the pages, so a navy one runs all the way to the foot of the card.
    dots: { position: 'absolute', left: 0, right: 0, bottom: 17, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 5 },
    dot: { height: 5, borderRadius: 2.5 },
});
