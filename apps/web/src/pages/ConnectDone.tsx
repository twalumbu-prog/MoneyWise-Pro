import React, { useEffect, useState } from 'react';
import { QUICK_CONNECT_ACK, QUICK_CONNECT_CHANNEL, QUICK_CONNECT_MESSAGE } from '../components/settings/integrations/quickConnect';

/**
 * The last page of a Quick connect (Composio) sign-in opened in a pop-up. It tells the onboarding window — over a
 * same-origin BroadcastChannel, because Google's / Facebook's pages can cut window.opener — and closes once onboarding
 * answers. If no one answers (sign-in was not started from onboarding), it carries on to Settings, which finishes it.
 */
export const ConnectDone: React.FC = () => {
    const [state, setState] = useState<'telling' | 'close-me'>('telling');

    useEffect(() => {
        const toolkit = new URLSearchParams(window.location.search).get('composio') || '';
        const msg = { type: QUICK_CONNECT_MESSAGE, toolkit };
        const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(QUICK_CONNECT_CHANNEL) : null;
        let acked = false;

        channel?.addEventListener('message', (e: MessageEvent) => {
            if (e.data?.type !== QUICK_CONNECT_ACK || e.data?.toolkit !== toolkit || acked) return;
            acked = true;
            window.close();
            // Some browsers won't close a window that has been to other sites; then ask the person to.
            window.setTimeout(() => setState('close-me'), 600);
        });
        channel?.postMessage(msg);
        try { (window.opener as Window | null)?.postMessage(msg, window.location.origin); } catch { /* opener cut off */ }

        const fallback = window.setTimeout(() => {
            if (!acked) window.location.replace(`/settings?tab=integrations&composio=${encodeURIComponent(toolkit)}`);
        }, 2500);
        return () => { window.clearTimeout(fallback); channel?.close(); };
    }, []);

    return (
        <div className="flex min-h-[100dvh] items-center justify-center bg-[#F4F5F7] p-6">
            <div className="max-w-sm rounded-[24px] bg-white p-8 text-center shadow-sm">
                <p className="text-lg font-bold text-gray-900">{state === 'close-me' ? 'Connected — you can close this window' : 'Finishing…'}</p>
                <p className="mt-2 text-sm text-gray-500">Your MoneyWise setup carries on in the other window.</p>
            </div>
        </div>
    );
};
