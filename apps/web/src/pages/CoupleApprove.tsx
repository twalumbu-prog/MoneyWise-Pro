import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Loader2, ShieldCheck, Link2Off, CheckCircle2, XCircle, AlertCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';

const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:3000').replace(/\/$/, '');

interface Approval {
    id: string;
    kind: 'WITHDRAW' | 'UNPROTECT' | 'LEAVE';
    status: 'PENDING' | 'APPROVED' | 'DECLINED' | 'USED' | 'EXPIRED';
    goalName: string | null;
    amount: number | null;
    requesterName: string;
    isApprover: boolean;
    expiresAt: string;
}

const kwacha = (n: number) => `K${n.toLocaleString('en-ZM', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * The page behind the email link (moneywise.blueopus.cloud/couple/approve/ID): sign in, see what your partner is asking, approve or decline.
 * The request is only open for 15 minutes, and only the partner it was sent to can answer it.
 */
export const CoupleApprove: React.FC = () => {
    const { id = '' } = useParams<{ id: string }>();
    const { session, loading: authLoading, signInWithPassword } = useAuth() as any;
    const [approval, setApproval] = useState<Approval | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [identifier, setIdentifier] = useState('');
    const [password, setPassword] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const call = useCallback(async (path: string, init?: RequestInit) => {
        const { data } = await supabase.auth.getSession();
        const res = await fetch(`${API_URL}${path}`, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token}`, ...(init?.headers || {}) } });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || 'Something went wrong');
        return body;
    }, []);

    useEffect(() => {
        if (!session) return;
        let cancelled = false;
        call(`/couple/approvals/${encodeURIComponent(id)}`).then((a) => !cancelled && setApproval(a)).catch((e) => !cancelled && setLoadError(e.message));
        return () => { cancelled = true; };
    }, [session, id, call]);

    const decide = async (decision: 'APPROVE' | 'DECLINE') => {
        setBusy(true); setError(null);
        try { setApproval(await call(`/couple/approvals/${encodeURIComponent(id)}/decision`, { method: 'POST', body: JSON.stringify({ decision }) })); }
        catch (e: any) { setError(e.message); }
        finally { setBusy(false); }
    };

    const signIn = async (e: React.FormEvent) => {
        e.preventDefault();
        setBusy(true); setError(null);
        try { await signInWithPassword(identifier.trim(), password); }
        catch (err: any) {
            let msg = err?.message || 'Something went wrong';
            try { const parsed = JSON.parse(msg); msg = parsed.error || msg; } catch { /* plain text */ }
            setError(msg);
        } finally { setBusy(false); }
    };

    const first = approval?.requesterName.split(' ')[0] ?? 'Your partner';
    const what = !approval ? '' : approval.kind === 'WITHDRAW'
        ? `${first} wants to take ${approval.amount != null ? kwacha(approval.amount) : 'money'} out of “${approval.goalName ?? 'a savings goal'}”.`
        : approval.kind === 'UNPROTECT' ? `${first} wants to take the protection off “${approval.goalName ?? 'a savings goal'}”, so they can take money out without asking you.`
        : `${first} wants to leave your connection. They have protected goals, so it needs your OK.`;
    const input = 'w-full h-11 px-4 rounded-xl border border-gray-200 bg-white text-sm text-gray-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100';
    const closed = approval && approval.status !== 'PENDING';

    return (
        <div className="min-h-screen bg-gray-50 flex items-start justify-center px-4 py-10 font-sans">
            <div className="w-full max-w-md">
                <div className="text-center mb-6">
                    <img src="/logo.png" alt="MoneyWise" className="h-8 mx-auto" onError={(e) => ((e.currentTarget.style.display = 'none'))} />
                </div>

                <div className="bg-white rounded-3xl shadow-sm border border-gray-100 overflow-hidden">
                    {authLoading ? (
                        <div className="flex justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-[#0B57D0]" /></div>
                    ) : !session ? (
                        <form onSubmit={signIn} className="p-6 space-y-3">
                            <div className="text-center mb-2">
                                <div className="w-16 h-16 rounded-full bg-blue-50 flex items-center justify-center mx-auto mb-3"><ShieldCheck className="w-7 h-7 text-blue-600" /></div>
                                <h1 className="text-xl font-bold text-gray-900">Sign in to review</h1>
                                <p className="text-sm text-gray-500 mt-1">Your partner is waiting for your answer.</p>
                            </div>
                            <input className={input} placeholder="Email or username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="email" required />
                            <input className={input} placeholder="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
                            {error && <p className="flex items-center gap-1.5 text-sm text-red-600"><AlertCircle size={15} /> {error}</p>}
                            <button type="submit" disabled={busy} className="w-full h-12 rounded-full bg-[#0B57D0] text-white font-bold text-sm hover:bg-[#0842A0] disabled:opacity-60 flex items-center justify-center gap-2">
                                {busy && <Loader2 className="w-4 h-4 animate-spin" />} Sign in
                            </button>
                        </form>
                    ) : loadError ? (
                        <div className="p-8 text-center">
                            <div className="w-16 h-16 rounded-full bg-gray-100 flex items-center justify-center mx-auto mb-4"><Link2Off className="w-7 h-7 text-gray-500" /></div>
                            <h1 className="text-xl font-bold text-gray-900">This request isn't available</h1>
                            <p className="text-sm text-gray-500 mt-2">{loadError}. It may belong to a different account. Check you are signed in as the right person.</p>
                        </div>
                    ) : !approval ? (
                        <div className="flex justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-[#0B57D0]" /></div>
                    ) : (
                        <div className="p-8 text-center space-y-4">
                            <div className="w-16 h-16 rounded-full bg-blue-50 flex items-center justify-center mx-auto">
                                {approval.status === 'APPROVED' || approval.status === 'USED' ? <CheckCircle2 className="w-8 h-8 text-emerald-500" />
                                    : approval.status === 'DECLINED' ? <XCircle className="w-8 h-8 text-gray-500" /> : <ShieldCheck className="w-8 h-8 text-blue-600" />}
                            </div>
                            <h1 className="text-xl font-bold text-gray-900">{approval.isApprover ? `${first} is asking you` : 'Your request'}</h1>
                            <p className="text-sm text-gray-600">{what}</p>
                            {approval.status === 'PENDING' && approval.isApprover && (
                                <>
                                    <p className="text-xs text-gray-400">Only approve it if you know it is really {first}. It stays open for 15 minutes.</p>
                                    {error && <p className="flex items-center justify-center gap-1.5 text-sm text-red-600"><AlertCircle size={15} /> {error}</p>}
                                    <div className="space-y-2">
                                        <button onClick={() => decide('APPROVE')} disabled={busy} className="w-full h-12 rounded-full bg-blue-600 text-white font-bold text-sm hover:bg-blue-700 disabled:opacity-60">Approve</button>
                                        <button onClick={() => decide('DECLINE')} disabled={busy} className="w-full h-12 rounded-full border border-gray-200 text-gray-900 font-bold text-sm hover:bg-gray-50 disabled:opacity-60">Decline</button>
                                    </div>
                                </>
                            )}
                            {closed && <p className="text-sm font-bold text-gray-900">{approval.status === 'APPROVED' || approval.status === 'USED' ? 'Approved' : approval.status === 'DECLINED' ? 'Declined' : 'This request has expired'}</p>}
                        </div>
                    )}
                </div>
                <p className="text-center text-xs text-gray-400 mt-6">Partner approvals on MoneyWise</p>
            </div>
        </div>
    );
};
