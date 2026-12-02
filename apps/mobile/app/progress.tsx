import { useEffect, useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, ActivityIndicator, RefreshControl, Alert, Platform } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { ChevronLeft, Check, Flame } from 'lucide-react-native';
import { Medal, awardArt } from '../src/engagement/Medal';
import { Records, RECORDS_QUERY_KEY } from '../src/engagement/Records';
import { PathView, PATH_QUERY_KEY } from '../src/engagement/PathView';
import { engagementService, formatKwacha } from 'core';
import type { ProgressView, BadgeProgress } from 'core';
import { useGoBack } from '../src/hooks/useGoBack';
import { colors, fonts, radius } from '../src/theme/tokens';
import { cardShadow } from '../src/components/home/HomeCard';
import { PROGRESS_QUERY_KEY } from '../src/engagement/CelebrationHost';
import { Leaderboard, LEADERBOARD_QUERY_KEY } from '../src/engagement/Leaderboard';
import { AnimatedSegmented } from '../src/components/AnimatedTabs';

const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const letterOf = (day: string) => DAY_LETTERS[new Date(`${day}T12:00:00Z`).getUTCDay()];

/** A weekly saving, grown at an example rate: the future value of `weekly` paid every week for `years`. An illustration, not a promise. */
const EXAMPLE_RATE = 0.10;
function grown(weekly: number, years: number): number {
    const r = Math.pow(1 + EXAMPLE_RATE, 1 / 52) - 1;
    return weekly * ((Math.pow(1 + r, years * 52) - 1) / r);
}

const say = (title: string, body: string) => { if (Platform.OS === 'web' && typeof window !== 'undefined') window.alert(`${title}\n\n${body}`); else Alert.alert(title, body); };

/**
 * Progress: your level and XP, your points and fee credit, this week at a glance, the 7-day saving challenge, what a small weekly
 * amount could grow into, and the badges. This is the same progress system the web app uses: one set of XP, levels, badges and points.
 */
export default function ProgressScreen() {
    const insets = useSafeAreaInsets();
    const router = useRouter();
    const goBack = useGoBack();
    const qc = useQueryClient();
    const [weekly, setWeekly] = useState(10);
    const params = useLocalSearchParams<{ tab?: string }>();
    const [tab, setTab] = useState(params.tab === 'leaderboard' || params.tab === 'path' ? params.tab : 'progress');
    // A notification can point at the leaderboard while this screen is already open.
    useEffect(() => { if (params.tab === 'leaderboard') setTab('leaderboard'); }, [params.tab]);

    const q = useQuery<ProgressView>({ queryKey: PROGRESS_QUERY_KEY, queryFn: () => engagementService.progress(), staleTime: 30_000, retry: false });
    const refresh = () => { void qc.invalidateQueries({ queryKey: PROGRESS_QUERY_KEY }); };
    const start = useMutation({ mutationFn: () => engagementService.startChallenge(), onSuccess: refresh });
    const convert = useMutation({
        mutationFn: (xp: number) => engagementService.convertXp(xp),
        onSuccess: (r) => { refresh(); say('Converted', `${r.converted} XP became ${r.points} point${r.points === 1 ? '' : 's'}.`); },
        onError: (e: Error) => say('Could not convert', e.message),
    });
    const redeem = useMutation({
        mutationFn: (points: number) => engagementService.redeemPoints(points),
        onSuccess: (r) => { refresh(); say('Redeemed', `${r.redeemed} points became ${formatKwacha(r.credit)} of fee credit.`); },
        onError: (e: Error) => say('Could not redeem', e.message),
    });

    const p = q.data;
    const span = p ? Math.max(1, (p.level.nextAt ?? p.level.thisAt + 1) - p.level.thisAt) : 1;
    const pct = p ? (p.level.nextAt === null ? 100 : Math.min(100, Math.max(0, Math.round(((p.xp - p.level.thisAt) / span) * 100)))) : 0;
    const convertXp = p ? p.convertibleXp - (p.convertibleXp % p.rates.xpPerPoint) : 0;
    const redeemPts = p ? p.points - (p.points % p.rates.pointsPerKwacha) : 0;
    const earned = p?.badges.filter((b) => b.earned) ?? [];
    const next = (p?.badges ?? []).filter((b) => !b.earned && b.progress && b.progress.have > 0).sort((a, b) => b.progress!.have / b.progress!.need - a.progress!.have / a.progress!.need).slice(0, 6);
    const todo = (p?.badges ?? []).filter((b) => !b.earned && b.progress && b.progress.have === 0 && b.family === 'MONEY' && b.id.startsWith('act_')).slice(0, 4);

    const BadgeCell = (b: BadgeProgress) => (
        <View key={b.id} style={s.badge}>
            <Medal {...awardArt(b)} size={62} locked={!b.earned} />
            <Text style={[s.badgeTitle, !b.earned && { color: colors.textFaint }]} numberOfLines={2}>{b.name}</Text>
        </View>
    );

    return (
        <View style={s.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <View style={[s.header, { paddingTop: insets.top + 12 }]}>
                <Pressable style={s.iconBtn} onPress={() => goBack()} accessibilityRole="button" accessibilityLabel="Go back"><ChevronLeft size={20} color={colors.textMuted} /></Pressable>
                <Text style={s.title}>Progress</Text>
            </View>

            <View style={s.tabsWrap}>
                <AnimatedSegmented
                    value={tab}
                    onChange={setTab}
                    trackStyle={s.tabs}
                    indicatorStyle={s.tabIndicator}
                    itemStyle={s.tab}
                    items={([['progress', 'Progress'], ['path', 'Challenges'], ['leaderboard', 'Leaderboard']] as const).map(([v, label]) => ({ value: v, content: <Text style={[s.tabText, tab === v && s.tabTextOn]}>{label}</Text> }))}
                />
            </View>

            <ScrollView contentContainerStyle={[s.page, { paddingBottom: insets.bottom + 32 }]} showsVerticalScrollIndicator={false}
                refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { void q.refetch(); void qc.invalidateQueries({ queryKey: LEADERBOARD_QUERY_KEY }); void qc.invalidateQueries({ queryKey: RECORDS_QUERY_KEY }); void qc.invalidateQueries({ queryKey: PATH_QUERY_KEY }); }} tintColor={colors.blue} />}>
                {tab === 'leaderboard' ? <Leaderboard /> : tab === 'path' ? <PathView /> : q.isPending ? <ActivityIndicator color={colors.blue} style={{ marginTop: 40 }} /> : q.isError || !p ? (
                    <Text style={s.muted}>Couldn’t load your progress. Pull down to try again.</Text>
                ) : (
                    <>
                        {/* Level */}
                        <LinearGradient colors={['#0B57D0', '#0842A0']} start={{ x: 1, y: 0 }} end={{ x: 0, y: 1 }} style={s.level}>
                            <Text style={s.levelLabel}>LEVEL {p.level.level}</Text>
                            <Text style={s.levelTitle}>{p.xp} XP</Text>
                            <View style={s.bar}><View style={[s.barFill, { width: `${pct}%` }]} /></View>
                            <Text style={s.levelNote}>{p.level.nextAt === null ? 'Top level reached' : `${p.level.toNext} XP to level ${p.level.level + 1}`}</Text>
                        </LinearGradient>

                        {/* Points and fee credit */}
                        <View style={s.card}>
                            <Text style={s.cardTitle}>Points and fee credit</Text>
                            <View style={s.stats}>
                                <View style={s.stat}><Text style={s.statValue}>{p.points}</Text><Text style={s.statLabel}>Points</Text></View>
                                <View style={s.stat}><Text style={s.statValue}>{formatKwacha(p.credit)}</Text><Text style={s.statLabel}>Fee credit</Text></View>
                            </View>
                            <Text style={s.hint}>{p.rates.xpPerPoint} XP = 1 point. {p.rates.pointsPerKwacha} points = {formatKwacha(1)} of fee credit. XP can be converted once a month.</Text>
                            <Pressable style={[s.primary, (p.convertedThisMonth || convertXp < p.rates.xpPerPoint || convert.isPending) && s.disabled]} disabled={p.convertedThisMonth || convertXp < p.rates.xpPerPoint || convert.isPending} onPress={() => convert.mutate(convertXp)}>
                                {convert.isPending ? <ActivityIndicator color="#FFFFFF" /> : <Text style={s.primaryText}>{p.convertedThisMonth ? `Convert again from ${p.nextConvertOn ?? 'next month'}` : convertXp >= p.rates.xpPerPoint ? `Convert ${convertXp} XP to ${convertXp / p.rates.xpPerPoint} points` : 'Earn more XP to convert'}</Text>}
                            </Pressable>
                            <Pressable style={[s.secondary, (redeemPts < p.rates.pointsPerKwacha || redeem.isPending) && s.disabled]} disabled={redeemPts < p.rates.pointsPerKwacha || redeem.isPending} onPress={() => redeem.mutate(redeemPts)}>
                                {redeem.isPending ? <ActivityIndicator color={colors.blue} /> : <Text style={s.secondaryText}>{redeemPts >= p.rates.pointsPerKwacha ? `Redeem ${redeemPts} points for ${formatKwacha(redeemPts / p.rates.pointsPerKwacha)}` : 'Redeem points for fee credit'}</Text>}
                            </Pressable>
                        </View>

                        {/* This week */}
                        <View style={s.card}>
                            <View style={s.cardHead}><Text style={s.cardTitle}>This week</Text>
                                <View style={s.streakPill}><Flame size={14} color="#F97316" fill={p.streak.doneToday ? '#F97316' : 'transparent'} /><Text style={s.streakPillText}>{p.streak.current}</Text></View>
                            </View>
                            <View style={s.week}>
                                {p.week.map((d, i, all) => (
                                    <View key={d.day} style={s.dayCol}>
                                        <View style={[s.dot, d.done && s.dotDone, i === all.length - 1 && !d.done && s.dotToday]}>{d.done && <Check size={14} color="#FFFFFF" strokeWidth={3} />}</View>
                                        <Text style={s.dayLetter}>{letterOf(d.day)}</Text>
                                    </View>
                                ))}
                            </View>
                            <View style={s.stats}>
                                <View style={s.stat}><Text style={s.statValue}>{p.recap.daysActive}/7</Text><Text style={s.statLabel}>Days active</Text></View>
                                <View style={s.stat}><Text style={s.statValue}>{p.recap.actions}</Text><Text style={s.statLabel}>Actions</Text></View>
                                <View style={s.stat}><Text style={s.statValue}>{p.streak.best}</Text><Text style={s.statLabel}>Best streak</Text></View>
                            </View>
                        </View>

                        {/* Challenge */}
                        <View style={s.card}>
                            <Text style={s.cardTitle}>Tiny start 🚀</Text>
                            <Text style={s.body}>Save on 7 different days. Even K1 counts. It does not have to be in a row.</Text>
                            {p.challenge ? (
                                <>
                                    <View style={s.pips}>
                                        {Array.from({ length: p.challenge.goalDays }, (_, i) => (
                                            <View key={i} style={[s.pip, i < p.challenge!.daysDone && s.pipDone]}>{i < p.challenge!.daysDone && <Check size={12} color="#FFFFFF" strokeWidth={3} />}</View>
                                        ))}
                                    </View>
                                    {p.challenge.status === 'DONE' ? (
                                        <Text style={s.done}>Completed. You are a saver now.</Text>
                                    ) : (
                                        <>
                                            <Text style={s.hint}>{p.challenge.doneToday ? 'Counted today. Come back tomorrow.' : `${p.challenge.daysDone} of ${p.challenge.goalDays} days. Save today to move forward.`}</Text>
                                            {!p.challenge.doneToday && <Pressable style={s.primary} onPress={() => router.push('/savings' as any)}><Text style={s.primaryText}>Add to savings</Text></Pressable>}
                                        </>
                                    )}
                                </>
                            ) : (
                                <Pressable style={s.primary} disabled={start.isPending} onPress={() => start.mutate()}>
                                    {start.isPending ? <ActivityIndicator color="#FFFFFF" /> : <Text style={s.primaryText}>Start the challenge</Text>}
                                </Pressable>
                            )}
                        </View>

                        {/* Growth preview */}
                        <View style={s.card}>
                            <Text style={s.cardTitle}>See what small becomes</Text>
                            <Text style={s.body}>Put aside a little every week and see where it could go.</Text>
                            <View style={s.chips}>
                                {[5, 10, 20, 50].map((w) => (
                                    <Pressable key={w} onPress={() => setWeekly(w)} style={[s.chip, weekly === w && s.chipOn]}><Text style={[s.chipText, weekly === w && s.chipTextOn]}>K{w} a week</Text></Pressable>
                                ))}
                            </View>
                            <View style={s.stats}>
                                {[1, 5, 10].map((y) => (
                                    <View key={y} style={s.stat}><Text style={s.statValue}>{formatKwacha(Math.round(grown(weekly, y)))}</Text><Text style={s.statLabel}>{y} {y === 1 ? 'year' : 'years'}</Text></View>
                                ))}
                            </View>
                            <Text style={s.fine}>An example at 10% a year, for illustration only. Real returns vary and can be lower, or negative.</Text>
                        </View>

                        <Records />

                        {/* Awards */}
                        <View style={s.card}>
                            <View style={s.cardHead}><Text style={s.cardTitle}>Awards</Text><Text style={s.aside}>{earned.length} of {p.badges.length}</Text></View>
                            {earned.length > 0 ? <View style={s.grid}>{earned.map(BadgeCell)}</View> : <Text style={s.body}>Log a transaction, confirm one or save, and your first award is yours.</Text>}
                            {(next.length > 0 || todo.length > 0) && <Text style={s.sub}>Next up</Text>}
                            {[...next, ...todo].map((b) => (
                                <View key={b.id} style={s.nextRow}>
                                    <Medal {...awardArt(b)} size={44} />
                                    <View style={{ flex: 1, gap: 4 }}>
                                        <View style={s.nextHead}><Text style={s.nextName} numberOfLines={1}>{b.name}</Text><Text style={s.nextCount}>{b.progress!.have} / {b.progress!.need}</Text></View>
                                        <View style={s.nextBar}><View style={[s.nextFill, { width: `${Math.round((b.progress!.have / b.progress!.need) * 100)}%` }]} /></View>
                                        <Text style={s.nextHint} numberOfLines={1}>{b.description}</Text>
                                    </View>
                                </View>
                            ))}
                        </View>
                    </>
                )}
            </ScrollView>
        </View>
    );
}

const s = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvas },
    header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingBottom: 12, marginBottom: 4 },
    title: { flex: 1, fontFamily: fonts.advercase, fontSize: 30, color: '#000000' },
    iconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
    tabsWrap: { paddingHorizontal: 20, paddingBottom: 12 },
    tabs: { flexDirection: 'row', padding: 4, backgroundColor: colors.chipActiveBg, borderRadius: radius.pill },
    tabIndicator: { borderRadius: radius.pill, backgroundColor: colors.surface },
    tab: { flex: 1, paddingVertical: 9, borderRadius: radius.pill, alignItems: 'center' },
    tabText: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.textMuted },
    tabTextOn: { color: colors.text },
    page: { paddingHorizontal: 20, paddingTop: 4, gap: 16 },
    muted: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, textAlign: 'center', marginTop: 12 },
    level: { borderRadius: 24, padding: 22, gap: 6 },
    levelLabel: { fontFamily: fonts.bodyBold, fontSize: 12, color: 'rgba(255,255,255,0.85)', letterSpacing: 0.8 },
    levelTitle: { fontFamily: fonts.bodyBold, fontSize: 34, color: '#FFFFFF', letterSpacing: -0.5 },
    bar: { height: 8, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.25)', overflow: 'hidden', marginTop: 8 },
    barFill: { height: 8, borderRadius: 4, backgroundColor: '#FFFFFF' },
    levelNote: { fontFamily: fonts.bodyMedium, fontSize: 12.5, color: 'rgba(255,255,255,0.9)', marginTop: 4 },
    card: { backgroundColor: '#FFFFFF', borderRadius: 24, borderWidth: 1, borderColor: '#E5E7EB', paddingHorizontal: 20, paddingVertical: 18, gap: 12, ...cardShadow },
    cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    cardTitle: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#000000' },
    aside: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted },
    sub: { fontFamily: fonts.bodyBold, fontSize: 11, color: colors.textFaint, letterSpacing: 0.6, textTransform: 'uppercase', marginTop: 4 },
    body: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, lineHeight: 19 },
    hint: { fontFamily: fonts.body, fontSize: 12.5, color: colors.textMuted, lineHeight: 18 },
    fine: { fontFamily: fonts.body, fontSize: 11, color: colors.textFaint, lineHeight: 15 },
    done: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.positiveInk },
    streakPill: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#FFF4E8', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
    streakPillText: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#C2410C' },
    week: { flexDirection: 'row', justifyContent: 'space-between' },
    dayCol: { alignItems: 'center', gap: 6, flex: 1 },
    dot: { width: 30, height: 30, borderRadius: 15, backgroundColor: '#F1F3F4', alignItems: 'center', justifyContent: 'center' },
    dotDone: { backgroundColor: '#F97316' },
    dotToday: { borderWidth: 2, borderColor: '#F97316', backgroundColor: '#FFFFFF' },
    dayLetter: { fontFamily: fonts.bodyBold, fontSize: 11, color: colors.textFaint },
    stats: { flexDirection: 'row', gap: 10 },
    stat: { flex: 1, backgroundColor: '#F8FAFD', borderRadius: 16, paddingVertical: 12, paddingHorizontal: 6, alignItems: 'center', gap: 2 },
    statValue: { fontFamily: fonts.bodyBold, fontSize: 16, color: '#000000' },
    statLabel: { fontFamily: fonts.body, fontSize: 11, color: colors.textMuted },
    pips: { flexDirection: 'row', gap: 8 },
    pip: { flex: 1, height: 26, borderRadius: 13, backgroundColor: '#F1F3F4', alignItems: 'center', justifyContent: 'center' },
    pipDone: { backgroundColor: '#16A34A' },
    primary: { minHeight: 46, borderRadius: radius.pill, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
    primaryText: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#FFFFFF', textAlign: 'center' },
    secondary: { minHeight: 44, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
    secondaryText: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.blue, textAlign: 'center' },
    disabled: { opacity: 0.45 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: '#F1F3F4' },
    chipOn: { backgroundColor: colors.blue },
    chipText: { fontFamily: fonts.bodyBold, fontSize: 12.5, color: colors.textMuted },
    chipTextOn: { color: '#FFFFFF' },
    grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 14 },
    badge: { width: '25%', alignItems: 'center', gap: 4, paddingHorizontal: 2 },
    badgeTitle: { fontFamily: fonts.bodyBold, fontSize: 10.5, color: '#000000', textAlign: 'center', lineHeight: 13 },
    nextRow: { flexDirection: 'row', gap: 12, alignItems: 'center' },
    nextHead: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
    nextName: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 13, color: '#000000' },
    nextCount: { fontFamily: fonts.bodyMedium, fontSize: 12, color: colors.textMuted },
    nextBar: { height: 6, borderRadius: 3, backgroundColor: '#E5E5E5', overflow: 'hidden' },
    nextFill: { height: 6, borderRadius: 3, backgroundColor: '#3B82F6' },
    nextHint: { fontFamily: fonts.body, fontSize: 11, color: colors.textFaint },
});
