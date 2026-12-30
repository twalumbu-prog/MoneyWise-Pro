import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { GlassView } from 'expo-glass-effect';
import { hapticImpact } from '../../lib/haptics';
import { hasLiquidGlass } from '../../theme/platform';
import { colors, fonts } from '../../theme/tokens';

/**
 * The main button of a payment step: blue Liquid Glass on iOS 26, solid blue elsewhere.
 * `disabled` can't be pressed. `muted` looks disabled but can be, so that pressing it can say what is missing.
 */
export function PrimaryButton({ label, onPress, disabled, muted, busy }: { label: string; onPress: () => void; disabled?: boolean; muted?: boolean; busy?: boolean }) {
    const off = disabled || muted;
    const content = busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={[s.text, off && s.textOff]}>{label}</Text>;
    return (
        <Pressable
            onPress={() => { if (!muted) hapticImpact('Medium'); onPress(); }}
            disabled={disabled || busy}
            accessibilityRole="button"
            accessibilityState={{ disabled: !!off, busy: !!busy }}
        >
            {({ pressed }) => !off && hasLiquidGlass()
                ? <GlassView glassEffectStyle="regular" tintColor={colors.blue} isInteractive style={s.button}>{content}</GlassView>
                : <View style={[s.button, off ? s.off : s.solid, pressed && !off && { opacity: 0.85 }]}>{content}</View>}
        </Pressable>
    );
}

const s = StyleSheet.create({
    button: { minHeight: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
    solid: { backgroundColor: colors.blue },
    off: { backgroundColor: colors.borderStrong },
    text: { fontFamily: fonts.bodyBold, fontSize: 16, color: '#FFFFFF' },
    textOff: { color: '#5B6472' },
});
