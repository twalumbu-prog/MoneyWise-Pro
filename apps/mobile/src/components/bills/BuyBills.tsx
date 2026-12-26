import { useEffect, useMemo, useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, ActivityIndicator, Alert } from 'react-native';
import { AlertCircle, CheckCircle } from 'lucide-react-native';
import { billsService } from 'core';
import type { BillPayment, BillProduct, BillsStatus } from 'core';
import { colors, fonts, radius } from '../../theme/tokens';

type Category = 'airtime' | 'data' | 'water' | 'tv' | 'electricity';
const CATEGORIES: { value: Category; label: string; account: string; hint: string }[] = [
    { value: 'airtime', label: 'Airtime', account: 'Phone number', hint: '097XXXXXXX' },
    { value: 'data', label: 'Data', account: 'Phone number', hint: '096XXXXXXX' },
    { value: 'water', label: 'Water', account: 'Account number', hint: 'Water account number' },
    { value: 'electricity', label: 'Electricity', account: 'Meter number', hint: 'ZESCO meter number' },
    { value: 'tv', label: 'TV', account: 'Smartcard number', hint: 'Smartcard / account number' },
];
const describe = (a: any): string => (typeof a === 'string' ? a : a?.providerData?.customerName || a?.accountName || a?.name || a?.customerName || a?.customer?.name || 'Account found');
const tokenText = (r: any): string => { const t = r?.last_response?.providerData?.tokens?.[0]; return t?.code ? ` Token: ${String(t.code).replace(/(\d{4})(?=\d)/g, '$1 ')} (${t.units} units)` : ''; };
const newKey = () => `bill-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** The Buy tab: bill payments (airtime for now). Shows "coming soon" unless the API says this workspace has it. */
export function BuyBills() {
    const [status, setStatus] = useState<BillsStatus | null | 'none'>(null);
    const [products, setProducts] = useState<BillProduct[]>([]);
    const [history, setHistory] = useState<BillPayment[]>([]);
    const [category, setCategory] = useState<Category>('airtime');
    const [looked, setLooked] = useState<string | null>(null);
    const [checking, setChecking] = useState(false);
    const [provider, setProvider] = useState('');
    const [productId, setProductId] = useState('');
    const [phone, setPhone] = useState('');
    const [amount, setAmount] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<BillPayment | null>(null);
    const [idemKey, setIdemKey] = useState(newKey);

    const loadHistory = () => billsService.history().then(setHistory).catch(() => undefined);
    useEffect(() => {
        billsService.status().then(async (s) => {
            if (!s.available) return setStatus('none');
            setStatus(s);
            loadHistory();
        }).catch(() => setStatus('none'));
    }, []);
    const ready = status !== null && status !== 'none';
    useEffect(() => {
        if (!ready) return;
        setProducts([]); setProvider(''); setProductId(''); setLooked(null); setResult(null); setError(null);
        billsService.products(category).then(setProducts).catch((e: any) => setError(e?.message ?? 'Could not load the products.'));
    }, [category, ready]);

    const providers = useMemo(() => [...new Set(products.map((p) => p.provider))].sort(), [products]);
    const choices = useMemo(() => products.filter((p) => p.provider === provider), [products, provider]);
    const product = products.find((p) => p.id === productId) ?? null;
    const fixed = product?.amountType === 'fixed';
    const total = fixed ? product?.amount ?? 0 : Number(amount);
    const max = status && status !== 'none' ? status.maxAmount : 0;
    const needsCheck = !!product?.needsLookup;
    const validAccount = category !== 'airtime' && category !== 'data' ? phone.trim().length >= 4 : /^(\+?260|0)?\d{9}$/.test(phone.replace(/\s/g, ''));
    const canReview = !!product && validAccount && total >= 1 && total <= max && (!needsCheck || looked !== null);
    const cat = CATEGORIES.find((c) => c.value === category)!;

    if (status === null) return <ActivityIndicator style={{ marginTop: 60 }} color={colors.textFaint} />;
    if (status === 'none') {
        return (
            <View style={s.soon}>
                <View style={s.soonIcon}><AlertCircle size={28} color={colors.borderStrong} /></View>
                <Text style={s.soonTitle}>Bill payments are coming soon</Text>
                <Text style={s.soonSub}>Stay tuned!</Text>
            </View>
        );
    }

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
            setResult(p); setIdemKey(newKey()); loadHistory();
        } catch (e: any) {
            // A timeout isn't a failure: the same key is kept so trying again can never pay twice, but look at the list first.
            setError(`${e?.message ?? 'No answer.'} If it timed out, check the list below before trying again.`);
            loadHistory();
        } finally { setBusy(false); }
    };
    const review = () => {
        setError(null); setResult(null);
        Alert.alert('Confirm', `Pay K${total} of ${product?.name} for ${phone}${looked ? ` (${looked})` : ''}?`, [{ text: 'Cancel', style: 'cancel' }, { text: `Pay K${total}`, onPress: pay }]);
    };

    const chip = (label: string, on: boolean, onPress: () => void) => (
        <Pressable key={label} onPress={onPress} style={[s.chip, on && s.chipOn]}><Text style={[s.chipText, on && s.chipTextOn]}>{label}</Text></Pressable>
    );
    return (
        <View style={{ gap: 18 }}>
            <View>
                <Text style={s.h}>Bill payments</Text>
                <Text style={s.sub}>Airtime, data, water and TV. Limit K{max} per purchase.</Text>
            </View>
            {!status.canBuy && <Text style={s.note}>Only a workspace admin can buy bills. You can see the history.</Text>}
            {status.canBuy && (
                <View style={{ gap: 14 }}>
                    <View style={s.chips}>{CATEGORIES.map((c) => chip(c.label, c.value === category, () => setCategory(c.value)))}</View>
                    <Text style={s.label}>{category === 'water' ? 'Water company' : category === 'tv' ? 'TV provider' : category === 'electricity' ? 'Utility' : 'Network'}</Text>
                    <View style={s.chips}>{providers.map((p) => chip(p, p === provider, () => { setProvider(p); setProductId(''); setLooked(null); setResult(null); }))}</View>
                    {!!provider && <>
                        <Text style={s.label}>Product</Text>
                        <View style={s.chips}>{choices.map((p) => chip(`${p.name.replace(p.provider, '').trim() || p.name}${p.amountType === 'fixed' ? ` · K${p.amount}` : ''}`, p.id === productId, () => { setProductId(p.id); setLooked(null); }))}</View>
                    </>}
                    <Text style={s.label}>{cat.account}</Text>
                    <TextInput style={s.input} keyboardType={category === 'airtime' || category === 'data' ? 'phone-pad' : 'default'} placeholder={cat.hint} placeholderTextColor={colors.borderStrong} value={phone} onChangeText={(t) => { setPhone(t); setLooked(null); }} />
                    {needsCheck && <>
                        <Pressable disabled={!validAccount || checking || (category === 'electricity' && !(total >= 1))} onPress={check} style={[s.outline, (!validAccount || checking || (category === 'electricity' && !(total >= 1))) && { opacity: 0.4 }]}>
                            {checking ? <ActivityIndicator color="#0B57D0" /> : <Text style={s.outlineText}>Check account</Text>}
                        </Pressable>
                        {looked !== null && <View style={s.row}><CheckCircle size={16} color="#146C2E" /><Text style={{ fontFamily: fonts.bodyMedium, fontSize: 13, color: '#146C2E', flex: 1 }}>{looked}</Text></View>}
                    </>}
                    {!!product && !fixed && <>
                        <Text style={s.label}>Amount (K)</Text>
                        <TextInput style={s.input} keyboardType="decimal-pad" value={amount} onChangeText={(t) => { setAmount(t); if (category === 'electricity') setLooked(null); }} />
                    </>}
                    <Pressable disabled={!canReview || busy} onPress={review} style={[s.cta, (!canReview || busy) && { opacity: 0.4 }]}>
                        {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.ctaText}>Review</Text>}
                    </Pressable>
                    {!!error && <Text style={s.err}>{error}</Text>}
                    {!!result && (
                        <View style={s.row}>
                            {result.status === 'SUCCESSFUL' ? <CheckCircle size={16} color="#146C2E" /> : <AlertCircle size={16} color="#B06000" />}
                            <Text style={{ fontFamily: fonts.bodyMedium, fontSize: 13, color: result.status === 'SUCCESSFUL' ? '#146C2E' : '#B06000', flex: 1 }}>
                                {result.status === 'SUCCESSFUL' ? `Sent K${result.amount} to ${result.account_number}.${tokenText(result)}` : `${result.status}${result.failed_reason ? `: ${result.failed_reason}` : ''}`}
                            </Text>
                        </View>
                    )}
                </View>
            )}
            {history.length > 0 && (
                <View>
                    <Text style={[s.label, { marginBottom: 6 }]}>Recent</Text>
                    {history.map((p) => (
                        <View key={p.id} style={s.hist}>
                            <View style={{ flex: 1 }}>
                                <Text style={s.histName} numberOfLines={1}>{p.product_name}</Text>
                                <Text style={s.histSub}>{p.account_number} · {new Date(p.created_at).toLocaleDateString()}</Text>
                                {!!tokenText(p) && <Text selectable style={[s.histSub, { color: '#0B57D0', fontFamily: 'monospace' }]}>{tokenText(p).trim()}</Text>}
                            </View>
                            <View style={{ alignItems: 'flex-end' }}>
                                <Text style={s.histName}>K{Number(p.amount).toFixed(2)}</Text>
                                <Text style={[s.histSub, { color: p.status === 'SUCCESSFUL' ? '#146C2E' : p.status === 'FAILED' ? '#B3261E' : '#B06000' }]}>{p.status.toLowerCase()}</Text>
                            </View>
                        </View>
                    ))}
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
    label: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.textFaint, textTransform: 'uppercase', letterSpacing: 1 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { paddingVertical: 9, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: colors.borderStrong },
    chipOn: { backgroundColor: '#D3E3FD', borderColor: '#0B57D0' },
    chipText: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.text },
    chipTextOn: { fontFamily: fonts.bodyBold, color: '#041E49' },
    input: { borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 12, fontFamily: fonts.bodyMedium, fontSize: 15, color: colors.text },
    outline: { borderWidth: 1, borderColor: '#0B57D0', borderRadius: 999, paddingVertical: 12, alignItems: 'center' },
    outlineText: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#0B57D0' },
    cta: { backgroundColor: '#0B57D0', borderRadius: 999, paddingVertical: 14, alignItems: 'center' },
    ctaText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#fff' },
    err: { fontFamily: fonts.bodyMedium, fontSize: 13, color: '#B3261E' },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    hist: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.borderStrong, gap: 12 },
    histName: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    histSub: { fontFamily: fonts.bodyMedium, fontSize: 12, color: colors.textFaint },
});
