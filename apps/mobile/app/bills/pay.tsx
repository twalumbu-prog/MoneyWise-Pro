import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Keyboard, KeyboardAvoidingView, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { AlertCircle, BookUser, Check, Clock, Copy, Share2, X } from 'lucide-react-native';
import { billsService, detectMobileNetwork, formatKwacha, lencoService } from 'core';
import type { BillPayment, BillProduct } from 'core';
import { AmountDisplay, Keypad } from '../../src/components/payments/AmountPad';
import { PurchaseRow, PurchaseSection } from '../../src/components/bills/PurchaseRow';
import { NameCheck } from '../../src/components/bills/NameCheck';
import { ProviderCards } from '../../src/components/bills/ProviderCards';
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

type Step = 'provider' | 'product' | 'who' | 'amount' | 'review';
/** Data is chosen by network and bundle before the number. Water and TV start with the company. */
const STEPS: Record<Category, Step[]> = {
    airtime: ['who', 'amount', 'review'],
    data: ['provider', 'product', 'who', 'amount', 'review'],
    electricity: ['who', 'amount', 'review'],
    water: ['provider', 'who', 'amount', 'review'],
    tv: ['provider', 'who', 'amount', 'review'],
};
const QUICK_AMOUNTS = [10, 20, 50, 100, 200];
/** ZESCO only names a meter against an amount. Nothing is charged by looking, and the review checks again with the real one. */
const METER_CHECK_AMOUNT = 20;

/** 0971234567, however it was typed. */
const localNumber = (number: string) => {
    const d = number.replace(/\D/g, '');
    return d.startsWith('260') ? `0${d.slice(3)}` : d.length === 9 ? `0${d}` : d;
};

const NETWORKS = ['Airtel', 'MTN', 'Zamtel'] as const;
/** Companies people look for that our payment provider doesn't sell yet. Each card gives way to the real one as soon as it is on sale. */
const NOT_YET: Partial<Record<Category, string[]>> = { tv: ['DStv', 'GOtv'], data: ['Liquid Telecom'] };
const NUMBER_HINT: Record<string, string> = { Airtel: '097XXXXXXX', MTN: '096XXXXXXX', Zamtel: '095XXXXXXX' };
/** The network a Zambian mobile number belongs to, from the number alone. */
const networkOf = (number: string): string => NETWORKS.find((n) => n.toUpperCase() === detectMobileNetwork(localNumber(number))) ?? '';
/** Who sells a product. Networks are found in either name, because the seller's own wording varies ("Airtel Zambia", "MTN Zambia Pinless"). */
const sellerOf = (p: BillProduct, phone: boolean): string => (phone && NETWORKS.find((n) => `${p.provider} ${p.name}`.toLowerCase().includes(n.toLowerCase()))) || p.provider;
/** "Zambia Daily 1GB" and "MTN Daily 1GB" both read "Daily 1GB" under the network's own heading. */
const shortName = (p: BillProduct, seller: string) => p.name.replace(p.provider, '').replace(new RegExp(`^\\s*${seller}\\s*`, 'i'), '').trim() || p.name;

/** Paying one bill: who it is for, how much, check it, done. */
export default function PayBillScreen() {
    const params = useLocalSearchParams<Params>();
    // A different bill opened from a link starts over, instead of taking on the last one's step and number.
    return <PayBill key={[params.category, params.account, params.productId, params.amount].join('|')} params={params} />;
}

type Params = { category?: string; account?: string; productId?: string; amount?: string };

function PayBill({ params }: { params: Params }) {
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
    const [step, setStep] = useState<Step>(repeat ? 'review' : STEPS[category][0]);
    const [trail, setTrail] = useState<Step[]>([]);
    const go = (next: Step) => { setError(null); setTrail((t) => (t.includes(next) ? t.slice(0, t.indexOf(next)) : [...t, step])); setStep(next); };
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

    const providers = useMemo(() => [...new Set(list.map((p) => sellerOf(p, isPhone(category))))].sort(), [list, category]);
    const choices = useMemo(() => list.filter((p) => sellerOf(p, isPhone(category)) === provider), [list, provider, category]);
    const product = list.find((p) => p.id === productId) ?? null;
    // All three networks are always shown, so a missing one is explained rather than gone.
    const cards = isPhone(category)
        ? [...NETWORKS.map((name) => ({ name: name as string, available: providers.includes(name) })), ...providers.filter((p) => !(NETWORKS as readonly string[]).includes(p)).map((name) => ({ name, available: true }))]
        : providers.map((name) => ({ name, available: true }));
    const notYet = (NOT_YET[category] ?? [])
        .filter((name) => !list.some((p) => `${p.provider} ${p.name}`.toLowerCase().includes(name.split(' ')[0].toLowerCase())))
        .map((name) => ({ name, available: false, note: 'Not available yet' }));
    const fixed = product?.amountType === 'fixed';
    const total = fixed ? Number(product?.amount ?? 0) : Number(amount) || 0;
    const validAccount = isPhone(category) ? /^(\+?260|0)?\d{9}$/.test(account.replace(/\s/g, '')) : account.trim().length >= 4;

    // A repeat names a product; its provider follows.
    useEffect(() => { if (product) setProvider(sellerOf(product, isPhone(category))); }, [product?.id]); // eslint-disable-line react-hooks/exhaustive-deps
    // For airtime the number says which network it is. One provider needs no choosing.
    const network = isPhone(category) && validAccount ? networkOf(account) : '';
    useEffect(() => {
        if (category !== 'airtime') { if (!provider && providers.length === 1 && category === 'electricity') setProvider(providers[0]); return; }
        if (productId && product) return;
        setChangeNetwork(false);
        setProvider(network ? (providers.includes(network) ? network : '') : providers.length === 1 ? providers[0] : '');
    }, [account, providers]); // eslint-disable-line react-hooks/exhaustive-deps
    // The number's network has nothing on sale here: said plainly, instead of a Next button that never wakes up.
    const notSold = category === 'airtime' && !!network && !provider && !changeNetwork;
    // A bundle for one network, a number on another.
    const mismatch = category === 'data' && !!network && !!provider && network !== provider;
    // The keyboard would hide these notices, and they matter before Next is pressed.
    useEffect(() => { if (validAccount && (mismatch || notSold)) Keyboard.dismiss(); }, [validAccount, mismatch, notSold]);
    // With only one product there is nothing to choose. Data always shows its list, so the bundle is seen.
    useEffect(() => { if (category !== 'data' && provider && !productId && choices.length === 1) setProductId(choices[0].id); }, [choices, provider, productId]);

    const pickProvider = (p: string) => {
        setProvider(p); setChangeNetwork(false);
        if (p !== provider) { setProductId(''); if (category === 'water' || category === 'tv') { setAccount(''); setTyped(''); } }
        if (step === 'provider') go(category === 'data' ? 'product' : 'who');
    };

    const contactBook = useContactBook();
    const [pickerOpen, setPickerOpen] = useState(false);
    const [query, setQuery] = useState('');
    const onType = (v: string) => {
        setContactName('');
        setTyped(v);
        if (category !== 'data') setProductId('');
        if (isPhone(category) && /[A-Za-z]/.test(v)) { setQuery(v); setAccount(''); }
        else { setQuery(''); setAccount(v); }
    };
    const pickContact = (c: ContactNumber) => {
        setPickerOpen(false);
        setQuery('');
        setTyped(c.number);
        setAccount(c.number);
        setContactName(c.name);
        if (category !== 'data') setProductId('');
    };

    // Who this is, looked up as soon as the number is complete.
    const { organizationId } = useAuth();
    const [settled, setSettled] = useState(account);
    useEffect(() => { const t = setTimeout(() => setSettled(account), 600); return () => clearTimeout(t); }, [account]);
    const ready = validAccount && settled === account;
    // The name is looked up on the number's own network, whatever is on sale.
    const operator = isPhone(category) ? (network || (NETWORKS.find((n) => n === provider) ?? '')).toUpperCase() : '';
    const owner = useQuery({
        queryKey: ['bills', 'owner', localNumber(settled), operator, organizationId],
        queryFn: () => lencoService.resolveMobileMoney(localNumber(settled), operator, organizationId ?? undefined),
        enabled: ready && !!operator, retry: false, staleTime: 5 * 60_000,
    });
    const meterProduct = !isPhone(category) ? choices.find((p) => p.needsLookup) : undefined;
    // Meter numbers are long; water and TV accounts can be short, so those are checked as soon as typing stops.
    const longEnough = (v: string) => v.trim().length >= (category === 'electricity' ? 8 : 4);
    const meter = useQuery({
        queryKey: ['bills', 'holder', meterProduct?.id, settled.trim(), organizationId],
        queryFn: () => billsService.lookup({ productId: meterProduct!.id, accountNumber: settled.trim(), amount: category === 'electricity' ? METER_CHECK_AMOUNT : undefined }),
        enabled: ready && !!meterProduct && longEnough(settled), retry: false, staleTime: 5 * 60_000,
    });
    const found = meter.data ? describeAccount(meter.data) : '';
    const ownerName: string = isPhone(category)
        ? owner.data?.accountName || owner.data?.account_name || owner.data?.name || ''
        : found === 'Account found' ? '' : found;
    const checkingName = validAccount && (isPhone(category) ? !!operator && (!ready || owner.isFetching) : !!meterProduct && longEnough(account) && (!ready || meter.isFetching));
    const showName = validAccount && (isPhone(category) ? !!operator : !!meterProduct && longEnough(account));

    // Electricity lists every purchase, not one per meter, so that each token can be found again.
    const saved = useMemo(() => {
        const mine = (history.data ?? []).filter((p) => p.category === category);
        return category === 'electricity' ? mine.filter((p) => p.status === 'SUCCESSFUL').slice(0, 5) : payAgain(mine, 5);
    }, [history.data, category]);

    /** The seller of something already bought, if it is still sold. */
    const sellerOfPast = (p: BillPayment) => {
        const known = list.find((x) => x.id === p.product_id);
        return known ? sellerOf(known, isPhone(category)) : (isPhone(category) ? networkOf(p.account_number) : '');
    };
    // After the company is chosen, only what was paid to it is offered.
    const shown = STEPS[category][0] === 'provider' && step === 'who' ? saved.filter((p) => sellerOfPast(p) === provider) : saved;
    const reuse = (p: BillPayment) => {
        hapticTick();
        setTyped(p.account_number); setAccount(p.account_number); setContactName(''); setQuery('');
        const known = list.find((x) => x.id === p.product_id);
        // Data picked its bundle first, so only the number is taken here.
        if (step === 'who' && category === 'data') return;
        const seller = sellerOfPast(p);
        setProductId(known ? p.product_id : '');
        if (step !== 'provider') return;
        if (providers.includes(seller)) setProvider(seller);
        if (known) go(category === 'data' && known.amountType === 'fixed' ? 'review' : 'amount');
        else if (category === 'data' && providers.includes(seller)) go('product');
    };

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
        if (result || !trail.length) return goBack();
        setError(null);
        setStep(trail[trail.length - 1]);
        setTrail(trail.slice(0, -1));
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

    const title = step === 'provider' || (step === 'who' && STEPS[category][0] === 'who') ? cat.label
        : step === 'review' ? 'Review'
        : step === 'product' || step === 'who' ? (category === 'data' ? `${provider} data` : provider) : category === 'data' || choices.length > 1 ? cat.label : `${cat.label} · ${account}`;

    const recents = shown.length > 0 && (
        <View style={{ marginTop: 16 }}>
            <PurchaseSection title="Recent transactions">
                {shown.map((p, i) => (
                    <PurchaseRow
                        key={p.id}
                        payment={p}
                        title={holderOf(p) ?? p.account_number}
                        subtitle={`${p.product_name} · ${formatKwacha(Number(p.amount))} · ${shortDateTime(p.created_at)}`}
                        mark={category === 'water' || category === 'tv' ? <ProviderMark provider={p.product_name} size={40} fallback={cat.Icon} /> : null}
                        trailing={step === 'who' && !tokenOf(p) && account === p.account_number && shown.findIndex((x) => x.account_number === account) === i ? <Check size={18} color={colors.blue} /> : null}
                        onPress={() => reuse(p)}
                    />
                ))}
            </PurchaseSection>
        </View>
    );

    if (result) return <Receipt result={result} onDone={goBack} topInset={insets.top} bottomInset={insets.bottom} />;

    return (
        <KeyboardAvoidingView style={styles.root} behavior="padding">
            <Stack.Screen options={{ headerShown: false, gestureEnabled: !busy }} />
            <StepHeader title={title} onBack={back} />

            <StepTransition step={step} index={STEPS[category].indexOf(step)}>
            {products.isLoading ? <ActivityIndicator style={{ marginTop: 60 }} color={colors.textFaint} />
                : products.isError ? (
                    <View style={styles.centre}>
                        <Text style={styles.quiet}>Couldn’t load the {cat.label.toLowerCase()} options.</Text>
                        <Pressable onPress={() => { void products.refetch(); }} style={styles.chip}><Text style={styles.chipText}>Try again</Text></Pressable>
                    </View>
                ) : status.data && !status.data.canBuy ? (
                    <View style={styles.centre}><Text style={styles.quiet}>Only a workspace admin can pay bills.</Text></View>
                ) : step === 'provider' ? (
                    <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 24 }]}>
                        <Text style={styles.label}>Choose a {cat.provider.toLowerCase().replace('tv', 'TV')}</Text>
                        {providers.length || notYet.length ? <ProviderCards providers={[...cards, ...notYet]} value={provider} onPick={pickProvider} fallback={cat.Icon} />
                            : <Text style={styles.quiet}>Nothing to buy here right now. Please try again later.</Text>}
                        {recents}
                    </ScrollView>
                ) : step === 'product' ? (
                    <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 24 }]}>
                        <Text style={styles.label}>Choose a bundle</Text>
                        {choices.map((p) => (
                            <Pressable key={p.id} onPress={() => { hapticImpact('Light'); setProductId(p.id); go('who'); }} style={({ pressed }) => [styles.option, p.id === productId && styles.chipOn, pressed && { opacity: 0.7 }]} accessibilityRole="button">
                                <Text style={styles.optionName}>{shortName(p, provider)}</Text>
                                <Text style={styles.optionPrice}>{p.amountType === 'fixed' ? formatKwacha(Number(p.amount)) : 'Any amount'}</Text>
                            </Pressable>
                        ))}
                    </ScrollView>
                ) : step === 'who' ? (
                    <>
                        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
                            {category === 'data' && product && (
                                <View style={styles.picked}>
                                    <ProviderMark provider={provider} size={36} fallback={cat.Icon} />
                                    <Text style={styles.optionName}>{shortName(product, provider)}</Text>
                                    <Text style={styles.optionPrice}>{fixed ? formatKwacha(total) : 'Any amount'}</Text>
                                </View>
                            )}
                            <Text style={styles.label}>{cat.account}</Text>
                            <View style={[fieldStyles.box, isPhone(category) && { paddingRight: 4 }]}>
                                <cat.Icon size={FIELD_ICON} color={colors.textFaint} />
                                <TextInput
                                    style={fieldStyles.input}
                                    value={typed}
                                    onChangeText={onType}
                                    placeholder={isPhone(category) ? `${NUMBER_HINT[provider] ?? cat.hint} or a contact’s name` : cat.hint}
                                    placeholderTextColor={colors.textFaint}
                                    autoCorrect={false}
                                    autoCapitalize="none"
                                    autoFocus={!shown.length}
                                />
                                {category === 'airtime' && !!provider && (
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
                                    mark={<ProviderMark provider={isPhone(category) ? operator : provider} size={36} fallback={cat.Icon} />}
                                    caption={isPhone(category) ? 'Number registered to' : 'Account holder'}
                                    name={ownerName}
                                    checking={checkingName}
                                    note={isPhone(category) ? `${contactName ? `${contactName} in your contacts. ` : ''}No mobile money name found` : 'We’ll check it again once you choose an amount'}
                                />
                            ) : !!contactName && <Text style={styles.quiet}>{contactName}</Text>}

                            {notSold && (
                                <View style={styles.notice}>
                                    <Text style={styles.noticeText}>{network} airtime can’t be bought here right now.{providers.length ? ` You can buy ${providers.join(' and ')} airtime.` : ''} Nothing is wrong with the number.</Text>
                                    <Pressable onPress={() => { void products.refetch(); }} hitSlop={8} accessibilityRole="button"><Text style={styles.alertLink}>{products.isFetching ? 'Checking…' : 'Check again'}</Text></Pressable>
                                </View>
                            )}
                            {mismatch && (
                                <View style={styles.notice}>
                                    <Text style={styles.noticeText}>This looks like {network === 'Zamtel' ? 'a' : 'an'} {network} number, but you chose {provider} data.</Text>
                                    {providers.includes(network) && <Pressable onPress={() => { setProvider(network); setProductId(''); go('product'); }} hitSlop={8} accessibilityRole="button"><Text style={styles.alertLink}>See {network} bundles</Text></Pressable>}
                                </View>
                            )}
                            {category === 'airtime' && providers.length > 0 && (changeNetwork || (validAccount && !network && !provider)) && (
                                <View style={styles.group}>
                                    <Text style={styles.label}>Choose a network</Text>
                                    <ProviderCards providers={cards} value={provider} onPick={pickProvider} fallback={cat.Icon} />
                                </View>
                            )}

                            {recents}
                        </ScrollView>
                        <Footer bottom={insets.bottom} label={!validAccount ? `Enter ${/^[aeiou]/i.test(cat.account) ? 'an' : 'a'} ${cat.account.toLowerCase()}` : notSold ? `${network} isn’t available now` : !provider ? `Choose a ${cat.provider.toLowerCase()}` : 'Next'} disabled={!validAccount || !provider || (category === 'data' && !product)} onPress={() => go(category === 'data' && fixed ? 'review' : 'amount')} />
                    </>
                ) : step === 'amount' ? (
                    choices.length > 1 && category !== 'data' ? (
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
                                    onPress={() => { hapticImpact('Light'); setProductId(p.id); if (p.amountType === 'fixed') { go('review'); } }}
                                    style={({ pressed }) => [styles.option, (p.id === productId) && styles.chipOn, pressed && { opacity: 0.7 }]}
                                    accessibilityRole="button"
                                >
                                    <Text style={styles.optionName}>{shortName(p, provider)}</Text>
                                    <Text style={styles.optionPrice}>{p.amountType === 'fixed' ? formatKwacha(Number(p.amount)) : 'Any amount'}</Text>
                                </Pressable>
                            ))}
                            {!!product && !fixed && (
                                <>
                                    <View style={{ paddingVertical: 12 }}><AmountDisplay value={amount} shake={shake} /></View>
                                    <Keypad value={amount} onChange={setAmount} onRefused={() => setShake((n) => n + 1)} />
                                    <PrimaryButton label={overMax ? `Up to ${formatKwacha(max)} each time` : total < 1 ? 'Enter an amount' : 'Review'} disabled={total < 1 || overMax} onPress={() => go('review')} />
                                </>
                            )}
                        </ScrollView>
                    ) : fixed ? (
                        <>
                            <View style={styles.centre}>
                                <AmountDisplay value={String(total)} />
                                <Text style={styles.quiet}>{product?.name}</Text>
                            </View>
                            <Footer bottom={insets.bottom} label="Review" onPress={() => go('review')} />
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
                                <PrimaryButton label={total < 1 ? 'Enter an amount' : 'Review'} disabled={!product || total < 1 || overMax} onPress={() => go('review')} />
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
                                    <Pressable onPress={() => go('who')} hitSlop={8}><Text style={styles.alertLink}>Change the {cat.account.toLowerCase()}</Text></Pressable>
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
    picked: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingHorizontal: 16, borderRadius: 16, backgroundColor: colors.chipActiveBg, marginBottom: 4 },
    notice: { backgroundColor: '#FEF6E7', borderRadius: 16, padding: 14, gap: 8 },
    noticeText: { fontFamily: fonts.bodyMedium, fontSize: 13, lineHeight: 19, color: '#7A4A00' },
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
