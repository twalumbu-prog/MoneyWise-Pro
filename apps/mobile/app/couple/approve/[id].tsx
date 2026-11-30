import { useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack, useRouter, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, Link2Off, CheckCircle2, XCircle } from 'lucide-react-native';
import { coupleService, formatKwacha } from 'core';
import { colors, fonts, radius } from '../../../src/theme/tokens';

/**
 * Where a partner lands from the push or the email: what is being asked, and Approve / Decline. The answer is final, and the request
 * only stays open for 15 minutes.
 */
export default function ApproveScreen() {
    const router = useRouter();
    const qc = useQueryClient();
    const insets = useSafeAreaInsets();
    const { id } = useLocalSearchParams<{ id: string }>();
    const [error, setError] = useState<string | null>(null);

    const q = useQuery({ queryKey: ['couple-approval', id], queryFn: () => coupleService.approval(String(id)), retry: false, refetchInterval: 5000 });
    const decide = useMutation({
        mutationFn: (d: 'APPROVE' | 'DECLINE') => coupleService.decide(String(id), d),
        onSuccess: () => { setError(null); void qc.invalidateQueries({ queryKey: ['couple-approval', id] }); void qc.invalidateQueries({ queryKey: ['couple'] }); },
        onError: (e: any) => setError(e?.message || 'Could not send your answer.'),
    });

    const a = q.data;
    const first = a?.requesterName.split(' ')[0] ?? 'Your partner';
    const what = !a ? '' : a.kind === 'WITHDRAW'
        ? `${first} wants to take ${a.amount != null ? formatKwacha(a.amount) : 'money'} out of “${a.goalName ?? 'a savings goal'}”.`
        : a.kind === 'UNPROTECT' ? `${first} wants to take the protection off “${a.goalName ?? 'a savings goal'}”, so they can take money out without asking you.`
        : `${first} wants to leave your connection. They have protected goals, so it needs your OK.`;
    const done = a && a.status !== 'PENDING';

    return (
        <View style={[styles.root, { paddingTop: insets.top + 24, paddingBottom: Math.max(insets.bottom, 16) + 12 }]}>
            <Stack.Screen options={{ headerShown: false }} />
            {q.isPending ? <View style={styles.centre}><ActivityIndicator color={colors.blue} /></View>
                : q.isError || !a ? (
                    <View style={styles.centre}>
                        <View style={styles.badge}><Link2Off size={30} color={colors.textMuted} /></View>
                        <Text style={styles.title}>This request isn’t available</Text>
                        <Text style={styles.sub}>It may belong to someone else, or it was removed.</Text>
                    </View>
                ) : (
                    <View style={styles.centre}>
                        <View style={[styles.badge, { backgroundColor: colors.tabActiveBg }]}>
                            {a.status === 'APPROVED' || a.status === 'USED' ? <CheckCircle2 size={30} color={colors.positiveInk} />
                                : a.status === 'DECLINED' ? <XCircle size={30} color={colors.textMuted} /> : <ShieldCheck size={30} color={colors.blue} />}
                        </View>
                        <Text style={styles.title}>{a.isApprover ? `${first} is asking you` : 'Your request'}</Text>
                        <Text style={styles.sub}>{what}</Text>
                        {a.status === 'PENDING' && a.isApprover && <Text style={styles.hint}>Only approve it if you know it is really {first}. It stays open for 15 minutes.</Text>}
                        {done && <Text style={styles.result}>{a.status === 'APPROVED' || a.status === 'USED' ? 'Approved' : a.status === 'DECLINED' ? 'Declined' : 'This request has expired'}</Text>}
                        {!!error && <Text style={styles.error}>{error}</Text>}
                    </View>
                )}

            {!!a && a.isApprover && a.status === 'PENDING' && (
                <>
                    <Pressable style={[styles.primary, decide.isPending && { opacity: 0.6 }]} disabled={decide.isPending} onPress={() => decide.mutate('APPROVE')}>
                        {decide.isPending ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryText}>Approve</Text>}
                    </Pressable>
                    <Pressable style={styles.secondary} disabled={decide.isPending} onPress={() => decide.mutate('DECLINE')}><Text style={styles.secondaryText}>Decline</Text></Pressable>
                </>
            )}
            <Pressable onPress={() => router.replace('/')} hitSlop={8}><Text style={styles.later}>{done ? 'Close' : 'Not now'}</Text></Pressable>
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvas, paddingHorizontal: 24, gap: 12 },
    centre: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
    badge: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.canvasAlt, alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
    title: { fontFamily: fonts.bodyBold, fontSize: 22, color: '#000000', textAlign: 'center' },
    sub: { fontFamily: fonts.body, fontSize: 14, color: colors.textMuted, textAlign: 'center', lineHeight: 20, paddingHorizontal: 8 },
    hint: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint, textAlign: 'center', paddingHorizontal: 12 },
    result: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#000000', marginTop: 4 },
    error: { fontFamily: fonts.body, fontSize: 13, color: colors.danger, textAlign: 'center' },
    primary: { minHeight: 50, borderRadius: radius.pill, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
    primaryText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#FFFFFF' },
    secondary: { minHeight: 48, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
    secondaryText: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text },
    later: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.textMuted, textAlign: 'center', paddingVertical: 6 },
});
