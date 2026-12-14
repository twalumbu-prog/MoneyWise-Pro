import React, { useState } from 'react';
import {
    BUSINESS_GOALS, BUSINESS_PAIN_POINTS, BUSINESS_TEAM_SIZES, BUSINESS_RECORD_FORMATS, BUSINESS_RECORD_KINDS,
    BUSINESS_ACCOUNTING_APPS, BUSINESS_PAYMENT_METHODS, BUSINESS_CUSTOMER_CHANNELS, BUSINESS_PAYMENT_CONFIRMATIONS, isPlaceholderBusinessName,
} from 'core';
import { Banknote, CreditCard, FileText, Globe, Info, Landmark, Mail, MailCheck, MessageSquare, Phone, Receipt, Smartphone, Store } from 'lucide-react';
import { StepFooter } from '../ui';
import { ChoiceList, SectionLabel } from './OnboardingShell';
import { BankMultiSelect, splitBanks } from './BankMultiSelect';

/** Every question step: its saved answers in, its new answers out. */
interface QuestionProps<T> {
    initial: Partial<T>;
    onSave: (answers: T) => void;
    onBack?: () => void;
    saving: boolean;
}

const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

// ── Business name ────────────────────────────────────────────────────────────

/** Asked here instead of at sign-up. A placeholder name from sign-up ("Kim's Business") starts the field empty. */
export const StepBusinessName: React.FC<{
    currentName: string;
    onSave: (name: string) => void;
    saving: boolean;
    error?: string | null;
}> = ({ currentName, onSave, saving, error }) => {
    const [name, setName] = useState(isPlaceholderBusinessName(currentName) ? '' : currentName);
    const trimmed = name.trim();
    return (
        <form onSubmit={(e) => { e.preventDefault(); if (trimmed.length >= 2) onSave(trimmed); }}>
            <label htmlFor="business-name" className="sr-only">Business name</label>
            <input
                id="business-name"
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
                placeholder="e.g. Kapambwe Traders"
                aria-invalid={!!error}
                className="block w-full rounded-[20px] border border-[#ECEDF1] bg-white px-5 py-4 text-lg font-medium text-gray-900 placeholder-gray-300 focus:border-black focus:outline-none focus:ring-0"
            />
            {error && <p className="mt-2 text-sm font-medium text-red-600">{error}</p>}
            <p className="mw-font-dmsans mt-3 text-[13px] text-gray-400">Use the name customers know. You can change it later.</p>
            <StepFooter submit continueLabel="Continue" loading={saving} disabled={trimmed.length < 2} />
        </form>
    );
};

// ── Goals ────────────────────────────────────────────────────────────────────
// "How did you hear about MoneyWise?" is asked on the last step instead, once they've had something back.

export interface GoalsAnswers { goals: string[] }

export const StepGoals: React.FC<QuestionProps<GoalsAnswers>> = ({ initial, onSave, onBack, saving }) => {
    const [goals, setGoals] = useState<string[]>(strs(initial.goals));
    return (
        <>
            <ChoiceList label="Goals" options={BUSINESS_GOALS} value={goals} onChange={setGoals} />
            <StepFooter onBack={onBack} loading={saving} disabled={goals.length === 0} onContinue={() => onSave({ goals })} />
        </>
    );
};

// ── Where customers place orders (decides which accounts to connect first) ─

export interface ChannelAnswers { channels: string[] }

/** The real app logos for the apps (on no background), and a plain icon on a grey tile for the rest. */
const brandLogo = (file: string, alt: string) => <img src={`/integration-logos/${file}`} alt={alt} className="h-7 w-7 object-contain" />;
const plainIcon = (Icon: React.ComponentType<{ className?: string }>) => (
    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F4F5F7] text-gray-800"><Icon className="h-[18px] w-[18px]" /></span>
);
const CHANNEL_ICONS: Record<string, React.ReactNode> = {
    whatsapp: brandLogo('whatsapp-color.svg', 'WhatsApp'),
    facebook: brandLogo('facebook-color.svg', 'Facebook'),
    instagram: brandLogo('instagram-color.svg', 'Instagram'),
    tiktok: brandLogo('tiktok-color.svg', 'TikTok'),
    in_person: plainIcon(Store),
    calls_sms: plainIcon(Phone),
    email: plainIcon(Mail),
    website: plainIcon(Globe),
};

const PAYMENT_METHOD_ICONS: Record<string, React.ReactNode> = {
    airtel_money: brandLogo('airtel.svg', 'Airtel Money'),
    // The MTN file is the black oval mark only; MTN shows it on its yellow (as the mobile app does).
    mtn_momo: <span className="flex h-8 w-8 items-center justify-center rounded-[9px] bg-[#FFCB05]"><img src="/integration-logos/mtn.svg" alt="MTN Mobile Money" className="h-auto w-6" /></span>,
    zamtel_kwacha: brandLogo('zamtel.png', 'Zamtel Kwacha'),
    bank_transfer: plainIcon(Landmark),
    cash: plainIcon(Banknote),
    card: plainIcon(CreditCard),
    credit: plainIcon(FileText),
};

/** The WhatsApp mark as a thin black outline (bubble with its tail, handset inside), to sit with the other outline icons. */
const WhatsAppOutline: React.FC<{ className?: string }> = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
        <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
        <path strokeWidth={1.6} d="M9.2 8.3c.3-.5.8-.5 1.1-.2l.8 1.2c.2.3.1.7-.1.9l-.5.5c.5 1 1.3 1.8 2.3 2.3l.5-.5c.2-.2.6-.3.9-.1l1.2.8c.3.3.3.8-.2 1.1-.6.4-1.5.6-2.3.3-1.9-.7-3.5-2.3-4.2-4.2-.3-.8-.1-1.6.5-2.1z" />
    </svg>
);

const CONFIRMATION_ICONS: Record<string, React.ReactNode> = {
    sms: plainIcon(MessageSquare),
    whatsapp: plainIcon(WhatsAppOutline),
    email_proof: plainIcon(MailCheck),
    email: plainIcon(Mail),
    bank_app: plainIcon(Smartphone),
    statements: plainIcon(FileText),
    in_person: plainIcon(Receipt),
};

const withIcons = <T extends { key: string }>(list: T[], icons: Record<string, React.ReactNode>) => list.map((o) => ({ ...o, icon: icons[o.key] }));

export const StepCustomerChannels: React.FC<QuestionProps<ChannelAnswers & { main?: string; others?: string[] }>> = ({ initial, onSave, onBack, saving }) => {
    // The first version saved { main, others }: read it as one list.
    const start = strs(initial.channels).length ? strs(initial.channels)
        : [...new Set([typeof initial.main === 'string' ? initial.main : '', ...strs(initial.others)].filter(Boolean))];
    const [channels, setChannels] = useState<string[]>(start);
    const options = BUSINESS_CUSTOMER_CHANNELS.map((c) => ({ ...c, icon: CHANNEL_ICONS[c.key] }));
    return (
        <>
            <p className="mw-font-dmsans -mt-1 mb-4 flex items-start gap-1.5 text-[12.5px] leading-5 text-gray-400">
                <Info className="mt-[3px] h-3.5 w-3.5 shrink-0" aria-hidden />
                <span>We’ll connect these next, so orders and payments that come in there are tracked for you automatically.</span>
            </p>
            <ChoiceList label="Where customers place orders" options={options} value={channels} onChange={setChannels} />
            <StepFooter onBack={onBack} loading={saving} disabled={channels.length === 0} onContinue={() => onSave({ channels })} />
        </>
    );
};

// ── Pain points ──────────────────────────────────────────────────────────────

export interface PainAnswers { painPoints: string[]; painOther: string }

export const StepPainPoints: React.FC<QuestionProps<PainAnswers>> = ({ initial, onSave, onBack, saving }) => {
    const [painPoints, setPainPoints] = useState<string[]>(strs(initial.painPoints));
    const [painOther, setPainOther] = useState(typeof initial.painOther === 'string' ? initial.painOther : '');
    const any = painPoints.length > 0 || painOther.trim().length > 0;
    return (
        <>
            <ChoiceList label="Biggest challenges" options={BUSINESS_PAIN_POINTS} value={painPoints} onChange={setPainPoints} />
            <SectionLabel optional>Anything else?</SectionLabel>
            <textarea
                value={painOther}
                onChange={(e) => setPainOther(e.target.value)}
                maxLength={500}
                rows={2}
                placeholder="Tell us in your own words"
                className="mw-font-dmsans block w-full resize-none rounded-[20px] border border-[#ECEDF1] px-4 py-3 text-[15px] text-gray-900 placeholder-gray-300 focus:border-black focus:outline-none"
            />
            <StepFooter
                onBack={onBack}
                loading={saving}
                continueLabel={any ? 'Continue' : 'Skip for now'}
                onContinue={() => onSave({ painPoints, painOther: painOther.trim() })}
            />
        </>
    );
};

// ── Team size ────────────────────────────────────────────────────────────────

export interface TeamSizeAnswers { teamSize: string }

export const StepTeamSize: React.FC<QuestionProps<TeamSizeAnswers>> = ({ initial, onSave, onBack, saving }) => {
    const [size, setSize] = useState<string[]>(initial.teamSize ? [initial.teamSize] : []);
    return (
        <>
            <ChoiceList label="Team size" options={BUSINESS_TEAM_SIZES} value={size} onChange={setSize} multi={false} />
            <StepFooter onBack={onBack} loading={saving} disabled={size.length === 0} onContinue={() => onSave({ teamSize: size[0] })} />
        </>
    );
};

// ── Existing records ─────────────────────────────────────────────────────────

export interface RecordsAnswers { formats: string[]; kinds: string[]; accountingApp: string | null }

export const StepRecords: React.FC<QuestionProps<RecordsAnswers>> = ({ initial, onSave, onBack, saving }) => {
    const [formats, setFormats] = useState<string[]>(strs(initial.formats));
    const [kinds, setKinds] = useState<string[]>(strs(initial.kinds));
    const [app, setApp] = useState<string[]>(initial.accountingApp ? [initial.accountingApp] : []);
    const bringing = formats.some((f) => f !== 'none');
    const needsApp = formats.includes('accounting_app');
    const ready = formats.length > 0 && (!bringing || kinds.length > 0) && (!needsApp || app.length > 0);
    return (
        <>
            <ChoiceList label="Record formats" options={BUSINESS_RECORD_FORMATS} value={formats} onChange={setFormats} exclusive={['none']} columns={1} />
            {needsApp && (
                <>
                    <SectionLabel>Which accounting app?</SectionLabel>
                    <ChoiceList label="Accounting app" options={BUSINESS_ACCOUNTING_APPS} value={app} onChange={setApp} multi={false} />
                </>
            )}
            {bringing && (
                <>
                    <SectionLabel>What do your records cover?</SectionLabel>
                    <ChoiceList label="Record contents" options={BUSINESS_RECORD_KINDS} value={kinds} onChange={setKinds} />
                </>
            )}
            <StepFooter
                onBack={onBack}
                loading={saving}
                disabled={!ready}
                onContinue={() => onSave({ formats, kinds: bringing ? kinds : [], accountingApp: needsApp ? app[0] ?? null : null })}
            />
        </>
    );
};

// ── How money moves ──────────────────────────────────────────────────────────

export interface MoneyFlowAnswers { paymentMethods: string[]; banks: string }

export const StepMoneyFlows: React.FC<QuestionProps<MoneyFlowAnswers>> = ({ initial, onSave, onBack, saving }) => {
    // Saved before the networks were split out: "mobile_money" can't be mapped to one network, so it starts unticked.
    const [methods, setMethods] = useState<string[]>(strs(initial.paymentMethods).filter((m) => m !== 'mobile_money'));
    const [banks, setBanks] = useState<string[]>(typeof initial.banks === 'string' ? splitBanks(initial.banks) : []);
    const any = methods.length > 0;
    return (
        <>
            <ChoiceList label="How customers pay" options={withIcons(BUSINESS_PAYMENT_METHODS, PAYMENT_METHOD_ICONS)} value={methods} onChange={setMethods} />
            {methods.includes('bank_transfer') && (
                <>
                    <SectionLabel optional>Which bank accounts?</SectionLabel>
                    <BankMultiSelect value={banks} onChange={setBanks} />
                </>
            )}
            <StepFooter
                onBack={onBack}
                loading={saving}
                continueLabel={any ? 'Continue' : 'Skip for now'}
                onContinue={() => onSave({ paymentMethods: methods, banks: methods.includes('bank_transfer') ? banks.join(', ').slice(0, 200) : '' })}
            />
        </>
    );
};

// ── Where payments show up ───────────────────────────────────────────────────

export interface PaymentConfirmationAnswers { confirmations: string[] }

export const StepPaymentConfirmations: React.FC<QuestionProps<PaymentConfirmationAnswers>> = ({ initial, onSave, onBack, saving }) => {
    const [confirmations, setConfirmations] = useState<string[]>(strs(initial.confirmations));
    return (
        <>
            <ChoiceList label="Where you see payment confirmations" options={withIcons(BUSINESS_PAYMENT_CONFIRMATIONS, CONFIRMATION_ICONS)} value={confirmations} onChange={setConfirmations} />
            <StepFooter
                onBack={onBack}
                loading={saving}
                continueLabel={confirmations.length ? 'Continue' : 'Skip for now'}
                onContinue={() => onSave({ confirmations })}
            />
        </>
    );
};
