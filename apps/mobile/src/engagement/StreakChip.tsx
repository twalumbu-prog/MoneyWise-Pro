import { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, Animated } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Flame, Snowflake, Check } from 'lucide-react-native';
import { engagementService } from 'core';
import type { StreakView } from 'core';
import { SheetModal } from '../components/SheetModal';
import { colors, fonts } from '../theme/tokens';
import { STREAK_QUERY_KEY } from './CelebrationHost';
import { checkIn } from './celebrate';

export function useStreak() {
    return useQuery<StreakView>({ queryKey: STREAK_QUERY_KEY, queryFn: () => engagementService.streak(), staleTime: 60_000, retry: false });
}

const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const letterOf = (day: string) => DAY_LETTERS[new Date(`${day}T12:00:00Z`).getUTCDay()];

/** The flame and day count in the Home header. Orange and lit when today is done; pulses when a streak is waiting to be kept. */
export function StreakChip() {
    const { data } = useStreak();
    const [open, setOpen] = useState(false);
    const pulse = useRef(new Animated.Value(1)).current;
    const lit = !!data?.doneToday;
    const waiting = !!data?.atRisk;

    useEffect(() => {
        if (!waiting) { pulse.setValue(1); return; }
        const loop = Animated.loop(Animated.sequence([
            Animated.timing(pulse, { toValue: 1.18, duration: 700, useNativeDriver: true }),
            Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: true }),
        ]));
        loop.start();
        return () => loop.stop();
    }, [waiting, pulse]);

    const count = data?.current ?? 0;
    const color = lit || waiting ? '#F97316' : colors.textFaint;
    return (
        <>
            <Pressable
                style={({ pressed }) => [s.chip, pressed && s.chipPressed]}
                onPress={() => setOpen(true)}
                accessibilityRole="button"
                accessibilityLabel={count > 0 ? `${count} day streak${lit ? ', done today' : ', check in today'}` : 'Start a streak'}
            >
                <Animated.View style={{ transform: [{ scale: pulse }] }}>
                    <Flame size={20} color={color} fill={lit ? '#F97316' : 'transparent'} />
                </Animated.View>
                <Text style={[s.count, { color: lit || waiting ? '#C2410C' : colors.textMuted }]}>{count}</Text>
            </Pressable>
            <StreakSheet visible={open} onClose={() => setOpen(false)} data={data} />
        </>
    );
}

function StreakSheet({ visible, onClose, data }: { visible: boolean; onClose: () => void; data?: StreakView }) {
    const router = useRouter();
    const current = data?.current ?? 0;
    const headline = current > 0 ? `${current}-day streak` : 'Start your streak';
    const sub = data?.doneToday
        ? 'You have checked in today. Come back tomorrow to keep it going.'
        : current > 0 ? 'Check in today to keep your streak alive.' : 'Do one thing for your money today and your streak begins.';
    return (
        <SheetModal visible={visible} onRequestClose={onClose}>
            <View style={s.sheet}>
                <View style={s.head}>
                    <View style={s.headIcon}><Flame size={26} color="#F97316" fill={data?.doneToday ? '#F97316' : 'transparent'} /></View>
                    <View style={{ flex: 1 }}>
                        <Text style={s.title}>{headline}</Text>
                        <Text style={s.sub}>{sub}</Text>
                    </View>
                </View>

                <View style={s.week}>
                    {(data?.week ?? []).map((d, i, all) => (
                        <View key={d.day} style={s.dayCol}>
                            <View style={[s.dot, d.done && s.dotDone, i === all.length - 1 && !d.done && s.dotToday]}>
                                {d.done && <Check size={14} color="#FFFFFF" strokeWidth={3} />}
                            </View>
                            <Text style={[s.dayLetter, i === all.length - 1 && { color: colors.text }]}>{letterOf(d.day)}</Text>
                        </View>
                    ))}
                </View>

                <View style={s.stats}>
                    <View style={s.stat}><Text style={s.statValue}>{data?.longest ?? 0}</Text><Text style={s.statLabel}>Longest</Text></View>
                    <View style={s.stat}><Text style={s.statValue}>{data?.totalDays ?? 0}</Text><Text style={s.statLabel}>Days active</Text></View>
                    <View style={s.stat}>
                        <View style={s.freezeRow}><Snowflake size={16} color={colors.blue} /><Text style={s.statValue}>{data?.freezes ?? 0}</Text></View>
                        <Text style={s.statLabel}>Freezes</Text>
                    </View>
                </View>

                {!data?.doneToday && (
                    <Pressable style={({ pressed }) => [s.cta, pressed && { opacity: 0.88 }]} onPress={() => { checkIn(); onClose(); }} accessibilityRole="button">
                        <Text style={s.ctaText}>Check in today</Text>
                    </Pressable>
                )}
                <Pressable style={({ pressed }) => [s.link, pressed && { opacity: 0.7 }]} onPress={() => { onClose(); router.push('/progress' as any); }} accessibilityRole="button">
                    <Text style={s.linkText}>Your level, badges and challenge</Text>
                </Pressable>
                <Text style={s.hint}>Logging a transaction, confirming one, or adding to a savings goal also counts. A freeze covers one missed day, and you earn one every 7 days.</Text>
            </View>
        </SheetModal>
    );
}

const s = StyleSheet.create({
    chip: { minWidth: 40, height: 40, borderRadius: 20, paddingHorizontal: 9, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
    chipPressed: { backgroundColor: '#E4E4E7', transform: [{ scale: 0.95 }] },
    count: { fontFamily: fonts.bodyBold, fontSize: 15 },
    sheet: { backgroundColor: colors.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 22, paddingBottom: 34, gap: 18 },
    head: { flexDirection: 'row', alignItems: 'center', gap: 14 },
    headIcon: { width: 52, height: 52, borderRadius: 26, backgroundColor: '#FFF4E8', alignItems: 'center', justifyContent: 'center' },
    title: { fontFamily: fonts.bodyBold, fontSize: 20, color: '#000000' },
    sub: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, marginTop: 2, lineHeight: 18 },
    week: { flexDirection: 'row', justifyContent: 'space-between' },
    dayCol: { alignItems: 'center', gap: 6, flex: 1 },
    dot: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#F1F3F4', alignItems: 'center', justifyContent: 'center' },
    dotDone: { backgroundColor: '#F97316' },
    dotToday: { borderWidth: 2, borderColor: '#F97316', backgroundColor: '#FFFFFF' },
    dayLetter: { fontFamily: fonts.bodyBold, fontSize: 11, color: colors.textFaint },
    stats: { flexDirection: 'row', gap: 10 },
    stat: { flex: 1, backgroundColor: '#F8FAFD', borderRadius: 16, paddingVertical: 12, alignItems: 'center', gap: 2 },
    statValue: { fontFamily: fonts.bodyBold, fontSize: 20, color: '#000000' },
    freezeRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    statLabel: { fontFamily: fonts.body, fontSize: 11, color: colors.textMuted },
    cta: { minHeight: 52, borderRadius: 999, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
    ctaText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#FFFFFF' },
    link: { minHeight: 44, borderRadius: 999, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
    linkText: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.blue },
    hint: { fontFamily: fonts.body, fontSize: 11.5, color: colors.textFaint, textAlign: 'center', lineHeight: 16 },
});
