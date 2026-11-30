import { useEffect, useMemo, useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, ActivityIndicator, Alert, Switch } from 'react-native';
import { Stack, router } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, CheckCircle2, Circle, Scale } from 'lucide-react-native';
import { momoCaptureService, formatKwacha } from 'core';
import type { MomoMisfiledAccount, MomoMisfiledEntry, MomoMisfiledFix } from 'core';
import { ScreenHeader } from '../src/components/ScreenHeader';
import { MOMO_CAPTURES_KEY } from '../src/lib/momoCapture';
import { colors, fonts, radius } from '../src/theme/tokens';

const MISFILED_KEY = ['momo-capture', 'misfiled'];
const PROVIDER_NAME: Record<string, string> = { MTN: 'MTN', AIRTEL: 'Airtel', ZAMTEL: 'Zamtel', OTHER: 'mobile money' };
const when = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/**
 * Fix an account a capture made by mistake: a made-up "Mobile Money" (each transaction goes to the account it really
 * went through), or a duplicate of the person's own account (keep one; the other's transactions move into it).
 * A transaction recorded in both is set aside rather than counted twice, and before anything moves the person sees
 * the balances it leaves: a provider account ends at the balance in their latest message from that provider.
 */
export default function MomoMisfiledScreen() {
    const qc = useQueryClient();
    const q = useQuery({ queryKey: MISFILED_KEY, queryFn: () => momoCaptureService.misfiled(), retry: false });
    const item: MomoMisfiledAccount | undefined = q.data?.[0];
    const [choice, setChoice] = useState<Record<string, string>>({});
    const [keepId, setKeepId] = useState<string | null>(null);
    const [aside, setAside] = useState<Set<string>>(new Set());

    // Start from the suggestions, once per account: likely account per transaction, the account to keep, and every
    // transaction already recorded elsewhere set aside.
    useEffect(() => {
        if (!item) return;
        const init: Record<string, string> = {};
        if (item.kind === 'MADE_UP') for (const e of item.entries) if (e.suggestedWalletId) init[e.id] = e.suggestedWalletId;
        setChoice(init);
        setKeepId(item.kind === 'DUPLICATE' ? item.suggestedKeepId : null);
        setAside(new Set(item.entries.filter((e) => e.twin).map((e) => e.id)));
    }, [item?.wallet.id]); // eslint-disable-line react-hooks/exhaustive-deps

    // What moves: in a duplicate, everything in the account that isn't kept.
    const moving: MomoMisfiledEntry[] = useMemo(() => {
        if (!item) return [];
        if (item.kind === 'MADE_UP') return item.entries;
        return item.entries.filter((e) => e.walletId !== keepId);
    }, [item, keepId]);
    // Set aside only applies where the twin is in the account it goes to.
    const destOf = (e: MomoMisfiledEntry) => (item?.kind === 'MADE_UP' ? choice[e.id] : keepId);
    const asideNow = moving.filter((e) => aside.has(e.id) && e.twin && e.twin.walletId === destOf(e)).map((e) => e.id);

    const fix: MomoMisfiledFix | null = !item ? null : item.kind === 'MADE_UP'
        ? { walletId: item.wallet.id, moves: item.entries.filter((e) => choice[e.id]).map((e) => ({ entryId: e.id, toWalletId: choice[e.id] })), setAside: asideNow }
        : { walletId: item.wallet.id, keepId: keepId ?? undefined, setAside: asideNow };
    const ready = !!item && (item.kind === 'DUPLICATE' ? !!keepId : item.entries.every((e) => !!choice[e.id]));

    const refreshAll = () => {
        void qc.invalidateQueries({ queryKey: MISFILED_KEY });
        void qc.invalidateQueries({ queryKey: ['cashbook-entries'] });
        void qc.invalidateQueries({ queryKey: MOMO_CAPTURES_KEY });
        void qc.invalidateQueries({ queryKey: ['external-wallets'] });
    };
    const apply = useMutation({
        mutationFn: () => momoCaptureService.fixMisfiled(fix!),
        onSuccess: (r) => {
            refreshAll();
            const parts = [`${r.moved} moved`, r.setAside ? `${r.setAside} set aside (recorded twice)` : null].filter(Boolean).join(', ');
            Alert.alert('All fixed', `${parts}.${r.removed ? ` "${r.preview.removed.name}" is gone.` : ''}`);
            router.back();
        },
        onError: (e: Error) => Alert.alert('Could not fix it', e.message),
    });
    // Show exactly what will change, from the server's own plan, before anything moves.
    const review = useMutation({
        mutationFn: () => momoCaptureService.previewMisfiledFix(fix!),
        onSuccess: ({ preview }) => {
            const lines = preview.balances.map((b) => `${b.name}: ${formatKwacha(b.before)} → ${formatKwacha(b.after)}${b.basis === 'PHONE' && b.asOf ? `\n  (your latest message, ${when(b.asOf)})` : ''}`).join('\n');
            const extra = [
                `${preview.moving} transaction${preview.moving === 1 ? '' : 's'} will move.`,
                preview.settingAside ? `${preview.settingAside} recorded twice will be set aside, not counted again.` : null,
                `"${preview.removed.name}" will be removed.`,
            ].filter(Boolean).join('\n');
            Alert.alert('Check your balances', `${lines}\n\n${extra}`, [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Fix it', onPress: () => apply.mutate() },
            ]);
        },
        onError: (e: Error) => Alert.alert('Could not check it', e.message),
    });
    const busy = review.isPending || apply.isPending;
    const toggleAside = (id: string) => setAside((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

    return (
        <View style={styles.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <ScreenHeader title={item ? `Fix “${item.wallet.name}”` : 'Fix accounts'} />
            {q.isLoading ? <ActivityIndicator style={{ marginTop: 40 }} color={colors.blue} /> : !item ? (
                <Text style={styles.empty}>Nothing to fix. All your transactions are in the right accounts.</Text>
            ) : (
                <ScrollView contentContainerStyle={styles.body}>
                    {item.kind === 'MADE_UP' ? (
                        <Text style={styles.lead}>
                            MoneyWise put {item.entries.length === 1 ? 'a transaction' : `${item.entries.length} transactions`} into “{item.wallet.name}”, an account it created by mistake because it couldn’t tell which provider the message came from.
                            {' '}Choose the account each one really went through. Nothing changes until you approve.
                        </Text>
                    ) : (
                        <>
                            <Text style={styles.lead}>
                                You have two {PROVIDER_NAME[item.provider]} accounts. MoneyWise made “{item.wallet.name}” by mistake instead of using yours.
                                {' '}Keep one: the other’s transactions move into it, and its balance is set to your latest {PROVIDER_NAME[item.provider]} message. Nothing changes until you approve.
                            </Text>
                            <Text style={styles.section}>Which one do you want to keep?</Text>
                            {item.accounts.map((a) => (
                                <Pressable key={a.id} onPress={() => setKeepId(a.id)} style={[styles.keep, keepId === a.id && styles.keepOn]}>
                                    {keepId === a.id ? <CheckCircle2 size={20} color={colors.blue} /> : <Circle size={20} color={colors.textFaint} />}
                                    <View style={{ flex: 1 }}>
                                        <Text style={styles.desc}>{a.name}</Text>
                                        <Text style={styles.meta}>{a.transactions} transaction{a.transactions === 1 ? '' : 's'}{a.madeByCapture ? ' · made by MoneyWise' : ' · yours'}</Text>
                                    </View>
                                    <Text style={styles.amount}>{formatKwacha(a.balance)}</Text>
                                </Pressable>
                            ))}
                            {moving.length > 0 && <Text style={styles.section}>Moving into {item.accounts.find((a) => a.id === keepId)?.name}</Text>}
                        </>
                    )}

                    {moving.map((e) => {
                        const dest = destOf(e);
                        const twinHere = !!e.twin && e.twin.walletId === dest;
                        return (
                            <View key={e.id} style={[styles.card, e.adjustment && { opacity: 0.6 }]}>
                                <View style={styles.top}>
                                    <View style={[styles.icon, { backgroundColor: e.adjustment ? '#FFF7E6' : e.direction === 'IN' ? '#E7FBF2' : '#FEF2F2' }]}>
                                        {e.adjustment ? <Scale size={16} color={colors.warn} /> : e.direction === 'IN' ? <ArrowDownLeft size={16} color={colors.positiveInk} /> : <ArrowUpRight size={16} color={colors.danger} />}
                                    </View>
                                    <View style={{ flex: 1 }}>
                                        <Text style={styles.desc} numberOfLines={2}>{e.adjustment ? 'Balance correction' : e.description || (e.direction === 'IN' ? 'Money received' : 'Money sent')}</Text>
                                        <Text style={styles.meta}>
                                            {e.date}
                                            {e.adjustment ? ' · replaced by your latest balance' : e.suggestedWhy && choice[e.id] === e.suggestedWalletId ? ` · ${e.suggestedWhy}` : ''}
                                        </Text>
                                    </View>
                                    <Text style={styles.amount}>{e.direction === 'IN' ? '+' : '−'}{formatKwacha(e.amount)}</Text>
                                </View>
                                {item.kind === 'MADE_UP' && (
                                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                                        {item.wallets.map((w) => (
                                            <Pressable key={w.id} onPress={() => setChoice((c) => ({ ...c, [e.id]: w.id }))} style={[styles.chip, choice[e.id] === w.id && styles.chipOn]}>
                                                <Text style={[styles.chipText, choice[e.id] === w.id && styles.chipTextOn]}>{w.name}</Text>
                                            </Pressable>
                                        ))}
                                    </ScrollView>
                                )}
                                {twinHere && (
                                    <View style={styles.twin}>
                                        <View style={{ flex: 1 }}>
                                            <Text style={styles.twinTitle}>Already recorded in {e.twin!.walletName}</Text>
                                            <Text style={styles.meta}>{aside.has(e.id) ? 'Set aside, so it isn’t counted twice.' : 'It will be counted twice.'}</Text>
                                        </View>
                                        <Switch value={aside.has(e.id)} onValueChange={() => toggleAside(e.id)} trackColor={{ true: colors.blue }} />
                                    </View>
                                )}
                            </View>
                        );
                    })}

                    <Pressable onPress={() => review.mutate()} disabled={!ready || busy} style={({ pressed }) => [styles.button, (!ready || busy) && { opacity: 0.45 }, pressed && { opacity: 0.85 }]}>
                        {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.buttonText}>{ready ? 'Check the balances' : 'Choose an account for each'}</Text>}
                    </Pressable>
                </ScrollView>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvas },
    body: { padding: 20, gap: 12, paddingBottom: 48 },
    lead: { fontFamily: fonts.body, fontSize: 14, color: colors.textMuted, lineHeight: 20 },
    section: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text, marginTop: 6 },
    empty: { fontFamily: fonts.body, fontSize: 14, color: colors.textFaint, textAlign: 'center', marginTop: 40, paddingHorizontal: 20 },
    keep: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: 14 },
    keepOn: { borderColor: colors.blue, backgroundColor: '#F6FAFF' },
    card: { backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: 14, gap: 10 },
    top: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    icon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
    desc: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    meta: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint, marginTop: 2 },
    amount: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    chips: { gap: 8 },
    chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12, backgroundColor: '#F6F8F8' },
    chipOn: { backgroundColor: '#F6FAFF', borderWidth: 1, borderColor: colors.blue },
    chipText: { fontFamily: fonts.body, fontSize: 13, color: '#585858' },
    chipTextOn: { fontFamily: fonts.bodyBold, color: '#00409A' },
    twin: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#FFF7E6', borderRadius: radius.sm, padding: 10 },
    twinTitle: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.warn },
    button: { marginTop: 8, height: 50, borderRadius: radius.pill, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
    buttonText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#FFFFFF' },
});
