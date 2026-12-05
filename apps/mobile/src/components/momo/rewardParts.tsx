import { useEffect, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withDelay, withTiming, Easing, useReducedMotion } from 'react-native-reanimated';

/** Small pieces shared by the sections of the "All done" screen. */

/** `from` → `to`, easing out, once `delay` has passed (straight to `to` under reduced motion). */
export function useCountUp(from: number, to: number, delay = 350, ms = 1000): number {
    const reduced = useReducedMotion();
    const [v, setV] = useState(reduced ? to : from);
    useEffect(() => {
        if (reduced) { setV(to); return; }
        let raf = 0;
        const start = Date.now() + delay;
        const tick = () => {
            const t = Math.min(1, Math.max(0, (Date.now() - start) / ms));
            setV(from + (to - from) * (1 - Math.pow(1 - t, 3)));
            if (t < 1) raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [from, to, delay, ms, reduced]);
    return v;
}

/**
 * A bar in two colours: what was already there (`base`, still) and what was just added (`added`, growing out from it),
 * each with its own rounded ends. Both are fractions of the whole track.
 */
export function StackBar({ base, added, baseColor, addedColor, trackColor, delay = 600 }: { base: number; added: number; baseColor: string; addedColor: string; trackColor?: string; delay?: number }) {
    const reduced = useReducedMotion();
    const start = Math.max(0, Math.min(1, base));
    // However small, what was added stays visible.
    const end = added > 0 ? Math.max(0.03, Math.min(1 - start, added)) : 0;
    const grow = useSharedValue(reduced ? end : 0);
    useEffect(() => { grow.value = reduced ? end : withDelay(delay, withTiming(end, { duration: 1100, easing: Easing.out(Easing.cubic) })); }, [end, delay, reduced, grow]);
    const style = useAnimatedStyle(() => ({ width: `${grow.value * 100}%` }));
    return (
        <View style={[s.track, !!trackColor && { backgroundColor: trackColor }]}>
            {start > 0 && <View style={[s.part, { width: `${Math.min(start, 1 - end) * 100}%`, backgroundColor: baseColor }]} />}
            {end > 0 && <Animated.View style={[s.part, { backgroundColor: addedColor }, style]} />}
        </View>
    );
}

const s = StyleSheet.create({
    track: { flexDirection: 'row', gap: 2, height: 8, borderRadius: 4, backgroundColor: '#EEF0F3', overflow: 'hidden' },
    // Shrinks to make room for the gap when the two together fill the track.
    part: { borderRadius: 4, flexShrink: 1 },
});
