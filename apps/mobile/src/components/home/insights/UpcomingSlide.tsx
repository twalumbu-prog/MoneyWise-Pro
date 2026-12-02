import { useMemo } from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { CalendarPlus, Wallet } from 'lucide-react-native';
import { scheduleService, formatKwacha, type ScheduledItem } from 'core';
import { useAuth } from '../../../context/AuthContext';
import { colors, fonts } from '../../../theme/tokens';
import { slideStyles, TEXT, SUB } from './shared';
import { Opportunities, TINTS } from './Opportunities';

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const at = (day: string) => new Date(`${day}T00:00:00`);
const daysUntil = (due: string, today: string) => Math.round((at(due).getTime() - at(today).getTime()) / 86_400_000);

function when(days: number): string {
    if (days < 0) return `${-days} day${days === -1 ? '' : 's'} overdue`;
    if (days === 0) return 'Due today';
    if (days === 1) return 'Due tomorrow';
    return `In ${days} days`;
}

/** Red when late, amber when it is today or tomorrow, blue otherwise. */
const toneOf = (days: number) => (days < 0 ? { ink: colors.danger, tint: '#FDECEC' } : days <= 1 ? TINTS.amber : TINTS.blue);

/** A tear-off calendar leaf: the month on top, the day large under it. */
function DateTile({ day, ink, big }: { day: string; ink: string; big?: boolean }) {
    const d = at(day);
    return (
        <View style={[s.tile, big && s.tileBig]}>
            <Text style={[s.month, { color: ink }]}>{d.toLocaleDateString('en-GB', { month: 'short' }).slice(0, 3).toUpperCase()}</Text>
            <Text style={[s.date, big && s.dateBig]}>{d.getDate()}</Text>
        </View>
    );
}

/** Coming up: the next payment as the headline, then the two after it. */
export const UpcomingSlide: React.FC = () => {
    const { organizationId } = useAuth();
    const { data, isLoading, isError } = useQuery({ queryKey: ['schedules', organizationId, 'ALL'], queryFn: () => scheduleService.getAll('ALL'), enabled: !!organizationId });

    const today = ymd(new Date());
    const items = useMemo(() => (Array.isArray(data) ? data : []).filter((i: ScheduledItem) => i.status === 'ACTIVE').sort((a, b) => a.next_due_date.localeCompare(b.next_due_date)).slice(0, 3), [data]);

    if (isLoading) return <View style={slideStyles.centre}><ActivityIndicator color={colors.blue} /></View>;
    if (isError) return <View style={slideStyles.centre}><Text style={slideStyles.empty}>Couldn’t load your schedule.</Text></View>;
    if (items.length === 0) {
        return (
            <Opportunities lead="Nothing coming up yet" items={[
                { title: 'Add a bill or subscription', sub: 'Get a reminder before it’s due', href: '/schedules?new=1', Icon: CalendarPlus, ...TINTS.blue },
                { title: 'Set a budget', sub: 'Decide what this month can spend', href: '/budgets', Icon: Wallet, ...TINTS.green },
            ]} />
        );
    }

    const [next, ...later] = items;
    const days = daysUntil(next.next_due_date, today);
    const tone = toneOf(days);
    return (
        <View style={[slideStyles.body, { gap: 8 }]}>
            <View style={[s.next, { backgroundColor: tone.tint }]}>
                <DateTile day={next.next_due_date} ink={tone.ink} big />
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={s.nextTitle} numberOfLines={1}>{next.title}</Text>
                    <Text style={[s.nextWhen, { color: tone.ink }]}>{when(days)}</Text>
                </View>
                <Text style={s.nextAmount} numberOfLines={1}>{formatKwacha(Number(next.amount))}</Text>
            </View>
            {later.map((i) => {
                const d = daysUntil(i.next_due_date, today);
                return (
                    <View key={i.id} style={s.row}>
                        <DateTile day={i.next_due_date} ink={toneOf(d).ink} />
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={s.title} numberOfLines={1}>{i.title}</Text>
                            <Text style={[s.sub, d < 0 && { color: colors.danger }]}>{when(d)}</Text>
                        </View>
                        <Text style={s.amount} numberOfLines={1}>{formatKwacha(Number(i.amount))}</Text>
                    </View>
                );
            })}
        </View>
    );
};

const s = StyleSheet.create({
    next: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 18, padding: 10, paddingRight: 14 },
    tile: { width: 36, height: 36, borderRadius: 10, backgroundColor: '#F4F6FA', alignItems: 'center', justifyContent: 'center' },
    tileBig: { width: 48, height: 50, borderRadius: 13, backgroundColor: '#FFFFFF' },
    month: { fontFamily: fonts.bodyBold, fontSize: 8.5, letterSpacing: 0.6, lineHeight: 11 },
    date: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#000000', lineHeight: 16 },
    dateBig: { fontSize: 20, lineHeight: 24 },
    nextTitle: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#000000' },
    nextWhen: { fontFamily: fonts.bodyMedium, fontSize: 11.5 },
    nextAmount: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#000000' },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 16, paddingRight: 14 },
    title: { fontFamily: fonts.bodyMedium, fontSize: TEXT, color: '#000000' },
    sub: { fontFamily: fonts.body, fontSize: SUB, color: colors.textFaint },
    amount: { fontFamily: fonts.bodyMedium, fontSize: TEXT, color: '#000000' },
});
