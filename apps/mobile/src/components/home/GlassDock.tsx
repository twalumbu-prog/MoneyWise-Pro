import { useEffect, useState, type ReactNode } from 'react';
import { View, Keyboard, Platform, StyleSheet } from 'react-native';
import { GlassView } from 'expo-glass-effect';

/**
 * iOS 26 only. Apple's tab bar can't hold anything of ours, so this fakes one piece: a sheet of Liquid Glass with the same side
 * margins and rounded ends as the system bar, reaching down behind it. Our row sits in the top part and the bar sits over the rest.
 *
 * These are the system bar's measurements on an iPhone with a home indicator. If the two edges don't line up on a device, change
 * them here.
 */
export const SYSTEM_BAR = { side: 21, bottom: 21, height: 62 };
const ROW = 56;

export function GlassDock({ children }: { children: ReactNode }) {
    const [keyboard, setKeyboard] = useState(0);
    useEffect(() => {
        const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (e) => setKeyboard(e.endCoordinates.height));
        const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboard(0));
        return () => { show.remove(); hide.remove(); };
    }, []);
    // With the keyboard up the bar is hidden behind it, so the row rides on the keyboard by itself.
    const typing = keyboard > 0;
    return (
        <View style={[s.wrap, { bottom: typing ? keyboard + 8 : SYSTEM_BAR.bottom }]} pointerEvents="box-none">
            <GlassView glassEffectStyle="regular" colorScheme="light" tintColor="rgba(255,255,255,0.45)" style={[s.glass, { height: typing ? ROW : ROW + SYSTEM_BAR.height, borderRadius: typing ? ROW / 2 : SYSTEM_BAR.height / 2 }]}>
                <View style={s.row}>{children}</View>
                {!typing && <View style={s.divider} />}
            </GlassView>
        </View>
    );
}

const s = StyleSheet.create({
    wrap: { position: 'absolute', left: SYSTEM_BAR.side, right: SYSTEM_BAR.side },
    glass: { overflow: 'hidden' },
    row: { height: ROW, flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 22, paddingRight: 11 },
    divider: { height: StyleSheet.hairlineWidth, marginHorizontal: 22, backgroundColor: 'rgba(0,0,0,0.08)' },
});
