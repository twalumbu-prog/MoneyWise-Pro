import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, KeyboardAvoidingView, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { AlertCircle, BookUser, Check, Clock, Copy, Share2, X } from 'lucide-react-native';
import { billsService, formatKwacha, lencoService } from 'core';
import type { BillPayment, BillProduct } from 'core';
import { AmountDisplay, Keypad } from '../../src/components/payments/AmountPad';
import { PurchaseRow, PurchaseSection } from '../../src/components/bills/PurchaseRow';
import { NameCheck } from '../../src/components/bills/NameCheck';
import { ProviderMark } from '../../src/components/payments/ProviderMark';
import { useAuth } from '../../src/context/AuthContext';
import { fieldStyles, FIELD_ICON } from '../../src/components/payments/fields';
import { PrimaryButton } from '../../src/components/payments/PrimaryButton';
import { StepTransition } from '../../src/components/payments/StepTransition';
import { StepHeader } from '../../src/components/payments/StepHeader';
import { ContactPickerSheet, ContactSuggestions, useContactBook } from '../../src/components/payments/ContactPicker';
import {
    categoryOf, describeAccount, forgetPurchaseKey, groupDigits, holderOf, isPhone, payAgain, purchaseKey, shortDate, shortDateTime, tokenOf,
    useBillsHistory, useBillsStatus, useFlash, STATUS_WORDS,
} from '../../src/components/bills/shared';
import type { Category } from '../../src/components/bills/shared';
import { useGoBack } from '../../src/hooks/useGoBack';
import { hapticImpact, hapticSuccess, hapticTick } from '../../src/lib/haptics';
import type { ContactNumber } from '../../src/lib/contacts';
import { colors, fonts } from '../../src/theme/tokens';

type Step = 'who' | 'amount' | 'review';
const QUICK_AMOUNTS = [10, 20, 50, 100, 200];
/** ZESCO only names a meter against an amount. Nothing is charged by looking, and the review checks again with the real one. */
const METER_CHECK_AMOUNT = 20;

/** 0971234567, however it was typed. */
const localNumber = (number: string) => {
    const d = number.replace(/\D/g, '');
    return d.startsWith('260') ? `0${d.slice(3)}` : d.length === 9 ? `0${d}` : d;
};

/** The network a Zambian mobile number belongs to. */
const networkOf = (number: string) => {
    const clean = number.replace(/\D/g, '');
    const n = clean.startsWith('260') ? `0${clean.slice(3)}` : clean;
    if (/^0[79]7/.test(n)) return 'airtel';
    if (/^0[79]6/.test(n)) return 'mtn';
    if (/^0[79]5/.test(n)) return 'zamtel';
    return '';
};

/** Paying one bill: who it is for, how much, check it, done. */
export default function PayBillScreen() {
    const params = useLocalSearchParams<{ category?: string; account?: string; productId?: string; amount?: string }>();
    const category = (categoryOf(params.category)?.value ?? 'airtime') as Category;
    const cat = categoryOf(category)!;
    const insets = useSafeAreaInsets();
    const router = useRouter();
    const goBack = useGoBack();
    const qc = useQueryClient();

    const status = useBillsStatus();
    const history = useBillsHistory(!!status.data?.available);
    const products = useQuery({ queryKey: ['bills', 'products', category], queryFn: () => billsService.products(category), retry: false });
    const list: BillProduct[] = products.data ?? [];
    const max = status.data?.maxAmount ?? 0;

    // "Pay again" arrives with the number, the product and the amount, and goes straight to the check.
    const repeat = !!params.account && !!params.productId;
    const [step, setStep] = useState<Step>(repeat ? 'review' : 'who');
    const [account, setAccount] = useState(params.account ?? '');
    const [typed, setTyped] = useState(params.account ?? '');
    const [contactName, setContactName] = useState('');
    const [provider, setProvider] = useState('');
    const [changeNetwork, setChangeNetwork] = useState(false);
    const [productId, setProductId] = useState(params.productId ?? '');
    const [amount, setAmount] = useState(params.amount ?? '');
    const [shake, setShake] = useState(0);
    const [holder, setHolder] = useState<string | null>(null);
    const [checking, setChecking] = useState(false);
    const [checkError, setCheckError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<BillPayment | null>(null);

    const providers = useMemo(() => [...new Set(list.map((p) => p.provider))].sort(), [list]);
    const choices = useMemo(() => list.filter((p) => p.provider === provider), [list, provider]);
    const product = list.find((p) => p.id === productId) ?? null;
    const fixed = product?.amountType === 'fixed';
    const total = fixed ? Number(product?.amount ?? 0) : Number(amount) || 0;
    const validAccount = isPhone(category) ? /^(\+?260|0)?\d{9}$/.test(account.replace(/\s/g, '')) : account.trim().length >= 4;

    // A repeat names a product; its provider follows.
    useEffect(() => { if (product && product.provider !== provider) setProvider(product.provider); }, [product?.id]); // eslint-disable-line react-hooks/exhaustive-deps
    // The number says which network it is; one provider needs no choosing.
    useEffect(() => {
        if (productId && product) return;
        const network = isPhone(category) && validAccount ? networkOf(account) : '';
        const match = network ? providers.find((p) => p.toLowerCase().includes(network)) : undefined;
        setChangeNetwork(false);
        if (match) setProvider(match);
        else if (providers.length === 1) setProvider(providers[0]);
        else if (isPhone(category)) setProvider('');
    }, [account, providers]); // eslint-disable-line react-hooks/exhaustive-deps
    // With only one product there is nothing to choose. Data always shows its list, so the bundle is seen.
    useEffect(() => { if (category !== 'data' && provider && !productId && choices.length === 1) setProductId(choices[0].id); }, [choices, provider, productId]);

    const pickProvider = (p: string) => { hapticTick(); setProvider(p); setProductId(''); setChangeNetwork(false); };

    const contactBook = useContactBook();
    const [pickerOpen, setPickerOpen] = useState(false);
    const [query, setQuery] = useState('');
    const onType = (v: string) => {
        setContactName('');
        setTyped(v);
        setProductId('');
        if (isPhone(category) && /[A-Za-z]/.test(v)) { setQuery(v); setAccount(''); }
        else { setQuery(''); setAccount(v); }
    };
    const pickContact = (c: ContactNumber) => {
        setPickerOpen(false);
        setQuery('');
        setTyped(c.number);
        setAccount(c.number);
        setContactName(c.name);
        setProductId('');
    };

    // Who this is, looked up as soon as the number is complete.
    const { organizationId } = useAuth();
    const [settled, setSettled] = useState(account);
    useEffect(() => { const t = setTimeout(() => setSettled(account), 600); return () => clearTimeout(t); }, [account]);
    const ready = validAccount && settled === account;
    const operator = isPhone(category) ? provider.toUpperCase() : '';
    const owner = useQuery({
        queryKey: ['bills', 'owner', localNumber(settled), operator, organizationId],
        queryFn: () => lencoService.resolveMobileMoney(localNumber(settled), operator, organizationId ?? undefined),
        enabled: ready && !!operator, retry: false, staleTime: 5 * 60_000,
    });
    const meterProduct = !isPhone(category) ? choices.find((p) => p.needsLookup) : undefined;
    const meter = useQuery({
        queryKey: ['bills', 'holder', meterProduct?.id, settled.trim(), organizationId],
        queryFn: () => billsService.lookup({ productId: meterProduct!.id, accountNumber: settled.trim(), amount: category === 'electricity' ? METER_CHECK_AMOUNT : undefined }),
        enabled: ready && !!meterProduct && settled.trim().length >= 8, retry: false, staleTime: 5 * 60_000,
    });
    const found = meter.data ? describeAccount(meter.data) : '';
    const ownerName: string = isPhone(category)
        ? owner.data?.accountName || owner.data?.account_name || owner.data?.name || ''
        : found === 'Account found' ? '' : found;
    const checkingName = validAccount && (isPhone(category) ? !!operator && (!ready || owner.isFetching) : !!meterProduct && account.trim().length >= 8 && (!ready || meter.isFetching));
    const showName = validAccount && (isPhone(category) ? !!operator : !!meterProduct && account.trim().length >= 8);

    // Electricity lists every purchase, not one per meter, so that each token can be found again.
    const saved = useMemo(() => {
        const mine = (history.data ?? []).filter((p) => p.category === category);
        return category === 'electricity' ? mine.filter((p) => p.status === 'SUCCESSFUL').slice(0, 5) : payAgain(mine, 5);
    }, [history.data, category]);

    // The account is looked up when the check screen opens, so the name shown is the one being paid right now.
    const lookup = useRef(0);
    const runCheck = async () => {
        if (!product?.needsLookup) return;
        const mine = ++lookup.current;
        setChecking(true); setCheckError(null); setHolder(null);
        try {
            const answer = await billsService.lookup({ productId: product.id, accountNumber: account, amount: total > 0 ? total : undefined });
            if (mine === lookup.current) setHolder(describeAccount(answer));
        } catch (e: any) {
            if (mine === lookup.current) setCheckError(e?.message ?? 'Couldn’t find that account.');
        } finally {
            if (mine === lookup.current) setChecking(false);
        }
    };
    useEffect(() => { if (step === 'review') { setError(null); void runCheck(); } }, [step, product?.id]); // eslint-disable-line react-hooks/exhaustive-deps

    const back = () => {
        if (busy) return;
        if (result || step === 'who' || (repeat && step === 'review')) return goBack();
        setError(null);
        setStep(step === 'review' ? 'amount' : 'who');
    };
    const backRef = useRef(back);
    backRef.current = back;
    useEffect(() => {
        const sub = BackHandler.addEventListener('hardwareBackPress', () => { backRef.current(); return true; });
        return () => sub.remove();
    }, []);

    const pay = async () => {
        if (!product) return;
        const signature = `${product.id}|${account.replace(/\s/g, '')}|${total}`;
        setBusy(true); setError(null);
        try {
            const p = await billsService.pay({ productId: product.id, accountNumber: account, amount: fixed ? undefined : total, idempotencyKey: purchaseKey(signature) });
            forgetPurchaseKey(signature);
            setResult(p);
            if (p.status === 'SUCCESSFUL') hapticSuccess();
        } catch (e: any) {
            // A timeout isn't a failure: the same key is kept, so trying again can never pay twice.
            setError(`${e?.message ?? 'No answer.'} If it timed out, look at your recent bills before trying again.`);
        } finally {
            setBusy(false);
            void qc.invalidateQueries({ queryKey: ['bills'] });
            void qc.invalidateQueries({ queryKey: ['wallets'] });
        }
    };

    const available = status.data?.walletAvailable;
    const short = status.data?.fromWallet && typeof available === 'number' ? Math.max(0, total - available) : 0;
    const overMax = max > 0 && total > max;

    const title = step === 'who' ? cat.label : step === 'review' ? 'Review' : category === 'data' || choices.length > 1 ? cat.label : `${cat.label} · ${account}`;

    if (result) return <Receipt result={result} onDone={goBack} topInset={insets.top} bottomInset={insets.bottom} />;

    return (
        <KeyboardAvoidingView style={styles.root} behavior="padding">
            <Stack.Screen options={{ headerShown: false, gestureEnabled: !busy }} />
            <StepHeader title={title} onBack={back} />

            <StepTransition step={step} index={['who', 'amount', 'review'].indexOf(step)}>
            {products.isLoading ? <ActivityIndicator style={{ marginTop: 60 }} color={colors.textFaint} />
                : products.isError ? (
                    <View style={styles.centre}>
                        <Text style={styles.quiet}>Couldn’t load the {cat.label.toLowerCase()} options.</Text>
                        <Pressable onPress={() => { void products.refetch(); }} style={styles.chip}><Text style={styles.chipText}>Try again</Text></Pressable>
                    </View>
                ) : status.data && !status.data.canBuy ? (
                    <View style={styles.centre}><Text style={styles.quiet}>Only a workspace admin can pay bills.</Text></View>
                ) : step === 'who' ? (
                    <>
                        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
                            <Text style={styles.label}>{cat.account}</Text>
                            <View style={[fieldStyles.box, isPhone(category) && { paddingRight: 4 }]}>
                                <cat.Icon size={FIELD_ICON} color={colors.textFaint} />
                                <TextInput
                                    style={fieldStyles.input}
                                    value={typed}
                                    onChangeText={onType}
                                    placeholder={isPhone(category) ? `${cat.hint} or a contact’s name` : cat.hint}
                                    placeholderTextColor={colors.textFaint}
                                    autoCorrect={false}
                                    autoCapitalize="none"
                                    autoFocus={!saved.length}
                                />
                                {isPhone(category) && !!provider && (
                                    <Pressable onPress={() => { hapticTick(); setChangeNetwork((v) => !v); }} style={styles.network} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Network: ${provider}. Change`}>
                                        <View style={styles.networkBadge}><Text style={styles.networkText}>{provider.toUpperCase()}</Text></View>
                                    </Pressable>
                                )}
                                {isPhone(category) && (
                                    <Pressable onPress={() => setPickerOpen(true)} style={styles.contacts} accessibilityRole="button" accessibilityLabel="Choose from contacts">
                                        <BookUser size={FIELD_ICON} color={colors.blue} />
                                    </Pressable>
                                )}
                            </View>
                            {!!query && <ContactSuggestions query={query} book={contactBook} onPick={pickContact} />}
                            {showName ? (
                                <NameCheck
                                    mark={<ProviderMark provider={provider} size={36} fallback={cat.Icon} />}
                                    caption={isPhone(category) ? 'Number registered to' : 'Account holder'}
                                    name={ownerName}
                                    checking={checkingName}
                                    note={isPhone(category) ? `${contactName ? `${contactName} in your contacts. ` : ''}No mobile money name found` : 'We’ll check it again once you choose an amount'}
                                />
                            ) : !!contactName && <Text style={styles.quiet}>{contactName}</Text>}

                            {providers.length > 1 && (!isPhone(category) || changeNetwork || (validAccount && !provider)) && (
                                <View style={styles.group}>
                                    <Text style={styles.label}>{cat.provider}</Text>
                                    <View style={styles.chips}>
                                        {providers.map((p) => (
                                            <Pressable key={p} onPress={() => pickProvider(p)} style={[styles.chip, p === provider && styles.chipOn]} accessibilityRole="button" accessibilityState={{ selected: p === provider }}>
                                                <Text style={[styles.chipText, p === provider && styles.chipTextSelected]}>{p}</Text>
                                            </Pressable>
                                        ))}
                                    </View>
                                </View>
                            )}

                            {saved.length > 0 && (
                                <View style={{ marginTop: 16 }}>
                                    <PurchaseSection title="Recent transactions">
                                        {saved.map((p, i) => (
                                            <PurchaseRow
                                                key={p.id}
                                                payment={p}
                                                title={holderOf(p) ?? p.account_number}
                                                subtitle={`${p.product_name} · ${formatKwacha(Number(p.amount))} · ${shortDateTime(p.created_at)}`}
                                                mark={category === 'water' || category === 'tv' ? <ProviderMark provider={p.product_name} size={40} fallback={cat.Icon} /> : null}
                                                trailing={!tokenOf(p) && account === p.account_number && saved.findIndex((x) => x.account_number === account) === i ? <Check size={18} color={colors.blue} /> : null}
                                                onPress={() => { setTyped(p.account_number); setAccount(p.account_number); setContactName(''); setQuery(''); setProductId(p.product_id); }}
                                            />
                                        ))}
                                    </PurchaseSection>
                                </View>
                            )}
                        </ScrollView>
                        <Footer bottom={insets.bottom} label={!validAccount ? `Enter a ${cat.account.toLowerCase()}` : !provider ? `Choose a ${cat.provider.toLowerCase()}` : 'Next'} disabled={!validAccount || !provider} onPress={() => setStep('amount')} />
                    </>
                ) : step === 'amount' ? (
                    choices.length > 1 || category === 'data' ? (
                        <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 24 }]}>
                            <View style={styles.who}>
                                <ProviderMark provider={provider} size={40} fallback={cat.Icon} />
                                <View style={{ flex: 1 }}>
                                    <Text style={styles.name} numberOfLines={1}>{ownerName || contactName || account}</Text>
                                    <Text style={styles.quiet}>{provider} · {account}</Text>
                                </View>
                            </View>
                            {!choices.length && <Text style={styles.quiet}>No {provider} options right now.</Text>}
                            {choices.map((p) => (
                                <Pressable
                                    key={p.id}
                                    onPress={() => { hapticImpact('Light'); setProductId(p.id); if (p.amountType === 'fixed') { setStep('review'); } }}
                                    style={({ pressed }) => [styles.option, (p.id === productId) && styles.chipOn, pressed && { opacity: 0.7 }]}
                                    accessibilityRole="button"
                                >
                                    <Text style={styles.optionName}>{p.name.replace(p.provider, '').trim() || p.name}</Text>
                                    <Text style={styles.optionPrice}>{p.amountType === 'fixed' ? formatKwacha(Number(p.amount)) : 'Any amount'}</Text>
                                </Pressable>
                            ))}
                            {!!product && !fixed && (
                                <>
                                    <View style={{ paddingVertical: 12 }}><AmountDisplay value={amount} shake={shake} /></View>
                                    <Keypad value={amount} onChange={setAmount} onRefused={() => setShake((n) => n + 1)} />
                                    <PrimaryButton label={overMax ? `Up to ${formatKwacha(max)} each time` : total < 1 ? 'Enter an amount' : 'Review'} disabled={total < 1 || overMax} onPress={() => setStep('review')} />
                                </>
                            )}
                        </ScrollView>
                    ) : fixed ? (
                        <>
                            <View style={styles.centre}>
                                <AmountDisplay value={String(total)} />
                                <Text style={styles.quiet}>{product?.name}</Text>
                            </View>
                            <Footer bottom={insets.bottom} label="Review" onPress={() => setStep('review')} />
                        </>
                    ) : (
                        <View style={[styles.padScreen, { paddingBottom: insets.bottom + 12 }]}>
                            <View style={styles.centre}>
                                <AmountDisplay value={amount} shake={shake} tone={overMax || short > 0 ? 'over' : 'normal'} />
                                {overMax ? <Text style={styles.over}>Up to {formatKwacha(max)} each time</Text>
                                    : short > 0 ? <Text style={styles.over}>{formatKwacha(short)} more than your wallet has</Text>
                                    : status.data?.fromWallet && typeof available === 'number' ? <Text style={styles.quiet}>Wallet: {formatKwacha(Math.max(0, available))} available</Text> : null}
                                <View style={styles.chips}>
                                    {QUICK_AMOUNTS.filter((a) => !max || a <= max).map((a) => (
                                        <Pressable key={a} onPress={() => { hapticImpact('Light'); setAmount(String(a)); }} style={[styles.chip, Number(amount) === a && styles.chipOn]} accessibilityRole="button" accessibilityLabel={`K${a}`}>
                                            <Text style={[styles.chipText, Number(amount) === a && styles.chipTextSelected]}>K{a}</Text>
                                        </Pressable>
                                    ))}
                                </View>
                            </View>
                            <Keypad value={amount} onChange={setAmount} onRefused={() => setShake((n) => n + 1)} />
                            {short > 0 ? (
                                <PrimaryButton label="Add money" onPress={() => router.push({ pathname: '/wallet/deposit', params: { amount: String(Math.ceil(short)) } })} />
                            ) : (
                                <PrimaryButton label={total < 1 ? 'Enter an amount' : 'Review'} disabled={!product || total < 1 || overMax} onPress={() => setStep('review')} />
                            )}
                        </View>
                    )
                ) : (
                    <>
                        <ScrollView contentContainerStyle={styles.scroll}>
                            <View style={styles.hero}>
                                <ProviderMark provider={provider} size={64} fallback={cat.Icon} />
                                <AmountDisplay value={String(total)} />
                            </View>
                            <Fact k="For" v={product?.name ?? ''} />
                            <Fact k={cat.account} v={account} />
                            {!!(holder || ownerName || contactName) && <Fact k="Name" v={holder || ownerName || contactName} />}
                            {status.data?.fromWallet && <Fact k="From" v="Your wallet" />}
                            {checking && <View style={styles.checking}><ActivityIndicator size="small" color={colors.blue} /><Text style={styles.quiet}>Checking the account…</Text></View>}
                            {!!checkError && (
                                <View style={styles.alert}>
                                    <Text style={styles.alertText}>{checkError}</Text>
                                    <Pressable onPress={() => setStep('who')} hitSlop={8}><Text style={styles.alertLink}>Change the {cat.account.toLowerCase()}</Text></Pressable>
                                </View>
                            )}
                            {!!error && (
                                <View style={styles.alert}>
                                    <Text style={styles.alertText}>{error}</Text>
                                    <Pressable onPress={goBack} hitSlop={8}><Text style={styles.alertLink}>See recent bills</Text></Pressable>
                                </View>
                            )}
                        </ScrollView>
                        {short > 0 ? (
                            <Footer bottom={insets.bottom} label="Add money" onPress={() => router.push({ pathname: '/wallet/deposit', params: { amount: String(Math.ceil(short)) } })} />
                        ) : (
                            <Footer
                                bottom={insets.bottom}
                                busy={busy}
                                label={`Pay ${formatKwacha(total)}`}
                                disabled={!product || total < 1 || overMax || (product.needsLookup && holder === null)}
                                onPress={() => { void pay(); }}
                            />
                        )}
                    </>
                )}

            </StepTransition>

            <ContactPickerSheet visible={pickerOpen} onClose={() => setPickerOpen(false)} onPick={pickContact} book={contactBook} />
        </KeyboardAvoidingView>
    );
}

/** What happened, in words, with anything worth keeping: the token, a share of the receipt. */
function Receipt({ result, onDone, topInset, bottomInset }: { result: BillPayment; onDone: () => void; topInset: number; bottomInset: number }) {
    const token = tokenOf(result);
    const [copied, flash] = useFlash();
    const ok = result.status === 'SUCCESSFUL';
    const failed = result.status === 'FAILED';
    const Icon = ok ? Check : failed ? X : Clock;
    const title = ok ? `${formatKwacha(Number(result.amount))} paid` : failed ? 'Payment failed' : 'Payment on its way';
    const note = ok ? null : failed ? (result.failed_reason ?? 'Nothing was paid.') : 'We are still waiting for an answer. Check recent bills before paying again.';
    const copy = async () => { try { await Clipboard.setStringAsync(token!.code); flash(); } catch { /* ignore */ } };
    const share = () => {
        void Share.share({
            message: [`${result.product_name}: ${formatKwacha(Number(result.amount))}`, `For ${result.account_number}${holderOf(result) ? ` (${holderOf(result)})` : ''}`, `${shortDate(result.created_at)} · ${STATUS_WORDS[result.status]}`, token ? `Token: ${groupDigits(token.code)}` : ''].filter(Boolean).join('\n'),
        }).catch(() => undefined);
    };
    return (
        <View style={[styles.root, { paddingTop: topInset }]}>
            <Stack.Screen options={{ headerShown: false }} />
            <ScrollView contentContainerStyle={styles.receipt}>
                <View style={[styles.mark, { backgroundColor: ok ? colors.positive : failed ? '#FEE4E2' : '#FEF0C7' }]}>
                    {failed ? <AlertCircle size={36} color="#B42318" /> : <Icon size={36} color={ok ? colors.navy : '#B45309'} strokeWidth={3} />}
                </View>
                <Text style={styles.receiptTitle} accessibilityRole="header">{title}</Text>
                <Text style={[styles.quiet, { textAlign: 'center' }]}>{result.product_name} · {result.account_number}{holderOf(result) ? ` · ${holderOf(result)}` : ''}</Text>
                {!!note && <Text style={[styles.quiet, { textAlign: 'center' }]}>{note}</Text>}
                {token && (
                    <Pressable onPress={copy} style={styles.tokenBox} accessibilityRole="button" accessibilityLabel="Copy token">
                        <Text style={styles.quiet}>Your token{token.units ? ` · ${token.units} units` : ''}</Text>
                        <Text selectable style={styles.token}>{groupDigits(token.code)}</Text>
                        <View style={styles.copy}>
                            {copied ? <Check size={16} color={colors.blue} /> : <Copy size={16} color={colors.blue} />}
                            <Text style={styles.chipTextOn}>{copied ? 'Copied' : 'Copy token'}</Text>
                        </View>
                    </Pressable>
                )}
            </ScrollView>
            {!failed && (
                <Pressable onPress={share} style={styles.share} accessibilityRole="button">
                    <Share2 size={16} color={colors.blue} /><Text style={styles.chipTextOn}>Share receipt</Text>
                </Pressable>
            )}
            <Footer bottom={bottomInset} label="Done" onPress={onDone} />
        </View>
    );
}

const Fact = ({ k, v }: { k: string; v: string }) => (
    <View style={styles.fact}><Text style={styles.factK}>{k}</Text><Text style={styles.factV}>{v}</Text></View>
);

const Footer = ({ label, onPress, disabled, busy, bottom }: { label: string; onPress: () => void; disabled?: boolean; busy?: boolean; bottom: number }) => (
    <View style={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: bottom + 12 }}>
        <PrimaryButton label={label} onPress={onPress} disabled={disabled} busy={busy} />
    </View>
);

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.surface },
    scroll: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 24, gap: 12 },
    padScreen: { flex: 1, paddingHorizontal: 20, gap: 8 },
    centre: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 20 },
    group: { gap: 8 },
    label: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    quiet: { fontFamily: fonts.body, fontSize: 13, color: '#5B6472' },
    over: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#B42318' },
    contacts: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
    chips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-start', gap: 8 },
    chip: { minHeight: 40, paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
    chipOn: { backgroundColor: colors.chipActiveBg, borderColor: colors.textFaint },
    chipText: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.text },
    chipTextSelected: { fontFamily: fonts.bodyBold },
    network: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 },
    networkBadge: { borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surface, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
    networkText: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.text },
    name: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    who: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingBottom: 4 },
    chipTextOn: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.blue },
    option: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 16, borderWidth: 1, borderColor: colors.borderStrong },
    optionName: { flex: 1, fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.text },
    optionPrice: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    hero: { alignItems: 'center', gap: 12, paddingVertical: 8 },
    fact: { flexDirection: 'row', justifyContent: 'space-between', gap: 16, minHeight: 44, alignItems: 'center', borderTopWidth: 1, borderTopColor: colors.border },
    factK: { fontFamily: fonts.body, fontSize: 14, color: '#5B6472' },
    factV: { flexShrink: 1, textAlign: 'right', fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    checking: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    alert: { backgroundColor: '#FEF2F2', borderRadius: 16, padding: 14, gap: 8 },
    alertText: { fontFamily: fonts.bodyMedium, fontSize: 13, color: '#B42318' },
    alertLink: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.blue },
    receipt: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
    mark: { width: 80, height: 80, borderRadius: 40, alignItems: 'center', justifyContent: 'center' },
    receiptTitle: { fontFamily: fonts.display, fontSize: 30, color: colors.navy, textAlign: 'center' },
    tokenBox: { alignSelf: 'stretch', alignItems: 'center', gap: 8, borderRadius: 16, borderWidth: 1, borderColor: colors.borderStrong, padding: 16, marginTop: 8 },
    token: { fontFamily: fonts.bodyBold, fontSize: 24, color: colors.navy, textAlign: 'center', fontVariant: ['tabular-nums'] },
    copy: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32 },
    share: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44 },
});
