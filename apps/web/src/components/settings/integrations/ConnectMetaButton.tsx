import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiJson } from 'core';

interface ConnectConfig { appId: string; configId: string; graphVersion: string; state: string }
type Step = 'idle' | 'authorise' | 'finishing' | 'done';

const STEP_TEXT: Record<Step, string> = { idle: '', authorise: 'Step 1 of 3: authorise in the Meta window', finishing: 'Step 2 of 3: saving your accounts', done: 'Step 3 of 3: connected' };

/** The server signs `state` for 15 minutes; fetch a fresh one well before that. */
const CONFIG_MAX_AGE_MS = 10 * 60_000;

/** The Facebook SDK loads when this button is on screen, so it costs other pages nothing. */
// One script load shared by every button on the page (WhatsApp and Facebook prepare at the same time).
let sdkScript: Promise<any> | null = null;
const loadSdk = async (appId: string, version: string) => {
    const w = window as any;
    if (!w.FB) {
        sdkScript ??= new Promise<any>((resolve, reject) => {
            w.fbAsyncInit = () => resolve(w.FB);
            const s = document.createElement('script');
            s.src = 'https://connect.facebook.net/en_US/sdk.js';
            s.async = true;
            s.onerror = () => { sdkScript = null; reject(new Error('Could not open Meta sign-up. Check your connection and try again.')); };
            document.body.appendChild(s);
        });
        await sdkScript;
    }
    w.FB.init({ appId, version, xfbml: false });
    return w.FB;
};

/** Meta posts the chosen number to this window. Only messages from facebook.com are trusted. */
const listenForSession = () => {
    let session: { wabaId?: string; phoneNumberId?: string; cancelled?: boolean } = {};
    const onMessage = (e: MessageEvent) => {
        let host = '';
        try { host = new URL(e.origin).hostname; } catch { return; }
        if (host !== 'facebook.com' && !host.endsWith('.facebook.com')) return;
        try {
            const d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
            if (d?.type !== 'WA_EMBEDDED_SIGNUP') return;
            if (d.event?.startsWith('FINISH')) session = { wabaId: d.data?.waba_id, phoneNumberId: d.data?.phone_number_id };
            else if (d.event === 'CANCEL') session = { cancelled: true };
        } catch { /* not a sign-up message */ }
    };
    window.addEventListener('message', onMessage);
    return { get: () => session, stop: () => window.removeEventListener('message', onMessage) };
};

export const ConnectMetaButton: React.FC<{ platform: 'WHATSAPP' | 'FACEBOOK'; label: string; disabled?: boolean; secondary?: boolean; onConnected: () => void; onError: (message: string) => void }> = ({ platform, label, disabled, secondary, onConnected, onError }) => {
    const [step, setStep] = useState<Step>('idle');
    const [prep, setPrep] = useState<'loading' | 'ready' | 'failed'>('loading');
    const running = useRef(false);
    // Config and SDK are fetched before the click: browsers only allow Meta's pop-up when FB.login runs straight
    // from the click. Awaiting anything first gets the pop-up blocked, and the SDK then sends the whole page to
    // "/undefined" (a blank page).
    const prepared = useRef<{ cfg: ConnectConfig; FB: any; at: number } | null>(null);
    const preparing = useRef<Promise<void> | null>(null);
    const onErrorRef = useRef(onError);
    onErrorRef.current = onError;

    /** quiet: the advance load on screen. Its errors show only once someone clicks (e.g. Facebook not set up yet). */
    const prepare = useCallback((quiet = true) => {
        if (preparing.current) return preparing.current;
        setPrep('loading');
        preparing.current = (async () => {
            try {
                const cfg = await apiJson<ConnectConfig>(`/integrations/meta/connect/${platform}`);
                const FB = await loadSdk(cfg.appId, cfg.graphVersion);
                prepared.current = { cfg, FB, at: Date.now() };
                setPrep('ready');
            } catch (e: any) {
                prepared.current = null;
                setPrep('failed');
                if (!quiet) onErrorRef.current(e?.message || 'Could not prepare Meta sign-up');
            } finally {
                preparing.current = null;
            }
        })();
        return preparing.current;
    }, [platform]);

    useEffect(() => { if (!disabled) prepare(); }, [disabled, prepare]);

    const connect = () => {
        if (running.current) return;
        const p = prepared.current;
        if (!p || Date.now() - p.at > CONFIG_MAX_AGE_MS) { prepare(false); return; }   // shows "Preparing…"; the next click opens Meta
        running.current = true;
        setStep('authorise');
        const session = listenForSession();
        const { cfg, FB } = p;
        // FB.login is called synchronously here (a Promise executor runs immediately), inside the click.
        const login = new Promise<string>((resolve, reject) => {
            FB.login((r: any) => (r?.authResponse?.code ? resolve(r.authResponse.code) : reject(new Error('Sign-up was closed before it finished. Nothing was connected.'))), {
                config_id: cfg.configId, response_type: 'code', override_default_response_type: true,
                // featureType: coexistence — the business connects the number it already uses in the
                // WhatsApp Business app and keeps using that app; MoneyWise just receives the messages.
                ...(platform === 'WHATSAPP' ? { extras: { setup: {}, featureType: 'whatsapp_business_app_onboarding', sessionInfoVersion: '3' } } : {}),
            });
        });
        (async () => {
            try {
                const code = await login;
                let extra = {};
                if (platform === 'WHATSAPP') {
                    for (let i = 0; i < 20 && !session.get().phoneNumberId && !session.get().cancelled; i++) await new Promise(r => setTimeout(r, 250));
                    const { wabaId, phoneNumberId } = session.get();
                    if (!wabaId || !phoneNumberId) throw new Error('No WhatsApp number was chosen. Nothing was connected.');
                    extra = { wabaId, phoneNumberId };
                }

                setStep('finishing');
                await apiJson('/integrations/meta/callback', { method: 'POST', body: JSON.stringify({ platform, code, state: cfg.state, ...extra }) });
                setStep('done');
                onConnected();
            } catch (e: any) {
                onError(e?.message || 'Could not connect');
            } finally {
                session.stop();
                running.current = false;
                prepared.current = null;   // the state was used: get a fresh one for any next attempt
                prepare();
                setTimeout(() => setStep('idle'), 2000);
            }
        })();
    };

    const busy = step === 'authorise' || step === 'finishing';
    return (
        <div className="flex flex-col items-end gap-1">
            <button onClick={connect} disabled={disabled || busy || prep === 'loading'}
                className={`px-4 py-2 rounded-xl text-sm font-semibold disabled:opacity-40 disabled:cursor-not-allowed ${secondary ? 'border border-gray-300 text-gray-800 bg-white' : 'bg-brand-navy text-white'}`}>
                {busy ? 'Connecting…' : prep === 'loading' && !disabled ? 'Preparing…' : label}
            </button>
            {step !== 'idle' && <span className="text-[11px] text-gray-500">{STEP_TEXT[step]}</span>}
        </div>
    );
};
