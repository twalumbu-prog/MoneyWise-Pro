import { View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Flame, Trophy } from 'lucide-react-native';
import { engagementService } from 'core';
import type { Leaderboard, LeaderboardEntry } from 'core';
import { UserAvatar } from '../../UserAvatar';
import { LEADERBOARD_QUERY_KEY } from '../../../engagement/Leaderboard';
import { colors, fonts } from '../../../theme/tokens';
import { slideStyles, SUB, TEXT, SUB_INK } from './shared';
import { Opportunities, TINTS } from './Opportunities';

/** Home's card: where you are on the leaderboard. */
const Waiting = ({ failed, what }: { failed: boolean; what: string }) => (
    <View style={slideStyles.centre}>{failed ? <Text style={slideStyles.empty}>Couldn’t load your {what}.</Text> : <ActivityIndicator color={colors.blue} />}</View>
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
            <View style={s.boardXp}><Text style={s.xpText}>{e.xp}</Text><Text style={s.xpUnit}>points</Text></View>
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
                { title: 'Earn your first points', sub: 'Log one thing to join the league', href: '/manual-entry', Icon: Trophy, ...TINTS.amber },
            ]} />
        );
    }
    return (
        <View style={s.boardList}>
            {rows.map((e) => <BoardRow key={e.userId} e={e} />)}
        </View>
    );
}

const s = StyleSheet.create({
    sub: { fontFamily: fonts.body, fontSize: SUB, color: SUB_INK },
    moved: { flexDirection: 'row', alignItems: 'center', gap: 2 },
    boardList: { gap: 3 },
    // Every row has the same transparent border, so the layout never shifts; only the signed-in row draws it. Rows stay inside the slide (the carousel clips
    // anything outside it), so the outline lines up with the card's own content edges and the content is inset evenly inside it.
    board: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 5, paddingHorizontal: 12, borderRadius: 18, borderWidth: 1, borderColor: 'transparent' },
    boardMe: { borderColor: '#D4D4D8' },
    boardName: { fontFamily: fonts.bodyBold, fontSize: TEXT, color: '#000000' },
    boardSub: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    rank: { width: 24, textAlign: 'center', fontFamily: fonts.bodyBold, fontSize: 13, color: colors.textMuted },
    boardXp: { flexDirection: 'row', alignItems: 'baseline', gap: 3, minWidth: 44, justifyContent: 'flex-end' },
    xpText: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#000000' },
    xpUnit: { fontFamily: fonts.bodyBold, fontSize: SUB, color: SUB_INK },
});
