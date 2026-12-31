import { useEffect, useState } from 'react';
import { View, Text, Pressable, ScrollView, Image, Modal, ActivityIndicator, Alert, Linking, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { File } from 'expo-file-system';
import { Paperclip, Camera, Image as Photos, FileText, ChevronRight, X, CheckCircle2, AlertTriangle, Trash2 } from 'lucide-react-native';
import { transactionReceiptService, requireCapability, formatKwacha } from 'core';
import type { PickedFile, TransactionReceipt, ReceiptData } from 'core';
import { captureImage } from '../../platform/files';
import { SheetModal } from '../SheetModal';
import { colors, fonts, radius } from '../../theme/tokens';
import { hapticTick, hapticSuccess } from '../../lib/haptics';

const MAX_BYTES = 3 * 1024 * 1024;

export const receiptKey = (targetId: string) => ['transaction-receipt', targetId] as const;

export function useReceipt(targetId: string, enabled = true) {
    return useQuery({ queryKey: receiptKey(targetId), queryFn: async () => (await transactionReceiptService.get(targetId)).receipt, enabled, retry: false });
}

/** A receipt's own total in kwacha, when it can be told. */
const kwachaTotal = (d: ReceiptData) => (d.currency && d.currency !== 'ZMW' ? d.zmw_equivalent : d.total_amount) ?? null;
const inCurrency = (n: number, currency?: string | null) => (!currency || currency === 'ZMW' ? formatKwacha(n) : `${currency} ${n.toFixed(2)}`);

/**
 * The receipt on one transaction: a button to attach one (camera, photos or a document), then what was read from it,
 * which opens the receipt itself with its details.
 */
export function ReceiptAttach({ targetId, amount, readOnly }: { targetId: string; amount: number; readOnly?: boolean }) {
    const qc = useQueryClient();
    const q = useReceipt(targetId);
    const receipt = q.data ?? null;
    const [choosing, setChoosing] = useState(false);
    const [open, setOpen] = useState(false);
    const set = (r: TransactionReceipt | null) => qc.setQueryData(receiptKey(targetId), r);

    const upload = useMutation({
        mutationFn: async (picked: PickedFile) => {
            const file = await requireCapability('files').compressImage(picked, MAX_BYTES);
            const bytes = new File(file.uri);
            if ((bytes.size ?? 0) > MAX_BYTES) throw new Error('The file is larger than 3 MB. Try a photo of the receipt instead.');
            return (await transactionReceiptService.attach(targetId, await bytes.base64(), file.mimeType)).receipt;
        },
        onSuccess: (r) => { hapticSuccess(); set(r); },
        onError: (e: Error) => Alert.alert('Could not attach the receipt', e.message),
    });
    const reread = useMutation({
        mutationFn: async () => (await transactionReceiptService.reread(targetId)).receipt,
        onSuccess: (r) => set(r),
        onError: (e: Error) => Alert.alert('Could not read the receipt', e.message),
    });
    const remove = useMutation({
        mutationFn: () => transactionReceiptService.remove(targetId),
        onSuccess: () => { setOpen(false); set(null); },
        onError: (e: Error) => Alert.alert('Could not remove the receipt', e.message),
    });

    // The pop-up has to be gone before the camera or a picker can come up over the page.
    const pick = (from: 'camera' | 'photos' | 'document') => {
        hapticTick();
        setChoosing(false);
        setTimeout(async () => {
            try {
                const files = requireCapability('files');
                const picked = from === 'camera' ? await captureImage()
                    : (await files.pick(from === 'photos' ? { kind: 'image' } : { kind: 'document', accept: ['application/pdf', 'image/*'] }))[0];
                if (picked) upload.mutate(picked);
            } catch (e: any) {
                Alert.alert('Could not attach the receipt', e?.message ?? 'Please try again.');
            }
        }, 320);
    };

    if (readOnly && !receipt) return null;
    const d = receipt?.data;
    const total = d ? d.total_amount : null;

    return (
        <>
            {upload.isPending ? (
                <View style={styles.card} accessibilityLiveRegion="polite">
                    <ActivityIndicator color={colors.blue} />
                    <Text style={styles.busy}>Reading your receipt…</Text>
                </View>
            ) : receipt ? (
                <Pressable onPress={() => { hapticTick(); setOpen(true); }} style={({ pressed }) => [styles.card, pressed && { opacity: 0.8 }]} accessibilityRole="button" accessibilityLabel={`Receipt${d?.vendor ? ` from ${d.vendor}` : ''}. Review`}>
                    <Thumb receipt={receipt} />
                    <View style={{ flex: 1, gap: 2 }}>
                        <Text style={styles.title} numberOfLines={1}>{d?.vendor || 'Receipt attached'}</Text>
                        <Text style={styles.sub} numberOfLines={1}>
                            {d ? [total != null ? inCurrency(total, d.currency) : null, d.line_items?.length ? `${d.line_items.length} item${d.line_items.length === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ') || 'Read' : 'Not read yet'}
                        </Text>
                    </View>
                    <Text style={styles.link}>Review</Text>
                    <ChevronRight size={16} color={colors.blue} />
                </Pressable>
            ) : (
                <Pressable onPress={() => { hapticTick(); setChoosing(true); }} disabled={q.isLoading} style={({ pressed }) => [styles.attach, pressed && { opacity: 0.7 }]} accessibilityRole="button">
                    <Paperclip size={17} color="#585858" />
                    <Text style={styles.attachText}>Attach receipt</Text>
                </Pressable>
            )}

            <SheetModal visible={choosing} onRequestClose={() => setChoosing(false)}>
                <Options onPick={pick} />
            </SheetModal>

            {!!receipt && (
                <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)} statusBarTranslucent>
                    <Review
                        receipt={receipt} amount={amount} reading={reread.isPending} removing={remove.isPending}
                        onClose={() => setOpen(false)}
                        onReread={() => reread.mutate()}
                        onRemove={readOnly ? undefined : () => Alert.alert('Remove this receipt?', 'The file is deleted from MoneyWise.', [{ text: 'Keep', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => remove.mutate() }])}
                    />
                </Modal>
            )}
        </>
    );
}

const Thumb: React.FC<{ receipt: TransactionReceipt }> = ({ receipt }) => (
    <View style={styles.thumb}>
        {receipt.url && receipt.mime.startsWith('image/') ? <Image source={{ uri: receipt.url }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : <FileText size={22} color={colors.textMuted} />}
    </View>
);

const Options: React.FC<{ onPick: (from: 'camera' | 'photos' | 'document') => void }> = ({ onPick }) => {
    const insets = useSafeAreaInsets();
    return (
        <View style={{ flex: 1, justifyContent: 'flex-end' }} pointerEvents="box-none">
            <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
                <View style={styles.handle} />
                <Text style={styles.sheetTitle} accessibilityRole="header">Attach receipt</Text>
                {([['camera', 'Take a photo', Camera], ['photos', 'Choose from photos', Photos], ['document', 'Upload a document', FileText]] as const).map(([key, label, Icon]) => (
                    <Pressable key={key} onPress={() => onPick(key)} style={({ pressed }) => [styles.option, pressed && { opacity: 0.6 }]} accessibilityRole="button">
                        <View style={styles.glyph}><Icon size={22} color="#000000" strokeWidth={1.7} /></View>
                        <Text style={styles.optionText}>{label}</Text>
                    </Pressable>
                ))}
            </View>
        </View>
    );
};

const Line: React.FC<{ label: string; value?: string | null; strong?: boolean }> = ({ label, value, strong }) => (!value ? null : (
    <View style={styles.row}><Text style={styles.rowLabel}>{label}</Text><Text style={[styles.rowValue, strong && styles.rowStrong]}>{value}</Text></View>
));

const Review: React.FC<{
    receipt: TransactionReceipt; amount: number; reading: boolean; removing: boolean;
    onClose: () => void; onReread: () => void; onRemove?: () => void;
}> = ({ receipt, amount, reading, removing, onClose, onReread, onRemove }) => {
    const insets = useSafeAreaInsets();
    const [full, setFull] = useState(false);
    useEffect(() => { setFull(false); }, [receipt.id]);
    const d = receipt.data;
    const image = !!receipt.url && receipt.mime.startsWith('image/');
    const total = d ? kwachaTotal(d) : null;
    const gap = total == null ? null : Math.abs(total - amount);
    const items = d?.line_items ?? [];

    return (
        <View style={[styles.page, { paddingTop: insets.top + 8 }]}>
            <View style={styles.pageHead}>
                <Text style={styles.pageTitle} accessibilityRole="header">Receipt</Text>
                <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close"><X size={20} color={colors.text} /></Pressable>
            </View>
            <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 28, gap: 14 }}>
                <Pressable onPress={() => (image ? setFull(true) : receipt.url && Linking.openURL(receipt.url))} style={styles.preview} accessibilityRole="button" accessibilityLabel={image ? 'Enlarge the receipt' : 'Open the document'}>
                    {image ? <Image source={{ uri: receipt.url! }} style={StyleSheet.absoluteFill} resizeMode="contain" />
                        : <View style={{ alignItems: 'center', gap: 8 }}><FileText size={34} color={colors.textMuted} /><Text style={styles.link}>Open the document</Text></View>}
                </Pressable>

                {!d ? (
                    <View style={styles.box}>
                        <Text style={styles.sub}>The receipt is saved, but it couldn’t be read.</Text>
                        <Pressable onPress={onReread} disabled={reading} style={styles.again} accessibilityRole="button">
                            {reading ? <ActivityIndicator color={colors.blue} /> : <Text style={styles.link}>Read it again</Text>}
                        </Pressable>
                    </View>
                ) : (
                    <>
                        {gap != null && (
                            <View style={[styles.match, gap < 0.005 ? styles.matchOk : styles.matchOff]}>
                                {gap < 0.005 ? <CheckCircle2 size={16} color="#15803D" /> : <AlertTriangle size={16} color="#B45309" />}
                                <Text style={[styles.matchText, { color: gap < 0.005 ? '#15803D' : '#B45309' }]}>
                                    {gap < 0.005 ? 'Matches the amount of this transaction' : `The receipt says ${formatKwacha(total!)}, the transaction ${formatKwacha(amount)}`}
                                </Text>
                            </View>
                        )}
                        <View style={styles.box}>
                            <Line label="Vendor" value={d.vendor} strong />
                            <Line label="Address" value={d.vendor_address} />
                            <Line label="Date" value={[d.date, d.time].filter(Boolean).join(' ') || null} />
                            <Line label="Receipt number" value={d.receipt_number} />
                            <Line label="Paid with" value={d.payment_method} />
                        </View>
                        <View style={styles.box}>
                            <Text style={styles.boxHead}>Items</Text>
                            {items.length === 0 && <Text style={styles.sub}>No separate items on this receipt.</Text>}
                            {items.map((li, i) => (
                                <View key={i} style={styles.row}>
                                    <Text style={styles.item}>{li.description}{li.quantity && li.quantity !== 1 ? ` × ${li.quantity}` : ''}</Text>
                                    <Text style={styles.rowValue}>{li.total != null ? inCurrency(li.total, d.currency) : ''}</Text>
                                </View>
                            ))}
                            <View style={styles.rule} />
                            <Line label="Subtotal" value={d.subtotal != null ? inCurrency(d.subtotal, d.currency) : null} />
                            <Line label={d.vat_rate ? `VAT (${d.vat_rate}%)` : 'VAT'} value={d.vat_amount != null ? inCurrency(d.vat_amount, d.currency) : null} />
                            <Line label="Total" value={d.total_amount != null ? inCurrency(d.total_amount, d.currency) : null} strong />
                            {!!d.currency && d.currency !== 'ZMW' && d.zmw_equivalent != null && <Line label="In kwacha" value={formatKwacha(d.zmw_equivalent)} />}
                        </View>
                    </>
                )}

                {onRemove && (
                    <Pressable onPress={onRemove} disabled={removing} style={styles.remove} accessibilityRole="button">
                        {removing ? <ActivityIndicator color={colors.danger} /> : <><Trash2 size={16} color={colors.danger} /><Text style={styles.removeText}>Remove receipt</Text></>}
                    </Pressable>
                )}
            </ScrollView>

            {full && image && (
                <View style={styles.full}>
                    <ScrollView maximumZoomScale={4} contentContainerStyle={{ flex: 1 }} centerContent>
                        <Image source={{ uri: receipt.url! }} style={{ flex: 1 }} resizeMode="contain" />
                    </ScrollView>
                    <Pressable onPress={() => setFull(false)} hitSlop={12} style={[styles.fullClose, { top: insets.top + 10 }]} accessibilityRole="button" accessibilityLabel="Close the full view"><X size={20} color="#FFFFFF" /></Pressable>
                </View>
            )}
        </View>
    );
};

const styles = StyleSheet.create({
    attach: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 46, borderRadius: 12, backgroundColor: '#F9FAFB' },
    attachText: { fontFamily: fonts.bodyMedium, fontSize: 13, color: '#585858' },
    card: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, borderRadius: 12, borderWidth: 1, borderColor: '#E4E4E7', paddingHorizontal: 12, paddingVertical: 10 },
    busy: { fontFamily: fonts.body, fontSize: 13, color: '#52525B' },
    thumb: { width: 44, height: 44, borderRadius: 8, backgroundColor: '#F4F4F5', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
    title: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#000000' },
    sub: { fontFamily: fonts.body, fontSize: 12, color: '#52525B' },
    link: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.blue },
    sheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20 },
    handle: { width: 36, height: 5, borderRadius: 3, backgroundColor: colors.borderStrong, alignSelf: 'center', marginTop: 10, marginBottom: 14 },
    sheetTitle: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.text, marginBottom: 6 },
    option: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 },
    glyph: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
    optionText: { fontFamily: fonts.bodyMedium, fontSize: 15, color: colors.text },
    page: { flex: 1, backgroundColor: '#FFFFFF' },
    pageHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 10 },
    pageTitle: { fontFamily: fonts.bodyBold, fontSize: 17, color: colors.text },
    preview: { height: 260, borderRadius: 12, borderWidth: 1, borderColor: '#E5E5E5', backgroundColor: '#F9FAFB', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
    box: { borderRadius: 12, borderWidth: 1, borderColor: '#E5E5E5', padding: 14, gap: 8 },
    boxHead: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#1E293B' },
    row: { flexDirection: 'row', justifyContent: 'space-between', gap: 16 },
    rowLabel: { fontFamily: fonts.body, fontSize: 13, color: '#52525B' },
    rowValue: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.text, flexShrink: 1, textAlign: 'right' },
    rowStrong: { fontFamily: fonts.bodyBold },
    item: { fontFamily: fonts.body, fontSize: 13, color: colors.text, flex: 1 },
    rule: { height: 1, backgroundColor: '#E5E5E5' },
    match: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10 },
    matchOk: { backgroundColor: '#F0FDF4' },
    matchOff: { backgroundColor: '#FFFBEB' },
    matchText: { fontFamily: fonts.bodyMedium, fontSize: 12, flex: 1 },
    again: { minHeight: 36, justifyContent: 'center', alignSelf: 'flex-start' },
    remove: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 46, borderRadius: radius.pill },
    removeText: { fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.danger },
    full: { ...StyleSheet.absoluteFillObject, backgroundColor: '#000000' },
    fullClose: { position: 'absolute', right: 16, width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
});
