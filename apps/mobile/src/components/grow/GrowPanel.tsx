import { TourTarget } from '../walkthrough/TourTarget';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    View, Text, StyleSheet, Pressable, ScrollView, ActivityIndicator, Alert, useWindowDimensions, Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import Svg, { Path, Defs, LinearGradient, Stop, Circle } from 'react-native-svg';
import { Settings, Target, CalendarCheck2, LineChart } from 'lucide-react-native';
import { monthLabelWithYear, monthsBetween, monthKeyOf } from 'core';
import type { GrowPlan, GrowStartKey } from 'core';
import { colors, fonts } from '../../theme/tokens';
import { useSystemTabBar } from '../../theme/platform';
import { usePersonalAccount } from '../../hooks/usePersonalAccount';
import { useTabBarSpace } from '../navigation/GlassTabBar';
import { useGrowPlan, useGrowState, useGrowChange, useGrowStart, type GrowSource, type GrowPeriod } from './useGrow';
import { GrowChart } from './GrowChart';
import { SlidingNumber } from '../SlidingNumber';
import { useSinceLastVisit, moved } from './useGrowSeen';
import { GrowMonthCards } from './GrowMonthCards';
import { Legend, formatK, GROW_COLORS } from './growUi';

/**
 * The Grow body (empty state, or the net-worth chart + month card). It has no header of its own, so it can sit
 * under the Home | Grow toggle (embedded) or under its own back bar on the /grow route.
 */
/** Edit / start over — shared by the Grow panel and the Home header (where the gear sits while Grow is showing). */
export function useGrowSettings() {
    const router = useRouter();
    const { plan, remove } = useGrowPlan();
    const openSettings = () => {
        Alert.alert('Grow plan', undefined, [
            { text: 'Edit targets', onPress: () => router.push('/grow/setup?edit=1') },
            {
                text: 'Start over', style: 'destructive',
                onPress: () => Alert.alert('Start over?', 'This removes your Grow plan. Your transactions and reports are not affected.', [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Remove plan', style: 'destructive', onPress: () => { void remove(); } },
                ]),
            },
            { text: 'Cancel', style: 'cancel' },
        ]);
    };
    return { hasPlan: !!plan, openSettings };
}

/**
 * The Grow body (empty state, or the net-worth chart + month card). It has no header of its own, so it can sit under
 * the Home | Grow toggle (`embedded`, where the host puts the settings gear in its own top bar) or under its own back
 * bar on the /grow route.
 */
export function GrowPanel({ embedded = false }: { embedded?: boolean }) {
    const insets = useSafeAreaInsets();
    const router = useRouter();
    const { plan, isLoading: planLoading } = useGrowPlan();
    const { openSettings } = useGrowSettings();
    // Home hides the tab bar while Grow shows, so the panel owns the bottom safe area itself.
    // The system tab bar (iOS 26) can't be hidden by Home's Grow tab, so leave room for it there.
    const systemBar = useSystemTabBar();
    const barSpace = useTabBarSpace();
    // Only under the Home tab is there a system bar to keep clear of.
    const bottomInset = Math.max(insets.bottom, 12, embedded && systemBar ? barSpace : 0);

    return (
        <View style={styles.root}>
            {planLoading ? (
                <View style={styles.center}><ActivityIndicator color={colors.blue} /></View>
            ) : plan ? (
                <>
                    <GrowDashboard plan={plan} bottomInset={bottomInset} />
                    {!embedded && (
                        <Pressable onPress={openSettings} hitSlop={12} accessibilityLabel="Grow plan settings" style={styles.gear}>
                            <Settings size={20} color="#52525B" />
                        </Pressable>
                    )}
                </>
            ) : (
                <GrowEmpty onSetup={() => router.push('/grow/setup')} bottomInset={bottomInset} />
            )}
        </View>
    );
}

/** Below this much room (above the tab bar) the layout tightens up. */
const COMPACT_BELOW = 540;
/** Lets the tab finish sliding in before the figures count. */
const COUNT_DELAY = 500;

/** Where the Start buttons lead. */
const START_ROUTES: Record<GrowStartKey, string> = { savings: '/savings?tab=GOAL', investment: '/apps/invest' };

/** Opens Savings or Invest, and reads the figures again on coming back so a button that has done its job goes. */
function useStartNavigation() {
    const router = useRouter();
    const qc = useQueryClient();
    const away = useRef(false);
    useFocusEffect(useCallback(() => {
        if (!away.current) return;
        away.current = false;
        void qc.invalidateQueries({ queryKey: ['grow-actuals'] });
        void qc.invalidateQueries({ queryKey: ['grow-gains'] });
        void qc.invalidateQueries({ queryKey: ['grow-since'] });
    }, [qc]));
    return useCallback((key: GrowStartKey) => {
        // A second tap while the page is still opening must not stack it twice.
        if (away.current) return;
        away.current = true;
        router.push(START_ROUTES[key] as any);
    }, [router]);
}

/** The net-worth chart and month cards for a plan. `source` reads someone else's shared numbers (a partner's Grow). */
export function GrowDashboard({ plan, bottomInset, source }: { plan: GrowPlan; bottomInset: number; source?: GrowSource }) {
    const { width } = useWindowDimensions();
    const { state, isLoading, isError, isFetching, refetch } = useGrowState(plan, source);
    const [selected, setSelected] = useState<number | null>(null);
    const [chartH, setChartH] = useState(0);
    // What moved lately, on the current month. A partner's shared Grow has no day-by-day figures.
    const [period, setPeriod] = useState<GrowPeriod>('day');
    const thisMonth = monthKeyOf(new Date());
    const nowActuals = state?.results.find((r) => r.plan.key === thisMonth)?.actuals ?? null;
    // Both periods are fetched up front, so switching between them slides straight to the other amounts.
    const wantsChange = !source && !!nowActuals && Platform.OS !== 'web';
    const dayChange = useGrowChange('day', nowActuals, wantsChange);
    const weekChange = useGrowChange('week', nowActuals, wantsChange);
    const change = period === 'day' ? dayChange : weekChange;

    // Nothing put away yet this month → a Start button. Never on someone else's shared numbers.
    const start = useGrowStart(plan, state?.monthToDate ?? null, !source);
    const openStart = useStartNavigation();

    // Figures that moved since the last visit count up from where they were.
    const before = useSinceLastVisit(nowActuals, !source && Platform.OS !== 'web');
    // Short screens (an iPhone SE, or any phone once the tab bar has taken its share) get a tighter layout.
    const [areaH, setAreaH] = useState(0);
    const compact = areaH > 0 && areaH - bottomInset < COMPACT_BELOW;

    // Land on the current month the first time the numbers arrive.
    const sel = selected ?? state?.currentIndex ?? 0;
    useEffect(() => {
        if (state && selected === null) setSelected(state.currentIndex);
    }, [state, selected]);

    const currentNetWorth = state?.currentNetWorth ?? 0;
    const monthsLeft = Math.max(0, monthsBetween(monthKeyOf(new Date()), plan.goalMonth));
    const goal = state?.projection.goal ?? 0;
    const goalText = goal - currentNetWorth <= 0
        ? `Goal ${formatK(goal)} reached`
        : `${formatK(goal)} by ${monthLabelWithYear(plan.goalMonth)} · ${monthsLeft === 0 ? 'final month' : `${monthsLeft} mo to go`}`;
    const heroFrom = before && moved(before.netWorth, currentNetWorth) ? before.netWorth : undefined;
    // Stable header, so the (memoised) chart doesn't re-render when unrelated dashboard state changes.
    const header = useMemo(() => (
        <View>
            <Text style={styles.heroLabel}>Current Net Worth</Text>
            <View style={styles.heroRow}>
                <SlidingNumber number={currentNetWorth} fromNumber={heroFrom} delay={COUNT_DELAY} prefix="K" style={[styles.heroValue, compact && styles.heroValueCompact]} />
                {isFetching && <ActivityIndicator size="small" color={colors.textFaint} />}
            </View>
            <Text style={styles.goalLine} numberOfLines={1}>{goalText}</Text>
        </View>
    ), [currentNetWorth, heroFrom, compact, isFetching, goalText]);

    // The chart is drawn with Skia, which the web preview doesn't load: say so instead of crashing the screen.
    if (Platform.OS === 'web') {
        return <View style={styles.center}><Text style={styles.loadingText}>The Grow chart shows in the app, not the web preview.</Text></View>;
    }

    if (isLoading || !state) {
        return (
            <View style={styles.center}>
                <ActivityIndicator color={colors.blue} />
                <Text style={styles.loadingText}>Reading your books…</Text>
            </View>
        );
    }

    return (
        <View style={{ flex: 1 }} onLayout={(e) => setAreaH(Math.round(e.nativeEvent.layout.height))}>
            {isError && (
                <Pressable onPress={() => refetch()} style={styles.offline}>
                    <Text style={styles.offlineText}>{source ? 'Couldn’t load their figures. Tap to retry.' : 'Offline — showing your plan only. Tap to retry.'}</Text>
                </Pressable>
            )}

            {/* Chart fills whatever height is left; the month sheet is flush with the bottom */}
            <View style={{ flex: 1, minHeight: compact ? 150 : 230 }} onLayout={(e) => setChartH(Math.round(e.nativeEvent.layout.height))}>
                {chartH > 0 && (
                    <GrowChart
                        width={width}
                        height={chartH}
                        projection={state.projection}
                        results={state.results}
                        baseline={state.baseline}
                        selected={sel}
                        onSelect={setSelected}
                        header={header}
                    />
                )}
            </View>

            <View style={{ marginVertical: compact ? 3 : 8 }}><Legend /></View>

            <GrowMonthCards
                width={width}
                bottomInset={bottomInset}
                compact={compact}
                before={before}
                recent={source ? undefined : { monthKey: thisMonth, period, onPeriod: setPeriod, change }}
                start={start.monthKey ? { monthKey: start.monthKey, savings: start.savings, investment: start.investment, onPress: openStart } : undefined}
                results={state.results}
                selected={sel}
                onSelect={setSelected}
            />
        </View>
    );
}

function GrowEmpty({ onSetup, bottomInset }: { onSetup: () => void; bottomInset: number }) {
    const { isPersonal } = usePersonalAccount();
    const steps = [
        { Icon: Target, title: 'Set four targets', body: `${isPersonal ? 'Income' : 'Sales'}, spending, saving and investing — daily, weekly or monthly.` },
        { Icon: LineChart, title: 'See your path', body: 'We plot where your net worth should be, month by month, up to your goal.' },
        { Icon: CalendarCheck2, title: 'Track every month', body: 'Your books fill in the actuals automatically. Ticks show what you hit.' },
    ];
    return (
        <ScrollView contentContainerStyle={[styles.empty, { paddingBottom: bottomInset + 32 }]}>
            <GrowIllustration />
            <Text style={styles.emptyTitle}>{isPersonal ? 'Grow your net worth' : 'Grow your business'}</Text>
            <Text style={styles.emptyBody}>
                {isPersonal ? 'Turn your money goals' : 'Turn your business targets'} into a clear path — and see at a glance whether you're on track.
            </Text>

            <TourTarget id="grow-start" style={{ alignSelf: 'stretch', marginTop: 28 }}><Pressable onPress={onSetup} style={({ pressed }) => [styles.setupBtn, pressed && { opacity: 0.85, transform: [{ scale: 0.98 }] }]} accessibilityRole="button">
                <Text style={styles.setupText}>Get started</Text>
            </Pressable></TourTarget>
            <Text style={styles.emptyHint}>Takes about a minute</Text>

            <View style={styles.steps}>
                {steps.map(({ Icon, title, body }) => (
                    <View key={title} style={styles.step}>
                        <View style={styles.stepIcon}><Icon size={18} color={colors.blue} /></View>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.stepTitle}>{title}</Text>
                            <Text style={styles.stepBody}>{body}</Text>
                        </View>
                    </View>
                ))}
            </View>
        </ScrollView>
    );
}

function GrowIllustration() {
    return (
        <Svg width={220} height={120} viewBox="0 0 220 120">
            <Defs>
                <LinearGradient id="emptyFill" x1="0" y1="0" x2="0" y2="1">
                    <Stop offset="0%" stopColor={GROW_COLORS.success} stopOpacity={0.28} />
                    <Stop offset="100%" stopColor={GROW_COLORS.success} stopOpacity={0} />
                </LinearGradient>
            </Defs>
            <Path d="M10 100 C 60 98, 120 90, 200 20" stroke={GROW_COLORS.plan} strokeWidth={2} strokeDasharray="6,6" fill="none" />
            <Path d="M10 100 C 40 96, 60 84, 80 82 S 120 74, 130 66 L130 116 L10 116 Z" fill="url(#emptyFill)" />
            <Path d="M10 100 C 40 96, 60 84, 80 82 S 120 74, 130 66" stroke={GROW_COLORS.success} strokeWidth={3} fill="none" strokeLinecap="round" />
            <Circle cx={130} cy={66} r={6} fill={GROW_COLORS.successBg} stroke={GROW_COLORS.success} strokeWidth={3} />
        </Svg>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: '#FFFFFF' },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
    loadingText: { fontFamily: fonts.body, color: colors.textMuted, fontSize: 13 },

    heroLabel: { fontFamily: fonts.body, fontSize: 14, color: '#000' },
    heroRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    heroValue: { fontFamily: fonts.display, fontSize: 32, color: '#000' },
    heroValueCompact: { fontSize: 27 },
    heroMeta: { gap: 8, marginTop: 6 },
    goalLine: { fontFamily: fonts.bodyMedium, fontSize: 11, color: colors.textMuted, marginTop: 1 },
    goalStrong: { fontFamily: fonts.bodyBold, color: colors.text },

    gear: { position: 'absolute', top: 2, right: 20 },
    offline: { marginHorizontal: 20, marginBottom: 4, paddingVertical: 6, paddingHorizontal: 12, borderRadius: 10, backgroundColor: '#FFF7ED' },
    offlineText: { fontFamily: fonts.bodyMedium, fontSize: 12.5, color: '#9A3412' },
    note: { marginHorizontal: 20, marginTop: 16, padding: 14, borderRadius: 14, backgroundColor: '#EFF6FF' },
    noteText: { fontFamily: fonts.body, fontSize: 12.5, color: '#1E3A8A', lineHeight: 18 },

    empty: { alignItems: 'center', paddingHorizontal: 20, paddingTop: 24 },
    emptyTitle: { fontFamily: fonts.display, fontSize: 24, color: '#000', marginTop: 18 },
    emptyBody: { fontFamily: fonts.body, fontSize: 15, color: colors.textMuted, textAlign: 'center', marginTop: 8, lineHeight: 21 },
    // Edge to edge, black.
    setupBtn: { alignSelf: 'stretch', alignItems: 'center', backgroundColor: '#000000', borderRadius: 999, paddingVertical: 16 },
    setupText: { fontFamily: fonts.bodyBold, fontSize: 16, color: '#FFF' },
    emptyHint: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint, marginTop: 10 },
    steps: { alignSelf: 'stretch', marginTop: 36, gap: 18 },
    step: { flexDirection: 'row', gap: 14, alignItems: 'flex-start' },
    stepIcon: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
    stepTitle: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    stepBody: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, marginTop: 2, lineHeight: 18 },
});
