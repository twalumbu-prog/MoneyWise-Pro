import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet, Share, Linking } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Check, ChevronDown, Copy, Share2 } from 'lucide-react-native';
import { userService } from 'core';
import { colors, fonts, radius } from '../../../theme/tokens';
import { WEB_ORIGIN } from '../../../platform/constants';
import { SheetModal } from '../../SheetModal';
import { BrandLogo } from './BrandLogo';
import { BizShell, Card, Field, text, type Shell } from './ui';
import { trackTeamInvite, trackTeamLinkShared } from './analytics';

const ROLES = [
    { key: 'REQUESTOR', label: 'Staff', does: 'Asks for money and adds receipts.' },
    { key: 'AUTHORISER', label: 'Approver', does: 'Says yes or no to money requests.' },
    { key: 'CASHIER', label: 'Cashier', does: 'Pays out approved requests.' },
    { key: 'ACCOUNTANT', label: 'Accountant', does: 'Looks after the books and reports.' },
    { key: 'ADMIN', label: 'Admin', does: 'Can do everything you can.' },
];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Two ways in: one join link for the whole team (they ask to join, an admin approves), or an email invite for one
 * person with their role already set.
 */
export function StepTeam({ shell, preview, organizationId, businessName, onSave }: {
    shell: Shell;
    preview: boolean;
    organizationId: string;
    businessName: string;
    onSave: (data: { invited: number; linkShared: boolean }) => void;
}) {
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [role, setRole] = useState(ROLES[0]);
    const [picking, setPicking] = useState(false);
    const [sending, setSending] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [invited, setInvited] = useState<{ name: string; email: string; role: string }[]>([]);
    const [shared, setShared] = useState(false);
    const [copied, setCopied] = useState(false);

    // The web sign-up opens on "Join a business" with this one picked.
    const link = `${WEB_ORIGIN}/login?signup=1&org=${organizationId}&orgName=${encodeURIComponent(businessName)}`;
    const message = `Join ${businessName} on MoneyWise: ${link}`;
    const markShared = (channel: string) => { setShared(true); trackTeamLinkShared(channel); };

    const filling = !!(name.trim() || email.trim());
    const ready = EMAIL_RE.test(email.trim()) && name.trim().length >= 2;
    const finished = invited.length > 0 || shared;
    const moveOn = finished ? 'Continue' : 'Skip for now';
    const save = () => onSave({ invited: invited.length, linkShared: shared });

    const send = async () => {
        setSending(true); setError(null);
        try {
            if (!preview) await userService.create({ email: email.trim(), name: name.trim(), role: role.key as any });
            trackTeamInvite(role.key);
            setInvited((x) => [...x, { name: name.trim(), email: email.trim(), role: role.label }]);
            setName(''); setEmail('');
        } catch (e: any) {
            setError(e?.message || 'Could not send this invite');
        }
        setSending(false);
    };

    return (
        <BizShell
            shell={shell}
            busy={sending}
            continueLabel={filling ? 'Send invite' : moveOn}
            continueDisabled={filling && !ready}
            onContinue={filling ? () => void send() : save}
            secondary={filling ? { label: moveOn, onPress: save } : undefined}
        >
            <Card style={{ gap: 12 }}>
                <View>
                    <Text style={text.bold}>Share your team link</Text>
                    <Text style={[text.small, { marginTop: 2 }]}>Send it to your staff group. You approve each person before they can see anything.</Text>
                </View>
                <Pressable
                    style={styles.link}
                    accessibilityRole="button"
                    accessibilityLabel="Copy the team link"
                    onPress={() => { void Clipboard.setStringAsync(link); setCopied(true); markShared('copy'); }}
                >
                    <Text style={styles.linkText} numberOfLines={1}>{link.replace(/^https?:\/\//, '')}</Text>
                    {copied ? <Check size={18} color="#047857" /> : <Copy size={18} color={colors.text} />}
                    <Text style={[styles.copy, copied && { color: '#047857' }]}>{copied ? 'Copied' : 'Copy'}</Text>
                </Pressable>
                <View style={styles.shareRow}>
                    <Pressable style={styles.shareBtn} accessibilityRole="button" onPress={() => { markShared('whatsapp'); void Linking.openURL(`https://wa.me/?text=${encodeURIComponent(message)}`); }}>
                        <BrandLogo name="whatsapp" size={18} />
                        <Text style={styles.shareText}>WhatsApp</Text>
                    </Pressable>
                    <Pressable style={styles.shareBtn} accessibilityRole="button" onPress={() => void Share.share({ message }).then((r) => { if (r.action !== Share.dismissedAction) markShared('other'); })}>
                        <Share2 size={16} color={colors.text} />
                        <Text style={styles.shareText}>More</Text>
                    </Pressable>
                </View>
            </Card>

            <View style={styles.or}>
                <View style={styles.rule} />
                <Text style={styles.orText}>or invite one person by email</Text>
                <View style={styles.rule} />
            </View>

            <View style={{ gap: 10 }}>
                <Field value={name} onChangeText={setName} placeholder="Their name" autoCapitalize="words" />
                <Field value={email} onChangeText={setEmail} placeholder="Their email" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} />
                <Pressable style={styles.role} onPress={() => setPicking(true)} accessibilityRole="button" accessibilityLabel={`Role: ${role.label}. Change`}>
                    <View style={{ flex: 1 }}>
                        <Text style={text.body}>{role.label}</Text>
                        <Text style={styles.meta}>{role.does}</Text>
                    </View>
                    <ChevronDown size={18} color={colors.textFaint} />
                </Pressable>
            </View>
            {error && <Text style={[text.error, { marginTop: 10 }]}>{error}</Text>}

            {invited.length > 0 && (
                <View style={{ marginTop: 20, gap: 8 }}>
                    <Text style={text.bold}>Invited</Text>
                    {invited.map((p) => (
                        <View key={p.email} style={styles.person}>
                            <View style={styles.avatar}><Text style={styles.initial}>{p.name.slice(0, 1).toUpperCase()}</Text></View>
                            <View style={{ flex: 1 }}>
                                <Text style={text.body} numberOfLines={1}>{p.name}</Text>
                                <Text style={styles.meta} numberOfLines={1}>{p.role} · {p.email}</Text>
                            </View>
                            <Check size={18} color="#047857" />
                        </View>
                    ))}
                </View>
            )}

            <SheetModal visible={picking} onRequestClose={() => setPicking(false)}>
                <View style={styles.sheet}>
                    <Text style={[text.bold, { marginBottom: 6 }]}>What will they do?</Text>
                    {ROLES.map((r) => (
                        <Pressable key={r.key} style={styles.option} onPress={() => { setRole(r); setPicking(false); }} accessibilityRole="radio" accessibilityState={{ checked: r.key === role.key }}>
                            <View style={{ flex: 1 }}>
                                <Text style={text.body}>{r.label}</Text>
                                <Text style={styles.meta}>{r.does}</Text>
                            </View>
                            {r.key === role.key && <Check size={18} color={colors.blue} />}
                        </Pressable>
                    ))}
                </View>
            </SheetModal>
        </BizShell>
    );
}

const styles = StyleSheet.create({
    link: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingHorizontal: 14, borderRadius: radius.md, backgroundColor: colors.canvas },
    linkText: { flex: 1, fontFamily: fonts.body, fontSize: 13, color: colors.textMuted },
    copy: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text },
    shareRow: { flexDirection: 'row', gap: 8 },
    shareBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.borderStrong },
    shareText: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.text },
    or: { flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 20 },
    rule: { flex: 1, height: 1, backgroundColor: colors.border },
    orText: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint },
    role: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, borderColor: colors.borderStrong },
    meta: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted, marginTop: 2 },
    person: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 },
    avatar: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.canvas, alignItems: 'center', justifyContent: 'center' },
    initial: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    sheet: { backgroundColor: colors.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: 20, paddingBottom: 36 },
    option: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56, borderBottomWidth: 1, borderColor: colors.border },
});
