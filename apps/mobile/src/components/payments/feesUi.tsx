import type { ReactNode } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AlertCircle, Check } from 'lucide-react-native';
import type { FeeChild } from 'core';
import { hapticTick } from '../../lib/haptics';
import { fonts, textQuiet, type } from '../../theme/tokens';

/**
 * The parts every school-fees page is built from, so they stay one design.
 * Three corner sizes (cards 18, controls 14, buttons 28), the app's text sizes, and one rule: only what is chosen is raised.
 */
export const F = {
    blue: '#006AFF', blueInk: '#0A4FBF', tint: '#EAF2FF', tintSoft: '#F5F9FF',
    ink: '#111827', quiet: textQuiet, faint: '#9CA3AF',
    line: '#E3E6EB', hair: '#EEF0F3', tile: '#F4F5F7',
    good: '#047857', goodBg: '#ECFDF5', warn: '#92400E', warnBg: '#FFFBEB', bad: '#B42318', badBg: '#FEF2F2',
} as const;

export const fs = StyleSheet.create({
    page: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 28, gap: 24 },
    pageTitle: { fontFamily: fonts.bodyBold, fontSize: 22, lineHeight: 28, color: F.ink },
    section: { fontFamily: fonts.bodyBold, fontSize: type.heading, color: F.ink },
    name: { fontFamily: fonts.bodyBold, fontSize: type.title, color: F.ink },
    amount: { fontFamily: fonts.bodyBold, fontSize: type.title, color: F.ink },
    quiet: { fontFamily: fonts.body, fontSize: type.body, lineHeight: 18, color: F.quiet },
    small: { fontFamily: fonts.body, fontSize: type.caption, lineHeight: 16, color: F.quiet },
    link: { fontFamily: fonts.bodyBold, fontSize: type.body, color: F.blue },
    // A list card that can be chosen. The flat one keeps the raised edge's space, so choosing it doesn't move the page.
    card: { borderRadius: 18, borderWidth: 1.5, borderColor: F.line, backgroundColor: '#FFFFFF', marginBottom: 1.5 },
    cardOn: { borderColor: F.blue, backgroundColor: F.tintSoft, borderBottomWidth: 3, marginBottom: 0 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 13 },
    panel: { borderRadius: 18, borderWidth: 1, borderColor: F.line, backgroundColor: '#FFFFFF', paddingHorizontal: 16 },
    tick: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: '#C4C9D2', backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
    tickOn: { backgroundColor: F.blue, borderColor: F.blue },
    tab: { flex: 1, minWidth: 96, height: 42, paddingHorizontal: 12, borderRadius: 14, backgroundColor: F.tile, borderWidth: 1.5, borderBottomWidth: 3, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
    tabOn: { backgroundColor: F.tint, borderColor: F.blue },
    tabText: { fontFamily: fonts.bodyMedium, fontSize: type.body, color: '#374151' },
    tabTextOn: { fontFamily: fonts.bodyBold, color: F.blueInk },
    alert: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, backgroundColor: F.badBg, borderRadius: 14, padding: 14 },
    alertText: { flex: 1, fontFamily: fonts.bodyMedium, fontSize: type.body, lineHeight: 18, color: F.bad },
    footer: { paddingHorizontal: 20, paddingTop: 12, gap: 10, borderTopWidth: 1, borderTopColor: F.hair, backgroundColor: '#FFFFFF' },
    mark: { width: 28, height: 28, borderRadius: 8, backgroundColor: F.tint, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
    markText: { fontFamily: fonts.bodyBold, fontSize: type.caption, color: F.blueInk },
});

export function Tick({ on }: { on: boolean }) {
    return <View style={[fs.tick, on && fs.tickOn]}>{on && <Check size={13} color="#FFFFFF" strokeWidth={3.5} />}</View>;
}

/** The school's logo, or its first letter when it has none. */
export function SchoolMark({ school }: { school: FeeChild['school'] }) {
    return (
        <View style={fs.mark}>
            {school.logo ? <Image source={{ uri: school.logo }} style={{ width: 28, height: 28 }} resizeMode="contain" accessibilityIgnoresInvertColors />
                : <Text style={fs.markText}>{school.name.trim().charAt(0).toUpperCase()}</Text>}
        </View>
    );
}

export function FeesAlert({ children }: { children: string }) {
    return <View style={fs.alert} accessibilityRole="alert"><AlertCircle size={18} color={F.bad} /><Text style={fs.alertText}>{children}</Text></View>;
}

/** The bar at the bottom of every page: what to do next, always in the same place. */
export function FeesFooter({ inset, children }: { inset: number; children: ReactNode }) {
    return <View style={[fs.footer, { paddingBottom: inset + 12 }]}>{children}</View>;
}

/** Which child's basket is showing, when more than one is being paid for. */
export function ChildTabs({ kids, active, onPick }: { kids: FeeChild[]; active: string; onPick: (id: string) => void }) {
    if (kids.length < 2) return null;
    return (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 20, paddingVertical: 8, gap: 8 }}>
            {kids.map((c) => {
                const on = c.student_id === active;
                return (
                    <Pressable key={c.student_id} onPress={() => { hapticTick(); onPick(c.student_id); }} style={[fs.tab, on && fs.tabOn]} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={c.name}>
                        <Text style={[fs.tabText, on && fs.tabTextOn]} numberOfLines={1}>{c.name.split(' ')[0]}</Text>
                    </Pressable>
                );
            })}
        </ScrollView>
    );
}
