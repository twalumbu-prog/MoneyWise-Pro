import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ExternalLink, Loader2, FileSpreadsheet, BookOpen, Landmark, Trash2, Plus } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { apiJson, userService, onboardingService, packSourceBoost, channelSourceBoost, sourceReason, type BusinessAnswers, type RecordKind } from 'core';
import { StepFooter } from '../ui';
import { ConnectMetaButton } from '../../settings/integrations/ConnectMetaButton';
import { ImportRecords } from './ImportRecords';
import { AnimatedCheckbox } from './AnimatedCheckbox';
import { PagePicker, QuickConnectButton, useQuickConnect } from './QuickConnectButton';
import { MOBILE_APP_URL } from './StartSteps';
import { trackDataSourceConnectStarted, trackDataSourceConnected, trackImportStarted, trackTeamInviteSent, type DataSourceType } from '../../../lib/onboardingAnalytics';

interface Overview {
    gmail: boolean;
    meta: boolean;
    lenco: boolean;
    quickbooks: boolean;
    sage: boolean;
    messaging: { whatsapp: boolean; facebook: boolean; instagram: boolean };
}


// ── Connect your money data ──────────────────────────────────────────────────

/** A brand's own logo (from Composio's logo service, kept in public/integration-logos) on the card's tile. */
const BrandLogo: React.FC<{ src: string; alt: string }> = ({ src, alt }) => (
    <img src={src} alt={alt} className="h-6 w-6 object-contain" draggable={false} />
);

interface SourceCard {
    key: DataSourceType;
    title: string;
    body: string;
    icon: React.ReactNode;
    /** Settings → Integrations card to open, in a new tab. */
    open?: string;
    /** Connected right here with Meta's own pop-up (WhatsApp Embedded Signup). */
    meta?: 'WHATSAPP';
    /** Connected right here with a Quick connect (Composio) sign-in pop-up. */
    quick?: 'gmail' | 'facebook' | 'instagram';
    connected: (o: Overview | null) => boolean;
    /** Higher = shown first. */
    weight: (a: BusinessAnswers) => number;
}

const SOURCES: SourceCard[] = [
    {
        key: 'gmail', title: 'Gmail', open: 'gmail', quick: 'gmail',
        body: 'Bank alerts, statements, receipts and invoices in your inbox get recorded for you.',
        icon: <BrandLogo src="/integration-logos/gmail.svg" alt="Gmail" />,
        connected: (o) => !!o?.gmail,
        weight: (a) => 2 + (a.paymentMethods.includes('bank_transfer') ? 3 : 0) + (a.paymentMethods.includes('card') ? 2 : 0) + (a.recordFormats.includes('statements') ? 1 : 0),
    },
    {
        key: 'whatsapp', title: 'WhatsApp Business', open: 'meta', meta: 'WHATSAPP',
        body: 'Orders and payment confirmations from customer chats are captured as sales.',
        // Composio has no WhatsApp Business mark (it returns a placeholder), so this is WhatsApp's own logo.
        icon: <BrandLogo src="/integration-logos/whatsapp-color.svg" alt="WhatsApp" />,
        connected: (o) => !!o?.messaging.whatsapp,
        weight: (a) => 1 + (a.goals.includes('sell_online') ? 3 : 0) + (a.painPoints.includes('chasing_payments') ? 2 : 0),
    },
    {
        key: 'facebook', title: 'Facebook Page', open: 'meta', quick: 'facebook',
        body: 'Messenger orders and payment chats on your Page become sales and customers in your CRM.',
        icon: <BrandLogo src="/integration-logos/facebook-color.svg" alt="Facebook" />,
        connected: (o) => !!o?.messaging.facebook,
        weight: (a) => (a.goals.includes('sell_online') ? 3 : 0) + (a.goals.includes('customers') ? 2 : 0) + (a.painPoints.includes('more_sales') ? 2 : 0),
    },
    {
        // Its own sign-in (Composio's Instagram toolkit): needs an Instagram business or creator account.
        key: 'instagram', title: 'Instagram', open: 'meta', quick: 'instagram',
        body: 'Orders and payment messages in your Instagram DMs become sales and customers in your CRM.',
        icon: <BrandLogo src="/integration-logos/instagram-color.svg" alt="Instagram" />,
        connected: (o) => !!o?.messaging.instagram,
        weight: (a) => (a.goals.includes('sell_online') ? 3 : 0) + (a.goals.includes('customers') ? 2 : 0) + (a.painPoints.includes('more_sales') ? 2 : 0),
    },
    {
        key: 'phone_app', title: 'MoneyWise phone app',
        body: 'Reads your mobile money SMS so every MTN, Airtel and Zamtel payment is recorded.',
        icon: <img src="/integration-logos/moneywise-app.png" alt="MoneyWise app" className="h-11 w-11 rounded-2xl" draggable={false} />,
        connected: () => false,
        weight: (a) => 1 + (a.paymentMethods.includes('mobile_money') ? 5 : 0),
    },
];

/**
 * "Connect where your money data lives" — required: at least one source connected, or the phone app picked.
 * The wallet isn't offered here: it's activated near the end of onboarding instead.
 * Everything connects without leaving onboarding: WhatsApp through Meta's pop-up, Gmail and Facebook through a Quick
 * connect sign-in pop-up. The step watches
 * /integrations/overview (on focus and every few seconds) and ticks a card once it is connected.
 */
export const StepSources: React.FC<{
    answers: BusinessAnswers;
    industries?: string[];
    onSave: (data: { connected: string[]; planned: string[] }) => void;
    onBack?: () => void;
    saving: boolean;
}> = ({ answers, industries = [], onSave, onBack, saving }) => {
    const [overview, setOverview] = useState<Overview | null>(null);
    const [planned, setPlanned] = useState<string[]>([]);
    const [qrOpen, setQrOpen] = useState(false);
    const [metaError, setMetaError] = useState<string | null>(null);
    const showError = (m: string) => setMetaError(m || null);
    const gmailQc = useQuickConnect('gmail', () => void refresh(), showError);
    const facebookQc = useQuickConnect('facebook', () => void refresh(), showError);
    const instagramQc = useQuickConnect('instagram', () => void refresh(), showError);
    const quickFor = (k?: 'gmail' | 'facebook' | 'instagram') => (k === 'gmail' ? gmailQc : k === 'facebook' ? facebookQc : k === 'instagram' ? instagramQc : null);

    const score = (c: SourceCard) => c.weight(answers) + packSourceBoost(industries, c.key) + channelSourceBoost(answers, c.key);
    // Why a card is suggested, in the person's own answers (core sourceReason).
    const why = (key: string) => sourceReason(answers, key);
    const cards = useMemo(
        // Where they do most of their business weighs most, then goals / payment methods, then the industry pack.
        () => [...SOURCES].sort((x, y) => score(y) - score(x)),
        [answers, industries],
    );

    const lookedFor = useRef('');
    const refresh = useCallback(async () => {
        try {
            const o = await apiJson<Overview>('/integrations/overview');
            setOverview((prev) => {
                // A source that was not connected before and is now: report it once.
                if (prev) SOURCES.forEach((s) => { if (!s.connected(prev) && s.connected(o)) trackDataSourceConnected(s.key, 'onboarding'); });
                return o;
            });
            // Something newly connected: start its quick first look now, so "Here's what we found" is ready when they get there.
            // The server skips sources it has already looked at, so asking again is cheap.
            const connectedNow = SOURCES.filter((s) => s.key !== 'wallet' && s.key !== 'phone_app' && s.connected(o)).map((s) => s.key).sort().join(',');
            if (connectedNow && connectedNow !== lookedFor.current) {
                lookedFor.current = connectedNow;
                void onboardingService.firstLook().catch(() => undefined);
            }
        } catch { /* keep the last answer */ }
    }, []);

    useEffect(() => {
        void refresh();
        const t = window.setInterval(refresh, 5000);
        const onFocus = () => void refresh();
        window.addEventListener('focus', onFocus);
        return () => { window.clearInterval(t); window.removeEventListener('focus', onFocus); };
    }, [refresh]);

    const connect = (s: SourceCard) => {
        trackDataSourceConnectStarted(s.key, 'onboarding');
        if (s.key === 'phone_app') { setQrOpen(true); setPlanned((p) => [...new Set([...p, s.key])]); return; }
        window.open(`/settings?tab=integrations&open=${s.open}`, '_blank', 'noopener');
    };

    const connected = cards.filter((s) => s.connected(overview)).map((s) => s.key);
    const anyChosen = connected.length > 0 || planned.length > 0;

    return (
        <>
            <div className="grid gap-3">
                {cards.map((s, i) => {
                    const isOn = s.connected(overview);
                    const isPlanned = planned.includes(s.key);
                    return (
                        <div key={s.key} className={`rounded-[20px] border bg-white p-4 transition-all ${isOn ? 'border-[#C4C8D2] shadow-[0_6px_14px_rgba(31,37,71,0.10)]' : 'border-[#ECEDF1]'}`}>
                        <div className="flex items-center gap-4">
                            <span className={`flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-2xl ${s.key === 'phone_app' ? '' : 'border border-[#ECEDF1] bg-white'}`}>{s.icon}</span>
                            <div className="min-w-0 flex-1">
                                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] font-bold text-gray-900">
                                    {s.title}
                                    {i === 0 && !isOn && <span className="whitespace-nowrap rounded-full bg-black px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">Best for you</span>}
                                </p>
                                <p className="mw-font-dmsans mt-0.5 text-[13px] leading-5 text-gray-500">{s.body}</p>
                                {!isOn && why(s.key) && <p className="mw-font-dmsans mt-1 text-[12px] font-medium text-gray-900">{why(s.key)}</p>}
                            </div>
                            {isOn ? (
                                <span className="inline-flex items-center gap-1.5 rounded-full bg-green-50 px-3 py-2 text-xs font-bold text-green-700"><Check className="h-3.5 w-3.5" /> Connected</span>
                            ) : s.meta ? (
                                <ConnectMetaButton platform={s.meta} label="Connect" secondary
                                    onConnected={() => void refresh()}
                                    onError={(m) => setMetaError(m)} />
                            ) : quickFor(s.quick) ? (
                                <QuickConnectButton qc={quickFor(s.quick)!} secondary onClick={() => trackDataSourceConnectStarted(s.key, 'onboarding')} />
                            ) : (
                                <button type="button" onClick={() => connect(s)}
                                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium transition-colors ${isPlanned ? 'bg-black text-white' : 'bg-[#F0F1F5] text-gray-900 hover:bg-[#E6E8EE]'}`}>
                                    {s.key === 'phone_app' ? (isPlanned ? <><Check className="h-3.5 w-3.5" /> Getting it</> : 'Get the app')
                                        : <>Connect <ExternalLink className="h-3.5 w-3.5" /></>}
                                </button>
                            )}
                        </div>
                        {!isOn && quickFor(s.quick) && <PagePicker qc={quickFor(s.quick)!} />}
                        </div>
                    );
                })}
            </div>
            {metaError && <p className="mt-3 text-sm font-medium text-red-600">{metaError}</p>}
            <p className="mw-font-dmsans mt-4 text-[13px] text-gray-400">
                {anyChosen
                    ? 'You can add more sources any time in Settings → Integrations.'
                    : 'Pick at least one to continue. Sign-in opens in a small window and you stay right here.'}
            </p>

            {qrOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setQrOpen(false)} role="dialog" aria-modal="true" aria-label="Get the MoneyWise app">
                    <div className="w-full max-w-sm rounded-3xl bg-white p-7 text-center" onClick={(e) => e.stopPropagation()}>
                        <h2 className="text-xl font-bold text-gray-900">Get the MoneyWise app</h2>
                        <p className="mw-font-dmsans mt-1 text-sm text-gray-500">Scan with your phone camera, then sign in with this account.</p>
                        <div className="mx-auto mt-6 inline-block rounded-2xl bg-white p-3 ring-1 ring-black/5">
                            <QRCodeSVG value={MOBILE_APP_URL} size={180} />
                        </div>
                        <a href={MOBILE_APP_URL} target="_blank" rel="noreferrer" className="mt-4 block text-sm font-medium text-gray-900 underline">On your phone? Open the download page</a>
                        <button type="button" onClick={() => setQrOpen(false)} className="mt-6 w-full rounded-full bg-black py-3 text-sm font-medium text-white">Done</button>
                    </div>
                </div>
            )}

            <StepFooter
                onBack={onBack}
                loading={saving}
                disabled={!anyChosen}
                continueLabel={anyChosen ? 'Continue' : 'Pick at least one'}
                onContinue={() => onSave({ connected, planned })}
            />
        </>
    );
};

// ── Bring in your records ────────────────────────────────────────────────────

interface ImportOption { key: string; title: string; body: string; icon: React.ReactNode; href: string; when: (a: BusinessAnswers) => boolean; format: string }

const IMPORT_LINKS: ImportOption[] = [
    {
        key: 'quickbooks', format: 'accounting_app', title: 'Connect QuickBooks',
        body: 'Bring in your chart of accounts, customers and items.', icon: <BookOpen className="h-5 w-5" />,
        href: '/settings?tab=integrations&open=quickbooks', when: (a) => a.accountingApp === 'quickbooks',
    },
    {
        key: 'sage', format: 'accounting_app', title: 'Connect Sage',
        body: 'Keep Sage in step with MoneyWise.', icon: <BookOpen className="h-5 w-5" />,
        href: '/settings?tab=integrations&open=sage', when: (a) => a.accountingApp === 'sage',
    },
    {
        key: 'statements', format: 'statements', title: 'Upload a bank or mobile money statement',
        body: 'We read each line and record it in the right wallet, ready to reconcile.', icon: <Landmark className="h-5 w-5" />,
        href: '/cashbook', when: (a) => a.recordFormats.includes('statements') || a.recordKinds.includes('transactions'),
    },
];

const KIND_FOR: Record<string, RecordKind> = { customers: 'customers', products: 'products', suppliers: 'suppliers', employees: 'employees' };

/**
 * Shown only when the records question said there is something to bring. Spreadsheets (and exports from other
 * accounting apps) go through the import engine right here; statements and QuickBooks/Sage open their own tools.
 */
export const StepImport: React.FC<{
    answers: BusinessAnswers;
    onSave: (data: { started: string[]; imported: number }) => void;
    onBack?: () => void;
    saving: boolean;
}> = ({ answers, onSave, onBack, saving }) => {
    const [started, setStarted] = useState<string[]>([]);
    const [imported, setImported] = useState(0);
    const links = IMPORT_LINKS.filter((o) => o.when(answers));
    const spreadsheets = answers.recordFormats.some((f) => f === 'spreadsheet' || f === 'accounting_app');
    const firstKind = answers.recordKinds.map((k) => KIND_FOR[k]).find(Boolean) ?? 'customers';
    const paper = answers.recordFormats.includes('paper');
    return (
        <>
            {spreadsheets && (
                <>
                    {answers.recordFormats.includes('accounting_app') && answers.accountingApp !== 'quickbooks' && answers.accountingApp !== 'sage' && (
                        <p className="mw-font-dmsans mb-3 text-[13px] text-gray-500">From {answers.accountingApp === 'other' || !answers.accountingApp ? 'your accounting app' : answers.accountingApp}: export your customer, item and supplier lists as Excel or CSV, then drop them here.</p>
                    )}
                    <ImportRecords defaultKind={firstKind} origin="onboarding"
                        onImported={(d) => { setImported((n) => n + d.added); setStarted((s) => [...new Set([...s, `file:${d.kind}`])]); }}
                        onUndone={() => setImported(0)} />
                </>
            )}
            {links.length > 0 && (
                <div className={`grid gap-3 ${spreadsheets ? 'mt-4' : ''}`}>
                    {links.map((o) => (
                        <div key={o.key} className="flex items-center gap-4 rounded-[20px] border border-[#ECEDF1] bg-white p-4">
                            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#F0F1F5] text-gray-900">{o.icon}</span>
                            <div className="min-w-0 flex-1">
                                <p className="text-[15px] font-bold text-gray-900">{o.title}</p>
                                <p className="mw-font-dmsans mt-0.5 text-[13px] leading-5 text-gray-500">{o.body}</p>
                            </div>
                            <a href={o.href} target="_blank" rel="noreferrer"
                                onClick={() => { trackImportStarted(o.key, o.format, 'onboarding'); setStarted((s) => [...new Set([...s, o.key])]); }}
                                className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#F0F1F5] px-4 py-2 text-sm font-medium text-gray-900 hover:bg-[#E6E8EE]">
                                {started.includes(o.key) ? <><Check className="h-3.5 w-3.5" /> Started</> : <>Open <ExternalLink className="h-3.5 w-3.5" /></>}
                            </a>
                        </div>
                    ))}
                </div>
            )}
            {paper && (
                <div className="mt-4 flex items-center gap-4 rounded-[20px] border border-[#ECEDF1] bg-white p-4">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#F0F1F5] text-gray-900"><FileSpreadsheet className="h-5 w-5" /></span>
                    <p className="mw-font-dmsans flex-1 text-[13px] leading-5 text-gray-500"><strong className="text-gray-900">Paper records?</strong> Start from today — snap receipts with the phone app, and add your opening balances from the Cash Ledger when you’re ready.</p>
                </div>
            )}
            <StepFooter onBack={onBack} loading={saving} continueLabel={started.length || imported ? 'Continue' : 'Skip for now'} onContinue={() => onSave({ started, imported })} />
        </>
    );
};

// ── Invite your team ─────────────────────────────────────────────────────────

const ROLES = [
    { key: 'REQUESTOR', label: 'Staff', hint: 'Requests money' },
    { key: 'AUTHORISER', label: 'Approver', hint: 'Approves requests' },
    { key: 'ACCOUNTANT', label: 'Accountant', hint: 'Books and reports' },
    { key: 'CASHIER', label: 'Cashier', hint: 'Pays out and takes payments' },
    { key: 'ADMIN', label: 'Admin', hint: 'Everything' },
];

interface Invitee { name: string; email: string; role: string; status: 'idle' | 'sending' | 'sent' | 'error'; message?: string }

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Shown only when the business has more than one person. Sends real invites (the same call as Settings → Users). */
export const StepTeam: React.FC<{
    onSave: (data: { invited: number; approvalAbove: number | null }) => void;
    onBack?: () => void;
    saving: boolean;
}> = ({ onSave, onBack, saving }) => {
    const [rows, setRows] = useState<Invitee[]>([{ name: '', email: '', role: 'REQUESTOR', status: 'idle' }]);
    const [sending, setSending] = useState(false);
    const [ruleOn, setRuleOn] = useState(true);
    const [ruleAmount, setRuleAmount] = useState('5000');
    const [ruleError, setRuleError] = useState<string | null>(null);

    const update = (i: number, patch: Partial<Invitee>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    const pending = rows.filter((r) => r.status !== 'sent' && (r.email.trim() || r.name.trim()));
    const valid = pending.every((r) => EMAIL_RE.test(r.email.trim()) && r.name.trim().length >= 2);
    const sentCount = rows.filter((r) => r.status === 'sent').length;

    const sendAll = async () => {
        setSending(true);
        for (let i = 0; i < rows.length; i++) {
            const r = rows[i];
            if (r.status === 'sent' || !r.email.trim()) continue;
            update(i, { status: 'sending', message: undefined });
            try {
                const res = await userService.create({ email: r.email.trim(), name: r.name.trim(), role: r.role });
                update(i, { status: 'sent', message: res?.message });
                trackTeamInviteSent(r.role, 'onboarding');
            } catch (e: any) {
                update(i, { status: 'error', message: e?.message || 'Could not send this invite' });
            }
        }
        setSending(false);
    };

    const continueNow = async () => {
        if (pending.length) {
            await sendAll();
            return; // stay so they can see each result; the next press continues
        }
        let approvalAbove: number | null = null;
        if (ruleOn && Number(ruleAmount) > 0) {
            try { approvalAbove = (await onboardingService.setApprovalRule(Number(ruleAmount))).amount; }
            catch (e: any) { setRuleError(e?.message || 'Could not save the approval rule.'); return; }
        }
        onSave({ invited: sentCount, approvalAbove });
    };

    return (
        <>
            <div className="space-y-3">
                {rows.map((r, i) => (
                    <div key={i} className="rounded-[20px] border border-[#ECEDF1] p-4">
                        <div className="grid gap-2 sm:grid-cols-[1fr_1.3fr_auto]">
                            <input value={r.name} onChange={(e) => update(i, { name: e.target.value })} disabled={r.status === 'sent'} placeholder="Name"
                                className="rounded-xl border border-[#ECEDF1] px-3 py-2.5 text-sm focus:border-black focus:outline-none disabled:bg-gray-50" />
                            <input value={r.email} onChange={(e) => update(i, { email: e.target.value })} disabled={r.status === 'sent'} placeholder="Email" type="email"
                                className="rounded-xl border border-[#ECEDF1] px-3 py-2.5 text-sm focus:border-black focus:outline-none disabled:bg-gray-50" />
                            {rows.length > 1 && r.status !== 'sent' && (
                                <button type="button" onClick={() => setRows((x) => x.filter((_, j) => j !== i))} aria-label="Remove" className="flex items-center justify-center rounded-xl px-2 text-gray-400 hover:text-gray-700">
                                    <Trash2 className="h-4 w-4" />
                                </button>
                            )}
                        </div>
                        <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label="Role">
                            {ROLES.map((role) => (
                                <button key={role.key} type="button" role="radio" aria-checked={r.role === role.key} disabled={r.status === 'sent'} title={role.hint}
                                    onClick={() => update(i, { role: role.key })}
                                    className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${r.role === role.key ? 'bg-black text-white' : 'bg-[#F0F1F5] text-gray-700 hover:bg-[#E6E8EE]'}`}>
                                    {role.label}
                                </button>
                            ))}
                        </div>
                        {r.status === 'sending' && <p className="mt-2 flex items-center gap-1.5 text-xs text-gray-500"><Loader2 className="h-3 w-3 animate-spin" /> Sending…</p>}
                        {r.status === 'sent' && <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-green-700"><Check className="h-3 w-3" /> {r.message || 'Invite sent'}</p>}
                        {r.status === 'error' && <p className="mt-2 text-xs font-medium text-red-600">{r.message}</p>}
                    </div>
                ))}
            </div>
            <button type="button" onClick={() => setRows((r) => [...r, { name: '', email: '', role: 'REQUESTOR', status: 'idle' }])}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#F0F1F5] px-4 py-2 text-sm font-medium text-gray-900 hover:bg-[#E6E8EE]">
                <Plus className="h-4 w-4" /> Add another person
            </button>

            <div className="mt-6 rounded-[20px] border border-[#ECEDF1] p-4">
                <label className="flex items-start gap-3">
                    <input type="checkbox" checked={ruleOn} onChange={(e) => setRuleOn(e.target.checked)} className="sr-only" />
                    <AnimatedCheckbox checked={ruleOn} size={22} className="mt-0.5" />
                    <span className="flex-1">
                        <span className="block text-[15px] font-bold text-gray-900">Big spending needs my approval</span>
                        <span className="mw-font-dmsans mt-0.5 block text-[13px] text-gray-500">Requests above this amount can only be approved by you (an admin). Smaller ones your approvers can handle.</span>
                    </span>
                </label>
                {ruleOn && (
                    <div className="mt-3 flex items-center gap-2 pl-7">
                        <span className="text-sm font-semibold text-gray-700">Above K</span>
                        <input value={ruleAmount} onChange={(e) => setRuleAmount(e.target.value.replace(/[^0-9.]/g, ''))} inputMode="decimal" aria-label="Approval amount"
                            className="w-32 rounded-xl border border-[#ECEDF1] px-3 py-2 text-sm focus:border-black focus:outline-none" />
                    </div>
                )}
                {ruleError && <p className="mt-2 pl-7 text-xs font-medium text-red-600">{ruleError}</p>}
            </div>
            <StepFooter
                onBack={onBack}
                loading={saving || sending}
                disabled={pending.length > 0 && !valid}
                continueLabel={pending.length ? `Send ${pending.length === 1 ? 'invite' : `${pending.length} invites`}` : sentCount || ruleOn ? 'Continue' : 'Skip for now'}
                onContinue={continueNow}
            />
        </>
    );
};
