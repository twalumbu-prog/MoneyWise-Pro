import { useEffect, useMemo, useState } from 'react';
import { Receipt, Loader2, CheckCircle2, XCircle, AlertTriangle } from 'lucide-react';
import { apiGet, apiPost } from '../lib/api';

interface Product { id: string; name: string; category: string; provider: string; type: string; amountType: string; amount: number | null; needsLookup: boolean }
interface Payment { id: string; product_name: string; account_number: string; amount: number | string; status: string; failed_reason: string | null; lenco_reference: string | null; created_at: string }
interface Setup { ready: boolean; missing: string[]; maxAmount: number }

const newKey = () => `bill-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const STATUS_STYLE: Record<string, string> = { SUCCESSFUL: 'text-emerald-600', FAILED: 'text-red-600', PENDING: 'text-amber-600', UNKNOWN: 'text-amber-600', CREATED: 'text-slate-500' };

export default function BillPayments() {
    const [setup, setSetup] = useState<Setup | null>(null);
    const [products, setProducts] = useState<Product[]>([]);
    const [payments, setPayments] = useState<Payment[]>([]);
    const [provider, setProvider] = useState('');
    const [productId, setProductId] = useState('');
    const [phone, setPhone] = useState('');
    const [amount, setAmount] = useState('5');
    const [confirming, setConfirming] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<Payment | null>(null);
    // One key per form attempt: pressing Pay twice (or a retry after a timeout) returns the same payment instead of paying again.
    const [idemKey, setIdemKey] = useState(newKey);

    const loadPayments = () => apiGet<{ payments: Payment[] }>('/lenco-bills/payments').then((r) => setPayments(r.payments)).catch(() => undefined);

    useEffect(() => {
        apiGet<Setup>('/lenco-bills/setup').then(async (s) => {
            setSetup(s);
            if (!s.ready) return;
            try { setProducts((await apiGet<{ products: Product[] }>('/lenco-bills/products?category=airtime')).products); }
            catch (e: any) { setError(e?.message ?? 'Could not load the products.'); }
            loadPayments();
        }).catch((e) => setError(e?.message ?? 'Could not check the setup.'));
    }, []);

    const providers = useMemo(() => [...new Set(products.map((p) => p.provider))].sort(), [products]);
    const choices = useMemo(() => products.filter((p) => p.provider === provider), [products, provider]);
    const product = products.find((p) => p.id === productId) ?? null;
    const fixed = product?.amountType === 'fixed';
    const shownAmount = fixed ? product?.amount ?? 0 : Number(amount);
    const validPhone = /^(\+?260|0)?\d{9}$/.test(phone.replace(/\s/g, ''));
    const canReview = !!product && validPhone && shownAmount >= 1 && (!setup || shownAmount <= setup.maxAmount);

    const pay = async () => {
        if (!product) return;
        setBusy(true); setError(null);
        try {
            const r = await apiPost<{ payment: Payment }>('/lenco-bills/payments', { productId: product.id, phone, amount: fixed ? undefined : Number(amount), idempotencyKey: idemKey }, 60000);
            setResult(r.payment); setConfirming(false); setIdemKey(newKey()); loadPayments();
        } catch (e: any) {
            // A timeout does not mean it failed. Keep the same key so pressing Pay again can never pay twice, and check the list.
            setError(`${e?.message ?? 'No answer.'} If this was a timeout, check the list below before trying again.`);
            setConfirming(false); loadPayments();
        } finally { setBusy(false); }
    };

    return (
        <div className="mx-auto max-w-3xl space-y-6">
            <div className="flex items-center gap-2"><Receipt className="h-5 w-5 text-brand-navy" /><h1 className="text-xl font-semibold text-brand-navy">Bill payments</h1></div>

            {setup && !setup.ready && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
                    <div className="flex items-center gap-2 font-medium"><AlertTriangle className="h-4 w-4" />Bill payments aren’t switched on</div>
                    <p className="mt-1">Missing on the API: {setup.missing.join(', ')}</p>
                </div>
            )}

            {setup?.ready && (
                <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
                    <p className="text-sm text-slate-500">Airtime top-up from the Blue Opus Lenco account. This spends real money. Limit K{setup.maxAmount} per purchase.</p>
                    <label className="block text-sm">Network
                        <select className="mt-1 w-full rounded-md border border-slate-300 p-2" value={provider} onChange={(e) => { setProvider(e.target.value); setProductId(''); setResult(null); setConfirming(false); }}>
                            <option value="">Choose…</option>
                            {providers.map((p) => <option key={p}>{p}</option>)}
                        </select>
                    </label>
                    {provider && (
                        <label className="block text-sm">Product
                            <select className="mt-1 w-full rounded-md border border-slate-300 p-2" value={productId} onChange={(e) => { setProductId(e.target.value); setConfirming(false); }}>
                                <option value="">Choose…</option>
                                {choices.map((p) => <option key={p.id} value={p.id}>{p.name}{p.amountType === 'fixed' ? ` — K${p.amount}` : ' — any amount'}</option>)}
                            </select>
                        </label>
                    )}
                    <label className="block text-sm">Phone number
                        <input className="mt-1 w-full rounded-md border border-slate-300 p-2" inputMode="tel" placeholder="097XXXXXXX" value={phone} onChange={(e) => { setPhone(e.target.value); setConfirming(false); }} />
                    </label>
                    {product && !fixed && (
                        <label className="block text-sm">Amount (K)
                            <input className="mt-1 w-full rounded-md border border-slate-300 p-2" inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setConfirming(false); }} />
                        </label>
                    )}

                    {!confirming ? (
                        <button disabled={!canReview} onClick={() => { setConfirming(true); setError(null); setResult(null); }} className="rounded-md bg-brand-navy px-4 py-2 text-sm font-medium text-white disabled:opacity-40">Review</button>
                    ) : (
                        <div className="rounded-md border border-slate-200 bg-slate-50 p-4 text-sm">
                            <p>Pay <b>K{shownAmount}</b> of <b>{product?.name}</b> to <b>{phone}</b>?</p>
                            <div className="mt-3 flex gap-2">
                                <button disabled={busy} onClick={pay} className="flex items-center gap-2 rounded-md bg-emerald-600 px-4 py-2 font-medium text-white disabled:opacity-50">{busy && <Loader2 className="h-4 w-4 animate-spin" />}Pay K{shownAmount}</button>
                                <button disabled={busy} onClick={() => setConfirming(false)} className="rounded-md border border-slate-300 px-4 py-2">Cancel</button>
                            </div>
                        </div>
                    )}

                    {error && <p className="flex items-start gap-2 text-sm text-red-600"><XCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</p>}
                    {result && (
                        <p className={`flex items-center gap-2 text-sm ${STATUS_STYLE[result.status] ?? ''}`}>
                            {result.status === 'SUCCESSFUL' ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
                            {result.status === 'SUCCESSFUL' ? `Sent K${result.amount} to ${result.account_number}.` : `${result.status}${result.failed_reason ? `: ${result.failed_reason}` : ''}`}
                        </p>
                    )}
                </div>
            )}

            <div className="rounded-lg border border-slate-200 bg-white p-5">
                <h2 className="mb-3 text-sm font-semibold text-brand-navy">Recent payments</h2>
                {payments.length === 0 ? <p className="text-sm text-slate-400">None yet.</p> : (
                    <table className="w-full text-sm">
                        <thead><tr className="text-left text-xs text-slate-400"><th className="pb-2">When</th><th>Product</th><th>Number</th><th className="text-right">Amount</th><th className="text-right">Status</th></tr></thead>
                        <tbody>{payments.map((p) => (
                            <tr key={p.id} className="border-t border-slate-100">
                                <td className="py-2 text-slate-500">{new Date(p.created_at).toLocaleString()}</td><td>{p.product_name}</td><td>{p.account_number}</td>
                                <td className="text-right">K{Number(p.amount).toFixed(2)}</td><td className={`text-right font-medium ${STATUS_STYLE[p.status] ?? ''}`} title={p.failed_reason ?? ''}>{p.status}</td>
                            </tr>
                        ))}</tbody>
                    </table>
                )}
            </div>
        </div>
    );
}
