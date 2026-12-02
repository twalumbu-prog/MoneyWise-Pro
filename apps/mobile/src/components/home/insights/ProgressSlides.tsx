import { useEffect } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring } from 'react-native-reanimated';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Flame, Gift, PenLine, PiggyBank, Target, Trophy, Zap } from 'lucide-react-native';
import { engagementService } from 'core';
import type { ChallengePath, Leaderboard, LeaderboardEntry, ProgressView } from 'core';
import { UserAvatar } from '../../UserAvatar';
import { PROGRESS_QUERY_KEY } from '../../../engagement/CelebrationHost';
import { LEADERBOARD_QUERY_KEY } from '../../../engagement/Leaderboard';
import { PATH_QUERY_KEY } from '../../../engagement/PathView';
import { colors, fonts } from '../../../theme/tokens';
import { slideStyles, useSlideActive, LEAD, TEXT, SUB } from './shared';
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

const MEDALS = ['🥇', '🥈', '🥉'];

/** Up to three neighbours on the board: the person above you, you, and the person below (the top or bottom of the list shows the next two instead). */
const neighbours = (b: Leaderboard): LeaderboardEntry[] => {
    const list = b.entries;
    const at = list.findIndex((e) => e.me);
    if (at === -1) return b.me.rank != null ? [...list.slice(-2), { ...b.me, rank: b.me.rank }] : list.slice(0, 3);
    const start = Math.max(0, Math.min(at - 1, list.length - 3));
    return list.slice(start, start + 3);
};

/** One person on the board, laid out like the Leaderboard page: place, picture, name, streak and level, today's move, and weekly XP. */
function BoardRow({ e }: { e: LeaderboardEntry }) {
    const router = useRouter();
    return (
        <Pressable style={({ pressed }) => [s.board, e.me && s.boardMe, pressed && { opacity: 0.6 }]} onPress={() => router.push(`/people/${e.userId}` as any)} accessibilityRole="button" accessibilityLabel={`See ${e.me ? 'your' : `${e.name}’s`} profile`}>
            <Text style={s.rank}>{e.xp > 0 && e.rank <= 3 ? MEDALS[e.rank - 1] : e.rank}</Text>
            <UserAvatar url={e.avatarUrl} name={e.name} size={34} />
            <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={s.boardName} numberOfLines={1}>{e.me ? 'You' : e.name}</Text>
                <View style={s.boardSub}>
                    <Flame size={11} color={e.streak > 0 ? '#F97316' : colors.textFaint} fill={e.doneToday ? '#F97316' : 'transparent'} />
                    <Text style={s.sub} numberOfLines={1}>{e.streak} · Level {e.level}{e.friend ? ' · friend' : ''}</Text>
                    {e.moved !== 0 && <View style={s.boardSub}>{e.moved > 0 ? <ArrowUp size={10} color="#16A34A" /> : <ArrowDown size={10} color="#DC2626" />}<Text style={[s.sub, { color: e.moved > 0 ? '#16A34A' : '#DC2626' }]}>{Math.abs(e.moved)}</Text></View>}
                </View>
            </View>
            <View style={s.boardXp}><Text style={s.xpText}>{e.xp}</Text><Text style={s.xpUnit}>XP</Text></View>
        </Pressable>
    );
}

export function LeaderboardSlide() {
    const q = useQuery<Leaderboard>({ queryKey: [...LEADERBOARD_QUERY_KEY, 'everyone'], queryFn: () => engagementService.leaderboard('everyone'), staleTime: 60_000, retry: false });
    const b = q.data;
    if (!b) return <Waiting failed={q.isError} what="leaderboard" />;
    const rows = neighbours(b);
    if (b.me.xp === 0 && rows.length === 0) {
        return (
            <Opportunities lead="You’re not on the board yet this week" items={[
                { title: 'Earn your first XP', sub: 'Log one thing to join the league', href: '/manual-entry', Icon: Trophy, ...TINTS.amber },
            ]} />
        );
    }
    return (
        <View style={s.boardList}>
            {rows.map((e) => <BoardRow key={e.userId} e={e} />)}
        </View>
    );
}

/**
 * A progress bar that fills in whenever its slide comes into view: it starts empty and springs forward to where you are (Animate UI's Progress spring,
 * slowed to stiffness 90, damping 19: about a second, no overshoot). A new value while it is showing springs there too. With reduced motion it just sits at the value.
 */
function ProgressFill({ pct }: { pct: number }) {
    const active = useSlideActive();
    const reduced = useReducedMotion();
    const width = useSharedValue(0);
    useEffect(() => {
        if (reduced) { width.value = pct; return; }
        // Off screen: wait empty, so the next entrance fills from zero.
        if (!active) { width.value = 0; return; }
        width.value = withSpring(pct, { stiffness: 90, damping: 19, overshootClamping: true });
    }, [active, pct, reduced, width]);
    const style = useAnimatedStyle(() => ({ width: `${width.value}%` }));
    return <View style={slideStyles.track}><Animated.View style={[slideStyles.fill, style]} /></View>;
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
                <ProgressFill pct={pct} />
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
    boardList: { gap: 3 },
    // Every row has the same transparent border, so the layout never shifts; only the signed-in row draws it. Rows stay inside the slide (the carousel clips
    // anything outside it), so the outline lines up with the card's own content edges and the content is inset evenly inside it.
    board: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 5, paddingHorizontal: 12, borderRadius: 18, borderWidth: 1, borderColor: 'transparent' },
    boardMe: { borderColor: '#D4D4D8' },
    boardName: { fontFamily: fonts.bodyBold, fontSize: 12.5, color: '#000000' },
    boardSub: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    rank: { width: 24, textAlign: 'center', fontFamily: fonts.bodyBold, fontSize: 13, color: colors.textMuted },
    boardXp: { flexDirection: 'row', alignItems: 'baseline', gap: 3, minWidth: 44, justifyContent: 'flex-end' },
    xpText: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#000000' },
    xpUnit: { fontFamily: fonts.bodyBold, fontSize: 9, color: colors.textFaint },
});
