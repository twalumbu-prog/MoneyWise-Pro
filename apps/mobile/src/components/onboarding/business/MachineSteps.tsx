import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Share, Linking } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import QRCode from 'react-native-qrcode-svg';
import { CalendarDays } from 'lucide-react-native';
import {
    apiJson, momoCaptureService, onboardingService, organizationService, scheduleService, recurringSuggestions,
    BUSINESS_REFERRAL_SOURCES, type BusinessAnswers, type RecurringTemplate,
} from 'core';
import { colors, fonts, radius } from '../../../theme/tokens';
import { WEB_ORIGIN } from '../../../platform/constants';
import { useCaptureSetup } from '../personal/StepCapture';
import { CalendarPicker, fromIso, toIso } from '../personal/CalendarPicker';
import { AnimatedCheckbox } from '../personal/AnimatedCheckbox';
import { SheetModal } from '../../SheetModal';
import { BizShell, Card, Field, Pill, Spinner, money, text, type Shell } from './ui';
import { trackChecklistItem, trackStoreShared } from './analytics';

// ── Store link and sharing ───────────────────────────────────────────────────

export function StepStoreShare({ shell, businessName, onSave }: { shell: Shell; businessName: string; onSave: (data: { shared: string[] }) => void }) {
    const [url, setUrl] = useState<string | null>(null);
    const [shared, setShared] = useState<string[]>([]);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        organizationService.getOrCreateQuickLinkUsername()
            .then((u) => setUrl(`${WEB_ORIGIN}/${u}/store`))
            .catch(() => setError('We couldn’t make your store link. You’ll find it under Products.'));
    }, []);

    const mark = (channel: string) => {
        setShared((s) => [...new Set([...s, channel])]);
        trackStoreShared(channel);
        void onboardingService.storeShared(channel).catch(() => undefined);
    };
    const message = url ? `Shop with ${businessName} and pay by mobile money or card: ${url}` : '';

    return (
        <BizShell shell={shell} continueLabel={shared.length ? 'Continue' : 'Skip for now'} onContinue={() => onSave({ shared })}>
            {url ? (
                <Card style={{ alignItems: 'center', gap: 14, padding: 20 }}>
                    <QRCode value={url} size={150} />
                    <Text style={[text.bold, { textAlign: 'center' }]}>{url}</Text>
                    <View style={styles.wrapCentre}>
                        <Pill tone="black" label={shared.includes('copy') ? 'Copied' : 'Copy link'} onPress={() => { void Clipboard.setStringAsync(url); mark('copy'); }} />
                        <Pill label="WhatsApp" onPress={() => { mark('whatsapp'); void Linking.openURL(`https://wa.me/?text=${encodeURIComponent(message)}`); }} />
                        <Pill label="Share…" onPress={() => { void Share.share({ message }).then((r) => { if (r.action !== Share.dismissedAction) mark('other'); }); }} />
                        <Pill label="Open" onPress={() => { mark('other'); void Linking.openURL(url); }} />
                    </View>
                    <Text style={styles.hint}>Put the link in your Instagram bio and WhatsApp status.</Text>
                </Card>
            ) : error ? <Text style={text.body}>{error}</Text> : <Spinner label="Making your link…" />}
        </BizShell>
    );
}

// ── Regular costs → schedules ────────────────────────────────────────────────

interface Bill { key: string; title: string; amount: string; cadence: string; category: string; on: boolean; fromHistory?: boolean }

const CADENCES = [{ k: 'WEEKLY', l: 'Weekly' }, { k: 'MONTHLY', l: 'Monthly' }, { k: 'QUARTERLY', l: 'Quarterly' }, { k: 'YEARLY', l: 'Yearly' }];
const firstOfNextMonth = () => { const d = new Date(); return toIso(new Date(d.getFullYear(), d.getMonth() + 1, 1)); };

export function StepRecurring({ shell, answers, industries, foundBills, onSave }: {
    shell: Shell;
    answers: BusinessAnswers;
    industries: string[];
    /** The regular payments ticked on "Here's what we found"; undefined when that step wasn't shown. */
    foundBills?: string[];
    onSave: (data: { added: number; titles: string[] }) => void;
}) {
    const templates = useMemo<RecurringTemplate[]>(() => recurringSuggestions(industries, answers), [industries, answers]);
    const [rows, setRows] = useState<Bill[]>(() => templates.map((t) => ({ key: t.key, title: t.title, amount: '', cadence: t.cadence, category: t.category, on: false })));
    const [dueDate, setDueDate] = useState(firstOfNextMonth());
    const [picking, setPicking] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Payments that already repeat in their records come first, pre-filled.
    useEffect(() => {
        apiJson<{ suggestions: { key: string; title: string; amount: number; cadence: string }[] }>('/schedules/suggestions')
            .then(({ suggestions }) => setRows((r) => [
                ...suggestions.slice(0, 5).map((s) => ({ key: `hist:${s.key}`, title: s.title, amount: String(s.amount), cadence: s.cadence, category: 'GENERAL_EXPENSES', on: !foundBills || foundBills.includes(s.key), fromHistory: true })),
                ...r,
            ]))
            .catch(() => undefined);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const update = (i: number, patch: Partial<Bill>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    const chosen = rows.filter((r) => r.on);
    const valid = chosen.every((r) => Number(r.amount) > 0 && r.title.trim());

    const save = async () => {
        if (!chosen.length) { onSave({ added: 0, titles: [] }); return; }
        setBusy(true); setError(null);
        const done: string[] = [];
        try {
            for (const r of chosen) {
                if (r.fromHistory) await apiJson('/schedules/suggestions/accept', { method: 'POST', body: JSON.stringify({ key: r.key.slice(5) }) });
                else await scheduleService.create({ title: r.title.trim(), amount: Number(r.amount), category: r.category as any, cadence: r.cadence as any, next_due_date: dueDate });
                done.push(r.title);
                // Already added: untick so a retry after a failure never adds it twice.
                setRows((all) => all.map((x) => (x.key === r.key ? { ...x, on: false } : x)));
            }
            trackChecklistItem('regular_bills');
            onSave({ added: done.length, titles: done });
        } catch (e: any) {
            setError(`${done.length ? `Added ${done.join(', ')}. ` : ''}${e?.message || 'Could not add that one.'}`);
        }
        setBusy(false);
    };

    return (
        <BizShell shell={shell} busy={busy} continueDisabled={!valid} onContinue={() => void save()}
            continueLabel={chosen.length ? `Add ${chosen.length === 1 ? '1 payment' : `${chosen.length} payments`}` : 'Skip for now'}>
            <View style={{ gap: 10 }}>
                {rows.map((r, i) => (
                    <Card key={r.key} style={[{ padding: 14, gap: 10 }, r.on && { borderColor: '#C4C8D2' }]}>
                        <Pressable onPress={() => update(i, { on: !r.on })} style={styles.row} accessibilityRole="checkbox" accessibilityState={{ checked: r.on }} accessibilityLabel={r.title}>
                            <AnimatedCheckbox checked={r.on} />
                            <View style={{ flex: 1 }}>
                                <Text style={text.bold}>{r.title}</Text>
                                {r.fromHistory ? <Text style={styles.meta}>Found in your transactions</Text> : null}
                            </View>
                        </Pressable>
                        {r.on && (
                            <>
                                <Field value={r.amount} onChangeText={(v) => update(i, { amount: money(v) })} keyboardType="decimal-pad" placeholder="Amount (K)" />
                                <View style={styles.wrap}>
                                    {CADENCES.map((c) => <Pill key={c.k} label={c.l} selected={r.cadence === c.k} onPress={() => update(i, { cadence: c.k })} />)}
                                </View>
                            </>
                        )}
                    </Card>
                ))}
            </View>
            {chosen.some((r) => !r.fromHistory) && (
                <View style={[styles.row, { marginTop: 14 }]}>
                    <Text style={[text.body, { flex: 1 }]}>First due on</Text>
                    <Pill label={fromIso(dueDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} icon={<CalendarDays size={14} color={colors.text} />} onPress={() => setPicking(true)} />
                </View>
            )}
            {error && <Text style={[text.error, { marginTop: 12 }]}>{error}</Text>}
            <SheetModal visible={picking} onRequestClose={() => setPicking(false)}>
                <View style={styles.sheet}>
                    <CalendarPicker value={dueDate} onChange={(d) => { setDueDate(d); setPicking(false); }} />
                </View>
            </SheetModal>
        </BizShell>
    );
}

// ── Last step: capture payments from this phone, and how they heard about us ──

export function StepFirstWin({ shell, preview, initialReferral, onSave }: {
    shell: Shell;
    preview: boolean;
    initialReferral?: string | null;
    onSave: (data: { referral: string | null; appLinkOpened: boolean; captureOn: boolean }) => void;
}) {
    const [referral, setReferral] = useState<string | null>(initialReferral ?? null);
    // The same set-up as MoneyWise Personal's capture step.
    const capture = useCaptureSetup(preview);

    const finish = async () => {
        if (!preview && capture.connected && capture.autoPost) await momoCaptureService.updateSettings({ autoPost: true }).catch(() => undefined);
        onSave({ referral, appLinkOpened: true, captureOn: capture.connected });
    };

    return (
        <BizShell
            shell={{ ...shell, error: shell.error ?? capture.error }}
            continueLabel={capture.connected || !capture.supported ? 'Finish setup' : 'Skip for now'}
            onContinue={() => void finish()}
        >
            {capture.body}
            <Text style={styles.ask}>How did you hear about MoneyWise?  <Text style={styles.meta}>Optional</Text></Text>
            <View style={styles.wrap}>
                {BUSINESS_REFERRAL_SOURCES.map((o) => (
                    <Pill key={o.key} label={o.label} selected={referral === o.key} onPress={() => setReferral(referral === o.key ? null : o.key)} />
                ))}
            </View>
        </BizShell>
    );
}

const styles = StyleSheet.create({
    wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    wrapCentre: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    hint: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted, textAlign: 'center' },
    meta: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted },
    sheet: { backgroundColor: colors.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: 20, paddingBottom: 40 },
    ask: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text, marginTop: 24, marginBottom: 12 },
});
