import { useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, ActivityIndicator, Linking, Share, Alert } from 'react-native';
import { Stack } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ExternalLink, Share2, AlertCircle } from 'lucide-react-native';
import { apiJson, captureService } from 'core';
import { ScreenHeader } from '../../src/components/ScreenHeader';
import { BrandLogo } from '../../src/components/onboarding/business/BrandLogo';
import { usePersonalAccount } from '../../src/hooks/usePersonalAccount';
import { WEB_ORIGIN } from '../../src/platform/constants';
import { colors, fonts, radius } from '../../src/theme/tokens';

interface Connection { id: string; platform: 'WHATSAPP' | 'FACEBOOK' | 'INSTAGRAM'; display_name: string | null; display_phone: string | null; status: string; needs_reconnect: boolean }
interface MetaStatus { configured: boolean; connections: Connection[] }

const META_STATUS_KEY = ['integration-status', 'meta'];
const CONNECT_URL = `${WEB_ORIGIN}/settings?tab=integrations&open=meta`;

/**
 * Settings → Integrations → WhatsApp Business. Meta's sign-up only runs on a web page (its pop-up reports the chosen
 * number to the page that opened it), so this screen shows what is connected and hands over to MoneyWise on the web.
 * It opens the phone's own browser, not an in-app one, because in-app browsers can block that pop-up.
 */
export default function WhatsAppScreen() {
    const qc = useQueryClient();
    const { isPersonal, orgName } = usePersonalAccount();
    const status = useQuery({
        queryKey: META_STATUS_KEY, queryFn: () => apiJson<MetaStatus>('/integrations/meta/status'),
        enabled: !isPersonal, retry: false, refetchOnMount: 'always',
    });
    const capture = useQuery({ queryKey: ['captures', 'settings'], queryFn: () => captureService.settings(), enabled: !isPersonal, retry: false });
    const [refreshing, setRefreshing] = useState(false);

    const turnOn = useMutation({
        mutationFn: () => captureService.saveSettings({ enabled: true }),
        onSuccess: (data) => qc.setQueryData(['captures', 'settings'], data),
        onError: (e: Error) => Alert.alert('Could not turn on capture', e.message),
    });

    const open = () => Linking.openURL(CONNECT_URL).catch(() => Alert.alert('Could not open your browser', `Go to ${CONNECT_URL} instead.`));
    const share = () => Share.share({ message: CONNECT_URL }).catch(() => undefined);
    const refresh = async () => {
        setRefreshing(true);
        try { await Promise.all([status.refetch(), capture.refetch()]); } finally { setRefreshing(false); }
    };

    const numbers = (status.data?.connections ?? []).filter((c) => c.platform === 'WHATSAPP');

    return (
        <View style={styles.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <ScreenHeader title="WhatsApp Business" />
            <ScrollView contentContainerStyle={styles.scroll}>
                {isPersonal ? (
                    <View style={styles.card}>
                        <Text style={styles.title}>For business workspaces</Text>
                        <Text style={styles.body}>Switch to your business workspace, or sign in with your business login, to connect WhatsApp.</Text>
                    </View>
                ) : (
                    <>
                        <View style={styles.card}>
                            <View style={styles.top}>
                                <BrandLogo name="whatsapp" size={40} />
                                <View style={{ flex: 1 }}>
                                    <Text style={styles.title}>{orgName || 'Your business'}</Text>
                                    <Text style={styles.body}>MoneyWise reads customer messages to spot orders and payments. You approve them before they are booked.</Text>
                                </View>
                            </View>
                            {status.isLoading ? <ActivityIndicator color={colors.blue} /> : status.isError ? (
                                <Text style={[styles.body, { color: colors.danger }]}>{(status.error as Error)?.message || 'Could not check your connection.'}</Text>
                            ) : numbers.length ? numbers.map((c) => (
                                <View key={c.id} style={styles.number}>
                                    {c.needs_reconnect ? <AlertCircle size={16} color={colors.warn} /> : <CheckCircle2 size={16} color={colors.positiveInk} />}
                                    <Text style={styles.numberText}>{c.display_name || c.display_phone || 'WhatsApp number'}</Text>
                                    <Text style={styles.body}>{c.needs_reconnect ? 'Needs reconnecting' : 'Connected'}</Text>
                                </View>
                            )) : <Text style={styles.body}>No number connected yet.</Text>}
                            <Pressable onPress={refresh} disabled={refreshing} accessibilityRole="button" hitSlop={8}>
                                <Text style={styles.link}>{refreshing ? 'Checking…' : 'Check again'}</Text>
                            </Pressable>
                        </View>

                        {capture.data && !capture.data.enabled && (
                            <View style={styles.card}>
                                <Text style={styles.title}>Transaction capture is off</Text>
                                <Text style={styles.body}>WhatsApp messages wait unread until you turn it on.</Text>
                                <Pressable style={styles.secondary} onPress={() => turnOn.mutate()} disabled={turnOn.isPending} accessibilityRole="button">
                                    {turnOn.isPending ? <ActivityIndicator color={colors.blue} /> : <Text style={styles.secondaryText}>Turn on capture</Text>}
                                </Pressable>
                            </View>
                        )}

                        <View style={styles.card}>
                            <Text style={styles.title}>{numbers.length ? 'Add or reconnect a number' : 'Connect your number'}</Text>
                            <Text style={styles.body}>You connect on the MoneyWise website. A computer is easiest, because Meta may show a QR code for this phone to scan.</Text>
                            <Text style={styles.step}>1. Open the link and sign in{orgName ? ` to ${orgName}` : ''}. If you land on the home page after signing in, open the link again.</Text>
                            <Text style={styles.step}>2. Press Connect next to WhatsApp Business and allow the pop-up.</Text>
                            <Text style={styles.step}>3. Choose to connect your existing WhatsApp Business app, then follow Meta’s steps. You can keep using WhatsApp as normal.</Text>
                            <Pressable style={styles.primary} onPress={share} accessibilityRole="button">
                                <Share2 size={16} color="#FFFFFF" /><Text style={styles.primaryText}>Send link to my computer</Text>
                            </Pressable>
                            <Pressable style={styles.secondary} onPress={open} accessibilityRole="button">
                                <Text style={styles.secondaryText}>Open on this phone</Text><ExternalLink size={16} color={colors.blue} />
                            </Pressable>
                        </View>
                    </>
                )}
            </ScrollView>
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvasAlt },
    scroll: { padding: 20, gap: 14, paddingBottom: 40 },
    card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: 20, borderWidth: 1, borderColor: colors.border, gap: 12 },
    top: { flexDirection: 'row', gap: 12 },
    title: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text },
    body: { fontFamily: fonts.body, fontSize: 13, lineHeight: 19, color: colors.textMuted },
    step: { fontFamily: fonts.body, fontSize: 13, lineHeight: 19, color: colors.text },
    number: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    numberText: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    link: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.blue },
    primary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 48, borderRadius: radius.md, backgroundColor: colors.blue },
    primaryText: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#FFFFFF' },
    secondary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 48, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderStrong },
    secondaryText: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.blue },
});
