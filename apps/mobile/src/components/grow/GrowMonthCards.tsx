import { useEffect, useRef } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView } from 'react-native';
import Animated from 'react-native-reanimated';
import { AnimatedSegmented, useTabShift } from '../AnimatedTabs';
import { ChevronRight, Triangle } from 'lucide-react-native';
import { SlidingNumber } from '../SlidingNumber';
import { moved } from './useGrowSeen';
import { monthName, GROW_TARGET_KEYS, isGrowStartKey } from 'core';
import type { GrowMonthActuals, GrowMonthResult, GrowTargetKey, GrowStartKey } from 'core';
import { colors, fonts } from '../../theme/tokens';
import { hapticTick } from '../../lib/haptics';
import { GROW_COLORS, MonthStatusPill, TargetStatusIcon, useTargetMeta, formatK, compactK } from './growUi';
import type { GrowPeriod } from './useGrow';

/** What moved recently in one month (the current one). */
export interface GrowRecent {
    monthKey: string;
    period: GrowPeriod;
    onPeriod: (p: GrowPeriod) => void;
    /** null while loading. */
    change: GrowMonthActuals | null;
}

/** Month cards narrower than this (iPhone SE and mini) have no room for the Start button's arrow. */
const NARROW_CARD = 345;

/** Savings and investing rows with nothing put in yet this month offer to start. */
export interface GrowStart {
    /** The month card they belong on. */
    monthKey: string;
    savings: boolean;
    investment: boolean;
    onPress: (key: GrowStartKey) => void;
}

interface Props {
    /** Full width of the screen: the sheet runs edge to edge. */
    width: number;
    /** Space kept clear under the content (the home indicator). */
    bottomInset: number;
    /** Tighter rows for short screens. */
    compact?: boolean;
    /** This month's figures at the last visit; the ones that moved since count up. */
    before?: GrowMonthActuals | null;
    /** Left out when there is no day-by-day data (a partner's Grow). */
    recent?: GrowRecent;
    /** Left out on a partner's Grow and once the plan is over. */
    start?: GrowStart;
    results: GrowMonthResult[];
    selected: number;
    onSelect: (index: number) => void;
}

const PAD = 20;

/**
 * A white sheet flush with the bottom and both edges, showing the selected month: its name (with the status dot),
 * progress and the four targets (on the current month, with what moved in the last day or week), with page dots underneath showing where you are. Swipe to move month by month; the chart's
 * own cards (or the dots) jump straight to any month.
 */
export function GrowMonthCards({ width, bottomInset, compact, before, recent, start, results, selected, onSelect }: Props) {
    const pagerRef = useRef<ScrollView>(null);
    const inner = width - (compact ? 16 : PAD) * 2;
    const count = results.length;
    const fromPager = useRef(false);
    const first = useRef(true);
    const parked = useRef(false);

    // Selection changed from elsewhere (chart card, dot): glide the pager there. Swipes already are there.
    useEffect(() => {
        if (fromPager.current) { fromPager.current = false; return; }
        pagerRef.current?.scrollTo({ x: selected * inner, animated: !first.current });
        if (!first.current) hapticTick();
        first.current = false;
    }, [selected, inner]);

    return (
        <View style={[styles.sheet, compact && styles.sheetCompact, { width, paddingBottom: bottomInset }]}>
            <ScrollView
                ref={pagerRef}
                horizontal
                pagingEnabled
                disableIntervalMomentum
                decelerationRate="fast"
                showsHorizontalScrollIndicator={false}
                onContentSizeChange={() => { if (!parked.current) { parked.current = true; pagerRef.current?.scrollTo({ x: selected * inner, animated: false }); } }}
                onMomentumScrollEnd={(e) => {
                    const i = Math.round(e.nativeEvent.contentOffset.x / inner);
                    if (i >= 0 && i < count && i !== selected) { fromPager.current = true; hapticTick(); onSelect(i); }
                }}
                style={{ width: inner }}
            >
                {results.map((r) => {
                    const current = recent?.monthKey === r.plan.key && !!r.actuals;
                    return <MonthBody key={r.plan.key} result={r} width={inner} compact={compact} recent={current ? recent : undefined} before={current ? before : undefined} start={start?.monthKey === r.plan.key ? start : undefined} />;
                })}
            </ScrollView>

            <View style={[styles.dots, compact && styles.dotsCompact]}>
                {results.map((r, i) => (
                    <Pressable key={r.plan.key} onPress={() => onSelect(i)} hitSlop={6} accessibilityLabel={`Go to ${monthName(r.plan.key)}`}>
                        <View style={[styles.pageDot, i === selected && styles.pageDotActive]} />
                    </Pressable>
                ))}
            </View>
        </View>
    );
}

function StatusDot({ status }: { status: GrowMonthResult['status'] }) {
    const off = status === 'OFF_TRACK', up = status === 'UPCOMING';
    return (
        <View style={[styles.dot, {
            backgroundColor: off ? GROW_COLORS.dangerBg : up ? GROW_COLORS.planBg : GROW_COLORS.successBg,
            borderColor: off ? GROW_COLORS.danger : up ? GROW_COLORS.planInk : GROW_COLORS.success,
        }]} />
    );
}

const PERIODS: { value: GrowPeriod; label: string; spoken: string }[] = [
    { value: 'day', label: '1D', spoken: 'Show what changed in the last day' },
    { value: 'week', label: '1W', spoken: 'Show what changed in the last week' },
];

/** The same sliding pill as Home | Grow, small. */
function PeriodSwitch({ period, onPeriod }: Pick<GrowRecent, 'period' | 'onPeriod'>) {
    return (
        <AnimatedSegmented
            value={period}
            onChange={(v) => { if (v !== period) { hapticTick(); onPeriod(v as GrowPeriod); } }}
            trackStyle={styles.periods}
            indicatorStyle={styles.periodOn}
            itemStyle={styles.period}
            items={PERIODS.map((p) => ({
                value: p.value,
                content: <Text style={[styles.periodText, p.value === period && styles.periodTextOn]} accessibilityLabel={p.spoken}>{p.label}</Text>,
            }))}
        />
    );
}

/** "(▲ K500)": the triangle says which way it moved, the colour whether that helps (spending going up does not). */
function Delta({ value, goodWhenUp = true, shift }: { value: number | undefined; goodWhenUp?: boolean; shift: ReturnType<typeof useTabShift> }) {
    if (value === undefined) return null;
    if (Math.abs(value) < 0.5) return <Animated.View style={shift}><Text style={styles.deltaNone}>(–)</Text></Animated.View>;
    const up = value > 0;
    const color = up === goodWhenUp ? GROW_COLORS.upSoft : GROW_COLORS.downSoft;
    const amount = Math.abs(value) >= 1_000_000 ? `K${compactK(Math.abs(value))}` : formatK(Math.abs(value));
    return (
        <Animated.View style={[styles.delta, shift]} accessible accessibilityLabel={`${up ? 'Up' : 'Down'} ${amount}`}>
            <Text style={[styles.deltaText, { color }]}>(</Text>
            <Triangle size={8} color={color} fill={color} style={[styles.triangle, !up && styles.triangleDown]} />
            <Text style={[styles.deltaText, { color }]}>{amount})</Text>
        </Animated.View>
    );
}

/** An amount that counts from its last-seen value when it has moved, and is plain text otherwise. */
function Amount({ value, from, style }: { value: number; from?: number; style: object }) {
    if (from === undefined || !moved(from, value)) return <Text style={style} numberOfLines={1}>{formatK(value)}</Text>;
    return <SlidingNumber number={value} fromNumber={from} delay={500} prefix="K" style={style} />;
}

interface BodyProps { result: GrowMonthResult; width: number; compact?: boolean; recent?: GrowRecent; before?: GrowMonthActuals | null; start?: GrowStart }

function MonthBody({ result: r, width, compact, recent, before, start }: BodyProps) {
    // A month that is still running isn't judged yet: no status pill and no ticks.
    const running = r.status === 'IN_PROGRESS';
    // Only the change amounts slide when 1D / 1W is switched, from the side of the one picked.
    const shift = useTabShift(recent?.period ?? 'day', recent?.period === 'week' ? 1 : 0);
    // What "grown" read at the last visit: today's figure less what net worth has moved since.
    const grownBefore = before && r.actuals ? r.grown - (r.actuals.netWorth - before.netWorth) : undefined;
    return (
        <View style={{ width, gap: compact ? 4 : 8 }}>
            <View style={{ gap: 4 }}>
                <View style={[styles.cardHead, compact && styles.cardHeadCompact]}>
                    <StatusDot status={r.status} />
                    <Text style={styles.headline} numberOfLines={1}>{monthName(r.plan.key)}</Text>
                    {recent && <PeriodSwitch period={recent.period} onPeriod={recent.onPeriod} />}
                    {!running && <MonthStatusPill status={r.status} metCount={r.metCount} />}
                </View>
                <View style={styles.barLabels}>
                    <View style={styles.barTitle}>
                        <Text style={styles.barLabel}>NET WORTH GROWN</Text>
                        <Delta value={recent?.change?.netWorth} shift={shift} />
                    </View>
                    <View style={styles.barValue}>
                        {r.actuals ? <Amount value={r.grown} from={grownBefore} style={styles.barLabel} /> : <Text style={styles.barLabel}>—</Text>}
                        <Text style={styles.barLabel}> / {formatK(r.plan.targetGrowth)}</Text>
                    </View>
                </View>
                <View style={styles.barTrack}>
                    <View style={[styles.barFill, { width: `${Math.round(r.progress * 100)}%`, backgroundColor: GROW_COLORS.barSoft }]} />
                </View>
            </View>

            <View style={[styles.targets, compact && styles.targetsCompact]}>
                {GROW_TARGET_KEYS.map((k) => <TargetRow key={k} k={k} result={r} compact={compact} running={running} change={recent?.change?.[k]} shift={shift} from={before?.[k]}
                    narrow={width < NARROW_CARD} onStart={start && isGrowStartKey(k) && start[k] ? () => start.onPress(k) : undefined} />)}
            </View>
        </View>
    );
}

function TargetRow({ k, result: r, compact, running, change, shift, from, onStart, narrow }: { k: GrowTargetKey; result: GrowMonthResult; compact?: boolean; running: boolean; change?: number; shift: ReturnType<typeof useTabShift>; from?: number; onStart?: () => void; narrow?: boolean }) {
    const meta = useTargetMeta()[k];
    const actual = r.actuals?.[k];
    const status = r.targetStatus[k];
    return (
        <View style={[styles.row, compact && styles.rowCompact]}>
            <Text style={[styles.emoji, compact && styles.emojiCompact]}>{meta.emoji}</Text>
            <Text style={styles.rowLabel} numberOfLines={1}>{meta.short}</Text>
            {onStart && (
                <Pressable
                    onPress={onStart}
                    hitSlop={{ top: compact ? 3 : 6, bottom: compact ? 3 : 6, left: 10, right: 6 }}
                    style={({ pressed }) => [styles.start, compact && styles.startCompact, narrow && styles.startNarrow, pressed && { opacity: 0.7 }]}
                    accessibilityRole="button"
                    accessibilityLabel={k === 'savings' ? 'Start saving' : 'Start investing'}
                >
                    <Text style={styles.startText}>Start</Text>
                    {/* No arrow on small phones: its width is what keeps "Investing" whole. */}
                    {!narrow && <ChevronRight size={11} color="#FFFFFF" strokeWidth={3} />}
                </Pressable>
            )}
            {/* The button takes the change figure's place: both together push the label off a small phone. */}
            {!onStart && <Delta value={change} goodWhenUp={k !== 'expense'} shift={shift} />}
            <View style={[styles.amountPill, compact && styles.amountPillCompact, running && styles.amountPillFlush, status === 'missed' && styles.amountPillMissed]}>
                {actual == null ? <Text style={styles.amountActual}>—</Text> : <Amount value={actual} from={from} style={styles.amountActual} />}
                <Text style={styles.amountTarget} numberOfLines={1}><Text style={styles.amountSep}> / </Text>{formatK(r.plan.targets[k])}</Text>
            </View>
            {!running && (
                <View style={{ width: 20, alignItems: 'flex-end' }}>
                    <TargetStatusIcon status={status} />
                </View>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    dot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2 },

    sheet: {
        backgroundColor: '#FFFFFF', borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingTop: 16, paddingHorizontal: PAD, gap: 8,
        borderTopWidth: 1, borderColor: '#E5E7EB',
        shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 14, shadowOffset: { width: 0, height: -4 }, elevation: 8,
    },
    periods: { flexDirection: 'row', padding: 2, borderRadius: 999, backgroundColor: '#F4F4F5' },
    period: { paddingHorizontal: 11, paddingVertical: 4, borderRadius: 999, alignItems: 'center' },
    periodOn: { borderRadius: 999, backgroundColor: '#18181B' },
    periodText: { fontFamily: fonts.bodyBold, fontSize: 11, color: colors.textMuted },
    periodTextOn: { color: '#FFFFFF' },
    barTitle: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    delta: { flexDirection: 'row', alignItems: 'center' },
    deltaText: { fontFamily: fonts.bodyBold, fontSize: 11, fontVariant: ['tabular-nums'] },
    deltaNone: { fontFamily: fonts.body, fontSize: 11, color: colors.textFaint },
    cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
    cardTitle: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 15, color: '#000' },
    headline: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 15, color: '#000' },
    dots: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingTop: 0 },
    pageDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#D4D4D8' },
    pageDotActive: { width: 18, backgroundColor: '#52525B' },
    barLabels: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 15 },
    barLabel: { fontFamily: fonts.bodyMedium, fontSize: 9, letterSpacing: 0.6, color: '#52525B' },
    barTrack: { height: 4, borderRadius: 4, backgroundColor: '#E5E5E5', overflow: 'hidden' },
    barFill: { height: 4, borderRadius: 4 },

    targets: { marginTop: 8 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 34 },
    start: { flexDirection: 'row', alignItems: 'center', gap: 2, height: 22, paddingLeft: 10, paddingRight: 6, borderRadius: 999, backgroundColor: '#18181B' },
    startCompact: { height: 20 },
    startNarrow: { paddingLeft: 9, paddingRight: 9 },
    startText: { fontFamily: fonts.bodyBold, fontSize: 11, color: '#FFFFFF' },
    emoji: { fontSize: 18, width: 24, textAlign: 'left' },
    rowLabel: { flex: 1, fontFamily: fonts.body, fontSize: 12.5, color: colors.text },
    // One width for every row, so the changes beside it end on the same line.
    amountPill: { flexShrink: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', width: 132, paddingVertical: 3, paddingHorizontal: 6, borderRadius: 20 },
    // Last thing in the row on a running month: no inner padding, so the figure meets the card's right edge.
    amountPillFlush: { paddingRight: 0 },
    amountPillMissed: { backgroundColor: '#FEF2F2' },
    amountActual: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.text },
    amountSep: { fontFamily: fonts.body, fontSize: 11, color: colors.textMuted },
    amountTarget: { fontFamily: fonts.body, fontSize: 10, color: colors.textMuted },
    amountPillCompact: { width: 122 },
    sheetCompact: { paddingTop: 10, paddingHorizontal: 16, gap: 4, borderTopLeftRadius: 22, borderTopRightRadius: 22 },
    cardHeadCompact: { marginBottom: 2 },
    targetsCompact: { marginTop: 3 },
    rowCompact: { height: 27, gap: 6 },
    emojiCompact: { fontSize: 14, width: 18 },
    dotsCompact: { gap: 5 },
    barValue: { flexDirection: 'row', alignItems: 'center' },
    triangle: { marginHorizontal: 1 },
    triangleDown: { transform: [{ rotate: '180deg' }] },
    footer: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted, textAlign: 'center' },
});
