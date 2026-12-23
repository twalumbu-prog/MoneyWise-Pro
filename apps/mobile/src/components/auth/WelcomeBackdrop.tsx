import React, { useEffect, useRef } from 'react';
import { Image, StyleSheet, View, useWindowDimensions } from 'react-native';
import { LinearGradient as FadeGradient } from 'expo-linear-gradient';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';

/**
 * The welcome screen's background: shades of blue that melt into white towards the buttons, under a fine matte grain.
 *
 * Built to stay cheap on small phones:
 *   - the colour is ONE static SVG, drawn once, bigger than the screen and kept as a texture; moving it is only a
 *     transform on the UI thread (no re-draw, no JS per frame)
 *   - the grain is one small tiled image, never animated
 *   - nothing runs while the slides rest; the layer only moves for the ~0.9 s of a slide change, and not at all when the
 *     phone asks for reduced motion
 *
 * On a slide change the colour drifts sideways by a step and rises and settles along a parabola (up at the middle of the
 * move, back at the end), so the page feels like it is carried along with the slide.
 */
const STEP_X = 90;       // sideways drift per slide for the colour blooms (px); the base moves at a fraction of it
const BASE_K = 0.35;
const LIFT = 56;         // the parabola's peak (px): the blooms rise by this while the base dips a little the other way
const MARGIN_X = STEP_X * 2 + 40;
const MARGIN_Y = LIFT + 16;
const MOVE_MS = 900;
const EASE = Easing.bezier(0.65, 0, 0.35, 1);
const TILE = 256;        // the 512 px grain image drawn at 256 pt, so each speck is about one device pixel
const GRAIN = require('../../../assets/welcome/grain.png');

const smooth = (t: number) => t * t * (3 - 2 * t);
/** `n` stops easing from one opacity to another (smoothstep), so the fade has no visible steps. */
const easedStops = (color: string, from: number, to: number, o0: number, o1: number, n = 10) =>
    Array.from({ length: n + 1 }, (_, i) => {
        const t = i / n;
        return <Stop key={i} offset={from + (to - from) * t} stopColor={color} stopOpacity={o0 + (o1 - o0) * smooth(t)} />;
    });

/**
 * `edgeY` is where the blue should begin, measured from the top of the screen: just under the slide's title and text, so
 * those stay on white on any phone and the buttons below carry the colour. It comes from the real layout, not a screen fraction.
 */
export function WelcomeBackdrop({ index, edgeY }: { index: number; edgeY: number }) {
    const { width, height } = useWindowDimensions();
    const reduced = useReducedMotion();
    const x = useSharedValue(index);
    const p = useSharedValue(1);
    const first = useRef(true);

    useEffect(() => {
        if (first.current || reduced) { first.current = false; x.value = index; return; }
        p.value = 0;
        p.value = withTiming(1, { duration: MOVE_MS, easing: EASE });
        x.value = withTiming(index, { duration: MOVE_MS, easing: EASE });
    }, [index, reduced, x, p]);

    // Two depths: the dome barely moves, the lit blooms inside it travel further and rise along the parabola.
    const base = useAnimatedStyle(() => {
        const arc = 4 * p.value * (1 - p.value);
        return { transform: [{ translateX: -x.value * STEP_X * BASE_K }, { translateY: -arc * LIFT * 0.3 }] };
    });
    const blooms = useAnimatedStyle(() => {
        const arc = 4 * p.value * (1 - p.value);
        return { transform: [{ translateX: -x.value * STEP_X }, { translateY: -arc * LIFT }, { scale: 1 + arc * 0.08 }] };
    });

    // The colour only lives in the bottom part of the screen, so the layers start there (smaller textures, less to move).
    const TOP = height * 0.08; // starts above the dome's faded top edge, so the layer's own edge is never in view as it moves
    const W = width + MARGIN_X * 2;
    const H = height - TOP + MARGIN_Y;
    const grainTop = Math.round(height * 0.4);
    const grainH = height - grainTop;
    const cols = Math.ceil(width / TILE);
    const rows = Math.ceil(grainH / TILE);
    // dome geometry in layer units: centred low, wider than the screen, so the top edge is an arc rather than a line
    const cx = 0.5;
    const domeCyPx = height * 1.08;
    const domeRyPx = Math.max(height * 0.2, domeCyPx - (edgeY > 0 ? edgeY : height * 0.62));
    const cy = (domeCyPx - TOP) / H;
    const layerStyle = { position: 'absolute' as const, left: -MARGIN_X, top: TOP, width: W, height: H };
    const rx = (width * 1.05) / W;
    const ry = domeRyPx / H;

    return (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
            <Animated.View style={[layerStyle, base]} renderToHardwareTextureAndroid shouldRasterizeIOS>
                <Svg width={W} height={H}>
                    <Defs>
                        {/* the dome: deep blue at the bottom, then bright blue, then sky, easing out to nothing at its curved edge */}
                        <RadialGradient id="wbDome" cx={cx} cy={cy} rx={rx} ry={ry} fx={cx} fy={cy}>
                            <Stop offset={0} stopColor="#0052FF" stopOpacity={1} />
                            <Stop offset={0.3} stopColor="#0A66FF" stopOpacity={1} />
                            <Stop offset={0.52} stopColor="#0D8CFF" stopOpacity={1} />
                            {easedStops('#17B4FF', 0.68, 1, 1, 0, 14) as any}
                        </RadialGradient>
                    </Defs>
                    <Rect x={0} y={0} width={W} height={H} fill="url(#wbDome)" />
                </Svg>
            </Animated.View>

            <Animated.View style={[layerStyle, blooms]} renderToHardwareTextureAndroid shouldRasterizeIOS>
                <Svg width={W} height={H}>
                    <Defs>
                        <RadialGradient id="wbCyan" cx={0.3} cy={(domeCyPx - domeRyPx * 0.42 - TOP) / H} rx={0.3} ry={(domeRyPx * 0.25) / H} fx={0.3} fy={(domeCyPx - domeRyPx * 0.42 - TOP) / H}>
                            {easedStops('#00D2FF', 0, 1, 0.75, 0) as any}
                        </RadialGradient>
                        <RadialGradient id="wbRoyal" cx={0.74} cy={(domeCyPx - domeRyPx * 0.14 - TOP) / H} rx={0.34} ry={(domeRyPx * 0.3) / H} fx={0.74} fy={(domeCyPx - domeRyPx * 0.14 - TOP) / H}>
                            {easedStops('#0035E0', 0, 1, 0.7, 0) as any}
                        </RadialGradient>
                    </Defs>
                    <Rect x={0} y={0} width={W} height={H} fill="url(#wbCyan)" />
                    <Rect x={0} y={0} width={W} height={H} fill="url(#wbRoyal)" />
                </Svg>
            </Animated.View>

            {/* the grain, only over the blue: one small image tiled; it stays put while the colour moves under it, so it reads as a frosted surface */}
            <View style={[styles.grainWrap, { top: grainTop, height: grainH }]}>
                {Array.from({ length: rows * cols }, (_, k) => (
                    <Image
                        key={k}
                        source={GRAIN}
                        fadeDuration={0}
                        style={{ position: 'absolute', width: TILE, height: TILE, left: (k % cols) * TILE, top: Math.floor(k / cols) * TILE }}
                    />
                ))}
            </View>
            {/* ...and it fades in from nothing, so no grain shows on the white */}
            <FadeGradient colors={['#FFFFFF', 'rgba(255,255,255,0)']} style={[styles.grainFade, { top: grainTop, height: height * 0.22 }]} />
        </View>
    );
}

const styles = StyleSheet.create({
    grainWrap: { position: 'absolute', left: 0, right: 0, overflow: 'hidden', opacity: 0.6 },
    grainFade: { position: 'absolute', left: 0, right: 0 },
});
