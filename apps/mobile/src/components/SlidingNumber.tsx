import { useEffect, useState } from 'react';
import { View, Text, StyleSheet, type StyleProp, type TextStyle } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, useAnimatedReaction, useReducedMotion, withDelay, withSpring, type SharedValue } from 'react-native-reanimated';

/**
 * React Native version of animate-ui's SlidingNumber (the web one draws DOM spans). Each digit sits on a wheel that springs
 * to its new value, straight through the digits in between. With `fromNumber` the number counts from it to `number` (and on
 * to every later `number`), the digits rolling on the way. Runs on the UI thread: counting doesn't re-render React.
 * Whole numbers only.
 */
const DIGIT_SPRING = { stiffness: 200, damping: 20, mass: 0.4 };
const COUNT_SPRING = { stiffness: 90, damping: 50, mass: 1 };
const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

interface Props {
    number: number;
    fromNumber?: number;
    /** Milliseconds before the first change. */
    delay?: number;
    /** Text before the digits, such as "K". */
    prefix?: string;
    thousandSeparator?: string;
    /** Font, size and colour of every character. */
    style?: StyleProp<TextStyle>;
}

function Digit({ value, place, settled, style, height }: { value: SharedValue<number>; place: number; settled: number; style: StyleProp<TextStyle>; height: number }) {
    const wheel = useSharedValue(Math.floor(Math.round(Math.abs(value.value)) / place) % 10);
    useAnimatedReaction(
        () => Math.floor(Math.round(Math.abs(value.value)) / place) % 10,
        (digit, previous) => { if (previous !== null && digit !== previous) wheel.value = withSpring(digit, DIGIT_SPRING); },
    );
    // A leading position takes no room until the count reaches it.
    const slot = useAnimatedStyle(() => (place > 1 && Math.round(Math.abs(value.value)) < place ? { opacity: 0, width: 0 } : { opacity: 1, width: 'auto' }));
    const roll = useAnimatedStyle(() => ({ transform: [{ translateY: -wheel.value * height }] }));
    return (
        <Animated.View style={[{ height, overflow: 'hidden' }, slot]}>
            {/* The slot is as wide as the digit it will come to rest on, so the resting number is spaced like ordinary text. */}
            <Text style={[style, styles.sizer]} allowFontScaling={false}>{settled}</Text>
            <Animated.View style={[styles.wheel, roll]}>
                {DIGITS.map((d) => <Text key={d} style={[style, styles.digit]} allowFontScaling={false}>{d}</Text>)}
            </Animated.View>
        </Animated.View>
    );
}

function Separator({ value, place, style, char }: { value: SharedValue<number>; place: number; style: StyleProp<TextStyle>; char: string }) {
    const slot = useAnimatedStyle(() => (Math.round(Math.abs(value.value)) < place ? { opacity: 0, width: 0 } : { opacity: 1, width: 'auto' }));
    return <Animated.View style={slot}><Text style={style} allowFontScaling={false}>{char}</Text></Animated.View>;
}

export function SlidingNumber({ number, fromNumber, delay = 0, prefix = '', thousandSeparator = ',', style }: Props) {
    const reduced = useReducedMotion();
    const target = Math.round(number);
    const start = Math.round(fromNumber ?? number);
    const value = useSharedValue(reduced ? target : start);
    const [first] = useState(() => ({ done: false }));
    useEffect(() => {
        if (reduced) { value.value = target; return; }
        const spring = withSpring(target, COUNT_SPRING);
        value.value = !first.done && delay > 0 ? withDelay(delay, spring) : spring;
        first.done = true;
    }, [target, reduced, delay, first, value]);

    const flat = StyleSheet.flatten(style) ?? {};
    const height = Math.round((flat.fontSize ?? 14) * 1.3);
    const text: TextStyle = { ...flat, lineHeight: height };

    // As many positions as the larger of the two ends needs.
    const places = Math.max(Math.abs(target), Math.abs(start), 1).toString().length;
    const parts = [];
    for (let i = places - 1; i >= 0; i--) {
        const place = 10 ** i;
        parts.push(<Digit key={`d${i}`} value={value} place={place} settled={Math.floor(Math.abs(target) / place) % 10} style={text} height={height} />);
        if (i > 0 && i % 3 === 0 && thousandSeparator) parts.push(<Separator key={`s${i}`} value={value} place={place} style={text} char={thousandSeparator} />);
    }
    const spoken = `${target < 0 ? '-' : ''}${prefix}${Math.abs(target).toLocaleString('en-US')}`;
    return (
        <View style={styles.row} accessible accessibilityLabel={spoken}>
            <Text style={text} allowFontScaling={false}>{target < 0 ? '-' : ''}{prefix}</Text>
            {parts}
        </View>
    );
}

const styles = StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center' },
    sizer: { opacity: 0 },
    wheel: { position: 'absolute', left: -8, right: -8, top: 0 },
    digit: { textAlign: 'center' },
});
