import { useMemo, useState } from 'react';
import { View, Text, ScrollView, Pressable, ActivityIndicator, Alert, StyleSheet } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, ChevronRight, Sparkles } from 'lucide-react-native';
import { formatKwacha, momoCaptureService, MOMO_CAPTURE_KINDS } from 'core';
import type { MomoAutoProposal, MomoCapture } from 'core';
import { ScreenHeader } from '../src/components/ScreenHeader';
import { MOMO_CAPTURES_KEY } from '../src/lib/momoCapture';
import { colors, fonts, radius } from '../src/theme/tokens';

const KIND_LABEL = new Map(MOMO_CAPTURE_KINDS.map((k) => [k.key, k.label]));
const who = (c?: MomoCapture) => {
    const name = (c?.counterparty || '').replace(/\+?\d[\d ]{6,}/g, '').trim();
    return name || (c?.direction === 'IN' ? 'Money received' : 'Money sent');
};
const day = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');

/**
 * Auto-categorise: for a long list of waiting transactions. MoneyWise proposes a category for the ones it is sure about
 * (what the person chose before with the same contact, or the categoriser when it is at least 85% sure), grouped by
 * category so the whole list can be checked in a minute. Untick anything wrong; "File" books the rest one by one
 * through the normal confirm. Whatever it wasn't sure about stays waiting, to confirm one by one.
 */
export default function MomoAutoCategorizeScreen() {
    const router = useRouter();
    const qc = useQueryClient();
    const plan = useQuery({ queryKey: ['momo-capture', 'auto-plan'], queryFn: () => momoCaptureService.autoCategorize(), retry: false, staleTime: 0, gcTime: 0 });
    const pending = useQuery({ queryKey: [...MOMO_CAPTURES_KEY, 'PENDING'], queryFn: () => momoCaptureService.list('PENDING') });
    const byId = useMemo(() => new Map((pending.data ?? []).map((c) => [c.id, c])), [pending.data]);

    const [off, setOff] = useState<Set<string>>(new Set());
    const [open, setOpen] = useState<string | null>(null);
    const [filing, setFiling] = useState<{ done: number; total: number; failed: number } | null>(null);

    // Groups by category, biggest first.
    const groups = useMemo(() => {
        const m = new Map<string, { accountId: string; label: string; items: MomoAutoProposal[] }>();
        for (const p of plan.data?.proposals ?? []) {
            if (!byId.has(p.captureId)) continue; // already confirmed elsewhere
            const kindLabel = KIND_LABEL.get(p.kind) ?? '';
            const label = p.kind === 'EXPENSE' || p.kind === 'OTHER_INCOME' ? `${kindLabel} · ${p.accountName}` : kindLabel;
            const g = m.get(p.accountId) ?? { accountId: p.accountId, label, items: [] };
            g.items.push(p);
            m.set(p.accountId, g);
        }
        return [...m.values()].sort((a, b) => b.items.length - a.items.length);
    }, [plan.data, byId]);
    const chosen = groups.flatMap((g) => g.items).filter((p) => !off.has(p.captureId));
    const leftCount = (plan.data?.left.length ?? 0);
    const total = plan.data?.total ?? 0;
    const sum = (items: MomoAutoProposal[]) => items.reduce((s, p) => s + Number(byId.get(p.captureId)?.amount ?? 0), 0);

    const toggle = (ids: string[], on: boolean) => setOff((prev) => {
        const n = new Set(prev);
        ids.forEach((id) => (on ? n.delete(id) : n.add(id)));
        return n;
    });

    const file = async () => {
        if (chosen.length === 0 || filing) return;
        const list = [...chosen];
        let done = 0, failed = 0;
        setFiling({ done, total: list.length, failed });
        // A few at a time, each through the normal confirm (the same booking as tapping it in the prompt).
        for (let i = 0; i < list.length; i += 3) {
            await Promise.all(list.slice(i, i + 3).map(async (p) => {
                try { await momoCaptureService.post(p.captureId, { accountId: p.accountId }); } catch { failed++; }
                done++;
            }));
            setFiling({ done, total: list.length, failed });
        }
        void qc.invalidateQueries({ queryKey: MOMO_CAPTURES_KEY });
        void qc.invalidateQueries({ queryKey: ['cashbook-entries'] });
        const filed = done - failed;
        const rest = leftCount + off.size + failed;
        Alert.alert(
            `${filed} transaction${filed === 1 ? '' : 's'} filed`,
            rest > 0
                ? `${rest} still need${rest === 1 ? 's' : ''} you${failed ? ` (${failed} couldn’t be filed just now)` : ''}. You can confirm ${rest === 1 ? 'it' : 'them'} one by one.`
                : 'All caught up.',
            rest > 0
                ? [{ text: 'Later', style: 'cancel', onPress: () => router.back() }, { text: 'Confirm the rest', onPress: () => router.replace('/momo-captures?queue=1') }]
                : [{ text: 'Done', onPress: () => router.back() }],
        );
        setFiling(null);
    };

    return (
        <View style={styles.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <ScreenHeader title="Auto-categorize" />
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
                    <ScrollView contentContainerStyle={styles.list}>
                        <View style={styles.summary}>
                            <Sparkles size={18} color={colors.blue} />
                            <View style={{ flex: 1, gap: 4 }}>
                                <Text style={styles.summaryTitle}>We’re sure about {groups.reduce((n, g) => n + g.items.length, 0)} of {total}</Text>
                                <Text style={styles.summarySub}>
                                    From what you chose before with the same people, or when MoneyWise is at least 85% sure. Untick anything that looks wrong.
                                    {leftCount > 0 ? ` The other ${leftCount} are left for you to confirm one by one.` : ''}
                                </Text>
                            </View>
                        </View>

                        {groups.length === 0 && <Text style={styles.empty}>Nothing we’re sure enough about. Confirm them one by one instead.</Text>}

                        {groups.map((g) => {
                            const ids = g.items.map((p) => p.captureId);
                            const onCount = ids.filter((id) => !off.has(id)).length;
                            const allOn = onCount === ids.length;
                            const expanded = open === g.accountId;
                            return (
                                <View key={g.accountId} style={styles.group}>
                                    <View style={styles.groupHead}>
                                        <Pressable onPress={() => toggle(ids, !allOn)} hitSlop={8} style={[styles.box, onCount > 0 && styles.boxOn]} accessibilityRole="checkbox" accessibilityState={{ checked: allOn }} accessibilityLabel={g.label}>
                                            {onCount > 0 && <Check size={14} color="#FFFFFF" strokeWidth={3} />}
                                        </Pressable>
                                        <Pressable onPress={() => setOpen(expanded ? null : g.accountId)} style={styles.groupMain}>
                                            <View style={{ flex: 1 }}>
                                                <Text style={styles.groupLabel} numberOfLines={1}>{g.label}</Text>
                                                <Text style={styles.groupSub}>{onCount === ids.length ? ids.length : `${onCount} of ${ids.length}`} transaction{ids.length === 1 ? '' : 's'} · {formatKwacha(sum(g.items))}</Text>
                                            </View>
                                            {expanded ? <ChevronDown size={18} color={colors.textMuted} /> : <ChevronRight size={18} color={colors.textMuted} />}
                                        </Pressable>
                                    </View>
                                    {expanded && g.items.map((p) => {
                                        const c = byId.get(p.captureId);
                                        const on = !off.has(p.captureId);
                                        return (
                                            <Pressable key={p.captureId} onPress={() => toggle([p.captureId], !on)} style={styles.item} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                                                <View style={[styles.boxSmall, on && styles.boxOn]}>{on && <Check size={11} color="#FFFFFF" strokeWidth={3} />}</View>
                                                <View style={{ flex: 1 }}>
                                                    <Text style={styles.itemWho} numberOfLines={1}>{who(c)}</Text>
                                                    <Text style={styles.itemMeta}>{day(c?.occurred_at)} · {p.source === 'HISTORY' ? 'as you filed them before' : `${Math.round(p.confidence * 100)}% sure`}</Text>
                                                </View>
                                                <Text style={styles.itemAmount}>{c?.direction === 'IN' ? '+' : '−'}{formatKwacha(Number(c?.amount ?? 0))}</Text>
                                            </Pressable>
                                        );
                                    })}
                                </View>
                            );
                        })}
                    </ScrollView>
                    <View style={styles.footer}>
                        {filing && (
                            <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${Math.round((filing.done / Math.max(filing.total, 1)) * 100)}%` }]} /></View>
                        )}
                        <Pressable onPress={file} disabled={chosen.length === 0 || !!filing} style={({ pressed }) => [styles.fileBtn, (chosen.length === 0 || !!filing) && { opacity: 0.5 }, pressed && { opacity: 0.85 }]}>
                            {filing
                                ? <Text style={styles.fileText}>Filing {filing.done} of {filing.total}…</Text>
                                : <Text style={styles.fileText}>File {chosen.length} transaction{chosen.length === 1 ? '' : 's'}</Text>}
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
    summaryTitle: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text },
    summarySub: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted, lineHeight: 17 },
    empty: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, textAlign: 'center', marginTop: 20 },
    group: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: '#ECEEF1', paddingHorizontal: 14 },
    groupHead: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 },
    groupMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
    groupLabel: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    groupSub: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted, marginTop: 2 },
    box: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, borderColor: '#C9CED6', alignItems: 'center', justifyContent: 'center' },
    boxSmall: { width: 18, height: 18, borderRadius: 5, borderWidth: 1.5, borderColor: '#C9CED6', alignItems: 'center', justifyContent: 'center' },
    boxOn: { backgroundColor: colors.blue, borderColor: colors.blue },
    item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingLeft: 4, borderTopWidth: 1, borderTopColor: '#F1F2F4' },
    itemWho: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.text },
    itemMeta: { fontFamily: fonts.body, fontSize: 11, color: colors.textFaint, marginTop: 1 },
    itemAmount: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.text },
    footer: { padding: 16, paddingBottom: 28, gap: 10, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: '#ECEEF1' },
    progressTrack: { height: 6, borderRadius: 3, backgroundColor: '#EEF0F2', overflow: 'hidden' },
    progressFill: { height: 6, borderRadius: 3, backgroundColor: colors.blue },
    fileBtn: { height: 50, borderRadius: radius.pill, backgroundColor: '#0047B3', alignItems: 'center', justifyContent: 'center' },
    fileText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#FFFFFF' },
});
