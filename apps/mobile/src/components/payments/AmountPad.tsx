import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Delete } from 'lucide-react-native';
import { hapticError, hapticImpact } from '../../lib/haptics';
import { colors, fonts } from '../../theme/tokens';

const MAX_WHOLE_DIGITS = 9;

/** The amount after a key press, or null when the key would break it (a third decimal, a second point, too long). */
export function pressAmount(value: string, key: string): string | null {
    if (key === 'del') return value.slice(0, -1);
    if (key === '.') return value.includes('.') ? null : `${value || '0'}.`;
    const [whole, cents] = value.split('.');
    if (cents !== undefined) return cents.length >= 2 ? null : value + key;
    if (whole === '0') return key === '0' ? null : key;
    return whole.length >= MAX_WHOLE_DIGITS ? null : value + key;
}

/** "1250.5" → "1,250.5". What is typed is what shows, with thousands separated. */
export function formatTyped(value: string): string {
    if (!value) return '0';
    const [whole, cents] = value.split('.');
    const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return cents === undefined ? grouped : `${grouped}.${cents}`;
}

function useReduceMotion() {
    const [reduce, setReduce] = useState(false);
    useEffect(() => {
        void AccessibilityInfo.isReduceMotionEnabled().then(setReduce).catch(() => undefined);
        const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
        return () => sub.remove();
    }, []);
    return reduce;
}

/** One digit, which rises into place when it first appears. */
function Digit({ char, size, color, still }: { char: string; size: number; color: string; still: boolean }) {
    const t = useRef(new Animated.Value(still ? 1 : 0)).current;
    useEffect(() => {
        if (!still) Animated.timing(t, { toValue: 1, duration: 150, useNativeDriver: true }).start();
    }, [still, t]);
    return (
        <Animated.Text
            allowFontScaling={false}
            style={[styles.digit, { fontSize: size, lineHeight: size * 1.18, color, opacity: t, transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [size * 0.25, 0] }) }] }]}
        >
            {char}
        </Animated.Text>
    );
}

/** The big centred amount. `shake` changes each time a key is refused. */
export function AmountDisplay({ value, shake = 0, tone = 'normal' }: { value: string; shake?: number; tone?: 'normal' | 'over' }) {
    const reduce = useReduceMotion();
    const x = useRef(new Animated.Value(0)).current;
    useEffect(() => {
        if (!shake || reduce) return;
        Animated.sequence([-10, 10, -6, 6, 0].map((to) => Animated.timing(x, { toValue: to, duration: 45, useNativeDriver: true }))).start();
    }, [shake, reduce, x]);
    const text = formatTyped(value);
    const size = text.length <= 5 ? 72 : text.length <= 7 ? 62 : text.length <= 10 ? 50 : 40;
    const color = tone === 'over' ? colors.danger : value ? colors.navy : colors.textFaint;
    return (
        <Animated.View style={[styles.display, { transform: [{ translateX: x }] }]} accessible accessibilityLabel={`${text} kwacha`} accessibilityLiveRegion="polite">
            <Text allowFontScaling={false} style={[styles.currency, { fontSize: size * 0.52, marginTop: size * 0.16 }]}>K</Text>
            {text.split('').map((c, i) => <Digit key={`${i}-${c}`} char={c} size={size} color={color} still={reduce} />)}
        </Animated.View>
    );
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'];

/** The app's own number pad: always on screen, so nothing jumps when a keyboard would slide up. */
export function Keypad({ value, onChange, onRefused, disabled }: { value: string; onChange: (v: string) => void; onRefused?: () => void; disabled?: boolean }) {
    const { height } = useWindowDimensions();
    const keyHeight = Math.round(Math.min(64, Math.max(48, height * 0.074)));
    const press = (k: string) => {
        const next = pressAmount(value, k);
        if (next === null) { hapticError(); onRefused?.(); return; }
        hapticImpact('Light');
        onChange(next);
    };
    return (
        <View style={[styles.pad, disabled && { opacity: 0.3 }]} pointerEvents={disabled ? 'none' : 'auto'}>
            {KEYS.map((k) => (
                <Pressable
                    key={k}
                    onPress={() => press(k)}
                    onLongPress={k === 'del' ? () => { hapticImpact('Medium'); onChange(''); } : undefined}
                    style={({ pressed }) => [styles.key, { height: keyHeight }, pressed && styles.keyPressed]}
                    accessibilityRole="button"
                    accessibilityLabel={k === 'del' ? 'Delete' : k === '.' ? 'Decimal point' : k}
                >
                    {k === 'del'
                        ? <Delete size={26} color={colors.navy} strokeWidth={1.8} />
                        : <Text allowFontScaling={false} style={styles.keyText}>{k}</Text>}
                </Pressable>
            ))}
        </View>
    );
}

const styles = StyleSheet.create({
    display: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'center' },
    currency: { fontFamily: fonts.bodyBold, color: colors.textMuted, marginRight: 4 },
    digit: { fontFamily: fonts.bodyBold, fontVariant: ['tabular-nums'], includeFontPadding: false },
    pad: { flexDirection: 'row', flexWrap: 'wrap' },
    key: { width: '33.333%', alignItems: 'center', justifyContent: 'center', borderRadius: 16 },
    keyPressed: { backgroundColor: colors.canvasAlt },
    keyText: { fontFamily: fonts.bodyMedium, fontSize: 28, color: colors.navy },
});
