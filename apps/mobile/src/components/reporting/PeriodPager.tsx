import { useLayoutEffect, useRef, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { Easing, runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';

/** Room between two periods: the page's side margin, so nothing shows at rest and the next one appears as soon as a finger moves. */
const GAP = 20;

/**
 * Periods side by side: the one before, this one and the one after. The row follows the finger, so the next period is seen coming in.
 * Each page sits at its own place in the row (`offset` × a page), so changing period only slides the row; nothing is swapped on screen.
 * `offset` 0 is the current period and there is nothing after it. Give it a new `key` when the kind of period changes.
 */
export function PeriodPager({ offset, onStep, enabled, render }: { offset: number; onStep: (dir: -1 | 1) => void; enabled: boolean; render: (offset: number, current: boolean) => React.ReactNode }) {
    const [width, setWidth] = useState(0);
    const step = width + GAP;
    const reduced = useReducedMotion();
    const x = useSharedValue(0);
    const start = useSharedValue(0);
    const measured = useRef(0);
    useLayoutEffect(() => {
        if (!width) return;
        const to = -offset * step;
        x.value = measured.current === width ? withTiming(to, { duration: reduced ? 0 : 280, easing: Easing.out(Easing.cubic) }) : to;
        measured.current = width;
    }, [offset, width, step, reduced, x]);

    const pan = Gesture.Pan()
        .enabled(enabled && width > 0)
        .activeOffsetX([-12, 12])
        .failOffsetY([-12, 12])
        .onStart(() => { start.value = x.value; })
        .onUpdate((e) => {
            // Nothing lies past the current period: the row only gives a little.
            const past = offset >= 0 && e.translationX < 0;
            x.value = start.value + e.translationX * (past ? 0.2 : 1);
        })
        .onEnd((e) => {
            const far = Math.abs(e.translationX) > width * 0.25 || Math.abs(e.velocityX) > 600;
            const dir = e.translationX > 0 ? -1 : 1;
            if (far && !(dir === 1 && offset >= 0)) runOnJS(onStep)(dir);
            else x.value = withTiming(-offset * step, { duration: 200 });
        });
    const slide = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
    const beside = enabled && width > 0 ? [offset - 1, ...(offset < 0 ? [offset + 1] : [])] : [];

    return (
        <GestureDetector gesture={pan}>
            <View style={s.window} onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}>
                <Animated.View style={slide}>
                    {/* This page gives the row its height; the two beside it only hang there. */}
                    {[offset, ...beside].map((o) => (
                        <View key={o} style={o === offset ? [s.page, { left: o * step }] : [s.page, s.beside, { left: o * step, width }]}
                            pointerEvents={o === offset ? 'auto' : 'none'} accessibilityElementsHidden={o !== offset} importantForAccessibility={o === offset ? 'auto' : 'no-hide-descendants'}>
                            {render(o, o === offset)}
                        </View>
                    ))}
                </Animated.View>
            </View>
        </GestureDetector>
    );
}

const s = StyleSheet.create({
    window: { minHeight: 320 },
    page: { gap: 14 },
    beside: { position: 'absolute', top: 0 },
});
