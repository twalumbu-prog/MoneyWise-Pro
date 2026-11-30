import { View, Text, Pressable, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, ListChecks } from 'lucide-react-native';
import { momoCaptureService } from 'core';
import { useAuth } from '../../context/AuthContext';
import { MOMO_CAPTURES_KEY } from '../../lib/momoCapture';
import { colors, fonts } from '../../theme/tokens';
import { cardShadow } from './HomeCard';

/**
 * Captured mobile money transactions still waiting for a category. Shown at the top of Home whenever there are any, so on opening
 * the app (or logging in) the person is asked to confirm them: one tap opens the quick queue, where a category is already
 * suggested for each. Hidden when nothing is waiting, or when capture isn't in use (the list simply comes back empty).
 */
export const ConfirmCapturesCard: React.FC = () => {
    const router = useRouter();
    const { organizationId } = useAuth();
    // The same key the Review captured screen uses for its waiting tab, so confirming there clears this card.
    const q = useQuery({ queryKey: [...MOMO_CAPTURES_KEY, 'PENDING'], queryFn: () => momoCaptureService.list('PENDING'), enabled: !!organizationId, retry: false, staleTime: 30_000 });
    const n = Array.isArray(q.data) ? q.data.length : 0;
    if (n === 0) return null;
    return (
        <Pressable onPress={() => router.push('/momo-captures?queue=1' as any)} style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]} accessibilityRole="button" accessibilityLabel={`${n} transactions to confirm`}>
            <View style={styles.icon}><ListChecks size={18} color={colors.blue} /></View>
            <View style={{ flex: 1 }}>
                <Text style={styles.title}>{n === 1 ? '1 transaction to confirm' : `${n} transactions to confirm`}</Text>
                <Text style={styles.sub}>Pick a category for each. It takes under a minute.</Text>
            </View>
            <ChevronRight size={18} color={colors.textFaint} />
        </Pressable>
    );
};

const styles = StyleSheet.create({
    card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#FFFFFF', borderRadius: 24, borderWidth: 1, borderColor: '#E5E7EB', paddingHorizontal: 16, paddingVertical: 14, ...cardShadow },
    icon: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.tabActiveBg, alignItems: 'center', justifyContent: 'center' },
    title: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#000000' },
    sub: { fontFamily: fonts.body, fontSize: 11, color: colors.textMuted, marginTop: 1 },
});
