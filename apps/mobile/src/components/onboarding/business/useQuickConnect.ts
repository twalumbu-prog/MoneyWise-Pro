import { useState } from 'react';
import * as WebBrowser from 'expo-web-browser';
import { apiJson } from 'core';

export type QuickToolkit = 'gmail' | 'facebook' | 'instagram';

type Result =
    | { ok: true; labels: string[] }
    | { ok: false; message: string; choices?: { id: string; name: string }[]; composioAccountId?: string };

/** The API sends the browser back here, which closes the sign-in sheet (app/integrations-return.tsx handles Android). */
const RETURN_URL = 'moneywise://integrations-return';

/**
 * Connect Gmail, a Facebook Page or Instagram without leaving onboarding: Composio's sign-in in an in-app browser
 * sheet, then the connection is finished here. When one sign-in manages several Pages, `pick` holds the choices.
 */
export function useQuickConnect(toolkit: QuickToolkit, onConnected: () => void, onError: (message: string) => void) {
    const [busy, setBusy] = useState(false);
    const [pick, setPick] = useState<{ composioAccountId?: string; choices: { id: string; name: string }[] } | null>(null);

    const finish = async (body: { externalId?: string; composioAccountId?: string } = {}) => {
        setBusy(true);
        try {
            const r = await apiJson<Result>(`/integrations/composio/${toolkit}/complete`, { method: 'POST', body: JSON.stringify(body) });
            if (r.ok) { setPick(null); onConnected(); }
            else if (r.choices?.length) setPick({ composioAccountId: r.composioAccountId, choices: r.choices });
            else onError(r.message);
        } catch (e: any) {
            onError(e?.message || 'Could not finish the connection');
        } finally {
            setBusy(false);
        }
    };

    const start = async () => {
        onError('');
        setBusy(true);
        try {
            const r = await apiJson<{ redirectUrl: string }>(`/integrations/composio/${toolkit}/connect`, { method: 'POST', body: JSON.stringify({ returnTo: 'app' }) });
            const res = await WebBrowser.openAuthSessionAsync(r.redirectUrl, RETURN_URL);
            if (res.type !== 'success') { setBusy(false); return; } // closed: stay here, no error
            await finish();
        } catch (e: any) {
            onError(e?.message || 'Could not open sign-in');
            setBusy(false);
        }
    };

    return { busy, pick, start, finish };
}
