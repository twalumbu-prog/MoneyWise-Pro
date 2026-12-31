import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2 } from 'lucide-react-native';
import { accountService, type MomoCapture } from 'core';
import { MomoReviewForm } from '../../src/components/momo/MomoReviewForm';
import { StepHeader } from '../../src/components/payments/StepHeader';
import { useGoBack } from '../../src/hooks/useGoBack';
import { tour } from '../../src/lib/tour';
import { hapticSuccess } from '../../src/lib/haptics';
import { colors, fonts, radius, textQuiet, type } from '../../src/theme/tokens';

/**
 * Sorting a payment, with a made-up one: the real page's form, for someone nothing has arrived for yet. Nothing here is
 * saved or sent; the page says so the whole time.
 */
export default function PracticeScreen() {
    const insets = useSafeAreaInsets();
    const goBack = useGoBack('/(tabs)');
    const [done, setDone] = useState(false);
    const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => accountService.getAll() });
    const food = accounts.data?.find((a) => a.is_active && a.type === 'EXPENSE' && /grocer/i.test(a.name)) ?? accounts.data?.find((a) => a.is_active && a.type === 'EXPENSE' && /food/i.test(a.name));
    const example = useMemo(() => ({
        id: 'practice', source: 'SMS', provider: 'AIRTEL', sender: null, raw_text: '', direction: 'OUT', amount: 150, fee: null, balance_after: null,
        counterparty: 'CORNER SHOP', provider_reference: null, occurred_at: new Date().toISOString(), status: 'PENDING', cashbook_entry_id: null, matched_entry_id: null,
        external_wallet_id: 'practice', wallet_id: null, suggested_account_id: food?.id ?? null, ranked_account_ids: food ? [food.id] : [],
    } as unknown as MomoCapture), [food]);
    const sorted = () => { hapticSuccess(); setDone(true); tour.did('practised'); };

    return (
        <View style={s.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <StepHeader title="Try an example" onBack={goBack} />
            {done ? (
                <View style={s.done}>
                    <CheckCircle2 size={48} color={colors.positiveInk} />
                    <Text style={s.title}>That’s all sorting is</Text>
                    <Text style={s.body}>When a real payment comes in, it waits on Home and shows a red triangle on its account. Say what it was for, and next time we’ll suggest it for you.</Text>
                    <Pressable onPress={goBack} style={({ pressed }) => [s.btn, pressed && { opacity: 0.85 }]} accessibilityRole="button"><Text style={s.btnText}>Back to MoneyWise</Text></Pressable>
                </View>
            ) : (
                <>
                    <View style={s.tag}><Text style={s.tagText}>Example. Nothing is saved.</Text></View>
                    {!accounts.isPending && <MomoReviewForm practice capture={example} layout="page" busy={false} primaryLabel="Done" onConfirm={sorted} footerInset={Math.max(insets.bottom, 12)} />}
                </>
            )}
        </View>
    );
}

const s = StyleSheet.create({
    root: { flex: 1, backgroundColor: '#FFFFFF' },
    tag: { alignSelf: 'center', backgroundColor: '#FFF6EC', borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 6, marginBottom: 6 },
    tagText: { fontFamily: fonts.bodyBold, fontSize: type.caption, color: '#92400E' },
    done: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 36, paddingBottom: 80 },
    title: { fontFamily: fonts.bodyBold, fontSize: 20, color: colors.text, marginTop: 6 },
    body: { fontFamily: fonts.body, fontSize: type.title, lineHeight: 21, color: textQuiet, textAlign: 'center' },
    btn: { marginTop: 12, minHeight: 48, paddingHorizontal: 28, borderRadius: radius.pill, backgroundColor: colors.blue, justifyContent: 'center' },
    btnText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#FFFFFF' },
});
