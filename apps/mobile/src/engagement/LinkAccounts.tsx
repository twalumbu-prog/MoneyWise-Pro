import { useState } from 'react';
import { View, Text, Pressable, TextInput, StyleSheet, ActivityIndicator } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link2 } from 'lucide-react-native';
import { engagementService } from 'core';
import { cardShadow } from '../components/home/HomeCard';
import { colors, fonts, radius } from '../theme/tokens';

/** For someone with two sign-ins: prove both are theirs with a short code, and they share one streak and one place on the board. */
export function LinkAccounts({ onChanged }: { onChanged: () => void }) {
    const qc = useQueryClient();
    const [open, setOpen] = useState(false);
    const [code, setCode] = useState('');
    const [mine, setMine] = useState<string | null>(null);
    const [note, setNote] = useState<string | null>(null);
    const q = useQuery({ queryKey: ['linked-accounts'], queryFn: () => engagementService.linkedAccounts(), staleTime: 60_000, retry: false });
    const done = (text: string) => { setNote(text); setCode(''); setMine(null); void qc.invalidateQueries({ queryKey: ['linked-accounts'] }); onChanged(); };
    const make = useMutation({ mutationFn: () => engagementService.createLinkCode(), onSuccess: (r) => { setMine(r.code); setNote(null); }, onError: (e: Error) => setNote(e.message) });
    const redeem = useMutation({ mutationFn: () => engagementService.redeemLinkCode(code), onSuccess: () => done('Linked. You now count once.'), onError: (e: Error) => setNote(e.message) });
    const unlink = useMutation({ mutationFn: () => engagementService.unlinkAccount(), onSuccess: () => done('This account is no longer linked.'), onError: (e: Error) => setNote(e.message) });
    const linked = q.data?.linked ?? [];

    return (
        <View style={s.card}>
            <Pressable style={s.head} onPress={() => setOpen((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: open }}>
                <Link2 size={18} color={colors.blue} />
                <View style={{ flex: 1 }}>
                    <Text style={s.title}>{linked.length ? 'Linked accounts' : 'Use two sign-ins?'}</Text>
                    <Text style={s.hint}>{linked.length ? linked.map((a) => a.email).join(', ') : 'Link them to share one streak and appear once.'}</Text>
                </View>
                <Text style={s.toggle}>{open ? 'Close' : linked.length ? 'Manage' : 'Link'}</Text>
            </Pressable>
            {open && (
                <View style={{ gap: 10 }}>
                    <Text style={s.hint}>1. Get a code here. 2. Sign in to your other account and enter it. It works once, for 10 minutes. Money, points and workspaces stay separate.</Text>
                    {mine ? <Text style={s.code} selectable>{mine.slice(0, 4)} {mine.slice(4)}</Text> : (
                        <Pressable style={s.secondary} disabled={make.isPending} onPress={() => make.mutate()}>{make.isPending ? <ActivityIndicator color={colors.blue} /> : <Text style={s.secondaryText}>Get a code</Text>}</Pressable>
                    )}
                    <View style={s.row}>
                        <TextInput style={s.input} value={code} onChangeText={setCode} placeholder="Enter a code" placeholderTextColor={colors.textFaint} autoCapitalize="characters" autoCorrect={false} maxLength={9} accessibilityLabel="Code from your other account" />
                        <Pressable style={[s.primary, (code.replace(/\s/g, '').length < 8 || redeem.isPending) && s.disabled]} disabled={code.replace(/\s/g, '').length < 8 || redeem.isPending} onPress={() => redeem.mutate()}>
                            {redeem.isPending ? <ActivityIndicator color="#FFFFFF" /> : <Text style={s.primaryText}>Link</Text>}
                        </Pressable>
                    </View>
                    {linked.length > 0 && <Pressable onPress={() => unlink.mutate()} disabled={unlink.isPending}><Text style={s.unlink}>Unlink this account</Text></Pressable>}
                </View>
            )}
            {note && <Text style={s.note}>{note}</Text>}
        </View>
    );
}

const s = StyleSheet.create({
    card: { backgroundColor: '#FFFFFF', borderRadius: 24, borderWidth: 1, borderColor: '#E5E7EB', padding: 16, gap: 12, ...cardShadow },
    head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    title: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#000000' },
    hint: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted, lineHeight: 17 },
    toggle: { fontFamily: fonts.bodyBold, fontSize: 12.5, color: colors.blue },
    code: { fontFamily: fonts.bodyBold, fontSize: 26, letterSpacing: 4, textAlign: 'center', color: '#041E49', backgroundColor: '#EAF1FF', borderRadius: 16, paddingVertical: 14 },
    row: { flexDirection: 'row', gap: 8 },
    input: { flex: 1, minHeight: 44, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.borderStrong, paddingHorizontal: 16, fontFamily: fonts.bodyMedium, fontSize: 14, color: '#000000' },
    primary: { minHeight: 44, minWidth: 76, borderRadius: radius.pill, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
    primaryText: { fontFamily: fonts.bodyBold, fontSize: 13.5, color: '#FFFFFF' },
    secondary: { minHeight: 44, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
    secondaryText: { fontFamily: fonts.bodyBold, fontSize: 13.5, color: colors.blue },
    disabled: { opacity: 0.45 },
    unlink: { fontFamily: fonts.bodyBold, fontSize: 12.5, color: colors.danger, textAlign: 'center' },
    note: { fontFamily: fonts.bodyMedium, fontSize: 12.5, color: colors.blue },
});
