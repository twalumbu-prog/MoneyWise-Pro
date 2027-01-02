import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Phone } from 'lucide-react-native';
import { formatKwacha } from 'core';
import type { FeeChild, FeeQuote } from 'core';
import { colors, fonts, type } from '../../theme/tokens';
import { fieldStyles, FIELD_ICON } from './fields';
import { PrimaryButton } from './PrimaryButton';
import { F, FeesAlert, FeesFooter, fs, SchoolMark } from './feesUi';

const money = (n: number) => formatKwacha(n);
const local = (p: string) => p.replace(/\s/g, '').replace(/^(\+?260|0)?/, '0');
export const payerValid = (p: string) => /^(\+?260|0)?[79][567]\d{7}$/.test(p.replace(/\s/g, ''));
const NETWORK: Record<string, string> = { 7: 'Airtel Money', 6: 'MTN MoMo', 5: 'Zamtel Kwacha' };

/** The last look before paying: a receipt of what is paid for, then the number the prompt goes to. */
export function FeesReview({ quote, school, terms, linkedPhone, payer, setPayer, error, busy, blocked, onPay, inset }: {
    quote: FeeQuote; school: FeeChild['school'];
    /** The term each child's added services are paid for. */
    terms: Record<string, string>; linkedPhone: string; payer: string; setPayer: (v: string) => void;
    error: string | null; busy: boolean; blocked: boolean; onPay: () => void; inset: number;
}) {
    const ok = payerValid(payer);
    const network = ok ? NETWORK[local(payer).charAt(2)] : null;
    // Older answers don't say which child a line is for: then it is one unnamed list.
    const parts = quote.students?.length ? quote.students.map((st) => ({ id: st.student_id, name: st.name })) : [{ id: undefined, name: '' }];
    const linked = local(linkedPhone);
    return (
        <View style={{ flex: 1 }}>
            <ScrollView contentContainerStyle={fs.page} keyboardShouldPersistTaps="handled">
                <View style={{ gap: 2 }}>
                    <Text style={fs.quiet}>You pay</Text>
                    <Text style={s.total}>{money(quote.total)}</Text>
                </View>

                <View style={fs.panel}>
                    <View style={[s.group, { flexDirection: 'row', alignItems: 'center', gap: 10 }]}>
                        <SchoolMark school={school} />
                        <Text style={[fs.name, { flex: 1 }]} numberOfLines={2}>{school.name}</Text>
                    </View>
                    {parts.map((p) => (
                        <View key={p.id ?? 'all'} style={[s.group, s.hair]}>
                            {!!p.name && <Text style={fs.name}>{p.name}</Text>}
                            {!!p.id && !!terms[p.id] && quote.extras.some((e) => e.student_id === p.id) && <Text style={[fs.small, { marginTop: -6 }]}>Added services are for {terms[p.id]}</Text>}
                            {quote.lines.filter((l) => !p.id || l.student_id === p.id).map((l) => <Line key={l.id} k={l.name} v={money(l.amount)} />)}
                            {quote.extras.filter((e) => !p.id || e.student_id === p.id).map((e, i) => <Line key={`${e.fee_item_id}-${i}`} k={e.quantity > 1 ? `${e.name} × ${e.quantity}` : e.name} v={money(e.amount)} />)}
                            {quote.discounts.filter((d) => !p.id || d.student_id === p.id).map((d) => <Line key={d.id} k={d.name} v={`−${money(d.amount)}`} good />)}
                        </View>
                    ))}
                    <View style={[s.group, s.hair]}>
                        <Line k="The school receives" v={money(quote.amount)} />
                        <Line k="Service fee" v={money(quote.serviceFee)} />
                        <Line k="Total" v={money(quote.total)} bold />
                    </View>
                </View>

                <View style={{ gap: 10 }}>
                    <Text style={fs.section}>Pay from</Text>
                    <View style={[fieldStyles.box, { borderRadius: 14 }]}>
                        <Phone size={FIELD_ICON} color={colors.textFaint} />
                        <TextInput style={fieldStyles.input} value={payer} onChangeText={setPayer} keyboardType="phone-pad" placeholder="Mobile money number" placeholderTextColor={colors.textFaint} autoCorrect={false} accessibilityLabel="Mobile money number to pay from" />
                        {!!network && <Text style={[fs.small, { fontFamily: fonts.bodyBold, color: F.blueInk }]}>{network}</Text>}
                    </View>
                    {!payer && <Pressable onPress={() => setPayer(linked)} hitSlop={8} accessibilityRole="button" style={{ alignSelf: 'flex-start' }}><Text style={fs.link}>Use {linked.replace(/^(\d{3})(\d{3})(\d{4})$/, '$1 $2 $3')}</Text></Pressable>}
                    <Text style={fs.small}>Airtel, MTN or Zamtel. We’ll send a prompt to this phone, and nothing is taken until you enter your PIN.</Text>
                </View>
            </ScrollView>
            <FeesFooter inset={inset}>
                {error && <FeesAlert>{error}</FeesAlert>}
                <PrimaryButton label={ok ? `Pay ${money(quote.total)}` : 'Enter the number to pay from'} disabled={!ok || blocked} busy={busy} onPress={onPay} />
            </FeesFooter>
        </View>
    );
}

function Line({ k, v, bold, good }: { k: string; v: string; bold?: boolean; good?: boolean }) {
    return (
        <View style={s.line}>
            <Text style={[fs.quiet, { flex: 1 }, bold && s.strong]}>{k}</Text>
            <Text style={[s.value, bold && s.strong, good && { color: F.good }]}>{v}</Text>
        </View>
    );
}

const s = StyleSheet.create({
    total: { fontFamily: fonts.bodyBold, fontSize: 34, lineHeight: 42, letterSpacing: -0.6, color: F.ink },
    group: { paddingVertical: 14, gap: 8 },
    hair: { borderTopWidth: 1, borderTopColor: F.hair },
    line: { flexDirection: 'row', justifyContent: 'space-between', gap: 16 },
    value: { fontFamily: fonts.bodyMedium, fontSize: type.body, lineHeight: 18, color: F.ink },
    strong: { fontFamily: fonts.bodyBold, fontSize: type.title, color: F.ink },
});
