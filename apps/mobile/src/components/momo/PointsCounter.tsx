import { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, StyleSheet } from 'react-native';
import Animated, { useSharedValue, useAnimatedProps, useAnimatedStyle, withTiming, withDelay, withSequence, useReducedMotion, Easing } from 'react-native-reanimated';
import { Star } from 'lucide-react-native';
import { fonts } from '../../theme/tokens';

/**
 * Counting Number's settle with no bounce, but on a set length so a gain of ten can be watched going up: a spring races
 * through the first numbers. This ticks at a readable pace and eases into the last one.
 */
const COUNT = { duration: 2400, easing: Easing.out(Easing.sin) };
/** Waits for the next transaction to finish fading in, so the eye is free for the count. */
const START_MS = 450;
/** How long the "+10" stays up before it fades. */
const GAIN_MS = 2800;
const AnimatedInput = Animated.createAnimatedComponent(TextInput);

/**
 * The points earned in this sitting, in the confirm page's top bar. The number counts on from where it is, on the UI
 * thread (no render per tick), so it stays smooth while the next transaction is being drawn.
 *
 * Nothing in here is positioned absolutely: an absolute label mounted under the pill made the page's layout take seconds.
 */
export function PointsCounter({ points }: { points: number }) {
    const reduced = useReducedMotion();
    const value = useSharedValue(points);
    const last = useRef(points);
    useEffect(() => {
        const up = points - last.current;
        last.current = points;
        // A booking that failed drops straight back, with nothing to celebrate.
        if (up <= 0 || reduced) value.value = points;
        else value.value = withDelay(START_MS, withTiming(points, COUNT));
    }, [points, reduced, value]);
    const text = useAnimatedProps(() => {
        const n = String(Math.round(value.value));
        return { text: n, defaultValue: n };
    });
    return (
        <View accessible accessibilityLabel={`${points} points`} accessibilityLiveRegion="polite">
            <View style={styles.pill}>
                <Star size={14} color="#F59E0B" fill="#FBBF24" />
                {/* A text field is what can be written to from the UI thread; its width follows the number it is heading for. */}
                <AnimatedInput style={[styles.value, { width: String(points).length * 9 + 1 }]} animatedProps={text} editable={false} pointerEvents="none" underlineColorAndroid="transparent" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden />
            </View>
        </View>
    );
}

/**
 * The "+10" that rises just above the main button, where the thumb has just been, as the count above goes up.
 * `lift` is how far above the foot of the page it sits; `shift` moves it over the button when Skip is beside it.
 */
export function PointsGain({ points, lift, shift }: { points: number; lift: number; shift: number }) {
    const last = useRef(points);
    const [gain, setGain] = useState(0);
    const flash = useSharedValue(0);
    useEffect(() => {
        const up = points - last.current;
        last.current = points;
        if (up <= 0) return;
        setGain(up);
        flash.value = withDelay(START_MS, withSequence(withTiming(1, { duration: 300 }), withDelay(GAIN_MS, withTiming(0, { duration: 500 }))));
    }, [points, flash]);
    const style = useAnimatedStyle(() => ({ opacity: flash.value, transform: [{ translateY: (1 - flash.value) * 8 }] }));
    return (
        // Always there and only faded, hanging out of a box with no height, so showing it moves and re-lays out nothing.
        <View style={[styles.gainBox, { paddingLeft: shift, transform: [{ translateY: -lift }] }]} pointerEvents="none">
            <Animated.View style={[styles.gainPill, style]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Text style={styles.gain}>+{gain}</Text>
            </Animated.View>
        </View>
    );
}

const styles = StyleSheet.create({
    pill: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 28, paddingHorizontal: 10, borderRadius: 14, backgroundColor: '#FFF7E6' },
    value: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#000000', fontVariant: ['tabular-nums'], padding: 0, textAlign: 'center' },
    gainBox: { height: 0, alignItems: 'center', zIndex: 2 },
    gainPill: { height: 28, paddingHorizontal: 12, borderRadius: 14, justifyContent: 'center', backgroundColor: '#E8F7EE' },
    gain: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#16A34A' },
});
