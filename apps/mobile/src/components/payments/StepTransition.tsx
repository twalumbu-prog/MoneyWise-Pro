import { useRef } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { Easing, SlideInLeft, SlideInRight } from 'react-native-reanimated';

const EASE = Easing.bezier(0.2, 0.9, 0.2, 1);

/**
 * Moving between the steps of a payment slides like a page push: forwards from the right, back from the left.
 * It only moves and never fades, because Liquid Glass stops drawing under a see-through parent.
 * Reanimated follows the system's Reduce Motion setting.
 */
export function StepTransition({ step, index, children }: { step: string; index: number; children: React.ReactNode }) {
    const last = useRef({ step, index, forwards: true, moved: false });
    if (last.current.step !== step) last.current = { step, index, forwards: index > last.current.index, moved: true };
    const { forwards, moved } = last.current;
    return (
        // The first step arrives with the screen itself.
        <Animated.View key={step} style={styles.fill} entering={moved ? (forwards ? SlideInRight : SlideInLeft).duration(320).easing(EASE) : undefined}>
            {children}
        </Animated.View>
    );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
