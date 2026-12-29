import { useEffect, useMemo, useState } from 'react';
import { View, Text, TextInput, Pressable, ScrollView, StyleSheet, ActivityIndicator } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { AlertCircle, Check, CheckCircle, Copy, Droplets, Smartphone, Tv, Wifi, Zap } from 'lucide-react-native';
import { billsService } from 'core';
import type { BillPayment, BillProduct, BillsStatus } from 'core';
import { colors, fonts, radius } from '../../theme/tokens';

type Category = 'airtime' | 'data' | 'water' | 'tv' | 'electricity';
const CATEGORIES: { value: Category; label: string; account: string; hint: string; Icon: any }[] = [
    { value: 'airtime', label: 'Airtime', account: 'Phone number', hint: '097XXXXXXX', Icon: Smartphone },
    { value: 'data', label: 'Data', account: 'Phone number', hint: '096XXXXXXX', Icon: Wifi },
    { value: 'electricity', label: 'Electricity', account: 'Meter number', hint: 'ZESCO meter number', Icon: Zap },
    { value: 'water', label: 'Water', account: 'Account number', hint: 'Water account number', Icon: Droplets },
    { value: 'tv', label: 'TV', account: 'Smartcard number', hint: 'Smartcard / account number', Icon: Tv },
];
const QUICK_AMOUNTS = [10, 20, 50, 100, 200];
const BLUE = '#0B57D0';
const BLUE_SOFT = '#EAF1FE';
const GREEN = '#146C2E';

const describe = (a: any): string => (typeof a === 'string' ? a : a?.providerData?.customerName || a?.accountName || a?.name || a?.customerName || a?.customer?.name || 'Account found');
const groupDigits = (x: string) => String(x).replace(/(\d{4})(?=\d)/g, '$1 ');
const tokenOf = (r: any): { code: string; units: string } | null => { const t = r?.last_response?.providerData?.tokens?.[0]; return t?.code ? { code: String(t.code), units: String(t.units ?? '') } : null; };
const nameOf = (r: any): string | null => r?.last_response?.providerData?.customerName ?? null;
const catOf = (c?: string) => CATEGORIES.find((x) => x.value === c);
const newKey = () => `bill-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** The Buy tab: airtime, data, electricity, water and TV. Shows "coming soon" unless the API says this workspace has it. */
export function BuyBills() {
    const [status, setStatus] = useState<BillsStatus | null | 'none' | 'wallet'>(null);
    const [products, setProducts] = useState<BillProduct[]>([]);
    const [history, setHistory] = useState<BillPayment[]>([]);
    const [category, setCategory] = useState<Category>('airtime');
    const [looked, setLooked] = useState<string | null>(null);
    const [checking, setChecking] = useState(false);
    const [provider, setProvider] = useState('');
    const [productId, setProductId] = useState('');
    const [phone, setPhone] = useState('');
    const [amount, setAmount] = useState('');
    const [confirming, setConfirming] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<BillPayment | null>(null);
    const [copied, setCopied] = useState(false);
    const [pending, setPending] = useState<BillPayment | null>(null);
    const [idemKey, setIdemKey] = useState(newKey);

    const ready = status !== null && status !== 'none' && status !== 'wallet';
    const loadHistory = () => billsService.history().then(setHistory).catch(() => undefined);
    useEffect(() => {
        billsService.status().then((s) => {
            if (s.needsWallet) return setStatus('wallet');
            if (!s.available) return setStatus('none');
            setStatus(s);
            loadHistory();
        }).catch(() => setStatus('none'));
    }, []);
    useEffect(() => {
        if (!ready) return;
        setProducts([]); setProvider(''); setProductId(''); setLooked(null); setConfirming(false); setError(null);
        billsService.products(category).then(setProducts).catch((e: any) => setError(e?.message ?? 'Could not load the products.'));
    }, [category, ready]);

    const providers = useMemo(() => [...new Set(products.map((p) => p.provider))].sort(), [products]);
    const choices = useMemo(() => products.filter((p) => p.provider === provider), [products, provider]);
    // With only one option there is nothing to choose: pick it.
    useEffect(() => { if (!provider && providers.length === 1) setProvider(providers[0]); }, [providers, provider]);
    useEffect(() => { if (provider && !productId && choices.length === 1) setProductId(choices[0].id); }, [choices, provider, productId]);

    // Saved recipients: numbers already paid successfully, newest first, one per number.
    const saved = useMemo(() => {
        const seen = new Set<string>(); const out: BillPayment[] = [];
        for (const p of history) {
            if (p.status !== 'SUCCESSFUL' || !p.category || !catOf(p.category)) continue;
            const k = `${p.category}:${p.account_number}`;
            if (seen.has(k)) continue;
            seen.add(k); out.push(p);
            if (out.length >= 8) break;
        }
        return out;
    }, [history]);
    const applySaved = (p: BillPayment, list: BillProduct[]) => {
        const prod = list.find((x) => x.id === p.product_id);
        if (prod) { setProvider(prod.provider); setProductId(prod.id); }
        setPhone(p.account_number); setLooked(null); setConfirming(false);
    };
    useEffect(() => {
        if (pending && products.length && pending.category === category) { applySaved(pending, products); setPending(null); }
    }, [pending, products, category]);
    const pickSaved = (p: BillPayment) => {
        setResult(null); setError(null); setAmount('');
        if (p.category === category && products.length) applySaved(p, products);
        else { setPending(p); setCategory(p.category as Category); }
    };

    const product = products.find((p) => p.id === productId) ?? null;
    const fixed = product?.amountType === 'fixed';
    const total = fixed ? product?.amount ?? 0 : Number(amount);
    const max = status && status !== 'none' && status !== 'wallet' ? status.maxAmount : 0;
    const needsCheck = !!product?.needsLookup;
    const validAccount = category !== 'airtime' && category !== 'data' ? phone.trim().length >= 4 : /^(\+?260|0)?\d{9}$/.test(phone.replace(/\s/g, ''));
    const canCheck = validAccount && !checking && (category !== 'electricity' || total >= 1);
    const canReview = !!product && validAccount && total >= 1 && total <= max && (!needsCheck || looked !== null);
    const cat = catOf(category)!;

    if (status === null) return <ActivityIndicator style={{ marginTop: 60 }} color={colors.textFaint} />;
    if (status === 'wallet') {
        return (
            <View style={s.soon}>
                <View style={[s.soonIcon, { backgroundColor: BLUE_SOFT }]}><Zap size={28} color={BLUE} /></View>
                <Text style={[s.soonTitle, { color: colors.text }]}>Activate your wallet to pay bills</Text>
                <Text style={s.soonSub}>Airtime, data, electricity, water and TV are paid from your MoneyWise wallet. Activate it in the Wallet tab, then come back here.</Text>
            </View>
        );
    }
    if (status === 'none') {
        return (
            <View style={s.soon}>
                <View style={s.soonIcon}><AlertCircle size={28} color={colors.borderStrong} /></View>
                <Text style={s.soonTitle}>Bill payments are coming soon</Text>
                <Text style={s.soonSub}>Stay tuned!</Text>
            </View>
        );
    }

    const pickCategory = (c: Category) => { if (c === category) return; setPhone(''); setAmount(''); setResult(null); setCategory(c); };
    const check = async () => {
        if (!product) return;
        setChecking(true); setError(null); setLooked(null);
        try { setLooked(describe(await billsService.lookup({ productId: product.id, accountNumber: phone, amount: total > 0 ? total : undefined }))); }
        catch (e: any) { setError(e?.message ?? 'Couldn’t find that account.'); }
        finally { setChecking(false); }
    };
    const pay = async () => {
        if (!product) return;
        setBusy(true); setError(null);
        try {
            const p = await billsService.pay({ productId: product.id, accountNumber: phone, amount: fixed ? undefined : total, idempotencyKey: idemKey });
            setResult(p); setConfirming(false); setIdemKey(newKey()); loadHistory();
            if (p.status === 'SUCCESSFUL') { setPhone(''); setAmount(''); setLooked(null); }
        } catch (e: any) {
            // A timeout isn't a failure: the same key is kept so trying again can never pay twice, but look at the list first.
            setError(`${e?.message ?? 'No answer.'} If it timed out, check the list below before trying again.`);
            setConfirming(false); loadHistory();
        } finally { setBusy(false); }
    };
    const copy = async (text: string) => { try { await Clipboard.setStringAsync(text); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* ignore */ } };

    const chip = (label: string, on: boolean, onPress: () => void) => (
        <Pressable key={label} onPress={onPress} style={[s.chip, on && s.chipOn]}><Text style={[s.chipText, on && s.chipTextOn]}>{label}</Text></Pressable>
    );
    const resultToken = result ? tokenOf(result) : null;
    const success = !!result && result.status === 'SUCCESSFUL';
    const reviewRows: [string, string][] = [['For', product?.name ?? ''], [cat.account, phone], ...(looked ? [['Name', looked] as [string, string]] : []), ['Amount', `K${total}`]];

    return (
        <View style={{ gap: 22 }}>
            <View>
                <Text style={s.h}>Bill payments</Text>
                <Text style={s.sub}>Pay for airtime, data, electricity, water and TV. Up to K{max} each time.{status.fromWallet && typeof status.walletAvailable === 'number' ? ` Paid from your wallet (K${Math.max(0, status.walletAvailable).toFixed(2)} available).` : ''}</Text>
            </View>
            {!status.canBuy && <Text style={s.note}>Only a workspace admin can buy bills. You can see the history.</Text>}

            {status.canBuy && success && result && (
                <View style={s.success}>
                    <View style={s.tick}><Check size={24} color="#fff" /></View>
                    <Text style={s.successAmt}>K{Number(result.amount).toFixed(2)} sent</Text>
                    <Text style={s.successSub}>{result.product_name} · {result.account_number}{nameOf(result) ? ` · ${nameOf(result)}` : ''}</Text>
                    {resultToken && (
                        <View style={s.tokenBox}>
                            <Text style={s.label}>Your token{resultToken.units ? ` · ${resultToken.units} units` : ''}</Text>
                            <Text selectable style={s.token}>{groupDigits(resultToken.code)}</Text>
                            <Pressable onPress={() => copy(resultToken.code)} style={s.copyBtn}>
                                {copied ? <Check size={13} color={colors.text} /> : <Copy size={13} color={colors.text} />}
                                <Text style={s.copyText}>{copied ? 'Copied' : 'Copy token'}</Text>
                            </Pressable>
                        </View>
                    )}
                    <Pressable onPress={() => setResult(null)} style={[s.cta, { alignSelf: 'stretch' }]}><Text style={s.ctaText}>Buy something else</Text></Pressable>
                </View>
            )}
            {status.canBuy && !!result && !success && (
                <View style={s.warnCard}>
                    <AlertCircle size={16} color="#B06000" />
                    <Text style={s.warnText}>{result.status.toLowerCase()}{result.failed_reason ? `: ${result.failed_reason}` : ''}. Check the list below before trying again.</Text>
                </View>
            )}

            {status.canBuy && !success && (
                <View style={{ gap: 22 }}>
                    <View style={{ gap: 8 }}>
                        <Text style={s.label}>What are you paying for?</Text>
                        <View style={s.tiles}>
                            {CATEGORIES.map(({ value, label, Icon }) => {
                                const on = value === category;
                                return (
                                    <Pressable key={value} onPress={() => pickCategory(value)} style={[s.tile, on && s.tileOn]}>
                                        <Icon size={20} color={on ? BLUE : colors.textMuted} />
                                        <Text numberOfLines={1} adjustsFontSizeToFit style={[s.tileText, on && { color: BLUE, fontFamily: fonts.bodyBold }]}>{label}</Text>
                                    </Pressable>
                                );
                            })}
                        </View>
                    </View>

                    {saved.length > 0 && (
                        <View style={{ gap: 8 }}>
                            <Text style={s.label}>Saved</Text>
                            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                                {saved.map((p) => {
                                    const c = catOf(p.category)!;
                                    const on = p.category === category && p.account_number === phone;
                                    return (
                                        <Pressable key={p.id} onPress={() => pickSaved(p)} style={[s.savedCard, on && s.tileOn]}>
                                            <View style={s.savedIcon}><c.Icon size={15} color={colors.textMuted} /></View>
                                            <View style={{ maxWidth: 120 }}>
                                                <Text numberOfLines={1} style={s.savedName}>{nameOf(p) ?? p.account_number}</Text>
                                                <Text numberOfLines={1} style={s.savedSub}>{nameOf(p) ? p.account_number : c.label}</Text>
                                            </View>
                                        </Pressable>
                                    );
                                })}
                            </ScrollView>
                        </View>
                    )}

                    {providers.length > 1 && (
                        <View style={{ gap: 8 }}>
                            <Text style={s.label}>{category === 'water' ? 'Water company' : category === 'tv' ? 'TV provider' : 'Network'}</Text>
                            <View style={s.chips}>{providers.map((p) => chip(p, p === provider, () => { setProvider(p); setProductId(''); setLooked(null); setConfirming(false); }))}</View>
                        </View>
                    )}

                    {!!provider && choices.length > 1 && (
                        <View style={{ gap: 8 }}>
                            <Text style={s.label}>Choose one</Text>
                            <ScrollView style={{ maxHeight: 260 }} nestedScrollEnabled contentContainerStyle={{ gap: 8 }}>
                                {choices.map((p) => {
                                    const on = p.id === productId;
                                    return (
                                        <Pressable key={p.id} onPress={() => { setProductId(p.id); setLooked(null); setConfirming(false); }} style={[s.option, on && s.optionOn]}>
                                            <Text style={[s.optionName, on && { fontFamily: fonts.bodyBold, color: '#041E49' }]} numberOfLines={2}>{p.name.replace(p.provider, '').trim() || p.name}</Text>
                                            <Text style={[s.optionPrice, on && { color: BLUE, fontFamily: fonts.bodyBold }]}>{p.amountType === 'fixed' ? `K${p.amount}` : 'Any amount'}</Text>
                                        </Pressable>
                                    );
                                })}
                            </ScrollView>
                        </View>
                    )}

                    {!!product && (
                        <View style={{ gap: 22 }}>
                            <View style={{ gap: 8 }}>
                                <Text style={s.label}>{cat.account}</Text>
                                <View>
                                    <TextInput style={[s.input, needsCheck && { paddingRight: 96 }]} keyboardType={category === 'airtime' || category === 'data' ? 'phone-pad' : 'default'} placeholder={cat.hint} placeholderTextColor={colors.textFaint} value={phone} onChangeText={(t) => { setPhone(t); setLooked(null); setConfirming(false); }} />
                                    {needsCheck && (
                                        <Pressable disabled={!canCheck} onPress={check} style={[s.checkBtn, !canCheck && { opacity: 0.4 }]}>
                                            {checking ? <ActivityIndicator size="small" color="#fff" /> : <Text style={s.checkText}>{looked ? 'Checked' : 'Check'}</Text>}
                                        </Pressable>
                                    )}
                                </View>
                                {needsCheck && category === 'electricity' && !(total >= 1) && <Text style={s.hint}>Enter the amount first, then check the meter.</Text>}
                                {looked !== null && (
                                    <View style={s.verified}><CheckCircle size={16} color={GREEN} /><Text style={s.verifiedText}>{looked}</Text></View>
                                )}
                            </View>

                            {!fixed && (
                                <View style={{ gap: 8 }}>
                                    <Text style={s.label}>Amount</Text>
                                    <View>
                                        <Text style={s.kPrefix}>K</Text>
                                        <TextInput style={[s.input, { paddingLeft: 36, fontFamily: fonts.bodyBold, fontSize: 18 }]} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={colors.textFaint} value={amount} onChangeText={(t) => { setAmount(t.replace(/[^\d.]/g, '')); if (category === 'electricity') setLooked(null); setConfirming(false); }} />
                                    </View>
                                    <View style={s.chips}>{QUICK_AMOUNTS.filter((a) => a <= max).map((a) => chip(`K${a}`, Number(amount) === a, () => { setAmount(String(a)); if (category === 'electricity') setLooked(null); setConfirming(false); }))}</View>
                                </View>
                            )}

                            {!confirming ? (
                                <Pressable disabled={!canReview} onPress={() => { setConfirming(true); setError(null); setResult(null); }} style={[s.cta, !canReview && { opacity: 0.4 }]}>
                                    <Text style={s.ctaText}>{total >= 1 ? `Review · K${total}` : 'Review'}</Text>
                                </Pressable>
                            ) : (
                                <View style={s.review}>
                                    <Text style={s.label}>Check before you pay</Text>
                                    {reviewRows.map(([k, v]) => (
                                        <View key={k} style={s.reviewRow}><Text style={s.reviewK}>{k}</Text><Text style={s.reviewV}>{v}</Text></View>
                                    ))}
                                    <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
                                        <Pressable disabled={busy} onPress={pay} style={[s.cta, { flex: 1 }, busy && { opacity: 0.6 }]}>
                                            {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.ctaText}>Pay K{total}</Text>}
                                        </Pressable>
                                        <Pressable disabled={busy} onPress={() => setConfirming(false)} style={s.backBtn}><Text style={s.backText}>Back</Text></Pressable>
                                    </View>
                                </View>
                            )}
                        </View>
                    )}
                    {!!error && <Text style={s.err}>{error}</Text>}
                </View>
            )}

            {history.length > 0 && (
                <View>
                    <Text style={[s.label, { marginBottom: 6 }]}>Recent</Text>
                    {history.map((p) => {
                        const t = tokenOf(p); const c = catOf(p.category);
                        return (
                            <View key={p.id} style={s.hist}>
                                <View style={s.savedIcon}>{c ? <c.Icon size={15} color={colors.textMuted} /> : <Smartphone size={15} color={colors.textMuted} />}</View>
                                <View style={{ flex: 1 }}>
                                    <Text style={s.histName} numberOfLines={1}>{p.product_name}</Text>
                                    <Text style={s.histSub}>{nameOf(p) ? `${nameOf(p)} · ` : ''}{p.account_number} · {new Date(p.created_at).toLocaleDateString()}</Text>
                                    {t && (
                                        <Pressable onPress={() => copy(t.code)} style={s.row}>
                                            <Text selectable style={[s.histSub, { color: BLUE, fontFamily: 'monospace', fontWeight: '700' }]}>{groupDigits(t.code)}</Text>
                                            <Copy size={12} color={colors.textFaint} />
                                        </Pressable>
                                    )}
                                </View>
                                <View style={{ alignItems: 'flex-end' }}>
                                    <Text style={s.histName}>K{Number(p.amount).toFixed(2)}</Text>
                                    <Text style={[s.histSub, { color: p.status === 'SUCCESSFUL' ? GREEN : p.status === 'FAILED' ? '#B3261E' : '#B06000' }]}>{p.status.toLowerCase()}</Text>
                                </View>
                            </View>
                        );
                    })}
                </View>
            )}
        </View>
    );
}

const s = StyleSheet.create({
    soon: { alignItems: 'center', justifyContent: 'center', paddingVertical: 80, paddingHorizontal: 32 },
    soonIcon: { width: 64, height: 64, borderRadius: 20, backgroundColor: colors.canvasAlt, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
    soonTitle: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.textFaint, marginBottom: 4 },
    soonSub: { fontFamily: fonts.bodyMedium, fontSize: 12, color: colors.borderStrong, textAlign: 'center' },
    h: { fontFamily: fonts.bodyBold, fontSize: 18, color: colors.text },
    sub: { fontFamily: fonts.bodyMedium, fontSize: 12, color: colors.textFaint, marginTop: 2 },
    note: { fontFamily: fonts.bodyMedium, fontSize: 12, color: '#92400E', backgroundColor: '#FFFBEB', borderRadius: radius.md, padding: 12 },
    label: { fontFamily: fonts.bodyBold, fontSize: 11, color: colors.textMuted, textTransform: 'uppercase', letterSpacing: 1.2 },
    hint: { fontFamily: fonts.bodyMedium, fontSize: 12, color: colors.textFaint },
    tiles: { flexDirection: 'row', gap: 8 },
    tile: { flex: 1, alignItems: 'center', gap: 6, paddingVertical: 12, paddingHorizontal: 2, borderRadius: 16, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: '#fff' },
    tileOn: { borderColor: BLUE, backgroundColor: BLUE_SOFT },
    tileText: { fontFamily: fonts.bodyMedium, fontSize: 11, color: colors.textMuted },
    savedCard: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 16, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: '#fff' },
    savedIcon: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#F1F3F4', alignItems: 'center', justifyContent: 'center' },
    savedName: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text },
    savedSub: { fontFamily: fonts.bodyMedium, fontSize: 11, color: colors.textFaint },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { paddingVertical: 9, paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: '#fff' },
    chipOn: { backgroundColor: BLUE_SOFT, borderColor: BLUE },
    chipText: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.text },
    chipTextOn: { fontFamily: fonts.bodyBold, color: BLUE },
    option: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 13, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: '#fff' },
    optionOn: { borderColor: BLUE, backgroundColor: BLUE_SOFT },
    optionName: { flex: 1, fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.text },
    optionPrice: { fontFamily: fonts.bodyMedium, fontSize: 12, color: colors.textFaint },
    input: { borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 13, fontFamily: fonts.bodyMedium, fontSize: 16, color: colors.text, backgroundColor: '#fff' },
    kPrefix: { position: 'absolute', left: 16, top: 14, zIndex: 1, fontFamily: fonts.bodyBold, fontSize: 18, color: colors.textMuted },
    checkBtn: { position: 'absolute', right: 8, top: 8, bottom: 8, minWidth: 76, borderRadius: 999, backgroundColor: BLUE, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
    checkText: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#fff' },
    verified: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#F3FBF5', borderRadius: 12, paddingVertical: 10, paddingHorizontal: 12 },
    verifiedText: { fontFamily: fonts.bodyBold, fontSize: 13, color: GREEN, flex: 1 },
    cta: { backgroundColor: BLUE, borderRadius: 999, paddingVertical: 15, alignItems: 'center' },
    ctaText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#fff' },
    review: { gap: 10, backgroundColor: '#F8FAFD', borderWidth: 1, borderColor: '#D3E3FD', borderRadius: 18, padding: 16 },
    reviewRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 16 },
    reviewK: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.textFaint },
    reviewV: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text, textAlign: 'right', flexShrink: 1 },
    backBtn: { borderRadius: 999, borderWidth: 1, borderColor: colors.borderStrong, paddingHorizontal: 22, alignItems: 'center', justifyContent: 'center' },
    backText: { fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.text },
    success: { alignItems: 'center', gap: 10, backgroundColor: '#F3FBF5', borderWidth: 1, borderColor: '#CDE8D5', borderRadius: 20, padding: 20 },
    tick: { width: 48, height: 48, borderRadius: 24, backgroundColor: GREEN, alignItems: 'center', justifyContent: 'center' },
    successAmt: { fontFamily: fonts.bodyBold, fontSize: 20, color: colors.text },
    successSub: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.textMuted, textAlign: 'center' },
    tokenBox: { alignSelf: 'stretch', alignItems: 'center', gap: 6, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderStyle: 'dashed', borderColor: 'rgba(20,108,46,0.4)', padding: 14 },
    token: { fontFamily: 'monospace', fontWeight: '700', fontSize: 20, letterSpacing: 1, color: colors.text, textAlign: 'center' },
    copyBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, borderWidth: 1, borderColor: colors.borderStrong, paddingVertical: 7, paddingHorizontal: 14 },
    copyText: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.text },
    warnCard: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: '#FFFBEB', borderRadius: 14, padding: 14 },
    warnText: { fontFamily: fonts.bodyMedium, fontSize: 13, color: '#B06000', flex: 1 },
    err: { fontFamily: fonts.bodyMedium, fontSize: 13, color: '#B3261E' },
    row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    hist: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.borderStrong, gap: 12 },
    histName: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    histSub: { fontFamily: fonts.bodyMedium, fontSize: 12, color: colors.textFaint },
});
