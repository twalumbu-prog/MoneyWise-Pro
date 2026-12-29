import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Check, CheckCircle, Copy, Droplets, Loader2, Smartphone, Tv, Wifi, Zap } from 'lucide-react';
import { billsService } from 'core';
import type { BillPayment, BillProduct, BillsStatus } from 'core';

type Category = 'airtime' | 'data' | 'water' | 'tv' | 'electricity';
const CATEGORIES: { value: Category; label: string; account: string; hint: string; Icon: React.ElementType }[] = [
    { value: 'airtime', label: 'Airtime', account: 'Phone number', hint: '097XXXXXXX', Icon: Smartphone },
    { value: 'data', label: 'Data', account: 'Phone number', hint: '096XXXXXXX', Icon: Wifi },
    { value: 'electricity', label: 'Electricity', account: 'Meter number', hint: 'ZESCO meter number', Icon: Zap },
    { value: 'water', label: 'Water', account: 'Account number', hint: 'Water account number', Icon: Droplets },
    { value: 'tv', label: 'TV', account: 'Smartcard number', hint: 'Smartcard / account number', Icon: Tv },
];
const QUICK_AMOUNTS = [10, 20, 50, 100, 200];

const newKey = () => `bill-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const describe = (a: any): string => (typeof a === 'string' ? a : a?.providerData?.customerName || a?.accountName || a?.name || a?.customerName || a?.customer?.name || 'Account found');
const groupDigits = (s: string) => String(s).replace(/(\d{4})(?=\d)/g, '$1 ');
const tokenOf = (r: any): { code: string; units: string } | null => { const t = r?.last_response?.providerData?.tokens?.[0]; return t?.code ? { code: String(t.code), units: String(t.units ?? '') } : null; };
const nameOf = (r: any): string | null => r?.last_response?.providerData?.customerName ?? null;
const catOf = (c?: string) => CATEGORIES.find((x) => x.value === c);

const COMING_SOON = (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-[rgba(116,119,117,0.22)] py-16 text-center">
        <AlertCircle size={28} className="text-[#9AA0A6]" />
        <p className="mt-3 text-sm font-semibold text-[#3C4043]">Bill payments are coming soon</p>
        <p className="mt-1 text-xs text-[#80868B]">Stay tuned.</p>
    </div>
);

const ACTIVATE = (
    <div className="flex flex-col items-center rounded-2xl border border-[#D3E3FD] bg-[#F8FAFD] px-6 py-14 text-center">
        <Zap size={28} className="text-[#0B57D0]" />
        <p className="mt-3 text-sm font-bold text-[#1F1F1F]">Activate your wallet to pay bills</p>
        <p className="mt-1 max-w-xs text-xs text-[#5F6368]">Airtime, data, electricity, water and TV are paid from your MoneyWise wallet. Activate it from the Wallet page, then come back here.</p>
    </div>
);

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
    <div className="space-y-2">
        <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#5F6368]">{title}</p>
        {children}
    </div>
);

/** The Buy tab: airtime, data, electricity, water and TV. Shows "coming soon" unless the API says this workspace has it. */
const BuyBills: React.FC = () => {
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

    // Saved recipients: the people and numbers already paid successfully, newest first, one per number.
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

    if (status === null) return <div className="flex justify-center py-16"><Loader2 className="animate-spin text-[#5F6368]" /></div>;
    if (status === 'none') return COMING_SOON;
    if (status === 'wallet') return ACTIVATE;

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
            // A timeout isn't a failure: the same key is kept, so trying again can never pay twice, but look at the list first.
            setError(`${e?.message ?? 'No answer.'} If it timed out, check the list below before trying again.`);
            setConfirming(false); loadHistory();
        } finally { setBusy(false); }
    };
    const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* ignore */ } };

    const field = 'w-full rounded-xl border border-[#DADCE0] bg-white px-4 py-3 text-[15px] text-[#1F1F1F] outline-none transition focus:border-[#0B57D0] focus:ring-2 focus:ring-[#D3E3FD]';
    const resultToken = result ? tokenOf(result) : null;

    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-lg font-bold text-[#1F1F1F]">Bill payments</h2>
                <p className="text-xs text-[#80868B]">Pay for airtime, data, electricity, water and TV. Up to K{max} each time.{status.fromWallet && typeof status.walletAvailable === 'number' ? ` Paid from your wallet (K${Math.max(0, status.walletAvailable).toFixed(2)} available).` : ''}</p>
            </div>
            {!status.canBuy && <p className="rounded-xl bg-[#FEF7E0] p-3 text-xs text-[#B06000]">Only a workspace admin can buy bills. You can see the history.</p>}

            {status.canBuy && result && result.status === 'SUCCESSFUL' && (
                <div className="space-y-4 rounded-2xl border border-[#CDE8D5] bg-[#F3FBF5] p-5 text-center">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#146C2E] text-white"><Check size={24} /></div>
                    <div>
                        <p className="text-lg font-bold text-[#1F1F1F]">K{Number(result.amount).toFixed(2)} sent</p>
                        <p className="text-sm text-[#5F6368]">{result.product_name} · {result.account_number}{nameOf(result) ? ` · ${nameOf(result)}` : ''}</p>
                    </div>
                    {resultToken && (
                        <div className="rounded-xl border border-dashed border-[#146C2E]/40 bg-white p-4">
                            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#5F6368]">Your token{resultToken.units ? ` · ${resultToken.units} units` : ''}</p>
                            <p className="mt-1 select-all font-mono text-xl font-bold tracking-wider text-[#1F1F1F]">{groupDigits(resultToken.code)}</p>
                            <button type="button" onClick={() => copy(resultToken.code)} className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] px-4 py-1.5 text-xs font-semibold text-[#3C4043]">
                                {copied ? <Check size={13} /> : <Copy size={13} />}{copied ? 'Copied' : 'Copy token'}
                            </button>
                        </div>
                    )}
                    <button type="button" onClick={() => setResult(null)} className="w-full rounded-full bg-[#0B57D0] py-3 text-sm font-semibold text-white">Buy something else</button>
                </div>
            )}
            {status.canBuy && result && result.status !== 'SUCCESSFUL' && (
                <div className="flex items-start gap-2 rounded-2xl bg-[#FEF7E0] p-4 text-sm text-[#B06000]">
                    <AlertCircle size={16} className="mt-0.5 shrink-0" />
                    <span>{result.status.toLowerCase()}{result.failed_reason ? `: ${result.failed_reason}` : ''}. Check the list below before trying again.</span>
                </div>
            )}

            {status.canBuy && !(result && result.status === 'SUCCESSFUL') && (
                <div className="space-y-6">
                    <Section title="What are you paying for?">
                        <div className="grid grid-cols-5 gap-2">
                            {CATEGORIES.map(({ value, label, Icon }) => {
                                const on = value === category;
                                return (
                                    <button key={value} type="button" onClick={() => pickCategory(value)} className={`flex flex-col items-center gap-1.5 rounded-2xl border px-1 py-3 text-[12px] transition ${on ? 'border-[#0B57D0] bg-[#EAF1FE] font-bold text-[#0B57D0]' : 'border-[#E3E5E8] bg-white text-[#5F6368] hover:border-[#C4C7C5]'}`}>
                                        <Icon size={20} />{label}
                                    </button>
                                );
                            })}
                        </div>
                    </Section>

                    {saved.length > 0 && (
                        <Section title="Saved">
                            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
                                {saved.map((p) => {
                                    const c = catOf(p.category)!;
                                    const on = p.category === category && p.account_number === phone;
                                    return (
                                        <button key={p.id} type="button" onClick={() => pickSaved(p)} className={`flex min-w-[150px] shrink-0 items-center gap-2.5 rounded-2xl border px-3 py-2.5 text-left transition ${on ? 'border-[#0B57D0] bg-[#EAF1FE]' : 'border-[#E3E5E8] bg-white hover:border-[#C4C7C5]'}`}>
                                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#F1F3F4] text-[#5F6368]"><c.Icon size={15} /></span>
                                            <span className="min-w-0"><span className="block truncate text-[13px] font-semibold text-[#1F1F1F]">{nameOf(p) ?? p.account_number}</span><span className="block truncate text-[11px] text-[#80868B]">{nameOf(p) ? p.account_number : c.label}</span></span>
                                        </button>
                                    );
                                })}
                            </div>
                        </Section>
                    )}

                    {providers.length > 1 && (
                        <Section title={category === 'water' ? 'Water company' : category === 'tv' ? 'TV provider' : 'Network'}>
                            <div className="flex flex-wrap gap-2">
                                {providers.map((p) => (
                                    <button key={p} type="button" onClick={() => { setProvider(p); setProductId(''); setLooked(null); setConfirming(false); }} className={`rounded-full border px-4 py-2 text-sm ${p === provider ? 'border-[#0B57D0] bg-[#EAF1FE] font-bold text-[#0B57D0]' : 'border-[#DADCE0] text-[#3C4043]'}`}>{p}</button>
                                ))}
                            </div>
                        </Section>
                    )}

                    {provider && choices.length > 1 && (
                        <Section title="Choose one">
                            <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                                {choices.map((p) => {
                                    const on = p.id === productId;
                                    return (
                                        <button key={p.id} type="button" onClick={() => { setProductId(p.id); setLooked(null); setConfirming(false); }} className={`flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left text-sm transition ${on ? 'border-[#0B57D0] bg-[#EAF1FE]' : 'border-[#E3E5E8] bg-white hover:border-[#C4C7C5]'}`}>
                                            <span className={on ? 'font-semibold text-[#041E49]' : 'text-[#1F1F1F]'}>{p.name.replace(p.provider, '').trim() || p.name}</span>
                                            <span className={`shrink-0 text-xs ${on ? 'font-bold text-[#0B57D0]' : 'text-[#80868B]'}`}>{p.amountType === 'fixed' ? `K${p.amount}` : 'Any amount'}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        </Section>
                    )}

                    {product && (
                        <>
                            <Section title={cat.account}>
                                <div className="relative">
                                    <input className={`${field} ${needsCheck ? 'pr-28' : ''}`} inputMode={category === 'airtime' || category === 'data' ? 'tel' : 'text'} placeholder={cat.hint} value={phone} onChange={(e) => { setPhone(e.target.value); setLooked(null); setConfirming(false); }} />
                                    {needsCheck && (
                                        <button type="button" disabled={!canCheck} onClick={check} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-[#0B57D0] px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-40">{checking ? 'Checking…' : looked ? 'Checked' : 'Check'}</button>
                                    )}
                                </div>
                                {needsCheck && category === 'electricity' && !(total >= 1) && <p className="text-xs text-[#80868B]">Enter the amount first, then check the meter.</p>}
                                {looked !== null && (
                                    <p className="flex items-center gap-2 rounded-xl bg-[#F3FBF5] px-3 py-2 text-sm font-semibold text-[#146C2E]"><CheckCircle size={16} />{looked}</p>
                                )}
                            </Section>

                            {!fixed && (
                                <Section title="Amount">
                                    <div className="relative">
                                        <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[15px] font-semibold text-[#5F6368]">K</span>
                                        <input className={`${field} pl-9 text-lg font-bold`} inputMode="decimal" placeholder="0" value={amount} onChange={(e) => { setAmount(e.target.value.replace(/[^\d.]/g, '')); if (category === 'electricity') setLooked(null); setConfirming(false); }} />
                                    </div>
                                    <div className="flex flex-wrap gap-2">
                                        {QUICK_AMOUNTS.filter((a) => a <= max).map((a) => (
                                            <button key={a} type="button" onClick={() => { setAmount(String(a)); if (category === 'electricity') setLooked(null); setConfirming(false); }} className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold ${Number(amount) === a ? 'border-[#0B57D0] bg-[#EAF1FE] text-[#0B57D0]' : 'border-[#DADCE0] text-[#3C4043]'}`}>K{a}</button>
                                        ))}
                                    </div>
                                </Section>
                            )}

                            {!confirming ? (
                                <button type="button" disabled={!canReview} onClick={() => { setConfirming(true); setError(null); setResult(null); }} className="w-full rounded-full bg-[#0B57D0] py-3.5 text-sm font-semibold text-white disabled:opacity-40">{total >= 1 ? `Review · K${total}` : 'Review'}</button>
                            ) : (
                                <div className="space-y-3 rounded-2xl border border-[#D3E3FD] bg-[#F8FAFD] p-4 text-sm">
                                    <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#5F6368]">Check before you pay</p>
                                    <dl className="space-y-2">
                                        {[['For', product.name], [cat.account, phone], ...(looked ? [['Name', looked]] : []), ['Amount', `K${total}`]].map(([k, v]) => (
                                            <div key={k} className="flex justify-between gap-4"><dt className="text-[#80868B]">{k}</dt><dd className="text-right font-semibold text-[#1F1F1F]">{v}</dd></div>
                                        ))}
                                    </dl>
                                    <div className="flex gap-2 pt-1">
                                        <button type="button" disabled={busy} onClick={pay} className="flex flex-1 items-center justify-center gap-2 rounded-full bg-[#0B57D0] py-3 font-semibold text-white disabled:opacity-50">{busy && <Loader2 size={14} className="animate-spin" />}Pay K{total}</button>
                                        <button type="button" disabled={busy} onClick={() => setConfirming(false)} className="rounded-full border border-[#C4C7C5] px-5 py-3 text-[#3C4043]">Back</button>
                                    </div>
                                </div>
                            )}
                        </>
                    )}
                    {error && <p className="flex items-start gap-2 text-sm text-[#B3261E]"><AlertCircle size={16} className="mt-0.5 shrink-0" />{error}</p>}
                </div>
            )}

            {history.length > 0 && (
                <Section title="Recent">
                    <ul className="divide-y divide-[#E9EEF6] rounded-2xl border border-[#E9EEF6]">
                        {history.map((p) => {
                            const t = tokenOf(p); const c = catOf(p.category);
                            return (
                                <li key={p.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#F1F3F4] text-[#5F6368]">{c ? <c.Icon size={15} /> : <Smartphone size={15} />}</span>
                                    <span className="min-w-0 flex-1">
                                        <span className="block truncate text-[#1F1F1F]">{p.product_name}</span>
                                        <span className="text-xs text-[#80868B]">{nameOf(p) ? `${nameOf(p)} · ` : ''}{p.account_number} · {new Date(p.created_at).toLocaleDateString()}</span>
                                        {t && <span className="mt-0.5 flex items-center gap-2"><span className="select-text font-mono text-xs font-semibold text-[#0B57D0]">{groupDigits(t.code)}</span><button type="button" onClick={() => copy(t.code)} className="text-[#80868B] hover:text-[#0B57D0]" aria-label="Copy token"><Copy size={12} /></button></span>}
                                    </span>
                                    <span className="text-right"><span className="block font-medium">K{Number(p.amount).toFixed(2)}</span><span className={`text-xs ${p.status === 'SUCCESSFUL' ? 'text-[#146C2E]' : p.status === 'FAILED' ? 'text-[#B3261E]' : 'text-[#B06000]'}`}>{p.status.toLowerCase()}</span></span>
                                </li>
                            );
                        })}
                    </ul>
                </Section>
            )}
        </div>
    );
};

export default BuyBills;
