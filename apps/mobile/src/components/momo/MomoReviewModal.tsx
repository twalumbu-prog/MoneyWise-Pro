import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, View, Text, Pressable, ScrollView, TextInput, ActivityIndicator, StyleSheet } from 'react-native';
import { X, Mic, Square, FileText } from 'lucide-react-native';
import { useQuery } from '@tanstack/react-query';
import { accountService, cashbookService, formatKwacha, momoCaptureService } from 'core';
import type { MomoCapture } from 'core';
import { colors, fonts, radius } from '../../theme/tokens';
import { useDictation } from '../../hooks/useDictation';

const PROVIDER_LABEL: Record<MomoCapture['provider'], string> = { MTN: 'MTN MoMo', AIRTEL: 'Airtel Money', ZAMTEL: 'Zamtel Kwacha', OTHER: 'Mobile money' };

/**
 * What was this for? Shown when a captured transaction is reviewed — from the review list, or from tapping the
 * "Record or dismiss" notification. Picking one of the account's own income/expense categories (or typing or
 * speaking a note instead) goes straight into the same booking the "Book it" button always made; this just asks for
 * it up front instead of leaving everything uncategorised.
 *
 * With `queue`, it is the quick-confirm mode for working through several waiting captures in a row (from the daily
 * "N transactions to confirm" push): the category used last time with the same contact is already picked, the
 * person's most-used categories come first, and Done becomes Next, with Skip to leave one for later.
 *
 * Every booking gets a category: typing (or saying) what it was for picks the matching one by itself, and Done waits
 * until one is chosen, so nothing lands uncategorised.
 */
export function MomoReviewModal({ capture, busy, onClose, onConfirm, queue, onSkip }: {
    capture: MomoCapture | null;
    busy: boolean;
    onClose: () => void;
    onConfirm: (choice: { accountId: string | null; description: string | null; walletId?: string | null }) => void;
    /** 1-based position and total, when working through a queue. */
    queue?: { position: number; total: number };
    onSkip?: () => void;
}) {
    const isIn = capture?.direction === 'IN';
    const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => accountService.getAll(), enabled: !!capture });
    const options = useMemo(() => {
        const list = (accounts.data ?? []).filter((a) => a.is_active && a.type === (isIn ? 'INCOME' : 'EXPENSE'));
        // Suggested first, then the person's most-used, then the rest in their usual order.
        const rank = new Map<string, number>();
        (capture?.ranked_account_ids ?? []).forEach((id, i) => rank.set(id, i + 1));
        if (capture?.suggested_account_id) rank.set(capture.suggested_account_id, 0);
        return list
            .map((a, i) => ({ a, i }))
            .sort((x, y) => (rank.get(x.a.id) ?? 1000 + x.i) - (rank.get(y.a.id) ?? 1000 + y.i))
            .map(({ a }) => a);
    }, [accounts.data, isIn, capture?.ranked_account_ids, capture?.suggested_account_id]);
    const [accountId, setAccountId] = useState<string | null>(null);
    // A message the app couldn't place (no provider named, no sender) asks which of the person's accounts it went
    // through, instead of booking into a made-up "Mobile Money" account.
    const needsWallet = !!capture && capture.provider === 'OTHER' && !capture.external_wallet_id;
    const walletsQ = useQuery({ queryKey: ['external-wallets'], queryFn: () => cashbookService.getExternalWallets(), enabled: needsWallet });
    const wallets: { id: string; name: string }[] = Array.isArray(walletsQ.data) ? walletsQ.data : ((walletsQ.data as any)?.data ?? []);
    const [walletId, setWalletId] = useState<string | null>(null);
    const [note, setNote] = useState('');
    const dictation = useDictation(note, setNote);
    const chipsRef = useRef<ScrollView>(null);
    // A category tapped by hand is never replaced by one guessed from the note.
    const [tapped, setTapped] = useState(false);
    // The category picked from the note: its name for the hint, or "none" when nothing matched.
    const [fromNote, setFromNote] = useState<{ note: string; accountId: string | null } | null>(null);
    const [guessing, setGuessing] = useState(false);

    // A fresh capture each time the modal opens; nothing carries over from the last one reviewed.
    useEffect(() => {
        setAccountId(null); setWalletId(null); setNote(''); setTapped(false); setFromNote(null); setGuessing(false);
        chipsRef.current?.scrollTo({ x: 0, animated: false });
    }, [capture?.id]);

    // What was typed picks the category: a moment after typing stops, the app's own categoriser (the one bookings use)
    // reads the note, and its match is selected and scrolled into view. A wrong guess is one tap to change.
    useEffect(() => {
        const text = note.trim();
        if (!capture || tapped || text.length < 3 || options.length === 0) { setGuessing(false); return; }
        let live = true;
        setGuessing(true);
        const t = setTimeout(async () => {
            try {
                const p = await momoCaptureService.previewPosting(capture.id, { description: text, bestGuess: true });
                if (!live) return;
                const id = p.category?.accountId ?? null;
                const hit = id && options.some((a) => a.id === id) ? id : null;
                setFromNote({ note: text, accountId: hit });
                if (hit) {
                    setAccountId(hit);
                    const i = options.findIndex((a) => a.id === hit);
                    chipsRef.current?.scrollTo({ x: Math.max(0, i * 110 - 40), animated: true });
                }
            } catch { if (live) setFromNote({ note: text, accountId: null }); }
            finally { if (live) setGuessing(false); }
        }, 700);
        return () => { live = false; clearTimeout(t); };
    }, [note, tapped, capture, options]);
    // Pre-pick the suggestion once the categories are loaded (only if it is still an active category of the right kind),
    // and only once per capture, so it never overrides a choice the person made.
    const prefilledFor = useRef<string | null>(null);
    useEffect(() => {
        if (!capture || prefilledFor.current === capture.id || accounts.isLoading) return;
        prefilledFor.current = capture.id;
        const s = capture.suggested_account_id;
        if (s && options.some((a) => a.id === s)) setAccountId(s);
    }, [capture, options, accounts.isLoading]);
    useEffect(() => { if (!capture) dictation.stop(); }, [capture]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!capture) return null;
    const close = () => { dictation.stop(); onClose(); };
    // Categories exist but none is chosen yet: Done waits (with no categories at all, a note is enough).
    const needsCategory = (options.length > 0 && !accountId) || (needsWallet && !walletId);
    const confirm = () => { if (needsCategory) return; dictation.stop(); onConfirm({ accountId, description: note.trim() || null, walletId: needsWallet ? walletId : undefined }); };
    const skip = () => { dictation.stop(); onSkip?.(); };
    const suggested = !!capture.suggested_account_id && accountId === capture.suggested_account_id;
    const guessedName = fromNote?.accountId && fromNote.accountId === accountId ? options.find((a) => a.id === accountId)?.name : null;
    // The person's three most-used categories of this kind get a star, so the usual choice is one glance away.
    const frequent = new Set((capture.ranked_account_ids ?? []).filter((id) => options.some((a) => a.id === id)).slice(0, 3));
    const last = !queue || queue.position >= queue.total;
    const accountNumber = capture.sender || (capture.counterparty || '').match(/\b(\+?\d[\d ]{6,})\b/)?.[1] || null;
    const accountName = (capture.counterparty || '').replace(/\b\+?\d[\d ]{6,}\b/g, '').trim() || capture.counterparty;

    return (
        <Modal visible transparent animationType="fade" onRequestClose={close}>
            <View style={styles.backdrop}>
                <View style={styles.card}>
                    <View style={styles.header}>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.title}>{queue ? 'Confirm your transactions' : 'You got a new transaction!'}</Text>
                            {!!queue && <Text style={styles.progress}>{queue.position} of {queue.total}</Text>}
                        </View>
                        <Pressable onPress={close} hitSlop={8} style={styles.closeBtn} accessibilityLabel="Close"><X size={14} color="#505050" /></Pressable>
                    </View>
                    {!!queue && (
                        <View style={styles.progressTrack}>
                            <View style={[styles.progressFill, { width: `${Math.round(((queue.position - 1) / Math.max(queue.total, 1)) * 100)}%` }]} />
                        </View>
                    )}

                    <View style={styles.detailsOuter}>
                        <Text style={styles.detailsLabel}>
                            {needsWallet ? (isIn ? 'Money received' : 'Money spent') : `${isIn ? 'Money received in your' : 'Money spent from your'} ${PROVIDER_LABEL[capture.provider]} account`}
                        </Text>
                        <View style={styles.detailsInner}>
                            <View style={styles.detailsHeadRow}>
                                <FileText size={12} color="#585858" />
                                <Text style={styles.detailsHead}>Txn details</Text>
                            </View>
                            <Row label="Payment method" value="Mobile money" />
                            {!!accountNumber && <Row label="Account number" value={accountNumber} />}
                            {!!accountName && <Row label="Account name" value={accountName} />}
                            <Row label="Amount" value={formatKwacha(Number(capture.amount))} />
                        </View>
                    </View>

                    {needsWallet && (
                        <>
                            <Text style={styles.sectionLabel}>Which account was this?</Text>
                            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                                {walletsQ.isLoading && <ActivityIndicator color={colors.blue} />}
                                {wallets.map((w) => (
                                    <Pressable key={w.id} onPress={() => setWalletId((v) => (v === w.id ? null : w.id))} style={[styles.chip, walletId === w.id && styles.chipOn]}>
                                        <Text style={[styles.chipText, walletId === w.id && styles.chipTextOn]} numberOfLines={1}>{w.name}</Text>
                                    </Pressable>
                                ))}
                            </ScrollView>
                        </>
                    )}

                    <Text style={styles.sectionLabel}>Please choose how this should be treated</Text>
                    {guessing
                        ? <Text style={styles.suggestedHint}>Finding the category for “{note.trim()}”…</Text>
                        : guessedName
                            ? <Text style={styles.suggestedHint}>Picked “{guessedName}” from what you typed. Tap another to change it.</Text>
                            : fromNote && !fromNote.accountId && !accountId
                                ? <Text style={[styles.suggestedHint, { color: colors.warn }]}>Couldn’t tell which category that is. Please tap one.</Text>
                                : suggested
                                    ? <Text style={styles.suggestedHint}>Picked from what you chose last time with them. Tap another to change it.</Text>
                                    : frequent.size > 0 && <Text style={styles.suggestedHint}>★ Your most-used categories come first.</Text>}
                    <ScrollView ref={chipsRef} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                        {accounts.isLoading && <ActivityIndicator color={colors.blue} />}
                        {options.map((a) => (
                            <Pressable key={a.id} onPress={() => { setTapped(true); setAccountId((v) => (v === a.id ? null : a.id)); }}
                                style={[styles.chip, accountId === a.id && styles.chipOn]}>
                                <Text style={[styles.chipText, accountId === a.id && styles.chipTextOn]} numberOfLines={1}>{frequent.has(a.id) ? '★ ' : ''}{a.name}</Text>
                            </Pressable>
                        ))}
                        {!accounts.isLoading && options.length === 0 && <Text style={styles.chipEmpty}>No categories set up yet — add a note instead.</Text>}
                    </ScrollView>

                    <View style={styles.inputRow}>
                        <TextInput
                            style={styles.input} value={note} onChangeText={setNote}
                            placeholder={dictation.listening ? 'Listening…' : 'Or type what it was for, e.g. lunch'}
                            placeholderTextColor={colors.textFaint}
                        />
                        <Pressable onPress={dictation.toggle} style={[styles.micBtn, dictation.listening && styles.micBtnOn]} hitSlop={6}>
                            {dictation.listening ? <Square size={14} color="#FFFFFF" fill="#FFFFFF" /> : <Mic size={16} color={colors.blue} />}
                        </Pressable>
                    </View>

                    <View style={styles.buttons}>
                        {!!queue && onSkip && (
                            <Pressable onPress={skip} disabled={busy} style={({ pressed }) => [styles.skip, pressed && { opacity: 0.7 }]}>
                                <Text style={styles.skipText}>Skip</Text>
                            </Pressable>
                        )}
                        <Pressable onPress={confirm} disabled={busy || needsCategory || guessing} style={({ pressed }) => [styles.done, { flex: 1 }, pressed && { opacity: 0.85 }, (busy || needsCategory || guessing) && { opacity: 0.45 }]}>
                            {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.doneText}>{needsWallet && !walletId ? 'Choose the account' : needsCategory ? 'Choose a category' : last ? 'Done' : 'Next'}</Text>}
                        </Pressable>
                    </View>
                </View>
            </View>
        </Modal>
    );
}

const Row: React.FC<{ label: string; value: string }> = ({ label, value }) => (
    <View style={styles.row}>
        <Text style={styles.rowLabel}>{label}</Text>
        <Text style={styles.rowValue} numberOfLines={1}>{value}</Text>
    </View>
);

const styles = StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 16 },
    card: { width: '100%', maxWidth: 394, backgroundColor: colors.surface, borderRadius: radius.lg, paddingTop: 24, paddingBottom: 20, paddingHorizontal: 16, gap: 14 },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
    title: { fontFamily: fonts.bodyBold, fontSize: 16, color: '#000000' },
    closeBtn: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#EDEDED', alignItems: 'center', justifyContent: 'center' },
    detailsOuter: { backgroundColor: '#F9FAFB', borderWidth: 1, borderColor: '#EEF0F2', borderRadius: radius.md, padding: 12, gap: 8 },
    detailsLabel: { fontFamily: fonts.bodyBold, fontSize: 10, color: '#000000' },
    detailsInner: { backgroundColor: '#F9FBFB', borderWidth: 1, borderColor: '#E6E6E6', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, gap: 8 },
    detailsHeadRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 2 },
    detailsHead: { fontFamily: fonts.bodyBold, fontSize: 10, color: '#585858' },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 20 },
    rowLabel: { fontFamily: fonts.body, fontSize: 10, color: '#585858', flexShrink: 0 },
    rowValue: { fontFamily: fonts.bodyBold, fontSize: 10, color: '#585858', flex: 1, textAlign: 'right' },
    sectionLabel: { fontFamily: fonts.bodyBold, fontSize: 10, color: '#000000' },
    chips: { gap: 8, paddingVertical: 2 },
    chip: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 12, backgroundColor: '#F6F8F8' },
    chipOn: { backgroundColor: '#F6FAFF', borderWidth: 1, borderColor: colors.blue },
    chipText: { fontFamily: fonts.body, fontSize: 12, color: '#585858' },
    chipTextOn: { fontFamily: fonts.bodyBold, color: '#00409A' },
    chipEmpty: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint },
    inputRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    input: {
        flex: 1, height: 40, borderRadius: 32, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: 'rgba(0,0,0,0.07)',
        paddingHorizontal: 18, fontFamily: fonts.body, fontSize: 13, color: colors.text,
    },
    micBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F6FAFF' },
    micBtnOn: { backgroundColor: colors.blue },
    done: { height: 51, borderRadius: radius.pill, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
    buttons: { flexDirection: 'row', gap: 10 },
    skip: { height: 51, paddingHorizontal: 22, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
    skipText: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.textMuted },
    progress: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint, marginTop: 2 },
    progressTrack: { height: 4, borderRadius: 2, backgroundColor: '#EEF0F2', overflow: 'hidden', marginTop: -4 },
    progressFill: { height: 4, borderRadius: 2, backgroundColor: colors.blue },
    suggestedHint: { fontFamily: fonts.body, fontSize: 11, color: colors.textFaint, marginTop: -8 },
    doneText: { fontFamily: fonts.bodyBold, fontSize: 16, color: '#FFFFFF' },
});
