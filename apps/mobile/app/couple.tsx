import { useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, TextInput, ActivityIndicator, Alert, RefreshControl } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Heart, Users } from 'lucide-react-native';
import { coupleService } from 'core';
import type { PartnerKind } from 'core';
import { useGoBack } from '../src/hooks/useGoBack';
import { colors, fonts, radius } from '../src/theme/tokens';
import { cardShadow } from '../src/components/home/HomeCard';

/**
 * Accountability partners: connected, not merged. Your Couple and any friends, each its own one-to-one connection with its own
 * choices about what to show. Start one and send the link, or enter a code you were sent. Right after connecting you choose
 * what to share, and nothing is shared until you do.
 */
export default function PartnersScreen() {
    const insets = useSafeAreaInsets();
    const goBack = useGoBack();
    const router = useRouter();
    const qc = useQueryClient();
    const [code, setCode] = useState('');

    const q = useQuery({ queryKey: ['couple'], queryFn: () => coupleService.list(), retry: false });
    const fail = (e: Error) => Alert.alert('Partners', e.message);
    const opened = (r: { id: string }) => { void qc.invalidateQueries({ queryKey: ['couple'] }); router.push(`/couple/${r.id}?setup=1` as any); };

    const create = useMutation({ mutationFn: (kind: PartnerKind) => coupleService.create(kind), onSuccess: opened, onError: fail });
    const join = useMutation({ mutationFn: () => coupleService.join(code.trim()), onSuccess: (r) => { setCode(''); opened(r); }, onError: fail });

    const partners = q.data?.partners ?? [];
    const hasCouple = partners.some((p) => p.kind === 'COUPLE');

    return (
        <View style={styles.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
                <Pressable style={styles.iconBtn} onPress={() => goBack()} accessibilityRole="button" accessibilityLabel="Go back"><ChevronLeft size={20} color={colors.textMuted} /></Pressable>
                <Text style={styles.pageTitle}>Partners</Text>
            </View>

            <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + 32 }]} showsVerticalScrollIndicator={false}
                refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { void q.refetch(); }} tintColor={colors.blue} />}>
                {q.isPending ? <ActivityIndicator color={colors.blue} style={{ marginTop: 40 }} /> : (q.isError || !Array.isArray(q.data?.partners)) ? (
                    <Text style={styles.muted}>Couldn’t load your partners.</Text>
                ) : (
                    <>
                        {partners.length === 0 && (
                            <View style={styles.card}>
                                <View style={styles.badge}><Heart size={20} color={colors.blue} /></View>
                                <Text style={styles.title}>Connected, not merged</Text>
                                <Text style={styles.body}>Keep your own private accounts. Connect with your partner or a friend to keep each other accountable. You choose what to show: your wallets, savings, spending and income. Nothing is shared by default.</Text>
                            </View>
                        )}

                        {partners.length > 0 && (
                            <View style={styles.card}>
                                {partners.map((p, i) => (
                                    <Pressable key={p.id} onPress={() => router.push(`/couple/${p.id}` as any)} style={[styles.row, i > 0 && styles.rowBorder]}>
                                        <View style={styles.avatar}>{p.kind === 'COUPLE' ? <Heart size={16} color={colors.blue} /> : <Users size={16} color={colors.blue} />}</View>
                                        <View style={{ flex: 1 }}>
                                            <Text style={styles.rowName} numberOfLines={1}>{p.partnerName ?? 'Waiting for them to join'}</Text>
                                            <Text style={styles.hint}>{p.kind === 'COUPLE' ? 'Couple' : 'Friend'}{p.waitingForPartner ? ' · invite sent' : ''}</Text>
                                        </View>
                                        <ChevronRight size={18} color={colors.textFaint} />
                                    </Pressable>
                                ))}
                            </View>
                        )}

                        <View style={styles.card}>
                            <Text style={styles.cardTitle}>Add someone</Text>
                            {!hasCouple && (
                                <Pressable style={[styles.primary, create.isPending && { opacity: 0.6 }]} disabled={create.isPending} onPress={() => create.mutate('COUPLE')}>
                                    <Text style={styles.primaryText}>Start a Couple</Text>
                                </Pressable>
                            )}
                            <Pressable style={[hasCouple ? styles.primary : styles.secondary, create.isPending && { opacity: 0.6 }]} disabled={create.isPending} onPress={() => create.mutate('FRIEND')}>
                                <Text style={hasCouple ? styles.primaryText : styles.secondaryText}>Add a friend</Text>
                            </Pressable>
                        </View>

                        <View style={styles.card}>
                            <Text style={styles.cardTitle}>Have an invite code?</Text>
                            <TextInput style={styles.input} value={code} onChangeText={(v) => setCode(v.toUpperCase())} placeholder="Enter the code" placeholderTextColor={colors.textFaint} autoCapitalize="characters" autoCorrect={false} maxLength={12} />
                            <Pressable style={[styles.secondary, (code.trim().length < 6 || join.isPending) && { opacity: 0.4 }]} disabled={code.trim().length < 6 || join.isPending} onPress={() => join.mutate()}>
                                {join.isPending ? <ActivityIndicator color={colors.blue} /> : <Text style={styles.secondaryText}>Join</Text>}
                            </Pressable>
                        </View>
                    </>
                )}
            </ScrollView>
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvas },
    header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingBottom: 12, marginBottom: 4 },
    pageTitle: { fontFamily: fonts.advercase, fontSize: 30, color: '#000000' },
    iconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
    page: { paddingHorizontal: 20, paddingTop: 4, gap: 16 },
    muted: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, textAlign: 'center', marginTop: 12, paddingHorizontal: 12 },
    card: { backgroundColor: '#FFFFFF', borderRadius: 24, borderWidth: 1, borderColor: '#E5E7EB', paddingHorizontal: 20, paddingVertical: 18, gap: 10, ...cardShadow },
    cardTitle: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#000000' },
    badge: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.tabActiveBg, alignItems: 'center', justifyContent: 'center' },
    title: { fontFamily: fonts.bodyBold, fontSize: 18, color: '#000000' },
    body: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, lineHeight: 19 },
    hint: { fontFamily: fonts.body, fontSize: 11, color: colors.textFaint, marginTop: 1 },
    primary: { minHeight: 46, borderRadius: radius.pill, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
    primaryText: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#FFFFFF' },
    secondary: { minHeight: 44, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
    secondaryText: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.blue },
    input: { borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 12, fontFamily: fonts.bodyBold, fontSize: 16, letterSpacing: 2, color: colors.text, textAlign: 'center' },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
    rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#E5E7EB' },
    avatar: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.tabActiveBg, alignItems: 'center', justifyContent: 'center' },
    rowName: { fontFamily: fonts.bodyMedium, fontSize: 13, color: '#000000' },
});
