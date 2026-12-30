import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInUp } from 'react-native-reanimated';
import * as Clipboard from 'expo-clipboard';
import { Check, ChevronDown, ChevronUp, Copy } from 'lucide-react-native';
import type { BillPayment } from 'core';
import { groupDigits, tokenOf, useFlash } from './shared';
import { hapticTick } from '../../lib/haptics';
import { colors, fonts } from '../../theme/tokens';

/** One earlier purchase in a list. An electricity token stays folded away behind the arrow, with its copy button. */
export function PurchaseRow({ payment, title, subtitle, onPress, mark, trailing, alignArrow }: {
    payment: BillPayment;
    title: string;
    subtitle: string;
    /** Tapping the words; without it they are just words. */
    onPress?: () => void;
    mark?: React.ReactNode;
    /** At the right: an amount, a button, a tick. */
    trailing?: React.ReactNode;
    /** Keeps the arrow's room on rows without one, so that amounts line up. */
    alignArrow?: boolean;
}) {
    const token = tokenOf(payment);
    const [copied, flash] = useFlash();
    const [open, setOpen] = useState(false);
    const copy = async () => { try { await Clipboard.setStringAsync(token!.code); hapticTick(); flash(); } catch { /* ignore */ } };
    return (
        <View style={s.wrap}>
            <View style={s.row}>
                <Pressable onPress={onPress} disabled={!onPress} style={({ pressed }) => [s.main, pressed && { opacity: 0.6 }]} accessibilityRole={onPress ? 'button' : undefined}>
                    {mark}
                    <View style={{ flex: 1 }}>
                        <Text style={s.title} numberOfLines={1}>{title}</Text>
                        <Text style={s.subtitle} numberOfLines={2}>{subtitle}</Text>
                    </View>
                </Pressable>
                {trailing}
                {token ? (
                    <Pressable onPress={() => { hapticTick(); setOpen((v) => !v); }} style={s.arrow} hitSlop={6} accessibilityRole="button" accessibilityLabel={open ? 'Hide token' : 'Show token'} accessibilityState={{ expanded: open }}>
                        {open ? <ChevronUp size={18} color={colors.textMuted} /> : <ChevronDown size={18} color={colors.textMuted} />}
                    </Pressable>
                ) : alignArrow ? <View style={s.noArrow} /> : null}
            </View>
            {token && open && (
                <Animated.View entering={FadeInUp.duration(200)} style={s.token}>
                    <View style={{ flex: 1 }}>
                        <Text style={s.subtitle}>Token{token.units ? ` · ${token.units} units` : ''}</Text>
                        <Text selectable style={s.code}>{groupDigits(token.code)}</Text>
                    </View>
                    <Pressable onPress={() => { void copy(); }} style={s.copy} hitSlop={6} accessibilityRole="button" accessibilityLabel="Copy token">
                        {copied ? <Check size={14} color={colors.text} /> : <Copy size={14} color={colors.textMuted} />}
                        <Text style={s.copyText}>{copied ? 'Copied' : 'Copy'}</Text>
                    </Pressable>
                </Animated.View>
            )}
        </View>
    );
}

/** A list of purchases under its heading, set apart by a line that runs to both edges of a 20pt-padded page. */
export function PurchaseSection({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <View style={s.section}>
            <Text style={s.heading}>{title}</Text>
            {children}
        </View>
    );
}

const s = StyleSheet.create({
    section: { marginHorizontal: -20, paddingHorizontal: 20, paddingTop: 24, gap: 4, borderTopWidth: 1, borderTopColor: colors.borderStrong },
    heading: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    wrap: { gap: 6 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60 },
    main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60 },
    title: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    subtitle: { fontFamily: fonts.body, fontSize: 13, color: '#5B6472', marginTop: 2 },
    arrow: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.chipActiveBg },
    noArrow: { width: 36 },
    token: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 16, borderWidth: 1, borderColor: colors.border, marginBottom: 6 },
    code: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text, fontVariant: ['tabular-nums'] },
    copy: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, paddingHorizontal: 12, borderRadius: 999, backgroundColor: colors.chipActiveBg },
    copyText: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.textMuted },
});
