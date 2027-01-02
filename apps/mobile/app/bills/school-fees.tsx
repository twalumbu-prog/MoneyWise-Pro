import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack } from 'expo-router';
import { useQueries, useQuery } from '@tanstack/react-query';
import { formatKwacha, schoolFeesService } from 'core';
import type { FeeChild, FeeChildCart, FeeQuote, FeeStarted } from 'core';
import { SERVICE_ART } from '../../src/components/icons/serviceArt';
import { FeesBasket } from '../../src/components/payments/FeesBasket';
import type { Basket } from '../../src/components/payments/FeesBasket';
import { FeesChildren } from '../../src/components/payments/FeesChildren';
import { FeesPhone } from '../../src/components/payments/FeesPhone';
import { FeesResult } from '../../src/components/payments/FeesResult';
import type { FeesOutcome } from '../../src/components/payments/FeesResult';
import { FeesReview, payerValid } from '../../src/components/payments/FeesReview';
import { FeesServices } from '../../src/components/payments/FeesServices';
import { ChildTabs, F, FeesAlert, FeesFooter, fs } from '../../src/components/payments/feesUi';
import { PrimaryButton } from '../../src/components/payments/PrimaryButton';
import { StepHeader } from '../../src/components/payments/StepHeader';
import { useAuth } from '../../src/context/AuthContext';
import { useGoBack } from '../../src/hooks/useGoBack';
import { hapticSuccess, hapticTick } from '../../src/lib/haptics';
import { colors, fonts } from '../../src/theme/tokens';

type Step = 'children' | 'basket' | 'services' | 'review' | 'waiting' | 'done';

const newKey = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
const money = (n: number) => formatKwacha(n);
const POLL_MS = 4000;
const GIVE_UP_MS = 4 * 60_000;

/** Paying a child's school fees (Master-Fees): pick a child, choose what to pay for (owed fees, extra services, discounts), then a mobile-money prompt. */
export default function SchoolFeesScreen() {
    const insets = useSafeAreaInsets();
    const goBack = useGoBack();
    const { organizationId } = useAuth();

    const status = useQuery({ queryKey: ['school-fees', 'status', organizationId], queryFn: () => schoolFeesService.status(), retry: false });
    const phone = status.data?.phone ?? null;
    const ready = !!status.data?.available && !!phone;
    const kids = useQuery({ queryKey: ['school-fees', 'children', organizationId, phone], queryFn: () => schoolFeesService.children(), enabled: ready, retry: false });
    const [editingPhone, setEditingPhone] = useState(false);

    const [step, setStep] = useState<Step>('children');
    // Children at one school can be paid for together: each has their own basket, one payment covers them all.
    const [picked, setPicked] = useState<string[]>([]);
    const [baskets, setBaskets] = useState<Record<string, Basket>>({});
    const [active, setActive] = useState<string | null>(null);
    const [payer, setPayer] = useState('');
    const [quote, setQuote] = useState<FeeQuote | null>(null);
    const [quoting, setQuoting] = useState(false);
    const [quoteError, setQuoteError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [started, setStarted] = useState<FeeStarted | null>(null);
    const [outcome, setOutcome] = useState<FeesOutcome | null>(null);
    const [focus, setFocus] = useState<string | null>(null);
    const key = useRef({ sig: '', value: newKey() });

    const pickedKids = picked.map((id) => kids.data?.children.find((c) => c.student_id === id)).filter(Boolean) as FeeChild[];
    const catalogs = useQueries({
        queries: pickedKids.map((c) => ({
            queryKey: ['school-fees', 'catalog', organizationId, c.student_id], queryFn: () => schoolFeesService.catalog(c.student_id),
            enabled: step !== 'children', retry: false,
        })),
    });
    const activeIdx = Math.max(0, pickedKids.findIndex((c) => c.student_id === active));
    const child: FeeChild | null = pickedKids[activeIdx] ?? null;
    const catalog = catalogs[activeIdx];
    const emptyBasket: Basket = { lines: {}, extras: {}, discounts: [], termIdx: 0 };
    const basket = (child && baskets[child.student_id]) || emptyBasket;
    const setBasket = (b: Basket) => { if (child) setBaskets((p) => ({ ...p, [child.student_id]: b })); };
    const maxTotal = kids.data?.maxTotal ?? 9900;
    const school = pickedKids[0]?.school ?? null;

    // Only children who have something in their basket are part of the payment.
    const carts: FeeChildCart[] = pickedKids.flatMap((c, i) => {
        const b = baskets[c.student_id];
        if (!b) return [];
        const t = catalogs[i]?.data?.terms[b.termIdx];
        const cart = {
            lines: Object.entries(b.lines).map(([id, amount]) => ({ id, amount })),
            extras: Object.entries(b.extras).filter(([, q]) => q > 0).map(([fee_item_id, quantity]) => ({ fee_item_id, quantity })),
            discountIds: b.discounts, term: t?.term, year: t?.year,
        };
        return cart.lines.length || cart.extras.length ? [{ studentId: c.student_id, cart }] : [];
    });
    const cartKey = JSON.stringify(carts);
    const empty = carts.length === 0;
    const catalogsReady = catalogs.length > 0 && catalogs.every((q) => !!q.data);

    // What the school would receive and what the parent would pay, kept up to date as the basket changes.
    useEffect(() => {
        if (!child || (step !== 'basket' && step !== 'services' && step !== 'review') || !catalogsReady) return;
        if (empty) { setQuote(null); setQuoteError(null); setQuoting(false); return; }
        let live = true;
        setQuoting(true);
        const t = setTimeout(async () => {
            try { const q = await schoolFeesService.quoteMany(carts); if (live) { setQuote(q); setQuoteError(null); } }
            catch (e: any) { if (live) { setQuote(null); setQuoteError(e?.message || 'Couldn’t work out the fees. Please try again.'); } }
            finally { if (live) setQuoting(false); }
        }, 350);
        return () => { live = false; clearTimeout(t); };
    }, [cartKey, child?.student_id, step, catalogsReady]); // eslint-disable-line react-hooks/exhaustive-deps

    // Tick or untick a child. One payment covers one school, so ticking a child at another school starts again there.
    const toggle = (c: FeeChild) => {
        hapticTick();
        setPicked((p) => (p.includes(c.student_id) ? p.filter((id) => id !== c.student_id) : school && school.id !== c.school.id ? [c.student_id] : [...p, c.student_id]));
    };
    const openServices = (serviceId?: string) => { setFocus(serviceId ?? null); setStep('services'); };
    const goServices = () => {
        hapticTick();
        setQuote(null); setQuoteError(null); setError(null);
        // Each child starts with everything the school is asking for ticked; a child already set up keeps their basket.
        setBaskets((p) => Object.fromEntries(pickedKids.map((c) => [c.student_id, p[c.student_id] ?? { lines: Object.fromEntries(c.items.map((l) => [l.id, l.balance])), extras: {}, discounts: [], termIdx: 0 }])));
        setActive(picked[0] ?? null);
        setStep('basket');
    };

    const pay = async () => {
        if (!carts.length || !quote || !payerValid(payer)) return;
        // One key per exact payment: a retry after a timeout reuses it and can't start a second prompt.
        const sig = `${cartKey}|${payer.replace(/\D/g, '')}`;
        if (key.current.sig !== sig) key.current = { sig, value: newKey() };
        setBusy(true); setError(null);
        try {
            const s = await schoolFeesService.payMany({ students: carts, payerPhone: payer, idempotencyKey: key.current.value });
            setStarted(s); setStep('waiting');
        } catch (e: any) { setError(e?.message || 'The payment couldn’t be started. Please try again.'); }
        finally { setBusy(false); }
    };

    // Ask Master-Fees how the payment stands until it settles.
    useEffect(() => {
        if (step !== 'waiting' || !started) return;
        let live = true;
        const until = Date.now() + GIVE_UP_MS;
        const tick = async () => {
            try {
                const r = await schoolFeesService.paymentStatus(started.reference);
                if (!live) return;
                if (r.status === 'successful') { hapticSuccess(); setOutcome({ kind: 'paid' }); setStep('done'); void kids.refetch(); return; }
                if (r.status === 'failed') { setOutcome({ kind: 'failed', message: r.message }); setStep('done'); return; }
            } catch { /* try again on the next beat */ }
            if (live && Date.now() < until) timer = setTimeout(tick, POLL_MS);
            else if (live) { setOutcome({ kind: 'unknown' }); setStep('done'); }
        };
        let timer = setTimeout(tick, POLL_MS);
        return () => { live = false; clearTimeout(timer); };
    }, [step, started]); // eslint-disable-line react-hooks/exhaustive-deps

    const back = () => {
        if (step === 'services') { setStep('basket'); return; }
        if (step === 'basket') { setStep('children'); return; }
        if (step === 'review') { setStep('basket'); return; }
        goBack();
    };
    const overLimit = !!quote && quote.total > maxTotal;
    const title = step === 'services' ? 'Add a service' : step === 'review' ? 'Review and pay' : 'School fees';
    const names = pickedKids.filter((c) => carts.some((x) => x.studentId === c.student_id)).map((c) => c.name).join(', ');
    // The last payment is over and took nothing, so paying again must be a new payment.
    const retry = () => { key.current = { sig: '', value: newKey() }; setStarted(null); setOutcome(null); setError(null); setStep('review'); };

    return (
        <View style={styles.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <StepHeader title={title} onBack={back} close={step === 'children' || step === 'done'} />

            {status.isLoading ? <ActivityIndicator style={{ marginTop: 60 }} color={colors.textFaint} />
                : status.isError && (status.error as any)?.status === 404 ? <Empty title="School fees are coming soon" body="They are not switched on yet." />
                : status.isError ? <Empty title="Couldn’t load school fees" body="Check your connection and try again." action="Try again" onPress={() => { void status.refetch(); }} />
                : !status.data?.available ? <Empty title="School fees are coming soon" body="They are not switched on yet." />
                : !phone || editingPhone ? <FeesPhone initial={phone} onCancel={phone ? () => setEditingPhone(false) : undefined} onDone={() => { setEditingPhone(false); void status.refetch(); }} />
                : step === 'children' ? (
                    <FeesChildren
                        children={kids.data?.children ?? []} loading={kids.isLoading} error={kids.isError ? (kids.error as Error)?.message || 'Couldn’t load your children.' : null}
                        picked={picked} onToggle={toggle} phone={phone} onChangePhone={() => setEditingPhone(true)} onContinue={goServices} inset={insets.bottom}
                    />
                ) : (step === 'basket' || step === 'services') && child ? (
                    <View style={{ flex: 1 }}>
                        <ChildTabs kids={pickedKids} active={child.student_id} onPick={(id) => { setFocus(null); setActive(id); }} />
                        {!catalog || catalog.isLoading ? <ActivityIndicator style={{ marginTop: 60 }} color={colors.textFaint} />
                            : catalog.isError || !catalog.data ? <Empty title="Couldn’t load this child" body={(catalog.error as Error)?.message || 'Check your connection and try again.'} action="Try again" onPress={() => { void catalog.refetch(); }} />
                            : step === 'services' ? (
                                <FeesServices key={child.student_id} focus={focus} catalog={catalog.data} basket={basket} setBasket={setBasket} onDone={() => setStep('basket')} bottomInset={insets.bottom} />
                            ) : (
                                <>
                                    <ScrollView contentContainerStyle={fs.page} keyboardShouldPersistTaps="handled">
                                        <View style={{ gap: 2 }}>
                                            <Text style={fs.pageTitle}>{child.name}</Text>
                                            <Text style={fs.quiet}>{[child.grade, child.school.name].filter(Boolean).join(' · ')}</Text>
                                        </View>
                                        <FeesBasket key={child.student_id} catalog={catalog.data} basket={basket} setBasket={setBasket} quote={quote} error={quoteError} onAdd={openServices} />
                                    </ScrollView>
                                    <FeesFooter inset={insets.bottom}>
                                        {overLimit && <FeesAlert>{`One payment can be up to ${money(maxTotal)}. Take something off, or pay part of it.`}</FeesAlert>}
                                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
                                            <View style={{ flex: 1, opacity: quoting && !empty ? 0.5 : 1 }}>
                                                <Text style={fs.small}>{pickedKids.length > 1 ? `Total for ${pickedKids.length} children` : 'Total'}</Text>
                                                <Text style={styles.total} numberOfLines={1} adjustsFontSizeToFit>{money(quote && !empty ? quote.total : 0)}</Text>
                                                {!!quote && !empty && <Text style={fs.small}>{quote.discount_total > 0 ? `${money(quote.discount_total)} off, ` : ''}{money(quote.serviceFee)} service fee</Text>}
                                            </View>
                                            <View style={{ width: 160 }}><PrimaryButton label="Review" disabled={empty || !quote || quoting || !!quoteError || overLimit} busy={quoting && !quote && !empty} onPress={() => { setError(null); setStep('review'); }} /></View>
                                        </View>
                                    </FeesFooter>
                                </>
                            )}
                    </View>
                ) : step === 'review' && carts.length && quote && school ? (
                    <FeesReview quote={quote} school={school} terms={Object.fromEntries(carts.map((x) => [x.studentId, x.cart.term ? `Term ${x.cart.term} ${x.cart.year}` : '']))} linkedPhone={phone} payer={payer} setPayer={(v) => { setPayer(v); setError(null); }} error={error || (overLimit ? `One payment can be up to ${money(maxTotal)}.` : null)} busy={busy} blocked={overLimit || quoting} onPay={pay} inset={insets.bottom} />
                ) : step === 'waiting' && started ? (
                    <FeesResult kind="waiting" body="Enter your mobile money PIN to approve. This page updates by itself." facts={[['Amount', money(started.total)], ['Prompt sent to', payer]]} inset={insets.bottom} onDone={goBack} />
                ) : step === 'done' && outcome ? (
                    <FeesResult
                        kind={outcome.kind}
                        body={outcome.kind === 'paid' ? `${school?.name ?? 'The school'} has your payment and its records are up to date.`
                            : outcome.kind === 'unknown' ? 'We haven’t heard back yet. If you approved the prompt, the school will show the payment shortly. Please check before paying again.'
                            : outcome.message || 'You have not been charged.'}
                        facts={([['Amount', started ? money(started.total) : ''], ['For', names], ['Reference', started?.reference ?? '']] as [string, string][]).filter(([, v]) => !!v)}
                        inset={insets.bottom} onDone={goBack} onRetry={outcome.kind === 'failed' ? retry : undefined}
                    />
                ) : null}
        </View>
    );
}

function Empty({ title, body, action, onPress }: { title: string; body: string; action?: string; onPress?: () => void }) {
    return (
        <View style={styles.centre}>
            <Image source={SERVICE_ART.school} style={styles.art} accessibilityIgnoresInvertColors />
            <View style={{ gap: 6 }}>
                <Text style={[fs.section, { textAlign: 'center' }]}>{title}</Text>
                <Text style={[fs.quiet, { textAlign: 'center' }]}>{body}</Text>
            </View>
            {action && <Pressable onPress={onPress} style={styles.btn} accessibilityRole="button"><Text style={styles.btnText}>{action}</Text></Pressable>}
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.surface },
    centre: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, paddingHorizontal: 28 },
    art: { width: 72, height: 72, resizeMode: 'contain' },
    total: { fontFamily: fonts.bodyBold, fontSize: 22, color: F.ink },
    btn: { minHeight: 48, paddingHorizontal: 28, borderRadius: 28, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
    btnText: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#FFFFFF' },
});
