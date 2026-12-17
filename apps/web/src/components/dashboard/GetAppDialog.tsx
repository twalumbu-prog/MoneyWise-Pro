import React, { useEffect } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { QRCodeSVG } from 'qrcode.react';
import { X } from 'lucide-react';
import { MOBILE_APP_URL } from '../onboarding/v2/StartSteps';

/** Where each phone gets the app. iPhone uses the same listing as the onboarding QR and the Safari banner. */
export const APP_LINKS = {
    ios: MOBILE_APP_URL,
    android: 'https://play.google.com/store/apps/details?id=cloud.blueopus.moneywise',
};

const AppleLogo = () => (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden>
        <path d="M16.37 12.76c-.02-2.3 1.88-3.4 1.96-3.46-1.07-1.56-2.73-1.77-3.32-1.8-1.41-.14-2.76.83-3.48.83-.72 0-1.82-.81-3-.79-1.54.02-2.97.9-3.76 2.28-1.6 2.78-.41 6.9 1.15 9.15.76 1.1 1.67 2.34 2.86 2.3 1.15-.05 1.58-.74 2.97-.74 1.38 0 1.77.74 2.98.72 1.23-.02 2.01-1.12 2.76-2.23.87-1.28 1.23-2.52 1.25-2.58-.03-.01-2.39-.92-2.41-3.65zM14.1 6.01c.63-.77 1.06-1.83.94-2.89-.91.04-2.01.61-2.67 1.37-.58.67-1.09 1.76-.96 2.8 1.02.08 2.05-.52 2.69-1.28z" />
    </svg>
);
const PlayLogo = () => (
    <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden>
        <path fill="#34A853" d="M3.6 2.3 13.4 12l-9.8 9.7c-.3-.2-.6-.6-.6-1.1V3.4c0-.5.3-.9.6-1.1z" />
        <path fill="#FBBC04" d="m17 15.6-3.6-3.6L17 8.4l4 2.3c1 .6 1 1.9 0 2.5l-4 2.4z" />
        <path fill="#4285F4" d="M17 15.6 13.4 12l-9.8 9.7c.4.3 1 .3 1.5 0L17 15.6z" />
        <path fill="#EA4335" d="M17 8.4 5.1 1.6c-.5-.3-1.1-.3-1.5 0L13.4 12 17 8.4z" />
    </svg>
);

const isPhone = () => /iphone|ipad|ipod|android/i.test(navigator.userAgent) || window.matchMedia('(max-width: 767px)').matches;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);

const Store: React.FC<{ href: string; label: string; sub: string; logo: React.ReactNode }> = ({ href, label, sub, logo }) => (
    <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#1F1F1F] px-4 text-white transition-colors hover:bg-black"
    >
        {logo}
        <span className="text-left leading-tight">
            <span className="block text-[10px] text-white/70">{sub}</span>
            <span className="block text-[13px] font-semibold">{label}</span>
        </span>
    </a>
);

/**
 * "Get the MoneyWise app": shown instead of a walkthrough when the person hasn't got the phone app yet, because auto-capture
 * only works from the phone. On a computer: a QR code per store to scan. On a phone: just the download button for it.
 */
export const GetAppDialog: React.FC<{ open: boolean; onClose: () => void; hasApp?: boolean }> = ({ open, onClose, hasApp }) => {
    const reduced = useReducedMotion();
    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open, onClose]);

    const phone = open && isPhone();
    const ios = { href: APP_LINKS.ios, label: 'App Store', sub: 'Download on the', logo: <AppleLogo /> };
    const android = { href: APP_LINKS.android, label: 'Google Play', sub: 'Get it on', logo: <PlayLogo /> };
    const stores = phone ? (isIOS() ? [ios, android] : [android, ios]) : [ios, android];

    return (
        <AnimatePresence>
            {open && (
                <div className="fixed inset-0 z-[400] flex items-end justify-center p-4 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="get-app-title">
                    <motion.div
                        className="absolute inset-0 bg-black/40"
                        onClick={onClose}
                        aria-hidden
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.2 }}
                    />
                    <motion.div
                        className="relative w-full max-w-[440px] rounded-[24px] border border-[#E3E6EA] bg-white p-6 shadow-[0_24px_48px_-12px_rgba(17,24,39,0.3)]"
                        initial={{ opacity: 0, y: reduced ? 0 : 16, scale: reduced ? 1 : 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: reduced ? 0 : 8, transition: { duration: 0.15 } }}
                        transition={{ type: 'spring', stiffness: 380, damping: 34 }}
                    >
                        <button type="button" onClick={onClose} aria-label="Close" className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full text-[#5F6368] hover:bg-[#F1F3F4]">
                            <X size={16} />
                        </button>
                        <img src="/integration-logos/moneywise-app.png" alt="MoneyWise app" draggable={false} className="h-12 w-12 rounded-2xl shadow-sm" />
                        <h2 id="get-app-title" className="mt-4 text-lg font-semibold text-[#1F1F1F]">{hasApp ? 'Turn on auto-capture' : 'Get the MoneyWise app'}</h2>
                        <p className="mt-1 text-[13px] leading-relaxed text-[#5F6368]">
                            {hasApp
                                ? 'Auto-capture is switched on in the MoneyWise app. Once it is, each mobile money SMS on your phone is recorded for you.'
                                : 'The app reads the mobile money SMS on your phone and records each payment for you. Install it, then sign in with this account.'}
                        </p>

                        {hasApp && (
                            <ol className="mt-5 space-y-2.5">
                                {['Open MoneyWise on your phone', 'Go to Menu, then Integrations', 'Open Mobile money capture and switch on your networks'].map((t, i) => (
                                    <li key={t} className="flex items-center gap-3 text-[13px] text-[#1F1F1F]">
                                        <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-[#EEF4FF] text-[11px] font-semibold text-[#0B57D0]">{i + 1}</span>
                                        {t}
                                    </li>
                                ))}
                            </ol>
                        )}
                        {hasApp && <p className="mt-6 text-[12px] font-medium text-[#5F6368]">Setting up another phone? Get the app here:</p>}

                        {phone ? (
                            <div className="mt-5 space-y-2">
                                {stores.map((s) => <Store key={s.label} {...s} />)}
                            </div>
                        ) : (
                            <>
                                <div className={`${hasApp ? 'mt-3' : 'mt-5'} grid grid-cols-2 gap-3`}>
                                    {stores.map((s) => (
                                        <div key={s.label} className="flex flex-col items-center gap-3 rounded-2xl border border-[#ECEDF1] bg-[#F8FAFD] p-4">
                                            <div className="rounded-xl bg-white p-2 ring-1 ring-black/5">
                                                <QRCodeSVG value={s.href} size={128} fgColor="#1F1F1F" />
                                            </div>
                                            <Store {...s} />
                                        </div>
                                    ))}
                                </div>
                                <p className="mt-3 text-center text-[12px] text-[#5F6368]">Scan with your phone's camera.</p>
                            </>
                        )}
                    </motion.div>
                </div>
            )}
        </AnimatePresence>
    );
};
