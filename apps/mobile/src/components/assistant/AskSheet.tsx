import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { GlassView } from 'expo-glass-effect';
import { useRouter, type Href } from 'expo-router';
import { ChevronDown } from 'lucide-react-native';
import { AskRow } from './AskRow';
import { TourTarget } from '../walkthrough/TourTarget';
import { AstroidIcon } from '../icons/AstroidIcon';
import { hapticTick } from '../../lib/haptics';
import { assistantRoute, setAskBox, useAskBox } from '../../lib/barState';
import { textQuiet } from '../../theme/tokens';
import { ASK_BOX, SYSTEM_BAR, SYSTEM_SHEET } from '../navigation/floatingBar';

/** The sheet's edges, a little outside the bar's, so the bar and the + sit framed inside it. */
const SIDE = SYSTEM_BAR.side - SYSTEM_SHEET.around;
const BOTTOM = SYSTEM_BAR.bottom - SYSTEM_SHEET.around;
const HEIGHT = SYSTEM_SHEET.around + SYSTEM_BAR.height + SYSTEM_SHEET.over + ASK_BOX.height;

/**
 * iOS 26. One sheet of Liquid Glass behind the system tab bar and the +, with the row to ask the Assistant in its top part.
 * It has to be drawn by the page, not over the tabs: only what is in the page lies *behind* the bar. So each tab's screen ends with one.
 * Swiping it down (or its arrow) hides it: Intelligence returns to the bar, the + moves just above it, and its menu offers the box back.
 */
export function AskSheet({ tour }: { tour?: boolean }) {
    const router = useRouter();
    const wanted = useAskBox();
    const reduced = useReducedMotion();
    const [mounted, setMounted] = useState(wanted);
    const away = HEIGHT + BOTTOM;
    const y = useSharedValue(wanted ? 0 : away);

    // Slides rather than fades: Liquid Glass doesn't draw inside a view that is fading.
    useEffect(() => {
        if (wanted) { setMounted(true); y.value = reduced ? 0 : withSpring(0, { damping: 18, stiffness: 180 }); return; }
        y.value = withTiming(away, { duration: reduced ? 0 : 240 }, (done) => { if (done) runOnJS(setMounted)(false); });
    }, [wanted, reduced, y, away]);

    const hideBox = () => { hapticTick(); setAskBox(false); };
    const swipe = Gesture.Pan().activeOffsetY(12).failOffsetX([-16, 16])
        .onUpdate((e) => { y.value = Math.max(0, e.translationY); })
        .onEnd((e) => { if (e.translationY > 32 || e.velocityY > 600) runOnJS(hideBox)(); else y.value = withSpring(0, { damping: 18, stiffness: 180 }); });
    const slide = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));

    if (!mounted) return null;
    const row = (children: ReactNode) => (tour ? <TourTarget id="ask-box" style={s.row}>{children}</TourTarget> : <View style={s.row}>{children}</View>);

    return (
        <GestureDetector gesture={swipe}>
            <Animated.View style={[s.wrap, slide]}>
                <GlassView glassEffectStyle="regular" colorScheme="light" tintColor="rgba(255,255,255,0.72)" style={s.glass}>
                    {row(<>
                        <Pressable onPress={() => router.navigate(assistantRoute() as Href)} hitSlop={6} style={s.side} accessibilityRole="button" accessibilityLabel="Open Intelligence">
                            <AstroidIcon size={20} color="#303030" />
                        </Pressable>
                        <AskRow
                            resting={(
                                <Pressable onPress={hideBox} hitSlop={5} style={s.side} accessibilityRole="button" accessibilityLabel="Hide the ask box">
                                    <ChevronDown size={18} color={textQuiet} />
                                </Pressable>
                            )}
                        />
                    </>)}
                </GlassView>
            </Animated.View>
        </GestureDetector>
    );
}

const s = StyleSheet.create({
    wrap: { position: 'absolute', bottom: BOTTOM, left: SIDE, right: SIDE },
    glass: { height: HEIGHT, borderRadius: SYSTEM_BAR.height / 2 + SYSTEM_SHEET.around, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth * 2, borderColor: 'rgba(0,0,0,0.09)' },
    row: { height: ASK_BOX.height, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14 },
    side: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
});
