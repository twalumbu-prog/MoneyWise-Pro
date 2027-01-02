import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { AlertCircle, Check, Clock, Smartphone } from 'lucide-react-native';
import { fonts, type } from '../../theme/tokens';
import { PrimaryButton } from './PrimaryButton';
import { F, FeesFooter, fs } from './feesUi';

export type FeesOutcome = { kind: 'paid' | 'failed' | 'unknown'; message?: string };
type Kind = FeesOutcome['kind'] | 'waiting';

const LOOK = {
    waiting: { Icon: Smartphone, color: F.blue, bg: F.tint, title: 'Check your phone' },
    paid: { Icon: Check, color: F.good, bg: F.goodBg, title: 'Fees paid' },
    failed: { Icon: AlertCircle, color: F.bad, bg: F.badBg, title: 'Payment didn’t go through' },
    unknown: { Icon: Clock, color: F.warn, bg: F.warnBg, title: 'We’re still checking' },
} as const;

/** Waiting for the prompt to be approved, and how it ended. "Still checking" is its own ending: the money may have moved. */
export function FeesResult({ kind, body, facts, inset, onDone, onRetry }: { kind: Kind; body: string; facts: [string, string][]; inset: number; onDone: () => void; onRetry?: () => void }) {
    const { Icon, color, bg, title } = LOOK[kind];
    return (
        <View style={{ flex: 1 }}>
            <View style={s.centre} accessibilityLiveRegion="polite">
                <View style={[s.mark, { backgroundColor: bg }]}><Icon size={34} color={color} strokeWidth={2.2} /></View>
                <View style={{ gap: 6 }}>
                    <Text style={s.title}>{title}</Text>
                    <Text style={s.body}>{body}</Text>
                </View>
                <View style={[fs.panel, { alignSelf: 'stretch' }]}>
                    {facts.map(([k, v], i) => (
                        <View key={k} style={[s.fact, i > 0 && { borderTopWidth: 1, borderTopColor: F.hair }]}>
                            <Text style={fs.quiet}>{k}</Text><Text style={s.value}>{v}</Text>
                        </View>
                    ))}
                </View>
                {kind === 'waiting' && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><ActivityIndicator size="small" color={F.blue} /><Text style={fs.quiet}>Waiting for your approval</Text></View>}
            </View>
            {kind !== 'waiting' && (
                <FeesFooter inset={inset}>
                    <PrimaryButton label={onRetry ? 'Try again' : 'Done'} onPress={onRetry ?? onDone} />
                </FeesFooter>
            )}
        </View>
    );
}

const s = StyleSheet.create({
    centre: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20, paddingHorizontal: 20 },
    mark: { width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center' },
    title: { fontFamily: fonts.bodyBold, fontSize: 22, color: F.ink, textAlign: 'center' },
    body: { fontFamily: fonts.body, fontSize: type.title, lineHeight: 20, color: F.quiet, textAlign: 'center', paddingHorizontal: 12 },
    fact: { flexDirection: 'row', justifyContent: 'space-between', gap: 16, paddingVertical: 13 },
    value: { flexShrink: 1, textAlign: 'right', fontFamily: fonts.bodyBold, fontSize: type.body, lineHeight: 18, color: F.ink },
});
