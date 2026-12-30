import { useEffect, useState } from 'react';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronDown, ChevronUp, ExternalLink } from 'lucide-react-native';
import type { FundPosition } from 'core';
import type { FundSeries } from '../../hooks/useFundSeries';
import { changeBetween, changeInk, formatChange, formatDay, formatNav, parseFundFacts } from '../../lib/fundFacts';
import { Fold, FOLD_MS } from '../momo/Fold';
import { hapticTick } from '../../lib/haptics';
import { cardBorder, colors, fonts, textQuiet } from '../../theme/tokens';

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const FEE_NAMES: Record<string, string> = {
    'annual management': 'Managing the fund, each year', initial: 'Joining', withdrawal: 'Taking money out', 'early withdrawal': 'Taking money out early',
};

/** What someone should know before investing, under plain headings that open one by one; all start closed. Everything here is what the fund company sent; a fact it didn't send has no row. */
export function FundSections({ series, company, position }: { series: FundSeries; company: string; position?: FundPosition }) {
    const f = parseFundFacts(series.facts?.description);
    const min = series.fund.minDeposit ? `K${Number(series.fund.minDeposit).toLocaleString()}` : f.minimum;
    const y = series.yields;
    const yields = ([['3 months', y?.m3], ['6 months', y?.m6], ['12 months', y?.m12]] as const).filter((r): r is [typeof r[0], number] => r[1] != null);
    const people = ([
        ['Fund manager', f.manager, 'Decides what the fund buys and sells'],
        ['Trustee', f.trustee, 'Watches over the fund for investors'],
        ['Custodian', f.custodian, 'Keeps the fund’s assets safe'],
        ['Regulator', f.regulator, 'Supervises the fund'],
    ] as const).filter((p) => p[1]);
    const risk = series.fund.risk?.replace(/\s*risk$/i, '');

    return (
        <View style={s.root}>
            {!!position && <Yours p={position} company={company} />}

            {!!(min || f.period || risk || f.priced || f.income) && (
                <Section title="Key facts">
                    {!!min && <Row label="Smallest amount" value={min} />}
                    {!!f.period && <Row label="Minimum time" value={f.period} />}
                    {!!risk && <Row label="Risk" value={risk} />}
                    {!!f.priced && <Row label="Price updated" value={capital(f.priced)} />}
                    {!!f.income && <Row label="Income the fund earns" value={capital(f.income)} />}
                </Section>
            )}

            {yields.length > 0 && (
                <Section title="Returns" note={`Average yields reported by ${company} for ${formatDay(y!.asOf)}. Past returns don’t tell you what comes next, and the price can fall.`}>
                    <View style={s.yields}>
                        {yields.map(([label, v]) => (
                            <View key={label} style={s.yield} accessible accessibilityLabel={`${label}: ${formatChange(v)}`}>
                                <Text style={s.yieldValue} numberOfLines={1} adjustsFontSizeToFit>{formatChange(v)}</Text>
                                <Text style={s.quiet}>{label}</Text>
                            </View>
                        ))}
                    </View>
                </Section>
            )}

            {f.fees.length > 0 && (
                <Section title="Fees" note={f.period ? `The minimum time in this fund is ${f.period}.` : undefined}>
                    {f.fees.map((x) => <Row key={x.label} label={FEE_NAMES[x.label] ?? capital(x.label)} value={x.value === '0%' ? 'No fee' : x.value} />)}
                </Section>
            )}

            {f.assets.length > 0 && (
                <Section title="What it invests in" note={`${company} hasn’t sent us how much of the fund is in each one.`}>
                    {f.assets.map((a) => <Asset key={a.name} name={a.name} text={a.text} />)}
                </Section>
            )}

            {people.length > 0 && (
                <Section title="Who looks after your money">
                    {people.map(([role, name, what]) => (
                        <View key={role} style={s.person}>
                            <Text style={s.quiet}>{role}</Text>
                            <Text style={s.name}>{name}</Text>
                            <Text style={s.quiet}>{what}</Text>
                        </View>
                    ))}
                </Section>
            )}

            {f.other.length > 0 && (
                <Section title="About this fund"><Text style={s.body}>{f.other.join('\n\n')}</Text></Section>
            )}

            {series.points.length > 0 && <Prices series={series} />}

            {!!series.company?.factSheetUrl && (
                <Pressable style={s.link} accessibilityRole="link" onPress={() => { void Linking.openURL(series.company!.factSheetUrl!); }}>
                    <Text style={s.linkText}>Open the fund fact sheet</Text>
                    <ExternalLink size={18} color={colors.blue} />
                </Pressable>
            )}
        </View>
    );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
    const [open, setOpen] = useState(false);
    const turn = useSharedValue(0);
    useEffect(() => { turn.value = withTiming(open ? 180 : 0, { duration: FOLD_MS }); }, [open, turn]);
    const arrow = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value}deg` }] }));
    return (
        <View style={s.card}>
            <Pressable onPress={() => { hapticTick(); setOpen((o) => !o); }} style={({ pressed }) => [s.head, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ expanded: open }}>
                <Text style={s.title}>{title}</Text>
                <Animated.View style={arrow}><ChevronDown size={20} color={textQuiet} /></Animated.View>
            </Pressable>
            <Fold open={open}>
                <View style={s.inside}>
                    {children}
                    {!!note && <Text style={s.note}>{note}</Text>}
                </View>
            </Fold>
        </View>
    );
}

const Row = ({ label, value, ink }: { label: string; value: string; ink?: string }) => (
    <View style={s.row} accessible accessibilityLabel={`${label}: ${value}`}>
        <Text style={s.label}>{label}</Text>
        <Text style={[s.value, !!ink && { color: ink }]}>{value}</Text>
    </View>
);

function Asset({ name, text }: { name: string; text?: string }) {
    const [open, setOpen] = useState(false);
    const label = name.replace(/^GRZ /, 'Government ');
    if (!text) return <View style={s.row}><Text style={s.label}>{label}</Text></View>;
    const Arrow = open ? ChevronUp : ChevronDown;
    return (
        <Pressable onPress={() => setOpen((o) => !o)} style={s.asset} accessibilityRole="button" accessibilityState={{ expanded: open }}>
            <View style={s.assetTop}><Text style={s.label}>{label}</Text><Arrow size={18} color={textQuiet} /></View>
            {open && <Text style={s.assetText}>{text}</Text>}
        </Pressable>
    );
}

const money = (n: number) => `K${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** What the person holds, and each time they put money in: the rings on the chart, in words. */
function Yours({ p, company }: { p: FundPosition; company: string }) {
    const bought = [...(p.purchases ?? [])].reverse();
    const estimate = bought.some((b) => !b.confirmed);
    return (
        <Section title="Your investment" note={estimate ? `Units are worked out from the price on the day you invested. ${company}’s own record may differ slightly.` : undefined}>
            <Row label="Worth now" value={money(p.value)} />
            <Row label="You put in" value={money(p.invested)} />
            <Row label={p.gain < 0 ? 'Loss' : 'Gain'} value={`${money(Math.abs(p.gain))} (${formatChange(p.gainPct)})`} ink={changeInk(p.gainPct)} />
            <Row label="Units" value={p.units.toLocaleString(undefined, { maximumFractionDigits: 2 })} />
            {bought.map((b, i) => (
                <View key={i} style={[s.row, !i && s.firstBuy]} accessible accessibilityLabel={`You put in ${money(b.amount)} on ${formatDay(b.date)}, at ${formatNav(b.price)} a unit`}>
                    <View style={s.ring} />
                    <Text style={[s.label, { flex: 1 }]}>{formatDay(b.date)}</Text>
                    <View style={s.priceRight}>
                        <Text style={s.value}>{money(b.amount)}</Text>
                        <Text style={s.quiet}>{formatNav(b.price)} a unit</Text>
                    </View>
                </View>
            ))}
        </Section>
    );
}

const FEW = 4;
/** Every price in words: the chart, for anyone who would rather read it or can't drag it. */
function Prices({ series }: { series: FundSeries }) {
    const [all, setAll] = useState(false);
    const rows = series.points.map((p, i) => ({ p, change: i ? changeBetween(series.points[i - 1], p) : null })).reverse();
    return (
        <Section title="Price history">
            {(all ? rows : rows.slice(0, FEW)).map(({ p, change }) => (
                <View key={p.date} style={s.row}>
                    <Text style={s.label}>{formatDay(p.date)}</Text>
                    <View style={s.priceRight}>
                        <Text style={s.value}>{formatNav(p.nav)}</Text>
                        <Text style={s.quiet}>{change == null ? 'First price' : formatChange(change)}</Text>
                    </View>
                </View>
            ))}
            {rows.length > FEW && (
                <Pressable onPress={() => setAll((v) => !v)} style={s.more} accessibilityRole="button">
                    <Text style={s.linkText}>{all ? 'Show fewer' : `Show all ${rows.length} prices`}</Text>
                </Pressable>
            )}
        </Section>
    );
}

const s = StyleSheet.create({
    root: { gap: 12, paddingHorizontal: 20 },
    title: { fontFamily: fonts.bodyBold, fontSize: 17, color: colors.text, flexShrink: 1 },
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 58, paddingHorizontal: 16 },
    inside: { paddingHorizontal: 16, paddingBottom: 8 },
    card: { backgroundColor: colors.surface, borderRadius: 20, borderWidth: 1, borderColor: cardBorder, overflow: 'hidden' },
    note: { fontFamily: fonts.body, fontSize: 13, lineHeight: 19, color: textQuiet, marginTop: 4, marginBottom: 8 },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16, minHeight: 50, paddingVertical: 10 },
    firstBuy: { borderTopWidth: 1, borderTopColor: colors.border },
    ring: { width: 14, height: 14, borderRadius: 7, borderWidth: 3, borderColor: colors.navy, backgroundColor: colors.surface },
    label: { flexShrink: 1, fontFamily: fonts.body, fontSize: 15, color: colors.text },
    value: { flexShrink: 1, fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text, textAlign: 'right' },
    quiet: { fontFamily: fonts.body, fontSize: 13, lineHeight: 18, color: textQuiet },
    yields: { flexDirection: 'row', paddingVertical: 16, gap: 12 },
    yield: { flex: 1, gap: 2 },
    yieldValue: { fontFamily: fonts.bodyBold, fontSize: 20, color: colors.text },
    asset: { minHeight: 50, paddingVertical: 14 },
    assetTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
    assetText: { fontFamily: fonts.body, fontSize: 14, lineHeight: 20, color: textQuiet, marginTop: 6 },
    person: { paddingVertical: 12, gap: 1 },
    name: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text },
    body: { fontFamily: fonts.body, fontSize: 15, lineHeight: 22, color: colors.text, paddingVertical: 14 },
    priceRight: { alignItems: 'flex-end' },
    more: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
    link: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 48 },
    linkText: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.blue },
});
