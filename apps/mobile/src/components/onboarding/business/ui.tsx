import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet, KeyboardAvoidingView, Platform, ScrollView, ActivityIndicator, TextInput, type TextInputProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft, HelpCircle, X, AlertCircle, LogOut, Check } from 'lucide-react-native';
import { colors, fonts, radius } from '../../../theme/tokens';
import { SheetModal } from '../../SheetModal';
import { AnimatedCheckbox } from '../personal/AnimatedCheckbox';

/** What the orchestrator gives every step to draw its frame with. */
export interface Shell {
    title: string;
    subtitle: string;
    help: string;
    chapter: string;
    /** 0–1 through the whole flow. */
    progress: number;
    onBack?: () => void;
    /** Omitted for required steps and task steps (which skip through their own Continue button). */
    onSkip?: () => void;
    saving: boolean;
    skipping: boolean;
    error: string | null;
    onHelpOpened: () => void;
    onSignOut: () => void;
    /** The step's own footer already offers Skip (the wallet). */
    ownSkip?: boolean;
}

interface ShellExtra {
    onContinue?: () => void;
    continueLabel?: string;
    continueDisabled?: boolean;
    busy?: boolean;
    /** A second, quiet button on the left of the bottom bar (the step's own "Skip for now" beside its main action). */
    secondary?: { label: string; onPress: () => void };
    /** The step brings its own scrolling and buttons (the store, chart of accounts and wallet steps). */
    raw?: boolean;
    children: React.ReactNode;
}

/**
 * The frame of a business onboarding step on a phone: back, chapter and help on top, the progress bar, a large title
 * and one line under it, the step, and Skip / Continue at the bottom. Same look as Personal onboarding.
 */
export function BizShell({ shell, onContinue, continueLabel = 'Continue', continueDisabled, busy, secondary, raw, children }: ShellExtra & { shell: Shell }) {
    const insets = useSafeAreaInsets();
    const [helpOpen, setHelpOpen] = useState(false);
    const working = shell.saving || shell.skipping || !!busy;
    const off = working || !!continueDisabled;
    // Skipping looks quiet (light grey), so the black button only ever means "I've done this step".
    const skipLook = continueLabel === 'Skip for now';

    const openHelp = () => { setHelpOpen(true); shell.onHelpOpened(); };
    const heading = (
        <>
            <Text style={styles.title} accessibilityRole="header">{shell.title}</Text>
            <Text style={styles.subtitle}>{shell.subtitle}</Text>
        </>
    );

    return (
        <KeyboardAvoidingView style={[styles.root, { paddingTop: insets.top + 8 }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <View style={styles.header}>
                {shell.onBack ? (
                    <Pressable onPress={shell.onBack} disabled={working} hitSlop={12} accessibilityRole="button" accessibilityLabel="Back" style={styles.circleBtn}>
                        <ChevronLeft size={24} color={colors.text} />
                    </Pressable>
                ) : <View style={styles.circleSpacer} />}
                <View style={{ flex: 1 }}><Text style={styles.chapter}>{shell.chapter}</Text></View>
                {raw && shell.onSkip && !shell.ownSkip ? (
                    <Pressable onPress={shell.onSkip} disabled={working} hitSlop={12} accessibilityRole="button" style={styles.headSkip}>
                        <Text style={styles.headSkipText}>Skip</Text>
                    </Pressable>
                ) : null}
                <Pressable onPress={openHelp} hitSlop={12} accessibilityRole="button" accessibilityLabel="Help with this step" style={styles.circleBtn}>
                    <HelpCircle size={22} color={colors.text} />
                </Pressable>
            </View>
            <View style={styles.track} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(shell.progress * 100) }}>
                <View style={[styles.fill, { width: `${Math.max(0.04, shell.progress) * 100}%` }]} />
            </View>

            {raw ? (
                <View style={{ flex: 1 }}>
                    <View style={{ paddingHorizontal: 24, paddingTop: 20, paddingBottom: 8 }}>{heading}</View>
                    {!!shell.error && <ErrorBox text={shell.error} style={{ marginHorizontal: 20 }} />}
                    {children}
                </View>
            ) : (
                <>
                    <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
                        {heading}
                        <View style={{ marginTop: 24 }}>{children}</View>
                    </ScrollView>
                    {!!shell.error && <ErrorBox text={shell.error} style={{ marginHorizontal: 20, marginTop: 8 }} />}
                    <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
                        {secondary && (
                            <Pressable onPress={secondary.onPress} disabled={working} accessibilityRole="button" style={({ pressed }) => [styles.btn, styles.skip, pressed && { opacity: 0.8 }]}>
                                <Text style={styles.skipText}>{secondary.label}</Text>
                            </Pressable>
                        )}
                        {!secondary && shell.onSkip && continueLabel !== 'Skip for now' && (
                            <Pressable onPress={shell.onSkip} disabled={working} accessibilityRole="button" style={({ pressed }) => [styles.btn, styles.skip, pressed && { opacity: 0.8 }]}>
                                {shell.skipping ? <ActivityIndicator color={colors.text} /> : <Text style={styles.skipText}>Skip</Text>}
                            </Pressable>
                        )}
                        <Pressable
                            onPress={onContinue}
                            disabled={off}
                            accessibilityRole="button"
                            accessibilityState={{ disabled: off }}
                            style={({ pressed }) => [styles.btn, skipLook ? styles.skip : styles.primary, { opacity: off ? 0.3 : pressed ? 0.85 : 1 }]}
                        >
                            {shell.saving || busy ? <ActivityIndicator color={skipLook ? colors.text : '#FFFFFF'} /> : <Text style={skipLook ? styles.skipText : styles.primaryText}>{continueLabel}</Text>}
                        </Pressable>
                    </View>
                </>
            )}

            <SheetModal visible={helpOpen} onRequestClose={() => setHelpOpen(false)}>
                <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 20) }]}>
                    <View style={styles.sheetHead}>
                        <Text style={styles.sheetTitle}>{shell.title}</Text>
                        <Pressable onPress={() => setHelpOpen(false)} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close">
                            <X size={22} color={colors.text} />
                        </Pressable>
                    </View>
                    <Text style={styles.sheetBody}>{shell.help}</Text>
                    <Pressable onPress={() => { setHelpOpen(false); shell.onSignOut(); }} style={styles.signOut} accessibilityRole="button">
                        <LogOut size={16} color={colors.textMuted} />
                        <Text style={styles.signOutText}>Sign out. Your progress is saved.</Text>
                    </Pressable>
                </View>
            </SheetModal>
        </KeyboardAvoidingView>
    );
}

export function ErrorBox({ text, style }: { text: string; style?: any }) {
    return (
        <View style={[styles.errorBox, style]} accessibilityLiveRegion="polite">
            <AlertCircle size={18} color="#B91C1C" />
            <Text style={styles.errorText}>{text}</Text>
        </View>
    );
}

export interface Choice { key: string; label: string; hint?: string; icon?: React.ReactNode }

/** Selectable rows. `exclusive` options (e.g. "Nothing to bring") clear the others when picked, and the other way round. */
export function ChoiceList({ options, value, onChange, multi = true, exclusive = [] }: {
    options: Choice[];
    value: string[];
    onChange: (next: string[]) => void;
    multi?: boolean;
    exclusive?: string[];
}) {
    const toggle = (k: string) => {
        if (!multi) return onChange([k]);
        if (value.includes(k)) return onChange(value.filter((x) => x !== k));
        if (exclusive.includes(k)) return onChange([k]);
        return onChange([...value.filter((x) => !exclusive.includes(x)), k]);
    };
    return (
        <View style={{ gap: 10 }}>
            {options.map((o) => {
                const on = value.includes(o.key);
                return (
                    <Pressable
                        key={o.key}
                        onPress={() => toggle(o.key)}
                        accessibilityRole={multi ? 'checkbox' : 'radio'}
                        accessibilityState={{ checked: on }}
                        style={[styles.choice, on && styles.choiceOn]}
                    >
                        {o.icon ? <View style={styles.choiceIcon}>{o.icon}</View> : null}
                        <View style={{ flex: 1 }}>
                            <Text style={styles.choiceLabel}>{o.label}</Text>
                            {o.hint ? <Text style={styles.choiceHint}>{o.hint}</Text> : null}
                        </View>
                        <AnimatedCheckbox checked={on} />
                    </Pressable>
                );
            })}
        </View>
    );
}

export function SectionLabel({ children, optional }: { children: React.ReactNode; optional?: boolean }) {
    return (
        <Text style={styles.section}>
            {children}{optional ? <Text style={styles.optional}>  Optional</Text> : null}
        </Text>
    );
}

export function Field({ label, optional, style, ...props }: TextInputProps & { label?: string; optional?: boolean }) {
    return (
        <View style={{ gap: 6 }}>
            {label ? <Text style={styles.fieldLabel}>{label}{optional ? <Text style={styles.optional}>  Optional</Text> : null}</Text> : null}
            <TextInput placeholderTextColor={colors.textFaint} {...props} style={[styles.input, style]} accessibilityLabel={label ?? props.placeholder} />
        </View>
    );
}

/** A small rounded button: black, soft grey or plain. */
export function Pill({ label, onPress, tone = 'grey', icon, busy, disabled, selected }: {
    label: string;
    onPress: () => void;
    tone?: 'black' | 'grey' | 'plain' | 'blue';
    icon?: React.ReactNode;
    busy?: boolean;
    disabled?: boolean;
    selected?: boolean;
}) {
    const t = selected ? 'black' : tone;
    const fg = t === 'black' || t === 'blue' ? '#FFFFFF' : colors.text;
    return (
        <Pressable
            onPress={onPress}
            disabled={disabled || busy}
            accessibilityRole="button"
            accessibilityState={{ selected: !!selected, disabled: !!disabled }}
            style={({ pressed }) => [
                styles.pill,
                t === 'black' && { backgroundColor: '#000000' },
                t === 'blue' && { backgroundColor: colors.blue },
                t === 'grey' && { backgroundColor: colors.chipActiveBg },
                { opacity: disabled ? 0.4 : pressed ? 0.8 : 1 },
            ]}
        >
            {busy ? <ActivityIndicator size="small" color={fg} /> : icon}
            <Text style={[styles.pillText, { color: fg }]}>{label}</Text>
        </Pressable>
    );
}

export function Card({ children, style }: { children: React.ReactNode; style?: any }) {
    return <View style={[styles.card, style]}>{children}</View>;
}

export function Spinner({ label }: { label: string }) {
    return (
        <View style={styles.spinRow}>
            <ActivityIndicator color={colors.blue} />
            <Text style={styles.small}>{label}</Text>
        </View>
    );
}

export function Connected({ label = 'Connected' }: { label?: string }) {
    return (
        <View style={styles.connected}>
            <Check size={14} color="#047857" />
            <Text style={styles.connectedText}>{label}</Text>
        </View>
    );
}

export const kw = (n: number) => `K${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
export const money = (v: string) => v.replace(/[^0-9.]/g, '');
export const shortDate = (d: string) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export const text = StyleSheet.create({
    body: { fontFamily: fonts.body, fontSize: 14, lineHeight: 20, color: colors.text },
    bold: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text },
    small: { fontFamily: fonts.body, fontSize: 13, lineHeight: 18, color: colors.textMuted },
    error: { fontFamily: fonts.bodyMedium, fontSize: 13, color: '#B91C1C' },
    link: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.blue },
});

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.surface },
    header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, gap: 12 },
    circleBtn: {
        width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface,
        shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2,
    },
    circleSpacer: { width: 44, height: 44 },
    headSkip: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 },
    headSkipText: { fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.textMuted },
    chapter: { fontFamily: fonts.bodyMedium, fontSize: 12, color: colors.textMuted, letterSpacing: 0.3, textAlign: 'center' },
    track: { alignSelf: 'stretch', height: 4, marginTop: 16, backgroundColor: colors.borderStrong, overflow: 'hidden' },
    fill: { height: 4, backgroundColor: '#000000' },
    body: { paddingHorizontal: 24, paddingTop: 24, paddingBottom: 24 },
    title: { fontFamily: fonts.display, fontSize: 28, lineHeight: 34, color: colors.text },
    subtitle: { fontFamily: fonts.body, fontSize: 13, lineHeight: 18, color: colors.textMuted, marginTop: 6 },
    errorBox: { flexDirection: 'row', gap: 8, alignItems: 'center', backgroundColor: '#FEF2F2', borderRadius: radius.sm, padding: 12 },
    errorText: { flex: 1, fontFamily: fonts.body, fontSize: 14, color: '#B91C1C' },
    footer: { flexDirection: 'row', gap: 12, paddingHorizontal: 20, paddingTop: 12, backgroundColor: colors.surface },
    btn: { flex: 1, minHeight: 46, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
    skip: { backgroundColor: colors.chipActiveBg },
    skipText: { fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.text },
    primary: { backgroundColor: '#000000' },
    primaryText: { fontFamily: fonts.bodyMedium, fontSize: 14, color: '#FFFFFF' },
    sheet: { backgroundColor: colors.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: 24 },
    sheetHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
    sheetTitle: { fontFamily: fonts.display, fontSize: 20, color: colors.text, flex: 1, paddingRight: 12 },
    sheetBody: { fontFamily: fonts.body, fontSize: 15, lineHeight: 22, color: colors.textMuted },
    signOut: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 20, minHeight: 44 },
    signOutText: { fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.textMuted },
    choice: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 58, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 20, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    choiceOn: { borderColor: '#C4C8D2', shadowColor: '#1F2547', shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
    choiceIcon: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
    choiceLabel: { fontFamily: fonts.bodyMedium, fontSize: 15, color: colors.text },
    choiceHint: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, marginTop: 2 },
    section: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text, marginTop: 24, marginBottom: 12 },
    optional: { fontFamily: fonts.bodyMedium, fontSize: 12, color: colors.textFaint },
    fieldLabel: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text },
    input: { minHeight: 48, borderRadius: 14, borderWidth: 1, borderColor: colors.borderStrong, paddingHorizontal: 14, paddingVertical: 10, fontFamily: fonts.body, fontSize: 15, color: colors.text, backgroundColor: colors.surface },
    pill: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 40, paddingHorizontal: 16, borderRadius: radius.pill },
    pillText: { fontFamily: fonts.bodyMedium, fontSize: 13 },
    card: { borderRadius: 20, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, padding: 16 },
    spinRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
    small: { flex: 1, fontFamily: fonts.body, fontSize: 13, color: colors.textMuted },
    connected: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#ECFDF5', paddingHorizontal: 10, minHeight: 32, borderRadius: radius.pill },
    connectedText: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#047857' },
});
