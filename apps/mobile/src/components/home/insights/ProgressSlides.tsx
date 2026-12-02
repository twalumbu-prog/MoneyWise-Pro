import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Flame, Gift, PenLine, PiggyBank, Shield, Target, Trophy, UserPlus, Zap } from 'lucide-react-native';
import { engagementService } from 'core';
import type { ChallengePath, Leaderboard, ProgressView } from 'core';
import { PROGRESS_QUERY_KEY } from '../../../engagement/CelebrationHost';
import { LEADERBOARD_QUERY_KEY } from '../../../engagement/Leaderboard';
import { PATH_QUERY_KEY } from '../../../engagement/PathView';
import { useFriendRequests } from '../../../engagement/FriendRequests';
import { colors, fonts } from '../../../theme/tokens';
import { slideStyles, LEAD, TEXT, SUB } from './shared';
import { Opportunities, TINTS } from './Opportunities';

/** The three habit slides on Home's card: where you are on the leaderboard, your progress, and your next challenge. */
const Waiting = ({ failed, what }: { failed: boolean; what: string }) => (
    <View style={slideStyles.centre}>{failed ? <Text style={slideStyles.empty}>Couldn’t load your {what}.</Text> : <ActivityIndicator color={colors.blue} />}</View>
);

const Line = ({ icon, name, sub, end }: { icon: React.ReactNode; name: string; sub?: string; end?: React.ReactNode }) => (
    <View style={s.row}>
        <View style={s.lead}>{icon}</View>
        <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.name} numberOfLines={1}>{name}</Text>
            {!!sub && <Text style={s.sub} numberOfLines={1}>{sub}</Text>}
        </View>
        {end}
    </View>
);

export function LeaderboardSlide() {
    const q = useQuery<Leaderboard>({ queryKey: [...LEADERBOARD_QUERY_KEY, 'everyone'], queryFn: () => engagementService.leaderboard('everyone'), staleTime: 60_000, retry: false });
    const requests = useFriendRequests().data?.incoming.length ?? 0;
    const b = q.data;
    if (!b) return <Waiting failed={q.isError} what="leaderboard" />;
    const { rank, moved, xp } = b.me;
    if (xp === 0 && b.friendCount === 0 && requests === 0) {
        return (
            <Opportunities lead="You’re not on the board yet this week" items={[
                { title: 'Earn your first XP', sub: 'Log one thing to join the league', href: '/manual-entry', Icon: Trophy, ...TINTS.amber },
                { title: 'Add a friend', sub: 'Compare streaks and cheer each other on', href: '/couple', Icon: UserPlus, ...TINTS.blue },
            ]} />
        );
    }
    return (
        <View style={slideStyles.body}>
            <Line icon={<Shield size={18} color={colors.blue} />} name={rank == null ? `${b.league.name} League` : `#${rank} in ${b.league.name} League`} sub={`${xp} XP this week`}
                end={moved !== 0 ? <View style={s.moved}>{moved > 0 ? <ArrowUp size={12} color="#16A34A" /> : <ArrowDown size={12} color="#DC2626" />}<Text style={[s.value, { color: moved > 0 ? '#16A34A' : '#DC2626' }]}>{Math.abs(moved)}</Text></View> : undefined} />
            {requests > 0
                ? <Line icon={<UserPlus size={18} color={colors.blue} />} name={`${requests} friend request${requests === 1 ? '' : 's'}`} sub="Open the leaderboard to answer" />
                : <Line icon={<UserPlus size={18} color={colors.textMuted} />} name={b.friendCount ? `${b.friendCount} friend${b.friendCount === 1 ? '' : 's'}` : 'Add your first friend'} sub="Tap someone on the board to see their profile" />}
        </View>
    );
}

export function ProgressSlide() {
    const q = useQuery<ProgressView>({ queryKey: PROGRESS_QUERY_KEY, queryFn: () => engagementService.progress(), staleTime: 30_000, retry: false });
    const p = q.data;
    if (!p) return <Waiting failed={q.isError} what="progress" />;
    if (p.xp === 0 && p.streak.current === 0) {
        return (
            <Opportunities lead="Your first award is one step away" items={[
                { title: 'Log a transaction', sub: 'Starts your streak and earns XP', href: '/manual-entry', Icon: PenLine, ...TINTS.blue },
                { title: 'Try Tiny start', sub: 'Save on 7 days, even K1 counts', href: '/savings?tab=challenges', Icon: PiggyBank, ...TINTS.green },
            ]} />
        );
    }
    const span = Math.max(1, (p.level.nextAt ?? p.level.thisAt + 1) - p.level.thisAt);
    const pct = p.level.nextAt === null ? 100 : Math.min(100, Math.max(0, Math.round(((p.xp - p.level.thisAt) / span) * 100)));
    return (
        <View style={slideStyles.body}>
            <View style={{ gap: 4 }}>
                <Line icon={<Zap size={18} color={colors.blue} />} name={`Level ${p.level.level} · ${p.xp} XP`} sub={p.level.nextAt === null ? 'Top level reached' : `${p.level.toNext} XP to level ${p.level.level + 1}`} />
                <View style={slideStyles.track}><View style={[slideStyles.fill, { width: `${pct}%` }]} /></View>
            </View>
            <Line icon={<Flame size={18} color="#F97316" fill={p.streak.doneToday ? '#F97316' : 'transparent'} />} name={`${p.streak.current}-day streak`} sub={p.streak.doneToday ? 'Counted today' : 'Log, confirm or save to count today'} />
        </View>
    );
}

export function ChallengeSlide() {
    const q = useQuery<ChallengePath>({ queryKey: PATH_QUERY_KEY, queryFn: () => engagementService.path(), staleTime: 30_000, retry: false });
    const p = q.data;
    if (!p) return <Waiting failed={q.isError} what="challenges" />;
    const quarter = p.quarters.find((x) => x.quarter === p.current);
    const step = quarter?.steps.find((x) => x.status === 'CURRENT');
    if (!quarter || !step) return <View style={slideStyles.centre}><Text style={slideStyles.emptyTitle}>Path complete</Text><Text style={slideStyles.empty}>You walked the whole challenge path.</Text></View>;
    return (
        <View style={slideStyles.body}>
            <View style={{ gap: 4 }}>
                <Line icon={step.chest ? <Gift size={18} color="#B27B00" /> : <Target size={18} color={colors.blue} />} name={step.title} sub={`Quarter ${quarter.quarter} · ${quarter.name}`} end={<Text style={s.value}>{step.have}/{step.need}</Text>} />
                <View style={slideStyles.track}><View style={[slideStyles.fill, { width: `${Math.min(100, Math.round((step.have / step.need) * 100))}%` }]} /></View>
            </View>
            <Text style={s.sub}>+{step.xp} bonus XP{step.chest ? ' and a streak freeze' : ''}</Text>
        </View>
    );
}

const s = StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 32 },
    lead: { width: LEAD, alignItems: 'center' },
    name: { fontFamily: fonts.bodyMedium, fontSize: TEXT, color: '#000000' },
    sub: { fontFamily: fonts.body, fontSize: SUB, color: colors.textFaint },
    value: { fontFamily: fonts.bodyBold, fontSize: TEXT, color: '#000000' },
    moved: { flexDirection: 'row', alignItems: 'center', gap: 2 },
});
