import { useEffect, useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ChevronRight, Clock, Flame, Globe, Lock, Minus, Search, Share2, Shield, UserPlus, Users, Check } from 'lucide-react-native';
import { LEAGUE_METALS, Medal } from './Medal';
import { LinkAccounts } from './LinkAccounts';
import { FriendRequests } from './FriendRequests';
import { openShareCard } from './shareCard';
import { engagementService } from 'core';
import type { Leaderboard as Board, LeaderboardEntry, LeaderboardScope, LeaderboardVisibility } from 'core';
import { UserAvatar } from '../components/UserAvatar';
import { cardShadow } from '../components/home/HomeCard';
import { colors, fonts, radius } from '../theme/tokens';

export const LEADERBOARD_QUERY_KEY = ['leaderboard'];
/** "3 days" or "5 hours" until the week closes. */
const timeLeft = (endsAt: string) => {
    const hours = Math.max(0, Math.ceil((Date.parse(endsAt) - Date.now()) / 3_600_000));
    return hours >= 48 ? `${Math.floor(hours / 24)} days left` : hours > 1 ? `${hours} hours left` : 'Closing soon';
};
/** What today has done to your place. */
const todayLine = (b: Board) => {
    if (b.league.viewing !== b.league.index) return 'You’re looking at another league';
    if (b.me.rank == null) return 'You’re hidden from this board.';
    if (b.me.moved > 0) return `Up ${b.me.moved} place${b.me.moved === 1 ? '' : 's'} today`;
    if (b.me.moved < 0) return `Down ${-b.me.moved} place${b.me.moved === -1 ? '' : 's'} today`;
    return 'Same place as this morning';
};
const MEDALS = ['🥇', '🥈', '🥉'];
const AUDIENCES: { value: LeaderboardVisibility; label: string; hint: string; Icon: typeof Globe }[] = [
    { value: 'EVERYONE', label: 'Everyone', hint: 'All MoneyWise users can see your profile and ask to be friends.', Icon: Globe },
    { value: 'FRIENDS', label: 'Friends', hint: 'Only your partners and friends can see your profile.', Icon: Users },
    { value: 'PRIVATE', label: 'Private', hint: 'Nobody sees your streak or records. You can still see theirs.', Icon: Lock },
];

/** Find people by name and open their profile, where the friend request is sent. Only people who chose to be seen by everyone appear. */
function FriendSearch() {
    const router = useRouter();
    const [text, setText] = useState('');
    const [term, setTerm] = useState('');
    useEffect(() => { const t = setTimeout(() => setTerm(text.trim()), 350); return () => clearTimeout(t); }, [text]);
    const r = useQuery({ queryKey: ['friend-search', term], queryFn: () => engagementService.searchPeople(term), enabled: term.length >= 2, staleTime: 30_000, retry: false });
    return (
        <View style={{ gap: 8 }}>
            <View style={s.search}>
                <Search size={16} color={colors.textMuted} />
                <TextInput style={s.searchInput} value={text} onChangeText={setText} placeholder="Search for a friend by name" placeholderTextColor={colors.textFaint} autoCapitalize="none" autoCorrect={false} returnKeyType="search" accessibilityLabel="Search for a friend by name" />
            </View>
            {term.length >= 2 && (r.isPending ? <ActivityIndicator color={colors.blue} /> : r.isError ? <Text style={s.muted}>Couldn’t search just now.</Text> : r.data!.people.length === 0 ? (
                <Text style={s.muted}>Nobody found. They may have chosen to keep their profile to friends, or you can send them an invite code.</Text>
            ) : (
                <View style={s.card}>
                    {r.data!.people.map((p) => (
                        <Pressable key={p.userId} style={({ pressed }) => [s.row, pressed && { opacity: 0.6 }]} onPress={() => router.push(`/people/${p.userId}` as any)} accessibilityRole="button" accessibilityLabel={`See ${p.name}’s profile`}>
                            <UserAvatar url={p.avatarUrl} name={p.name} size={40} />
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text style={s.name} numberOfLines={1}>{p.name}</Text>
                                <Text style={s.sub} numberOfLines={1}>Level {p.level} · {p.league} League</Text>
                            </View>
                            <Text style={s.found}>{p.friend ? 'Friends' : p.request === 'SENT' ? 'Requested' : p.request === 'RECEIVED' ? 'Wants to be friends' : 'View'}</Text>
                            <ChevronRight size={14} color="#000000" />
                        </Pressable>
                    ))}
                </View>
            ))}
        </View>
    );
}

/** The streak leaderboard: everyone or just friends, who can see you, and a friendly nudge for a friend who hasn't been in today. */
export function Leaderboard() {
    const router = useRouter();
    const qc = useQueryClient();
    const [scope, setScope] = useState<LeaderboardScope>('everyone');
    const [note, setNote] = useState<string | null>(null);
    // null = your own league; a number = another league you opened to look at.
    const [viewing, setViewing] = useState<number | null>(null);
    const q = useQuery<Board>({ queryKey: [...LEADERBOARD_QUERY_KEY, scope, viewing], queryFn: () => engagementService.leaderboard(scope, scope === 'everyone' && viewing !== null ? viewing : undefined), staleTime: 30_000, retry: false, placeholderData: (prev) => prev });
    const refresh = () => { void qc.invalidateQueries({ queryKey: LEADERBOARD_QUERY_KEY }); };
    const visibility = useMutation({
        mutationFn: (v: LeaderboardVisibility) => engagementService.setLeaderboardVisibility(v),
        onSuccess: () => { setNote(null); refresh(); },
        onError: (e: Error) => setNote(e.message),
    });
    const nudge = useMutation({
        mutationFn: (e: LeaderboardEntry) => engagementService.nudge(e.userId),
        onSuccess: (r, e) => { setNote(r.delivered === 'none' ? `Nudge saved, but ${e.name} has these messages switched off.` : `Nudge sent to ${e.name}.`); refresh(); },
        onError: (e: Error) => { setNote(e.message); refresh(); },
    });

    const b = q.data;
    const current = b?.visibility ?? 'EVERYONE';
    const Row = (e: LeaderboardEntry) => (
        <Pressable key={e.userId} style={({ pressed }) => [s.row, e.me && s.rowMe, pressed && { opacity: 0.6 }]} onPress={() => router.push(`/people/${e.userId}` as any)} accessibilityRole="button" accessibilityLabel={`See ${e.me ? 'your' : `${e.name}’s`} profile`}>
            <Text style={s.rank}>{e.xp > 0 && e.rank <= 3 ? MEDALS[e.rank - 1] : e.rank}</Text>
            <UserAvatar url={e.avatarUrl} name={e.name} size={40} />
            <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={s.name} numberOfLines={1}>{e.me ? 'You' : e.name}</Text>
                <View style={s.subRow}>
                    <Flame size={12} color={e.streak > 0 ? '#F97316' : colors.textFaint} fill={e.doneToday ? '#F97316' : 'transparent'} />
                    <Text style={s.sub} numberOfLines={1}>{e.streak} · Level {e.level}{e.friend && scope === 'everyone' ? ' · friend' : ''}</Text>
                    {e.moved !== 0 && <View style={s.subRow}>{e.moved > 0 ? <ArrowUp size={11} color="#16A34A" /> : <ArrowDown size={11} color="#DC2626" />}<Text style={[s.sub, { color: e.moved > 0 ? '#16A34A' : '#DC2626' }]}>{Math.abs(e.moved)}</Text></View>}
                </View>
            </View>
            {scope === 'friends' && !e.me && (e.canNudge || e.nudgedToday) && (
                <Pressable style={[s.nudge, e.nudgedToday && s.nudged]} disabled={!e.canNudge || nudge.isPending} onPress={() => nudge.mutate(e)} accessibilityRole="button" accessibilityLabel={`Nudge ${e.name}`}>
                    {e.nudgedToday ? <Check size={13} color={colors.textMuted} /> : <Text style={s.nudgeText}>Nudge</Text>}
                </Pressable>
            )}
            <View style={s.xp}><Text style={s.xpText}>{e.xp}</Text><Text style={s.xpUnit}>points</Text></View>
            <ChevronRight size={14} color="#000000" />
        </Pressable>
    );

    const league = b?.league;
    const inZone = (z: LeaderboardEntry['zone']) => b?.entries.filter((e) => e.zone === z) ?? [];
    const lastUp = inZone('UP').at(-1)?.userId, firstDown = inZone('DOWN')[0]?.userId;

    return (
        <View style={{ gap: 16 }}>
            <FriendRequests />
            {league && scope === 'everyone' && (
                <View style={s.league}>
                    <View style={s.shields}>
                        {league.all.map((n, i) => (
                            <Pressable key={n} onPress={() => setViewing(i === league.index ? null : i)} accessibilityRole="button" accessibilityLabel={`See the ${n} league`} accessibilityState={{ selected: i === league.viewing }}>
                                <Medal shape="shield" metal={LEAGUE_METALS[i]} Icon={Shield} size={i === league.viewing ? 66 : 38} locked={i > league.index} />
                            </Pressable>
                        ))}
                    </View>
                    <Text style={s.leagueName}>{league.viewingName} League</Text>
                    {league.viewing !== league.index && <Text style={s.hint}>You’re looking at another league. Tap your own shield to come back.</Text>}
                    <Text style={s.hint}>{[league.promoteXp != null ? `${league.promoteXp}+ points this week moves you up` : 'The top league', league.stayXp != null ? `under ${league.stayXp} moves you down` : 'you can’t fall from here'].join(' · ')}</Text>
                    <Text style={s.hint}>Tap a shield to see how the other leagues are doing.</Text>
                </View>
            )}
            {b && league && (
                <View style={s.today}>
                    <View style={{ flex: 1 }}>
                        <Text style={s.todayTitle}>Today</Text>
                        <View style={s.subRow}>{b.me.moved > 0 ? <ArrowUp size={14} color="#16A34A" /> : b.me.moved < 0 ? <ArrowDown size={14} color="#DC2626" /> : <Minus size={14} color={colors.textMuted} />}<Text style={s.todayText}>{todayLine(b)}</Text></View>
                    </View>
                    <View style={s.timer}><Clock size={13} color="#041E49" /><Text style={s.timerText}>{timeLeft(league.endsAt)}</Text></View>
                </View>
            )}
            <FriendSearch />
            <View style={s.toggle}>
                {(['everyone', 'friends'] as const).map((v) => (
                    <Pressable key={v} style={[s.toggleBtn, scope === v && s.toggleOn]} onPress={() => { setScope(v); setNote(null); }} accessibilityRole="button" accessibilityState={{ selected: scope === v }}>
                        {v === 'everyone' ? <Globe size={13} color={scope === v ? '#041E49' : colors.textMuted} /> : <Users size={13} color={scope === v ? '#041E49' : colors.textMuted} />}
                        <Text style={[s.toggleText, scope === v && s.toggleTextOn]}>{v === 'everyone' ? 'Worldwide' : 'Friends'}</Text>
                    </Pressable>
                ))}
            </View>

            <Text style={s.muted}>{scope === 'everyone' ? 'Everyone on MoneyWise in your league, by this week’s points' : 'You, your partners and friends, by this week’s points'}. Tap someone to see their profile.</Text>

            {note && <Text style={s.note}>{note}</Text>}

            {q.isPending ? <ActivityIndicator color={colors.blue} style={{ marginTop: 24 }} /> : q.isError || !b ? (
                <Pressable onPress={() => { void q.refetch(); }}><Text style={s.muted}>Couldn’t load the leaderboard. Tap to try again.</Text></Pressable>
            ) : (
                <>
                    {!b.chosen && b.visibility === 'EVERYONE' && (
                        <View style={s.notice}>
                            <Text style={s.noticeTitle}>You’re on the leaderboard</Text>
                            <Text style={s.hint}>Other MoneyWise users can see your first name, last initial, picture, streak, level, league, records and awards, and can send you a friend request. Never any money. Change it below at any time.</Text>
                            <Pressable style={s.noticeBtn} onPress={() => visibility.mutate('EVERYONE')}><Text style={s.noticeBtnText}>That’s fine</Text></Pressable>
                        </View>
                    )}

                    <View style={s.card}>
                        {b.entries.length === 0 || (scope === 'friends' && b.friendCount === 0) ? (
                            <Text style={s.muted}>{scope === 'friends' ? 'Add a friend to compare streaks and cheer each other on.' : 'Nobody has earned points in this league yet.'}</Text>
                        ) : b.entries.map((e) => (
                            <View key={e.userId}>
                                {e.userId === firstDown && <Text style={[s.zone, { color: '#DC2626' }]}>▼ Drop zone</Text>}
                                {Row(e)}
                                {e.userId === lastUp && <Text style={[s.zone, { color: '#16A34A' }]}>▲ Promotion zone</Text>}
                            </View>
                        ))}
                        {scope === 'everyone' && !b.entries.some((e) => e.me) && (
                            b.me.rank != null ? <>{b.entries.length > 0 && <View style={s.gap} />}{Row({ ...b.me, rank: b.me.rank })}</>
                                : league && league.viewing !== league.index ? null : <Text style={s.hint}>You’re not shown to everyone. Your week: {b.me.xp} points.</Text>
                        )}
                    </View>

                    <View style={s.actions}>
                        <Pressable style={s.action} onPress={() => openShareCard()} accessibilityRole="button"><Share2 size={16} color={colors.blue} /><Text style={s.actionText}>Share my streak</Text></Pressable>
                        <Pressable style={s.action} onPress={() => router.push('/couple' as any)} accessibilityRole="button"><UserPlus size={16} color={colors.blue} /><Text style={s.actionText}>Add a friend</Text></Pressable>
                    </View>

                    <Text style={s.fine}>Discipline points this week: from categorising, logging, saving, planning bills, setting budgets, tracking debts and checking in, up to 40 a day. Never from how much money you have or move.</Text>

                    <LinkAccounts onChanged={refresh} />

                    <View style={s.card}>
                        <Text style={s.cardTitle}>Who can see your profile</Text>
                        <View style={s.chips}>
                            {AUDIENCES.map(({ value, label, Icon }) => (
                                <Pressable key={value} style={[s.chip, current === value && s.chipOn]} disabled={visibility.isPending} onPress={() => visibility.mutate(value)} accessibilityRole="button" accessibilityState={{ selected: current === value }}>
                                    <Icon size={14} color={current === value ? '#FFFFFF' : colors.textMuted} />
                                    <Text style={[s.chipText, current === value && s.chipTextOn]}>{label}</Text>
                                </Pressable>
                            ))}
                        </View>
                        <Text style={s.hint}>{AUDIENCES.find((a) => a.value === current)!.hint}</Text>
                    </View>
                </>
            )}
        </View>
    );
}

const s = StyleSheet.create({
    toggle: { flexDirection: 'row', alignSelf: 'center', backgroundColor: '#F1F3F4', borderRadius: radius.pill, padding: 3 },
    toggleBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 20, paddingVertical: 7, borderRadius: radius.pill },
    toggleOn: { backgroundColor: '#D3E3FD' },
    toggleText: { fontFamily: fonts.bodyBold, fontSize: 12.5, color: colors.textMuted },
    toggleTextOn: { color: '#041E49' },
    search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#F1F3F4', borderRadius: radius.pill, paddingHorizontal: 14, minHeight: 44 },
    searchInput: { flex: 1, fontFamily: fonts.body, fontSize: 14, color: '#000000', paddingVertical: 8 },
    found: { fontFamily: fonts.bodyBold, fontSize: 11.5, color: colors.blue },
    note: { fontFamily: fonts.bodyMedium, fontSize: 12.5, color: colors.blue, textAlign: 'center' },
    muted: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, textAlign: 'center', paddingVertical: 8 },
    hint: { textAlign: 'center', fontFamily: fonts.body, fontSize: 12.5, color: colors.textMuted, lineHeight: 18 },
    notice: { backgroundColor: '#EAF1FF', borderRadius: 20, padding: 16, gap: 8 },
    noticeTitle: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#041E49' },
    noticeBtn: { alignSelf: 'flex-start', backgroundColor: colors.blue, borderRadius: radius.pill, paddingHorizontal: 16, paddingVertical: 8 },
    noticeBtnText: { fontFamily: fonts.bodyBold, fontSize: 12.5, color: '#FFFFFF' },
    card: { backgroundColor: '#FFFFFF', borderRadius: 24, borderWidth: 1, borderColor: '#E5E7EB', paddingHorizontal: 14, paddingVertical: 14, gap: 4, ...cardShadow },
    cardTitle: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#000000', marginBottom: 6 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, paddingHorizontal: 6, borderRadius: 16 },
    rowMe: { backgroundColor: '#EAF1FF' },
    rank: { width: 28, textAlign: 'center', fontFamily: fonts.bodyBold, fontSize: 14, color: colors.textMuted },
    name: { fontFamily: fonts.bodyBold, fontSize: 13.5, color: '#000000' },
    sub: { fontFamily: fonts.body, fontSize: 11.5, color: colors.textMuted, marginTop: 1 },
    subRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    xp: { flexDirection: 'row', alignItems: 'baseline', gap: 3, minWidth: 48, justifyContent: 'flex-end' },
    xpText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#000000' },
    xpUnit: { fontFamily: fonts.bodyBold, fontSize: 10, color: colors.textFaint },
    league: { alignItems: 'center', gap: 6 },
    shields: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
    leagueName: { fontFamily: fonts.advercase, fontSize: 24, color: '#000000', marginTop: 4 },
    today: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#FFFFFF', borderRadius: 20, borderWidth: 1, borderColor: '#E5E7EB', padding: 14, ...cardShadow },
    todayTitle: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#000000', marginBottom: 2 },
    todayText: { fontFamily: fonts.bodyMedium, fontSize: 12.5, color: colors.textMuted },
    timer: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#D3E3FD', borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 7 },
    timerText: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#041E49' },
    zone: { fontFamily: fonts.bodyBold, fontSize: 11, textAlign: 'center', paddingVertical: 6, letterSpacing: 0.4 },
    fine: { fontFamily: fonts.body, fontSize: 11, color: colors.textFaint, textAlign: 'center', lineHeight: 15 },
    nudge: { minWidth: 58, alignItems: 'center', borderRadius: radius.pill, borderWidth: 1, borderColor: colors.borderStrong, paddingHorizontal: 12, paddingVertical: 6 },
    nudged: { backgroundColor: '#F1F3F4', borderColor: '#F1F3F4' },
    nudgeText: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.blue },
    gap: { height: 1, backgroundColor: '#E5E7EB', marginVertical: 4 },
    actions: { flexDirection: 'row', gap: 10 },
    action: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 46, borderRadius: radius.pill, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E5E7EB' },
    actionText: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.blue },
    chips: { flexDirection: 'row', gap: 8, marginBottom: 6 },
    chip: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 9, borderRadius: radius.pill, backgroundColor: '#F1F3F4' },
    chipOn: { backgroundColor: colors.blue },
    chipText: { fontFamily: fonts.bodyBold, fontSize: 12.5, color: colors.textMuted },
    chipTextOn: { color: '#FFFFFF' },
});
