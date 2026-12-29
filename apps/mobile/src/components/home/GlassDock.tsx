import { useEffect, useState, type ReactNode } from 'react';
import { View, Keyboard, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FLOATING_BAR } from '../navigation/floatingBar';

const ROW = 56;

/**
 * Android. A plain white sheet with the same side margins and rounded ends as our floating tab bar, reaching down behind it so the two
 * look like one piece: the row to ask the Assistant sits in the top part and the bar over the rest. (iPhones: SystemBarOverlay.)
 */
export function GlassDock({ children }: { children: ReactNode }) {
    const insets = useSafeAreaInsets();
    const [keyboard, setKeyboard] = useState(0);
    useEffect(() => {
        const show = Keyboard.addListener('keyboardDidShow', (e) => setKeyboard(e.endCoordinates.height));
        const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboard(0));
        return () => { show.remove(); hide.remove(); };
    }, []);
    // With the keyboard up the bar is hidden behind it, so the row rides on the keyboard by itself.
    const typing = keyboard > 0;
    const shape = { height: typing ? ROW : ROW + FLOATING_BAR.height, borderRadius: typing ? ROW / 2 : FLOATING_BAR.height / 2 };
    // Android measures the keyboard from the top of the system navigation, and the app draws behind that.
    const bottom = typing ? keyboard + insets.bottom + 8 : Math.max(insets.bottom, FLOATING_BAR.minBottom);
    return (
        <View style={[s.wrap, { bottom }]} pointerEvents="box-none">
            <View style={[s.sheet, shape]}><View style={s.row}>{children}</View></View>
        </View>
    );
}

const s = StyleSheet.create({
    wrap: { position: 'absolute', left: FLOATING_BAR.side, right: FLOATING_BAR.side },
    sheet: { backgroundColor: '#FFFFFF', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(0,0,0,0.08)', elevation: 3 },
    row: { height: ROW, flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 22, paddingRight: 11 },
});
