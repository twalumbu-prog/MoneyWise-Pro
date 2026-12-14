import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { completeQuickConnect, quickConnectInPopup, type QuickToolkit } from '../../settings/integrations/quickConnect';

type Pick = { composioAccountId?: string; choices: { id: string; name: string }[] };

/**
 * Connect Gmail or a Facebook Page without leaving onboarding: sign-in runs in a pop-up (Composio), and the connection
 * is finished here when it closes. When one sign-in manages several Facebook Pages, `pick` holds the choices.
 */
export function useQuickConnect(toolkit: QuickToolkit, onConnected: (labels: string[]) => void, onError: (message: string) => void) {
    const [busy, setBusy] = useState<'signin' | 'finish' | null>(null);
    const [pick, setPick] = useState<Pick | null>(null);

    const finish = async (body: { externalId?: string; composioAccountId?: string } = {}) => {
        setBusy('finish');
        try {
            const r = await completeQuickConnect(toolkit, body);
            if (r.ok) { setPick(null); onConnected(r.labels); }
            else if (r.choices?.length) setPick({ composioAccountId: r.composioAccountId, choices: r.choices });
            else onError(r.message);
        } catch (e: any) {
            onError(e?.message || 'Could not finish the connection');
        } finally {
            setBusy(null);
        }
    };

    // Stop listening for a pop-up's return when this screen goes away.
    const stopRef = useRef<() => void>(() => undefined);
    useEffect(() => () => stopRef.current(), []);

    /** Call straight from the click: the pop-up opens before anything is awaited. */
    const start = () => {
        onError('');
        stopRef.current();
        setBusy('signin');
        stopRef.current = quickConnectInPopup(toolkit, {
            onReturned: () => void finish(),
            // The pop-up was closed, or the sign-in page cut it off from us: free the button, keep listening.
            onClosed: () => setBusy((b) => (b === 'signin' ? null : b)),
            onError: (m) => { setBusy(null); onError(m); },
        });
    };

    return { busy, pick, start, finish };
}

export type QuickConnect = ReturnType<typeof useQuickConnect>;

export const QuickConnectButton: React.FC<{ qc: QuickConnect; label?: string; secondary?: boolean; onClick?: () => void }> = ({ qc, label = 'Connect', secondary, onClick }) => (
    <button type="button" onClick={() => { onClick?.(); qc.start(); }} disabled={!!qc.busy}
        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium transition-colors disabled:opacity-60 ${secondary ? 'bg-[#F0F1F5] text-gray-900 hover:bg-[#E6E8EE]' : 'bg-black text-white hover:bg-gray-800'}`}>
        {qc.busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        {qc.busy === 'signin' ? 'Signing in…' : qc.busy === 'finish' ? 'Finishing…' : label}
    </button>
);

export const PagePicker: React.FC<{ qc: QuickConnect }> = ({ qc }) => {
    if (!qc.pick) return null;
    const pick = qc.pick;
    return (
        <div className="mt-3 space-y-2">
            <p className="text-[13px] font-semibold text-gray-900">Which Facebook Page should MoneyWise read?</p>
            {pick.choices.map((p) => (
                <button key={p.id} type="button" disabled={qc.busy === 'finish'}
                    onClick={() => void qc.finish({ externalId: p.id, composioAccountId: pick.composioAccountId })}
                    className="w-full rounded-2xl border border-[#ECEDF1] px-4 py-2.5 text-left text-sm text-gray-900 hover:border-gray-400 disabled:opacity-50">
                    {p.name}
                </button>
            ))}
        </div>
    );
};
