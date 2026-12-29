import { View, Text, Pressable, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, ShieldCheck } from 'lucide-react-native';
import { coupleService, formatKwacha } from 'core';
import { useAuth } from '../../context/AuthContext';
import { colors, fonts, textQuiet, type } from '../../theme/tokens';
import { cardShadow } from './HomeCard';

/**
 * Something your partner needs you to approve (a withdrawal from a protected savings goal, taking protection off, or leaving).
 * Shown at the top of Home while a request is open, so it is seen even if the push was missed. Tapping opens Approve / Decline.
 */
export const PartnerApprovalsCard: React.FC = () => {
    const router = useRouter();
    const { organizationId } = useAuth();
    const q = useQuery({
        queryKey: ['couple', 'approvals-pending'], queryFn: () => coupleService.pendingApprovals(), enabled: !!organizationId,
        retry: false, staleTime: 10_000, refetchInterval: 20_000,
    });
    const list = q.data?.requests ?? [];
    if (!Array.isArray(list) || list.length === 0) return null;
    const r = list[0];
    const first = r.requesterName.split(' ')[0];
    const line = r.kind === 'WITHDRAW' ? `wants to take ${r.amount != null ? formatKwacha(r.amount) : 'money'} out of “${r.goalName ?? 'a savings goal'}”`
        : r.kind === 'UNPROTECT' ? `wants to unprotect “${r.goalName ?? 'a savings goal'}”` : 'wants to leave your connection';
    return (
        <Pressable onPress={() => router.push(`/couple/approve/${r.id}` as any)} style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]} accessibilityRole="button" accessibilityLabel={`${first} needs your approval`}>
            <View style={styles.icon}><ShieldCheck size={18} color={colors.blue} /></View>
            <View style={{ flex: 1 }}>
                <Text style={styles.title}>{first} needs your OK{list.length > 1 ? ` (+${list.length - 1} more)` : ''}</Text>
                <Text style={styles.sub} numberOfLines={2}>{first} {line}.</Text>
            </View>
            <ChevronRight size={18} color={colors.textFaint} />
        </Pressable>
    );
};

const styles = StyleSheet.create({
    card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#FFFFFF', borderRadius: 24, borderWidth: 1, borderColor: colors.blue, paddingHorizontal: 20, paddingVertical: 16, ...cardShadow },
    icon: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.tabActiveBg, alignItems: 'center', justifyContent: 'center' },
    title: { fontFamily: fonts.bodyBold, fontSize: type.body, color: '#000000' },
    sub: { fontFamily: fonts.body, fontSize: type.caption, color: textQuiet, marginTop: 2 },
});
