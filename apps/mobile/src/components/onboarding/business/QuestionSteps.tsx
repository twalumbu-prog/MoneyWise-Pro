import React, { useState } from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { Banknote, CreditCard, FileText, Globe, Info, Landmark, Mail, MailCheck, MessageCircle, MessageSquare, Phone, Plus, Receipt, Smartphone, Store } from 'lucide-react-native';
import {
    BUSINESS_GOALS, BUSINESS_PAIN_POINTS, BUSINESS_TEAM_SIZES, BUSINESS_RECORD_FORMATS, BUSINESS_RECORD_KINDS,
    BUSINESS_ACCOUNTING_APPS, BUSINESS_PAYMENT_METHODS, BUSINESS_CUSTOMER_CHANNELS, BUSINESS_PAYMENT_CONFIRMATIONS, isPlaceholderBusinessName,
} from 'core';
import { colors, radius } from '../../../theme/tokens';
import { AirtelLogo, MtnLogo, ZamtelLogo } from '../personal/ProviderLogos';
import { BankAvatar } from '../../BankAvatar';
import { AnimatedCheckbox } from '../personal/AnimatedCheckbox';
import { BrandLogo } from './BrandLogo';
import { BizShell, ChoiceList, Field, Pill, SectionLabel, text, type Choice, type Shell } from './ui';

interface QuestionProps {
    shell: Shell;
    /** The step's saved answers. */
    initial: Record<string, any>;
    onSave: (answers: Record<string, unknown>) => void;
}

const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

const Tile = ({ Icon }: { Icon: React.ComponentType<{ size?: number; color?: string }> }) => (
    <View style={styles.tile}><Icon size={18} color={colors.text} /></View>
);
const withIcons = (list: { key: string; label: string; hint?: string }[], icons: Record<string, React.ReactNode>): Choice[] =>
    list.map((o) => ({ key: o.key, label: o.label, hint: o.hint, icon: icons[o.key] }));

export function StepBusinessName({ shell, currentName, onSave }: { shell: Shell; currentName: string; onSave: (name: string) => void }) {
    const [name, setName] = useState(isPlaceholderBusinessName(currentName) ? '' : currentName);
    const trimmed = name.trim();
    const submit = () => { if (trimmed.length >= 2) onSave(trimmed); };
    return (
        <BizShell shell={shell} onContinue={submit} continueDisabled={trimmed.length < 2}>
            <Field
                value={name} onChangeText={setName} maxLength={120} placeholder="e.g. Kapambwe Traders" autoFocus autoCapitalize="words"
                returnKeyType="next" onSubmitEditing={submit} style={{ fontSize: 17, minHeight: 56, borderRadius: 20 }}
            />
            <Text style={[text.small, { marginTop: 10 }]}>Use the name customers know. You can change it later.</Text>
        </BizShell>
    );
}

export function StepGoals({ shell, initial, onSave }: QuestionProps) {
    const [goals, setGoals] = useState(strs(initial.goals));
    return (
        <BizShell shell={shell} onContinue={() => onSave({ goals })} continueDisabled={!goals.length}>
            <ChoiceList options={BUSINESS_GOALS} value={goals} onChange={setGoals} />
        </BizShell>
    );
}

const CHANNEL_ICONS: Record<string, React.ReactNode> = {
    whatsapp: <BrandLogo name="whatsapp" />, facebook: <BrandLogo name="facebook" />, instagram: <BrandLogo name="instagram" />,
    tiktok: <BrandLogo name="tiktok" />, in_person: <Tile Icon={Store} />, calls_sms: <Tile Icon={Phone} />,
    email: <Tile Icon={Mail} />, website: <Tile Icon={Globe} />,
};

export function StepCustomerChannels({ shell, initial, onSave }: QuestionProps) {
    // The first version saved { main, others }: read it as one list.
    const [channels, setChannels] = useState(strs(initial.channels).length
        ? strs(initial.channels)
        : [...new Set([typeof initial.main === 'string' ? initial.main : '', ...strs(initial.others)].filter(Boolean))]);
    const options = BUSINESS_CUSTOMER_CHANNELS.map((c) => ({ key: c.key, label: c.label, hint: c.hint, icon: CHANNEL_ICONS[c.key] }));
    return (
        <BizShell shell={shell} onContinue={() => onSave({ channels })} continueDisabled={!channels.length}>
            <View style={styles.note}>
                <Info size={15} color={colors.textMuted} />
                <Text style={[text.small, { flex: 1 }]}>We’ll connect these next, so orders and payments that come in there are tracked for you automatically.</Text>
            </View>
            <ChoiceList options={options} value={channels} onChange={setChannels} />
        </BizShell>
    );
}

export function StepPainPoints({ shell, initial, onSave }: QuestionProps) {
    const [painPoints, setPainPoints] = useState(strs(initial.painPoints));
    const [painOther, setPainOther] = useState(typeof initial.painOther === 'string' ? initial.painOther : '');
    const any = painPoints.length > 0 || painOther.trim().length > 0;
    return (
        <BizShell shell={shell} onContinue={() => onSave({ painPoints, painOther: painOther.trim() })} continueLabel={any ? 'Continue' : 'Skip for now'}>
            <ChoiceList options={BUSINESS_PAIN_POINTS} value={painPoints} onChange={setPainPoints} />
            <SectionLabel optional>Anything else?</SectionLabel>
            <Field value={painOther} onChangeText={setPainOther} maxLength={500} multiline placeholder="Tell us in your own words" style={{ minHeight: 72, textAlignVertical: 'top' }} />
        </BizShell>
    );
}

export function StepTeamSize({ shell, initial, onSave }: QuestionProps) {
    const [size, setSize] = useState<string[]>(initial.teamSize ? [initial.teamSize] : []);
    return (
        <BizShell shell={shell} onContinue={() => onSave({ teamSize: size[0] })} continueDisabled={!size.length}>
            <ChoiceList options={BUSINESS_TEAM_SIZES} value={size} onChange={setSize} multi={false} />
        </BizShell>
    );
}

export function StepRecords({ shell, initial, onSave }: QuestionProps) {
    const [formats, setFormats] = useState(strs(initial.formats));
    const [kinds, setKinds] = useState(strs(initial.kinds));
    const [app, setApp] = useState<string[]>(initial.accountingApp ? [initial.accountingApp] : []);
    const bringing = formats.some((f) => f !== 'none');
    const needsApp = formats.includes('accounting_app');
    const ready = formats.length > 0 && (!bringing || kinds.length > 0) && (!needsApp || app.length > 0);
    return (
        <BizShell
            shell={shell}
            continueDisabled={!ready}
            onContinue={() => onSave({ formats, kinds: bringing ? kinds : [], accountingApp: needsApp ? app[0] ?? null : null })}
        >
            <ChoiceList options={BUSINESS_RECORD_FORMATS} value={formats} onChange={setFormats} exclusive={['none']} />
            {needsApp && (
                <>
                    <SectionLabel>Which accounting app?</SectionLabel>
                    <ChoiceList options={BUSINESS_ACCOUNTING_APPS} value={app} onChange={setApp} multi={false} />
                </>
            )}
            {bringing && (
                <>
                    <SectionLabel>What do your records cover?</SectionLabel>
                    <ChoiceList options={BUSINESS_RECORD_KINDS} value={kinds} onChange={setKinds} />
                </>
            )}
        </BizShell>
    );
}

const PAYMENT_ICONS: Record<string, React.ReactNode> = {
    airtel_money: <AirtelLogo size={32} />, mtn_momo: <MtnLogo size={32} />, zamtel_kwacha: <ZamtelLogo size={32} />,
    bank_transfer: <Tile Icon={Landmark} />, cash: <Tile Icon={Banknote} />, card: <Tile Icon={CreditCard} />, credit: <Tile Icon={FileText} />,
};

/** Banks licensed in Zambia (Bank of Zambia list), as in the web app. */
const ZAMBIAN_BANKS = [
    'Zanaco', 'Absa Bank', 'Stanbic Bank', 'FNB Zambia', 'Standard Chartered', 'Access Bank', 'Indo-Zambia Bank', 'ZICB',
    'Ecobank', 'United Bank for Africa (UBA)', 'First Capital Bank', 'First Alliance Bank', 'AB Bank', 'Bank of China',
    'Citibank', 'Investrust Bank', 'NatSave', 'ZNBS',
];

function BankPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
    const [query, setQuery] = useState('');
    const [open, setOpen] = useState(false);
    const has = (name: string) => value.some((v) => v.toLowerCase() === name.toLowerCase());
    const toggle = (name: string) => onChange(has(name) ? value.filter((v) => v.toLowerCase() !== name.toLowerCase()) : [...value, name]);
    const all = [...ZAMBIAN_BANKS, ...value.filter((v) => !ZAMBIAN_BANKS.some((b) => b.toLowerCase() === v.toLowerCase()))];
    const q = query.trim().toLowerCase();
    const matches = q ? all.filter((b) => b.toLowerCase().includes(q)) : all;
    const shown = open || q ? matches : all.filter((b, i) => i < 5 || has(b));
    const canAdd = q.length > 1 && !all.some((b) => b.toLowerCase() === q);
    return (
        <View style={{ gap: 6 }}>
            <Field value={query} onChangeText={setQuery} maxLength={60} placeholder="Search banks" autoCorrect={false} />
            {shown.map((b) => (
                <Pressable key={b} onPress={() => toggle(b)} style={styles.bankRow} accessibilityRole="checkbox" accessibilityState={{ checked: has(b) }}>
                    <BankAvatar name={b} size={28} />
                    <Text style={[text.body, { flex: 1 }]}>{b}</Text>
                    <AnimatedCheckbox checked={has(b)} />
                </Pressable>
            ))}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {canAdd && <Pill label={`Add “${query.trim()}”`} icon={<Plus size={14} color={colors.text} />} onPress={() => { toggle(query.trim()); setQuery(''); }} />}
                {!q && !open && <Pill label="Show all banks" onPress={() => setOpen(true)} />}
            </View>
        </View>
    );
}

export function StepMoneyFlows({ shell, initial, onSave }: QuestionProps) {
    // Saved before the networks were split out: "mobile_money" can't be mapped to one network, so it starts unticked.
    const [methods, setMethods] = useState(strs(initial.paymentMethods).filter((m) => m !== 'mobile_money'));
    const [banks, setBanks] = useState<string[]>(typeof initial.banks === 'string' ? initial.banks.split(',').map((x: string) => x.trim()).filter(Boolean) : []);
    return (
        <BizShell
            shell={shell}
            continueLabel={methods.length ? 'Continue' : 'Skip for now'}
            onContinue={() => onSave({ paymentMethods: methods, banks: methods.includes('bank_transfer') ? banks.join(', ').slice(0, 200) : '' })}
        >
            <ChoiceList options={withIcons(BUSINESS_PAYMENT_METHODS, PAYMENT_ICONS)} value={methods} onChange={setMethods} />
            {methods.includes('bank_transfer') && (
                <>
                    <SectionLabel optional>Which bank accounts?</SectionLabel>
                    <BankPicker value={banks} onChange={setBanks} />
                </>
            )}
        </BizShell>
    );
}

const CONFIRMATION_ICONS: Record<string, React.ReactNode> = {
    sms: <Tile Icon={MessageSquare} />, whatsapp: <Tile Icon={MessageCircle} />, email_proof: <Tile Icon={MailCheck} />,
    email: <Tile Icon={Mail} />, bank_app: <Tile Icon={Smartphone} />, statements: <Tile Icon={FileText} />, in_person: <Tile Icon={Receipt} />,
};

export function StepPaymentConfirmations({ shell, initial, onSave }: QuestionProps) {
    const [confirmations, setConfirmations] = useState(strs(initial.confirmations));
    return (
        <BizShell shell={shell} onContinue={() => onSave({ confirmations })} continueLabel={confirmations.length ? 'Continue' : 'Skip for now'}>
            <ChoiceList options={withIcons(BUSINESS_PAYMENT_CONFIRMATIONS, CONFIRMATION_ICONS)} value={confirmations} onChange={setConfirmations} />
        </BizShell>
    );
}

const styles = StyleSheet.create({
    tile: { width: 36, height: 36, borderRadius: 12, backgroundColor: colors.canvas, alignItems: 'center', justifyContent: 'center' },
    note: { flexDirection: 'row', gap: 8, marginBottom: 14, alignItems: 'flex-start' },
    bankRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 12, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md },
});
