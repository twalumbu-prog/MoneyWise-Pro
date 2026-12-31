import { useLearn } from '../src/hooks/useLearn';
import { lessonForQuestion } from '../src/lib/lessons';
import { useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { ArrowUp, ChartPie, ClipboardCheck, Mic, PencilLine, Send, Target, TrendingUp, X } from 'lucide-react-native';
import { useDictation } from '../src/hooks/useDictation';
import { usePersonalAccount } from '../src/hooks/usePersonalAccount';
import { queueAssistantPrompt } from '../src/lib/assistantHandoff';
import { assistantRoute } from '../src/lib/barState';
import { hapticTick } from '../src/lib/haptics';
import { colors, fonts, textQuiet, type } from '../src/theme/tokens';
import { GlassButton } from '../src/components/GlassButton';
import { VoiceWave } from '../src/components/assistant/VoiceWave';

/** A question is sent as it is. A `draft` is put in the box for the person to finish. */
type Starter = { label: string; Icon: typeof ChartPie } & ({ ask: string } | { draft: string });

const PERSONAL: Starter[] = [
    { label: 'Where did my money go this month?', Icon: ChartPie, ask: 'Where did my money go this month?' },
    { label: 'Am I on track with my budget?', Icon: Target, ask: 'Am I on track with my budget this month?' },
    { label: 'Send money', Icon: Send, draft: 'Send money to ' },
    { label: 'Record an expense', Icon: PencilLine, draft: 'Record an expense of K' },
];
const BUSINESS: Starter[] = [
    { label: 'Where did we spend this month?', Icon: ChartPie, ask: 'Break down our spending this month by category.' },
    { label: 'What needs my attention?', Icon: ClipboardCheck, ask: 'Which requests are waiting for approval, and does anything look risky?' },
    { label: 'How are sales doing?', Icon: TrendingUp, ask: 'How are our sales this month, and who still owes us?' },
    { label: 'Record a transaction', Icon: PencilLine, draft: 'Record a transaction: ' },
];

/**
 * Where a question for the Assistant is written, over whatever page is open. It is the system's own bottom sheet (set up in
 * _layout), so the dimming, the drag to close and the keyboard are the phone's. Only sending leaves the page.
 * `listen` starts dictation straight away (the microphone on the resting box).
 */
export default function AskScreen() {
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { isPersonal } = usePersonalAccount();
    const listen = useLocalSearchParams<{ listen?: string }>().listen === '1';
    const [question, setQuestion] = useState('');
    const input = useRef<TextInput>(null);
    const { listening, level, toggle, stop } = useDictation(question, setQuestion);
    const empty = !question.trim();
    // "How do I…" has a better answer than words: being shown.
    const { ctx, start } = useLearn();
    const lesson = lessonForQuestion(question, ctx);
    const showMe = () => { hapticTick(); close(); setTimeout(() => start(lesson!.id), 450); };
    useEffect(() => { if (listen) toggle(); }, []);

    const close = () => { stop(); Keyboard.dismiss(); router.back(); };
    const send = (text: string) => {
        if (!text.trim()) return;
        hapticTick();
        queueAssistantPrompt(text.trim());
        close();
        router.navigate(assistantRoute() as Href);
    };
    const pick = (s: Starter) => {
        if ('ask' in s) return send(s.ask);
        hapticTick();
        setQuestion(s.draft);
        input.current?.focus();
    };

    // No flex here: the sheet takes its height from what is in it (iOS adds the room for the home indicator itself).
    return (
        <View style={[s.sheet, { paddingBottom: Platform.OS === 'ios' ? 6 : Math.max(insets.bottom, 16) }]}>
            <View style={s.head}>
                        <View style={{ flex: 1 }}>
                            <Text style={s.title} accessibilityRole="header">Ask MoneyWise</Text>
                            <Text style={s.sub}>Ask a question, or tell me what to do</Text>
                        </View>
                        <GlassButton onPress={close} label="Close"><X size={18} color={colors.text} /></GlassButton>
                    </View>

                    <View style={s.grid}>
                        {(isPersonal ? PERSONAL : BUSINESS).map((starter) => (
                            <Pressable key={starter.label} onPress={() => pick(starter)} style={({ pressed }) => [s.card, pressed && s.pressed]} accessibilityRole="button" accessibilityLabel={starter.label}>
                                <starter.Icon size={18} color={colors.blue} strokeWidth={1.8} />
                                <Text style={s.cardText}>{starter.label}</Text>
                            </Pressable>
                        ))}
                    </View>

                    {!!lesson && (
                        <Pressable onPress={showMe} style={({ pressed }) => [s.show, pressed && s.pressed]} accessibilityRole="button">
                            <Text style={s.showText} numberOfLines={1}>{lesson.title}</Text>
                            <Text style={s.showLink}>Show me</Text>
                        </Pressable>
                    )}

                    <View style={s.composer}>
                        <TextInput
                            ref={input} autoFocus={!listen} style={s.input} value={question} onChangeText={setQuestion} multiline
                            placeholder={listening ? 'Listening…' : 'Ask me to do anything'} placeholderTextColor={textQuiet}
                            accessibilityLabel="Your question"
                        />
                        <View style={s.tools}>
                            <Pressable style={[s.round, s.mic, listening && s.listening]} onPress={toggle} hitSlop={6} accessibilityRole="button" accessibilityLabel={listening ? 'Stop dictation' : 'Dictate'}>
                                {listening ? <VoiceWave level={level} /> : <Mic size={17} color={colors.text} />}
                            </Pressable>
                            <Pressable style={[s.round, s.send, empty && s.off]} onPress={() => send(question)} disabled={empty} hitSlop={6} accessibilityRole="button" accessibilityLabel="Send to the Assistant">
                                <ArrowUp size={18} color="#FFFFFF" />
                            </Pressable>
                        </View>
                    </View>
        </View>
    );
}

const s = StyleSheet.create({
    sheet: { backgroundColor: '#FFFFFF', paddingHorizontal: 16, paddingTop: 22 },
    head: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 },
    title: { fontFamily: fonts.bodyBold, fontSize: type.heading, color: colors.text },
    sub: { fontFamily: fonts.body, fontSize: type.caption, color: textQuiet, marginTop: 1 },
    grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8, marginBottom: 12 },
    card: { width: '48.8%', minHeight: 74, borderRadius: 16, borderWidth: 1, borderColor: 'rgba(17,24,39,0.07)', backgroundColor: '#F8F9FB', padding: 12, gap: 8, justifyContent: 'space-between' },
    cardText: { fontFamily: fonts.body, fontSize: type.body, lineHeight: 17, color: colors.text },
    pressed: { opacity: 0.6 },
    show: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 46, borderRadius: 16, backgroundColor: '#EAF2FF', paddingHorizontal: 16, marginBottom: 10 },
    showText: { flex: 1, fontFamily: fonts.bodyMedium, fontSize: type.title, color: colors.text },
    showLink: { fontFamily: fonts.bodyBold, fontSize: type.title, color: colors.blue },
    composer: { borderWidth: 1, borderColor: 'rgba(17,24,39,0.12)', borderRadius: 22, paddingHorizontal: 12, paddingTop: 6, paddingBottom: 10 },
    input: { fontFamily: fonts.body, fontSize: type.title, color: colors.text, minHeight: 40, maxHeight: 110, paddingTop: 8, paddingBottom: 8, paddingHorizontal: 4, letterSpacing: 0 },
    tools: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
    round: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
    mic: { backgroundColor: 'rgba(17,24,39,0.05)' },
    listening: { backgroundColor: '#EF4444' },
    send: { backgroundColor: colors.blue },
    off: { opacity: 0.3 },
});
