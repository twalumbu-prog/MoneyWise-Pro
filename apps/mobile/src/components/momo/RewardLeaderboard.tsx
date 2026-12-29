import { useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import Animated, { Easing, LinearTransition, useReducedMotion } from 'react-native-reanimated';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUp, Check } from 'lucide-react-native';
import { engagementService } from 'core';
import type { Leaderboard, LeaderboardEntry, WaitingFriend } from 'core';
import { useCountUp } from './rewardParts';
import { UserAvatar } from '../UserAvatar';
import { LEADERBOARD_QUERY_KEY } from '../../engagement/Leaderboard';
import { hapticTick } from '../../lib/haptics';
import { colors, fonts, radius } from '../../theme/tokens';

const MOVE_AFTER_MS = 700; // after the slide is on show

export interface Boards { friends: Leaderboard; everyone: Leaderboard }

/** Everyone in your league. Someone who keeps off that board sees their friends instead, so they are still on it. */
const pick = (b: Boards) => (b.everyone.visibility === 'EVERYONE' || !b.friends.friendCount ? b.everyone : b.friends);

type Line = LeaderboardEntry & { was: { xp: number; rank: number } };

function linesOf(before: Boards | null, after: Boards): Line[] {
    const board = pick(after);
    const old = before ? (board.scope === 'friends' ? before.friends : before.everyone) : null;
    const all = [...board.entries];
    if (!all.some((e) => e.me) && board.me.rank != null) all.push({ ...board.me, rank: board.me.rank });
    return all
        .map((e) => {
            const prev = e.me ? old?.me : old?.entries.find((x) => x.userId === e.userId);
            return { ...e, was: { xp: prev?.xp ?? e.xp, rank: prev?.rank ?? e.rank } };
        });
}

function Row({ line, moved, friend, onRemind, busy, unranked }: { line: Line; moved: boolean; friend?: WaitingFriend; onRemind: () => void; busy: boolean; unranked?: boolean }) {
    const reduced = useReducedMotion();
    const xp = useCountUp(line.was.xp, moved ? line.xp : line.was.xp, 0, 900);
    const gain = line.xp - line.was.xp;
    return (
        <Animated.View layout={reduced ? undefined : LinearTransition.duration(450).easing(Easing.out(Easing.cubic))} style={[s.row, line.me && s.rowMe]}>
            <Text style={s.rank}>{unranked ? '' : moved ? line.rank : line.was.rank}</Text>
            <UserAvatar url={line.avatarUrl} name={line.name} size={36} />
            <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={s.name} numberOfLines={1}>{line.me ? 'You' : line.name}</Text>
                {line.me && gain > 0 && <Text style={s.gain}>+{gain} points just now</Text>}
                {!!friend && <Text style={s.waiting} numberOfLines={1}>To classify</Text>}
            </View>
            {!!friend && (
                <Pressable style={[s.remind, friend.reminded && s.reminded]} disabled={friend.reminded || busy} onPress={onRemind} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Remind ${line.name}`}>
                    {busy ? <ActivityIndicator size="small" color="#FFFFFF" /> : friend.reminded
                        ? <><Check size={12} color={colors.textMuted} /><Text style={s.remindedText}>Reminded</Text></>
                        : <Text style={s.remindText}>Remind</Text>}
                </Pressable>
            )}
            <View style={s.xp}><Text style={s.xpText}>{Math.round(xp)}</Text><Text style={s.xpUnit}>points</Text></View>
        </Animated.View>
    );
}

/**
 * The leaderboard slide: everyone in your league. It starts as it stood before this sitting; once on show, your XP counts up
 * and the rows move to their new places. Friends who still have transactions to classify can be sent one reminder a day;
 * any of them who is not on this board is listed under it.
 */
export function RewardLeaderboard({ before, ready: settled, allClassified, active }: { before: Boards | null; ready: boolean; allClassified: boolean; active: boolean }) {
    const qc = useQueryClient();
    const after = useQuery<Boards>({
        queryKey: [...LEADERBOARD_QUERY_KEY, 'reward'],
        queryFn: async () => {
            const [friends, everyone] = await Promise.all([engagementService.leaderboard('friends'), engagementService.leaderboard('everyone')]);
            return { friends, everyone };
        },
        enabled: settled, staleTime: Infinity, gcTime: 0, retry: 1,
    });
    const waitingKey = ['classify-waiting'];
    const waiting = useQuery({ queryKey: waitingKey, queryFn: () => engagementService.waitingFriends(), enabled: settled, gcTime: 0, retry: 1 });
    const [moved, setMoved] = useState(false);
    const [note, setNote] = useState<string | null>(null);
    const ready = !!after.data;
    useEffect(() => {
        if (!ready || !active) return;
        const t = setTimeout(() => { setMoved(true); hapticTick(); }, MOVE_AFTER_MS);
        return () => clearTimeout(t);
    }, [ready, active]);

    const markReminded = (userId: string) => qc.setQueryData<{ friends: WaitingFriend[] }>(waitingKey, (w) => w && { friends: w.friends.map((f) => (f.userId === userId ? { ...f, reminded: true } : f)) });
    const remind = useMutation({
        mutationFn: (f: WaitingFriend) => engagementService.remind(f.userId),
        onSuccess: (r, f) => {
            hapticTick();
            markReminded(f.userId);
            setNote(r.delivered === 'none' ? `${f.name} has these messages switched off` : `Reminder sent to ${f.name.replace(/\.$/, '')}`);
        },
        onError: (e: Error) => { setNote(e.message); void waiting.refetch(); },
    });

    if (!after.data) {
        return after.isError ? <Text style={s.fine}>Couldn’t load the leaderboard.</Text> : <ActivityIndicator color={colors.blue} style={{ marginTop: 24 }} />;
    }
    const board = pick(after.data);
    const friends = waiting.data?.friends ?? [];
    const byId = new Map(friends.map((f) => [f.userId, f]));
    const lines = linesOf(before, after.data);
    const onBoard = new Set(lines.map((l) => l.userId));
    const elsewhere: Line[] = after.data.friends.entries
        .filter((e) => !e.me && byId.has(e.userId) && !onBoard.has(e.userId))
        .map((e) => ({ ...e, was: { xp: e.xp, rank: e.rank } }));
    if (!lines.length) return <Text style={s.fine}>Nobody is on this board yet this week.</Text>;
    const ordered = [...lines].sort((a, b) => (moved ? a.rank - b.rank : a.was.rank - b.was.rank));
    const me = lines.find((l) => l.me);
    const climbed = me ? me.was.rank - me.rank : 0;
    const toRemind = friends.some((f) => !f.reminded);
    const row = (l: Line, unranked?: boolean) => (
        <Row key={l.userId} line={l} moved={moved} unranked={unranked} friend={byId.get(l.userId)} busy={remind.isPending && remind.variables?.userId === l.userId}
            onRemind={() => { const f = byId.get(l.userId); if (f) remind.mutate(f); }} />
    );

    return (
        <View style={{ gap: 8 }}>
            {allClassified && toRemind && (
                <Text style={s.cheer}>{friends.length === 1 ? 'A friend has' : 'Your friends have'} uncategorized transactions. Remind them to classify them.</Text>
            )}
            <View style={s.head}>
                <Text style={s.eyebrow}>{board.scope === 'friends' ? 'FRIENDS' : `${board.league.name.toUpperCase()} LEAGUE`}</Text>
                {moved && climbed > 0 && (
                    <View style={s.climb}><ArrowUp size={12} color="#16A34A" /><Text style={s.climbText}>Up {climbed} place{climbed === 1 ? '' : 's'}</Text></View>
                )}
            </View>
            <View>{ordered.map((l) => row(l))}</View>
            {elsewhere.length > 0 && (
                <>
                    <Text style={s.eyebrow}>FRIENDS TO REMIND</Text>
                    <View>{elsewhere.map((l) => row(l, true))}</View>
                </>
            )}
            {!!note && <Text style={s.note}>{note}</Text>}
            <Text style={s.fine}>Ranked by this week’s discipline points, up to 40 a day.</Text>
        </View>
    );
}

const s = StyleSheet.create({
    cheer: { fontFamily: fonts.bodyMedium, fontSize: 13.5, color: colors.text },
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    eyebrow: { fontFamily: fonts.bodyBold, fontSize: 10, letterSpacing: 0.8, color: colors.textMuted },
    climb: { flexDirection: 'row', alignItems: 'center', gap: 3 },
    climbText: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#16A34A' },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, paddingHorizontal: 6, borderRadius: 14 },
    rowMe: { backgroundColor: '#EAF1FF' },
    rank: { width: 22, textAlign: 'center', fontFamily: fonts.bodyBold, fontSize: 13, color: colors.textMuted },
    name: { fontFamily: fonts.bodyBold, fontSize: 13.5, color: colors.text },
    gain: { fontFamily: fonts.bodyBold, fontSize: 11.5, color: '#16A34A' },
    waiting: { fontFamily: fonts.body, fontSize: 11.5, color: colors.textMuted },
    remind: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, minWidth: 72, height: 30, borderRadius: radius.pill, backgroundColor: colors.blue, paddingHorizontal: 12 },
    reminded: { backgroundColor: '#F1F3F4' },
    remindText: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#FFFFFF' },
    remindedText: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.textMuted },
    xp: { flexDirection: 'row', alignItems: 'baseline', gap: 3, minWidth: 46, justifyContent: 'flex-end' },
    xpText: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text, fontVariant: ['tabular-nums'] },
    xpUnit: { fontFamily: fonts.bodyBold, fontSize: 10, color: colors.textFaint },
    note: { fontFamily: fonts.bodyMedium, fontSize: 12.5, color: colors.blue, textAlign: 'center' },
    fine: { fontFamily: fonts.body, fontSize: 11.5, color: colors.textFaint },
});
