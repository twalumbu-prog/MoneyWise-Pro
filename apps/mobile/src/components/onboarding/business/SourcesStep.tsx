import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, AppState } from 'react-native';
import { apiJson, onboardingService, packSourceBoost, channelSourceBoost, sourceReason, type BusinessAnswers } from 'core';
import { colors, fonts, radius } from '../../../theme/tokens';
import { BrandLogo } from './BrandLogo';
import { useQuickConnect, type QuickToolkit } from './useQuickConnect';
import { BizShell, Card, Connected, Pill, text, type Shell } from './ui';
import { trackSourceConnected, trackSourceConnectStarted } from './analytics';

interface Overview { gmail: boolean; messaging: { whatsapp: boolean; facebook: boolean; instagram: boolean } }

interface Source {
    key: QuickToolkit;
    title: string;
    body: string;
    connected: (o: Overview | null) => boolean;
    /** Higher = shown first. Same weights as the web app. */
    weight: (a: BusinessAnswers) => number;
}

const social = (a: BusinessAnswers) => (a.goals.includes('sell_online') ? 3 : 0) + (a.goals.includes('customers') ? 2 : 0) + (a.painPoints.includes('more_sales') ? 2 : 0);

const SOURCES: Source[] = [
    {
        key: 'gmail', title: 'Gmail', body: 'Bank alerts, statements, receipts and invoices in your inbox get recorded for you.',
        connected: (o) => !!o?.gmail,
        weight: (a) => 2 + (a.paymentMethods.includes('bank_transfer') ? 3 : 0) + (a.paymentMethods.includes('card') ? 2 : 0) + (a.recordFormats.includes('statements') ? 1 : 0),
    },
    { key: 'facebook', title: 'Facebook Page', body: 'Messenger orders and payment chats on your Page become sales and customers.', connected: (o) => !!o?.messaging.facebook, weight: social },
    { key: 'instagram', title: 'Instagram', body: 'Orders and payment messages in your Instagram DMs become sales and customers.', connected: (o) => !!o?.messaging.instagram, weight: social },
];

/**
 * "Connect where your money data lives". This phone always counts as a source (its messages are set up on the last
 * step), so nobody is stuck here without Gmail or a social page.
 */
export function StepSources({ shell, answers, industries, onSave }: {
    shell: Shell;
    answers: BusinessAnswers;
    industries: string[];
    onSave: (data: { connected: string[]; planned: string[] }) => void;
}) {
    const [overview, setOverview] = useState<Overview | null>(null);
    const [error, setError] = useState<string | null>(null);
    const showError = (m: string) => setError(m || null);
    const previous = useRef<Overview | null>(null);
    const lookedFor = useRef('');

    const refresh = useCallback(async () => {
        try {
            const o = await apiJson<Overview>('/integrations/overview');
            const before = previous.current;
            previous.current = o;
            setOverview(o);
            if (before) SOURCES.forEach((s) => { if (!s.connected(before) && s.connected(o)) trackSourceConnected(s.key); });
            // Something newly connected: start its quick first look now, so "Here's what we found" is ready.
            const now = SOURCES.filter((s) => s.connected(o)).map((s) => s.key).sort().join(',');
            if (now && now !== lookedFor.current) {
                lookedFor.current = now;
                void onboardingService.firstLook().catch(() => undefined);
            }
        } catch { /* keep the last answer */ }
    }, []);

    useEffect(() => {
        void refresh();
        const t = setInterval(refresh, 5000);
        const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void refresh(); });
        return () => { clearInterval(t); sub.remove(); };
    }, [refresh]);

    const gmail = useQuickConnect('gmail', () => void refresh(), showError);
    const facebook = useQuickConnect('facebook', () => void refresh(), showError);
    const instagram = useQuickConnect('instagram', () => void refresh(), showError);
    const quick: Record<QuickToolkit, ReturnType<typeof useQuickConnect>> = { gmail, facebook, instagram };

    const score = (s: Source) => s.weight(answers) + packSourceBoost(industries, s.key) + channelSourceBoost(answers, s.key);
    const cards = [...SOURCES].sort((x, y) => score(y) - score(x));
    const connected = cards.filter((s) => s.connected(overview)).map((s) => s.key);
    const chosen = connected.length > 0;

    const connect = (s: Source) => {
        trackSourceConnectStarted(s.key);
        void quick[s.key].start();
    };

    return (
        <BizShell shell={{ ...shell, subtitle: 'Every source is money we record for you, without typing — and it fills in the rest of your setup.', help: 'MoneyWise reads payment alerts, statements and order chats, then records and categorises each transaction with AI. What we find also fills in the next steps. Payments on this phone are set up at the last step. You can add more sources any time in Settings.' }} onContinue={() => onSave({ connected, planned: ['phone_app'] })} continueLabel={chosen ? 'Continue' : 'Skip for now'}>
            <View style={{ gap: 12 }}>
                {cards.map((s, i) => {
                    const on = s.connected(overview);
                    const why = on ? '' : sourceReason(answers, s.key);
                    const qc = quick[s.key];
                    return (
                        <Card key={s.key} style={on && styles.on}>
                            <View style={styles.top}>
                                <View style={styles.logo}><BrandLogo name={s.key} size={26} /></View>
                                <View style={{ flex: 1 }}>
                                    <Text style={text.bold}>{s.title}</Text>
                                    {i === 0 && !on && <Text style={styles.best}>Best for you</Text>}
                                </View>
                                {on ? <Connected /> : <Pill label="Connect" busy={qc.busy} onPress={() => connect(s)} />}
                            </View>
                            <Text style={[text.small, { marginTop: 10 }]}>{s.body}</Text>
                            {why ? <Text style={styles.why}>{why}</Text> : null}
                            {qc.pick && !on && (
                                <View style={{ marginTop: 10, gap: 8 }}>
                                    <Text style={text.bold}>Which Facebook Page should MoneyWise read?</Text>
                                    {qc.pick.choices.map((p) => (
                                        <Pressable key={p.id} disabled={qc.busy} onPress={() => void qc.finish({ externalId: p.id, composioAccountId: qc.pick!.composioAccountId })} style={styles.page} accessibilityRole="button">
                                            <Text style={text.body}>{p.name}</Text>
                                        </Pressable>
                                    ))}
                                </View>
                            )}
                        </Card>
                    );
                })}
            </View>
            {error && <Text style={[text.error, { marginTop: 12 }]}>{error}</Text>}
            <Text style={[text.small, { marginTop: 14 }]}>
                You can add more sources any time in Settings.
            </Text>
        </BizShell>
    );
}

const styles = StyleSheet.create({
    on: { borderColor: '#C4C8D2' },
    top: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    logo: { width: 44, height: 44, borderRadius: 14, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
    best: { alignSelf: 'flex-start', marginTop: 3, paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: '#000000', color: '#FFFFFF', fontFamily: fonts.bodyBold, fontSize: 10, overflow: 'hidden' },
    why: { marginTop: 6, fontFamily: fonts.bodyBold, fontSize: 12, lineHeight: 17, color: colors.text },
    page: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderStrong },
});
