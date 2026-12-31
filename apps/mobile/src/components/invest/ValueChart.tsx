import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import type { FundPurchase } from 'core';
import type { FundPoint } from '../../hooks/useFundSeries';
import { dayNumber, formatDay } from '../../lib/fundFacts';
import { money } from '../../lib/holdingFacts';
import { colors, fonts, textQuiet } from '../../theme/tokens';

const H = 150;

/** What the money held today has been worth on every priced day since each part of it went in. */
export function ValueChart({ purchases, points }: { purchases: FundPurchase[]; points: FundPoint[] }) {
    const [w, setW] = useState(0);
    const first = purchases.map((p) => p.date).sort()[0];
    if (!first) return null;
    const at = (date: string, nav: number) => purchases.filter((p) => p.date <= date).reduce((sum, p) => sum + p.units * nav, 0);
    const bought = purchases.find((p) => p.date === first)!;
    const line = [{ date: first, v: at(first, bought.price) }, ...points.filter((p) => p.date > first).map((p) => ({ date: p.date, v: at(p.date, p.nav) }))];
    if (line.length < 2) return null;
    const t0 = dayNumber(first), t1 = dayNumber(line[line.length - 1].date), hi = Math.max(...line.map((x) => x.v)), lo = Math.min(...line.map((x) => x.v)) * 0.9;
    const x = (date: string) => 20 + ((dayNumber(date) - t0) / Math.max(1, t1 - t0)) * (w - 40);
    const y = (v: number) => 10 + (1 - (v - lo) / Math.max(1e-9, hi - lo)) * (H - 20);
    const d = line.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
    const end = line[line.length - 1];
    return (
        <View>
            <View style={{ height: H }} onLayout={(e) => setW(e.nativeEvent.layout.width)} accessible accessibilityLabel={`Value from ${money(line[0].v)} on ${formatDay(first)} to ${money(end.v)} on ${formatDay(end.date)}`}>
                {w > 0 && (
                    <Svg width={w} height={H}>
                        <Defs><LinearGradient id="value" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor={colors.blue} stopOpacity={0.16} /><Stop offset="1" stopColor={colors.blue} stopOpacity={0} /></LinearGradient></Defs>
                        <Path d={`${d}L${x(end.date)},${H}L${x(first)},${H}Z`} fill="url(#value)" />
                        <Path d={d} stroke={colors.blue} strokeWidth={2.5} fill="none" strokeLinecap="round" strokeLinejoin="round" />
                        {/* A dot for each day money went in. */}
                        {purchases.map((p, i) => <Circle key={i} cx={x(p.date)} cy={y(at(p.date, p.price))} r={4} fill={colors.surface} stroke={colors.blue} strokeWidth={2} />)}
                        <Circle cx={x(end.date)} cy={y(end.v)} r={5} fill={colors.blue} />
                    </Svg>
                )}
            </View>
            <View style={s.ends}><Text style={s.end}>{formatDay(first)}</Text><Text style={s.end}>{formatDay(end.date)}</Text></View>
        </View>
    );
}

const s = StyleSheet.create({
    ends: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 20, marginTop: 6 },
    end: { fontFamily: fonts.body, fontSize: 12, color: textQuiet },
});
