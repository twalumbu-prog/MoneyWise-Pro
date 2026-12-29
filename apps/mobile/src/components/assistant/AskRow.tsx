import { type ReactNode } from 'react';
import { Text, Pressable, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { ArrowUp, Mic } from 'lucide-react-native';
import { fonts, textQuiet, type } from '../../theme/tokens';

/**
 * The resting words and microphone of a box that asks the Assistant. Nothing is typed here: tapping opens the sheet (app/ask).
 * `resting` is the button at the end of the row.
 */
export function AskRow({ resting }: { resting?: ReactNode }) {
    const router = useRouter();
    const open = (listen?: boolean) => router.push(listen ? '/ask?listen=1' : '/ask');
    return (
        <>
            <Pressable style={s.input} onPress={() => open()} accessibilityRole="button" accessibilityLabel="Ask the Assistant">
                <Text style={s.placeholder} numberOfLines={1}>Ask me to do anything</Text>
            </Pressable>
            <Pressable style={[s.round, s.mic]} onPress={() => open(true)} hitSlop={5} accessibilityRole="button" accessibilityLabel="Dictate">
                <Mic size={16} color={textQuiet} />
            </Pressable>
            {resting ?? (
                <Pressable onPress={() => open()} style={[s.round, s.send]} hitSlop={5} accessibilityRole="button" accessibilityLabel="Write to the Assistant">
                    <ArrowUp size={17} color="#FFFFFF" />
                </Pressable>
            )}
        </>
    );
}

const s = StyleSheet.create({
    input: { flex: 1, alignSelf: 'stretch', justifyContent: 'center' },
    placeholder: { fontFamily: fonts.body, fontSize: type.title, color: textQuiet },
    round: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
    mic: { backgroundColor: 'rgba(17,24,39,0.05)' },
    send: { backgroundColor: '#0B1B3A', opacity: 0.35 },
});
