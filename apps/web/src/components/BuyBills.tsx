import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle, Loader2, Smartphone } from 'lucide-react';
import { billsService } from 'core';
import type { BillPayment, BillProduct, BillsStatus } from 'core';

const newKey = () => `bill-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const COMING_SOON = (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-[rgba(116,119,117,0.22)] py-16 text-center">
        <AlertCircle size={28} className="text-[#9AA0A6]" />
        <p className="mt-3 text-sm font-semibold text-[#3C4043]">Bill payments are coming soon</p>
        <p className="mt-1 text-xs text-[#80868B]">Stay tuned.</p>
    </div>
);

/** The Buy tab: bill payments (airtime for now). Shows "coming soon" unless the API says this workspace has it. */
const BuyBills: React.FC = () => {
    const [status, setStatus] = useState<BillsStatus | null | 'none'>(null);
    const [products, setProducts] = useState<BillProduct[]>([]);
    const [history, setHistory] = useState<BillPayment[]>([]);
    const [provider, setProvider] = useState('');
    const [productId, setProductId] = useState('');
    const [phone, setPhone] = useState('');
    const [amount, setAmount] = useState('');
    const [confirming, setConfirming] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<BillPayment | null>(null);
    const [idemKey, setIdemKey] = useState(newKey);

    const loadHistory = () => billsService.history().then(setHistory).catch(() => undefined);
    useEffect(() => {
        billsService.status().then(async (s) => {
            if (!s.available) return setStatus('none');
            setStatus(s);
            setProducts(await billsService.products());
            loadHistory();
        }).catch(() => setStatus('none'));
    }, []);

    const providers = useMemo(() => [...new Set(products.map((p) => p.provider))].sort(), [products]);
    const choices = useMemo(() => products.filter((p) => p.provider === provider), [products, provider]);
    const product = products.find((p) => p.id === productId) ?? null;
    const fixed = product?.amountType === 'fixed';
    const total = fixed ? product?.amount ?? 0 : Number(amount);
    const max = status && status !== 'none' ? status.maxAmount : 0;
    const canReview = !!product && /^(\+?260|0)?\d{9}$/.test(phone.replace(/\s/g, '')) && total >= 1 && total <= max;

    if (status === null) return <div className="flex justify-center py-16"><Loader2 className="animate-spin text-[#5F6368]" /></div>;
    if (status === 'none') return COMING_SOON;

    const pay = async () => {
        if (!product) return;
        setBusy(true); setError(null);
        try {
            const p = await billsService.pay({ productId: product.id, phone, amount: fixed ? undefined : total, idempotencyKey: idemKey });
            setResult(p); setConfirming(false); setIdemKey(newKey()); loadHistory();
        } catch (e: any) {
            // A timeout isn't a failure: the same key is kept, so trying again can never pay twice, but look at the list first.
            setError(`${e?.message ?? 'No answer.'} If it timed out, check the list below before trying again.`);
            setConfirming(false); loadHistory();
        } finally { setBusy(false); }
    };

    const field = 'mt-1 w-full rounded-xl border border-[#C4C7C5] bg-white px-3 py-2.5 text-sm text-[#1F1F1F] outline-none focus:border-[#0B57D0]';
    return (
        <div className="space-y-5">
            <div>
                <h2 className="text-lg font-bold text-[#1F1F1F]">Bill payments</h2>
                <p className="text-xs text-[#80868B]">Buy airtime. Limit K{max} per purchase.</p>
            </div>
            {!status.canBuy && <p className="rounded-xl bg-[#FEF7E0] p-3 text-xs text-[#B06000]">Only a workspace admin can buy bills. You can see the history.</p>}
            {status.canBuy && (
                <div className="space-y-4">
                    <label className="block text-sm font-medium text-[#3C4043]">Network
                        <select className={field} value={provider} onChange={(e) => { setProvider(e.target.value); setProductId(''); setConfirming(false); setResult(null); }}>
                            <option value="">Choose…</option>{providers.map((p) => <option key={p}>{p}</option>)}
                        </select>
                    </label>
                    {provider && (
                        <label className="block text-sm font-medium text-[#3C4043]">Product
                            <select className={field} value={productId} onChange={(e) => { setProductId(e.target.value); setConfirming(false); }}>
                                <option value="">Choose…</option>
                                {choices.map((p) => <option key={p.id} value={p.id}>{p.name}{p.amountType === 'fixed' ? ` — K${p.amount}` : ' — any amount'}</option>)}
                            </select>
                        </label>
                    )}
                    <label className="block text-sm font-medium text-[#3C4043]">Phone number
                        <input className={field} inputMode="tel" placeholder="097XXXXXXX" value={phone} onChange={(e) => { setPhone(e.target.value); setConfirming(false); }} />
                    </label>
                    {product && !fixed && (
                        <label className="block text-sm font-medium text-[#3C4043]">Amount (K)
                            <input className={field} inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setConfirming(false); }} />
                        </label>
                    )}
                    {!confirming ? (
                        <button type="button" disabled={!canReview} onClick={() => { setConfirming(true); setError(null); setResult(null); }} className="w-full rounded-full bg-[#0B57D0] py-3 text-sm font-semibold text-white disabled:opacity-40">Review</button>
                    ) : (
                        <div className="rounded-2xl bg-[#F8FAFD] p-4 text-sm text-[#1F1F1F]">
                            <p>Pay <b>K{total}</b> of <b>{product?.name}</b> to <b>{phone}</b>?</p>
                            <div className="mt-3 flex gap-2">
                                <button type="button" disabled={busy} onClick={pay} className="flex flex-1 items-center justify-center gap-2 rounded-full bg-[#0B57D0] py-2.5 font-semibold text-white disabled:opacity-50">{busy && <Loader2 size={14} className="animate-spin" />}Pay K{total}</button>
                                <button type="button" disabled={busy} onClick={() => setConfirming(false)} className="rounded-full border border-[#C4C7C5] px-5 py-2.5 text-[#3C4043]">Cancel</button>
                            </div>
                        </div>
                    )}
                    {error && <p className="flex items-start gap-2 text-sm text-[#B3261E]"><AlertCircle size={16} className="mt-0.5 shrink-0" />{error}</p>}
                    {result && (
                        <p className={`flex items-center gap-2 text-sm ${result.status === 'SUCCESSFUL' ? 'text-[#146C2E]' : 'text-[#B06000]'}`}>
                            {result.status === 'SUCCESSFUL' ? <CheckCircle size={16} /> : <AlertCircle size={16} />}
                            {result.status === 'SUCCESSFUL' ? `Sent K${result.amount} to ${result.account_number}.` : `${result.status}${result.failed_reason ? `: ${result.failed_reason}` : ''}`}
                        </p>
                    )}
                </div>
            )}
            {history.length > 0 && (
                <div>
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#5F6368]">Recent</p>
                    <ul className="divide-y divide-[#E9EEF6] rounded-2xl border border-[#E9EEF6]">
                        {history.map((p) => (
                            <li key={p.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                                <Smartphone size={16} className="shrink-0 text-[#5F6368]" />
                                <span className="min-w-0 flex-1"><span className="block truncate text-[#1F1F1F]">{p.product_name}</span><span className="text-xs text-[#80868B]">{p.account_number} · {new Date(p.created_at).toLocaleDateString()}</span></span>
                                <span className="text-right"><span className="block font-medium">K{Number(p.amount).toFixed(2)}</span><span className={`text-xs ${p.status === 'SUCCESSFUL' ? 'text-[#146C2E]' : p.status === 'FAILED' ? 'text-[#B3261E]' : 'text-[#B06000]'}`}>{p.status.toLowerCase()}</span></span>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    );
};

export default BuyBills;
