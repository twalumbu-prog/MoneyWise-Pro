import { useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { Check, Flame, Gift, Lock, PiggyBank, Receipt, CalendarDays, Zap, type LucideIcon } from 'lucide-react-native';
import { engagementService } from 'core';
import type { ChallengePath, PathMetric, PathStep } from 'core';
import { colors, fonts, radius } from '../theme/tokens';
import { cardShadow } from '../components/home/HomeCard';

export const PATH_QUERY_KEY = ['challenge-path'];
const ICONS: Record<PathMetric, LucideIcon> = { LOG: Receipt, SAVE: PiggyBank, DAYS: CalendarDays, ACTIONS: Zap, STREAK: Flame };
/** Where "Continue" takes you for each kind of step. */
const GO: Record<PathMetric, string> = { LOG: '/manual-entry', SAVE: '/savings?tab=GOAL', DAYS: '/(tabs)', ACTIONS: '/manual-entry', STREAK: '/(tabs)' };
/** The path winds: each step sits a little left or right of the middle. */
const SWAY = [0, 58, 0, -58, 0];
const QUARTER_COLORS: [string, string][] = [['#0B57D0', '#0842A0'], ['#0F9D6E', '#0B7350'], ['#7C5CE0', '#5B3FC0'], ['#F07C12', '#C2410C'], ['#0891B2', '#0E7490']];

/** The challenge path: ten quarters of five steps. Finish one to open the next; the third step of each is a chest. */
export function PathView({ onSave }: { /** Used when the path is already on the Savings page. */ onSave?: () => void }) {
    const router = useRouter();
    const q = useQuery<ChallengePath>({ queryKey: PATH_QUERY_KEY, queryFn: () => engagementService.path(), staleTime: 15_000, retry: false });
    const [open, setOpen] = useState<number | null>(null);
    const p = q.data;
    if (q.isPending) return <ActivityIndicator color={colors.blue} style={{ marginTop: 40 }} />;
    if (q.isError || !p) return <Pressable onPress={() => { void q.refetch(); }}><Text style={s.muted}>Couldn’t load your challenges. Tap to try again.</Text></Pressable>;

    const Node = (step: PathStep, slot: number) => {
        const Icon = step.chest ? Gift : step.status === 'DONE' ? Check : step.status === 'LOCKED' ? Lock : ICONS[step.metric];
        const current = step.status === 'CURRENT', done = step.status === 'DONE';
        const face = done ? (step.chest ? '#E3A008' : colors.blue) : current ? '#FFFFFF' : '#E5E7EB';
        const edge = done ? (step.chest ? '#B27B00' : '#0842A0') : current ? colors.blue : '#D1D5DB';
        const ink = done ? '#FFFFFF' : current ? colors.blue : step.chest ? '#B27B00' : '#9CA3AF';
        return (
            <View key={step.step} style={{ alignItems: 'center', gap: 8 }}>
                <View style={[s.node, step.chest && s.chest, { backgroundColor: face, borderColor: edge, marginLeft: SWAY[slot] * 2 }]}>
                    <Icon size={step.chest ? 32 : 26} color={ink} strokeWidth={2.6} />
                </View>
                {current ? (
                    <View style={s.current}>
                        <Text style={s.currentTitle}>{step.title}</Text>
                        <View style={s.bar}><View style={[s.barFill, { width: `${Math.round((step.have / step.need) * 100)}%` }]} /></View>
                        <Text style={s.hint}>{step.have} of {step.need} · +{step.xp} bonus points{step.chest ? ' and a streak freeze' : ''}</Text>
                        <Pressable style={s.cta} onPress={() => (step.metric === 'SAVE' && onSave ? onSave() : router.push(GO[step.metric] as any))} accessibilityRole="button"><Text style={s.ctaText}>Continue</Text></Pressable>
                    </View>
                ) : (
                    <Text style={[s.caption, { marginLeft: SWAY[slot] * 2 }]}>{step.chest ? 'Chest' : step.title} · +{step.xp} points</Text>
                )}
            </View>
        );
    };

    return (
        <View style={{ gap: 14 }}>
            <Text style={s.muted}>{p.finished ? 'You walked the whole path.' : `Quarter ${p.current} of ${p.quarters.length}`} · {p.bonusXp} bonus points earned</Text>
            {p.quarters.map((quarter) => {
                const here = quarter.quarter === p.current && !quarter.done;
                const expanded = open === null ? here : open === quarter.quarter;
                const locked = !here && !quarter.done;
                const doneCount = quarter.steps.filter((x) => x.status === 'DONE').length;
                return (
                    <View key={quarter.quarter} style={{ gap: 18 }}>
                        <Pressable onPress={() => setOpen(expanded ? 0 : quarter.quarter)} accessibilityRole="button" accessibilityState={{ expanded }}>
                            <LinearGradient colors={locked ? ['#C7CCD4', '#AEB4BF'] : QUARTER_COLORS[(quarter.quarter - 1) % QUARTER_COLORS.length]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.banner}>
                                <View style={{ flex: 1 }}>
                                    <Text style={s.bannerLabel}>QUARTER {quarter.quarter}</Text>
                                    <Text style={s.bannerTitle}>{quarter.name}</Text>
                                </View>
                                {locked ? <Lock size={18} color="#FFFFFF" /> : <Text style={s.bannerCount}>{doneCount}/{quarter.steps.length}</Text>}
                            </LinearGradient>
                        </Pressable>
                        {expanded && <View style={{ gap: 18, paddingBottom: 8 }}>{quarter.steps.map(Node)}</View>}
                    </View>
                );
            })}
            <Text style={s.fine}>Quarters are stages, not dates: there’s no deadline. Bonus points count toward your weekly league.</Text>
        </View>
    );
}

const s = StyleSheet.create({
    muted: { fontFamily: fonts.bodyMedium, fontSize: 12.5, color: colors.textMuted, textAlign: 'center' },
    fine: { fontFamily: fonts.body, fontSize: 11, color: colors.textFaint, textAlign: 'center', lineHeight: 15 },
    banner: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 20, paddingHorizontal: 18, paddingVertical: 14 },
    bannerLabel: { fontFamily: fonts.bodyBold, fontSize: 11, color: 'rgba(255,255,255,0.85)', letterSpacing: 0.8 },
    bannerTitle: { fontFamily: fonts.bodyBold, fontSize: 17, color: '#FFFFFF', marginTop: 2 },
    bannerCount: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#FFFFFF' },
    node: { width: 68, height: 64, borderRadius: 34, borderWidth: 2, borderBottomWidth: 7, alignItems: 'center', justifyContent: 'center' },
    chest: { width: 78, height: 72, borderRadius: 22 },
    caption: { fontFamily: fonts.body, fontSize: 11.5, color: colors.textMuted },
    current: { alignSelf: 'stretch', backgroundColor: '#FFFFFF', borderRadius: 22, borderWidth: 1, borderColor: '#E5E7EB', padding: 16, gap: 8, ...cardShadow },
    currentTitle: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#000000', textAlign: 'center' },
    bar: { height: 9, borderRadius: 5, backgroundColor: '#E5E7EB', overflow: 'hidden' },
    barFill: { height: 9, borderRadius: 5, backgroundColor: colors.blue },
    hint: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted, textAlign: 'center' },
    cta: { minHeight: 46, borderRadius: radius.pill, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
    ctaText: { fontFamily: fonts.bodyBold, fontSize: 14.5, color: '#FFFFFF' },
});
