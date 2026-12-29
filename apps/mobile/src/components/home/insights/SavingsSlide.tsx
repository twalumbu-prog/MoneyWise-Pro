import { useMemo } from 'react';
import { View, Text, Image, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import Svg, { Circle } from 'react-native-svg';
import { Gift, Target, TrendingUp, Users } from 'lucide-react-native';
import { savingsService, formatKwacha, type SavingsItem } from 'core';
import { PiggyBankIcon } from '../../icons/PiggyBankIcon';
import { colors, fonts } from '../../../theme/tokens';
import { slideStyles, TEXT, SUB, SUB_INK } from './shared';
import { Opportunities, TINTS } from './Opportunities';

/** Green once it's reached, blue while it grows. */
const inkOf = (pct: number) => (pct >= 100 ? '#16A34A' : '#0B57D0');
const pctOf = (i: SavingsItem) => Math.min(100, Math.max(0, Math.round((i.progress ?? 0) * 100)));

/** The goal's picture (or an icon for what it is) inside a ring that fills as the money comes in. */
function Ring({ item, size }: { item: SavingsItem; size: number }) {
    const stroke = size > 44 ? 4 : 3;
    const r = (size - stroke) / 2;
    const around = 2 * Math.PI * r;
    const pct = item.targetAmount ? pctOf(item) : 0;
    const inner = size - stroke * 2 - 4;
    const ink = inkOf(pct);
    return (
        <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
            <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
                <Circle cx={size / 2} cy={size / 2} r={r} stroke="rgba(11,87,208,0.14)" strokeWidth={stroke} fill="none" />
                {pct > 0 && <Circle cx={size / 2} cy={size / 2} r={r} stroke={ink} strokeWidth={stroke} fill="none" strokeLinecap="round" strokeDasharray={`${(around * pct) / 100} ${around}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
            </Svg>
            <View style={[s.face, { width: inner, height: inner, borderRadius: inner / 2 }]}>
                {item.imageUrl ? <Image source={{ uri: item.imageUrl }} style={{ width: inner, height: inner }} resizeMode="cover" />
                    : item.kind === 'WISHLIST' ? <Gift size={inner * 0.5} color={ink} />
                        : item.kind === 'GROUP' ? <Users size={inner * 0.5} color={ink} />
                            : <PiggyBankIcon size={inner * 0.55} color={ink} />}
            </View>
        </View>
    );
}

const amounts = (i: SavingsItem) => (i.targetAmount ? `${formatKwacha(i.balance)} of ${formatKwacha(i.targetAmount)}` : formatKwacha(i.balance));

/** Savings: the goal closest to done as the headline, then the next two. */
export const SavingsSlide: React.FC = () => {
    const router = useRouter();
    // Same key as the Savings screen, so saving something there updates this slide.
    const { data, isLoading, isError } = useQuery({ queryKey: ['savings'], queryFn: () => savingsService.list() });

    const items = useMemo(() => {
        const all: SavingsItem[] = [...(data?.groups ?? []), ...(data?.goals ?? []), ...(data?.wishlist ?? [])];
        return all.sort((a, b) => Number(!!b.targetAmount) - Number(!!a.targetAmount) || (b.progress ?? 0) - (a.progress ?? 0) || b.balance - a.balance).slice(0, 3);
    }, [data]);

    if (isLoading) return <View style={slideStyles.centre}><ActivityIndicator color={colors.blue} /></View>;
    if (isError) return <View style={slideStyles.centre}><Text style={slideStyles.empty}>Couldn’t load your savings.</Text></View>;
    if (items.length === 0) {
        return (
            <Opportunities lead="No savings yet" items={[
                { title: 'Start a savings goal', sub: 'On your own or with friends, from K1', href: '/savings?tab=GOAL', Icon: Target, ...TINTS.green },
                { title: 'Explore Invest', sub: 'See the funds and how they work', href: '/apps/invest', Icon: TrendingUp, ...TINTS.violet },
            ]} />
        );
    }

    const [top, ...rest] = items;
    const open = (i: SavingsItem) => router.push(`/savings/${i.id}` as any);
    const left = top.targetAmount ? Math.max(0, top.targetAmount - top.balance) : null;
    const done = !!top.targetAmount && pctOf(top) >= 100;
    return (
        <View style={[slideStyles.body, { gap: 8 }]}>
            <Pressable onPress={() => open(top)} style={({ pressed }) => [s.top, { backgroundColor: done ? '#ECFAF1' : '#EEF4FF' }, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel={`${top.name}, ${amounts(top)}`}>
                <Ring item={top} size={54} />
                <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                    <Text style={s.name} numberOfLines={1}>{top.name}</Text>
                    <Text style={s.big} numberOfLines={1}>{formatKwacha(top.balance)}</Text>
                    <Text style={[s.note, { color: inkOf(done ? 100 : 0) }]} numberOfLines={1}>{left === null ? 'Saved so far' : done ? 'Goal reached 🎉' : `${formatKwacha(left)} to go`}</Text>
                </View>
                {!!top.targetAmount && <Text style={[s.pct, { color: inkOf(pctOf(top)) }]}>{pctOf(top)}%</Text>}
            </Pressable>
            {rest.map((i) => (
                <Pressable key={i.id} onPress={() => open(i)} style={({ pressed }) => [s.row, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel={`${i.name}, ${amounts(i)}`}>
                    <Ring item={i} size={36} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={s.title} numberOfLines={1}>{i.name}</Text>
                        <Text style={s.sub} numberOfLines={1}>{amounts(i)}</Text>
                    </View>
                    {!!i.targetAmount && <Text style={s.rowPct}>{pctOf(i)}%</Text>}
                </Pressable>
            ))}
        </View>
    );
};

const s = StyleSheet.create({
    face: { backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
    top: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 18, padding: 10, paddingRight: 14 },
    name: { fontFamily: fonts.bodyMedium, fontSize: TEXT, color: colors.textMuted },
    big: { fontFamily: fonts.bodyBold, fontSize: 18, color: '#000000' },
    note: { fontFamily: fonts.bodyMedium, fontSize: SUB },
    pct: { fontFamily: fonts.bodyBold, fontSize: 18 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 16, paddingRight: 14 },
    title: { fontFamily: fonts.bodyMedium, fontSize: TEXT, color: '#000000' },
    sub: { fontFamily: fonts.body, fontSize: SUB, color: SUB_INK },
    rowPct: { fontFamily: fonts.bodyBold, fontSize: TEXT, color: '#000000' },
});
