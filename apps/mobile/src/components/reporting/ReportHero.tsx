import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { useQuery } from '@tanstack/react-query';
import { ChartNoAxesColumn, ChevronDown, ChevronUp } from 'lucide-react-native';
import { highlightsService } from 'core';
import { ConfettiOverlay } from '../onboarding/ConfettiOverlay';
import { cardBorder, colors, fonts, navyGradient, textQuiet, type } from '../../theme/tokens';

const MARK = { positive: '#7FA58C', neutral: '#9AA8BC', warning: '#C08A6A' } as const;

/**
 * The figure at the top of Reporting and, under it, the highlights: one card. The arrow lets the white part down out of the navy part
 * and takes it back up. The chart opens from inside it.
 */
export function ReportHero({ label, value, loading, orgId, onChart }: { label: string; value: string; loading: boolean; orgId: string | null; onChart: () => void }) {
    const [open, setOpen] = useState(false);
    const [confetti, setConfetti] = useState(false);
    const { data, isLoading } = useQuery({ queryKey: ['highlights', orgId], queryFn: () => highlightsService.getHighlights(), staleTime: 5 * 60_000 });
    const cards = data?.cards ?? [];

    // An achievement counts as seen, and is celebrated, when the highlights are opened.
    const seen = useRef('');
    useEffect(() => {
        const ids = (data?.achievements ?? []).map((a) => a.id);
        if (!open || !ids.length || seen.current === ids.join()) return;
        seen.current = ids.join();
        setConfetti(true);
        highlightsService.acknowledgeAchievements(ids).catch(() => undefined);
    }, [open, data]);

    const reduced = useReducedMotion();
    const [tall, setTall] = useState(0);
    const p = useSharedValue(0);
    useEffect(() => { p.value = withTiming(open ? 1 : 0, { duration: reduced ? 0 : 280, easing: Easing.out(Easing.cubic) }); }, [open, reduced, p]);
    const drop = useAnimatedStyle(() => ({ height: p.value * tall }), [tall]);
    const turn = useAnimatedStyle(() => ({ transform: [{ rotate: `${p.value * 180}deg` }] }));

    return (
        <View style={s.card}>
            <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${label}, ${value}`} accessibilityHint={open ? 'Hides the highlights' : 'Shows the highlights'}>
                <LinearGradient {...navyGradient} style={s.top}>
                    <View style={s.row}>
                        <Text style={s.label} numberOfLines={1}>{label}</Text>
                        <Animated.View style={[s.arrow, turn]}><ChevronDown size={16} color="#FFFFFF" /></Animated.View>
                    </View>
                    {loading ? <ActivityIndicator color="#FFFFFF" style={s.spinner} /> : <Text style={s.value} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>}
                </LinearGradient>
            </Pressable>
            <Animated.View style={[s.clip, drop]} accessibilityElementsHidden={!open} importantForAccessibility={open ? 'auto' : 'no-hide-descendants'} pointerEvents={open ? 'auto' : 'none'}>
                <View style={s.under} onLayout={(e) => setTall(e.nativeEvent.layout.height)}>
                    {isLoading ? <ActivityIndicator color={colors.blue} /> : cards.length === 0
                        ? <Text style={s.body}>Nothing stands out yet. Highlights appear here as money comes in and goes out.</Text>
                        : cards.map((c) => (
                            <View key={c.id} style={s.item}>
                                <View style={[s.mark, { backgroundColor: MARK[c.tone] ?? MARK.neutral }]} />
                                <View style={{ flex: 1, gap: 2 }}>
                                    <Text style={s.title}>{c.title}</Text>
                                    <Text style={s.body}>{c.body}</Text>
                                </View>
                            </View>
                        ))}
                    <View style={s.foot}>
                        <Pressable onPress={onChart} style={({ pressed }) => [s.action, pressed && { opacity: 0.6 }]} accessibilityRole="button">
                            <ChartNoAxesColumn size={18} color={colors.blue} />
                            <Text style={s.chartText}>See the chart</Text>
                        </Pressable>
                        {/* The way back up, where the reading ends. */}
                        <Pressable onPress={() => setOpen(false)} style={({ pressed }) => [s.action, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel="Close highlights">
                            <Text style={s.closeText}>Close</Text>
                            <ChevronUp size={18} color={textQuiet} />
                        </Pressable>
                    </View>
                </View>
            </Animated.View>
            {confetti && <ConfettiOverlay />}
        </View>
    );
}

const s = StyleSheet.create({
    card: { borderRadius: 24, overflow: 'hidden', backgroundColor: colors.surface },
    top: { paddingHorizontal: 20, paddingVertical: 20, minHeight: 100 },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    label: { flex: 1, fontFamily: fonts.bodyBold, fontSize: type.body, color: 'rgba(255,255,255,0.85)' },
    value: { fontFamily: fonts.bodyBold, fontSize: 34, color: '#FFFFFF', marginTop: 4, letterSpacing: -0.5 },
    spinner: { marginTop: 12, alignSelf: 'flex-start' },
    arrow: { width: 28, height: 28, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.22)', alignItems: 'center', justifyContent: 'center' },
    clip: { overflow: 'hidden' },
    // Measured at its full height whatever the clip shows of it.
    under: { position: 'absolute', left: 0, right: 0, top: 0, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 8, gap: 16 },
    item: { flexDirection: 'row', gap: 12 },
    mark: { width: 4, borderRadius: 2 },
    title: { fontFamily: fonts.bodyBold, fontSize: type.title, color: '#000000' },
    body: { fontFamily: fonts.body, fontSize: type.body, lineHeight: 19, color: textQuiet },
    foot: { flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: cardBorder },
    action: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 },
    closeText: { fontFamily: fonts.bodyBold, fontSize: type.title, color: textQuiet },
    chartText: { fontFamily: fonts.bodyBold, fontSize: type.title, color: colors.blue },
});
