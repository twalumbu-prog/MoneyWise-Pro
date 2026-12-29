import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { GlassView } from 'expo-glass-effect';
import { hasLiquidGlass } from '../theme/platform';

/** A round back, close or header button: real Liquid Glass on iOS 26, a soft grey circle elsewhere. */
export function GlassButton({ onPress, label, children, style }: { onPress: () => void; label: string; children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
    return (
        <Pressable onPress={onPress} hitSlop={8} style={style} accessibilityRole="button" accessibilityLabel={label}>
            {({ pressed }) => hasLiquidGlass()
                ? <GlassView glassEffectStyle="regular" isInteractive colorScheme="light" style={s.circle}>{children}</GlassView>
                : <View style={[s.circle, s.plain, pressed && { opacity: 0.6 }]}>{children}</View>}
        </Pressable>
    );
}

const s = StyleSheet.create({
    circle: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
    plain: { backgroundColor: 'rgba(17,24,39,0.05)' },
});
