import { useEffect, useRef } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatKwacha } from 'core';
import { useCountUp } from '../momo/rewardParts';
import { PrimaryButton } from '../payments/PrimaryButton';
import { SuccessMark } from '../payments/SuccessMark';
import { hapticSuccess } from '../../lib/haptics';
import { colors, fonts, textQuiet } from '../../theme/tokens';

/**
 * The payment went through. In a second and a half: the ring lands, its tick draws while one soft ripple leaves it, the amount counts up,
 * and the details rise underneath. Under Reduce Motion everything is simply there.
 */
export function InvestSuccess({ title, amount, line, note, rows, onDone }: {
    title: string; amount: number; line: string; note?: string; rows: { label: string; value: string }[]; onDone: () => void;
}) {
    const insets = useSafeAreaInsets();
    const still = useReducedMotion();
    const shown = useCountUp(0, amount, 420, 700);
    const v = (n: number) => useRef(new Animated.Value(still ? 1 : n)).current;
    const pop = v(0), draw = v(0), ripple = v(0), text = v(0), card = v(0);

    useEffect(() => {
        hapticSuccess();
        AccessibilityInfo.announceForAccessibility(`${title}. ${formatKwacha(amount)} ${line}`);
        if (still) return;
        const ease = (x: Animated.Value, delay: number, duration: number, native = true) => Animated.timing(x, { toValue: 1, delay, duration, easing: Easing.out(Easing.cubic), useNativeDriver: native });
        const all = Animated.parallel([
            Animated.spring(pop, { toValue: 1, friction: 6, tension: 110, useNativeDriver: true }),
            ease(draw, 220, 340, false), ease(ripple, 320, 900), ease(text, 380, 380), ease(card, 760, 420),
        ]);
        all.start();
        return () => all.stop();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const rise = (x: Animated.Value, from: number) => ({ opacity: x, transform: [{ translateY: x.interpolate({ inputRange: [0, 1], outputRange: [from, 0] }) }] });
    return (
        <View style={[s.root, { paddingTop: insets.top, paddingBottom: insets.bottom + 12 }]}>
            <View style={s.middle}>
                <View style={s.mark}>
                    <Animated.View style={[s.ripple, { opacity: ripple.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.35, 0] }), transform: [{ scale: ripple.interpolate({ inputRange: [0, 1], outputRange: [1, 2.1] }) }] }]} />
                    <Animated.View style={{ opacity: pop.interpolate({ inputRange: [0, 0.4], outputRange: [0, 1], extrapolate: 'clamp' }), transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }] }}>
                        <SuccessMark draw={draw} size={88} />
                    </Animated.View>
                </View>
                <Animated.View style={[s.words, rise(text, 14)]}>
                    <Text style={s.title}>{title}</Text>
                    <Text style={s.amount} numberOfLines={1} adjustsFontSizeToFit>{formatKwacha(shown)}</Text>
                    <Text style={s.line}>{line}</Text>
                </Animated.View>
                <Animated.View style={[s.card, rise(card, 20)]}>
                    {rows.map((r) => (
                        <View key={r.label} style={s.row}>
                            <Text style={s.label}>{r.label}</Text>
                            <Text style={s.value} numberOfLines={1} ellipsizeMode="middle">{r.value}</Text>
                        </View>
                    ))}
                </Animated.View>
                {!!note && <Animated.Text style={[s.note, { opacity: card }]}>{note}</Animated.Text>}
            </View>
            <PrimaryButton label="Done" onPress={onDone} />
        </View>
    );
}

const s = StyleSheet.create({
    root: { flex: 1, paddingHorizontal: 20, backgroundColor: colors.surface },
    middle: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 24 },
    mark: { width: 88, height: 88, alignItems: 'center', justifyContent: 'center' },
    ripple: { position: 'absolute', width: 88, height: 88, borderRadius: 44, borderWidth: 3, borderColor: colors.positive },
    words: { alignSelf: 'stretch', alignItems: 'center', gap: 4 },
    title: { fontFamily: fonts.bodyBold, fontSize: 16, color: textQuiet },
    amount: { fontFamily: fonts.bodyBold, fontSize: 40, lineHeight: 48, color: colors.navy, fontVariant: ['tabular-nums'] },
    line: { fontFamily: fonts.body, fontSize: 16, color: textQuiet, textAlign: 'center' },
    card: { alignSelf: 'stretch', borderRadius: 20, borderWidth: 1, borderColor: colors.borderStrong, paddingHorizontal: 16, paddingVertical: 6 },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16, minHeight: 44 },
    label: { fontFamily: fonts.body, fontSize: 14, color: textQuiet },
    value: { flexShrink: 1, fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text, textAlign: 'right' },
    note: { fontFamily: fonts.body, fontSize: 13, lineHeight: 19, color: textQuiet, textAlign: 'center', paddingHorizontal: 12, marginTop: -8 },
});
