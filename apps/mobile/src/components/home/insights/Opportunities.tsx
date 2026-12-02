import { View, Text, Pressable, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { ChevronRight, type LucideIcon } from 'lucide-react-native';
import { colors, fonts } from '../../../theme/tokens';
import { slideStyles, TEXT, SUB } from './shared';

export interface Opportunity { title: string; sub: string; href: string; Icon: LucideIcon; ink: string; tint: string }

/** What a Home slide shows when there is nothing of yours to show yet: a couple of things worth trying, each one tap away. */
export function Opportunities({ lead, items }: { /** One short line above, for context. */ lead?: string; items: Opportunity[] }) {
    const router = useRouter();
    return (
        <View style={[slideStyles.body, { gap: 8 }]}>
            {!!lead && <Text style={s.lead}>{lead}</Text>}
            {items.map(({ title, sub, href, Icon, ink, tint }) => (
                <Pressable key={title} onPress={() => router.push(href as any)} style={({ pressed }) => [s.row, { backgroundColor: tint }, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel={`${title}. ${sub}`}>
                    <View style={s.icon}><Icon size={17} color={ink} /></View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={s.title} numberOfLines={1}>{title}</Text>
                        <Text style={s.sub} numberOfLines={1}>{sub}</Text>
                    </View>
                    <ChevronRight size={16} color={ink} />
                </Pressable>
            ))}
        </View>
    );
}

/** The tints used for opportunities, so slides look like one family. */
export const TINTS = {
    blue: { ink: '#0B57D0', tint: '#EEF4FF' },
    green: { ink: '#0F7A37', tint: '#ECFAF1' },
    amber: { ink: '#B45309', tint: '#FFF6E9' },
    violet: { ink: '#5B3FC0', tint: '#F3F0FF' },
};

const s = StyleSheet.create({
    lead: { fontFamily: fonts.bodyMedium, fontSize: SUB + 1, color: colors.textMuted },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 16, paddingHorizontal: 10, paddingVertical: 9 },
    icon: { width: 32, height: 32, borderRadius: 11, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
    title: { fontFamily: fonts.bodyBold, fontSize: TEXT + 0.5, color: '#000000' },
    sub: { fontFamily: fonts.body, fontSize: SUB + 0.5, color: colors.textMuted },
});
