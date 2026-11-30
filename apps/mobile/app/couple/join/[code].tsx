import { useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack, useRouter, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Heart, Link2Off } from 'lucide-react-native';
import { apiJson, coupleService } from 'core';
import { colors, fonts, radius } from '../../../src/theme/tokens';

/** Where a Couple invite link lands in the app (moneywise.blueopus.cloud/couple/join/CODE): who invited you, and a button to connect. */
export default function JoinCoupleScreen() {
    const router = useRouter();
    const qc = useQueryClient();
    const insets = useSafeAreaInsets();
    const { code } = useLocalSearchParams<{ code: string }>();
    const [error, setError] = useState<string | null>(null);

    const { data: preview, isPending, error: loadError } = useQuery({
        queryKey: ['couple-invite', code],
        queryFn: () => apiJson<{ invitedBy: string; full: boolean }>(`/couple/preview/${encodeURIComponent(String(code))}`),
        retry: false,
    });

    const join = useMutation({
        mutationFn: () => coupleService.join(String(code)),
        onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ['couple'] }); router.replace(`/couple/${r.id}?setup=1` as any); },
        onError: (e: any) => setError(e?.message || 'Could not connect. Please try again.'),
    });

    return (
        <View style={[styles.root, { paddingTop: insets.top + 24, paddingBottom: Math.max(insets.bottom, 16) + 12 }]}>
            <Stack.Screen options={{ headerShown: false }} />
            {isPending ? (
                <View style={styles.centre}><ActivityIndicator color={colors.blue} /></View>
            ) : loadError || !preview ? (
                <View style={styles.centre}>
                    <View style={styles.badge}><Link2Off size={30} color={colors.textMuted} /></View>
                    <Text style={styles.title}>This invite isn't valid</Text>
                    <Text style={styles.sub}>{(loadError as Error)?.message || 'Ask your partner for a new link.'}</Text>
                </View>
            ) : (
                <View style={styles.centre}>
                    <View style={[styles.badge, { backgroundColor: colors.tabActiveBg }]}><Heart size={30} color={colors.blue} /></View>
                    <Text style={styles.kicker}>{preview.invitedBy} invited you to connect</Text>
                    <Text style={styles.title}>Connected, not merged</Text>
                    <Text style={styles.sub}>You keep your own private accounts. You each choose what to share, and nothing is shared by default.</Text>
                    {preview.full && <Text style={styles.sub}>This Couple already has two people.</Text>}
                    {!!error && <Text style={styles.error}>{error}</Text>}
                </View>
            )}

            {!!preview && !preview.full && (
                <Pressable style={[styles.primary, join.isPending && { opacity: 0.6 }]} disabled={join.isPending} onPress={() => join.mutate()}>
                    {join.isPending ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryText}>Connect</Text>}
                </Pressable>
            )}
            <Pressable onPress={() => router.replace('/')} hitSlop={8}><Text style={styles.later}>Not now</Text></Pressable>
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvas, paddingHorizontal: 24, gap: 12 },
    centre: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
    badge: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.canvasAlt, alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
    kicker: { fontFamily: fonts.body, fontSize: 14, color: colors.textMuted, textAlign: 'center' },
    title: { fontFamily: fonts.bodyBold, fontSize: 24, color: '#000000', textAlign: 'center' },
    sub: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, textAlign: 'center', lineHeight: 19, paddingHorizontal: 12 },
    error: { fontFamily: fonts.body, fontSize: 13, color: colors.danger, textAlign: 'center' },
    primary: { minHeight: 50, borderRadius: radius.pill, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
    primaryText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#FFFFFF' },
    later: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.textMuted, textAlign: 'center', paddingVertical: 6 },
});
