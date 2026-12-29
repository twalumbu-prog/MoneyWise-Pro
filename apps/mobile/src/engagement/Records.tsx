import { View, Text, StyleSheet } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Award, CalendarDays, Flame, Rocket, Shield, Zap } from 'lucide-react-native';
import { engagementService } from 'core';
import type { PersonalRecords } from 'core';
import { cardShadow } from '../components/home/HomeCard';
import { colors, fonts } from '../theme/tokens';
import { LEAGUE_METALS, Medal } from './Medal';

export const RECORDS_QUERY_KEY = ['records'];
const when = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** Personal records: the most you have ever done, each with its own medal. */
export function Records() {
    const q = useQuery<PersonalRecords>({ queryKey: RECORDS_QUERY_KEY, queryFn: () => engagementService.records(), staleTime: 60_000, retry: false });
    return q.data ? <RecordsCard r={q.data} title="Personal records" mine /> : null;
}

/** The records card, for you or (on a profile) for someone else, where the notes don't tell them what to do. */
export function RecordsCard({ r, title, mine }: { r: PersonalRecords; title: string; mine?: boolean }) {
    const items = [
        { key: 'streak', title: 'Longest streak', value: `${r.longestStreak} day${r.longestStreak === 1 ? '' : 's'}`, note: mine ? 'Your best run' : 'Best run', metal: 'FLAME', shape: 'hexagon' as const, Icon: Flame, none: !r.longestStreak },
        { key: 'week', title: 'Best week', value: r.bestWeek ? `${r.bestWeek.xp} points` : 'Not yet', note: r.bestWeek ? `Week of ${when(r.bestWeek.week)}` : mine ? 'Earn points this week' : 'No points yet', metal: 'SAPPHIRE', shape: 'burst' as const, Icon: Rocket, none: !r.bestWeek },
        { key: 'day', title: 'Busiest day', value: r.bestDay ? `${r.bestDay.actions} action${r.bestDay.actions === 1 ? '' : 's'}` : 'Not yet', note: r.bestDay ? when(r.bestDay.day) : mine ? 'Log something today' : 'Nothing yet', metal: 'PLATINUM', shape: 'circle' as const, Icon: Zap, none: !r.bestDay },
        { key: 'days', title: 'Days active', value: String(r.activeDays), note: 'All time', metal: 'LEAF', shape: 'shield' as const, Icon: CalendarDays, none: !r.activeDays },
        { key: 'league', title: 'Highest league', value: r.bestLeague.name, note: 'Reached', metal: LEAGUE_METALS[r.bestLeague.index], shape: 'shield' as const, Icon: Shield, none: false },
        { key: 'awards', title: 'Awards', value: String(r.awards), note: 'Earned', metal: 'GOLD', shape: 'gem' as const, Icon: Award, none: !r.awards },
    ];
    return (
        <View style={s.card}>
            <Text style={s.title}>{title}</Text>
            <View style={s.grid}>
                {items.map((i) => (
                    <View key={i.key} style={s.cell}>
                        <Medal shape={i.shape} metal={i.metal} Icon={i.Icon} size={62} locked={i.none} />
                        <Text style={s.value} numberOfLines={1}>{i.value}</Text>
                        <Text style={s.name} numberOfLines={1}>{i.title}</Text>
                        <Text style={s.note} numberOfLines={1}>{i.note}</Text>
                    </View>
                ))}
            </View>
        </View>
    );
}

const s = StyleSheet.create({
    card: { backgroundColor: '#FFFFFF', borderRadius: 24, borderWidth: 1, borderColor: '#E5E7EB', paddingHorizontal: 14, paddingVertical: 18, gap: 14, ...cardShadow },
    title: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#000000', paddingHorizontal: 6 },
    grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 16 },
    cell: { width: '33.33%', alignItems: 'center', gap: 2, paddingHorizontal: 4 },
    value: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#000000', marginTop: 6 },
    name: { fontFamily: fonts.bodyMedium, fontSize: 11.5, color: '#000000' },
    note: { fontFamily: fonts.body, fontSize: 10.5, color: colors.textFaint },
});
