import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { hapticTick } from '../../lib/haptics';
import { fonts } from '../../theme/tokens';

const BLUE = '#006AFF';
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** Month grid for picking the school days a daily service is wanted: weekdays only, today onwards, inside the term being paid for. */
export function FeesCalendar({ selected, onChange, max, term, year }: { selected: string[]; onChange: (days: string[]) => void; max: number; term: number; year: number }) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const [offset, setOffset] = useState(0);
    // Same term months as Master-Fees Pay: Jan-Apr, May-Aug, Sep-Dec.
    const termStart = new Date(year, (term - 1) * 4, 1);
    const limit = new Date(year, term * 4, 0);
    const from = termStart > today ? termStart : today;
    const lastOffset = limit.getMonth() - from.getMonth();
    const first = new Date(from.getFullYear(), from.getMonth() + offset, 1);
    const lead = (first.getDay() + 6) % 7; // Monday first
    const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const cells: (Date | null)[] = [...Array(lead).fill(null), ...Array.from({ length: count }, (_, i) => new Date(first.getFullYear(), first.getMonth(), i + 1))];
    while (cells.length % 7) cells.push(null);
    const has = new Set(selected);

    const toggle = (d: Date) => {
        hapticTick();
        const k = iso(d);
        if (has.has(k)) onChange(selected.filter((x) => x !== k));
        else if (selected.length < max) onChange([...selected, k].sort());
    };

    return (
        <View style={c.wrap}>
            <View style={c.head}>
                <Pressable disabled={offset <= 0} onPress={() => setOffset(offset - 1)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Previous month"><ChevronLeft size={18} color={offset <= 0 ? '#B6BCC6' : '#111827'} /></Pressable>
                <Text style={c.month}>{MONTHS[first.getMonth()]} {first.getFullYear()}</Text>
                <Pressable disabled={offset >= lastOffset} onPress={() => setOffset(offset + 1)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Next month"><ChevronRight size={18} color={offset >= lastOffset ? '#B6BCC6' : '#111827'} /></Pressable>
            </View>
            <View style={c.grid}>
                {DOW.map((d, i) => <Text key={i} style={c.dow}>{d}</Text>)}
                {cells.map((d, i) => {
                    if (!d) return <View key={i} style={c.cell} />;
                    const weekend = d.getDay() === 0 || d.getDay() === 6;
                    const off = weekend || d < today || d > limit;
                    const on = has.has(iso(d));
                    return (
                        <Pressable key={i} disabled={off} onPress={() => toggle(d)} style={c.cell} accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled: off }} accessibilityLabel={d.toDateString()}>
                            <View style={[c.day, on && c.dayOn]}><Text style={[c.dayText, off && { color: '#B6BCC6' }, on && { color: '#FFFFFF', fontFamily: fonts.bodyBold }]}>{d.getDate()}</Text></View>
                        </Pressable>
                    );
                })}
            </View>
            {selected.length >= max && <Text style={c.note}>That’s the most you can pay for at once ({max} days).</Text>}
        </View>
    );
}

const c = StyleSheet.create({
    wrap: { paddingBottom: 14, gap: 8 },
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4 },
    month: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#111827' },
    grid: { flexDirection: 'row', flexWrap: 'wrap' },
    dow: { width: `${100 / 7}%`, textAlign: 'center', fontFamily: fonts.bodyMedium, fontSize: 12, color: '#6B7280', paddingBottom: 4 },
    cell: { width: `${100 / 7}%`, alignItems: 'center', paddingVertical: 2 },
    day: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
    dayOn: { backgroundColor: BLUE },
    note: { fontFamily: fonts.body, fontSize: 12, color: '#5B6472', textAlign: 'center' },
    dayText: { fontFamily: fonts.body, fontSize: 13, color: '#1F2937' },
});
