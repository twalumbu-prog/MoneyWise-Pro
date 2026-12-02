import { useMemo } from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { PenLine, Wallet } from 'lucide-react-native';
import { reportService, budgetService, budgetsForRange, formatKwacha } from 'core';
import { useAuth } from '../../../context/AuthContext';
import { extractEmojiAndName } from '../../../utils/emoji';
import { AccountGlyph } from '../../AccountGlyph';
import { colors, fonts } from '../../../theme/tokens';
import { slideStyles, LEAD, TEXT, SUB } from './shared';
import { Opportunities, TINTS } from './Opportunities';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** This calendar month, so "this period" always means the month in progress. */
function thisMonth() {
    const now = new Date();
    return {
        start: iso(new Date(now.getFullYear(), now.getMonth(), 1)),
        end: iso(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
        label: now.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
    };
}

/** Over budget? red from 100%, amber from 80%, blue otherwise (the same colours Reporting uses). */
const barColor = (pct: number) => (pct >= 100 ? '#F87171' : pct >= 80 ? colors.warn : colors.blue);

/**
 * Slide 1 — Financial Overview: this month's biggest spending accounts as budget bars, like the Savings slide, so it is clear
 * at a glance who is over budget. Accounts with a budget come first (closest to or past the limit first); the rest follow
 * with no bar target, so the slide still works for someone who has not set budgets.
 */
export const OverviewSlide: React.FC = () => {
    const { organizationId } = useAuth();
    const period = useMemo(thisMonth, []);

    const { data, isLoading, isError } = useQuery({
        queryKey: ['home-overview', organizationId, period.start],
        queryFn: async () => {
            const [spent, budgetRows] = await Promise.all([
                reportService.getExpenditures(period.start, period.end, 'EXPENSE'),
                budgetService.getBudgets().catch(() => []),
            ]);
            return { spent, budgets: budgetsForRange(budgetRows, period.start, period.end) };
        },
        enabled: !!organizationId,
    });

    const rows = useMemo(() => {
        const budgetOf = new Map((data?.budgets ?? []).map((b) => [b.qb_account_id, Number(b.amount) || 0]));
        const all = (data?.spent ?? [])
            .filter((r) => r.type === 'EXPENSE' && Number(r.total_amount) > 0 && !/transaction\s*charges?|bank\s*charges?/i.test(r.account_name))
            .map((r) => {
                const spent = Number(r.total_amount);
                const budget = budgetOf.get(r.account_id) ?? 0;
                return { id: r.account_id, raw: r.account_name, logo: r.logo_url, name: extractEmojiAndName(r.account_name).cleanName, spent, budget, pct: budget > 0 ? (spent / budget) * 100 : 0 };
            });
        const budgeted = all.filter((r) => r.budget > 0).sort((a, b) => b.pct - a.pct);
        const rest = all.filter((r) => r.budget <= 0).sort((a, b) => b.spent - a.spent);
        return [...budgeted, ...rest].slice(0, 3);
    }, [data]);

    if (isLoading) return <View style={slideStyles.centre}><ActivityIndicator color={colors.blue} /></View>;
    if (isError) return <View style={slideStyles.centre}><Text style={slideStyles.empty}>Couldn’t load your spending. Pull to refresh on Reporting.</Text></View>;
    if (rows.length === 0) {
        return (
            <Opportunities lead={`No spending recorded in ${period.label} yet`} items={[
                { title: 'Log your first spend', sub: 'It takes a few seconds', href: '/manual-entry', Icon: PenLine, ...TINTS.blue },
                { title: 'Set a budget', sub: 'See at a glance if you’re on track', href: '/budgets', Icon: Wallet, ...TINTS.green },
            ]} />
        );
    }

    return (
        <View style={slideStyles.body}>
            {rows.map((r) => {
                const over = r.budget > 0 && r.spent > r.budget;
                const pct = Math.round(r.pct);
                const tone = barColor(r.pct);
                return (
                    <View key={r.id} style={{ gap: 3 }}>
                        <View style={styles.top}>
                            <View style={styles.lead}><AccountGlyph name={r.raw} type="EXPENSE" logoUrl={r.logo} size={15} /></View>
                            <Text style={styles.name} numberOfLines={1}>{r.name}</Text>
                            <Text style={styles.pct}>{r.budget > 0 ? `${pct}%` : formatKwacha(r.spent)}</Text>
                        </View>
                        <View style={[slideStyles.track, { marginLeft: LEAD + 10 }]}>
                            <View style={[slideStyles.fill, { width: `${r.budget > 0 ? Math.min(100, pct) : 0}%`, backgroundColor: tone }]} />
                        </View>
                        <Text style={[styles.sub, { marginLeft: LEAD + 10 }]}>
                            {r.budget > 0
                                ? (over ? `${formatKwacha(r.spent)} of ${formatKwacha(r.budget)} · ${formatKwacha(r.spent - r.budget)} over` : `${formatKwacha(r.spent)} of ${formatKwacha(r.budget)} · ${formatKwacha(r.budget - r.spent)} left`)
                                : 'No budget set'}
                        </Text>
                    </View>
                );
            })}
        </View>
    );
};

const styles = StyleSheet.create({
    top: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 24 },
    lead: { width: LEAD, alignItems: 'center', justifyContent: 'center' },
    name: { flex: 1, fontFamily: fonts.bodyMedium, fontSize: TEXT, color: '#000000' },
    pct: { fontFamily: fonts.bodyBold, fontSize: TEXT, color: '#000000' },
    sub: { fontFamily: fonts.body, fontSize: SUB, color: colors.textFaint },
});
