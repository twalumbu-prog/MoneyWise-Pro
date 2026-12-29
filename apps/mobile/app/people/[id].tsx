import { useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, ActivityIndicator, RefreshControl, useWindowDimensions } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { ChevronLeft, Flame, Lock, Settings, Sprout } from 'lucide-react-native';
import { engagementService } from 'core';
import type { PersonProfile } from 'core';
import { useGoBack } from '../../src/hooks/useGoBack';
import { UserAvatar } from '../../src/components/UserAvatar';
import { cardShadow } from '../../src/components/home/HomeCard';
import { Medal, awardArt } from '../../src/engagement/Medal';
import { RecordsCard } from '../../src/engagement/Records';
import { FRIEND_REQUESTS_KEY, useAnswerRequest, useCancelRequest } from '../../src/engagement/FriendRequests';
import { PictureViewer } from '../../src/engagement/PictureViewer';
import { openShareCard } from '../../src/engagement/shareCard';
import { SheetModal } from '../../src/components/SheetModal';
import { AnimatedSegmented, AnimatedTabContent } from '../../src/components/AnimatedTabs';
import { PartnerGrow, PartnerSections, growNote } from '../../src/components/partner/PartnerSections';
import { colors, fonts, radius } from '../../src/theme/tokens';

type Tab = 'home' | 'grow' | 'achievements';
const TAB_NAMES: Record<Tab, string> = { home: 'Home', grow: 'Grow', achievements: 'Achievements' };

/**
 * Someone's profile, opened from the leaderboard: their name card (streak, league, level), then three tabs. Home: ask to be
 * friends, answer their request or nudge them, and (when connected) what the two of you share. Grow: their plan, if they
 * share it. Achievements: records and awards. The gear holds what you share with them. Money appears only as far as they
 * have chosen to share it with you.
 */
export default function PersonScreen() {
    const insets = useSafeAreaInsets();
    const goBack = useGoBack();
    const qc = useQueryClient();
    const { id } = useLocalSearchParams<{ id: string }>();
    const [note, setNote] = useState<string | null>(null);
    const [viewing, setViewing] = useState(false);
    const [tab, setTab] = useState<Tab>('home');
    const [settings, setSettings] = useState(false);
    const { height } = useWindowDimensions();
    // Asked afresh on every visit: a saved copy can be from before the two of you connected, which would hide what you share.
    const q = useQuery<PersonProfile>({ queryKey: ['person', id], queryFn: () => engagementService.person(String(id)), enabled: !!id, retry: false, refetchOnMount: 'always' });
    const refresh = () => { void qc.invalidateQueries({ queryKey: ['person', id] }); void qc.invalidateQueries({ queryKey: ['leaderboard'] }); void qc.invalidateQueries({ queryKey: FRIEND_REQUESTS_KEY }); };
    const cancel = useCancelRequest();
    const add = useMutation({
        mutationFn: () => engagementService.addFriend(String(id)),
        onSuccess: (r) => { setNote(r.friends ? 'You’re now friends.' : 'Request sent. They can accept it from their leaderboard.'); refresh(); },
        onError: (e: Error) => { setNote(e.message); refresh(); },
    });
    const nudge = useMutation({
        mutationFn: (to: string) => engagementService.nudge(to),
        onSuccess: (r) => { setNote(r.delivered === 'none' ? 'Nudge saved, but they have these messages switched off.' : 'Nudge sent.'); refresh(); },
        onError: (e: Error) => { setNote(e.message); refresh(); },
    });
    const answer = useAnswerRequest();
    const p = q.data;
    // Your own Grow is on your Home page, so your profile has no Grow tab.
    const tabs: Tab[] = p?.me ? ['home', 'achievements'] : ['home', 'grow', 'achievements'];
    const showGrow = tab === 'grow' && !!p && !p.me;
    const firstName = p?.name.split(' ')[0] ?? 'They';

    const Button = (label: string, onPress: () => void, opts: { quiet?: boolean; disabled?: boolean } = {}) => (
        <Pressable style={[s.btn, opts.quiet && s.btnQuiet, opts.disabled && { opacity: 0.5 }]} disabled={opts.disabled} onPress={onPress} accessibilityRole="button">
            <Text style={[s.btnText, opts.quiet && s.btnTextQuiet]}>{label}</Text>
        </Pressable>
    );

    return (
        <View style={s.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <View style={[s.header, { paddingTop: insets.top + 12 }]}>
                <Pressable style={s.iconBtn} onPress={() => goBack()} accessibilityRole="button" accessibilityLabel="Go back"><ChevronLeft size={20} color={colors.textMuted} /></Pressable>
                <Text style={s.title}>Profile</Text>
                {/* What you share belongs to a connection, so there is only something to set once the two of you have one. */}
                {!!p?.connectionId && !p.me && (
                    <Pressable style={s.iconBtn} onPress={() => setSettings(true)} accessibilityRole="button" accessibilityLabel="What you share">
                        <Settings size={19} color={colors.textMuted} />
                    </Pressable>
                )}
            </View>
            <ScrollView contentContainerStyle={[s.page, { paddingBottom: showGrow && p?.connectionId ? 0 : insets.bottom + 32 }]} showsVerticalScrollIndicator={false}
                refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { void q.refetch(); void qc.invalidateQueries({ queryKey: ['couple'] }); void qc.invalidateQueries({ queryKey: ['couple-grow'] }); }} tintColor={colors.blue} />}>
                {q.isPending ? <ActivityIndicator color={colors.blue} style={{ marginTop: 40 }} /> : q.isError || !p ? (
                    <Text style={s.muted}>{(q.error as Error | null)?.message || 'Couldn’t load this profile.'}</Text>
                ) : (
                    <>
                        <LinearGradient colors={['#0B57D0', '#0842A0']} start={{ x: 1, y: 0 }} end={{ x: 0, y: 1 }} style={s.hero}>
                            <Pressable onPress={() => setViewing(true)} accessibilityRole="imagebutton" accessibilityLabel={`View ${p.name}’s picture`}>
                                <UserAvatar url={p.avatarUrl} name={p.name} size={84} />
                            </Pressable>
                            <Text style={s.name}>{p.name}{p.me ? ' (you)' : ''}</Text>
                            {p.stats && (
                                <>
                                    <Text style={s.sub}>Level {p.stats.level} · {p.stats.league.name} League{p.friend ? ' · Friend' : ''}</Text>
                                    <View style={s.stats}>
                                        <View style={s.stat}>
                                            <View style={s.flame}><Flame size={15} color="#FDBA74" fill={p.stats.doneToday ? '#FDBA74' : 'transparent'} /><Text style={s.statValue}>{p.stats.streak}</Text></View>
                                            <Text style={s.statLabel}>Day streak</Text>
                                        </View>
                                        <View style={s.stat}><Text style={s.statValue}>{p.stats.best}</Text><Text style={s.statLabel}>Best streak</Text></View>
                                        <View style={s.stat}><Text style={s.statValue}>{p.stats.xp}</Text><Text style={s.statLabel}>Points this week</Text></View>
                                    </View>
                                </>
                            )}
                        </LinearGradient>

                        <AnimatedSegmented
                            value={tab}
                            onChange={(v) => setTab(v as Tab)}
                            trackStyle={s.segment}
                            indicatorStyle={s.segmentIndicator}
                            itemStyle={s.segmentBtn}
                            items={tabs.map((v) => ({
                                value: v,
                                content: (
                                    <View style={s.segmentInner}>
                                        {v === 'grow' && <Sprout size={14} color={tab === 'grow' ? '#16A34A' : colors.textMuted} />}
                                        <Text style={[s.segmentText, tab === v && s.segmentTextActive]} numberOfLines={1}>{TAB_NAMES[v]}</Text>
                                    </View>
                                ),
                            }))}
                        />

                        <AnimatedTabContent tabKey={tab} index={tabs.indexOf(tab)} style={{ gap: 16 }}>
                            {showGrow ? (
                                // The chart sizes itself to the room it is given, so inside a scrolling page it is given a fixed height.
                                p.connectionId ? <View style={[s.grow, { height: Math.max(520, height - 190) }]}><PartnerGrow id={p.connectionId} /></View>
                                    : growNote('Grow is shared between friends', p.friend ? `Open the account you are connected with ${firstName} from to see their Grow.` : `Once you and ${firstName} are friends and they switch on “My Grow plan”, you will see their plan here.`)
                            ) : tab === 'achievements' ? (
                                <>
                                    {p.limited && (
                                        <View style={[s.card, { alignItems: 'center' }]}><Lock size={20} color={colors.textMuted} /><Text style={s.muted}>They keep their streak and records private.</Text></View>
                                    )}
                                    {p.records && <RecordsCard r={p.records} title={p.me ? 'Personal records' : 'Records'} mine={p.me} />}
                                    {!p.limited && (
                                        <View style={s.card}>
                                            <Text style={s.cardTitle}>Awards</Text>
                                            {p.awards.length === 0 ? <Text style={s.muted}>No awards yet.</Text> : (
                                                <View style={s.grid}>
                                                    {p.awards.map((a) => (
                                                        <View key={a.id} style={s.badge}>
                                                            <Medal {...awardArt({ ...a, progress: null })} size={62} />
                                                            <Text style={s.badgeTitle} numberOfLines={2}>{a.name}</Text>
                                                        </View>
                                                    ))}
                                                </View>
                                            )}
                                        </View>
                                    )}
                                </>
                            ) : (
                                <>
                                    {note && <Text style={s.note}>{note}</Text>}

                                    {!p.me && (
                                        <View style={{ gap: 10 }}>
                                            {p.request === 'RECEIVED' && p.requestId && (
                                                <>
                                                    <Text style={s.muted}>{p.name} wants to be your friend.</Text>
                                                    {Button('Accept', () => answer.mutate({ id: p.requestId!, accept: true }), { disabled: answer.isPending })}
                                                    {Button('Decline', () => answer.mutate({ id: p.requestId!, accept: false }), { quiet: true, disabled: answer.isPending })}
                                                </>
                                            )}
                                            {p.canRequest && Button('Add friend', () => add.mutate(), { disabled: add.isPending })}
                                            {p.request === 'SENT' && <Text style={s.muted}>Request sent. Waiting for them to accept.</Text>}
                                            {p.request === 'SENT' && p.sentRequestId && Button('Cancel request', () => cancel.mutate(p.sentRequestId!, { onSuccess: () => setNote('Request cancelled.') }), { quiet: true, disabled: cancel.isPending })}
                                            {p.friend && p.canNudge && Button(`Nudge ${p.name.split(' ')[0]}`, () => nudge.mutate(p.userId), { disabled: nudge.isPending })}
                                            {p.friend && p.nudgedToday && <Text style={s.muted}>You’ve nudged them today.</Text>}
                                            {p.friend && !p.nudgedToday && p.stats?.doneToday && <Text style={s.muted}>They’ve already checked in today.</Text>}
                                        </View>
                                    )}

                                    {p.me && Button('Share my card', () => openShareCard())}
                                    {!!p.connectionId && <PartnerSections id={p.connectionId} show="rest" />}
                                </>
                            )}
                        </AnimatedTabContent>
                    </>
                )}
            </ScrollView>
            {!!p?.connectionId && (
                <SheetModal visible={settings} onRequestClose={() => setSettings(false)}>
                    <View style={[s.sheet, { paddingBottom: insets.bottom + 12 }]}>
                        <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} showsVerticalScrollIndicator={false}>
                            <PartnerSections id={p.connectionId} show="sharing" />
                        </ScrollView>
                        {Button('Done', () => setSettings(false))}
                    </View>
                </SheetModal>
            )}
            {p && <PictureViewer visible={viewing} url={p.avatarUrl} name={p.name} onClose={() => setViewing(false)} />}
        </View>
    );
}

const s = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvas },
    header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingBottom: 12, marginBottom: 4 },
    title: { flex: 1, fontFamily: fonts.advercase, fontSize: 30, color: '#000000' },
    iconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
    page: { paddingHorizontal: 20, paddingTop: 4, gap: 16 },
    grow: { marginHorizontal: -20, backgroundColor: colors.canvas },
    sheet: { maxHeight: '85%', backgroundColor: '#FFFFFF', borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, paddingTop: 20, gap: 12 },
    segment: { flexDirection: 'row', padding: 4, backgroundColor: colors.chipActiveBg, borderRadius: radius.pill },
    segmentBtn: { flex: 1, paddingVertical: 9, borderRadius: radius.pill, alignItems: 'center' },
    segmentIndicator: { borderRadius: radius.pill, backgroundColor: colors.surface, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
    segmentInner: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    segmentText: { fontFamily: fonts.bodyBold, fontSize: 12.5, color: colors.textMuted },
    segmentTextActive: { color: colors.text },
    hero: { borderRadius: 24, padding: 22, alignItems: 'center', gap: 6 },
    name: { fontFamily: fonts.bodyBold, fontSize: 20, color: '#FFFFFF', marginTop: 6 },
    sub: { fontFamily: fonts.bodyMedium, fontSize: 12.5, color: 'rgba(255,255,255,0.9)' },
    stats: { flexDirection: 'row', gap: 10, marginTop: 10, alignSelf: 'stretch' },
    stat: { flex: 1, alignItems: 'center', gap: 2, backgroundColor: 'rgba(255,255,255,0.14)', borderRadius: 16, paddingVertical: 12 },
    flame: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    statValue: { fontFamily: fonts.bodyBold, fontSize: 18, color: '#FFFFFF' },
    statLabel: { fontFamily: fonts.body, fontSize: 11, color: 'rgba(255,255,255,0.85)' },
    note: { fontFamily: fonts.bodyMedium, fontSize: 12.5, color: colors.blue, textAlign: 'center' },
    muted: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, textAlign: 'center' },
    btn: { minHeight: 46, borderRadius: radius.pill, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
    btnQuiet: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: colors.borderStrong },
    btnText: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#FFFFFF' },
    btnTextQuiet: { color: colors.blue },
    card: { backgroundColor: '#FFFFFF', borderRadius: 24, borderWidth: 1, borderColor: '#E5E7EB', paddingHorizontal: 20, paddingVertical: 18, gap: 12, ...cardShadow },
    cardTitle: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#000000' },
    grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 14 },
    badge: { width: '25%', alignItems: 'center', gap: 4, paddingHorizontal: 2 },
    badgeTitle: { fontFamily: fonts.bodyBold, fontSize: 10.5, color: '#000000', textAlign: 'center', lineHeight: 13 },
});
