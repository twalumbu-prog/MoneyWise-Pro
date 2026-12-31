import { TourTarget } from '../src/components/walkthrough/TourTarget';
import { useMemo, useState } from 'react';
import { View, Text, ScrollView, Pressable, ActivityIndicator, Alert, StyleSheet } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, ChevronRight, Sparkles, Users } from 'lucide-react-native';
import { formatKwacha, momoCaptureService, MOMO_CAPTURE_KINDS } from 'core';
import type { MomoAutoProposal, MomoCapture, MomoCaptureKind } from 'core';
import { ScreenHeader } from '../src/components/ScreenHeader';
import { MOMO_CAPTURES_KEY } from '../src/lib/momoCapture';
import { colors, fonts, radius } from '../src/theme/tokens';
import { useFinishToGrow } from '../src/lib/goToGrow';

const KIND_LABEL = new Map(MOMO_CAPTURE_KINDS.map((k) => [k.key, k.label]));
const WEEK = 7 * 86400_000;
const nameOf = (c?: MomoCapture) => (c?.counterparty || '').replace(/\+?\d[\d ]{5,}/g, ' ').replace(/\s+/g, ' ').trim();
const who = (c?: MomoCapture) => nameOf(c) || (c?.counterparty || '').trim() || (c?.direction === 'IN' ? 'Money received' : 'Money sent');
const day = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');
/** One person: by phone number when the message has one, else by name. */
const contactOf = (c: MomoCapture) => {
    const digits = (c.counterparty || '').match(/\+?\d[\d ]{6,}/)?.[0]?.replace(/\D/g, '');
    return `${c.direction}|${digits && digits.length >= 7 ? digits.slice(-9) : nameOf(c).toLowerCase() || c.id}`;
};

interface PersonGroup { key: string; direction: 'IN' | 'OUT'; name: string; items: MomoCapture[]; older: boolean }

/**
 * Clearing a long list of waiting transactions without going through them one by one.
 *
 * 1. "We're sure about these": what MoneyWise can file by itself (what the person chose before with the same contact,
 *    a sure categoriser match, or a payment to a business, which is an Expense). Grouped by category to check; untick
 *    anything wrong.
 * 2. "Needs you, one tap per person": the rest, grouped by who it was with, money out and money in apart (their choices
 *    differ). Tap a person and pick how to treat everything with them; or select several (e.g. everything older than a
 *    week) and give them all one choice at once.
 * "File" books each through the normal confirm. Anything not given a choice stays waiting.
 */
export default function MomoAutoCategorizeScreen() {
    const router = useRouter();
    const finishToGrow = useFinishToGrow();
    const qc = useQueryClient();
    const plan = useQuery({ queryKey: ['momo-capture', 'auto-plan'], queryFn: () => momoCaptureService.autoCategorize(), retry: false, staleTime: 0, gcTime: 0 });
    const pending = useQuery({ queryKey: [...MOMO_CAPTURES_KEY, 'PENDING'], queryFn: () => momoCaptureService.list('PENDING') });
    const byId = useMemo(() => new Map((pending.data ?? []).map((c) => [c.id, c])), [pending.data]);

    const [off, setOff] = useState<Set<string>>(new Set());
    const [open, setOpen] = useState<string | null>(null);
    const [assigned, setAssigned] = useState<Record<string, MomoCaptureKind>>({});
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [filing, setFiling] = useState<{ done: number; total: number; failed: number } | null>(null);

    // 1. Sure: grouped by category, biggest first.
    const sure = useMemo(() => {
        const m = new Map<string, { key: string; label: string; items: MomoAutoProposal[] }>();
        for (const p of plan.data?.proposals ?? []) {
            if (!byId.has(p.captureId)) continue; // already confirmed elsewhere
            const kindLabel = KIND_LABEL.get(p.kind) ?? '';
            const key = p.accountId ?? `${p.kind}:${p.source}`;
            const label = p.accountId
                ? (p.kind === 'EXPENSE' || p.kind === 'OTHER_INCOME' ? `${kindLabel} · ${p.accountName}` : kindLabel)
                : `${kindLabel} · payments to businesses`;
            const g = m.get(key) ?? { key, label, items: [] };
            g.items.push(p);
            m.set(key, g);
        }
        return [...m.values()].sort((a, b) => b.items.length - a.items.length);
    }, [plan.data, byId]);

    // 2. The rest, by person.
    const people = useMemo(() => {
        const m = new Map<string, PersonGroup>();
        for (const l of plan.data?.left ?? []) {
            if (l.reason === 'MAYBE_RECORDED') continue;
            const c = byId.get(l.captureId);
            if (!c) continue;
            const key = contactOf(c);
            const g = m.get(key) ?? { key, direction: c.direction, name: who(c), items: [], older: true };
            g.items.push(c);
            if (Date.now() - new Date(c.occurred_at).getTime() < WEEK) g.older = false;
            m.set(key, g);
        }
        return [...m.values()].sort((a, b) => b.items.length - a.items.length);
    }, [plan.data, byId]);
    const maybeRecorded = (plan.data?.left ?? []).filter((l) => l.reason === 'MAYBE_RECORDED').length;

    const sureChosen = sure.flatMap((g) => g.items).filter((p) => !off.has(p.captureId));
    const assignedItems = people.filter((g) => assigned[g.key]).flatMap((g) => g.items.map((c) => ({ c, kind: assigned[g.key] })));
    const toFile = sureChosen.length + assignedItems.length;
    const total = plan.data?.total ?? 0;
    const sum = (amounts: number[]) => amounts.reduce((s, a) => s + a, 0);

    const toggleOff = (ids: string[], on: boolean) => setOff((prev) => { const n = new Set(prev); ids.forEach((id) => (on ? n.delete(id) : n.add(id))); return n; });
    const toggleSelect = (keys: string[], on: boolean) => setSelected((prev) => { const n = new Set(prev); keys.forEach((k) => (on ? n.add(k) : n.delete(k))); return n; });
    const assign = (keys: string[], kind: MomoCaptureKind | null) => setAssigned((prev) => {
        const n = { ...prev };
        keys.forEach((k) => { if (kind) n[k] = kind; else delete n[k]; });
        return n;
    });

    const file = async () => {
        if (toFile === 0 || filing) return;
        const jobs: { id: string; body: Parameters<typeof momoCaptureService.post>[1] }[] = [
            ...sureChosen.map((p) => ({ id: p.captureId, body: p.accountId ? { accountId: p.accountId } : { kind: p.kind } })),
            ...assignedItems.map(({ c, kind }) => ({ id: c.id, body: { kind } })),
        ];
        let done = 0, failed = 0;
        setFiling({ done, total: jobs.length, failed });
        // Two at a time, each through the normal confirm (the same booking as tapping it in the prompt).
        for (let i = 0; i < jobs.length; i += 2) {
            await Promise.all(jobs.slice(i, i + 2).map(async (j) => {
                try { await momoCaptureService.post(j.id, j.body); } catch { failed++; }
                done++;
            }));
            setFiling({ done, total: jobs.length, failed });
        }
        void qc.invalidateQueries({ queryKey: MOMO_CAPTURES_KEY });
        void qc.invalidateQueries({ queryKey: ['cashbook-entries'] });
        const filed = done - failed;
        const rest = total - filed;
        Alert.alert(
            `${filed} transaction${filed === 1 ? '' : 's'} sorted`,
            rest > 0 ? `${rest} still waiting${failed ? ` (${failed} couldn’t be sorted just now)` : ''}.` : 'All caught up.',
            rest > 0
                ? [{ text: 'Later', style: 'cancel', onPress: () => (filed > 0 ? finishToGrow(() => router.back()) : router.back()) }, { text: 'Sort the rest', onPress: () => router.replace('/momo-confirm' as any) }]
                : [{ text: 'Done', onPress: () => (filed > 0 ? finishToGrow(() => router.back()) : router.back()) }],
        );
        setFiling(null);
    };

    const PeopleSection = ({ direction }: { direction: 'IN' | 'OUT' }) => {
        const groups = people.filter((g) => g.direction === direction);
        if (groups.length === 0) return null;
        const kinds = MOMO_CAPTURE_KINDS.filter((k) => k.direction === direction);
        const keys = groups.map((g) => g.key);
        const sel = keys.filter((k) => selected.has(k));
        const olderKeys = groups.filter((g) => g.older).map((g) => g.key);
        return (
            <View style={{ gap: 10 }}>
                <Text style={styles.sectionTitle}>{direction === 'OUT' ? 'Money out' : 'Money in'} · {groups.reduce((n, g) => n + g.items.length, 0)}</Text>
                <View style={styles.selectBar}>
                    <Pressable onPress={() => toggleSelect(keys, sel.length < keys.length)} hitSlop={6}><Text style={styles.link}>{sel.length < keys.length ? 'Select all' : 'Clear'}</Text></Pressable>
                    {olderKeys.length > 0 && olderKeys.length < keys.length && (
                        <Pressable onPress={() => toggleSelect(olderKeys, true)} hitSlop={6}><Text style={styles.link}>Select older than a week</Text></Pressable>
                    )}
                </View>
                {sel.length > 0 && (
                    <View style={styles.applyBox}>
                        <Text style={styles.applyLabel}>Treat the {sel.length} selected as:</Text>
                        <View style={styles.chips}>
                            {kinds.map((k) => (
                                <Pressable key={k.key} onPress={() => { assign(sel, k.key); toggleSelect(sel, false); }} style={styles.chip}>
                                    <Text style={styles.chipText}>{k.label}</Text>
                                </Pressable>
                            ))}
                        </View>
                    </View>
                )}
                {groups.map((g) => {
                    const isSel = selected.has(g.key);
                    const kind = assigned[g.key];
                    const expanded = open === g.key;
                    return (
                        <View key={g.key} style={styles.group}>
                            <View style={styles.groupHead}>
                                <Pressable onPress={() => toggleSelect([g.key], !isSel)} hitSlop={8} style={[styles.box, isSel && styles.boxOn]} accessibilityRole="checkbox" accessibilityState={{ checked: isSel }} accessibilityLabel={`Select ${g.name}`}>
                                    {isSel && <Check size={14} color="#FFFFFF" strokeWidth={3} />}
                                </Pressable>
                                <Pressable onPress={() => setOpen(expanded ? null : g.key)} style={styles.groupMain}>
                                    <View style={{ flex: 1 }}>
                                        <Text style={styles.groupLabel} numberOfLines={1}>{g.name}</Text>
                                        <Text style={styles.groupSub}>{g.items.length} · {formatKwacha(sum(g.items.map((c) => Number(c.amount))))}{g.older ? ' · older than a week' : ''}</Text>
                                    </View>
                                    {kind ? <View style={styles.kindPill}><Text style={styles.kindPillText}>{KIND_LABEL.get(kind)}</Text></View> : <Text style={styles.choose}>Choose</Text>}
                                    {expanded ? <ChevronDown size={16} color={colors.textMuted} /> : <ChevronRight size={16} color={colors.textMuted} />}
                                </Pressable>
                            </View>
                            {expanded && (
                                <View style={{ paddingBottom: 12, gap: 10 }}>
                                    <View style={styles.chips}>
                                        {kinds.map((k) => (
                                            <Pressable key={k.key} onPress={() => { assign([g.key], kind === k.key ? null : k.key); if (kind !== k.key) setOpen(null); }} style={[styles.chip, kind === k.key && styles.chipOn]}>
                                                <Text style={[styles.chipText, kind === k.key && styles.chipTextOn]}>{k.label}</Text>
                                            </Pressable>
                                        ))}
                                    </View>
                                    {g.items.map((c) => (
                                        <View key={c.id} style={styles.itemRow}>
                                            <Text style={styles.itemMeta}>{day(c.occurred_at)}</Text>
                                            <Text style={styles.itemAmount}>{c.direction === 'IN' ? '+' : '−'}{formatKwacha(Number(c.amount))}</Text>
                                        </View>
                                    ))}
                                </View>
                            )}
                        </View>
                    );
                })}
            </View>
        );
    };

    return (
        <View style={styles.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <ScreenHeader title="Sort them together" />
            {plan.isLoading || pending.isLoading ? (
                <View style={styles.center}>
                    <ActivityIndicator color={colors.blue} size="large" />
                    <Text style={styles.loadingTitle}>Going through your transactions…</Text>
                    <Text style={styles.loadingSub}>This can take up to half a minute.</Text>
                </View>
            ) : plan.isError ? (
                <View style={styles.center}>
                    <Text style={styles.loadingTitle}>Couldn’t work them out just now</Text>
                    <Text style={styles.loadingSub}>{(plan.error as Error)?.message}</Text>
                    <Pressable onPress={() => plan.refetch()} style={styles.retry}><Text style={styles.retryText}>Try again</Text></Pressable>
                </View>
            ) : (
                <>
                    <TourTarget id="sort-many" style={{ flex: 1 }}><ScrollView contentContainerStyle={styles.list}>
                        {sure.length > 0 && (
                            <>
                                <View style={styles.summary}>
                                    <Sparkles size={18} color={colors.blue} />
                                    <View style={{ flex: 1, gap: 4 }}>
                                        <Text style={styles.summaryTitle}>We’re sure about {sure.reduce((n, g) => n + g.items.length, 0)} of {total}</Text>
                                        <Text style={styles.summarySub}>From what you chose before with the same people, payments to businesses, or when MoneyWise is at least 85% sure. Untick anything that looks wrong.</Text>
                                    </View>
                                </View>
                                {sure.map((g) => {
                                    const ids = g.items.map((p) => p.captureId);
                                    const onCount = ids.filter((id) => !off.has(id)).length;
                                    const expanded = open === g.key;
                                    return (
                                        <View key={g.key} style={styles.group}>
                                            <View style={styles.groupHead}>
                                                <Pressable onPress={() => toggleOff(ids, onCount < ids.length)} hitSlop={8} style={[styles.box, onCount > 0 && styles.boxOn]} accessibilityRole="checkbox" accessibilityState={{ checked: onCount === ids.length }} accessibilityLabel={g.label}>
                                                    {onCount > 0 && <Check size={14} color="#FFFFFF" strokeWidth={3} />}
                                                </Pressable>
                                                <Pressable onPress={() => setOpen(expanded ? null : g.key)} style={styles.groupMain}>
                                                    <View style={{ flex: 1 }}>
                                                        <Text style={styles.groupLabel} numberOfLines={1}>{g.label}</Text>
                                                        <Text style={styles.groupSub}>{onCount === ids.length ? ids.length : `${onCount} of ${ids.length}`} · {formatKwacha(sum(g.items.map((p) => Number(byId.get(p.captureId)?.amount ?? 0))))}</Text>
                                                    </View>
                                                    {expanded ? <ChevronDown size={16} color={colors.textMuted} /> : <ChevronRight size={16} color={colors.textMuted} />}
                                                </Pressable>
                                            </View>
                                            {expanded && g.items.map((p) => {
                                                const c = byId.get(p.captureId);
                                                const on = !off.has(p.captureId);
                                                return (
                                                    <Pressable key={p.captureId} onPress={() => toggleOff([p.captureId], !on)} style={styles.item} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                                                        <View style={[styles.boxSmall, on && styles.boxOn]}>{on && <Check size={11} color="#FFFFFF" strokeWidth={3} />}</View>
                                                        <View style={{ flex: 1 }}>
                                                            <Text style={styles.itemWho} numberOfLines={1}>{who(c)}</Text>
                                                            <Text style={styles.itemMeta}>{day(c?.occurred_at)} · {p.source === 'HISTORY' ? 'as you sorted them before' : p.source === 'BUSINESS' ? 'a payment to a business' : `${Math.round(p.confidence * 100)}% sure`}</Text>
                                                        </View>
                                                        <Text style={styles.itemAmount}>{c?.direction === 'IN' ? '+' : '−'}{formatKwacha(Number(c?.amount ?? 0))}</Text>
                                                    </Pressable>
                                                );
                                            })}
                                        </View>
                                    );
                                })}
                            </>
                        )}

                        {people.length > 0 && (
                            <>
                                <View style={[styles.summary, styles.summaryPeople]}>
                                    <Users size={18} color={colors.text} />
                                    <View style={{ flex: 1, gap: 4 }}>
                                        <Text style={styles.summaryTitle}>One tap per person</Text>
                                        <Text style={styles.summarySub}>
                                            {people.reduce((n, g) => n + g.items.length, 0)} transactions with {people.length} people. Tap someone and choose how to treat everything with them, or select several and treat them all the same.
                                        </Text>
                                    </View>
                                </View>
                                <PeopleSection direction="OUT" />
                                <PeopleSection direction="IN" />
                            </>
                        )}

                        {maybeRecorded > 0 && <Text style={styles.note}>{maybeRecorded} may already be in MoneyWise through your wallet, so they’re left for you to check one by one.</Text>}
                        {sure.length === 0 && people.length === 0 && <Text style={styles.empty}>Nothing waiting here.</Text>}
                    </ScrollView></TourTarget>
                    <View style={styles.footer}>
                        {filing && (
                            <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${Math.round((filing.done / Math.max(filing.total, 1)) * 100)}%` }]} /></View>
                        )}
                        <Pressable onPress={file} disabled={toFile === 0 || !!filing} style={({ pressed }) => [styles.fileBtn, (toFile === 0 || !!filing) && { opacity: 0.5 }, pressed && { opacity: 0.85 }]}>
                            <Text style={styles.fileText}>{filing ? `Sorting ${filing.done} of ${filing.total}…` : `Sort ${toFile} transaction${toFile === 1 ? '' : 's'}`}</Text>
                        </Pressable>
                    </View>
                </>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvas },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 8 },
    loadingTitle: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.text, marginTop: 8, textAlign: 'center' },
    loadingSub: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, textAlign: 'center' },
    retry: { marginTop: 12, paddingHorizontal: 22, paddingVertical: 10, borderRadius: radius.pill, backgroundColor: colors.blue },
    retryText: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#FFFFFF' },
    list: { padding: 16, gap: 12, paddingBottom: 32 },
    summary: { flexDirection: 'row', gap: 12, backgroundColor: '#F6FAFF', borderRadius: 14, padding: 14, borderWidth: 1, borderColor: '#DCE8FB' },
    summaryPeople: { backgroundColor: '#F7F7F8', borderColor: '#ECEEF1', marginTop: 8 },
    summaryTitle: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text },
    summarySub: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted, lineHeight: 17 },
    sectionTitle: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text, marginTop: 6 },
    selectBar: { flexDirection: 'row', gap: 18 },
    link: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.blue },
    applyBox: { backgroundColor: '#F6FAFF', borderRadius: 12, padding: 12, gap: 8, borderWidth: 1, borderColor: '#DCE8FB' },
    applyLabel: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.text },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { paddingHorizontal: 13, paddingVertical: 7, borderRadius: 10, backgroundColor: '#F2F4F5', borderWidth: 1, borderColor: '#F2F4F5' },
    chipOn: { backgroundColor: '#F6FAFF', borderColor: colors.blue },
    chipText: { fontFamily: fonts.body, fontSize: 12, color: '#3A3A3A' },
    chipTextOn: { fontFamily: fonts.bodyBold, color: '#00409A' },
    empty: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, textAlign: 'center', marginTop: 20 },
    note: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted, marginTop: 6 },
    group: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: '#ECEEF1', paddingHorizontal: 14 },
    groupHead: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
    groupMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
    groupLabel: { fontFamily: fonts.bodyBold, fontSize: 13.5, color: colors.text },
    groupSub: { fontFamily: fonts.body, fontSize: 11.5, color: colors.textMuted, marginTop: 2 },
    choose: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint },
    kindPill: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999, backgroundColor: '#F6FAFF', borderWidth: 1, borderColor: colors.blue },
    kindPillText: { fontFamily: fonts.bodyBold, fontSize: 11, color: '#00409A' },
    box: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, borderColor: '#C9CED6', alignItems: 'center', justifyContent: 'center' },
    boxSmall: { width: 18, height: 18, borderRadius: 5, borderWidth: 1.5, borderColor: '#C9CED6', alignItems: 'center', justifyContent: 'center' },
    boxOn: { backgroundColor: colors.blue, borderColor: colors.blue },
    item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingLeft: 4, borderTopWidth: 1, borderTopColor: '#F1F2F4' },
    itemRow: { flexDirection: 'row', justifyContent: 'space-between', paddingLeft: 34, paddingTop: 2 },
    itemWho: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.text },
    itemMeta: { fontFamily: fonts.body, fontSize: 11.5, color: colors.textFaint },
    itemAmount: { fontFamily: fonts.bodyMedium, fontSize: 12.5, color: colors.text },
    footer: { padding: 16, paddingBottom: 28, gap: 10, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: '#ECEEF1' },
    progressTrack: { height: 6, borderRadius: 3, backgroundColor: '#EEF0F2', overflow: 'hidden' },
    progressFill: { height: 6, borderRadius: 3, backgroundColor: colors.blue },
    fileBtn: { height: 50, borderRadius: radius.pill, backgroundColor: '#0047B3', alignItems: 'center', justifyContent: 'center' },
    fileText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#FFFFFF' },
});
