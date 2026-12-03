import { useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, ActivityIndicator, Alert } from 'react-native';
import { X, ArrowLeftRight } from 'lucide-react-native';
import { useQuery } from '@tanstack/react-query';
import { cashbookService, formatKwacha, formatShortDate } from 'core';
import { colors, fonts, radius } from '../../theme/tokens';
import { SheetModal } from '../SheetModal';

/**
 * "This was a transfer between my accounts": pick the other account. When a record there looks like the other side it
 * is shown and joined to this one; otherwise the other side is added (external accounts) or waited for (wallets).
 */
export function TransferSheet({ visible, entryId, onClose, onDone }: { visible: boolean; entryId: string; onClose: () => void; onDone: () => void }) {
    const [busy, setBusy] = useState<string | null>(null);
    const { data, isLoading, error } = useQuery({ queryKey: ['transfer-options', entryId], queryFn: () => cashbookService.transferOptions(entryId), enabled: visible && !!entryId, gcTime: 0 });
    const isOut = data?.direction === 'OUT';

    const run = async (key: string, work: () => Promise<unknown>, message?: (r: any) => string | null) => {
        if (busy) return;
        setBusy(key);
        try {
            const r = await work();
            onDone();
            onClose();
            const m = message?.(r);
            if (m) Alert.alert('Saved as a transfer', m);
        } catch (e: any) {
            Alert.alert('Couldn’t record the transfer', e?.message ?? 'Please try again.');
        } finally {
            setBusy(null);
        }
    };
    const said = (r: { status: string; fee: number }) => r.status === 'WAITING' ? 'It will be matched when the money shows up in that wallet.'
        : r.status === 'CREATED' ? 'The other side was added to that account.'
            : r.fee > 0 ? `The ${formatKwacha(r.fee)} difference was recorded as a transaction charge.` : null;

    return (
        <SheetModal visible={visible} onRequestClose={onClose}>
            <View style={styles.overlay} pointerEvents="box-none">
                <View style={styles.sheet}>
                    <View style={styles.handle} />
                    <View style={styles.header}>
                        <Text style={styles.title}>{isOut ? 'Transfer to which account?' : 'Transfer from which account?'}</Text>
                        <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close"><X size={20} color={colors.textMuted} /></Pressable>
                    </View>
                    <ScrollView contentContainerStyle={styles.list}>
                        {isLoading && <ActivityIndicator color={colors.blue} style={{ marginTop: 24 }} />}
                        {!!error && <Text style={styles.note}>{(error as Error).message}</Text>}
                        {data?.linked && (
                            <Pressable style={styles.undo} onPress={() => run('undo', () => cashbookService.undoTransfer(entryId))}>
                                <Text style={styles.undoText}>{busy === 'undo' ? 'Undoing…' : 'Undo this transfer'}</Text>
                            </Pressable>
                        )}
                        {!data?.linked && (data?.accounts ?? []).map((a) => (
                            <View key={a.id} style={styles.account}>
                                <Pressable style={styles.row} onPress={() => run(a.id, () => cashbookService.markTransfer(entryId, a.id), said)}>
                                    <ArrowLeftRight size={16} color={colors.blue} />
                                    <Text style={styles.name} numberOfLines={1}>{a.name}</Text>
                                    {busy === a.id && <ActivityIndicator color={colors.blue} />}
                                </Pressable>
                                {a.matches.map((m) => (
                                    <Pressable key={m.id} style={styles.match} onPress={() => run(m.id, () => cashbookService.markTransfer(entryId, a.id, m.id), said)}>
                                        <Text style={styles.matchText} numberOfLines={1}>Match: {formatKwacha(m.amount)} · {formatShortDate(m.date)} · {m.description}</Text>
                                        {busy === m.id && <ActivityIndicator color={colors.blue} />}
                                    </Pressable>
                                ))}
                            </View>
                        ))}
                    </ScrollView>
                </View>
            </View>
        </SheetModal>
    );
}

const styles = StyleSheet.create({
    overlay: { flex: 1, justifyContent: 'flex-end' },
    sheet: { backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '82%', minHeight: '45%', paddingBottom: 30 },
    handle: { width: 36, height: 5, borderRadius: 3, backgroundColor: colors.border, alignSelf: 'center', marginTop: 10, marginBottom: 8 },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 10 },
    title: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.text },
    list: { paddingHorizontal: 20, paddingVertical: 8, gap: 8 },
    account: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, overflow: 'hidden' },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14 },
    name: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    match: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: colors.canvasAlt },
    matchText: { flex: 1, fontFamily: fonts.body, fontSize: 12, color: colors.textMuted },
    note: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted },
    undo: { alignItems: 'center', padding: 14, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg },
    undoText: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.danger },
});
