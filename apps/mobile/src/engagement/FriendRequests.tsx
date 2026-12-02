import { View, Text, Pressable, StyleSheet, Alert, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { engagementService } from 'core';
import { UserAvatar } from '../components/UserAvatar';
import { cardShadow } from '../components/home/HomeCard';
import { colors, fonts, radius } from '../theme/tokens';

export const FRIEND_REQUESTS_KEY = ['friend-requests'];
export const useFriendRequests = () => useQuery({ queryKey: FRIEND_REQUESTS_KEY, queryFn: () => engagementService.friendRequests(), staleTime: 30_000, retry: false });

/** Accept or decline, then refresh everything that lists friends. */
export function useAnswerRequest() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (v: { id: string; accept: boolean }) => engagementService.answerFriendRequest(v.id, v.accept),
        onSettled: () => { for (const key of [FRIEND_REQUESTS_KEY, ['couple'], ['leaderboard'], ['person']]) void qc.invalidateQueries({ queryKey: key }); },
        onError: (e: Error) => { if (Platform.OS === 'web' && typeof window !== 'undefined') window.alert(e.message); else Alert.alert('Friend request', e.message); },
    });
}

/** Take back a request you sent. */
export function useCancelRequest() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (id: string) => engagementService.cancelFriendRequest(id),
        onSettled: () => { for (const key of [FRIEND_REQUESTS_KEY, ['person']]) void qc.invalidateQueries({ queryKey: key }); },
        onError: (e: Error) => { if (Platform.OS === 'web' && typeof window !== 'undefined') window.alert(e.message); else Alert.alert('Friend request', e.message); },
    });
}

/** Requests waiting for you, then the ones you've sent. Draws nothing when there are neither. */
export function FriendRequests() {
    const router = useRouter();
    const data = useFriendRequests().data;
    const list = data?.incoming ?? [];
    const sent = data?.outgoing ?? [];
    const answer = useAnswerRequest();
    const cancel = useCancelRequest();
    if (!list.length && !sent.length) return null;
    return (
        <View style={s.card}>
            {list.length > 0 && <Text style={s.title}>Friend requests</Text>}
            {list.map((r) => (
                <View key={r.id} style={s.row}>
                    <Pressable style={s.who} onPress={() => router.push(`/people/${r.userId}` as any)} accessibilityRole="button" accessibilityLabel={`See ${r.name}’s profile`}>
                        <UserAvatar url={r.avatarUrl} name={r.name} size={40} />
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={s.name} numberOfLines={1}>{r.name}</Text>
                            <Text style={s.sub}>Level {r.level}</Text>
                        </View>
                    </Pressable>
                    <Pressable style={[s.btn, s.yes]} disabled={answer.isPending} onPress={() => answer.mutate({ id: r.id, accept: true })} accessibilityRole="button" accessibilityLabel={`Accept ${r.name}`}><Text style={s.yesText}>Accept</Text></Pressable>
                    <Pressable style={s.btn} disabled={answer.isPending} onPress={() => answer.mutate({ id: r.id, accept: false })} accessibilityRole="button" accessibilityLabel={`Decline ${r.name}`}><Text style={s.noText}>Decline</Text></Pressable>
                </View>
            ))}
            {sent.length > 0 && <Text style={s.title}>Sent</Text>}
            {sent.map((r) => (
                <View key={r.id} style={s.row}>
                    <Pressable style={s.who} onPress={() => router.push(`/people/${r.userId}` as any)} accessibilityRole="button" accessibilityLabel={`See ${r.name}’s profile`}>
                        <UserAvatar url={r.avatarUrl} name={r.name} size={40} />
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={s.name} numberOfLines={1}>{r.name}</Text>
                            <Text style={s.sub}>Waiting for them to accept</Text>
                        </View>
                    </Pressable>
                    <Pressable style={s.btn} disabled={cancel.isPending} onPress={() => cancel.mutate(r.id)} accessibilityRole="button" accessibilityLabel={`Cancel the request to ${r.name}`}><Text style={s.noText}>Cancel</Text></Pressable>
                </View>
            ))}
        </View>
    );
}

const s = StyleSheet.create({
    card: { backgroundColor: '#FFFFFF', borderRadius: 24, borderWidth: 1, borderColor: '#E5E7EB', paddingHorizontal: 14, paddingVertical: 14, gap: 8, ...cardShadow },
    title: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#000000' },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    who: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0 },
    name: { fontFamily: fonts.bodyBold, fontSize: 13.5, color: '#000000' },
    sub: { fontFamily: fonts.body, fontSize: 11.5, color: colors.textMuted },
    btn: { borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 7, borderWidth: 1, borderColor: colors.borderStrong },
    yes: { backgroundColor: colors.blue, borderColor: colors.blue },
    yesText: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#FFFFFF' },
    noText: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.textMuted },
});
