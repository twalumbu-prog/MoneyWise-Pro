import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Keyboard, Platform, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { colors } from '../../theme/tokens';
import { hapticTick } from '../../lib/haptics';
import { useJoinedBar } from './joinedBar';
import { hasLiquidGlass } from '../../theme/platform';
import { useAskBox, usePlusAboveBar } from '../../lib/barState';
import { ASK_BOX, FLOATING_BAR, PLUS_GAP, SYSTEM_BAR } from './floatingBar';

export const PILL_HEIGHT = FLOATING_BAR.height;
/** Room between the bar and the sides of the screen. On Android it lines up with the Assistant sheet on Home (GlassDock). */
const SIDE = Platform.OS === 'android' ? FLOATING_BAR.side : 14;
const PAD = 4;
/** The selected tab's icon and label (the unselected ones stay the faint grey). */
export const ACTIVE_TAB_COLOR = '#303030';
const LENS_INSET = 5; // the active bubble sits inside the pill
const LENS_RADIUS = 24;
const GAP = FLOATING_BAR.minBottom;

/** Space the floating bar covers at the bottom of a screen: add it to bottom padding so nothing hides behind it. `above` counts what floats over the bar too. */
export function useTabBarSpace(above = true) {
    const insets = useSafeAreaInsets();
    const askBox = useAskBox();
    const plusAbove = usePlusAboveBar();
    // iOS 26's system bar floats over the content (~70 + safe area), and so does the ask box, or the +, above it.
    if (hasLiquidGlass()) return Math.max(insets.bottom, 12) + 70 + (!above ? 0 : askBox ? ASK_BOX.height + ASK_BOX.gap : plusAbove ? SYSTEM_BAR.height + PLUS_GAP : 0);
    return PILL_HEIGHT + 4 + Math.max(insets.bottom, GAP);
}

let liquid = false;
try { liquid = Platform.OS === 'ios' && isLiquidGlassAvailable(); } catch { liquid = false; }

/** Glass surface: Liquid Glass on iOS 26+, frosted blur on older iOS and web, solid white on Android (no blur there, so see-through would be unreadable). */
function Surface({ style, lens }: { style?: StyleProp<ViewStyle>; lens?: boolean }) {
    if (liquid) {
        return <GlassView glassEffectStyle={lens ? 'clear' : 'regular'} colorScheme="light" isInteractive={!!lens} tintColor={lens ? 'rgba(255,255,255,0.35)' : undefined} style={style} />;
    }
    if (Platform.OS === 'android') {
        return <View style={[style, { backgroundColor: lens ? 'rgba(11,27,58,0.07)' : '#FFFFFF' }]} />;
    }
    return (
        <View style={[style, { overflow: 'hidden' }]}>
            <BlurView intensity={lens ? 40 : 35} tint="systemUltraThinMaterialLight" style={StyleSheet.absoluteFill} />
            <View style={[StyleSheet.absoluteFill, { backgroundColor: lens ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.06)' }]} />
        </View>
    );
}

/** Icon + label that pop a little when their tab becomes the active one. */
function Pop({ focused, children }: { focused: boolean; children: ReactNode }) {
    const scale = useRef(new Animated.Value(focused ? 1 : 0.94)).current;
    const lift = useRef(new Animated.Value(focused ? -1 : 0)).current;
    useEffect(() => {
        Animated.parallel([
            Animated.spring(scale, { toValue: focused ? 1.08 : 0.94, useNativeDriver: true, damping: 7, stiffness: 220, mass: 0.7 }),
            Animated.spring(lift, { toValue: focused ? -1.5 : 0, useNativeDriver: true, damping: 12, stiffness: 200 }),
        ]).start(() => {
            if (focused) Animated.spring(scale, { toValue: 1, useNativeDriver: true, damping: 14, stiffness: 180 }).start();
        });
    }, [focused, scale, lift]);
    return <Animated.View style={{ alignItems: 'center', gap: 3, transform: [{ scale }, { translateY: lift }] }}>{children}</Animated.View>;
}

/**
 * A floating glass pill with a raised glass bubble behind the active tab that slides between tabs — the iOS 26 tab bar look.
 * Hidden tabs (href: null) are skipped; icons and titles come from each screen's options.
 */
export function GlassTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
    const insets = useSafeAreaInsets();
    const [width, setWidth] = useState(0);
    const x = useRef(new Animated.Value(0)).current;
    const stretch = useRef(new Animated.Value(1)).current;
    const placed = useRef(false);
    const [kb, setKb] = useState(false);
    const joined = useJoinedBar();
    useEffect(() => {
        const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKb(true));
        const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKb(false));
        return () => { show.remove(); hide.remove(); };
    }, []);

    const visible = state.routes
        .map((route, index) => ({ route, index }))
        .filter(({ route }) => {
            const s = StyleSheet.flatten(descriptors[route.key]?.options?.tabBarItemStyle) as ViewStyle | undefined;
            return s?.display !== 'none';
        });
    const itemW = width && visible.length ? (width - PAD * 2) / visible.length : 0;
    const activeSlot = Math.max(0, visible.findIndex(({ index }) => index === state.index));

    useEffect(() => {
        if (!itemW) return;
        // First layout: jump into place. After that: slide, and stretch like a drop of liquid while moving.
        if (!placed.current) { x.setValue(activeSlot * itemW); placed.current = true; return; }
        Animated.spring(x, { toValue: activeSlot * itemW, useNativeDriver: true, damping: 15, stiffness: 170, mass: 0.9 }).start();
        Animated.sequence([
            Animated.timing(stretch, { toValue: 1.22, duration: 130, useNativeDriver: true }),
            Animated.spring(stretch, { toValue: 1, useNativeDriver: true, damping: 9, stiffness: 160 }),
        ]).start();
    }, [activeSlot, itemW, x, stretch]);

    if (kb) return null;
    const focusedStyle = StyleSheet.flatten(descriptors[state.routes[state.index].key]?.options?.tabBarStyle) as ViewStyle | undefined;
    if (focusedStyle?.display === 'none') return null;
    return (
        <View style={[styles.wrap, { paddingBottom: Math.max(insets.bottom, GAP) }]} pointerEvents="box-none">
            <View style={[styles.pill, Platform.OS === 'android' && styles.pillAndroid, joined && styles.pillJoined]} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
                {!joined && (
                    <View style={styles.shadow} pointerEvents="none">
                        <Surface style={styles.fill} />
                    </View>
                )}

                {itemW > 0 && (
                    <Animated.View pointerEvents="none" style={[styles.lens, { width: itemW, transform: [{ translateX: x }, { scaleX: stretch }] }]}>
                        {joined ? <View style={[styles.lensFill, { backgroundColor: '#EAF1FF' }]} /> : <Surface lens style={styles.lensFill} />}
                    </Animated.View>
                )}

                <View style={styles.row}>
                    {visible.map(({ route, index }) => {
                        const { options } = descriptors[route.key];
                        const focused = state.index === index;
                        // Android matches the iPhone bar: every tab is dark and the bubble marks the current one.
                        const color = focused || Platform.OS === 'android' ? ACTIVE_TAB_COLOR : colors.textFaint;
                        const label = typeof options.tabBarLabel === 'string' ? options.tabBarLabel : options.title ?? route.name;
                        return (
                            <Pressable
                                key={route.key}
                                accessibilityRole="button"
                                accessibilityState={focused ? { selected: true } : {}}
                                accessibilityLabel={label}
                                style={[styles.item, Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null]}
                                onPress={() => {
                                    const e = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                                    if (!focused && !e.defaultPrevented) {
                                        hapticTick(); // a light tick when the tab actually changes, not when tapping the one you are on
                                        navigation.navigate(route.name, route.params);
                                    }
                                }}
                                onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
                            >
                                <Pop focused={focused}>
                                    {options.tabBarIcon?.({ focused, color, size: 24 })}
                                    {/* Android names only the current tab; the others are just their icon. */}
                                    {(focused || Platform.OS !== 'android') && <Text numberOfLines={1} maxFontSizeMultiplier={1.1} style={[styles.label, { color }]}>{label}</Text>}
                                </Pop>
                            </Pressable>
                        );
                    })}
                </View>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    wrap: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: SIDE, backgroundColor: 'transparent' },
    pill: { height: PILL_HEIGHT, borderRadius: PILL_HEIGHT / 2 },
    // The shadow is on the pill itself: on Android an elevated child would be drawn over the icons.
    pillAndroid: { backgroundColor: '#FFFFFF', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(0,0,0,0.08)', elevation: 8 },
    // Joined to the Assistant box above: one white card, square at the top so the two meet with only a hairline between.
    pillJoined: {
        backgroundColor: '#FFFFFF', borderTopLeftRadius: 0, borderTopRightRadius: 0, borderWidth: 1, borderTopWidth: StyleSheet.hairlineWidth,
        borderColor: 'rgba(0,0,0,0.05)', borderTopColor: 'rgba(0,0,0,0.06)',
    },
    shadow: {
        ...StyleSheet.absoluteFillObject,
        borderRadius: PILL_HEIGHT / 2,
        shadowColor: '#0B1B3A',
        shadowOpacity: 0,
        shadowRadius: 16,
        shadowOffset: { width: 0, height: 8 },
        elevation: 0,
    },
    fill: { ...StyleSheet.absoluteFillObject, borderRadius: PILL_HEIGHT / 2, overflow: 'hidden' },
    lens: { position: 'absolute', left: PAD, top: LENS_INSET, bottom: LENS_INSET },
    lensFill: { flex: 1, borderRadius: LENS_RADIUS, overflow: 'hidden' },
    row: { flex: 1, flexDirection: 'row', paddingHorizontal: PAD },
    item: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 3 },
    label: { fontSize: 10, fontWeight: '600' },
});
