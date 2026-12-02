import { useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react-native';
import { engagementService, formatKwacha } from 'core';
import type { ProgressView } from 'core';
import { PROGRESS_QUERY_KEY } from '../../engagement/CelebrationHost';
import { PathView } from '../../engagement/PathView';
import { cardShadow } from '../home/HomeCard';
import { colors, fonts, radius } from '../../theme/tokens';

/** A weekly saving, grown at an example rate: the future value of `weekly` paid every week for `years`. An illustration, not a promise. */
const EXAMPLE_RATE = 0.10;
function grown(weekly: number, years: number): number {
    const r = Math.pow(1 + EXAMPLE_RATE, 1 / 52) - 1;
    return weekly * ((Math.pow(1 + r, years * 52) - 1) / r);
}

/** The Challenges tab of Savings: the 7-day saving challenge, what a small weekly amount could grow into, and the challenge path. */
export function SavingsChallenges({ onAddToSavings }: { onAddToSavings: () => void }) {
    const qc = useQueryClient();
    const [weekly, setWeekly] = useState(10);
    const q = useQuery<ProgressView>({ queryKey: PROGRESS_QUERY_KEY, queryFn: () => engagementService.progress(), staleTime: 30_000, retry: false });
    const start = useMutation({ mutationFn: () => engagementService.startChallenge(), onSuccess: () => { void qc.invalidateQueries({ queryKey: PROGRESS_QUERY_KEY }); } });
    const challenge = q.data?.challenge;

    return (
        <View style={s.page}>
            <View style={s.card}>
                <Text style={s.cardTitle}>Tiny start 🚀</Text>
                <Text style={s.body}>Save on 7 different days. Even K1 counts. It does not have to be in a row.</Text>
                {q.isPending ? <ActivityIndicator color={colors.blue} /> : q.isError ? (
                    <Pressable onPress={() => { void q.refetch(); }}><Text style={s.hint}>Couldn’t load your challenge. Tap to try again.</Text></Pressable>
                ) : challenge ? (
                    <>
                        <View style={s.pips}>
                            {Array.from({ length: challenge.goalDays }, (_, i) => (
                                <View key={i} style={[s.pip, i < challenge.daysDone && s.pipDone]}>{i < challenge.daysDone && <Check size={12} color="#FFFFFF" strokeWidth={3} />}</View>
                            ))}
                        </View>
                        {challenge.status === 'DONE' ? (
                            <Text style={s.done}>Completed. You are a saver now.</Text>
                        ) : (
                            <>
                                <Text style={s.hint}>{challenge.doneToday ? 'Counted today. Come back tomorrow.' : `${challenge.daysDone} of ${challenge.goalDays} days. Save today to move forward.`}</Text>
                                {!challenge.doneToday && <Pressable style={s.primary} onPress={onAddToSavings}><Text style={s.primaryText}>Add to savings</Text></Pressable>}
                            </>
                        )}
                    </>
                ) : (
                    <Pressable style={s.primary} disabled={start.isPending} onPress={() => start.mutate()}>
                        {start.isPending ? <ActivityIndicator color="#FFFFFF" /> : <Text style={s.primaryText}>Start the challenge</Text>}
                    </Pressable>
                )}
            </View>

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

            <PathView onSave={onAddToSavings} />
        </View>
    );
}

const s = StyleSheet.create({
    page: { paddingHorizontal: 20, paddingTop: 14, gap: 16 },
    card: { backgroundColor: '#FFFFFF', borderRadius: 24, borderWidth: 1, borderColor: '#E5E7EB', paddingHorizontal: 20, paddingVertical: 18, gap: 12, ...cardShadow },
    cardTitle: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#000000' },
    body: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, lineHeight: 19 },
    hint: { fontFamily: fonts.body, fontSize: 12.5, color: colors.textMuted, lineHeight: 18 },
    fine: { fontFamily: fonts.body, fontSize: 11, color: colors.textFaint, lineHeight: 15 },
    done: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.positiveInk },
    pips: { flexDirection: 'row', gap: 8 },
    pip: { flex: 1, height: 26, borderRadius: 13, backgroundColor: '#F1F3F4', alignItems: 'center', justifyContent: 'center' },
    pipDone: { backgroundColor: '#16A34A' },
    primary: { minHeight: 46, borderRadius: radius.pill, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
    primaryText: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#FFFFFF', textAlign: 'center' },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: '#F1F3F4' },
    chipOn: { backgroundColor: colors.blue },
    chipText: { fontFamily: fonts.bodyBold, fontSize: 12.5, color: colors.textMuted },
    chipTextOn: { color: '#FFFFFF' },
    stats: { flexDirection: 'row', gap: 10 },
    stat: { flex: 1, backgroundColor: '#F8FAFD', borderRadius: 16, paddingVertical: 12, paddingHorizontal: 6, alignItems: 'center', gap: 2 },
    statValue: { fontFamily: fonts.bodyBold, fontSize: 16, color: '#000000' },
    statLabel: { fontFamily: fonts.body, fontSize: 11, color: colors.textMuted },
});
