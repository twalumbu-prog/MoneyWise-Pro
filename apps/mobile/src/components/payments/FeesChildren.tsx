import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { formatKwacha } from 'core';
import type { FeeChild } from 'core';
import { fonts } from '../../theme/tokens';
import { PrimaryButton } from './PrimaryButton';
import { F, FeesAlert, FeesFooter, fs, SchoolMark, Tick } from './feesUi';

/** Who is being paid for: the children linked to the number, under their school. One payment covers one school. */
export function FeesChildren({ children, loading, error, picked, onToggle, phone, onChangePhone, onContinue, inset }: {
    children: FeeChild[]; loading: boolean; error: string | null; picked: string[]; onToggle: (c: FeeChild) => void;
    phone: string; onChangePhone: () => void; onContinue: () => void; inset: number;
}) {
    const groups = Object.values(children.reduce<Record<string, FeeChild[]>>((m, c) => { (m[c.school.id] ||= []).push(c); return m; }, {}));
    return (
        <View style={{ flex: 1 }}>
            <ScrollView contentContainerStyle={fs.page}>
                <View style={{ gap: 6 }}>
                    <Text style={fs.pageTitle}>Who are you paying for?</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 8 }}>
                        <Text style={fs.quiet}>Children linked to {phone.replace(/^\+260(\d{2})(\d{3})(\d{4})$/, '0$1 $2 $3')}</Text>
                        <Pressable onPress={onChangePhone} hitSlop={10} accessibilityRole="button" accessibilityLabel="Change phone number"><Text style={fs.link}>Change</Text></Pressable>
                    </View>
                </View>

                {loading ? <ActivityIndicator color={F.faint} style={{ marginTop: 24 }} />
                    : error ? <FeesAlert>{error}</FeesAlert>
                    : !groups.length ? (
                        <View style={[fs.panel, { paddingVertical: 20, gap: 4 }]}>
                            <Text style={fs.name}>No children found</Text>
                            <Text style={fs.quiet}>The school may have a different number for you. Ask them to update it, or try another number.</Text>
                        </View>
                    ) : groups.map((group) => (
                        <View key={group[0].school.id} style={{ gap: 10 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                <SchoolMark school={group[0].school} />
                                <Text style={[fs.name, { flex: 1 }]} numberOfLines={1}>{group[0].school.name}</Text>
                            </View>
                            {group.map((c) => <Child key={c.student_id} c={c} on={picked.includes(c.student_id)} onPress={() => onToggle(c)} />)}
                        </View>
                    ))}
                {groups.length > 1 && <Text style={fs.small}>One payment covers one school. Choosing a child at another school switches to that school.</Text>}
            </ScrollView>
            {groups.length > 0 && (
                <FeesFooter inset={inset}>
                    <PrimaryButton label={!picked.length ? 'Choose a child' : picked.length > 1 ? `Continue with ${picked.length} children` : 'Continue'} disabled={!picked.length} onPress={onContinue} />
                </FeesFooter>
            )}
        </View>
    );
}

function Child({ c, on, onPress }: { c: FeeChild; on: boolean; onPress: () => void }) {
    const owing = c.balance > 0.005;
    const state = !c.can_pay ? 'Can’t be paid here yet' : owing ? `${formatKwacha(c.balance)} owing` : 'Nothing owing';
    return (
        <Pressable disabled={!c.can_pay} onPress={onPress} style={({ pressed }) => [fs.card, fs.row, on && fs.cardOn, !c.can_pay && { backgroundColor: F.tile }, pressed && { opacity: 0.8 }]} accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled: !c.can_pay }} accessibilityLabel={`${c.name}, ${c.school.name}, ${state}`}>
            {c.can_pay && <Tick on={on} />}
            <View style={{ flex: 1, gap: 2 }}>
                <Text style={fs.name} numberOfLines={1}>{c.name}</Text>
                <Text style={fs.small} numberOfLines={1}>{[c.grade, c.admission_number].filter(Boolean).join(' · ')}</Text>
            </View>
            <Text style={[fs.small, c.can_pay && owing && { fontFamily: fonts.bodyBold, color: F.warn }]}>{state}</Text>
        </Pressable>
    );
}
