import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Check, ChevronRight, Play } from 'lucide-react-native';
import { StepHeader } from '../../src/components/payments/StepHeader';
import { FinishSetupList } from '../../src/components/onboarding/personal/FinishSetupList';
import { useGoBack } from '../../src/hooks/useGoBack';
import { useLearn } from '../../src/hooks/useLearn';
import { LEARN_GROUPS, type Lesson } from '../../src/lib/lessons';
import { hapticTick } from '../../src/lib/haptics';
import { cardBorder, colors, fonts, radius, textQuiet, type } from '../../src/theme/tokens';

/**
 * Learn: every lesson, to take in any order and as often as wanted, and whatever is left to set up. A tick means the
 * lesson was taken or the thing has really been done.
 */
export default function LearnScreen() {
    const insets = useSafeAreaInsets();
    const router = useRouter();
    const goBack = useGoBack('/(tabs)/menu');
    const { ctx, lessons, isDone, start } = useLearn();
    const personal = ctx.role === 'personal';
    const groups = LEARN_GROUPS[personal ? 'personal' : 'business']
        .map((g) => ({ ...g, lessons: g.ids.map((id) => lessons.find((l) => l.id === id)).filter((l): l is Lesson => !!l) }))
        .filter((g) => g.lessons.length > 0);
    const first = groups.flatMap((g) => g.lessons).find((l) => !isDone(l.id))?.id;
    const begin = (id: string) => { hapticTick(); start(id); };

    return (
        <View style={s.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <StepHeader title="Learn" onBack={goBack} />
            <ScrollView contentContainerStyle={[s.scroll, { paddingBottom: insets.bottom + 32 }]} showsVerticalScrollIndicator={false}>
                <Pressable onPress={() => begin('start')} style={({ pressed }) => [s.start, pressed && { opacity: 0.85 }]} accessibilityRole="button">
                    <View style={{ flex: 1 }}>
                        <Text style={s.startTitle}>Show me around</Text>
                        <Text style={s.startSub}>The essentials, in about a minute</Text>
                    </View>
                    <View style={s.play}><Play size={16} color={colors.blue} fill={colors.blue} /></View>
                </Pressable>

                {personal && <FinishSetupList />}

                {groups.map((g) => (
                    <View key={g.title}>
                        <Text style={s.group} accessibilityRole="header">{g.title}</Text>
                        {!!g.sub && <Text style={s.groupSub}>{g.sub}</Text>}
                        <View style={s.card}>
                            {g.lessons.map((l, i) => {
                                const done = isDone(l.id);
                                return (
                                    <Pressable key={l.id} onPress={() => begin(l.id)} style={({ pressed }) => [s.row, i > 0 && s.line, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel={`${l.title}. ${l.sub}${done ? '. Done, tap to take it again' : ''}`}>
                                        <View style={{ flex: 1, gap: 2 }}>
                                            <Text style={s.title}>{l.title}</Text>
                                            <Text style={s.sub}>{l.sub}</Text>
                                        </View>
                                        {done ? <View style={s.done}><Check size={13} color={colors.positiveInk} strokeWidth={3} /><Text style={s.doneText}>Done</Text></View>
                                            : l.id === first ? <View style={s.next}><Text style={s.nextText}>Start</Text></View>
                                                : <ChevronRight size={18} color={colors.textFaint} />}
                                    </Pressable>
                                );
                            })}
                        </View>
                    </View>
                ))}

                {ctx.role !== 'requester' && (
                    <Pressable onPress={() => router.push('/ask')} style={s.ask} accessibilityRole="button">
                        <Text style={s.sub}>Can’t find it? <Text style={s.askLink}>Ask “How do I…”</Text></Text>
                    </Pressable>
                )}
            </ScrollView>
        </View>
    );
}

const s = StyleSheet.create({
    root: { flex: 1, backgroundColor: '#FFFFFF' },
    scroll: { paddingHorizontal: 20, paddingTop: 12, gap: 24 },
    start: { flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: radius.lg, backgroundColor: colors.blue, paddingHorizontal: 20, paddingVertical: 18 },
    startTitle: { fontFamily: fonts.bodyBold, fontSize: type.heading, color: '#FFFFFF' },
    startSub: { fontFamily: fonts.body, fontSize: type.body, color: '#FFFFFF', marginTop: 2 },
    play: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', paddingLeft: 2 },
    group: { fontFamily: fonts.bodyBold, fontSize: type.heading, color: colors.text },
    groupSub: { fontFamily: fonts.body, fontSize: type.body, color: textQuiet, marginTop: 2 },
    card: { marginTop: 10, borderRadius: radius.lg, borderWidth: 1, borderColor: cardBorder, paddingHorizontal: 18 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingVertical: 12 },
    line: { borderTopWidth: 1, borderTopColor: colors.border },
    title: { fontFamily: fonts.bodyBold, fontSize: type.title, color: colors.text },
    sub: { fontFamily: fonts.body, fontSize: type.body, color: textQuiet },
    done: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    doneText: { fontFamily: fonts.bodyMedium, fontSize: type.body, color: colors.positiveInk },
    next: { borderRadius: radius.pill, backgroundColor: colors.blue, paddingHorizontal: 16, paddingVertical: 7 },
    nextText: { fontFamily: fonts.bodyBold, fontSize: type.body, color: '#FFFFFF' },
    ask: { alignItems: 'center', paddingVertical: 4 },
    askLink: { fontFamily: fonts.bodyBold, color: colors.blue },
});
