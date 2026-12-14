import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Copy, ExternalLink, Facebook, Loader2, Upload, Sparkles } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import {
    apiJson, onboardingService, organizationService, scheduleService, recurringSuggestions, isPlaceholderBusinessName, BUSINESS_REFERRAL_SOURCES,
    type BusinessAnswers, type BusinessFindings, type PageProfile, type BusinessProfile, type RecurringTemplate,
} from 'core';
import { supabase } from '../../../lib/supabase';
import { StepFooter } from '../ui';
import { ChoiceList, SectionLabel } from './OnboardingShell';
import { INDUSTRIES } from '../constants';
import { AnimatedCheckbox } from './AnimatedCheckbox';
import { BankAvatar } from '../../BankSelect';
import { ClassifyList, classifyItemsFrom } from './ClassifyList';
import { PagePicker, QuickConnectButton, useQuickConnect } from './QuickConnectButton';
import { trackDataSourceConnected, trackStoreLinkShared, trackChecklistItemCompleted, trackFirstLookShown, trackFirstLookRetried, trackFindingsOpened } from '../../../lib/onboardingAnalytics';

/** App Store listing (the same app id as the Safari smart banner in index.html). TODO: add the Android download link. */
export const MOBILE_APP_URL = 'https://apps.apple.com/app/id6818773296';

const card = 'rounded-[20px] border border-[#ECEDF1] bg-white';
const pill = 'inline-flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium transition-colors';
const pillGrey = `${pill} bg-[#F0F1F5] text-gray-900 hover:bg-[#E6E8EE]`;
const pillBlack = `${pill} bg-black text-white hover:bg-gray-800`;
const input = 'block w-full rounded-[14px] border border-[#ECEDF1] px-4 py-3 text-[15px] text-gray-900 placeholder-gray-300 focus:border-black focus:outline-none';
const kw = (n: number) => `K${Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

// ── Connect Facebook / Instagram (before the profile, so it fills itself) ────

export const StepConnectSocial: React.FC<{
    onSave: (data: { connected: boolean }) => void;
    onBack?: () => void;
    saving: boolean;
}> = ({ onSave, onBack, saving }) => {
    const [profile, setProfile] = useState<PageProfile | null>(null);
    const [checking, setChecking] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const load = async () => {
        setChecking(true);
        try { setProfile((await onboardingService.getPageProfile()).profile); } catch { /* treat as not connected */ }
        setChecking(false);
    };
    useEffect(() => { void load(); }, []);
    // Sign-in in a pop-up (Quick connect), so the person stays on this screen.
    const qc = useQuickConnect('facebook', () => { trackDataSourceConnected('facebook', 'onboarding'); void load(); }, (m) => setError(m || null));

    return (
        <>
            <div className={`${card} p-5`}>
                {checking ? (
                    <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Checking for a connected page…</p>
                ) : profile ? (
                    <div className="flex items-center gap-4">
                        {profile.pictureUrl
                            ? <img src={profile.pictureUrl} alt="" className="h-14 w-14 rounded-2xl object-cover ring-1 ring-black/5" />
                            : <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#F0F1F5]"><Facebook className="h-6 w-6" /></span>}
                        <div className="min-w-0 flex-1">
                            <p className="text-[15px] font-bold text-gray-900">{profile.name || 'Your page'}</p>
                            <p className="mw-font-dmsans text-[13px] text-gray-500">{[profile.category, profile.city, profile.phone].filter(Boolean).join(' · ') || 'Connected'}</p>
                        </div>
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-green-50 px-3 py-2 text-xs font-bold text-green-700"><Check className="h-3.5 w-3.5" /> Connected</span>
                    </div>
                ) : (
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#F0F1F5] text-gray-900"><Facebook className="h-5 w-5" /></span>
                        <div className="min-w-0 flex-1">
                            <p className="text-[15px] font-bold text-gray-900">Facebook page and Instagram</p>
                            <p className="mw-font-dmsans mt-0.5 text-[13px] leading-5 text-gray-500">Your name, logo, phone and city come from your page. Messenger and Instagram orders become sales.</p>
                        </div>
                        <QuickConnectButton qc={qc} label="Connect" />
                    </div>
                )}
                {!profile && <PagePicker qc={qc} />}
            </div>
            {error && <p className="mt-3 text-sm font-medium text-red-600">{error}</p>}
            <p className="mw-font-dmsans mt-4 text-[13px] text-gray-400">No Facebook page? Skip this — you’ll type your details on the next screen.</p>
            <StepFooter
                onBack={onBack}
                loading={saving}
                continueLabel={profile ? 'Continue' : 'Skip for now'}
                onContinue={() => onSave({ connected: !!profile })}
            />
        </>
    );
};

// ── One profile screen: logo, phone, city, industry (pre-filled) ─────────────

export const StepProfile: React.FC<{
    organizationId: string;
    organizationName: string;
    logoUrl: string | null;
    profile: BusinessProfile | null;
    onLogoChanged: (url: string) => void;
    onNameChanged: (name: string) => Promise<void>;
    onSave: (patch: Partial<BusinessProfile>) => Promise<void>;
    onBack?: () => void;
    saving: boolean;
}> = ({ organizationId, organizationName, logoUrl, profile, onLogoChanged, onNameChanged, onSave, onBack, saving }) => {
    const [page, setPage] = useState<PageProfile | null>(null);
    const [phone, setPhone] = useState(profile?.phone || '');
    const [city, setCity] = useState(profile?.city || '');
    const [industries, setIndustries] = useState<string[]>(profile?.industries || []);
    const [busyLogo, setBusyLogo] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const fileRef = useRef<HTMLInputElement>(null);

    // Pre-fill whatever is still empty from the connected Facebook page.
    useEffect(() => {
        onboardingService.getPageProfile().then(({ profile: p }) => {
            if (!p) return;
            setPage(p);
            setPhone((v) => v || p.phone || '');
            setCity((v) => v || p.city || '');
            if (p.name && isPlaceholderBusinessName(organizationName)) void onNameChanged(p.name).catch(() => undefined);
        }).catch(() => undefined);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const upload = async (file: File) => {
        if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.type)) { setError('Use a PNG, JPG or WebP image.'); return; }
        if (file.size > 5 * 1024 * 1024) { setError('That image is larger than 5MB.'); return; }
        setBusyLogo(true); setError(null);
        try {
            const path = `${organizationId}/logo-${Date.now()}.${file.type.split('/')[1].replace('jpeg', 'jpg')}`;
            const { data, error: e } = await supabase.storage.from('organization-logos').upload(path, file, { cacheControl: '3600', upsert: true });
            if (e) throw e;
            const url = supabase.storage.from('organization-logos').getPublicUrl(data.path).data.publicUrl;
            await organizationService.updateOrganization({ logo_url: url });
            onLogoChanged(url);
        } catch (e: any) { setError(e?.message || 'Could not upload the logo.'); }
        setBusyLogo(false);
    };

    const useFacebookPicture = async () => {
        setBusyLogo(true); setError(null);
        try { onLogoChanged((await onboardingService.usePagePicture()).logoUrl); } catch (e: any) { setError(e?.message || 'Could not use that picture.'); }
        setBusyLogo(false);
    };

    const digits = phone.replace(/\D/g, '');
    const ready = digits.length >= 7 && industries.length > 0;

    return (
        <form onSubmit={(e) => { e.preventDefault(); if (ready) void onSave({ phone: phone.trim(), city: city.trim() || null, industries }); }}>
            <div className={`${card} flex items-center gap-4 p-4`}>
                {logoUrl
                    ? <img src={logoUrl} alt="Logo" className="h-16 w-16 rounded-2xl object-cover ring-1 ring-black/5" />
                    : <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#F0F1F5] text-xl font-bold text-gray-500">{organizationName.slice(0, 1)}</span>}
                <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-bold text-gray-900">{organizationName}</p>
                    <p className="mw-font-dmsans text-[13px] text-gray-500">Your logo shows on your store, links and receipts.</p>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                    {page?.pictureUrl && <button type="button" onClick={useFacebookPicture} disabled={busyLogo} className={pillGrey}><Facebook className="h-3.5 w-3.5" /> Use page picture</button>}
                    <button type="button" onClick={() => fileRef.current?.click()} disabled={busyLogo} className={pillGrey}>
                        {busyLogo ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />} {logoUrl ? 'Change' : 'Upload'}
                    </button>
                    <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
                </div>
            </div>

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <label className="block">
                    <span className="mb-1.5 block text-sm font-semibold text-gray-800">Business phone</span>
                    <input value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" inputMode="tel" placeholder="+260 97 123 4567" className={input} />
                </label>
                <label className="block">
                    <span className="mb-1.5 block text-sm font-semibold text-gray-800">City or town <span className="font-normal text-gray-400">(optional)</span></span>
                    <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Lusaka" className={input} />
                </label>
            </div>
            {page && <p className="mw-font-dmsans mt-2 text-[12px] text-gray-400">Filled in from your Facebook page. Change anything that’s out of date.</p>}

            <SectionLabel>What does your business do?</SectionLabel>
            <ChoiceList label="Industries" options={INDUSTRIES.map((i) => ({ key: i, label: i }))} value={industries} onChange={setIndustries} />
            {page?.category && !industries.length && <p className="mw-font-dmsans mt-2 text-[12px] text-gray-400">Your page says: {page.category}</p>}
            {error && <p className="mt-3 text-sm font-medium text-red-600">{error}</p>}
            <StepFooter onBack={onBack} submit loading={saving} disabled={!ready} />
        </form>
    );
};

// ── Here's what we found ─────────────────────────────────────────────────────

const SOURCE_LOGO: Record<string, string> = {
    gmail: '/integration-logos/gmail.svg', facebook: '/integration-logos/facebook-color.svg',
    instagram: '/integration-logos/instagram-color.svg', whatsapp: '/integration-logos/whatsapp-color.svg',
};
type FoundSource = NonNullable<BusinessFindings['sources']>[number];
const sourceLine = (s: FoundSource) => {
    const items = s.kind === 'gmail' ? `${s.items} email${s.items === 1 ? '' : 's'}` : `${s.items} message${s.items === 1 ? '' : 's'}`;
    if (s.state === 'error') return s.error || 'Something went wrong. Reconnect it in Settings → Integrations.';
    if (s.state === 'looking') return 'Taking a first look…';
    if (s.state === 'syncing') return `${items} in so far · the rest is syncing in the background`;
    if (s.kind === 'whatsapp' && s.items === 0) return 'Connected · new chats are recorded as they arrive';
    return `Up to date · ${items}`;
};
const PROVIDER_LOGO: Record<string, React.ReactNode> = {
    AIRTEL: <img src="/integration-logos/airtel.svg" alt="" className="h-7 w-7 shrink-0 object-contain" />,
    MTN: <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] bg-[#FFCB05]"><img src="/integration-logos/mtn.svg" alt="" className="h-auto w-5" /></span>,
    ZAMTEL: <img src="/integration-logos/zamtel.png" alt="" className="h-7 w-7 shrink-0 object-contain" />,
};
const CADENCE_LABEL: Record<string, string> = { WEEKLY: 'Every week', BIWEEKLY: 'Every two weeks', MONTHLY: 'Every month', QUARTERLY: 'Every quarter', YEARLY: 'Every year' };
/** How long the page keeps checking for the background sync (every 5 s). */
const WATCH_MS = 3 * 60_000;

export const StepFirstFindings: React.FC<{
    onSave: (data: { transactions: number; bills: number; captured?: number; contacts?: number; banks?: string[]; billKeys?: string[] }) => void;
    onBack?: () => void;
    saving: boolean;
}> = ({ onSave, onBack, saving }) => {
    const [f, setF] = useState<BusinessFindings | null>(null);
    const [error, setError] = useState(false);
    const [watching, setWatching] = useState(true);
    const [attempt, setAttempt] = useState(0);
    const [slow, setSlow] = useState(false);
    const [open, setOpen] = useState<'payments' | 'contacts' | 'banks' | 'bills' | null>(null);
    const [classifyError, setClassifyError] = useState<string | null>(null);
    // Everything found starts ticked; unticked banks and bills are left out.
    const [excluded, setExcluded] = useState<{ banks: string[]; bills: string[] }>({ banks: [], bills: [] });
    const toggle = (k: 'banks' | 'bills', v: string) => setExcluded((e) => ({ ...e, [k]: e[k].includes(v) ? e[k].filter((x) => x !== v) : [...e[k], v] }));

    // A quick first look (a few seconds) shows something straight away; then keep checking while the rest syncs.
    useEffect(() => {
        let stop = false, timer = 0;
        const started = Date.now();
        setError(false); setWatching(true); setSlow(false);
        const slowTimer = window.setTimeout(() => { if (!stop) setSlow(true); }, 30_000);
        const busy = (r: BusinessFindings) => (r.sources ?? []).some((x) => x.state === 'looking' || x.state === 'syncing') || (!r.sources && r.totalRecorded === 0);
        const again = (r: BusinessFindings) => {
            if (stop) return;
            if (busy(r) && Date.now() - started < WATCH_MS) timer = window.setTimeout(() => void onboardingService.getFindings().then(show).catch(() => undefined), 5000);
            else setWatching(false);
        };
        let reported = false;
        const show = (r: BusinessFindings) => {
            if (stop) return;
            if (!reported && !busy(r)) {
                reported = true;
                trackFirstLookShown({ payments: r.totalRecorded + (r.captured?.length ?? 0), contacts: r.contacts?.length ?? 0, sources: r.sources?.length ?? 0, sourcesWithError: (r.sources ?? []).filter((x) => x.state === 'error').length, waitedMs: Date.now() - started });
            }
            setF(r); again(r);
        };
        if (attempt > 0) trackFirstLookRetried();
        onboardingService.firstLook(attempt > 0)
            .catch(() => onboardingService.getFindings())
            .then(show)
            .catch(() => { if (!stop) setError(true); });
        return () => { stop = true; window.clearTimeout(timer); window.clearTimeout(slowTimer); };
    }, [attempt]);

    const captured = f?.captured ?? [];
    const contacts = f?.contacts ?? [];
    const sources = f?.sources ?? [];
    const syncing = watching && sources.some((x) => x.state === 'looking' || x.state === 'syncing');
    const tiles = f ? [
        { k: 'payments' as const, n: f.totalRecorded + captured.length, l: 'payments and orders found' },
        { k: 'contacts' as const, n: contacts.length, l: 'customers and suppliers' },
        { k: 'banks' as const, n: f.providers.length, l: 'banks and networks' },
        { k: 'bills' as const, n: f.bills.length, l: 'regular payments' },
    ] : [];
    const empty = f && f.totalRecorded === 0 && captured.length === 0 && contacts.length === 0 && f.providers.length === 0 && f.bills.length === 0;

    return (
        <>
            {!f && !error && (
                <div className={`${card} p-5`}>
                    <p className="flex items-center gap-2 text-[15px] font-bold text-gray-900"><Loader2 className="h-4 w-4 animate-spin" /> Taking a first look…</p>
                    <p className="mw-font-dmsans mt-1 text-[13px] text-gray-500">Reading today’s emails and your latest chats. This takes a few seconds — everything older keeps syncing in the background.</p>
                </div>
            )}
            {error && (
                <div className={`${card} p-5`}>
                    <p className="text-[15px] font-bold text-gray-900">We couldn’t take a look right now</p>
                    <p className="mw-font-dmsans mt-1 text-[13px] text-gray-500">Nothing is lost. You can try again, or carry on and everything will appear in your Cash Ledger as it syncs.</p>
                    <button type="button" onClick={() => { setF(null); setAttempt((n) => n + 1); }} className="mt-3 rounded-full bg-[#F0F1F5] px-4 py-2 text-sm font-medium text-gray-900 hover:bg-[#E6E8EE]">Try again</button>
                </div>
            )}
            {f && (
                <div className="space-y-5">
                    {f.profile && (f.profile.pictureUrl || f.profile.about) && (
                        <div className={`${card} flex items-center gap-4 p-4`}>
                            {f.profile.pictureUrl
                                ? <img src={f.profile.pictureUrl} alt="" className="h-12 w-12 shrink-0 rounded-xl object-cover ring-1 ring-black/5" />
                                : <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#F4F5F7]"><Sparkles className="h-5 w-5 text-gray-500" /></span>}
                            <div className="min-w-0">
                                <p className="truncate text-[15px] font-bold text-gray-900">{f.profile.name || 'Your business'}</p>
                                <p className="mw-font-dmsans line-clamp-2 text-[12.5px] text-gray-500">{f.profile.about || 'Logo found — we’ll use it on your store, invoices and receipts.'}</p>
                            </div>
                        </div>
                    )}

                    {sources.length > 0 && (
                        <div className={`${card} divide-y divide-[#F0F1F5]`} role="status" aria-live="polite">
                            {sources.map((x) => (
                                <div key={x.id} className="flex items-center gap-3 px-4 py-3">
                                    {SOURCE_LOGO[x.kind] ? <img src={SOURCE_LOGO[x.kind]} alt="" className="h-6 w-6 shrink-0 object-contain" /> : <span className="h-6 w-6 shrink-0 rounded-md bg-[#F4F5F7]" />}
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[14px] font-medium text-gray-900">{x.label}</p>
                                        <p className={`mw-font-dmsans text-[12px] ${x.state === 'error' ? 'text-red-600' : 'text-gray-500'}`}>{sourceLine(x)}</p>
                                    </div>
                                    {x.state === 'error' && (
                                        <button type="button" onClick={() => setAttempt((n) => n + 1)} className="shrink-0 rounded-full bg-[#F0F1F5] px-3 py-1.5 text-xs font-medium text-gray-900 hover:bg-[#E6E8EE]">Try again</button>
                                    )}
                                    {x.state === 'looking' || (x.state === 'syncing' && watching)
                                        ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-gray-400" />
                                        : x.state === 'live' ? <Check className="h-4 w-4 shrink-0 text-green-600" /> : null}
                                </div>
                            ))}
                        </div>
                    )}

                    {slow && syncing && (
                        <p className="mw-font-dmsans text-[12.5px] text-gray-500">This is taking longer than usual. You don’t have to wait: press Continue and it keeps syncing while you finish setting up.</p>
                    )}

                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        {tiles.map((x) => {
                            const on = open === x.k;
                            return (
                                <button
                                    key={x.k}
                                    type="button"
                                    disabled={x.n === 0}
                                    aria-expanded={on}
                                    onClick={() => { if (!on) trackFindingsOpened(x.k, x.n); setOpen(on ? null : x.k); }}
                                    className={`group ${card} flex flex-col p-4 text-left transition-colors disabled:cursor-default ${on ? 'border-black' : 'hover:border-gray-300 disabled:hover:border-[#ECEDF1]'}`}
                                >
                                    <p className="text-2xl font-bold text-gray-900">{x.n}</p>
                                    {x.n > 0 && <span className="mt-1 self-start rounded-full bg-[#0B57D0] px-2.5 py-0.5 text-[11px] font-semibold text-white">New</span>}
                                    <p className="mw-font-dmsans mt-1.5 flex-1 text-[12px] leading-4 text-gray-500">{x.l}</p>
                                    <span className={`mt-3 inline-flex items-center gap-1 self-start rounded-full px-3 py-1 text-[12.5px] font-medium transition-colors group-disabled:opacity-40 ${on ? 'bg-black text-white' : 'bg-[#F0F1F5] text-gray-900 group-hover:bg-[#E6E8EE] group-disabled:bg-[#F0F1F5]'}`}>
                                        {on ? 'Hide' : 'View'} <ChevronDown className={`h-3.5 w-3.5 transition-transform ${on ? 'rotate-180' : ''}`} />
                                    </span>
                                </button>
                            );
                        })}
                    </div>

                    {open === 'payments' && (
                        <div className="space-y-3">
                            <ClassifyList items={classifyItemsFrom(f)} onError={setClassifyError} />
                            {classifyError && <p className="text-[13px] font-medium text-red-600">{classifyError}</p>}
                            {f.totalRecorded > f.transactions.length && (
                                <p className="mw-font-dmsans text-[12.5px] text-gray-500">
                                    And {f.totalRecorded - f.transactions.length} more in your <a href="/cashbook" target="_blank" rel="noreferrer" className="font-medium text-gray-900 underline">Cash Ledger</a>.
                                </p>
                            )}
                        </div>
                    )}

                    {open === 'contacts' && (
                        <div className={`${card} divide-y divide-[#F0F1F5]`}>
                            {contacts.map((c) => (
                                <div key={c.name} className="flex items-center gap-3 px-4 py-3">
                                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#F4F5F7] text-[12px] font-bold text-gray-700">{c.name.slice(0, 1).toUpperCase()}</span>
                                    <p className="min-w-0 flex-1 truncate text-[14px] font-medium text-gray-900">{c.name}</p>
                                    <span className="mw-font-dmsans shrink-0 text-[12px] text-gray-500">{c.role === 'contact' ? '' : `${c.role[0].toUpperCase()}${c.role.slice(1)} · `}{c.source}</span>
                                </div>
                            ))}
                        </div>
                    )}

                    {open === 'banks' && (
                        <div className={`${card} divide-y divide-[#F0F1F5]`}>
                            {f.providers.map((p) => {
                                const on = !excluded.banks.includes(p.code);
                                return (
                                    <button key={p.code} type="button" role="checkbox" aria-checked={on} onClick={() => toggle('banks', p.code)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[#FAFAFB]">
                                        <AnimatedCheckbox checked={on} />
                                        {PROVIDER_LOGO[p.code] ?? <BankAvatar name={p.name} size={28} />}
                                        <p className="min-w-0 flex-1 truncate text-[14px] font-medium text-gray-900">{p.name}</p>
                                        <span className="mw-font-dmsans shrink-0 text-[12px] text-gray-500">Seen in your mailbox</span>
                                    </button>
                                );
                            })}
                            <p className="mw-font-dmsans px-4 py-2.5 text-[12px] text-gray-400">Untick any you don’t use for the business.</p>
                        </div>
                    )}

                    {open === 'bills' && (
                        <div className={`${card} divide-y divide-[#F0F1F5]`}>
                            {f.bills.map((b) => (
                                <button key={b.key} type="button" role="checkbox" aria-checked={!excluded.bills.includes(b.key)} onClick={() => toggle('bills', b.key)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[#FAFAFB]">
                                    <AnimatedCheckbox checked={!excluded.bills.includes(b.key)} />
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[14px] font-medium text-gray-900">{b.title}</p>
                                        <p className="mw-font-dmsans text-[12px] text-gray-500">{CADENCE_LABEL[b.cadence] ?? b.cadence}</p>
                                    </div>
                                    {b.amount > 0 && <p className="text-[14px] font-bold text-gray-900">{kw(b.amount)}</p>}
                                </button>
                            ))}
                            <p className="mw-font-dmsans px-4 py-2.5 text-[12px] text-gray-400">Ticked ones are suggested when you set up your regular payments.</p>
                        </div>
                    )}
                    {empty && (
                        <div className={`${card} p-5`}>
                            <p className="flex items-center gap-2 text-[15px] font-bold text-gray-900">{syncing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} {syncing ? 'Still syncing…' : 'Nothing yet — that’s normal'}</p>
                            <p className="mw-font-dmsans mt-1 text-[13px] text-gray-500">{syncing ? 'You can carry on — syncing keeps going while you finish setting up.' : 'New payments are recorded as they arrive. We’ll email you when the first ones are in.'}</p>
                        </div>
                    )}
                    {!empty && syncing && <p className="mw-font-dmsans text-[12.5px] text-gray-400">More is coming in. You can carry on — syncing keeps going while you finish setting up.</p>}
                    {f.transactions.length > 0 && (
                        <a href="/cashbook" target="_blank" rel="noreferrer" className={pillGrey}>Check the categories <ExternalLink className="h-3.5 w-3.5" /></a>
                    )}
                </div>
            )}
            <StepFooter
                onBack={onBack}
                loading={saving}
                onContinue={() => onSave({
                    transactions: f?.totalRecorded ?? 0, bills: f?.bills.length ?? 0, captured: captured.length, contacts: contacts.length,
                    banks: (f?.providers ?? []).map((p) => p.code).filter((c) => !excluded.banks.includes(c)),
                    billKeys: (f?.bills ?? []).map((b) => b.key).filter((k) => !excluded.bills.includes(k)),
                })}
            />
        </>
    );
};

// ── Store link and sharing ───────────────────────────────────────────────────

export const StepStoreShare: React.FC<{
    businessName: string;
    onSave: (data: { shared: string[] }) => void;
    onBack?: () => void;
    saving: boolean;
}> = ({ businessName, onSave, onBack, saving }) => {
    const [url, setUrl] = useState<string | null>(null);
    const [shared, setShared] = useState<string[]>([]);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        organizationService.getOrCreateQuickLinkUsername()
            .then((u) => setUrl(`${window.location.origin}/${u}/store`))
            .catch(() => setError('We couldn’t make your store link. You’ll find it under Products.'));
    }, []);

    const mark = (channel: 'copy' | 'whatsapp' | 'facebook' | 'other') => {
        setShared((s) => [...new Set([...s, channel])]);
        trackStoreLinkShared(channel, 'onboarding');
        void onboardingService.storeShared(channel).catch(() => undefined);
    };
    const text = url ? `Shop with ${businessName} and pay by mobile money or card: ${url}` : '';

    return (
        <>
            {url ? (
                <div className={`${card} flex flex-col items-center gap-5 p-6 sm:flex-row sm:items-start`}>
                    <div className="rounded-2xl bg-white p-2 ring-1 ring-black/5"><QRCodeSVG value={url} size={132} /></div>
                    <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-semibold uppercase tracking-wide text-gray-400">Your Store and Catalogue</p>
                        <p className="mt-1 break-all text-[15px] font-bold text-gray-900">{url}</p>
                        <div className="mt-4 flex flex-wrap gap-2">
                            <button type="button" className={pillBlack} onClick={() => { void navigator.clipboard?.writeText(url); mark('copy'); }}>
                                {shared.includes('copy') ? <><Check className="h-3.5 w-3.5" /> Copied</> : <><Copy className="h-3.5 w-3.5" /> Copy link</>}
                            </button>
                            <a className={pillGrey} href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer" onClick={() => mark('whatsapp')}>WhatsApp</a>
                            <a className={pillGrey} href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`} target="_blank" rel="noreferrer" onClick={() => mark('facebook')}>Facebook</a>
                            <a className={pillGrey} href={url} target="_blank" rel="noreferrer" onClick={() => mark('other')}>Open <ExternalLink className="h-3.5 w-3.5" /></a>
                        </div>
                        <p className="mw-font-dmsans mt-3 text-[12px] text-gray-400">Tip: paste the link in your Instagram bio and WhatsApp status. Print the QR code for your counter.</p>
                    </div>
                </div>
            ) : error ? <p className="text-sm text-gray-500">{error}</p> : <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Making your link…</p>}
            <StepFooter onBack={onBack} loading={saving} continueLabel={shared.length ? 'Continue' : 'Skip for now'} onContinue={() => onSave({ shared })} />
        </>
    );
};

// ── Regular costs → schedules ────────────────────────────────────────────────

interface BillRow { key: string; title: string; amount: string; cadence: string; category: string; on: boolean; fromHistory?: boolean }

const firstOfNextMonth = () => { const d = new Date(); return new Date(Date.UTC(d.getFullYear(), d.getMonth() + 1, 1)).toISOString().slice(0, 10); };
const CADENCES = [{ k: 'WEEKLY', l: 'Weekly' }, { k: 'MONTHLY', l: 'Monthly' }, { k: 'QUARTERLY', l: 'Quarterly' }, { k: 'YEARLY', l: 'Yearly' }];

export const StepRecurring: React.FC<{
    answers: BusinessAnswers;
    industries: string[];
    /** The regular payments ticked on "Here's what we found"; undefined when that step wasn't shown. */
    foundBills?: string[];
    onSave: (data: { added: number; titles: string[] }) => void;
    onBack?: () => void;
    saving: boolean;
}> = ({ answers, industries, foundBills, onSave, onBack, saving }) => {
    const templates = useMemo<RecurringTemplate[]>(() => recurringSuggestions(industries, answers), [industries, answers]);
    const [rows, setRows] = useState<BillRow[]>(() => templates.map((t) => ({ key: t.key, title: t.title, amount: '', cadence: t.cadence, category: t.category, on: false })));
    const [dueDate, setDueDate] = useState(firstOfNextMonth());
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Payments that already repeat in their records come first, pre-filled.
    useEffect(() => {
        apiJson<{ suggestions: { key: string; title: string; amount: number; cadence: string }[] }>('/schedules/suggestions')
            .then(({ suggestions }) => setRows((r) => [
                ...suggestions.slice(0, 5).map((s) => ({ key: `hist:${s.key}`, title: s.title, amount: String(s.amount), cadence: s.cadence, category: 'GENERAL_EXPENSES', on: !foundBills || foundBills.includes(s.key), fromHistory: true })),
                ...r,
            ]))
            .catch(() => undefined);
    }, []);

    const update = (i: number, patch: Partial<BillRow>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    const chosen = rows.filter((r) => r.on);
    const valid = chosen.every((r) => Number(r.amount) > 0 && r.title.trim());

    const save = async () => {
        if (!chosen.length) { onSave({ added: 0, titles: [] }); return; }
        setBusy(true); setError(null);
        const done: string[] = [];
        try {
            for (const r of chosen) {
                if (r.fromHistory) await apiJson('/schedules/suggestions/accept', { method: 'POST', body: JSON.stringify({ key: r.key.slice(5) }) });
                else await scheduleService.create({ title: r.title.trim(), amount: Number(r.amount), category: r.category as any, cadence: r.cadence as any, next_due_date: dueDate });
                done.push(r.title);
            }
            trackChecklistItemCompleted('regular_bills');
            onSave({ added: done.length, titles: done });
        } catch (e: any) {
            setError(`${done.length ? `Added ${done.join(', ')}. ` : ''}${e?.message || 'Could not add that one.'}`);
        }
        setBusy(false);
    };

    return (
        <>
            <div className="space-y-2">
                {rows.map((r, i) => (
                    <div key={r.key} className={`${card} flex flex-wrap items-center gap-3 p-3 ${r.on ? 'border-[#C4C8D2]' : ''}`}>
                        <button type="button" role="checkbox" aria-checked={r.on} aria-label={r.title} onClick={() => update(i, { on: !r.on })} className="shrink-0">
                            <AnimatedCheckbox checked={r.on} />
                        </button>
                        <div className="min-w-[8rem] flex-1">
                            <p className="text-[14px] font-semibold text-gray-900">{r.title}</p>
                            {r.fromHistory && <p className="mw-font-dmsans text-[11px] text-gray-400">Found in your transactions</p>}
                        </div>
                        {r.on && (
                            <>
                                <input value={r.amount} onChange={(e) => update(i, { amount: e.target.value.replace(/[^0-9.]/g, '') })} inputMode="decimal" placeholder="Amount (K)" aria-label={`${r.title} amount`}
                                    className="w-32 rounded-xl border border-[#ECEDF1] px-3 py-2 text-sm focus:border-black focus:outline-none" />
                                <select value={r.cadence} onChange={(e) => update(i, { cadence: e.target.value })} aria-label={`${r.title} how often`}
                                    className="rounded-xl border border-[#ECEDF1] bg-white px-3 py-2 text-sm focus:border-black focus:outline-none">
                                    {CADENCES.map((c) => <option key={c.k} value={c.k}>{c.l}</option>)}
                                </select>
                            </>
                        )}
                    </div>
                ))}
            </div>
            {chosen.some((r) => !r.fromHistory) && (
                <label className="mt-4 flex items-center gap-3 text-sm text-gray-700">
                    First due on
                    <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="rounded-xl border border-[#ECEDF1] px-3 py-2 text-sm focus:border-black focus:outline-none" />
                </label>
            )}
            {error && <p className="mt-3 text-sm font-medium text-red-600">{error}</p>}
            <StepFooter onBack={onBack} loading={saving || busy} disabled={!valid}
                continueLabel={chosen.length ? `Add ${chosen.length === 1 ? '1 payment' : `${chosen.length} payments`}` : 'Skip for now'}
                onContinue={save} />
        </>
    );
};

// ── One last thing: the phone app, and how they heard about us ───────────────

export const StepFirstWin: React.FC<{
    /** Asked here, at the very end, not up front: by now they've had something back from MoneyWise. */
    initialReferral?: string | null;
    onSave: (data: { referral: string | null; appLinkOpened: boolean }) => void;
    onBack?: () => void;
    saving: boolean;
}> = ({ initialReferral, onSave, onBack, saving }) => {
    const [referral, setReferral] = useState<string | null>(initialReferral ?? null);
    const [opened, setOpened] = useState(false);
    return (
        <>
            <div className={`${card} flex items-center gap-4 p-4`}>
                <div className="hidden rounded-xl bg-white p-1.5 ring-1 ring-black/5 sm:block"><QRCodeSVG value={MOBILE_APP_URL} size={96} /></div>
                <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-bold text-gray-900">Get the phone app</p>
                    <p className="mw-font-dmsans text-[13px] leading-5 text-gray-500">Scan with your phone. It records your mobile money SMS as they arrive, and reads receipts you snap.</p>
                </div>
                <a href={MOBILE_APP_URL} target="_blank" rel="noreferrer" onClick={() => setOpened(true)} className={`${pillGrey} sm:hidden`}>Download</a>
            </div>
            <div className="mt-8">
                <p className="text-sm font-bold text-gray-900">How did you hear about MoneyWise? <span className="ml-1 text-xs font-medium text-gray-400">Optional</span></p>
                <div role="radiogroup" aria-label="How did you hear about MoneyWise" className="mt-3 flex flex-wrap gap-2">
                    {BUSINESS_REFERRAL_SOURCES.map((o) => (
                        <button key={o.key} type="button" role="radio" aria-checked={referral === o.key}
                            onClick={() => setReferral(referral === o.key ? null : o.key)}
                            className={`${pill} ${referral === o.key ? 'bg-black text-white' : 'bg-[#F0F1F5] text-gray-900 hover:bg-[#E6E8EE]'}`}>
                            {o.label}
                        </button>
                    ))}
                </div>
            </div>
            <StepFooter onBack={onBack} loading={saving} continueLabel="Finish setup" onContinue={() => onSave({ referral, appLinkOpened: opened })} />
        </>
    );
};
