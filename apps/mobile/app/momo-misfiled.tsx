import { useEffect, useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, ActivityIndicator, Alert } from 'react-native';
import { Stack, router } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react-native';
import { momoCaptureService, formatKwacha } from 'core';
import type { MomoMisfiledAccount } from 'core';
import { ScreenHeader } from '../src/components/ScreenHeader';
import { MOMO_CAPTURES_KEY } from '../src/lib/momoCapture';
import { colors, fonts, radius } from '../src/theme/tokens';

const MISFILED_KEY = ['momo-capture', 'misfiled'];

/**
 * Fix a made-up "Mobile Money" account. Before the app could always tell which provider a message came from, it booked
 * those into an account it created, called "Mobile Money". Zambia's mobile money is MTN, Airtel or Zamtel, so each
 * entry belongs in one of the person's real accounts. The likely one is already picked (from the message itself); the
 * person checks, changes any, and approves. Only then is anything moved, and the empty account is removed.
 */
export default function MomoMisfiledScreen() {
    const qc = useQueryClient();
    const q = useQuery({ queryKey: MISFILED_KEY, queryFn: () => momoCaptureService.misfiled(), retry: false });
    const account: MomoMisfiledAccount | undefined = q.data?.[0];
    const [choice, setChoice] = useState<Record<string, string>>({});

    // Start from the suggestions, once per account.
    useEffect(() => {
        if (!account) return;
        const init: Record<string, string> = {};
        for (const e of account.entries) if (e.suggestedWalletId) init[e.id] = e.suggestedWalletId;
        setChoice(init);
    }, [account?.wallet.id]); // eslint-disable-line react-hooks/exhaustive-deps

    const fix = useMutation({
        mutationFn: () => momoCaptureService.fixMisfiled(account!.wallet.id, account!.entries.map((e) => ({ entryId: e.id, toWalletId: choice[e.id] }))),
        onSuccess: (r) => {
            void qc.invalidateQueries({ queryKey: MISFILED_KEY });
            void qc.invalidateQueries({ queryKey: ['cashbook-entries'] });
            void qc.invalidateQueries({ queryKey: MOMO_CAPTURES_KEY });
            void qc.invalidateQueries({ queryKey: ['external-wallets'] });
            Alert.alert('All fixed', `${r.moved} transaction${r.moved === 1 ? '' : 's'} moved${r.removed ? `, and the "${account?.wallet.name ?? ''}" account is gone` : ''}.`);
            router.back();
        },
        onError: (e: Error) => Alert.alert('Could not move them', e.message),
    });

    const allChosen = !!account && account.entries.every((e) => !!choice[e.id]);
    const nameOf = (id: string) => account?.wallets.find((w) => w.id === id)?.name ?? '';
    const approve = () => {
        if (!account || !allChosen) return;
        // Say exactly what will change before anything moves.
        const totals = new Map<string, number>();
        for (const e of account.entries) totals.set(choice[e.id], (totals.get(choice[e.id]) ?? 0) + (e.direction === 'IN' ? e.amount : -e.amount));
        const lines = [...totals].map(([id, net]) => `${nameOf(id)}: ${net >= 0 ? '+' : '−'}${formatKwacha(Math.abs(net))}`).join('\n');
        Alert.alert('Move these transactions?', `Your balances will change by:\n${lines}\n\nThe "${account.wallet.name}" account will then be removed.`, [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Move them', onPress: () => fix.mutate() },
        ]);
    };

    return (
        <View style={styles.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <ScreenHeader title={account ? `Fix “${account.wallet.name}”` : 'Fix accounts'} />
            {q.isLoading ? <ActivityIndicator style={{ marginTop: 40 }} color={colors.blue} /> : !account ? (
                <Text style={styles.empty}>Nothing to fix. All your transactions are in the right accounts.</Text>
            ) : (
                <ScrollView contentContainerStyle={styles.body}>
                    <Text style={styles.lead}>
                        MoneyWise put {account.entries.length === 1 ? 'a transaction' : `${account.entries.length} transactions`} into “{account.wallet.name}”, an account it created by mistake instead of using yours.
                        {' '}Choose the account each one really went through. Nothing changes until you tap Move.
                    </Text>
                    {account.entries.map((e) => (
                        <View key={e.id} style={styles.card}>
                            <View style={styles.top}>
                                <View style={[styles.icon, { backgroundColor: e.direction === 'IN' ? '#E7FBF2' : '#FEF2F2' }]}>
                                    {e.direction === 'IN' ? <ArrowDownLeft size={16} color={colors.positiveInk} /> : <ArrowUpRight size={16} color={colors.danger} />}
                                </View>
                                <View style={{ flex: 1 }}>
                                    <Text style={styles.desc} numberOfLines={2}>{e.description || (e.direction === 'IN' ? 'Money received' : 'Money sent')}</Text>
                                    <Text style={styles.meta}>{e.date}{e.suggestedWhy && choice[e.id] === e.suggestedWalletId ? ` · ${e.suggestedWhy}` : ''}</Text>
                                </View>
                                <Text style={styles.amount}>{e.direction === 'IN' ? '+' : '−'}{formatKwacha(e.amount)}</Text>
                            </View>
                            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                                {account.wallets.map((w) => (
                                    <Pressable key={w.id} onPress={() => setChoice((c) => ({ ...c, [e.id]: w.id }))} style={[styles.chip, choice[e.id] === w.id && styles.chipOn]}>
                                        <Text style={[styles.chipText, choice[e.id] === w.id && styles.chipTextOn]}>{w.name}</Text>
                                    </Pressable>
                                ))}
                            </ScrollView>
                        </View>
                    ))}
                    <Pressable onPress={approve} disabled={!allChosen || fix.isPending} style={({ pressed }) => [styles.button, (!allChosen || fix.isPending) && { opacity: 0.45 }, pressed && { opacity: 0.85 }]}>
                        {fix.isPending ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.buttonText}>{allChosen ? 'Move them' : 'Choose an account for each'}</Text>}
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
    empty: { fontFamily: fonts.body, fontSize: 14, color: colors.textFaint, textAlign: 'center', marginTop: 40, paddingHorizontal: 20 },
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
    button: { marginTop: 8, height: 50, borderRadius: radius.pill, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
    buttonText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#FFFFFF' },
});
