import { useEffect, useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { MessageCircle } from 'lucide-react-native';
import { QuickAddMenu } from '../home/QuickAddSheet';
import { setAskBox, setQuickAddOpen, useAskBox, usePlusAboveBar, useQuickAddOpen } from '../../lib/barState';
import { PLUS_GAP, SYSTEM_BAR } from './floatingBar';

/**
 * iOS 26, over the system tab bar on every tab: our + in the round button at the bar's end. (The ask box is AskSheet, drawn by each
 * page so that it lies behind the bar.) With the box hidden the + floats just above the bar, and its menu offers the box back.
 */
export function SystemBarOverlay({ tab, pro, assistant }: { tab: string; pro: boolean; assistant: boolean }) {
    const box = useAskBox();
    const open = useQuickAddOpen();
    const plusAbove = usePlusAboveBar();
    // Typing, the + would sit on the keyboard's own keys.
    const [keyboard, setKeyboard] = useState(false);
    useEffect(() => {
        const show = Keyboard.addListener('keyboardWillShow', () => setKeyboard(true));
        const hide = Keyboard.addListener('keyboardWillHide', () => setKeyboard(false));
        return () => { show.remove(); hide.remove(); };
    }, []);

    return (
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
            {/* Not on Intelligence, where it would sit on the message box and the bar is already full. */}
            {!keyboard && !(assistant && tab === 'bi') && (
                <QuickAddMenu
                    open={open} onOpenChange={setQuickAddOpen} pro={pro} glass
                    bottom={SYSTEM_BAR.bottom + (plusAbove ? SYSTEM_BAR.height + PLUS_GAP : 0)} right={SYSTEM_BAR.side} size={SYSTEM_BAR.height}
                    extra={assistant && !box ? { label: 'Show the ask box', hint: 'Ask the Assistant from any page', Icon: MessageCircle, onPress: () => setAskBox(true) } : undefined}
                />
            )}
        </View>
    );
}
