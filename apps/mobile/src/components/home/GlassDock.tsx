import { useEffect, useState, type ReactNode } from 'react';
import { View, Keyboard, Platform, StyleSheet } from 'react-native';
import { GlassView } from 'expo-glass-effect';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FLOATING_BAR } from '../navigation/floatingBar';

/**
 * iOS 26 and Android. Apple's tab bar can't hold anything of ours, so this fakes one piece: a sheet of Liquid Glass with the same side
 * margins and rounded ends as the system bar, reaching down behind it. Our row sits in the top part and the bar sits over the rest.
 *
 * On Android the bar is our own floating one, and the sheet is plain white with the same measurements.
 *
 * These are the system bar's measurements on an iPhone with a home indicator. If the two edges don't line up on a device, change
 * them here.
 */
export const SYSTEM_BAR = { side: 21, bottom: 21, height: 62 };
const ANDROID = Platform.OS === 'android';
const ROW = 56;

export function GlassDock({ children }: { children: ReactNode }) {
    const insets = useSafeAreaInsets();
    const [keyboard, setKeyboard] = useState(0);
    useEffect(() => {
        const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (e) => setKeyboard(e.endCoordinates.height));
        const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboard(0));
        return () => { show.remove(); hide.remove(); };
    }, []);
    // With the keyboard up the bar is hidden behind it, so the row rides on the keyboard by itself.
    const typing = keyboard > 0;
    const barHeight = ANDROID ? FLOATING_BAR.height : SYSTEM_BAR.height;
    const shape = { height: typing ? ROW : ROW + barHeight, borderRadius: typing ? ROW / 2 : barHeight / 2 };
    if (ANDROID) {
        // Android measures the keyboard from the top of the system navigation, and the app draws behind that.
        const bottom = typing ? keyboard + insets.bottom + 8 : Math.max(insets.bottom, FLOATING_BAR.minBottom);
        return (
            <View style={[s.wrap, s.wrapAndroid, { bottom }]} pointerEvents="box-none">
                <View style={[s.sheetAndroid, shape]}><View style={s.row}>{children}</View></View>
            </View>
        );
    }
    return (
        <View style={[s.wrap, { bottom: typing ? keyboard + 8 : SYSTEM_BAR.bottom }]} pointerEvents="box-none">
            <GlassView glassEffectStyle="regular" colorScheme="light" tintColor="rgba(255,255,255,0.45)" style={[s.glass, shape]}>
                <View style={s.row}>{children}</View>
                {!typing && <View style={s.divider} />}
            </GlassView>
        </View>
    );
}

const s = StyleSheet.create({
    wrap: { position: 'absolute', left: SYSTEM_BAR.side, right: SYSTEM_BAR.side },
    wrapAndroid: { left: FLOATING_BAR.side, right: FLOATING_BAR.side },
    glass: { overflow: 'hidden' },
    sheetAndroid: { backgroundColor: '#FFFFFF', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(0,0,0,0.08)', elevation: 3 },
    row: { height: ROW, flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 22, paddingRight: 11 },
    divider: { height: StyleSheet.hairlineWidth, marginHorizontal: 22, backgroundColor: 'rgba(0,0,0,0.08)' },
});
