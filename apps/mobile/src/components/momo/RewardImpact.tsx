import { View, Text, StyleSheet } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { budgetService, budgetsForRange, formatKwacha, periodContaining } from 'core';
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

/** What each category is budgeted for the months the figures cover, by account id. Same maths as the Budgets screen. */
function useBudgets(impact: ClassifyImpact): Map<string, number> {
    const { data } = useQuery({ queryKey: ['budgets', 'reward'], queryFn: () => budgetService.getBudgets(), gcTime: 0, retry: 1 });
    if (!data) return new Map();
    const end = periodContaining('MONTHLY', impact.to).end;
    return new Map(budgetsForRange(data, impact.from, end).map((b) => [b.qb_account_id, Number(b.amount)]));
}

function Row({ c, max, n, budget }: { c: CategoryChange; max: number; n: number; budget?: number }) {
    const { emoji, cleanName } = extractEmojiAndName(c.name);
    const delay = 700 + n * 160;
    const total = useCountUp(c.before, c.after, delay, 1100);
    const tone = TONE[c.type];
    // With a budget, the full bar IS the budget, so the empty part is what is left of it.
    const scale = budget ? Math.max(budget, c.after) : max;
    const left = budget ? Math.round((budget - c.after) * 100) / 100 : null;
    const status = left === null ? null : left < 0 ? `${formatKwacha(-left)} over budget` : `${formatKwacha(left)} left in budget`;
    return (
        <View style={s.row} accessible accessibilityLabel={`${cleanName}: ${formatKwacha(c.before)} to ${formatKwacha(c.after)}${status ? `, ${status}` : ''}`}>
            <View style={s.line}>
                <Text style={s.name} numberOfLines={1}>{emoji ? `${emoji}  ` : ''}{cleanName}</Text>
                <View style={[s.chip, { backgroundColor: `${tone.added}14` }]}><Text style={[s.chipText, { color: tone.added }]}>+{formatKwacha(c.added)}</Text></View>
            </View>
            <StackBar base={c.before / scale} added={c.added / scale} baseColor={tone.base} addedColor={left !== null && left < 0 ? colors.danger : tone.added} delay={delay} />
            <View style={s.line}>
                {status
                    ? <Text style={[s.left, left! < 0 && { color: colors.danger }]} numberOfLines={1}>{status}</Text>
                    : <Text style={s.note}>was {formatKwacha(c.before)}</Text>}
                <Text style={s.total}>
                    {formatKwacha(Math.round(total * 100) / 100)}
                    {!!budget && <Text style={s.note}> of {formatKwacha(budget)}</Text>}
                </Text>
            </View>
        </View>
    );
}

/** The first slide: what this sitting did to the books, each category it touched, before and after. */
export function RewardImpact({ impact }: { impact: ClassifyImpact }) {
    const budgets = useBudgets(impact);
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
                        {rows.map((c) => <Row key={c.accountId} c={c} max={max} n={shown.indexOf(c)} budget={type === 'EXPENSE' ? budgets.get(c.accountId) : undefined} />)}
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
    left: { flexShrink: 1, fontFamily: fonts.bodyMedium, fontSize: 12, color: colors.text },
    total: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text, fontVariant: ['tabular-nums'] },
});
