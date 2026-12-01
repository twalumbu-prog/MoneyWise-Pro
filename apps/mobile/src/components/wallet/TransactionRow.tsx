import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Flag, Tag, ArrowDownLeft, ArrowUpRight } from 'lucide-react-native';
import { formatKwacha } from 'core';
import type { CashbookEntry, MomoCapture } from 'core';
import { colors, fonts } from '../../theme/tokens';
import { entryLabel } from '../../lib/entryLabel';
import { isUnclassified } from '../../hooks/useUnclassified';

const shortDate = (d: string) => {
    const x = new Date(d.length === 10 ? `${d}T12:00:00` : d);
    return `${String(x.getDate()).padStart(2, '0')}/${String(x.getMonth() + 1).padStart(2, '0')}/${x.getFullYear()}`;
};
const amountText = (inflow: boolean, amount: number) => `${inflow ? '+' : '−'}${formatKwacha(amount)}`;

// Money-in green, a little softer than the brand green (#03D47C / #E4FAF1), which read too saturated on a small icon.
const IN_ARROW = '#22B573';
const IN_FILL = '#E5F5EE';

/** The round arrow at the left of a line: green and pointing in for money received, grey and pointing out for money paid. */
const DirectionIcon: React.FC<{ inflow: boolean }> = ({ inflow }) => (
    <View style={[styles.icon, inflow ? styles.iconIn : styles.iconOut]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {inflow
            ? <ArrowDownLeft size={16} color={IN_ARROW} strokeWidth={2} />
            : <ArrowUpRight size={16} color={colors.textMuted} strokeWidth={2} />}
    </View>
);

/** The grey pill under a transaction: its category, or a warning "PENDING" when it still needs one. */
const Pill: React.FC<{ pending?: boolean; label?: string }> = ({ pending, label }) => (
    <View style={styles.pill}>
        {pending ? <Flag size={12} color={colors.danger} strokeWidth={2} /> : <Tag size={11} color={colors.textMuted} strokeWidth={2} />}
        <Text style={styles.pillText} numberOfLines={1}>{pending ? 'Pending' : label}</Text>
    </View>
);

/**
 * A ledger line: what it was, its category as a pill (or a red-flag "Pending" pill while it has none), and the amount
 * with the date. Direction is read off which side is populated (double entry).
 */
export const TransactionRow: React.FC<{
    entry: CashbookEntry;
    onPress: () => void;
    /** Mark one with no category (flag + PENDING pill): personal accounts only. */
    markUnclassified?: boolean;
}> = ({ entry, onPress, markUnclassified = false }) => {
    const isInflow = (entry.debit ?? 0) > 0;
    const label = entryLabel(entry);
    const amount = isInflow ? entry.debit : entry.credit;
    const unclassified = markUnclassified && isUnclassified(entry);
    const category = entry.accounts?.name ?? null;

    return (
        <Pressable
            onPress={onPress}
            style={({ pressed }) => [styles.root, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={`${label}, ${isInflow ? 'received' : 'paid'} ${formatKwacha(amount)}${unclassified ? ', not classified yet' : category ? `, ${category}` : ''}`}
        >
            <DirectionIcon inflow={isInflow} />
            <View style={styles.body}>
                <View style={styles.line}>
                    <View style={styles.titleWrap}>
                        <Text style={styles.description} numberOfLines={1}>{label}</Text>
                    </View>
                    <Text style={[styles.amount, isInflow && styles.amountIn]}>{amountText(isInflow, amount)}</Text>
                </View>
                <View style={styles.line}>
                    {unclassified ? <Pill pending /> : category ? <Pill label={category} /> : entry.status === 'PENDING' ? <Text style={styles.pending}>Pending</Text> : <View />}
                    <Text style={styles.date}>{shortDate(entry.date)}</Text>
                </View>
            </View>
        </Pressable>
    );
};

/** A captured message not confirmed yet, shown in its account's list: tapping it opens the confirm prompt. */
export const CaptureRow: React.FC<{ capture: MomoCapture; onPress: () => void }> = ({ capture, onPress }) => {
    const inflow = capture.direction === 'IN';
    const who = (capture.counterparty || '').replace(/\+?\d[\d ]{6,}/g, '').trim();
    const label = who ? (inflow ? `From ${who}` : `To ${who}`) : inflow ? 'Money received' : 'Money sent';
    return (
        <Pressable onPress={onPress} style={({ pressed }) => [styles.root, pressed && styles.pressed]} accessibilityRole="button"
            accessibilityLabel={`${label}, ${formatKwacha(Number(capture.amount))}, not classified yet. Tap to classify.`}>
            <DirectionIcon inflow={inflow} />
            <View style={styles.body}>
                <View style={styles.line}>
                    <View style={styles.titleWrap}>
                        <Text style={styles.description} numberOfLines={1}>{label}</Text>
                    </View>
                    <Text style={[styles.amount, inflow && styles.amountIn]}>{amountText(inflow, Number(capture.amount))}</Text>
                </View>
                <View style={styles.line}>
                    <Pill pending />
                    <Text style={styles.date}>{shortDate(capture.occurred_at)}</Text>
                </View>
            </View>
        </Pressable>
    );
};

const styles = StyleSheet.create({
    root: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13 },
    body: { flex: 1, gap: 2 },
    icon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
    iconIn: { backgroundColor: IN_FILL },
    iconOut: { backgroundColor: colors.canvasAlt },
    pressed: { opacity: 0.6 },
    line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
    titleWrap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
    description: { flexShrink: 1, fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.text },
    amount: { fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.text },
    amountIn: { color: colors.text },
    date: { fontFamily: fonts.body, fontSize: 11, color: colors.textFaint },
    pill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 1, maxWidth: '70%' },
    pillText: { fontFamily: fonts.body, fontSize: 11, color: colors.textMuted },
    pending: { fontFamily: fonts.body, fontSize: 10, color: colors.warn },
});
