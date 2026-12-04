import { View, Text, StyleSheet } from 'react-native';
import { formatKwacha } from 'core';
import type { CategoryChange, ClassifyImpact } from 'core';
import { StackBar, useCountUp } from './rewardParts';
import { extractEmojiAndName } from '../../utils/emoji';
import { colors, fonts, radius } from '../../theme/tokens';

const SHOWN = 4; // what fits on the slide without scrolling
const TONE = {
    EXPENSE: { title: 'Spending', base: '#B8C7E6', added: colors.blue },
    INCOME: { title: 'Income', base: '#B7DFC4', added: '#16A34A' },
} as const;

const monthName = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long' });
const periodLabel = (i: ClassifyImpact) => (i.from.slice(0, 7) === i.to.slice(0, 7) ? `${monthName(i.from)} so far` : `${monthName(i.from)} to ${monthName(i.to)}`);

function Row({ c, max, n }: { c: CategoryChange; max: number; n: number }) {
    const { emoji, cleanName } = extractEmojiAndName(c.name);
    const delay = 700 + n * 160;
    const total = useCountUp(c.before, c.after, delay, 1100);
    const tone = TONE[c.type];
    return (
        <View style={s.row} accessible accessibilityLabel={`${cleanName}: ${formatKwacha(c.before)} to ${formatKwacha(c.after)}`}>
            <View style={s.line}>
                <Text style={s.name} numberOfLines={1}>{emoji ? `${emoji}  ` : ''}{cleanName}</Text>
                <View style={[s.chip, { backgroundColor: `${tone.added}14` }]}><Text style={[s.chipText, { color: tone.added }]}>+{formatKwacha(c.added)}</Text></View>
            </View>
            <StackBar base={c.before / max} added={c.added / max} baseColor={tone.base} addedColor={tone.added} delay={delay} />
            <View style={s.line}>
                <Text style={s.note}>was {formatKwacha(c.before)}</Text>
                <Text style={s.total}>{formatKwacha(Math.round(total * 100) / 100)}</Text>
            </View>
        </View>
    );
}

/** The first slide: what this sitting did to the books, each category it touched, before and after. */
export function RewardImpact({ impact }: { impact: ClassifyImpact }) {
    if (!impact.categories.length) return <Text style={s.note}>No spending or income category changed this time.</Text>;
    const shown = impact.categories.slice(0, SHOWN);
    const more = impact.categories.length - shown.length;
    return (
        <View style={{ gap: 10 }}>
            {(['EXPENSE', 'INCOME'] as const).map((type, g) => {
                const rows = shown.filter((c) => c.type === type);
                if (!rows.length) return null;
                // One scale per group, so the bars compare with each other.
                const max = Math.max(...rows.map((c) => c.after), 1);
                return (
                    <View key={type} style={{ gap: 8 }}>
                        <View style={s.line}>
                            <Text style={s.group}>{TONE[type].title}</Text>
                            {/* Said once, beside the first group. */}
                            {(g === 0 || !shown.some((c) => c.type === 'EXPENSE')) && <Text style={s.note}>{periodLabel(impact)}</Text>}
                        </View>
                        {rows.map((c) => <Row key={c.accountId} c={c} max={max} n={shown.indexOf(c)} />)}
                    </View>
                );
            })}
            {more > 0 && <Text style={s.note}>and {more} more categor{more === 1 ? 'y' : 'ies'} in Reporting</Text>}
        </View>
    );
}

const s = StyleSheet.create({
    row: { gap: 4 },
    line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    group: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text },
    name: { flex: 1, fontFamily: fonts.bodyMedium, fontSize: 13.5, color: colors.text },
    chip: { borderRadius: radius.pill, paddingHorizontal: 9, paddingVertical: 3 },
    chipText: { fontFamily: fonts.bodyBold, fontSize: 12 },
    note: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted },
    total: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text, fontVariant: ['tabular-nums'] },
});
