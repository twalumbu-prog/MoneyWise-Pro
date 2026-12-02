import { useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, TextInput, ActivityIndicator, Alert, Platform, RefreshControl } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Check, Flame, Heart, Link2, Trophy, UserPlus } from 'lucide-react-native';
import { coupleService, engagementService } from 'core';
import type { Friend, PartnerKind } from 'core';
import { useGoBack } from '../src/hooks/useGoBack';
import { FriendRequests, FRIEND_REQUESTS_KEY } from '../src/engagement/FriendRequests';
import { UserAvatar } from '../src/components/UserAvatar';
import { colors, fonts, radius } from '../src/theme/tokens';
import { cardShadow } from '../src/components/home/HomeCard';

const say = (message: string) => { if (Platform.OS === 'web' && typeof window !== 'undefined') window.alert(message); else Alert.alert('Partners', message); };

/**
 * Partners and friends: requests waiting for you, then everyone you're connected with. Tapping a person opens their profile
 * (streak, records, awards, nudge, and the page you share). Nothing about money is shared until you choose it there.
 */
export default function PartnersScreen() {
    const insets = useSafeAreaInsets();
    const goBack = useGoBack();
    const router = useRouter();
    const qc = useQueryClient();
    const [code, setCode] = useState('');
    const [entering, setEntering] = useState(false);

    const q = useQuery({ queryKey: ['couple', 'friends'], queryFn: () => engagementService.friends(), retry: false });
    const refresh = () => { void qc.invalidateQueries({ queryKey: ['couple'] }); };
    const fail = (e: Error) => say(e.message);
    const opened = (r: { id: string }) => { refresh(); router.push(`/couple/${r.id}?setup=1` as any); };

    const create = useMutation({ mutationFn: (kind: PartnerKind) => coupleService.create(kind), onSuccess: opened, onError: fail });
    const join = useMutation({ mutationFn: () => coupleService.join(code.trim()), onSuccess: (r) => { setCode(''); setEntering(false); opened(r); }, onError: fail });
    const nudge = useMutation({
        mutationFn: (p: Friend) => engagementService.nudge(p.userId),
        onSuccess: (r, p) => { say(r.delivered === 'none' ? `Nudge saved, but ${p.name} has these messages switched off.` : `Nudge sent to ${p.name}.`); refresh(); },
        onError: (e: Error) => { say(e.message); refresh(); },
    });

    const friends = q.data?.friends ?? [];
    const invites = q.data?.invites ?? [];
    const hasCouple = friends.some((p) => p.kind === 'COUPLE') || invites.some((p) => p.kind === 'COUPLE');

    return (
        <View style={styles.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
                <Pressable style={styles.iconBtn} onPress={() => goBack()} accessibilityRole="button" accessibilityLabel="Go back"><ChevronLeft size={20} color={colors.textMuted} /></Pressable>
                <Text style={styles.pageTitle}>Partners</Text>
            </View>

            <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + 32 }]} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
                refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { void q.refetch(); void qc.invalidateQueries({ queryKey: FRIEND_REQUESTS_KEY }); }} tintColor={colors.blue} />}>
                <FriendRequests />

                {q.isPending ? <ActivityIndicator color={colors.blue} style={{ marginTop: 40 }} /> : (q.isError || !Array.isArray(q.data?.friends)) ? (
                    <Pressable onPress={() => { void q.refetch(); }}><Text style={styles.muted}>Couldn’t load your partners. Tap to try again.</Text></Pressable>
                ) : (
                    <>
                        {friends.length === 0 ? (
                            <View style={[styles.card, { alignItems: 'center' }]}>
                                <View style={styles.badge}><Heart size={20} color={colors.blue} /></View>
                                <Text style={styles.title}>Connected, not merged</Text>
                                <Text style={[styles.body, { textAlign: 'center' }]}>Add your partner or a friend to keep each other accountable. Your accounts stay private, and nothing about your money is shared by default.</Text>
                            </View>
                        ) : (
                            <View style={styles.card}>
                                <View style={styles.cardHead}><Text style={styles.cardTitle}>Your friends</Text><Text style={styles.hint}>{friends.length}</Text></View>
                                {friends.map((p, i) => (
                                    <Pressable key={p.userId} onPress={() => router.push(`/people/${p.userId}` as any)} style={({ pressed }) => [styles.row, i > 0 && styles.rowBorder, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel={`See ${p.name}’s profile`}>
                                        <UserAvatar url={p.avatarUrl} name={p.name} size={46} />
                                        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                                            <View style={styles.nameRow}>
                                                <Text style={styles.rowName} numberOfLines={1}>{p.name}</Text>
                                                {p.kind === 'COUPLE' && <Heart size={13} color="#E11D48" fill="#E11D48" />}
                                            </View>
                                            {p.streak === null ? <Text style={styles.hint}>Keeps their streak private</Text> : (
                                                <View style={styles.nameRow}>
                                                    <Flame size={12} color={p.streak > 0 ? '#F97316' : colors.textFaint} fill={p.doneToday ? '#F97316' : 'transparent'} />
                                                    <Text style={styles.hint}>{p.streak} · Level {p.level}</Text>
                                                </View>
                                            )}
                                        </View>
                                        {(p.canNudge || p.nudgedToday) && (
                                            <Pressable style={[styles.nudge, p.nudgedToday && styles.nudged]} disabled={!p.canNudge || nudge.isPending} onPress={() => nudge.mutate(p)} accessibilityRole="button" accessibilityLabel={p.nudgedToday ? `${p.name} nudged today` : `Nudge ${p.name}`}>
                                                {p.nudgedToday ? <Check size={13} color={colors.textMuted} /> : <Text style={styles.nudgeText}>Nudge</Text>}
                                            </Pressable>
                                        )}
                                        <ChevronRight size={18} color={colors.textFaint} />
                                    </Pressable>
                                ))}
                            </View>
                        )}

                        {invites.length > 0 && (
                            <View style={styles.card}>
                                <Text style={styles.cardTitle}>Invites waiting</Text>
                                {invites.map((p, i) => (
                                    <Pressable key={p.connectionId} onPress={() => router.push(`/couple/${p.connectionId}` as any)} style={[styles.row, i > 0 && styles.rowBorder]} accessibilityRole="button">
                                        <View style={styles.avatar}><Link2 size={18} color={colors.blue} /></View>
                                        <View style={{ flex: 1 }}>
                                            <Text style={styles.rowName}>{p.kind === 'COUPLE' ? 'Couple invite' : 'Friend invite'}</Text>
                                            <Text style={styles.hint}>Code {p.inviteCode} · tap to share it</Text>
                                        </View>
                                        <ChevronRight size={18} color={colors.textFaint} />
                                    </Pressable>
                                ))}
                            </View>
                        )}

                        <View style={styles.actions}>
                            <Pressable style={styles.action} onPress={() => router.push('/progress?tab=leaderboard' as any)} accessibilityRole="button">
                                <Trophy size={20} color={colors.blue} /><Text style={styles.actionText}>Find friends</Text>
                            </Pressable>
                            <Pressable style={[styles.action, create.isPending && { opacity: 0.6 }]} disabled={create.isPending} onPress={() => create.mutate('FRIEND')} accessibilityRole="button">
                                <UserPlus size={20} color={colors.blue} /><Text style={styles.actionText}>Invite a friend</Text>
                            </Pressable>
                            {!hasCouple && (
                                <Pressable style={[styles.action, create.isPending && { opacity: 0.6 }]} disabled={create.isPending} onPress={() => create.mutate('COUPLE')} accessibilityRole="button">
                                    <Heart size={20} color={colors.blue} /><Text style={styles.actionText}>Start a Couple</Text>
                                </Pressable>
                            )}
                        </View>

                        {entering ? (
                            <View style={styles.card}>
                                <Text style={styles.cardTitle}>Have an invite code?</Text>
                                <TextInput style={styles.input} value={code} onChangeText={(v) => setCode(v.toUpperCase())} placeholder="Enter the code" placeholderTextColor={colors.textFaint} autoCapitalize="characters" autoCorrect={false} maxLength={12} autoFocus />
                                <Pressable style={[styles.primary, (code.trim().length < 6 || join.isPending) && { opacity: 0.4 }]} disabled={code.trim().length < 6 || join.isPending} onPress={() => join.mutate()}>
                                    {join.isPending ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryText}>Join</Text>}
                                </Pressable>
                            </View>
                        ) : (
                            <Pressable onPress={() => setEntering(true)} accessibilityRole="button" style={styles.codeLink}><Text style={styles.codeLinkText}>I have an invite code</Text></Pressable>
                        )}
                    </>
                )}
            </ScrollView>
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvas },
    header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingBottom: 12, marginBottom: 4 },
    pageTitle: { fontFamily: fonts.advercase, fontSize: 30, color: '#000000' },
    iconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
    page: { paddingHorizontal: 20, paddingTop: 4, gap: 16 },
    muted: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, textAlign: 'center', marginTop: 12, paddingHorizontal: 12 },
    card: { backgroundColor: '#FFFFFF', borderRadius: 24, borderWidth: 1, borderColor: '#E5E7EB', paddingHorizontal: 16, paddingVertical: 16, gap: 8, ...cardShadow },
    cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    cardTitle: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#000000' },
    badge: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.tabActiveBg, alignItems: 'center', justifyContent: 'center' },
    title: { fontFamily: fonts.bodyBold, fontSize: 18, color: '#000000' },
    body: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, lineHeight: 19 },
    hint: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
    rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#E5E7EB' },
    avatar: { width: 46, height: 46, borderRadius: 23, backgroundColor: colors.tabActiveBg, alignItems: 'center', justifyContent: 'center' },
    nameRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    rowName: { flexShrink: 1, fontFamily: fonts.bodyBold, fontSize: 14, color: '#000000' },
    nudge: { minWidth: 60, alignItems: 'center', borderRadius: radius.pill, borderWidth: 1, borderColor: colors.borderStrong, paddingHorizontal: 12, paddingVertical: 7 },
    nudged: { backgroundColor: '#F1F3F4', borderColor: '#F1F3F4' },
    nudgeText: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.blue },
    actions: { flexDirection: 'row', gap: 10 },
    action: { flex: 1, alignItems: 'center', gap: 6, paddingVertical: 14, paddingHorizontal: 4, borderRadius: 20, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E5E7EB' },
    actionText: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#000000', textAlign: 'center' },
    codeLink: { alignSelf: 'center', paddingVertical: 6, paddingHorizontal: 12 },
    codeLinkText: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.blue },
    primary: { minHeight: 46, borderRadius: radius.pill, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
    primaryText: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#FFFFFF' },
    input: { borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 12, fontFamily: fonts.bodyBold, fontSize: 16, letterSpacing: 2, color: colors.text, textAlign: 'center' },
});
