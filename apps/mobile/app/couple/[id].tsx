import { useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, RefreshControl } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Sprout } from 'lucide-react-native';
import { coupleService } from 'core';
import { useGoBack } from '../../src/hooks/useGoBack';
import { AnimatedSegmented, AnimatedTabContent } from '../../src/components/AnimatedTabs';
import { PartnerGrow, PartnerSections } from '../../src/components/partner/PartnerSections';
import { colors, fonts, radius } from '../../src/theme/tokens';

/**
 * One connection (your Couple, or a friend). Opened from an invite or a notification, and with ?setup=1 right after
 * connecting, so the sharing choices come first. The same content is on their profile (app/people/[id].tsx).
 */
export default function PartnerScreen() {
    const { id, setup } = useLocalSearchParams<{ id: string; setup?: string }>();
    const insets = useSafeAreaInsets();
    const goBack = useGoBack();
    const qc = useQueryClient();
    const [mode, setMode] = useState<'home' | 'grow'>('home');
    const q = useQuery({ queryKey: ['couple', id], queryFn: () => coupleService.get(String(id)), retry: false });
    const d = q.data;
    const first = d?.partnerName?.split(' ')[0] ?? 'Your partner';
    const connected = !!d && !d.waitingForPartner;
    const showGrow = mode === 'grow' && connected;

    return (
        <View style={[styles.root, showGrow && { backgroundColor: '#FFFFFF' }]}>
            <Stack.Screen options={{ headerShown: false }} />
            <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
                <Pressable style={styles.iconBtn} onPress={() => goBack()} accessibilityRole="button" accessibilityLabel="Go back"><ChevronLeft size={20} color={colors.textMuted} /></Pressable>
                <Text style={styles.pageTitle} numberOfLines={1}>{d ? (d.partnerName ? first : d.kind === 'COUPLE' ? 'Couple' : 'Friend') : ''}</Text>
            </View>

            {connected && (
                <View style={styles.toggleWrap}>
                    <AnimatedSegmented
                        value={mode}
                        onChange={(v) => setMode(v as 'home' | 'grow')}
                        trackStyle={styles.segment}
                        indicatorStyle={styles.segmentIndicator}
                        itemStyle={styles.segmentBtn}
                        items={(['home', 'grow'] as const).map((v) => ({
                            value: v,
                            content: (
                                <View style={styles.segmentInner}>
                                    {v === 'grow' && <Sprout size={15} color={mode === 'grow' ? '#16A34A' : colors.textMuted} />}
                                    <Text style={[styles.segmentText, mode === v && styles.segmentTextActive]}>{v === 'home' ? 'Home' : 'Grow'}</Text>
                                </View>
                            ),
                        }))}
                    />
                </View>
            )}

            <AnimatedTabContent tabKey={showGrow ? 'grow' : 'home'} index={showGrow ? 1 : 0} style={{ flex: 1 }}>
                {showGrow ? <PartnerGrow id={String(id)} /> : (
                    <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + 32 }]} showsVerticalScrollIndicator={false}
                        refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { void qc.invalidateQueries({ queryKey: ['couple'] }); }} tintColor={colors.blue} />}>
                        <PartnerSections id={String(id)} setup={setup === '1'} />
                    </ScrollView>
                )}
            </AnimatedTabContent>
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvas },
    header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingBottom: 12, marginBottom: 4 },
    pageTitle: { flex: 1, fontFamily: fonts.advercase, fontSize: 30, color: '#000000' },
    iconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
    page: { paddingHorizontal: 20, paddingTop: 4, gap: 16 },
    toggleWrap: { paddingHorizontal: 20, paddingBottom: 12 },
    segment: { flexDirection: 'row', padding: 4, backgroundColor: colors.chipActiveBg, borderRadius: radius.pill },
    segmentBtn: { flex: 1, paddingVertical: 9, borderRadius: radius.pill, alignItems: 'center' },
    segmentIndicator: { borderRadius: radius.pill, backgroundColor: colors.surface, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
    segmentInner: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    segmentText: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.textMuted },
    segmentTextActive: { color: colors.text },
});
