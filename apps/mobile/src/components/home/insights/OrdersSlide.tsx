import { useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator, Alert, Linking } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { apiJson, cashbookService, formatKwacha, isRequestorRole } from 'core';
import { useAuth } from '../../../context/AuthContext';
import { InflowDetailSheet } from '../../inflows/InflowDetailSheet';
import type { InflowRow } from '../../inflows/inflowUtils';
import { colors, fonts } from '../../../theme/tokens';
import { slideStyles, TEXT, SUB, SUB_INK } from './shared';

const MAX_ROWS = 3;

/** The fields of a Marketplace order (as the seller sees it) that this slide reads. */
interface MarketplaceOrder {
    id: string; product_name: string; quantity: number; total: number; status: string; created_at: string;
    buyer_name: string; buyer_phone: string | null; delivery_address: string | null; delivery_notes: string | null;
}

/** Orders the seller still has to act on, with the wording the web Orders page uses. */
const OPEN_STATUS: Record<string, string> = { PAID: 'Paid', PROCESSING: 'Preparing', READY: 'Ready', OUT_FOR_DELIVERY: 'On the way', DISPUTED: 'Problem reported' };

interface OrderRow { id: string; title: string; sub: string; at: string; isNew: boolean; sale?: InflowRow; order?: MarketplaceOrder }

/** `Sale: Products: Bread (x2) | Cust: 097… | Ref: …` → the items and the customer. */
const parseSale = (description: string) => {
    const [head, ...rest] = description.replace(/^Sale:\s*(Products:\s*)?/, '').split(' | ');
    const customer = rest.find((p) => p.startsWith('Cust:'))?.replace('Cust:', '').trim();
    return { items: head.trim() || 'Sale', customer };
};

/** What customers have ordered or paid for: storefront and pay-link sales, and open Marketplace orders. Newest first. */
export function useCustomerOrders(enabled = true) {
    const { organizationId, userRole } = useAuth();
    const on = enabled && !!organizationId && !isRequestorRole(userRole);
    const sales = useQuery({
        queryKey: ['home-sales', organizationId],
        queryFn: async (): Promise<InflowRow[]> => (await cashbookService.getEntries({ entryType: 'INFLOW', limit: 500 })) || [],
        enabled: on,
    });
    const market = useQuery({
        queryKey: ['home-orders', organizationId],
        queryFn: () => apiJson<{ orders: MarketplaceOrder[] }>('/marketplace/orders?role=seller'),
        enabled: on,
        retry: false,
    });

    const items = useMemo(() => {
        if (!on) return [] as OrderRow[];
        // Unpaid checkouts are saved as "PENDING_INTENT: …", so starting with "Sale:" means the money came in.
        const paid: OrderRow[] = (Array.isArray(sales.data) ? sales.data : [])
            .filter((r) => r.description?.startsWith('Sale:'))
            .map((r) => {
                const { items: what, customer } = parseSale(r.description);
                return { id: r.id, title: what, sub: [formatKwacha(Number(r.debit) || 0), customer].filter(Boolean).join(' · '), at: r.created_at || r.date, isNew: !!r.has_unread_updates, sale: r };
            });
        const open: OrderRow[] = (market.data?.orders ?? [])
            .filter((o) => OPEN_STATUS[o.status])
            .map((o) => ({ id: o.id, title: `${o.product_name} (x${o.quantity})`, sub: [formatKwacha(Number(o.total) || 0), OPEN_STATUS[o.status], o.buyer_name].filter(Boolean).join(' · '), at: o.created_at, isNew: o.status === 'PAID', order: o }));
        return [...open, ...paid].sort((a, b) => String(b.at).localeCompare(String(a.at)));
    }, [on, sales.data, market.data]);

    return { items, isLoading: sales.isLoading || market.isLoading, isError: sales.isError && !sales.data };
}

const showMarketplaceOrder = (o: MarketplaceOrder) => {
    const details = [
        `${o.quantity} × ${o.product_name} — ${formatKwacha(Number(o.total) || 0)}`,
        `${OPEN_STATUS[o.status] ?? o.status} · ${o.buyer_name}${o.buyer_phone ? ` (${o.buyer_phone})` : ''}`,
        o.delivery_address, o.delivery_notes,
        'Update the order from Marketplace → Orders on the web.',
    ].filter(Boolean).join('\n');
    const phone = o.buyer_phone;
    Alert.alert('Customer order', details, phone
        ? [{ text: 'Close', style: 'cancel' }, { text: 'Call customer', onPress: () => { void Linking.openURL(`tel:${phone}`); } }]
        : [{ text: 'Close', style: 'cancel' }]);
};

/** The "Orders" slide on the business Home card. A sale opens its details (items, delivery, receipt); "See more" opens Inbox → Inflows. */
export const OrdersSlide: React.FC = () => {
    const { items, isLoading, isError } = useCustomerOrders();
    const [selected, setSelected] = useState<InflowRow | null>(null);

    if (isLoading) return <View style={slideStyles.centre}><ActivityIndicator color={colors.blue} /></View>;
    if (isError) return <View style={slideStyles.centre}><Text style={slideStyles.empty}>Couldn’t load your orders.</Text></View>;
    if (items.length === 0) return <View style={slideStyles.centre}><Text style={slideStyles.empty}>No customer orders yet.</Text></View>;

    return (
        <View style={{ gap: 12 }}>
            {items.slice(0, MAX_ROWS).map((i) => (
                <Pressable key={i.id} onPress={() => (i.sale ? setSelected(i.sale) : showMarketplaceOrder(i.order!))} style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel={`${i.title}. ${i.sub}. View`}>
                    <View style={[styles.bar, i.isNew && { backgroundColor: colors.blue }]} />
                    <View style={{ flex: 1 }}>
                        <Text style={styles.title} numberOfLines={1}>{i.title}</Text>
                        <Text style={styles.sub} numberOfLines={1}>{i.sub}</Text>
                    </View>
                    <View style={styles.button}><Text style={styles.buttonText}>View</Text></View>
                </Pressable>
            ))}
            {items.length > MAX_ROWS && <Text style={styles.more}>+{items.length - MAX_ROWS} more orders</Text>}
            <InflowDetailSheet inflow={selected} onClose={() => setSelected(null)} />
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
