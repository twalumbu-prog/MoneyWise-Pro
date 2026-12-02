import { useState } from 'react';
import { View, Text, TextInput, Pressable, Modal, StyleSheet, KeyboardAvoidingView, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PenLine, RefreshCw } from 'lucide-react-native';
import { todaysLetter, type LetterChoice } from './letters';
import { colors, fonts, radius } from '../theme/tokens';

const MAX = 420;

/** The choice of words for a letter card, and the two buttons that change it: another of ours, or your own. */
export function useLetter(to: string) {
    const insets = useSafeAreaInsets();
    const [choice, setChoice] = useState<LetterChoice>({ index: todaysLetter(), own: null });
    const [writing, setWriting] = useState(false);
    const [name, setName] = useState('');
    const [text, setText] = useState('');

    const open = () => { setName(choice.own?.to ?? to); setText(choice.own?.text ?? ''); setWriting(true); };
    const use = () => { setChoice((c) => ({ ...c, own: text.trim() ? { to: name, text } : null })); setWriting(false); };

    const tools = (
        <>
            <Pressable style={s.chip} onPress={() => setChoice((c) => ({ index: c.index + 1, own: null }))} accessibilityRole="button">
                <RefreshCw size={13} color="#151515" /><Text style={s.chipText}>Another letter</Text>
            </Pressable>
            <Pressable style={[s.chip, !!choice.own && s.chipOn]} onPress={open} accessibilityRole="button">
                <PenLine size={13} color="#151515" /><Text style={s.chipText}>{choice.own ? 'Edit my words' : 'Write my own'}</Text>
            </Pressable>
            <Modal visible={writing} animationType="slide" onRequestClose={() => setWriting(false)}>
                <KeyboardAvoidingView style={[s.page, { paddingTop: insets.top + 12, paddingBottom: Math.max(insets.bottom, 16) }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
                    <View style={s.head}>
                        <Pressable onPress={() => setWriting(false)} hitSlop={10} accessibilityRole="button"><Text style={s.cancel}>Cancel</Text></Pressable>
                        <Text style={s.title}>Your letter</Text>
                        <Pressable onPress={use} hitSlop={10} accessibilityRole="button"><Text style={s.done}>Done</Text></Pressable>
                    </View>
                    <Text style={s.label}>Dear…</Text>
                    <TextInput style={s.input} value={name} onChangeText={setName} maxLength={16} placeholder="Who is it for?" placeholderTextColor={colors.textFaint} accessibilityLabel="Who the letter is for" />
                    <Text style={s.label}>Your words</Text>
                    <TextInput style={[s.input, s.body]} value={text} onChangeText={setText} maxLength={MAX} multiline autoFocus textAlignVertical="top" placeholder="Write what you want to say" placeholderTextColor={colors.textFaint} accessibilityLabel="Your letter" />
                    <Text style={s.count}>{text.length} of {MAX}. Leave it empty to use ours.</Text>
                </KeyboardAvoidingView>
            </Modal>
        </>
    );
    return { choice, tools };
}

const s = StyleSheet.create({
    chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, height: 32, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.borderStrong },
    chipOn: { borderColor: '#151515', borderWidth: 1.5 },
    chipText: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#151515' },
    page: { flex: 1, backgroundColor: '#FFFFFF', paddingHorizontal: 20, gap: 8 },
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 },
    title: { fontFamily: fonts.bodyBold, fontSize: 16, color: '#000000' },
    cancel: { fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.textMuted },
    done: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.blue },
    label: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.textMuted, marginTop: 8 },
    input: { borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 12, fontFamily: fonts.body, fontSize: 15, color: colors.text },
    body: { minHeight: 180, flexShrink: 1, lineHeight: 22 },
    count: { fontFamily: fonts.body, fontSize: 11.5, color: colors.textFaint },
});
