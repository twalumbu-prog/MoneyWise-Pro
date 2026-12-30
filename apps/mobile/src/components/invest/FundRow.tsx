import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useReducedMotion } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import type { InvestProduct } from '../../data/investCatalog';
import { useFundSeries, type FundPoint } from '../../hooks/useFundSeries';
import { changeInk, dayNumber, formatChange, formatDay, formatNav, recentChange } from '../../lib/fundFacts';
import { TypeLabel } from './TypeLabel';
import { cardBorder, colors, fonts, textQuiet } from '../../theme/tokens';

/** One fund in a list: risk and minimum in words, today's price, and its real recent growth with the date it is measured from. */
export function FundRow({ product, first, intro }: {
    product: InvestProduct; first?: boolean;
    /** This row's place in the page's opening: its line draws itself and its price moves to today's. Left out, it simply appears. */
    intro?: number;
}) {
    const router = useRouter();
    const { data } = useFundSeries(product.id);
    const points = data?.points ?? [];
    const change = useMemo(() => recentChange(points), [points]);
    return (
        <Pressable
            onPress={() => router.push(`/apps/invest/product/${product.id}`)} accessibilityRole="button"
            style={({ pressed }) => [s.row, !first && s.line, pressed && { backgroundColor: colors.canvas }]}
        >
            <View style={s.main}>
                <Text style={s.name}>{product.name}</Text>
                <Text style={s.quiet}>{product.demo ? 'Demo, prices are made up' : [product.riskText, product.minDeposit ? `from\u00a0K${Number(product.minDeposit).toLocaleString()}` : ''].filter(Boolean).join(' · ')}</Text>
                <View style={s.type}><TypeLabel type={product.type} /></View>
            </View>
            {change ? <Growth points={points} pct={change.pct} since={change.since} intro={intro} /> : <Text style={s.price}>{product.price}</Text>}
        </Pressable>
    );
}

const DRAW_MS = 900, STAGGER_MS = 90;

/** 0 → 1 once, easing out. The place in line is fixed when the row first appears, so nothing replays when prices refresh. */
function useOpening(intro?: number) {
    const reduced = useReducedMotion();
    const place = useRef(intro).current;
    const [t, setT] = useState(place == null || reduced ? 1 : 0);
    useEffect(() => {
        if (place == null || reduced) return;
        const start = Date.now() + 320 + place * STAGGER_MS;
        let raf = requestAnimationFrame(function tick() {
            const u = Math.min(1, Math.max(0, (Date.now() - start) / DRAW_MS));
            setT(1 - Math.pow(1 - u, 3));
            if (u < 1) raf = requestAnimationFrame(tick);
        });
        return () => cancelAnimationFrame(raf);
    }, [place, reduced]);
    return t;
}

/** The line and the figures share one motion: as the line reaches today, the price has moved from its first value to today's. */
function Growth({ points, pct, since, intro }: { points: FundPoint[]; pct: number; since: string; intro?: number }) {
    const t = useOpening(intro);
    const from = points.find((p) => p.date >= since)!.nav, to = points[points.length - 1].nav;
    return (
        <>
            <Spark points={points} since={since} drawn={t} />
            <View style={s.right} accessible accessibilityLabel={`${formatNav(to)}, ${formatChange(pct)} since ${formatDay(since, false)}`}>
                <Text style={s.price}>{formatNav(from + (to - from) * t)}</Text>
                <Text style={s.quiet}><Text style={{ fontFamily: fonts.bodyBold, color: changeInk(pct) }}>{formatChange(pct * t)}</Text> since {formatDay(since, false)}</Text>
            </View>
        </>
    );
}

const W = 48, H = 26;
function Spark({ points, since, drawn }: { points: FundPoint[]; since: string; drawn: number }) {
    const shown = points.filter((p) => p.date >= since);
    const t0 = dayNumber(shown[0].date), t1 = dayNumber(shown[shown.length - 1].date), vs = shown.map((p) => p.nav), lo = Math.min(...vs), hi = Math.max(...vs);
    const xy = shown.map((p) => [1.5 + ((dayNumber(p.date) - t0) / Math.max(1, t1 - t0)) * (W - 3), H - 2 - (hi === lo ? 0.5 : (p.nav - lo) / (hi - lo)) * (H - 4)]);
    const d = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
    const length = xy.reduce((sum, [x, y], i) => sum + (i ? Math.hypot(x - xy[i - 1][0], y - xy[i - 1][1]) : 0), 0) + 1;
    return (
        <Svg width={W} height={H} accessible={false}>
            <Path
                d={d} stroke={colors.blue} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none" opacity={drawn === 0 ? 0 : 1}
                {...(drawn < 1 ? { strokeDasharray: [length, length], strokeDashoffset: length * (1 - drawn) } : null)}
            />
        </Svg>
    );
}

const s = StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14, minHeight: 68 },
    line: { borderTopWidth: 1, borderTopColor: cardBorder },
    main: { flex: 1, gap: 2 },
    name: { fontFamily: fonts.bodyMedium, fontSize: 16, lineHeight: 21, color: colors.text },
    quiet: { fontFamily: fonts.body, fontSize: 13, lineHeight: 18, color: textQuiet },
    type: { marginTop: 5 },
    right: { minWidth: 104, alignItems: 'flex-end', gap: 2 },
    price: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text, fontVariant: ['tabular-nums'] },
});
