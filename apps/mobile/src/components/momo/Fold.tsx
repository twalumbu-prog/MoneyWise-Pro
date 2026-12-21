import { useEffect, useState, type ReactNode } from 'react';
import { View, StyleSheet } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, useReducedMotion, withTiming, runOnJS, Easing } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';

export const FOLD_MS = 350;
const EASE = Easing.bezier(0.215, 0.61, 0.355, 1);
const EDGE = 16;

/**
 * Animate UI's accordion panel: the height grows from 0 while the content fades in, over 350ms on a soft ease-out, and
 * while it moves its bottom edge fades so it never meets what follows with a hard cut. It folds back the same way, then
 * unmounts. (Their 2px blur is left out: React Native can't blur a view on iOS.) Under reduced motion the height changes
 * at once and only the fade plays.
 */
export function Fold({ open, appear, children }: {
    open: boolean;
    /** Unfold when it first appears already open, instead of showing at rest. */
    appear?: boolean;
    children: ReactNode;
}) {
    const reduced = useReducedMotion();
    const [mounted, setMounted] = useState(open);
    if (open && !mounted) setMounted(true);
    // The content is measured out of the layout's flow, so the closed (zero-height) box can't squash it. One that starts
    // open stays in the flow until it has been measured, so it never flashes empty.
    const [inFlow, setInFlow] = useState(open && !appear);
    const full = useSharedValue(0); // the content's own height
    const p = useSharedValue(open && !appear ? 1 : 0);
    useEffect(() => {
        p.value = withTiming(open ? 1 : 0, { duration: FOLD_MS, easing: EASE }, (done) => { if (done && !open) runOnJS(setMounted)(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);
    const box = useAnimatedStyle(() => ({
        opacity: p.value,
        height: full.value === 0 ? (p.value === 1 ? undefined : 0) : reduced ? (p.value > 0 ? full.value : 0) : full.value * p.value,
    }));
    const edge = useAnimatedStyle(() => ({ height: reduced ? 0 : Math.min(EDGE, full.value * (1 - p.value)) }));
    if (!mounted) return null;
    return (
        <Animated.View style={[styles.box, box]}>
            <View style={inFlow ? undefined : styles.measured} onLayout={(e) => { full.value = e.nativeEvent.layout.height; if (inFlow) setInFlow(false); }}>{children}</View>
            <Animated.View style={[styles.edge, edge]} pointerEvents="none">
                <LinearGradient colors={['rgba(255,255,255,0)', '#FFFFFF']} style={StyleSheet.absoluteFill} />
            </Animated.View>
        </Animated.View>
    );
}

const styles = StyleSheet.create({
    box: { overflow: 'hidden' },
    measured: { position: 'absolute', top: 0, left: 0, right: 0 },
    edge: { position: 'absolute', left: 0, right: 0, bottom: 0 },
});
