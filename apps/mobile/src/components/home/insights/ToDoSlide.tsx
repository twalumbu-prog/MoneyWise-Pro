import { View, Text, Pressable, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, Scale, ChevronRight } from 'lucide-react-native';
import { momoCaptureService, formatKwacha } from 'core';
import type { MomoCapture } from 'core';
import { useAuth } from '../../../context/AuthContext';
import { MOMO_CAPTURES_KEY } from '../../../lib/momoCapture';
import { colors, fonts, radius } from '../../../theme/tokens';

/**
 * What needs doing: the captured transactions waiting to be booked and any balance that needs a look. The same query
 * keys as the Captured transactions page, so booking there updates this straight away.
 */
export function useToDo() {
    const { organizationId } = useAuth();
    const pending = useQuery({
        queryKey: [...MOMO_CAPTURES_KEY, 'PENDING'],
        queryFn: () => momoCaptureService.list('PENDING'),
        enabled: !!organizationId, retry: false, staleTime: 30_000,
    });
    const checks = useQuery({
        queryKey: [...MOMO_CAPTURES_KEY, 'balance-checks'],
        queryFn: () => momoCaptureService.balanceChecks(),
        enabled: !!organizationId, retry: false, staleTime: 30_000,
    });
    const captures: MomoCapture[] = Array.isArray(pending.data) ? pending.data : [];
    const balanceChecks = Array.isArray(checks.data) ? checks.data.length : 0;
    return { captures, balanceChecks, count: captures.length + balanceChecks };
}

/**
 * The first slide on the Home card when there's something to do: how many transactions are waiting, the latest few, and
 * one button that opens them one after another to book (the same quick-confirm the daily reminder opens).
 */
export const ToDoSlide: React.FC = () => {
    const router = useRouter();
    const { captures, balanceChecks } = useToDo();
    const n = captures.length;
    const start = () => router.push(n > 0 ? '/momo-captures?queue=1' : '/momo-captures');

    return (
        <View style={{ gap: 10 }}>
            <Text style={styles.summary}>
                {[n > 0 ? `${n} transaction${n === 1 ? '' : 's'} to book` : null, balanceChecks > 0 ? `${balanceChecks} balance${balanceChecks === 1 ? '' : 's'} to check` : null].filter(Boolean).join(' · ')}
            </Text>
            {captures.slice(0, 2).map((c) => {
                const isIn = c.direction === 'IN';
                return (
                    <View key={c.id} style={styles.row}>
                        <View style={[styles.icon, isIn ? styles.iconIn : styles.iconOut]}>
                            {isIn ? <ArrowDownLeft size={14} color={colors.positiveInk} /> : <ArrowUpRight size={14} color={colors.blue} />}
                        </View>
                        <Text style={styles.title} numberOfLines={1}>{c.counterparty || (isIn ? 'Money received' : 'Money sent')}</Text>
                        <Text style={[styles.amount, isIn && { color: colors.positiveInk }]}>{isIn ? '+' : '−'}{formatKwacha(Number(c.amount))}</Text>
                    </View>
                );
            })}
            {n === 0 && balanceChecks > 0 && (
                <View style={styles.row}>
                    <View style={[styles.icon, { backgroundColor: '#FFF7E6' }]}><Scale size={14} color={colors.warn} /></View>
                    <Text style={styles.title} numberOfLines={1}>A balance doesn’t match your phone</Text>
                </View>
            )}
            <Pressable onPress={start} style={({ pressed }) => [styles.button, pressed && { opacity: 0.85 }]} accessibilityRole="button">
                <Text style={styles.buttonText}>{n > 0 ? 'Start booking' : 'Check balances'}</Text>
                <ChevronRight size={16} color="#FFFFFF" />
            </Pressable>
        </View>
    );
};

const styles = StyleSheet.create({
    summary: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.blue },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    icon: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    iconIn: { backgroundColor: '#E6F8F0' },
    iconOut: { backgroundColor: colors.tabActiveBg },
    title: { flex: 1, fontFamily: fonts.bodyMedium, fontSize: 14, color: '#000000' },
    amount: { fontFamily: fonts.bodyMedium, fontSize: 14, color: '#000000' },
    button: { marginTop: 2, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, height: 40, borderRadius: radius.pill, backgroundColor: colors.blue },
    buttonText: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#FFFFFF' },
});
