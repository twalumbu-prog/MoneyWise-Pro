import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView, ActivityIndicator } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { ChevronRight, FileText, ReceiptText, ShieldCheck, Wallet } from 'lucide-react-native';
import {
    CHECKLIST_ITEMS, ONBOARDING_TASKS, onboardingService, orderedChecklist,
    type BusinessAnswers, type BusinessStepsMap, type ChecklistKey, type OnboardingTaskKey,
} from 'core';
import { colors, fonts, radius } from '../../../theme/tokens';
import { ConfettiOverlay } from '../ConfettiOverlay';
import { AnimatedCheckbox } from '../personal/AnimatedCheckbox';
import { Card, kw, text } from './ui';

const POINTS = [
    { Icon: ReceiptText, title: 'Your books keep themselves', body: 'Mobile money SMS, bank alerts and WhatsApp payment proofs become recorded, categorised transactions. No typing.' },
    { Icon: Wallet, title: 'Get paid faster', body: 'A store, payment links and invoices that customers pay by mobile money or card.' },
    { Icon: ShieldCheck, title: 'Stay in control of spending', body: 'Staff ask, you approve with one tap, and every kwacha comes back with a receipt. Payroll included.' },
    { Icon: FileText, title: 'Know your profit, any day', body: 'Live reports that are ready for the bank, investors and ZRA.' },
];

const Mark = ({ width }: { width: number }) => (
    <Svg width={width} height={width * 18 / 26} viewBox="0 0 26 18" fill="none">
        <Path d="M2.85474 12.4959L6.10299 4.53705C6.78008 2.87804 9.12932 2.87804 9.80642 4.53705L11.203 7.95881C11.88 9.61782 14.2293 9.61782 14.9064 7.95881L16.3029 4.53705C16.98 2.87804 19.3293 2.87804 20.0063 4.53705L23.2546 12.4959" stroke="#111111" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
        <Path d="M6.5636 9.4707H1" stroke="#111111" strokeWidth={2} strokeLinecap="round" />
        <Path d="M25 9.46973L19.3273 9.46973" stroke="#111111" strokeWidth={2} strokeLinecap="round" />
    </Svg>
);

const BigButton = ({ label, onPress }: { label: string; onPress: () => void }) => (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.primary, pressed && { opacity: 0.85 }]}>
        <Text style={styles.primaryText}>{label}</Text>
    </Pressable>
);

/** What a new business sees before the first step: the mark, then what MoneyWise does for them. */
export function WelcomeScreen({ onStart }: { onStart: () => void }) {
    const insets = useSafeAreaInsets();
    const [page, setPage] = useState(0);
    const pad = { paddingTop: insets.top + 24, paddingBottom: Math.max(insets.bottom, 16) };

    if (page === 0) {
        return (
            <View style={[styles.root, pad, { paddingHorizontal: 24 }]}>
                <Animated.View entering={FadeIn.duration(600)} style={styles.centre}>
                    <Mark width={120} />
                    <Text style={styles.welcomeTo}>Welcome to</Text>
                    <View style={styles.wordmark} accessible accessibilityLabel="Moneywise Pro">
                        <Text style={styles.word}>Moneywise</Text>
                        <Text style={styles.pro}>PRO</Text>
                    </View>
                </Animated.View>
                <BigButton label="Continue" onPress={() => setPage(1)} />
            </View>
        );
    }
    return (
        <View style={[styles.root, pad]}>
            <ScrollView contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: 24 }}>
                <Text style={styles.headline}>Take the money stress out of your business.</Text>
                <Text style={[text.body, { marginTop: 12, color: colors.textMuted }]}>MoneyWise records every kwacha in and out, gets you paid, and keeps your books ready, so you can run the business instead of the paperwork.</Text>
                <View style={{ marginTop: 28, gap: 20 }}>
                    {POINTS.map((p, i) => (
                        <Animated.View key={p.title} entering={FadeInDown.delay(i * 80).duration(400)} style={styles.point}>
                            <View style={styles.pointIcon}><p.Icon size={20} color={colors.text} /></View>
                            <View style={{ flex: 1 }}>
                                <Text style={text.bold}>{p.title}</Text>
                                <Text style={[text.small, { marginTop: 2 }]}>{p.body}</Text>
                            </View>
                        </Animated.View>
                    ))}
                </View>
            </ScrollView>
            <View style={{ paddingHorizontal: 20 }}>
                <BigButton label="Set up my business" onPress={onStart} />
                <Text style={[styles.footnote]}>Takes about 5 minutes. You can stop and pick up where you left off.</Text>
            </View>
        </View>
    );
}

const SOURCE_NAMES: Record<string, string> = { gmail: 'Gmail', whatsapp: 'WhatsApp Business', facebook: 'Facebook', instagram: 'Instagram', phone_app: 'This phone', wallet: 'MoneyWise wallet' };

/** Where each "do this next" item (a web link in core's CHECKLIST_ITEMS) lives in the app. */
const APP_ROUTES: Record<string, string> = {
    '/cashbook': '/(tabs)/wallet', '/manual-entry': '/manual-entry', '/products': '/products', '/requisitions/new': '/requisition/new',
    '/apps/payroll': '/apps/payroll', '/schedules': '/schedules', '/settings?tab=integrations': '/settings/integrations', '/settings?tab=users': '/settings/team',
};
// Customers and new sales have no screen of their own here yet: those open the dashboard.
const appRoute = (href: string) => APP_ROUTES[href] ?? '/(tabs)';

/** The end of business onboarding: what they did, what's connected, and the next three things to do. */
export function FinishScreen({ businessName, answers, industries, steps, onGo }: {
    businessName: string;
    answers: BusinessAnswers;
    industries: string[];
    steps: BusinessStepsMap;
    /** Leave onboarding for the app, or straight to one screen in it. */
    onGo: (route?: string) => void;
}) {
    const insets = useSafeAreaInsets();
    const [s, setS] = useState<{ connected: string[]; planned: string[]; transactionsRecorded: number; facts: Record<string, boolean> } | null>(null);
    useEffect(() => { onboardingService.getBusinessSummary().then(setS).catch(() => setS({ connected: [], planned: [], transactionsRecorded: 0, facts: {} })); }, []);

    const recap = (['task_books', 'task_paid', 'task_control'] as const).flatMap((k) => {
        const d = (steps[k]?.data || {}) as Record<string, unknown>;
        const task = d.task as OnboardingTaskKey | undefined;
        if (steps[k]?.state !== 'done' || !task || !ONBOARDING_TASKS[task]) return [];
        return [{ task, def: ONBOARDING_TASKS[task], items: Array.isArray(d.items) ? (d.items as string[]) : [], moneyIn: Number(d.moneyIn) || 0 }];
    });
    const moneyIn = recap.reduce((n, r) => n + r.moneyIn, 0);
    const next = s ? orderedChecklist(answers, industries, s.facts as Partial<Record<ChecklistKey, boolean>>).filter((i) => !i.done).slice(0, 3) : [];
    // This phone is only listed once its capture was actually turned on at the last step.
    const phoneOn = steps.first_win?.data?.captureOn === true;
    const sources = s ? [...new Set([...s.connected, ...s.planned])].filter((k) => k !== 'phone_app' || phoneOn) : [];

    return (
        <View style={[styles.root, { paddingTop: insets.top + 24, paddingBottom: Math.max(insets.bottom, 16) }]}>
            <ConfettiOverlay />
            <ScrollView contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: 24 }}>
                <Mark width={40} />
                <Text style={[styles.headline, { marginTop: 20 }]}>{businessName} is set up</Text>
                <Text style={[text.body, { marginTop: 8, color: colors.textMuted }]}>Here’s where you stand, and the best next steps.</Text>

                {recap.length > 0 && (
                    <>
                        <Text style={styles.heading}>What you did</Text>
                        <View style={{ gap: 8 }}>
                            {recap.map((r) => (
                                <Card key={r.task} style={styles.row}>
                                    <AnimatedCheckbox checked />
                                    <View style={{ flex: 1 }}>
                                        <Text style={text.bold}>{r.def.title}</Text>
                                        {r.items.slice(0, 2).map((line, i) => <Text key={i} style={text.small} numberOfLines={1}>{line}</Text>)}
                                    </View>
                                </Card>
                            ))}
                        </View>
                        {moneyIn > 0 && <Text style={[text.small, { marginTop: 8 }]}>{kw(moneyIn)} of income is already in your books.</Text>}
                    </>
                )}

                {!s ? <ActivityIndicator color={colors.blue} style={{ marginTop: 32 }} /> : (
                    <>
                        <View style={[styles.row, { marginTop: 24, alignItems: 'stretch' }]}>
                            <Card style={{ flex: 1 }}>
                                <Text style={styles.big}>{s.transactionsRecorded}</Text>
                                <Text style={text.small}>transactions already recorded for you</Text>
                            </Card>
                            <Card style={{ flex: 1 }}>
                                <Text style={styles.big}>{sources.length}</Text>
                                <Text style={text.small}>{sources.length === 1 ? 'money source' : 'money sources'}: {sources.map((k) => SOURCE_NAMES[k] ?? k).join(', ') || '—'}</Text>
                            </Card>
                        </View>
                        <Text style={styles.heading}>Do these next</Text>
                        <View style={{ gap: 8 }}>
                            {next.map(({ key }) => {
                                const item = CHECKLIST_ITEMS[key];
                                return (
                                    <Pressable key={key} onPress={() => onGo(appRoute(item.href))} style={styles.next} accessibilityRole="button">
                                        <View style={styles.ring} />
                                        <View style={{ flex: 1 }}>
                                            <Text style={text.bold}>{item.title}</Text>
                                            <Text style={text.small}>{key === 'connect_source' ? 'Gmail, Facebook or Instagram, so transactions arrive without typing.' : item.body}</Text>
                                        </View>
                                        <ChevronRight size={18} color={colors.textFaint} />
                                    </Pressable>
                                );
                            })}
                            {next.length === 0 && <Text style={text.body}>You’ve done the essentials.</Text>}
                        </View>
                    </>
                )}
            </ScrollView>
            <View style={{ paddingHorizontal: 20 }}><BigButton label="Go to my dashboard" onPress={() => onGo()} /></View>
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.surface },
    centre: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    welcomeTo: { marginTop: 28, fontFamily: fonts.bodyMedium, fontSize: 18, color: colors.textMuted },
    wordmark: { flexDirection: 'row', alignItems: 'baseline', gap: 10, marginTop: 6 },
    word: { fontFamily: 'Advercase-Regular', fontSize: 40, color: '#1F1F1F' },
    pro: { fontFamily: fonts.bodyBold, fontSize: 17, letterSpacing: 3.5, color: '#0B57D0' },
    primary: { minHeight: 50, borderRadius: radius.pill, backgroundColor: '#000000', alignItems: 'center', justifyContent: 'center' },
    primaryText: { fontFamily: fonts.bodyMedium, fontSize: 15, color: '#FFFFFF' },
    headline: { fontFamily: fonts.display, fontSize: 30, lineHeight: 36, color: colors.text },
    point: { flexDirection: 'row', gap: 12 },
    pointIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.canvas, alignItems: 'center', justifyContent: 'center' },
    footnote: { marginTop: 10, textAlign: 'center', fontFamily: fonts.body, fontSize: 12, color: colors.textFaint },
    heading: { marginTop: 24, marginBottom: 10, fontFamily: fonts.bodyBold, fontSize: 12, letterSpacing: 0.8, textTransform: 'uppercase', color: colors.textFaint },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    big: { fontFamily: fonts.bodyBold, fontSize: 24, color: colors.text },
    next: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: radius.lg, backgroundColor: colors.canvas },
    ring: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: colors.borderStrong },
});
