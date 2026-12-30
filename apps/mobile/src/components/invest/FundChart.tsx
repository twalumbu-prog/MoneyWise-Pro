import { memo, useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import {
    cancelAnimation, clamp, Easing, runOnJS, useAnimatedReaction, useDerivedValue, useReducedMotion, useSharedValue, withDecay, withTiming,
    type SharedValue,
} from 'react-native-reanimated';
import { Canvas, Circle, DashPathEffect, Group, Line, LinearGradient, Path, Skia, Text as SkText, useFont, vec, type SkFont } from '@shopify/react-native-skia';
import { Figtree_500Medium } from '@expo-google-fonts/figtree';
import type { FundPurchase } from 'core';
import type { FundPoint } from '../../hooks/useFundSeries';
import { dayNumber } from '../../lib/fundFacts';
import { hapticTick } from '../../lib/haptics';
import { colors, textQuiet } from '../../theme/tokens';

/** With no price for longer than this, the line is dashed: nobody knows what happened in between. */
const GAP_DAYS = 14;
/** The closest the chart zooms in. */
const MIN_SPAN = 14;
/** Empty space kept after the newest price, as trading charts do, so the line doesn't run into the edge. Scrolling back fills it with prices. */
const SHIFT = 60;
const X_SLOTS = [0, 1, 2, 3, 4, 5, 6];
const GAP_SLOTS = [0, 1, 2];
const GLIDE = { duration: 420, easing: Easing.out(Easing.cubic) };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
type Tick = { t: number; label: string };

/** Date marks from weekly to yearly; the chart picks the closest set that has room as you zoom. */
function dateMarks(first: number, last: number): { every: number; ticks: Tick[] }[] {
    const from = new Date(first * 864e5), levels: { every: number; ticks: Tick[] }[] = [];
    const week: Tick[] = [];
    for (let t = last; t >= first; t -= 7) { const d = new Date(t * 864e5); week.unshift({ t, label: `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}` }); }
    levels.push({ every: 7, ticks: week });
    for (const step of [1, 2, 3, 6, 12]) {
        const ticks: Tick[] = [];
        for (let y = from.getUTCFullYear(); ; y++) {
            let done = false;
            for (let m = 0; m < 12; m += step) {
                const t = Date.UTC(y, m, 1) / 864e5;
                if (t > last) { done = true; break; }
                if (t >= first) ticks.push({ t, label: m === 0 || step === 12 ? String(y) : MONTHS[m] });
            }
            if (done) break;
        }
        levels.push({ every: step * 30.4, ticks });
    }
    return levels;
}

/** What is on screen, edge to edge: days `a` to `b` at `k` points a day, and prices `lo` to `hi` at `ky` points a kwacha above `base`. */
interface Frame { a: number; b: number; k: number; lo: number; hi: number; ky: number; base: number }
const atX = (f: Frame, t: number) => { 'worklet'; return (t - f.a) * f.k; };
const atY = (f: Frame, v: number) => { 'worklet'; return f.base - (v - f.lo) * f.ky; };

export interface FundChartHandle { days: number | null }
/** Which real prices are on screen, and the price or purchase under the finger. Indexes into `points` and `purchases`. */
export interface FundChartView { from: number; to: number; held: number | null; bought: number | null }

/**
 * A fund's real prices, drawn edge to edge behind the page.
 *   drag sideways: go back in time, with a glide      pinch: zoom around the fingers      press and hold: read one price
 * Everything that moves runs on the UI thread; React hears only when the set of visible prices, or the held price, changes.
 */
export const FundChart = memo(function FundChart({ points, purchases, width, height, top, bottom, range, onView, onZoom }: {
    points: FundPoint[]; width: number; height: number;
    /** Days the person put money in; each is ringed on the line. */
    purchases: FundPurchase[];
    /** Space kept clear above the highest point and below the lowest. */
    top: number; bottom: number;
    /** Days to show, or null for everything. A new object glides there, even to the same length. */
    range: FundChartHandle;
    onView: (v: FundChartView) => void;
    onZoom: () => void;
}) {
    const font = useFont(Figtree_500Medium, 13);
    const still = useReducedMotion();
    const plotW = width - SHIFT;
    const plotBottom = height - bottom;

    const data = useMemo(() => {
        const ts = points.map((p) => dayNumber(p.date)), vs = points.map((p) => Number(p.nav)), n = ts.length;
        // Slopes for a smooth line that never goes past the real prices on either side.
        const d: number[] = [], m: number[] = [];
        for (let i = 0; i < n - 1; i++) d.push((vs[i + 1] - vs[i]) / Math.max(1, ts[i + 1] - ts[i]));
        for (let i = 0; i < n; i++) {
            const l = i > 0 && ts[i] - ts[i - 1] <= GAP_DAYS ? d[i - 1] : null, r = i < n - 1 && ts[i + 1] - ts[i] <= GAP_DAYS ? d[i] : null;
            m.push(l == null || r == null ? (l ?? r ?? 0) : l * r <= 0 ? 0 : (2 * l * r) / (l + r));
        }
        const gaps: { a: number; b: number; i: number }[] = [];
        for (let i = 0; i < n - 1; i++) if (ts[i + 1] - ts[i] > GAP_DAYS) gaps.push({ a: ts[i], b: ts[i + 1], i });
        gaps.sort((x, y) => y.b - y.a - (x.b - x.a));
        return { ts, vs, m, n, gaps, first: ts[0], last: ts[n - 1], total: Math.max(MIN_SPAN, ts[n - 1] - ts[0]), marks: dateMarks(ts[0], ts[n - 1]) };
    }, [points]);
    const { ts, vs, m, n, gaps, first, last, total, marks } = data;

    /** Where each purchase sits on the line. One made since the newest price waits at the end; one older than every price isn't on the chart. */
    const bought = useMemo(() => purchases.flatMap((b, index) => {
        const t = Math.min(last, dayNumber(b.date));
        if (t < first) return [];
        let i = 0;
        while (i < n - 2 && ts[i + 1] < t) i++;
        const dt = ts[i + 1] - ts[i], u = (t - ts[i]) / dt, w = 1 - u;
        const v = dt > GAP_DAYS ? vs[i] + (vs[i + 1] - vs[i]) * u
            : w * w * w * vs[i] + 3 * w * w * u * (vs[i] + (m[i] * dt) / 3) + 3 * w * u * u * (vs[i + 1] - (m[i + 1] * dt) / 3) + u * u * u * vs[i + 1];
        return [{ t, v, index }];
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }), [purchases, data]);

    const spanFor = (days: number | null) => Math.min(total, Math.max(MIN_SPAN, days ?? total));
    /** The window: its right edge as a day, and how many days it covers. */
    const end = useSharedValue(last);
    const span = useSharedValue(spanFor(range.days));
    /** -1 nothing; 0 and up a price; -2 and down a purchase (-2 is the first). */
    const held = useSharedValue(-1);
    const reveal = useSharedValue(still ? 1 : 0);

    useEffect(() => { reveal.value = still ? 1 : withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.cubic) }); }, [reveal, still]);
    useEffect(() => {
        const to = spanFor(range.days);
        cancelAnimation(end); cancelAnimation(span);
        // Keep the place someone has scrolled to, as long as the new length still fits there.
        const e = Math.min(last, Math.max(first + to, end.value));
        if (still) { span.value = to; end.value = e; } else { span.value = withTiming(to, GLIDE); end.value = withTiming(e, GLIDE); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [range, data]);

    /* ── Height follows what is on screen ── */
    const target = useDerivedValue(() => {
        const a = end.value - span.value, b = end.value + (SHIFT / plotW) * span.value;
        const at = (t: number) => {
            'worklet';
            if (t <= ts[0]) return vs[0];
            for (let i = 0; i < n - 1; i++) if (t <= ts[i + 1]) return vs[i] + ((vs[i + 1] - vs[i]) * (t - ts[i])) / (ts[i + 1] - ts[i]);
            return vs[n - 1];
        };
        let l = Math.min(at(a), at(b)), h = Math.max(at(a), at(b));
        for (let i = 0; i < n; i++) if (ts[i] >= a && ts[i] <= b) { l = Math.min(l, vs[i]); h = Math.max(h, vs[i]); }
        // A nearly flat stretch stays nearly flat instead of being blown up to full height.
        const min = h * 0.012;
        if (h - l < min) { const mid = (h + l) / 2; l = mid - min / 2; h = mid + min / 2; }
        return { l, h };
    });
    const lo = useSharedValue(0);
    const hi = useSharedValue(0);
    useAnimatedReaction(() => target.value, (now, was) => {
        if (was && was.l === now.l && was.h === now.h) return;
        if (!was || hi.value === 0 || still) { lo.value = now.l; hi.value = now.h; return; }
        lo.value = withTiming(now.l, { duration: 220, easing: Easing.out(Easing.quad) });
        hi.value = withTiming(now.h, { duration: 220, easing: Easing.out(Easing.quad) });
    });

    /**
     * Where a day and a price sit on screen right now. Every drawing below reads this one value: Reanimated only redraws what reads a shared
     * value directly, so a helper that hides the reading inside itself would leave its drawing behind when the chart moves.
     */
    const frame = useDerivedValue<Frame>(() => {
        const k = plotW / span.value, ky = (plotBottom - top) / Math.max(1e-9, hi.value - lo.value);
        return { a: end.value - span.value, b: end.value + SHIFT / k, k, lo: lo.value, hi: hi.value, ky, base: plotBottom };
    });

    /* ── The drawing ── */
    const solid = useDerivedValue(() => {
        const f = frame.value, p = Skia.Path.Make();
        let pen = -1;
        for (let i = 0; i < n - 1; i++) {
            if (ts[i + 1] < f.a || ts[i] > f.b) continue;
            const dt = ts[i + 1] - ts[i];
            if (dt > GAP_DAYS) continue;
            if (pen !== i) p.moveTo(atX(f, ts[i]), atY(f, vs[i]));
            p.cubicTo(atX(f, ts[i] + dt / 3), atY(f, vs[i] + (m[i] * dt) / 3), atX(f, ts[i + 1] - dt / 3), atY(f, vs[i + 1] - (m[i + 1] * dt) / 3), atX(f, ts[i + 1]), atY(f, vs[i + 1]));
            pen = i + 1;
        }
        return p;
    });
    const dashed = useDerivedValue(() => {
        const f = frame.value, p = Skia.Path.Make();
        for (const g of gaps) if (atX(f, g.b) > -20 && atX(f, g.a) < width) { p.moveTo(atX(f, g.a), atY(f, vs[g.i])); p.lineTo(atX(f, g.b), atY(f, vs[g.i + 1])); }
        return p;
    });
    const area = useDerivedValue(() => {
        const f = frame.value, p = Skia.Path.Make();
        p.moveTo(atX(f, ts[0]), height); p.lineTo(atX(f, ts[0]), atY(f, vs[0]));
        for (let i = 0; i < n - 1; i++) {
            const dt = ts[i + 1] - ts[i];
            if (dt > GAP_DAYS) p.lineTo(atX(f, ts[i + 1]), atY(f, vs[i + 1]));
            else p.cubicTo(atX(f, ts[i] + dt / 3), atY(f, vs[i] + (m[i] * dt) / 3), atX(f, ts[i + 1] - dt / 3), atY(f, vs[i + 1] - (m[i + 1] * dt) / 3), atX(f, ts[i + 1]), atY(f, vs[i + 1]));
        }
        p.lineTo(atX(f, ts[n - 1]), height); p.close();
        return p;
    });
    const clip = useDerivedValue(() => Skia.XYWHRect(0, 0, Math.max(0.01, reveal.value * width), height));
    const fade = useDerivedValue(() => Math.max(0, (reveal.value - 0.6) / 0.4));

    /* ── What React needs to know ── */
    const seen = useDerivedValue(() => {
        const a = end.value - span.value - 0.5, b = end.value + (SHIFT / plotW) * span.value + 0.5;
        let from = -1, to = -1;
        for (let i = 0; i < n; i++) if (ts[i] >= a && ts[i] <= b) { if (from < 0) from = i; to = i; }
        return { from, to, held: held.value };
    });
    const tell = (from: number, to: number, h: number) => onView({ from, to, held: h < 0 ? null : h, bought: h <= -2 ? bought[-h - 2]?.index ?? null : null });
    useAnimatedReaction(() => seen.value, (now, was) => {
        if (was && was.from === now.from && was.to === now.to && was.held === now.held) return;
        runOnJS(tell)(now.from, now.to, now.held);
        if (now.held !== -1 && now.held !== was?.held) runOnJS(hapticTick)();
    });

    /* ── Touch ── */
    const startEnd = useSharedValue(0);
    const startSpan = useSharedValue(1);
    const focus = useSharedValue(0);
    const pinching = useSharedValue(false);
    const gesture = useMemo(() => {
        const drag = Gesture.Pan().maxPointers(1).activeOffsetX([-8, 8]).failOffsetY([-14, 14])
            .onStart(() => { cancelAnimation(end); cancelAnimation(span); startEnd.value = end.value; })
            .onUpdate((e) => {
                if (pinching.value) return;
                const to = startEnd.value - (e.translationX / plotW) * span.value, min = first + span.value;
                // Past the first or last price it follows the finger only a little.
                end.value = to > last ? last + (to - last) * 0.25 : to < min ? min + (to - min) * 0.25 : to;
            })
            .onEnd((e) => {
                if (pinching.value) return;
                const min = first + span.value;
                if (end.value > last || end.value < min) { end.value = withTiming(clamp(end.value, min, last), GLIDE); return; }
                end.value = withDecay({ velocity: (-e.velocityX / plotW) * span.value, clamp: [min, last], deceleration: 0.996 });
            });
        const pick = (x: number) => {
            'worklet';
            const t = end.value - span.value + (x / plotW) * span.value;
            let best = 0;
            for (let i = 1; i < n; i++) if (Math.abs(ts[i] - t) < Math.abs(ts[best] - t)) best = i;
            // A purchase wins when the finger is near its ring.
            for (let i = 0; i < bought.length; i++) if (Math.abs(((bought[i].t - t) / span.value) * plotW) < 14) { held.value = -i - 2; return; }
            held.value = best;
        };
        const read = Gesture.Pan().maxPointers(1).activateAfterLongPress(230)
            .onStart((e) => { cancelAnimation(end); pick(e.x); })
            .onUpdate((e) => pick(e.x))
            .onFinalize(() => { held.value = -1; });
        const pinch = Gesture.Pinch()
            .onStart((e) => {
                cancelAnimation(end); cancelAnimation(span);
                pinching.value = true; startSpan.value = span.value;
                focus.value = end.value - span.value + (e.focalX / plotW) * span.value;
                runOnJS(onZoom)();
            })
            .onUpdate((e) => {
                const s = clamp(startSpan.value / e.scale, MIN_SPAN, total);
                span.value = s;
                end.value = clamp(focus.value + s * (1 - e.focalX / plotW), first + s, last);
            })
            .onFinalize(() => { pinching.value = false; });
        return Gesture.Simultaneous(pinch, Gesture.Race(drag, read));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [data, plotW, bought]);

    /* ── Marks ── */
    const xMarks = useDerivedValue(() => {
        const { a, b, k } = frame.value;
        let level = marks[marks.length - 1];
        for (const l of marks) if (l.every * k >= 74) { level = l; break; }
        const out: { x: number; label: string }[] = [];
        for (const t of level.ticks) if (t.t >= a - 60 / k && t.t <= b) out.push({ x: (t.t - a) * k, label: t.label });
        return out.slice(-X_SLOTS.length);
    });
    /** Faint dashes behind the chart: down at each date mark, across at round prices. */
    const grid = useDerivedValue(() => {
        const f = frame.value, p = Skia.Path.Make(), up = top - 30, down = height - 34;
        for (const mark of xMarks.value) { const x = Math.round(mark.x) + 0.5; if (x > 0 && x < width) { p.moveTo(x, up); p.lineTo(x, down); } }
        const raw = Math.max(1e-6, (f.hi - f.lo) / 5), pow = Math.pow(10, Math.floor(Math.log10(raw))), r = raw / pow;
        const step = (r <= 1 ? 1 : r <= 2 ? 2 : r <= 5 ? 5 : 10) * pow;
        for (let v = Math.ceil((f.lo - (down - f.base) / f.ky) / step) * step, i = 0; i < 12; v += step, i++) {
            const y = Math.round(atY(f, v)) + 0.5;
            if (y < up) break;
            p.moveTo(0, y); p.lineTo(width, y);
        }
        return p;
    });
    const heldAt = useDerivedValue(() => {
        const f = frame.value, h = held.value, b = h <= -2 ? bought[-h - 2] : null;
        if (h === -1 || (h <= -2 && !b)) return { x: -100, y: -100 };
        return b ? { x: atX(f, b.t), y: atY(f, b.v) } : { x: atX(f, ts[h]), y: atY(f, vs[h]) };
    });
    const heldX = useDerivedValue(() => heldAt.value.x);
    const heldY = useDerivedValue(() => heldAt.value.y);
    const heldTop = useDerivedValue(() => vec(heldX.value, top - 24));
    const heldBottom = useDerivedValue(() => vec(heldX.value, plotBottom + 18));

    return (
        <GestureDetector gesture={gesture}>
            <View
                style={{ width, height }} accessible accessibilityRole="image"
                accessibilityLabel={`Price chart, ${n} prices${bought.length ? `, with ${bought.length} of your purchases ringed` : ''}. Drag to go back in time, pinch to zoom, press and hold to read a price. Every price is also listed under Price history.`}
            >
                <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
                    <Path path={grid} style="stroke" strokeWidth={0.67} color="rgba(17,24,39,0.09)"><DashPathEffect intervals={[3, 5]} /></Path>
                    <Group clip={clip}>
                        <Path path={area}>
                            <LinearGradient start={vec(0, top)} end={vec(0, height)} colors={['rgba(0,106,255,0.20)', 'rgba(0,106,255,0.07)', 'rgba(0,106,255,0)']} positions={[0, 0.6, 1]} />
                        </Path>
                        <Path path={dashed} style="stroke" strokeWidth={2} strokeCap="round" color="rgba(0,106,255,0.45)"><DashPathEffect intervals={[2, 7]} /></Path>
                        <Path path={solid} style="stroke" strokeWidth={2.5} strokeCap="round" strokeJoin="round" color={colors.blue} />
                    </Group>
                    <Group opacity={fade}>
                        {font && GAP_SLOTS.slice(0, gaps.length).map((i) => <GapMark key={i} gap={gaps[i]} from={vs[gaps[i].i]} to={vs[gaps[i].i + 1]} frame={frame} width={width} font={font} />)}
                        {font && X_SLOTS.map((i) => <XMark key={i} i={i} marks={xMarks} y={height - 14} font={font} />)}
                    </Group>
                    <Line p1={heldTop} p2={heldBottom} color="rgba(17,24,39,0.35)" strokeWidth={1.5} />
                    <Group opacity={fade}>{bought.map((b) => <Bought key={b.index} t={b.t} v={b.v} frame={frame} width={width} />)}</Group>
                    <Circle cx={heldX} cy={heldY} r={8} color="#FFFFFF" />
                    <Circle cx={heldX} cy={heldY} r={5.5} color={colors.text} />
                </Canvas>
            </View>
        </GestureDetector>
    );
});

function XMark({ i, marks, y, font }: { i: number; marks: SharedValue<{ x: number; label: string }[]>; y: number; font: SkFont }) {
    const text = useDerivedValue(() => marks.value[i]?.label ?? '');
    const x = useDerivedValue(() => (marks.value[i]?.x ?? -200) - font.measureText(text.value).width / 2);
    return <SkText x={x} y={y} text={text} font={font} color={textQuiet} />;
}

/** A ring on the line where the person put money in. Kept whole at the screen's edges. */
function Bought({ t, v, frame, width }: { t: number; v: number; frame: SharedValue<Frame>; width: number }) {
    const x = useDerivedValue(() => { const at = atX(frame.value, t); return at > width - 9 && at <= width + 0.5 ? width - 9 : at < 9 && at >= -0.5 ? 9 : at; });
    const y = useDerivedValue(() => atY(frame.value, v));
    return (
        <>
            <Circle cx={x} cy={y} r={7} color={colors.navy} />
            <Circle cx={x} cy={y} r={4} color="#FFFFFF" />
        </>
    );
}

/** Says why the line is dashed, when the gap is wide enough to hold the words. */
function GapMark({ gap, from, to, frame, width, font }: { gap: { a: number; b: number }; from: number; to: number; frame: SharedValue<Frame>; width: number; font: SkFont }) {
    const label = 'No prices sent';
    const w = font.measureText(label).width;
    const x = useDerivedValue(() => {
        const f = frame.value, a = Math.max(8, atX(f, gap.a)), b = Math.min(width - 8, atX(f, gap.b));
        return b - a < w + 16 ? -400 : (a + b) / 2 - w / 2;
    });
    // Just under the lower end of the stretch of line above it, so the words never sit on the dashes.
    const y = useDerivedValue(() => {
        const f = frame.value, at = (px: number) => { 'worklet'; return atY(f, from + ((to - from) * (px / f.k + f.a - gap.a)) / (gap.b - gap.a)); };
        return Math.max(at(x.value), at(x.value + w)) + 22;
    });
    return <SkText x={x} y={y} text={label} font={font} color={textQuiet} />;
}
