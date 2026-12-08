import { apiJson } from 'core';

/**
 * "Quick connect" = the Composio route (the alternative to each integration's direct connection). The browser goes to
 * Composio's hosted sign-in, comes back to /settings?tab=integrations&composio=<toolkit>, and the card then calls
 * completeQuickConnect() so the API registers what Composio now holds for this organisation.
 */
export type QuickToolkit = 'gmail' | 'facebook' | 'instagram';

export type QuickConnectResult =
    | { ok: true; labels: string[]; remaining?: { id: string; name: string }[]; composioAccountId?: string }
    | { ok: false; message: string; choices?: { id: string; name: string }[]; composioAccountId?: string };

export async function startQuickConnect(toolkit: QuickToolkit): Promise<void> {
    const r = await apiJson<{ redirectUrl: string }>(`/integrations/composio/${toolkit}/connect`, { method: 'POST' });
    window.location.href = r.redirectUrl;
}

/** What the /connect-done page announces (BroadcastChannel + window.opener) and what onboarding answers. */
export const QUICK_CONNECT_MESSAGE = 'mw-quick-connect-done';
export const QUICK_CONNECT_ACK = 'mw-quick-connect-ack';
export const QUICK_CONNECT_CHANNEL = 'mw-quick-connect';

/**
 * Composio's sign-in in a pop-up, so the page that asked (onboarding) stays where it is. Call it straight from the click:
 * the window is opened before anything is awaited, or the browser blocks it.
 *
 * Google's and Facebook's sign-in pages can cut the pop-up off from this window (Cross-Origin-Opener-Policy), which makes
 * `popup.closed` read true while the person is still signing in. So the return is heard on a same-origin
 * BroadcastChannel (and window.opener as a fallback), and the listener outlives the "closed" signal: `onClosed` only
 * re-enables the button. Returns a function that stops listening.
 */
export function quickConnectInPopup(
    toolkit: QuickToolkit,
    handlers: { onReturned: () => void; onClosed: () => void; onError: (message: string) => void },
): () => void {
    const w = 520, h = 680;
    const left = Math.max(0, window.screenX + (window.outerWidth - w) / 2);
    const top = Math.max(0, window.screenY + (window.outerHeight - h) / 2);
    const popup = window.open('', 'mw-quick-connect', `width=${w},height=${h},left=${left},top=${top}`);
    if (!popup) {
        // Pop-ups blocked: the old way, a full-page trip that comes back to Settings.
        startQuickConnect(toolkit).catch((e) => handlers.onError(e?.message || 'Could not open sign-in'));
        return () => undefined;
    }
    try {
        popup.document.title = 'Connecting…';
        popup.document.body.innerHTML = '<p style="font:15px system-ui,sans-serif;color:#555;padding:32px">Opening sign-in…</p>';
    } catch { /* already elsewhere */ }

    let stopped = false;
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(QUICK_CONNECT_CHANNEL) : null;
    const returned = (data: any) => {
        if (stopped || data?.type !== QUICK_CONNECT_MESSAGE || data?.toolkit !== toolkit) return;
        channel?.postMessage({ type: QUICK_CONNECT_ACK, toolkit });
        stop();
        handlers.onReturned();
    };
    const onChannel = (e: MessageEvent) => returned(e.data);
    const onWindowMessage = (e: MessageEvent) => { if (e.origin === window.location.origin) returned(e.data); };
    channel?.addEventListener('message', onChannel);
    window.addEventListener('message', onWindowMessage);

    let closedSeen = false;
    const watch = window.setInterval(() => {
        let closed = false;
        try { closed = popup.closed; } catch { /* treat as open */ }
        if (closed && !closedSeen) { closedSeen = true; handlers.onClosed(); }
    }, 700);
    // Sign-in can take a while (2-step codes); give up listening after 15 minutes.
    const expiry = window.setTimeout(() => stop(), 15 * 60_000);

    function stop() {
        if (stopped) return;
        stopped = true;
        window.clearInterval(watch);
        window.clearTimeout(expiry);
        window.removeEventListener('message', onWindowMessage);
        channel?.removeEventListener('message', onChannel);
        channel?.close();
    }

    apiJson<{ redirectUrl: string }>(`/integrations/composio/${toolkit}/connect`, { method: 'POST', body: JSON.stringify({ returnTo: 'popup' }) })
        .then((r) => { popup.location.href = r.redirectUrl; })
        .catch((e) => { try { popup.close(); } catch { /* gone */ } stop(); handlers.onError(e?.message || 'Could not open sign-in'); });

    return stop;
}

export const completeQuickConnect =(toolkit: QuickToolkit, body: { externalId?: string; composioAccountId?: string } = {}) =>
    apiJson<QuickConnectResult>(`/integrations/composio/${toolkit}/complete`, { method: 'POST', body: JSON.stringify(body) });

/** The toolkit named in ?composio=… when the browser has just come back from Composio, and removes it from the URL. */
export function takeQuickConnectReturn(): QuickToolkit | null {
    const params = new URLSearchParams(window.location.search);
    const t = params.get('composio');
    if (!t) return null;
    params.delete('composio');
    // Composio may append its own result params to the callback URL.
    ['status', 'connected_account_id', 'connectedAccountId', 'error'].forEach(k => params.delete(k));
    const qs = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
    return t === 'gmail' || t === 'facebook' || t === 'instagram' ? t : null;
}
