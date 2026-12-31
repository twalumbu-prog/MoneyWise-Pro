import { StyleSheet, Pressable, Text, View } from 'react-native';
import type { InvestmentWithdrawal } from 'core';
import { formatDay } from '../../lib/fundFacts';
import { money } from '../../lib/holdingFacts';
import { cardBorder, colors, fonts, textQuiet } from '../../theme/tokens';

/** One withdrawal in the history: pending, with what can be done about it, or confirmed, with how we know. */
export function WithdrawalRow({ w, company, busy, first, onClose }: {
    w: InvestmentWithdrawal; company: string; busy: boolean; first?: boolean; onClose: (action: 'CONFIRM' | 'CANCEL' | 'REOPEN') => void;
}) {
    const pending = w.status === 'PENDING';
    const amount = pending ? w.amount : w.receivedAmount ?? w.amount;
    const where = w.receivedVia === 'MANUAL' ? 'You confirmed it arrived' : w.receivedVia === 'STATEMENT' ? `Seen on your ${w.receivedAccount} statement` : `Seen coming into ${w.receivedAccount}`;
    return (
        <View style={[s.root, !first && s.line]}>
            <View style={s.top}>
                <View style={{ flex: 1, gap: 2 }}>
                    <Text style={s.title}>Withdrawal</Text>
                    <Text style={s.quiet}>Asked {formatDay(w.createdAt.slice(0, 10))}</Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                    <Text style={s.title}>−{money(amount)}</Text>
                    <View style={[s.tag, { backgroundColor: pending ? '#FEF3E2' : '#E7F7EE' }]}>
                        <Text style={[s.tagText, { color: pending ? '#9A5B00' : '#067647' }]}>{pending ? 'Pending' : 'Confirmed'}</Text>
                    </View>
                </View>
            </View>
            <Text style={s.quiet}>{pending ? `${company} has your request. This confirms itself when the money shows up in your bank messages or statement.` : `${where}${w.receivedOn ? ` on ${formatDay(w.receivedOn)}` : ''}.`}</Text>
            {pending ? (
                <View style={s.actions}>
                    <Pressable disabled={busy} onPress={() => onClose('CONFIRM')} hitSlop={10}><Text style={s.link}>It’s in my bank</Text></Pressable>
                    <Pressable disabled={busy} onPress={() => onClose('CANCEL')} hitSlop={10}><Text style={[s.link, { color: textQuiet }]}>Cancel request</Text></Pressable>
                </View>
            ) : (
                <Pressable disabled={busy} onPress={() => onClose('REOPEN')} hitSlop={10}><Text style={[s.link, { color: textQuiet }]}>{w.receivedVia === 'MANUAL' ? 'Undo' : 'That wasn’t it'}</Text></Pressable>
            )}
        </View>
    );
}

const s = StyleSheet.create({
    root: { paddingHorizontal: 16, paddingVertical: 14, gap: 10 },
    line: { borderTopWidth: 1, borderTopColor: cardBorder },
    top: { flexDirection: 'row', gap: 12 },
    title: { fontFamily: fonts.bodyMedium, fontSize: 16, color: colors.text, fontVariant: ['tabular-nums'] },
    quiet: { fontFamily: fonts.body, fontSize: 13, lineHeight: 18, color: textQuiet },
    tag: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
    tagText: { fontFamily: fonts.bodyBold, fontSize: 12 },
    actions: { flexDirection: 'row', justifyContent: 'space-between' },
    link: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.blue },
});
