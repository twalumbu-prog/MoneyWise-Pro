import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronDown, ChevronUp } from 'lucide-react-native';
import Svg, { Line, Path } from 'react-native-svg';
import type { FundPurchase } from 'core';
import type { FundPoint } from '../../hooks/useFundSeries';
import { changeInk, dayNumber, formatDay, formatNav } from '../../lib/fundFacts';
import { money, signedMoney, signedPct } from '../../lib/holdingFacts';
import { Fold } from '../momo/Fold';
import { hapticTick } from '../../lib/haptics';
import { cardBorder, colors, fonts, textQuiet } from '../../theme/tokens';

/** One deposit: what went in, what it is worth now, and (opened) how its profit has moved since that day. */
export function DepositRow({ p, nav, points, first }: { p: FundPurchase; nav: number; points: FundPoint[]; first?: boolean }) {
    const [open, setOpen] = useState(false);
    const worth = Math.round(p.units * nav * 100) / 100;
    const gain = Math.round((worth - p.amount) * 100) / 100;
    const since = points.filter((x) => x.date > p.date).map((x) => ({ date: x.date, gain: p.units * x.nav - p.amount }));
    const line = [{ date: p.date, gain: 0 }, ...since];
    return (
        <View style={!first && s.line}>
            <Pressable
                onPress={() => { hapticTick(); setOpen((o) => !o); }} accessibilityRole="button" accessibilityState={{ expanded: open }}
                style={({ pressed }) => [s.row, pressed && { backgroundColor: colors.canvas }]}
            >
                <View style={s.main}>
                    <Text style={s.date}>{formatDay(p.date)}</Text>
                    <Text style={s.quiet}>Put in {money(p.amount)}{p.takenOut ? `, after ${money(p.takenOut)} withdrawn` : ''}</Text>
                </View>
                <View style={s.right}>
                    <Text style={s.date}>{money(worth)}</Text>
                    <Text style={s.quiet}><Text style={{ fontFamily: fonts.bodyBold, color: changeInk(gain) }}>{signedMoney(gain)}</Text> {signedPct(p.amount ? (gain / p.amount) * 100 : 0)}</Text>
                </View>
                {open ? <ChevronUp size={16} color={colors.textFaint} /> : <ChevronDown size={16} color={colors.textFaint} />}
            </Pressable>
            <Fold open={open}>
                <View style={s.detail}>
                    {since.length > 1 ? <ProfitLine line={line} /> : <Text style={s.quiet}>Not enough prices since this deposit to draw its profit yet.</Text>}
                    <Text style={s.quiet}>Bought at {formatNav(p.price)} a unit, now {formatNav(nav)}. {p.units.toLocaleString('en-ZM', { maximumFractionDigits: 2 })} units{p.confirmed ? '' : ', estimated until the company confirms them'}.</Text>
                </View>
            </Fold>
        </View>
    );
}

const H = 72;
function ProfitLine({ line }: { line: { date: string; gain: number }[] }) {
    const [w, setW] = useState(0);
    const t0 = dayNumber(line[0].date), t1 = dayNumber(line[line.length - 1].date);
    const vs = line.map((x) => x.gain), lo = Math.min(0, ...vs), hi = Math.max(0, ...vs);
    const y = (v: number) => H - 3 - (hi === lo ? 0.5 : (v - lo) / (hi - lo)) * (H - 6);
    const d = line.map((x, i) => `${i ? 'L' : 'M'}${(2 + ((dayNumber(x.date) - t0) / Math.max(1, t1 - t0)) * (w - 4)).toFixed(1)},${y(x.gain).toFixed(1)}`).join('');
    return (
        <View>
            <View style={{ height: H }} onLayout={(e) => setW(e.nativeEvent.layout.width)} accessible accessibilityLabel={`Profit from ${formatDay(line[0].date)} to ${formatDay(line[line.length - 1].date)}: ${signedMoney(line[line.length - 1].gain)}`}>
                {w > 0 && (
                    <Svg width={w} height={H}>
                        <Line x1={0} x2={w} y1={y(0)} y2={y(0)} stroke={cardBorder} strokeWidth={1} strokeDasharray={[4, 4]} />
                        <Path d={d} stroke={colors.blue} strokeWidth={2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
                    </Svg>
                )}
            </View>
            <View style={s.ends}><Text style={s.quiet}>{formatDay(line[0].date)}</Text><Text style={s.quiet}>{formatDay(line[line.length - 1].date)}</Text></View>
        </View>
    );
}

const s = StyleSheet.create({
    line: { borderTopWidth: 1, borderTopColor: cardBorder },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 14, minHeight: 68 },
    main: { flex: 1, gap: 2 },
    right: { alignItems: 'flex-end', gap: 2 },
    date: { fontFamily: fonts.bodyMedium, fontSize: 16, color: colors.text, fontVariant: ['tabular-nums'] },
    quiet: { fontFamily: fonts.body, fontSize: 13, lineHeight: 18, color: textQuiet },
    detail: { paddingHorizontal: 16, paddingBottom: 14, gap: 10 },
    ends: { flexDirection: 'row', justifyContent: 'space-between' },
});
