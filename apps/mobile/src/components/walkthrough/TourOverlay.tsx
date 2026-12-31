import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Svg, { Path, Rect as SvgRect } from 'react-native-svg';
import { useReducedMotion } from 'react-native-reanimated';
import { usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { X } from 'lucide-react-native';
import { goTo, measureTarget, scrollPage, tour, useTour, type Rect } from '../../lib/tour';
import { useTabBarSpace } from '../navigation/GlassTabBar';
import { colors, fonts, radius, textQuiet, type } from '../../theme/tokens';

const PAD = 6;
const GAP = 14;
const same = (a: Rect[], b: Rect[]) => a.length === b.length && a.every((r, i) => (['x', 'y', 'width', 'height'] as const).every((k) => Math.abs(r[k] - b[i][k]) < 1.5));
/** A rounded rectangle, as a hole in the dimming. */
const hole = ({ x, y, width: w, height: h }: Rect) => {
    const r = Math.min(16, w / 2, h / 2);
    return `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}z`;
};

/**
 * The walkthrough on screen: a light dimming with the thing being explained left clear, and a card beside it. It never
 * takes a touch outside its own card, so the app works as usual underneath and the person can wander off; a small card
 * then offers the way back.
 */
export const TourOverlay: React.FC = () => {
    const { step, lesson, index, total, did } = useTour();
    const pathname = usePathname();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const barSpace = useTabBarSpace();
    const reduced = useReducedMotion();
    const { width: W, height: H } = useWindowDimensions();
    const [rects, setRects] = useState<Rect[]>([]);
    const [cardH, setCardH] = useState(190);
    const [waited, setWaited] = useState(false);
    const show = useRef(new Animated.Value(0)).current;

    const here = !!step && step.onScreen(pathname);
    const done = !!step?.until && did.has(step.until);
    const next = lesson?.steps[index + 1] ?? null;
    /** Been on this step's screen, so leaving it means something. */
    const visited = useRef<unknown>(null);
    if (here) visited.current = step;

    // Moving on is read from where the person is, not from touches: a tap that opened the next page has worked.
    useEffect(() => {
        if (!step) return;
        const last = index + 1 >= total;
        if (done && last) { tour.next(); return; }
        // A step whose page never opened hasn't been done.
        if (here || step.advance !== 'tap' || visited.current !== step) return;
        if (next?.onScreen(pathname)) tour.next();
        // The last thing was "tap this", and they did. (Backing out of a page without doing it isn't that.)
        else if (last) { if (step.until) tour.stop(); else tour.next(); }
    }, [step, here, done, next, pathname, index, total]);

    // Follow the element: it moves when the page scrolls, loads or animates.
    const looking = here && !done;
    useEffect(() => {
        setRects([]);
        setWaited(false);
        if (!step || !looking) return;
        let alive = true;
        let tries = 0; // a page still loading may not be long enough to scroll the first time
        let hold = 0;
        let missing = 0;
        const tick = async () => {
            const found = (await Promise.all([step.target, ...(step.also ? [step.also] : [])].map(measureTarget))).filter((r): r is Rect => !!r);
            if (!alive) return;
            const main = found[0];
            if (!main) {
                missing += 1;
                if (missing === 7) { if (step.optional) { tour.next(); return; } setWaited(true); }
            } else if (hold > 0) hold -= 1;
            else if (!step.fixed && tries < 3) {
                // Scroll just enough for it and the card both to fit, and never up behind the page's own header.
                const top = insets.top + 130;
                const room = H - barSpace - 200;
                const over = main.y + main.height - room;
                const dy = over > 0 ? Math.min(over, main.y - top) : main.y < insets.top ? main.y - top : 0;
                if (Math.abs(dy) > 4) { tries += 1; hold = 3; scrollPage(pathname, dy); }
            }
            setRects((prev) => (same(prev, found) ? prev : found));
        };
        // A page sliding in is measured once it has arrived.
        const first = setTimeout(tick, 350);
        const id = setInterval(tick, 280);
        return () => { alive = false; clearTimeout(first); clearInterval(id); };
    }, [step, looking, pathname, H, barSpace, insets.top]);

    const title = step ? (typeof step.title === 'function' ? step.title(did) : step.title) : '';
    // Done here, and what's next is on another page: say so, and let them stay and do more if they like.
    const doneHere = here && done && !!step?.doneNote && !!next && !next.onScreen(pathname);
    const visible = !!step && (doneHere || !done) && (doneHere ? true : here ? rects.length > 0 || waited : visited.current === step || index > 0);
    useEffect(() => {
        if (!visible) { show.setValue(0); return; }
        show.setValue(reduced ? 1 : 0);
        if (!reduced) Animated.timing(show, { toValue: 1, duration: 220, easing: Easing.out(Easing.quad), useNativeDriver: false }).start();
        if (here && !doneHere && step) AccessibilityInfo.announceForAccessibility([title, step.body, step.hint].filter(Boolean).join('. '));
    }, [visible, step, here, doneHere]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!step || !lesson || !visible) return null;

    const close = (
        <Pressable onPress={tour.stop} hitSlop={12} accessibilityRole="button" accessibilityLabel="Stop the walkthrough"><X size={18} color={textQuiet} /></Pressable>
    );

    // Somewhere else: a way back, and nothing dimmed.
    // Learn lists every lesson already, and the pill would cover some of them.
    if (!here && pathname === '/learn') return null;
    if (!here || doneHere) {
        const to = doneHere ? next! : step;
        return (
            <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.root]}>
                <Animated.View style={[styles.back, { bottom: doneHere ? insets.bottom + 86 : barSpace + 12, opacity: show }]}>
                    <Text style={styles.backText} numberOfLines={1}>{doneHere ? step.doneNote : lesson.title}</Text>
                    <Pressable style={styles.primary} onPress={() => goTo(router, to.route)} accessibilityRole="button" accessibilityLabel={`Carry on with ${lesson.title}`}>
                        <Text style={styles.primaryText}>Carry on</Text>
                    </Pressable>
                    {close}
                </Animated.View>
            </View>
        );
    }

    // The end of a lesson leads to the next one.
    const more = step.more ?? (step.advance === 'next' && index + 1 >= total ? { label: 'More lessons', route: '/learn' } : null);
    const holes = rects.map((r) => {
        const x = Math.max(4, r.x - PAD); const y = Math.max(insets.top, r.y - PAD);
        return { x, y, width: Math.min(W - 4, r.x + r.width + PAD) - x, height: Math.min(H - 4, r.y + r.height + PAD) - y };
    }).filter((r, i) => r.width > 0 && r.height > 0 && (step.fixed || i > 0 || r.y < H - barSpace - 40)); // never a ring on the bar over something out of sight
    const main = holes[0];

    // Under the element if it fits, else over it, else resting at the bottom.
    let top = H - barSpace - cardH - 12;
    if (main) {
        const under = main.y + main.height + GAP;
        const over = main.y - GAP - cardH;
        const floor = holes[1] ? holes[1].y - GAP : H - insets.bottom - 12;
        if (under + cardH <= floor) top = under;
        else if (over >= insets.top + 8) top = over;
        else {
            // Longer than the room there is: show the start of it, and the card below that.
            top = Math.max(insets.top + 8, (holes[1] ? floor : H - Math.max(barSpace, insets.bottom) - 12) - cardH);
            if (top - GAP - main.y > 70) main.height = Math.min(main.height, top - GAP - main.y);
        }
    }

    return (
        <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.root]}>
            <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: show }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Svg width={W} height={H}>
                    <Path d={`M0 0H${W}V${H}H0z${holes.map(hole).join('')}`} fillRule="evenodd" fill="#080C18" fillOpacity={main ? 0.42 : 0} />
                    {holes.map((r, i) => <SvgRect key={`o${i}`} x={r.x} y={r.y} width={r.width} height={r.height} rx={16} fill="none" stroke={colors.blue} strokeWidth={5} />)}
                    {holes.map((r, i) => <SvgRect key={`i${i}`} x={r.x} y={r.y} width={r.width} height={r.height} rx={16} fill="none" stroke="#FFFFFF" strokeWidth={2.5} />)}
                </Svg>
            </Animated.View>

            <Animated.View
                style={[styles.card, { top, opacity: show, transform: [{ translateY: show.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }] }]}
                onLayout={(e) => setCardH(Math.ceil(e.nativeEvent.layout.height))}
                accessibilityViewIsModal={false}
            >
                <View style={styles.top}>
                    <Text style={styles.count}>{total > 1 ? `${index + 1} of ${total}` : lesson.title}</Text>
                    {close}
                </View>
                <Text style={styles.title} accessibilityRole="header">{title}</Text>
                <Text style={styles.body}>{step.body}</Text>
                <View style={styles.actions}>
                    {step.advance === 'tap'
                        ? !!step.hint && <Text style={styles.hint}>{step.hint}</Text>
                        : (
                            <Pressable style={({ pressed }) => [styles.primary, pressed && { opacity: 0.85 }]} onPress={() => { tour.next(); if (next && !next.onScreen(pathname)) goTo(router, next.route); }} accessibilityRole="button">
                                <Text style={styles.primaryText}>{step.button ?? (index + 1 >= total ? 'Done' : 'Next')}</Text>
                            </Pressable>
                        )}
                    {!!more && (
                        <Pressable onPress={() => { const to = more.route; tour.next(); goTo(router, to); }} hitSlop={10} accessibilityRole="button">
                            <Text style={styles.more}>{more.label}</Text>
                        </Pressable>
                    )}
                    {!more && index > 0 && step.advance === 'next' && lesson.steps[index - 1].onScreen(pathname) && (
                        <Pressable onPress={tour.back} hitSlop={10} accessibilityRole="button"><Text style={styles.more}>Back</Text></Pressable>
                    )}
                </View>
            </Animated.View>
        </View>
    );
};

const shadow = { shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 12 } as const;

const styles = StyleSheet.create({
    root: { zIndex: 9000, elevation: 9000 },
    card: { position: 'absolute', left: 20, right: 20, backgroundColor: '#FFFFFF', borderRadius: 24, paddingHorizontal: 18, paddingTop: 14, paddingBottom: 16, ...shadow },
    top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 22, marginBottom: 6 },
    count: { fontFamily: fonts.bodyMedium, fontSize: type.caption, color: textQuiet },
    title: { fontFamily: fonts.bodyBold, fontSize: type.heading, color: colors.text },
    body: { fontFamily: fonts.body, fontSize: type.title, lineHeight: 20, color: '#374151', marginTop: 4 },
    actions: { flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 12 },
    primary: { backgroundColor: colors.blue, borderRadius: radius.pill, paddingHorizontal: 22, minHeight: 40, justifyContent: 'center' },
    primaryText: { fontFamily: fonts.bodyBold, fontSize: type.title, color: '#FFFFFF' },
    hint: { fontFamily: fonts.bodyBold, fontSize: type.title, color: colors.blue },
    more: { fontFamily: fonts.bodyMedium, fontSize: type.title, color: textQuiet },
    back: { position: 'absolute', left: 20, right: 20, flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: '#FFFFFF', borderRadius: radius.pill, paddingLeft: 20, paddingRight: 18, paddingVertical: 8, ...shadow },
    backText: { flex: 1, fontFamily: fonts.bodyBold, fontSize: type.title, color: colors.text },
});
