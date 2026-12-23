import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { View, Text, Image, StyleSheet, useWindowDimensions } from 'react-native';
import Svg, { Path, Defs, LinearGradient, Stop } from 'react-native-svg';
import Animated, {
    useSharedValue, useAnimatedStyle, withRepeat, withTiming, withDelay, Easing, useReducedMotion, interpolate, Extrapolation,
    type SharedValue,
} from 'react-native-reanimated';
import { CheckCircle2, Clock3, XCircle, ShoppingCart, Zap, Bus, PiggyBank, TrendingUp } from 'lucide-react-native';
import { monthKeyOf, addMonths, monthName, monthLabelWithYear } from 'core';
import { GROW_COLORS, formatK } from '../grow/growUi';
import { MTN_D, AIRTEL_D } from '../onboarding/personal/ProviderLogos';
import { colors, fonts } from '../../theme/tokens';

/**
 * Artwork for the welcome carousel, one calm style: soft white cards on the pale wash, drawn in code.
 *   accounts  the accounts stacked front-on, shuffling: the front card drops away and the next comes forward
 *   track     a tilted card of expense categories, each with a progress bar that fills in turn
 *   invest    a savings goal that fills and an investment whose line draws in
 *   grow      the Grow page in miniature: the plan (dashed) and the actual net worth (green) draw month by month while
 *             the figure counts up, the month card fills, and the line ends on a pulsing point at the goal
 * A slide only animates while it is the one on screen (`active`); off screen it rests on its finished picture. Reduced
 * motion shows the finished picture still.
 */
export type WelcomeSlideKey = 'accounts' | 'track' | 'invest' | 'grow';

/** How long the carousel stays on each slide (ms), so each animation gets to play. */
export const SLIDE_DWELL_MS: Record<WelcomeSlideKey, number> = { accounts: 8500, track: 10000, invest: 10000, grow: 11500 };

const CARD_H = 84;
const SI_H = 150;      // a save/invest card
const PEEK = 74;       // how much of each card further back shows above the one in front of it
const TICK_MS = 3400;  // how long each front card stays
const MOVE_MS = 1000;  // the shuffle itself
const MTN_YELLOW = '#FFCB05';
const AIRTEL_RED = '#F21016';
const GREY_INK = '#92929A'; // the chart / line grey: light, drawn thin
/** Light-grey drop shadow. */
const CARD_SHADOW = { shadowColor: '#8A94A6', shadowOpacity: 0.3, shadowRadius: 16, shadowOffset: { width: 0, height: 12 } } as const;
const SLAB_SIDE = '#D6DCE7';
const SLAB_DEPTH = 12;
/**
 * A thick, solid card, built the way the web's 3D logo blocks are: layers of the side colour stepped back behind a white
 * face (React Native has no Z axis, so each step is offset down and a touch to the side). The deepest layer carries the
 * light-grey shadow. Render it as the first children of a card that has no background of its own.
 */
function Slab({ radius, depth = SLAB_DEPTH }: { radius: number; depth?: number }) {
    return (
        <>
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, backgroundColor: SLAB_SIDE, transform: [{ translateY: depth * 0.95 }] }, CARD_SHADOW, { elevation: 6 }]} />
            {Array.from({ length: depth - 1 }, (_, k) => {
                const i = depth - 1 - k;
                return <View key={i} pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, backgroundColor: SLAB_SIDE, transform: [{ translateY: i * 0.95 }] }]} />;
            })}
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, backgroundColor: '#FFFFFF', borderWidth: 1, borderBottomWidth: 0, borderColor: '#DDE3EC' }]} />
        </>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    stackCard: {
        position: 'absolute', height: CARD_H, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, borderRadius: 24,
        
    },
    tile: { width: 48, height: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
    bare: { width: 48, height: 48 },
    cardTitle: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted },
    cardValue: { fontFamily: fonts.bodyBold, fontSize: 19, color: colors.text, marginTop: 2 },
    // capture
    msgCard: { position: 'absolute', left: 0, right: 0, borderRadius: 24, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E5EEFB', padding: 16, ...CARD_SHADOW, elevation: 5 },
    msgHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    msgTile: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
    msgFrom: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    msgMeta: { fontFamily: fonts.body, fontSize: 11, color: colors.textFaint, marginTop: 1 },
    msgText: { fontFamily: fonts.body, fontSize: 13, lineHeight: 18, color: '#374151', marginTop: 12 },
    mwBox: { marginTop: 12, borderRadius: 16, backgroundColor: '#EFF6FF', padding: 12 },
    mwHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
    mwName: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 11, color: colors.navy },
    chip: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
    chipText: { fontFamily: fonts.bodyBold, fontSize: 11 },
    mwText: { fontFamily: fonts.bodyMedium, fontSize: 13, lineHeight: 19, color: colors.text, minHeight: 38 },
    skel: { position: 'absolute', height: 74, borderRadius: 20, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E5EEFB' },
    skelDot: { position: 'absolute', left: 16, top: 16, width: 26, height: 26, borderRadius: 13 },
    skelBar: { position: 'absolute', left: 56, height: 7, borderRadius: 4, backgroundColor: '#EAF2FD' },
    // tracked / save and invest
        trkCard: { borderRadius: 26, padding: 18, marginBottom: SLAB_DEPTH },
    trkHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 },
    trkTitle: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text },
    trkChip: { borderRadius: 999, backgroundColor: '#EFF6FF', paddingHorizontal: 10, paddingVertical: 4 },
    trkChipText: { fontFamily: fonts.bodyBold, fontSize: 11, color: colors.navy },
    trkRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    trkIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    trkLine: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 7 },
    trkName: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    trkAmt: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text },
    trkOf: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted },
    siCard: { position: 'absolute', left: 0, right: 0, height: SI_H, borderRadius: 24, padding: 16 },
    siHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    siSub: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted, marginTop: 1 },
    siPct: { fontFamily: fonts.bodyBold, fontSize: 16, color: '#2F6BFF' },
    // grow (mirrors the Grow page: header, chart, callout, month card)
    gRoot: { flex: 1, paddingTop: 14 },
    gHeader: { paddingHorizontal: 22 },
    gHeroLabel: { fontFamily: fonts.body, fontSize: 14, color: '#000' },
    gHeroValue: { fontFamily: fonts.display, fontSize: 32, color: '#000', letterSpacing: -0.5 },
    gGoal: { fontFamily: fonts.bodyMedium, fontSize: 11, color: colors.textMuted, marginTop: 1 },
    gAbs: { position: 'absolute' },
    gStem: { position: 'absolute', width: 2, height: 14, borderRadius: 1 },
    gCallout: {
        position: 'absolute', width: 132, backgroundColor: '#FFFFFF', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 10,
        borderWidth: 1, borderColor: '#E4E4E7', shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 4,
    },
    gCalloutHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 },
    gCalloutMonth: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 11, color: '#27272A' },
    gCalloutValue: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#27272A' },
    gCalloutSub: { fontFamily: fonts.bodyMedium, fontSize: 10, color: '#52525B' },
    gDot: { width: 10, height: 10, borderRadius: 5, borderWidth: 1.5 },
    gMonth: { position: 'absolute', bottom: 0, height: 26, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 8 },
    gMonthText: { fontFamily: fonts.bodyMedium, fontSize: 11, color: colors.textFaint },
});

type Tile = React.ReactNode;
interface CardDef { tile: Tile; title: string; value: string }

const Square = ({ bg, size = 48, children }: { bg: string; size?: number; children: React.ReactNode }) => (
    <View style={[styles.tile, { backgroundColor: bg, width: size, height: size, borderRadius: size * 0.29 }]}>{children}</View>
);

const MtnTile = (s = 48) => (
    <Square bg={MTN_YELLOW} size={s}>
        <Svg width={s * 0.62} height={s * 0.31} viewBox="0 0 1280 640"><Path d={MTN_D} fill="#000" /></Svg>
    </Square>
);
const AirtelTile = (s = 48) => (
    <Square bg={AIRTEL_RED} size={s}>
        <Svg width={s * 0.58} height={s * 0.58} viewBox="-2.3 -2.3 81.22 81.66">{AIRTEL_D.map((d, i) => <Path key={i} d={d} fill="#FFFFFF" />)}</Svg>
    </Square>
);
/** A bank's own mark with nothing around it: the image is trimmed to the logo's edges (assets/welcome). */
const BareLogo = ({ source, size = 48 }: { source: number; size?: number }) => <Image source={source} style={{ width: size, height: size }} resizeMode="contain" fadeDuration={0} />;
const ZanacoTile = (s = 48) => <BareLogo source={require('../../../assets/welcome/zanaco-logo.png')} size={s} />;
const FnbTile = (s = 48) => <BareLogo source={require('../../../assets/welcome/fnb-logo.png')} size={s} />;

/**
 * Keeps the bank logos decoded for as long as the welcome screen is open. The slide with the stack is removed and re-added
 * as the carousel turns, and a logo that has to be read and decoded again can show up late (or look missing) for a moment.
 * Render this once, outside the slides.
 */
export const WelcomeLogoPreload = () => (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, bottom: 0, width: 2, height: 2, overflow: 'hidden', opacity: 0.002 }}>
        <BareLogo source={require('../../../assets/welcome/zanaco-logo.png')} />
        <BareLogo source={require('../../../assets/welcome/fnb-logo.png')} />
    </View>
);

const Chevron = () => (
    <Svg width={10} height={16} viewBox="0 0 10 16"><Path d="M2 2l6 6-6 6" stroke="#9CA3AF" strokeWidth={2} fill="none" strokeLinecap="round" strokeLinejoin="round" /></Svg>
);

// ─────────────────────────────── slide 1: accounts ───────────────────────────────
const ACCOUNTS: CardDef[] = [
    { tile: MtnTile(), title: 'MTN Mobile Money', value: 'K2,450.00' },
    { tile: AirtelTile(), title: 'Airtel Money', value: 'K1,230.00' },
    { tile: ZanacoTile(), title: 'Zanaco Bank', value: 'K5,780.00' },
    { tile: FnbTile(), title: 'FNB', value: 'K3,200.00' },
];
const STACK_N = ACCOUNTS.length;

/**
 * The accounts seen straight on, centred, one behind the other. Each card further back is smaller, sits a little higher
 * and shows its own logo and figure. Every few seconds the front card drops forward and away, the others each come a step
 * forward, and a new card rises into the back. One shared number `t` drives every card (its fractional part is the move).
 */
function StackCard({ i, t, def, w }: { i: number; t: SharedValue<number>; def: CardDef; w: number }) {
    const style = useAnimatedStyle(() => {
        const d = (((i - t.value) % STACK_N) + STACK_N) % STACK_N; // 0 = front … 3 = back, (3,4) = leaving
        const v = d > STACK_N - 1 ? d - STACK_N : d;              // v < 0 while it drops away at the front
        if (v < 0) {
            const s = -v;
            return {
                zIndex: 200,
                opacity: interpolate(s, [0, 0.6], [1, 0], Extrapolation.CLAMP),
                transform: [{ translateY: s * 150 }, { scale: 1 + s * 0.08 }],
            };
        }
        return {
            zIndex: Math.round(100 - v * 10),
            opacity: interpolate(v, [0, 1, 2, 3], [1, 1, 1, 0], Extrapolation.CLAMP),
            transform: [{ translateY: -v * PEEK }, { scale: 1 - v * 0.065 }],
        };
    });
    return (
        <Animated.View style={[styles.stackCard, { width: w, top: (STACK_N - 1) * PEEK }, style]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Slab radius={24} />
            {def.tile}
            <View style={{ flex: 1 }}>
                <Text style={styles.cardTitle} numberOfLines={1}>{def.title}</Text>
                <Text style={styles.cardValue} numberOfLines={1}>{def.value}</Text>
            </View>
            <Chevron />
        </Animated.View>
    );
}

function AccountsStack({ active }: { active: boolean }) {
    const { width } = useWindowDimensions();
    const reduced = useReducedMotion();
    const t = useSharedValue(0);

    useEffect(() => {
        if (reduced || !active) return;
        const id = setInterval(() => {
            t.value = withTiming(Math.round(t.value) + 1, { duration: MOVE_MS, easing: Easing.bezier(0.45, 0, 0.2, 1) });
        }, TICK_MS);
        return () => clearInterval(id);
    }, [reduced, active, t]);

    const w = Math.min(width * 0.8, 340);
    return (
        <View style={[styles.root, { paddingBottom: 20 }]}>
            <View style={{ width: w, height: CARD_H + (STACK_N - 1) * PEEK }} accessible accessibilityLabel={ACCOUNTS.map((c) => `${c.title} ${c.value}`).join('. ')}>
                {ACCOUNTS.map((c, i) => <StackCard key={c.title} i={i} t={t} def={c} w={w} />)}
            </View>
        </View>
    );
}

// ─────────────────────────────── slide 2: automatically tracked ───────────────────────────────
interface Line { Icon: React.ComponentType<{ size?: number; color?: string }>; name: string; spent: string; of: string; pct: number; tint: string; ink: string }
const LINES: Line[] = [
    { Icon: ShoppingCart, name: 'Groceries', spent: 'K1,240', of: 'of K2,000', pct: 0.62, tint: '#E8F0FF', ink: '#2F6BFF' },
    { Icon: Zap, name: 'Electricity', spent: 'K380', of: 'of K450', pct: 0.84, tint: '#F0EBFF', ink: '#7C5CFF' },
    { Icon: Bus, name: 'Transport', spent: 'K510', of: 'of K1,200', pct: 0.42, tint: '#FFF3DC', ink: '#E08A00' },
];
const BAR_MS = 2600;
const BAR_STAGGER = 450;
const TRACK_CYCLE_MS = 8000;

/** A bar that fills to `pct` when the cycle ticks over (staggered per row), or sits full-length when still. */
function FillBar({ pct, delay, cycle, still, color, height = 8 }: { pct: number; delay: number; cycle: number; still: boolean; color: string; height?: number }) {
    const v = useSharedValue(still ? pct : 0);
    useEffect(() => {
        if (still) { v.value = pct; return; }
        v.value = 0;
        v.value = withDelay(delay, withTiming(pct, { duration: BAR_MS, easing: Easing.bezier(0.22, 1, 0.36, 1) }));
    }, [cycle, still, pct, delay, v]);
    const fill = useAnimatedStyle(() => ({ width: `${v.value * 100}%` }));
    return (
        <View style={{ height, borderRadius: height / 2, backgroundColor: '#EEF2F8', overflow: 'hidden' }}>
            <Animated.View style={[{ height, borderRadius: height / 2, backgroundColor: color }, fill]} />
        </View>
    );
}

/** Cycle counter that ticks while the slide is on screen, so animations replay. */
function useCycle(ms: number, still: boolean) {
    const [c, setC] = useState(0);
    useEffect(() => {
        if (still) return;
        setC((x) => x + 1);
        const id = setInterval(() => setC((x) => x + 1), ms);
        return () => clearInterval(id);
    }, [ms, still]);
    return c;
}

/** One thick card of three expense categories, each with a progress bar that fills in turn. */
function TrackedCard({ active }: { active: boolean }) {
    const { width } = useWindowDimensions();
    const reduced = useReducedMotion();
    const still = reduced || !active;
    const cycle = useCycle(TRACK_CYCLE_MS, still);
    const w = Math.min(width * 0.8, 330);
    return (
        <View style={styles.root}>
            <View style={{ width: w }} accessible accessibilityLabel={LINES.map((l) => `${l.name} ${l.spent} ${l.of}`).join('. ')}>
                <View style={styles.trkCard}>
                    <Slab radius={26} />
                    <View style={styles.trkHead}>
                        <Text style={styles.trkTitle}>This month</Text>
                        <View style={styles.trkChip}><Text style={styles.trkChipText}>Auto-sorted</Text></View>
                    </View>
                    {LINES.map((l, i) => (
                        <View key={l.name} style={[styles.trkRow, i > 0 && { marginTop: 16 }]}>
                            <View style={[styles.trkIcon, { backgroundColor: l.tint }]}><l.Icon size={18} color={l.ink} /></View>
                            <View style={{ flex: 1 }}>
                                <View style={styles.trkLine}>
                                    <Text style={styles.trkName}>{l.name}</Text>
                                    <Text style={styles.trkAmt}>{l.spent} <Text style={styles.trkOf}>{l.of}</Text></Text>
                                </View>
                                <FillBar pct={l.pct} delay={i * BAR_STAGGER} cycle={cycle} still={still} color={l.ink} />
                            </View>
                        </View>
                    ))}
                </View>
            </View>
        </View>
    );
}

// ─────────────────────────────── slide 3: save and invest ───────────────────────────────
const SPARK = 'M0 38 C 18 36, 28 30, 44 28 S 74 24, 88 16 S 118 10, 140 2';
const SPARK_W = 140;
const SI_PEEK = 56;
const SI_TICK_MS = 4500;

/** One card of the pair. `front` turns true each time it comes forward, which replays its own animation. */
function SaveCard({ front, still }: { front: boolean; still: boolean }) {
    const cycle = front ? 1 : 0;
    return (
        <>
            <View style={styles.siHead}>
                <View style={[styles.trkIcon, { backgroundColor: '#E8F0FF' }]}><PiggyBank size={18} color="#2F6BFF" /></View>
                <View style={{ flex: 1 }}>
                    <Text style={styles.trkName}>New laptop</Text>
                    <Text style={styles.siSub}>Savings goal</Text>
                </View>
                <Text style={styles.siPct}>68%</Text>
            </View>
            <View style={{ marginTop: 18 }}><FillBar pct={0.68} delay={450} cycle={cycle} still={still} color="#2F6BFF" height={10} /></View>
            <Text style={[styles.trkOf, { marginTop: 10 }]}>K3,400 of K5,000</Text>
        </>
    );
}

function InvestCard({ front, still }: { front: boolean; still: boolean }) {
    const reveal = useSharedValue(still ? 1 : 0);
    useEffect(() => {
        if (still) { reveal.value = 1; return; }
        if (!front) return;
        reveal.value = 0;
        reveal.value = withDelay(450, withTiming(1, { duration: 1600, easing: Easing.bezier(0.4, 0, 0.2, 1) }));
    }, [front, still, reveal]);
    const clip = useAnimatedStyle(() => ({ width: reveal.value * SPARK_W }));
    return (
        <>
            <View style={styles.siHead}>
                <View style={[styles.trkIcon, { backgroundColor: '#F0EBFF' }]}><TrendingUp size={18} color="#7C5CFF" /></View>
                <View style={{ flex: 1 }}>
                    <Text style={styles.trkName}>Money market fund</Text>
                    <Text style={styles.siSub}>Invested</Text>
                </View>
                <Text style={[styles.siPct, { color: GREY_INK }]}>+8.4%</Text>
            </View>
            <View style={{ marginTop: 14, height: 42 }}>
                <Animated.View style={[{ height: 42, overflow: 'hidden' }, clip]}>
                    <Svg width={SPARK_W} height={42} viewBox="0 0 140 42">
                        <Path d={SPARK} stroke={GREY_INK} strokeWidth={1.75} strokeLinecap="round" fill="none" />
                    </Svg>
                </Animated.View>
            </View>
        </>
    );
}

/**
 * Two cards stacked like the accounts page: the front one drops away and fades, comes back behind, and the other moves
 * forward. One shared number `t` drives both (its fractional part is the move). The card that is leaving reappears at the
 * back during the second half of the move, so nothing pops.
 */
function SwapCard({ i, t, children }: { i: number; t: SharedValue<number>; children: React.ReactNode }) {
    const style = useAnimatedStyle(() => {
        const d = (((i - t.value) % 2) + 2) % 2;       // 0 = front, 1 = behind, (1,2) = leaving
        if (d <= 1) {
            return { zIndex: Math.round(100 - d * 10), opacity: 1, transform: [{ translateY: -d * SI_PEEK }, { scale: 1 - d * 0.065 }] };
        }
        const s = 2 - d;                                // 0 → 1 over the move
        const out = interpolate(s, [0, 0.5, 0.51, 1], [0, 150, -SI_PEEK + 26, -SI_PEEK], Extrapolation.CLAMP);
        const sc = interpolate(s, [0, 0.5, 0.51, 1], [1, 1.08, 0.9, 0.935], Extrapolation.CLAMP);
        return {
            zIndex: s < 0.5 ? 200 : 50,
            opacity: interpolate(s, [0, 0.4, 0.55, 1], [1, 0, 0, 1], Extrapolation.CLAMP),
            transform: [{ translateY: out }, { scale: sc }],
        };
    });
    return <Animated.View style={[styles.siCard, { top: SI_PEEK }, style]}><Slab radius={24} />{children}</Animated.View>;
}

function SaveInvestCards({ active }: { active: boolean }) {
    const { width } = useWindowDimensions();
    const reduced = useReducedMotion();
    const still = reduced || !active;
    const t = useSharedValue(0);
    const [tick, setTick] = useState(0);
    useEffect(() => {
        if (still) return;
        const id = setInterval(() => {
            setTick((x) => {
                const n = x + 1;
                t.value = withTiming(n, { duration: MOVE_MS, easing: Easing.bezier(0.45, 0, 0.2, 1) });
                return n;
            });
        }, SI_TICK_MS);
        return () => clearInterval(id);
    }, [still, t]);
    // a card counts as "front" once its move has finished, which is when its own animation plays
    const [frontIdx, setFrontIdx] = useState(0);
    useEffect(() => {
        const id = setTimeout(() => setFrontIdx(tick % 2), tick === 0 ? 0 : MOVE_MS - 200);
        return () => clearTimeout(id);
    }, [tick]);
    const w = Math.min(width * 0.8, 330);
    return (
        <View style={styles.root}>
            <View style={{ width: w, height: SI_H + SI_PEEK }} accessible accessibilityLabel="Save towards a goal, K3,400 of K5,000. Invest, up 8.4 percent this year.">
                <SwapCard i={0} t={t}><SaveCard front={frontIdx === 0} still={still} /></SwapCard>
                <SwapCard i={1} t={t}><InvestCard front={frontIdx === 1} still={still} /></SwapCard>
            </View>
        </View>
    );
}

// ─────────────────────────────── slide 3: net worth grows (the Grow page in miniature) ───────────────────────────────
const MONTHS = 6;
/**
 * Net worth at the start and at the end of each month. Both the plan and the actual curve upward (each month adds more
 * than the last, as compounding does), with the actual running a little ahead of the plan the whole way.
 */
const ACTUAL = [12000, 13000, 14700, 16900, 19400, 22100, 25000];
const TARGET = [12000, 12700, 14100, 16000, 18300, 21000, 24000];
const DRAW_MS = 4600;      // the pen crossing six months
const GROW_CYCLE_MS = 9400;
const CH = 252;            // chart height: tall, so the month labels sit low, near the slide's title
const LABEL_H = 26;
const TOP_ROOM = 80;       // room above the highest point for the callout
const CALLOUT_W = 132, CALLOUT_H = 62, STEM = 14;

/** Smooth line through the nodes that never overshoots (monotone cubic), evaluated at any x in [0, n]. Same family as Grow's. */
function monotone(ys: number[]) {
    const n = ys.length;
    const m: number[] = [];
    for (let i = 0; i < n - 1; i++) m.push(ys[i + 1] - ys[i]);
    const t: number[] = [m[0]];
    for (let i = 1; i < n - 1; i++) t.push(m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2);
    t.push(m[n - 2]);
    for (let i = 0; i < n - 1; i++) {
        if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
        const a = t[i] / m[i], b = t[i + 1] / m[i], h = a * a + b * b;
        if (h > 9) { const k = 3 / Math.sqrt(h); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
    }
    return (x: number) => {
        const i = Math.min(n - 2, Math.max(0, Math.floor(x)));
        const s = x - i, s2 = s * s, s3 = s2 * s;
        return (2 * s3 - 3 * s2 + 1) * ys[i] + (s3 - 2 * s2 + s) * t[i] + (-2 * s3 + 3 * s2) * ys[i + 1] + (s3 - s2) * t[i + 1];
    };
}
const actualAt = monotone(ACTUAL);
const planAt = monotone(TARGET);
const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

function NetWorthGrowth({ active }: { active: boolean }) {
    const { width: winW } = useWindowDimensions();
    const k = useContext(HeroScale);
    const width = winW / k;      // laid out in the space before shrinking, so it lands on the real margins afterwards
    const L = MARGIN / k;        // the chart starts on the page margin, in line with the brand
    const R = (MARGIN + 6) / k;  // and ends on the right margin, with a little room for the pulse
    const reduced = useReducedMotion();
    const still = reduced || !active;
    const [p, setP] = useState(still ? 1 : 0);
    const startKey = useMemo(() => monthKeyOf(new Date()), []);

    useEffect(() => {
        if (still) { setP(1); return; }
        const t0 = Date.now();
        const id = setInterval(() => {
            const local = (Date.now() - t0) % GROW_CYCLE_MS;
            setP(local >= DRAW_MS ? 1 : easeInOut(local / DRAW_MS));
        }, 33);
        return () => clearInterval(id);
    }, [still]);

    const PW = width - L - R;
    const colW = PW / MONTHS;
    const baseY = CH - LABEL_H;
    const plotTop = TOP_ROOM, plotBottom = baseY - 10;
    const lo = 10600, hi = 26200;
    const yOf = (v: number) => plotTop + (1 - (v - lo) / (hi - lo)) * (plotBottom - plotTop);

    const pos = p * MONTHS;
    const done = p >= 0.9995;
    const value = actualAt(pos);
    const m = Math.min(MONTHS - 1, Math.floor(pos));
    const frac = done ? 1 : Math.min(1, pos - m);
    const closed = frac >= 0.999;

    // the green line, up to where the pen is
    const N = 80;
    const pts = Array.from({ length: N + 1 }, (_, k) => {
        const s = (pos * k) / N;
        return { x: L + s * colW, y: yOf(actualAt(s)) };
    });
    const line = pts.map((q, i) => `${i ? 'L' : 'M'}${q.x.toFixed(1)} ${q.y.toFixed(1)}`).join(' ');
    const tip = pts[pts.length - 1];
    const area = `${line} L${tip.x.toFixed(1)} ${baseY} L${L} ${baseY} Z`;
    // the plan: dashed, grey, always there
    const planPts = Array.from({ length: N + 1 }, (_, k) => {
        const q = (MONTHS * k) / N;
        return { x: L + q * colW, y: yOf(planAt(q)) };
    });
    const planLine = planPts.map((q, i) => `${i ? 'L' : 'M'}${q.x.toFixed(1)} ${q.y.toFixed(1)}`).join(' ');
    const planArea = `${planLine} L${L + PW} ${baseY} L${L} ${baseY} Z`;

    // header: counts up with the pen, and turns to "reached" when the goal is
    const goal = TARGET[MONTHS];
    const goalText = done ? `Goal ${formatK(goal)} reached` : `${formatK(goal)} by ${monthLabelWithYear(addMonths(startKey, MONTHS - 1))} · ${MONTHS - m} mo to go`;
    const cardKey = addMonths(startKey, m);
    // ahead of or behind the plan where the pen is
    const planNow = planAt(pos);
    const ahead = value + 0.5 >= planNow;
    const tone = GREY_INK;

    // the pulse around the final point
    const pulse = useSharedValue(0);
    useEffect(() => {
        if (!done || reduced) { pulse.value = 0; return; }
        pulse.value = withRepeat(withTiming(1, { duration: 1300, easing: Easing.out(Easing.quad) }), -1, false);
    }, [done, reduced, pulse]);
    const ring = useAnimatedStyle(() => ({ opacity: interpolate(pulse.value, [0, 1], [0.5, 0]), transform: [{ scale: interpolate(pulse.value, [0, 1], [1, 3]) }] }));

    const calloutLeft = Math.min(width - CALLOUT_W - 6, Math.max(6, tip.x - CALLOUT_W / 2));
    const calloutTop = tip.y - 6 - STEM - CALLOUT_H;
    const Icon = closed ? (ahead ? CheckCircle2 : XCircle) : Clock3;

    return (
        <View style={styles.gRoot} accessible accessibilityLabel={`Net worth grows from ${formatK(ACTUAL[0])} to ${formatK(ACTUAL[MONTHS])} over ${MONTHS} months, ahead of plan`}>
            <View style={[styles.gHeader, { paddingHorizontal: L }]}>
                <Text style={styles.gHeroLabel}>Current Net Worth</Text>
                <Text style={styles.gHeroValue}>{formatK(value)}</Text>
                <Text style={styles.gGoal} numberOfLines={1}>{goalText}</Text>
            </View>

            <View style={{ width, height: CH, marginTop: 22 }}>
                <Svg width={width} height={CH} style={StyleSheet.absoluteFill}>
                    <Defs>
                        <LinearGradient id="gPlanFill" x1="0" y1="0" x2="0" y2="1">
                            <Stop offset="0" stopColor={GROW_COLORS.plan} stopOpacity={0.14} />
                            <Stop offset="1" stopColor={GROW_COLORS.plan} stopOpacity={0} />
                        </LinearGradient>
                        <LinearGradient id="gActualFill" x1="0" y1="0" x2="0" y2="1">
                            <Stop offset="0" stopColor="#71717A" stopOpacity={0.16} />
                            <Stop offset="0.7" stopColor="#71717A" stopOpacity={0.05} />
                            <Stop offset="1" stopColor="#71717A" stopOpacity={0} />
                        </LinearGradient>
                    </Defs>
                    <Path d={planArea} fill="url(#gPlanFill)" />
                    <Path d={planLine} stroke={GROW_COLORS.plan} strokeWidth={0.75} strokeDasharray="5,6" strokeLinecap="round" fill="none" />
                    {pos > 0.01 && <Path d={area} fill="url(#gActualFill)" />}
                    {pos > 0.01 && <Path d={line} stroke={GREY_INK} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none" />}
                </Svg>

                {/* the latest point: a halo, and once it has arrived, a pulse */}
                {pos > 0.01 && (
                    <View pointerEvents="none" style={[styles.gAbs, { left: tip.x - 11, top: tip.y - 11, width: 22, height: 22 }]}>
                        {done && <Animated.View style={[{ position: 'absolute', width: 22, height: 22, borderRadius: 11, backgroundColor: tone }, ring]} />}
                        <View style={{ position: 'absolute', left: 0, top: 0, width: 22, height: 22, borderRadius: 11, backgroundColor: `${tone}26` }} />
                        <View style={{ position: 'absolute', left: 5, top: 5, width: 12, height: 12, borderRadius: 6, backgroundColor: '#FFFFFF', borderWidth: 3, borderColor: tone }} />
                    </View>
                )}


                {/* the callout travels with the pen: month, where net worth is, and the plan's target */}
                {pos > 0.04 && (
                    <>
                        <View pointerEvents="none" style={[styles.gStem, { left: tip.x - 1, top: tip.y - 6 - STEM, backgroundColor: tone }]} />
                        <View style={[styles.gCallout, { left: calloutLeft, top: calloutTop }]}>
                            <View style={styles.gCalloutHead}>
                                <View style={[styles.gDot, { backgroundColor: '#FFFFFF', borderColor: tone }]} />
                                <Text style={styles.gCalloutMonth} numberOfLines={1}>{monthName(cardKey)}</Text>
                                <Icon size={13} color={colors.text} />
                            </View>
                            <Text style={styles.gCalloutValue} numberOfLines={1}>{formatK(value)} <Text style={styles.gCalloutSub}>{closed ? 'closed' : 'so far'}</Text></Text>
                            <Text style={styles.gCalloutSub} numberOfLines={1}>– – {formatK(TARGET[m + 1])} target</Text>
                        </View>
                    </>
                )}

                {Array.from({ length: MONTHS }, (_, i) => (
                    <View key={i} style={[styles.gMonth, { left: L + i * colW, width: colW }]}>
                        <Text style={[styles.gMonthText, i === m && { fontFamily: fonts.bodyBold, color: colors.text }]}>{monthName(addMonths(startKey, i), 'short')}</Text>
                    </View>
                ))}
            </View>

        </View>
    );
}

/** How much FitHero has shrunk the picture (1 = not at all), so a slide can lay itself out in the larger space and still land on the page's margins. */
const HeroScale = createContext(1);
const MARGIN = 22; // the page's side margin, the same as the brand's

const DESIGN_HERO_H = 380; // the height every illustration is drawn for

/** Draws the illustration at its design size and shrinks it, as a whole, to fit short screens, so nothing overlaps. */
function FitHero({ children }: { children: React.ReactNode }) {
    const [h, setH] = useState(0);
    const [w, setW] = useState(0);
    const k = h > 0 ? Math.min(1, h / DESIGN_HERO_H) : 1;
    return (
        <View style={{ flex: 1 }} onLayout={(e) => { setH(e.nativeEvent.layout.height); setW(e.nativeEvent.layout.width); }}>
            {h > 0 && w > 0 && (
                <View style={{ position: 'absolute', left: (w - w / k) / 2, width: w / k, top: (h - DESIGN_HERO_H) / 2, height: DESIGN_HERO_H, transform: [{ scale: k }] }}>
                    <HeroScale.Provider value={k}>{children}</HeroScale.Provider>
                </View>
            )}
        </View>
    );
}

export function WelcomeHero({ slide, active = true }: { slide: WelcomeSlideKey; active?: boolean }) {
    return (
        <FitHero>
            {slide === 'accounts' ? <AccountsStack active={active} /> : slide === 'track' ? <TrackedCard active={active} /> : slide === 'invest' ? <SaveInvestCards active={active} /> : <NetWorthGrowth active={active} />}
        </FitHero>
    );
}
