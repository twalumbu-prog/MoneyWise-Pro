import { useMemo } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { requisitionService, formatKwacha, canAuthoriseRequisition, canDisburse } from 'core';
import { useAuth } from '../../../context/AuthContext';
import type { RequisitionRowData } from '../../requisitions/RequisitionRow';
import { colors, fonts } from '../../../theme/tokens';
import { slideStyles, TEXT, SUB, SUB_INK } from './shared';

const MAX_ROWS = 3;

interface Attention { id: string; rank: number; title: string; sub: string; action: string; at: string }

/**
 * The requisitions waiting on this person, so they can be opened straight from Home: ones they can approve, then ones
 * they can pay out, then returned change to check, then anything with updates they haven't opened.
 */
export function useInboxAttention(enabled = true) {
    const { organizationId, userRole } = useAuth();
    // Same key as the Inbox list, so the two share one fetch.
    const query = useQuery({ queryKey: ['requisitions', organizationId], queryFn: () => requisitionService.getAll(), enabled: enabled && !!organizationId });

    const items = useMemo(() => {
        const rows: RequisitionRowData[] = enabled && Array.isArray(query.data) ? query.data : [];
        const list: Attention[] = [];
        for (const r of rows) {
            let found: { rank: number; why: string; action: string } | null = null;
            if (r.status === 'PENDING_APPROVAL' && canAuthoriseRequisition(userRole)) found = { rank: 0, why: 'Needs approval', action: 'Review' };
            else if (r.status === 'AUTHORISED' && canDisburse(userRole)) found = { rank: 1, why: 'Ready to pay out', action: 'Pay' };
            else if (r.status === 'CHANGE_SUBMITTED' && canDisburse(userRole)) found = { rank: 2, why: 'Change returned', action: 'Check' };
            else if (r.has_unread_updates) found = { rank: 3, why: 'New update', action: 'Open' };
            if (!found) continue;
            list.push({
                id: r.id, rank: found.rank, action: found.action, at: r.created_at || '',
                title: r.description || 'Request',
                sub: [formatKwacha(Number(r.estimated_total) || 0), found.why, r.requestor_name].filter(Boolean).join(' · '),
            });
        }
        return list.sort((a, b) => a.rank - b.rank || b.at.localeCompare(a.at));
    }, [enabled, query.data, userRole]);

    return { items, isLoading: query.isLoading, isError: query.isError && !query.data };
}

/** The "Inbox" slide on the business Home card. Each row opens its requisition; "See more" opens the Inbox. */
export const InboxSlide: React.FC = () => {
    const router = useRouter();
    const { items, isLoading, isError } = useInboxAttention();

    if (isLoading) return <View style={slideStyles.centre}><ActivityIndicator color={colors.blue} /></View>;
    if (isError) return <View style={slideStyles.centre}><Text style={slideStyles.empty}>Couldn’t load your inbox.</Text></View>;
    if (items.length === 0) return <View style={slideStyles.centre}><Text style={slideStyles.empty}>No requests need your attention ✅</Text></View>;

    return (
        <View style={{ gap: 12 }}>
            {items.slice(0, MAX_ROWS).map((i) => (
                <Pressable key={i.id} onPress={() => router.push(`/requisition/${i.id}`)} style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel={`${i.title}. ${i.sub}. ${i.action}`}>
                    <View style={styles.bar} />
                    <View style={{ flex: 1 }}>
                        <Text style={styles.title} numberOfLines={1}>{i.title}</Text>
                        <Text style={styles.sub} numberOfLines={1}>{i.sub}</Text>
                    </View>
                    <View style={styles.button}><Text style={styles.buttonText}>{i.action}</Text></View>
                </Pressable>
            ))}
            {items.length > MAX_ROWS && <Text style={styles.more}>+{items.length - MAX_ROWS} more in your inbox</Text>}
        </View>
    );
};

const styles = StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    bar: { width: 3, alignSelf: 'stretch', minHeight: 28, borderRadius: 2, backgroundColor: '#1F2433' },
    title: { fontFamily: fonts.bodyMedium, fontSize: TEXT, color: '#000000' },
    sub: { fontFamily: fonts.body, fontSize: SUB, color: SUB_INK, marginTop: 1 },
    more: { fontFamily: fonts.body, fontSize: SUB, color: SUB_INK },
    button: { paddingHorizontal: 12, height: 32, borderRadius: 8, borderWidth: 1, borderColor: '#1F2433', alignItems: 'center', justifyContent: 'center' },
    buttonText: { fontFamily: fonts.bodyBold, fontSize: SUB, color: '#1F2433' },
});
