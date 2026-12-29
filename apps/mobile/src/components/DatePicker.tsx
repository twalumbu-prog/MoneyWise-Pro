import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TurboModuleRegistry, UIManager, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CalendarDays, X } from 'lucide-react-native';
import { CalendarPicker, fromIso, toIso } from './onboarding/personal/CalendarPicker';
import { SheetModal } from './SheetModal';
import { colors, fonts, radius, type } from '../theme/tokens';

/**
 * Dates are picked on the phone's own calendar, never typed. The calendar is native code, so an app installed before it was added
 * (and updated over the air since) doesn't have it: those fall back to our own month grid. The module must not even be imported there.
 */
const native: any = (() => {
    try {
        const there = Platform.OS === 'ios' ? UIManager.hasViewManagerConfig('RNDateTimePicker') : Platform.OS === 'android' && !!TurboModuleRegistry.get('RNCDatePicker');
        return there ? require('@react-native-community/datetimepicker') : null;
    } catch { return null; }
})();

const LONG_AGO = new Date(2000, 0, 1);
/** '2026-12-29' → '29 Dec 2026'. */
export const showDate = (iso: string) => fromIso(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const valid = (iso?: string | null) => !!iso && /^\d{4}-\d{2}-\d{2}/.test(iso) && !Number.isNaN(fromIso(iso).getTime());

/** Android shows its calendar as a dialog of its own. True when it did. */
export function openAndroidCalendar(value: string | null, onChange: (iso: string) => void, min?: Date): boolean {
    if (Platform.OS !== 'android' || !native) return false;
    native.DateTimePickerAndroid.open({
        value: valid(value) ? fromIso(value!) : new Date(), mode: 'date', minimumDate: min,
        onChange: (e: any, d?: Date) => { if (e.type === 'set' && d) onChange(toIso(d)); },
    });
    return true;
}

/** The calendar itself, to put inside a sheet. */
export function Calendar({ value, onChange, min }: { value: string | null; onChange: (iso: string) => void; min?: Date }) {
    const iso = valid(value) ? value!.slice(0, 10) : null;
    if (Platform.OS === 'ios' && native) {
        const Picker = native.default;
        return (
            <Picker
                style={{ alignSelf: 'center' }} mode="date" display="inline" themeVariant="light" accentColor={colors.blue} minimumDate={min}
                value={iso ? fromIso(iso) : new Date()} onChange={(_: unknown, d?: Date) => { if (d) onChange(toIso(d)); }}
            />
        );
    }
    // The month shown follows the value, so switching between two dates opens on the right month.
    return <CalendarPicker key={iso?.slice(0, 7) ?? 'none'} value={iso} onChange={onChange} minDate={min ?? LONG_AGO} />;
}

export function DateSheet({ visible, title, value, onChange, onClose, min }: {
    visible: boolean; title: string; value: string | null; onChange: (iso: string) => void; onClose: () => void; min?: Date;
}) {
    const insets = useSafeAreaInsets();
    const [picked, setPicked] = useState<string | null>(null);
    const shown = picked ?? (valid(value) ? value : toIso(new Date()));
    const close = () => { setPicked(null); onClose(); };
    return (
        <SheetModal visible={visible} onRequestClose={close}>
            <View style={[s.sheet, { paddingBottom: insets.bottom + 16 }]}>
                <Text style={s.title}>{title}</Text>
                <Calendar value={shown} onChange={setPicked} min={min} />
                <Pressable style={({ pressed }) => [s.done, pressed && { opacity: 0.85 }]} onPress={() => { onChange(shown!); close(); }} accessibilityRole="button">
                    <Text style={s.doneText}>Choose {showDate(shown!)}</Text>
                </Pressable>
            </View>
        </SheetModal>
    );
}

/** A form box holding a date ('YYYY-MM-DD', or '' for none). Looks like the screen's other boxes: pass their style. */
export function DateBox({ value, onChange, label, style, min, editable = true, clearable }: {
    value: string; onChange: (iso: string) => void; label: string; style?: StyleProp<ViewStyle>; min?: Date; editable?: boolean; clearable?: boolean;
}) {
    const [open, setOpen] = useState(false);
    const has = valid(value);
    return (
        <>
            <Pressable
                disabled={!editable}
                onPress={() => { if (!openAndroidCalendar(value, onChange, min)) setOpen(true); }}
                style={[s.box, style]}
                accessibilityRole="button" accessibilityLabel={label} accessibilityValue={{ text: has ? showDate(value) : 'No date' }}
            >
                <Text style={[s.boxText, !has && { color: colors.textMuted }]}>{has ? showDate(value) : 'Choose a date'}</Text>
                {has && clearable && editable
                    ? <Pressable onPress={() => onChange('')} hitSlop={12} accessibilityRole="button" accessibilityLabel={`Clear ${label}`}><X size={18} color={colors.textMuted} /></Pressable>
                    : <CalendarDays size={18} color={colors.textMuted} />}
            </Pressable>
            <DateSheet visible={open} title={label} value={value} onChange={onChange} onClose={() => setOpen(false)} min={min} />
        </>
    );
}

const s = StyleSheet.create({
    sheet: { backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingTop: 20, gap: 12 },
    title: { fontFamily: fonts.bodyBold, fontSize: type.heading, color: '#000000' },
    done: { height: 50, borderRadius: radius.pill, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
    doneText: { fontFamily: fonts.bodyBold, fontSize: type.title, color: '#FFFFFF' },
    box: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    boxText: { fontFamily: fonts.body, fontSize: type.title, color: colors.text },
});
