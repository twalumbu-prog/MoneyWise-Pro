import { View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Sprout, Wallet, CalendarCheck } from 'lucide-react-native';
import { engagementService } from 'core';
import type { DisciplinePart, DisciplineScore, DisciplineView } from 'core';
import { cardShadow } from '../components/home/HomeCard';
import { colors, fonts } from '../theme/tokens';

export const DISCIPLINE_QUERY_KEY = ['discipline'];
const monthName = (key: string) => new Date(`${key}-15T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long' });
const dayName = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });

/** Money discipline: what this month is earning from budgets, the Grow plan and habits, and what last month paid. */
export function DisciplineCard() {
    const router = useRouter();
    const q = useQuery<DisciplineView>({ queryKey: DISCIPLINE_QUERY_KEY, queryFn: () => engagementService.discipline(), staleTime: 5 * 60_000, retry: false });
    const d = q.data;
    if (q.isPending) return <View style={s.card}><Text style={s.title}>Money discipline</Text><ActivityIndicator color={colors.blue} style={{ marginVertical: 20 }} /></View>;
    if (q.isError || !d) return <Pressable style={s.card} onPress={() => { void q.refetch(); }}><Text style={s.title}>Money discipline</Text><Text style={s.hint}>Couldn’t work this out just now. Tap to try again.</Text></Pressable>;
    const now = d.soFar;
    if (!now) return null;

    const row = (key: keyof Pick<DisciplineScore, 'budget' | 'grow' | 'habits'>, label: string, Icon: typeof Wallet, ink: string) => {
        const part: DisciplinePart = now[key];
        const href = part.setUp === 'budgets' ? '/budgets' : part.setUp === 'grow' ? '/grow/setup' : key === 'budget' ? '/budgets' : null;
        return (
            <Pressable key={key} disabled={!href} onPress={() => href && router.push(href as any)} style={({ pressed }) => [s.part, pressed && { opacity: 0.6 }]} accessibilityRole={href ? 'button' : undefined} accessibilityLabel={`${label}: ${part.xp} of ${part.max} points. ${part.note}`}>
                <View style={[s.icon, { backgroundColor: `${ink}18` }]}><Icon size={18} color={ink} /></View>
                <View style={{ flex: 1, gap: 4 }}>
                    <View style={s.partHead}><Text style={s.partName}>{label}</Text><Text style={s.partXp}>{part.xp}<Text style={s.of}> / {part.max}</Text></Text></View>
                    <View style={s.track}><View style={[s.fill, { backgroundColor: ink, width: `${Math.round((part.xp / part.max) * 100)}%` }]} /></View>
                    <Text style={s.note}>{part.note}</Text>
                </View>
                {!!href && <ChevronRight size={16} color={colors.textFaint} />}
            </Pressable>
        );
    };

    return (
        <View style={s.card}>
            <View style={s.head}>
                <Text style={s.title}>Money discipline</Text>
                <Text style={s.total}>{now.total}<Text style={s.of}> / {d.max} points</Text></Text>
            </View>
            <Text style={s.hint}>{monthName(now.month)} so far. It’s added to your points on {dayName(d.paysOn)}.</Text>
            {row('budget', 'Budget', Wallet, '#0B57D0')}
            {row('grow', 'Grow plan', Sprout, '#16A34A')}
            {row('habits', 'Habits', CalendarCheck, '#F07C12')}
            {!!now.bonus?.xp && <View style={s.partHead}><Text style={s.note}>{now.bonus.note}</Text><Text style={s.partXp}>+{now.bonus.xp}</Text></View>}
            {d.last && (
                <View style={s.last}>
                    <Text style={s.lastText}>{monthName(d.last.month)} earned {d.last.total} points</Text>
                    <Text style={s.note}>Budget {d.last.budget.xp} · Grow {d.last.grow.xp} · Habits {d.last.habits.xp}{d.last.bonus?.xp ? ` · Better than planned ${d.last.bonus.xp}` : ''}</Text>
                </View>
            )}
            <Text style={s.fine}>The closer you are to each target, the more it earns, and doing a little better than planned adds up to 50 more. It is measured against your own plan, never by how much you have. A month of {d.gifts.good}+ also gifts {d.gifts.goodPoints} reward points, {d.gifts.great}+ gifts {d.gifts.greatPoints}.</Text>
        </View>
    );
}

const s = StyleSheet.create({
    card: { backgroundColor: '#FFFFFF', borderRadius: 24, borderWidth: 1, borderColor: '#E5E7EB', paddingHorizontal: 18, paddingVertical: 18, gap: 10, ...cardShadow },
    head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
    title: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#000000' },
    total: { fontFamily: fonts.bodyBold, fontSize: 22, color: '#000000' },
    of: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint },
    hint: { fontFamily: fonts.body, fontSize: 12.5, color: colors.textMuted, lineHeight: 18 },
    part: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
    icon: { width: 38, height: 38, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
    partHead: { flexDirection: 'row', justifyContent: 'space-between' },
    partName: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#000000' },
    partXp: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#000000' },
    track: { height: 7, borderRadius: 4, backgroundColor: '#EEF0F3', overflow: 'hidden' },
    fill: { height: 7, borderRadius: 4 },
    note: { fontFamily: fonts.body, fontSize: 11.5, color: colors.textMuted, lineHeight: 15 },
    last: { backgroundColor: '#F4F8FF', borderRadius: 16, padding: 12, gap: 2 },
    lastText: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#041E49' },
    fine: { fontFamily: fonts.body, fontSize: 11, color: colors.textFaint, lineHeight: 15 },
});
