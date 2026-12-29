import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Calendar, openAndroidCalendar, showDate } from '../DatePicker';
import { SheetModal } from '../SheetModal';
import { cardBorder, colors, fonts, radius, type } from '../../theme/tokens';

/** Pick the first and last day of a report on the phone's calendar. Picking the first moves on to the last. */
export function DateRangeSheet({ visible, start, end, onApply, onClose }: {
    visible: boolean; start: string; end: string; onApply: (start: string, end: string) => void; onClose: () => void;
}) {
    const insets = useSafeAreaInsets();
    const [from, setFrom] = useState(start);
    const [to, setTo] = useState(end);
    const [side, setSide] = useState<'from' | 'to'>('from');
    useEffect(() => { if (visible) { setFrom(start); setTo(end); setSide('from'); } }, [visible, start, end]);

    const pick = (which: 'from' | 'to', iso: string) => {
        if (which === 'from') { setFrom(iso); if (iso > to) setTo(iso); setSide('to'); } else { setTo(iso); if (iso < from) setFrom(iso); }
    };
    // Android's own calendar is a dialog over this sheet, so there is no calendar inside it.
    const [inline, setInline] = useState(Platform.OS !== 'android');
    const press = (which: 'from' | 'to') => {
        setSide(which);
        if (Platform.OS === 'android' && !openAndroidCalendar(which === 'from' ? from : to, (iso) => pick(which, iso))) setInline(true);
    };

    return (
        <SheetModal visible={visible} onRequestClose={onClose}>
            <View style={[s.sheet, { paddingBottom: insets.bottom + 16 }]}>
                <Text style={s.title}>Choose dates</Text>
                <View style={s.sides}>
                    {(['from', 'to'] as const).map((k) => {
                        const on = inline && side === k;
                        return (
                            <Pressable key={k} onPress={() => press(k)} style={[s.side, on && s.sideOn]} accessibilityRole="button" accessibilityState={{ selected: on }}>
                                <Text style={s.sideLabel}>{k === 'from' ? 'From' : 'To'}</Text>
                                <Text style={s.sideDate}>{showDate(k === 'from' ? from : to)}</Text>
                            </Pressable>
                        );
                    })}
                </View>
                {inline && <Calendar value={side === 'from' ? from : to} onChange={(iso) => pick(side, iso)} />}
                <Pressable style={({ pressed }) => [s.apply, pressed && { opacity: 0.85 }]} onPress={() => onApply(from, to)} accessibilityRole="button">
                    <Text style={s.applyText}>Show these dates</Text>
                </Pressable>
            </View>
        </SheetModal>
    );
}

const s = StyleSheet.create({
    sheet: { backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingTop: 20, gap: 12 },
    title: { fontFamily: fonts.bodyBold, fontSize: type.heading, color: '#000000' },
    sides: { flexDirection: 'row', gap: 8 },
    side: { flex: 1, borderRadius: radius.lg, borderWidth: 1, borderColor: cardBorder, paddingHorizontal: 14, paddingVertical: 10, gap: 2 },
    sideOn: { borderColor: colors.blue, backgroundColor: colors.tabActiveBg },
    sideLabel: { fontFamily: fonts.bodyMedium, fontSize: type.caption, color: colors.textMuted },
    sideDate: { fontFamily: fonts.bodyBold, fontSize: type.title, color: '#000000' },
    apply: { height: 50, borderRadius: radius.pill, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
    applyText: { fontFamily: fonts.bodyBold, fontSize: type.title, color: '#FFFFFF' },
});
