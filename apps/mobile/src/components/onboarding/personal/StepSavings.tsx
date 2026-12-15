import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { Check, Plus, Share2, Users } from 'lucide-react-native';
import { savingsService, savingsSuggestions, SAVINGS_IDEAS, type SavingsItem, type SavingsMode, type SavingsSuggestion, type SavingsFrequency } from 'core';
import { PersonalStepShell } from './PersonalStepShell';
import { Sheet, MoneyField, fmtK, formatTyped, parseTyped } from './moneyUi';
import { Field } from './steps';
import { CalendarPicker, fromIso, toIso } from './CalendarPicker';
import { AnimatedSegmented } from '../../AnimatedTabs';
import { InviteModal } from '../../savings/InviteModal';
import { hapticTick } from '../../../lib/haptics';
import { track } from '../../../lib/analytics';
import type { StepContext } from './stepContext';
import { colors, fonts, radius } from '../../../theme/tokens';

/**
 * Step "savings": one light question, "What are you saving for?". Suggestions come from what we already know (bills,
 * loans, email), with ideas to add underneath. Tapping one opens a small sheet for the name and the target, and saving
 * creates the savings pot. "With others" makes a group: it gets an invite link to share right away, so friends and family
 * can start adding to it. Several pots can be made; the person can come back to this step from Home.
 */
interface Draft { key: string; name: string; emoji: string; amount: string; source: 'suggestion' | 'idea' | 'custom'; date: string | null; freq: SavingsFrequency | null }

const FREQS: { v: SavingsFrequency; label: string; per: string }[] = [
    { v: 'DAILY', label: 'Daily', per: 'a day' }, { v: 'WEEKLY', label: 'Weekly', per: 'a week' }, { v: 'MONTHLY', label: 'Monthly', per: 'a month' },
];
const HORIZONS = [{ label: '3 months', months: 3 }, { label: '6 months', months: 6 }, { label: '1 year', months: 12 }];
const monthsAhead = (n: number) => { const t = new Date(); return toIso(new Date(t.getFullYear(), t.getMonth() + n, t.getDate())); };
const tomorrow = () => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1); };
const shortDate = (iso: string) => fromIso(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** What to add each time to reach the target by the date. */
function perPeriod(target: number, iso: string, freq: SavingsFrequency): number {
    const days = Math.max(1, Math.round((fromIso(iso).getTime() - Date.now()) / 86400000));
    const periods = freq === 'DAILY' ? days : freq === 'WEEKLY' ? Math.ceil(days / 7) : Math.max(1, Math.round(days / 30.4));
    return Math.ceil(target / periods);
}

const CUSTOM_EMOJI = '✨';

export function StepSavings({ ctx }: { ctx: StepContext }) {
    const [mode, setMode] = useState<SavingsMode>(() => (ctx.drafts.intents.includes('family') && !ctx.drafts.intents.includes('save') ? 'GROUP' : 'ALONE'));
    const [items, setItems] = useState<SavingsItem[] | null>(null);
    const [bills, setBills] = useState<{ title: string; amount: number }[]>([]);
    const [draft, setDraft] = useState<Draft | null>(null);
    const [calOpen, setCalOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [sheetError, setSheetError] = useState<string | null>(null);
    const [invite, setInvite] = useState<SavingsItem | null>(null);

    const load = useCallback(async () => {
        if (ctx.preview) { setItems((cur) => cur ?? []); return; }
        try { { const o = await savingsService.list(); setItems([...o.goals, ...o.groups].filter((i) => i.role === 'OWNER')); }; } catch { setItems([]); }
    }, [ctx.preview]);
    useEffect(() => { void load(); }, [load]);
    useEffect(() => {
        ctx.service.listBills().then((b) => setBills(b.map((x: any) => ({ title: x.title, amount: Number(x.amount) || 0 })))).catch(() => undefined);
    }, [ctx.service]);

    const loans = useMemo(() => (ctx.money?.holdings ?? []).filter((h) => h.type === 'LIABILITY').map((h) => ({ name: h.name, value: h.value })), [ctx.money]);
    const taken = useMemo(() => new Set((items ?? []).map((i) => i.name.toLowerCase())), [items]);

    const suggestions = useMemo(() => savingsSuggestions({
        mode, bills, gmailBills: ctx.drafts.gmail?.bills, loans, monthlyBills: ctx.drafts.billsMonthly,
    }).filter((s) => !taken.has(s.label.toLowerCase())), [mode, bills, ctx.drafts.gmail, loans, ctx.drafts.billsMonthly, taken]);
    const ideas = useMemo(() => SAVINGS_IDEAS[mode].filter((s) => !taken.has(s.label.toLowerCase()) && !suggestions.some((x) => x.key === s.key || x.label === s.label)), [mode, taken, suggestions]);

    const open = (s: SavingsSuggestion, source: Draft['source']) => {
        hapticTick();
        setSheetError(null); setCalOpen(false);
        setDraft({ key: s.key, name: s.label, emoji: s.emoji, amount: s.target ? formatTyped(String(s.target)) : '', source, date: null, freq: null });
    };

    const valid = !!draft && draft.name.trim().length >= 2 && parseTyped(draft.amount) > 0;

    const save = async () => {
        if (!draft || !valid) return;
        setBusy(true); setSheetError(null);
        const kind = mode === 'GROUP' ? 'GROUP' : 'GOAL';
        const targetAmount = parseTyped(draft.amount);
        try {
            const created: SavingsItem = ctx.preview
                ? { id: `s-${Date.now()}`, kind, name: draft.name.trim(), targetAmount, imageUrl: null, balance: 0, progress: 0, walletId: 'w', organizationId: 'o', role: 'OWNER', targetDate: draft.date, frequency: draft.freq, inviteCode: kind === 'GROUP' ? 'PREVIEW23' : null, members: [], createdAt: new Date().toISOString() }
                : await savingsService.create({ kind, name: draft.name.trim(), targetAmount, ...(draft.date ? { targetDate: draft.date } : {}), ...(draft.freq ? { frequency: draft.freq } : {}) });
            track('savings_created', { source: 'onboarding', kind, from: draft.source, has_target: true, has_date: !!draft.date, frequency: draft.freq });
            setItems((cur) => [...(cur ?? []), created]);
            setDraft(null);
            if (kind === 'GROUP' && created.inviteCode) setInvite(created);
        } catch (e: any) {
            setSheetError(e?.message || 'Couldn’t save. Try again.');
        } finally { setBusy(false); }
    };

    const made = items ?? [];
    const groups = made.filter((i) => i.kind === 'GROUP').length;

    return (
        <PersonalStepShell
            def={ctx.def} progress={ctx.progress} onBack={ctx.onBack} onSkip={ctx.skip}
            onContinue={() => { track('savings_step_finished', { source: 'onboarding', pots: made.length, groups }); ctx.done({ count: made.length, groups }); }}
            saving={ctx.saving} error={ctx.error}
            continueLabel={ctx.single ? 'Done' : 'Continue'}
        >
            <AnimatedSegmented
                value={mode}
                onChange={(v) => { hapticTick(); setMode(v as SavingsMode); }}
                trackStyle={styles.segTrack}
                indicatorStyle={styles.segIndicator}
                itemStyle={styles.segItem}
                items={[
                    { value: 'ALONE', content: <Text style={[styles.segText, mode === 'ALONE' && styles.segTextOn]}>On my own</Text> },
                    { value: 'GROUP', content: <Text style={[styles.segText, mode === 'GROUP' && styles.segTextOn]}>With others</Text> },
                ]}
            />

            {!items ? <ActivityIndicator color={colors.blue} style={{ marginTop: 24 }} /> : (
                <View style={{ gap: 10, marginTop: 4 }}>
                    {made.map((i) => (
                        <View key={i.id} style={[styles.card, styles.cardDone]}>
                            <View style={styles.tick}><Check size={14} color="#FFFFFF" strokeWidth={3} /></View>
                            <View style={{ flex: 1 }}>
                                <Text style={styles.cardText}>{i.name}</Text>
                                <Text style={styles.sub}>{i.targetAmount ? `Target ${fmtK(i.targetAmount)}` : 'No target'}{i.targetDate ? ` · by ${shortDate(i.targetDate)}` : ''}{i.frequency ? ` · ${i.frequency.toLowerCase()}` : ''}{i.kind === 'GROUP' ? ' · Group' : ''}</Text>
                            </View>
                            {i.kind === 'GROUP' && (
                                <Pressable onPress={() => setInvite(i)} hitSlop={8} style={styles.shareBtn} accessibilityRole="button" accessibilityLabel={`Share ${i.name}`}>
                                    <Share2 size={14} color={colors.blue} />
                                    <Text style={styles.shareText}>Share</Text>
                                </Pressable>
                            )}
                        </View>
                    ))}

                    {suggestions.map((s) => (
                        <Pressable key={s.key} onPress={() => open(s, 'suggestion')} style={({ pressed }) => [styles.card, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel={`Save for ${s.label}`}>
                            <View style={styles.circle} />
                            <View style={{ flex: 1 }}>
                                <Text style={styles.cardText}>{s.emoji}  {s.label}{s.target ? ` · ${fmtK(s.target).replace('.00', '')}` : ''}</Text>
                                {!!s.hint && <Text style={styles.sub}>{s.hint}</Text>}
                            </View>
                        </Pressable>
                    ))}

                    <Pressable onPress={() => open({ key: 'custom', label: '', emoji: CUSTOM_EMOJI, target: null }, 'custom')} style={({ pressed }) => [styles.card, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel="Add something else">
                        <View style={styles.circle} />
                        <Text style={[styles.cardText, { color: colors.textFaint }]}>Anything else?</Text>
                    </Pressable>
                </View>
            )}

            {!!items && ideas.length > 0 && (
                <View style={{ marginTop: 22 }}>
                    <Text style={styles.ideasLabel}>Ideas</Text>
                    <View style={styles.chips}>
                        {ideas.map((s) => (
                            <Pressable key={s.key} onPress={() => open(s, 'idea')} style={({ pressed }) => [styles.chip, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel={`Add ${s.label}`}>
                                <Plus size={14} color={colors.text} />
                                <Text style={styles.chipText}>{s.label}</Text>
                            </Pressable>
                        ))}
                    </View>
                </View>
            )}

            {mode === 'GROUP' && (
                <View style={styles.note}>
                    <Users size={16} color={colors.textMuted} />
                    <Text style={styles.noteText}>You’ll get a link to send. Friends and family add money from their own phones, and you watch it grow.</Text>
                </View>
            )}

            {!!draft && (
                <Sheet
                    visible title={draft.source === 'custom' ? 'Something else' : draft.name} onClose={() => setDraft(null)} busy={busy} error={sheetError}
                    primary={{ label: mode === 'GROUP' ? 'Create and get link' : 'Start saving', onPress: () => void save(), disabled: !valid }}
                >
                    {draft.source === 'custom' && <Field label="What for?" value={draft.name} onChangeText={(t) => setDraft({ ...draft, name: t })} placeholder="e.g. New laptop" autoCapitalize="sentences" autoFocus />}
                    {draft.source !== 'custom' && <Field label="Name" value={draft.name} onChangeText={(t) => setDraft({ ...draft, name: t })} placeholder="Name" autoCapitalize="sentences" />}
                    <MoneyField label="How much do you need?" value={draft.amount} onChange={(v) => setDraft({ ...draft, amount: v })} autoFocus={draft.source !== 'custom'} />

                    <View>
                        <Text style={styles.label}>By when? (optional)</Text>
                        <View style={styles.chips}>
                            {HORIZONS.map((h) => {
                                const iso = monthsAhead(h.months);
                                const on = draft.date === iso;
                                return (
                                    <Pressable key={h.label} onPress={() => { setCalOpen(false); setDraft({ ...draft, date: on ? null : iso }); }} style={[styles.opt, on && styles.optOn]} accessibilityRole="radio" accessibilityState={{ selected: on }}>
                                        <Text style={[styles.optText, on && { color: colors.blue }]}>{h.label}</Text>
                                    </Pressable>
                                );
                            })}
                            <Pressable onPress={() => setCalOpen((o) => !o)} style={[styles.opt, calOpen && styles.optOn]} accessibilityRole="button">
                                <Text style={[styles.optText, calOpen && { color: colors.blue }]}>Pick a date</Text>
                            </Pressable>
                        </View>
                        {calOpen && <View style={{ marginTop: 10 }}><CalendarPicker value={draft.date} minDate={tomorrow()} onChange={(iso) => setDraft({ ...draft, date: iso })} /></View>}
                        {!!draft.date && <Text style={styles.hint}>Target date: {shortDate(draft.date)}</Text>}
                    </View>

                    <View>
                        <Text style={styles.label}>How often will you add money? (optional)</Text>
                        <View style={styles.chips}>
                            {FREQS.map((f) => {
                                const on = draft.freq === f.v;
                                return (
                                    <Pressable key={f.v} onPress={() => setDraft({ ...draft, freq: on ? null : f.v })} style={[styles.opt, on && styles.optOn]} accessibilityRole="radio" accessibilityState={{ selected: on }}>
                                        <Text style={[styles.optText, on && { color: colors.blue }]}>{f.label}</Text>
                                    </Pressable>
                                );
                            })}
                        </View>
                        {!!draft.date && !!draft.freq && parseTyped(draft.amount) > 0 && (
                            <Text style={[styles.hint, { color: colors.text }]} accessibilityLiveRegion="polite">
                                About {fmtK(perPeriod(parseTyped(draft.amount), draft.date, draft.freq)).replace('.00', '')} {FREQS.find((f) => f.v === draft.freq)!.per} gets you there by {shortDate(draft.date)}.
                            </Text>
                        )}
                    </View>
                </Sheet>
            )}

            <InviteModal visible={!!invite} item={invite} onClose={() => setInvite(null)} />
        </PersonalStepShell>
    );
}

const styles = StyleSheet.create({
    label: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.textMuted, marginBottom: 8 },
    hint: { fontFamily: fonts.body, fontSize: 13, lineHeight: 18, color: colors.textMuted, marginTop: 10 },
    opt: { minHeight: 40, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: 1.5, borderColor: colors.borderStrong, justifyContent: 'center' },
    optOn: { borderColor: colors.blue, backgroundColor: '#F4F8FF' },
    optText: { fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.text },
    segTrack: { flexDirection: 'row', gap: 4, padding: 4, backgroundColor: colors.chipActiveBg, borderRadius: radius.pill, marginBottom: 14 },
    segItem: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 10, borderRadius: radius.pill },
    segIndicator: { borderRadius: radius.pill, backgroundColor: colors.surface, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
    segText: { fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.textFaint },
    segTextOn: { fontFamily: fonts.bodyBold, color: colors.text },
    // Same cards as the intents step: thin light stroke, soft shadow.
    card: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 60, paddingHorizontal: 16, paddingVertical: 10, borderRadius: radius.lg, borderWidth: 1, borderColor: '#ECEDF1', backgroundColor: colors.surface },
    cardDone: { borderColor: '#C4C8D2', backgroundColor: '#FFFFFF', shadowColor: '#1F2547', shadowOpacity: 0.1, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
    circle: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: colors.text },
    tick: { width: 24, height: 24, borderRadius: 12, backgroundColor: colors.positive, alignItems: 'center', justifyContent: 'center' },
    cardText: { fontFamily: fonts.bodyMedium, fontSize: 15, color: colors.text },
    sub: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted, marginTop: 2 },
    shareBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 32, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: '#EAF1FF' },
    shareText: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.blue },
    ideasLabel: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.textMuted, marginBottom: 10 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: 1, borderColor: '#ECEDF1', backgroundColor: colors.surface },
    chipText: { fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.text },
    note: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', marginTop: 20 },
    noteText: { flex: 1, fontFamily: fonts.body, fontSize: 12, lineHeight: 17, color: colors.textMuted },
});
