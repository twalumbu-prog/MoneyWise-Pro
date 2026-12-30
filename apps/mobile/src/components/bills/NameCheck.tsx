import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { BadgeCheck } from 'lucide-react-native';
import { colors, fonts } from '../../theme/tokens';

/** Who the number or meter belongs to, shown as soon as it is typed so a wrong one is caught early. */
export function NameCheck({ mark, caption, name, checking, note }: { mark: React.ReactNode; caption: string; name?: string; checking: boolean; /** Said when no name came back. */ note: string }) {
    return (
        <View style={s.card} accessibilityLiveRegion="polite">
            {mark}
            <View style={{ flex: 1 }}>
                <Text style={s.caption}>{caption}</Text>
                {checking ? <Text style={s.quiet}>Checking the name…</Text>
                    : name ? <Text style={s.name} numberOfLines={2}>{name}</Text>
                        : <Text style={s.quiet}>{note}</Text>}
            </View>
            {checking ? <ActivityIndicator size="small" color={colors.textFaint} />
                : name ? <BadgeCheck size={20} color="#FFFFFF" fill={colors.blue} accessibilityLabel="Verified" /> : null}
        </View>
    );
}

const s = StyleSheet.create({
    card: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 20, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surface },
    caption: { fontFamily: fonts.body, fontSize: 12, color: '#5B6472' },
    name: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text },
    quiet: { fontFamily: fonts.body, fontSize: 13, color: '#5B6472' },
});
