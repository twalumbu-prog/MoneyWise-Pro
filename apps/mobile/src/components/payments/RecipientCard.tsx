import { useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { AlertCircle, BadgeCheck, X } from 'lucide-react-native';
import { AccountTag, type AccountKind } from './AccountTag';
import { colors, fonts } from '../../theme/tokens';

/** Who is about to be paid: their picture or initials, the verified name, where the money goes. */
export function RecipientCard({ name, line, logoUrl, state, onClear, kind }: {
    name: string; line: string;
    /** Shows the provider's coloured label before the number or username. */
    kind?: AccountKind; logoUrl?: string | null;
    state: 'checking' | 'verified' | 'problem';
    onClear?: () => void;
}) {
    const [failed, setFailed] = useState(false);
    const initials = name.split(' ').map((p) => p[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
    return (
        <View style={s.card}>
            <View style={[s.avatar, state === 'problem' && { backgroundColor: '#FEF0C7' }]}>
                {state === 'checking' ? <ActivityIndicator color="#FFFFFF" />
                    : state === 'problem' ? <AlertCircle size={22} color="#B45309" />
                        : logoUrl && !failed ? <Image source={{ uri: logoUrl }} style={s.logo} onError={() => setFailed(true)} />
                            : <Text style={s.initials}>{initials}</Text>}
            </View>
            <View style={{ flex: 1, gap: 2 }}>
                <View style={s.nameRow}>
                    <Text style={s.name} numberOfLines={2}>{state === 'checking' ? 'Checking the name…' : name}</Text>
                    {state === 'verified' && <BadgeCheck size={17} color="#FFFFFF" fill={colors.blue} accessibilityLabel="Verified" />}
                </View>
                <View style={s.lineRow}>
                    {kind && <AccountTag {...kind} />}
                    <Text style={s.line} numberOfLines={1}>{line}</Text>
                </View>
            </View>
            {onClear && (
                <Pressable onPress={onClear} style={s.clear} hitSlop={8} accessibilityRole="button" accessibilityLabel="Change recipient">
                    <X size={16} color={colors.textMuted} />
                </Pressable>
            )}
        </View>
    );
}

const s = StyleSheet.create({
    card: {
        flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 24, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.borderStrong,
        shadowColor: '#0B1F3A', shadowOpacity: 0.08, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 3,
    },
    avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.navy, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
    logo: { width: 48, height: 48 },
    initials: { fontFamily: fonts.bodyBold, fontSize: 16, color: '#FFFFFF' },
    nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    name: { flexShrink: 1, fontFamily: fonts.bodyBold, fontSize: 16, color: colors.text },
    lineRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
    line: { flexShrink: 1, fontFamily: fonts.body, fontSize: 13, color: '#5B6472' },
    clear: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.canvasAlt, alignItems: 'center', justifyContent: 'center' },
});
