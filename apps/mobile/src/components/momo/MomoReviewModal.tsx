import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, View, Text, Pressable, ScrollView, TextInput, ActivityIndicator, Keyboard, StyleSheet } from 'react-native';
import { X, Mic, Square, FileText, CalendarDays, ArrowDownToLine, ArrowUpFromLine, ChevronLeft, ChevronRight, SendHorizontal } from 'lucide-react-native';
import { useQuery } from '@tanstack/react-query';
import { accountService, cashbookService, formatKwacha, momoCaptureService, MOMO_CAPTURE_KINDS } from 'core';
import type { MomoCapture, MomoCaptureKind } from 'core';
import { colors, fonts, radius } from '../../theme/tokens';
import { useDictation } from '../../hooks/useDictation';
import { OutlineWalletLogo } from '../home/OutlineWalletLogo';

const PROVIDER_LABEL: Record<MomoCapture['provider'], string> = { MTN: 'MTN MoMo', AIRTEL: 'Airtel Money', ZAMTEL: 'Zamtel Kwacha', OTHER: 'Mobile money' };

export interface MomoReviewChoice {
    accountId: string | null;
    description: string | null;
    walletId?: string | null;
    kind: MomoCaptureKind | null;
    counterpartyName?: string | null;
}

/** "27th July 2026" */
function longDate(iso: string): string {
    const d = new Date(iso);
    const day = d.getDate();
    const suffix = day % 10 === 1 && day !== 11 ? 'st' : day % 10 === 2 && day !== 12 ? 'nd' : day % 10 === 3 && day !== 13 ? 'rd' : 'th';
    return `${day}${suffix} ${d.toLocaleDateString('en-GB', { month: 'long' })} ${d.getFullYear()}`;
}
const dateTime = (iso: string) => {
    const d = new Date(iso);
    return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
};

/** Which plain choice an account belongs to (same rule as the server's captureKinds.kindForAccount). */
function kindForAccount(a: { name: string; type: string } | undefined, isIn: boolean): MomoCaptureKind | null {
    if (!a) return null;
    if (isIn && a.type === 'INCOME') return /salar|wage|payroll/i.test(a.name) ? 'SALARY' : /gift|allowance/i.test(a.name) ? 'GIFT' : 'OTHER_INCOME';
    if (!isIn && a.type === 'EXPENSE') return /saving/i.test(a.name) ? 'SAVINGS' : /invest/i.test(a.name) ? 'INVESTMENT' : 'EXPENSE';
    return null;
}

/**
 * Confirm a captured transaction: when it happened, whether money came in or went out and through which account, the
 * details from the message, and a few plain choices for what it was (Salary, Gift, Loan received, ... for money in;
 * Expense, Loan repaid, Savings, ... for money out) instead of the whole list of categories. Expense and Other income
 * also ask which category, so budgets stay right; a loan asks who it was with. Typing or saying what it was for picks
 * the choice by itself. Whatever is chosen goes into the same booking capture always made (the server's captureKinds).
 *
 * With `queue`, it is the quick-confirm mode for working through several waiting captures in a row: arrows move back
 * and forward, and Done becomes Next.
 */
export function MomoReviewModal({ capture, busy, onClose, onConfirm, queue, onSkip, onPrev }: {
    capture: MomoCapture | null;
    busy: boolean;
    onClose: () => void;
    onConfirm: (choice: MomoReviewChoice) => void;
    /** 1-based position and total, when working through a queue. */
    queue?: { position: number; total: number };
    onSkip?: () => void;
    onPrev?: () => void;
}) {
    const isIn = capture?.direction === 'IN';
    const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => accountService.getAll(), enabled: !!capture });
    const kinds = MOMO_CAPTURE_KINDS.filter((k) => k.direction === (isIn ? 'IN' : 'OUT'));
    const [kind, setKind] = useState<MomoCaptureKind | null>(null);
    const kindDef = kinds.find((k) => k.key === kind);

    // The categories for Expense / Other income: suggested first, then the person's most-used, then the rest.
    const categories = useMemo(() => {
        const list = (accounts.data ?? []).filter((a) => a.is_active && a.type === (isIn ? 'INCOME' : 'EXPENSE'));
        const rank = new Map<string, number>();
        (capture?.ranked_account_ids ?? []).forEach((id, i) => rank.set(id, i + 1));
        if (capture?.suggested_account_id) rank.set(capture.suggested_account_id, 0);
        return list.map((a, i) => ({ a, i })).sort((x, y) => (rank.get(x.a.id) ?? 1000 + x.i) - (rank.get(y.a.id) ?? 1000 + y.i)).map(({ a }) => a);
    }, [accounts.data, isIn, capture?.ranked_account_ids, capture?.suggested_account_id]);
    // Expense excludes Savings / Investment categories (they have their own choice); Other income excludes Salary / Gift.
    const kindCategories = kindDef?.category ? categories.filter((a) => kindForAccount(a, isIn) === kind) : [];
    const [accountId, setAccountId] = useState<string | null>(null);

    // A message the app couldn't place asks which of the person's accounts it went through.
    const needsWallet = !!capture && capture.provider === 'OTHER' && !capture.external_wallet_id;
    const walletsQ = useQuery({ queryKey: ['external-wallets'], queryFn: () => cashbookService.getExternalWallets(), enabled: !!capture });
    const wallets: { id: string; name: string; provider_type?: string | null; provider_name?: string | null }[] = Array.isArray(walletsQ.data) ? walletsQ.data : ((walletsQ.data as any)?.data ?? []);
    const [walletId, setWalletId] = useState<string | null>(null);
    const bookedWallet = wallets.find((w) => w.id === (walletId ?? capture?.external_wallet_id));
    const walletName = bookedWallet?.name ?? (capture ? PROVIDER_LABEL[capture.provider] : '');

    const [note, setNote] = useState('');
    const [loanWith, setLoanWith] = useState('');
    const dictation = useDictation(note, setNote);
    // A choice tapped by hand is never replaced by one guessed from the note.
    const [tapped, setTapped] = useState(false);
    const [fromNote, setFromNote] = useState<{ note: string; found: boolean } | null>(null);
    const [guessing, setGuessing] = useState(false);
    const [guessNow, setGuessNow] = useState(0);

    const accountNumber = capture ? (capture.sender || (capture.counterparty || '').match(/\b(\+?\d[\d ]{6,})\b/)?.[1] || null) : null;
    const accountName = capture ? ((capture.counterparty || '').replace(/\b\+?\d[\d ]{6,}\b/g, '').trim() || capture.counterparty) : null;

    // A fresh capture each time; nothing carries over from the last one.
    useEffect(() => {
        setKind(null); setAccountId(null); setWalletId(null); setNote(''); setTapped(false); setFromNote(null); setGuessing(false);
        setLoanWith(accountName ?? '');
    }, [capture?.id]); // eslint-disable-line react-hooks/exhaustive-deps

    // What was typed picks the choice: the app's own categoriser reads the note, and its match is selected.
    useEffect(() => {
        const text = note.trim();
        if (!capture || tapped || text.length < 3 || categories.length === 0) { setGuessing(false); return; }
        let live = true;
        setGuessing(true);
        const t = setTimeout(async () => {
            try {
                const p = await momoCaptureService.previewPosting(capture.id, { description: text, bestGuess: true });
                if (!live) return;
                const hit = categories.find((a) => a.id === p.category?.accountId);
                const k = kindForAccount(hit, isIn);
                setFromNote({ note: text, found: !!k });
                if (hit && k) { setKind(k); setAccountId(hit.id); }
            } catch { if (live) setFromNote({ note: text, found: false }); }
            finally { if (live) setGuessing(false); }
        }, guessNow ? 0 : 700);
        return () => { live = false; clearTimeout(t); };
    }, [note, tapped, capture, categories, isIn, guessNow]);

    // Pre-pick the suggestion (the category last used with this contact) once per capture, never over a choice made.
    const prefilledFor = useRef<string | null>(null);
    useEffect(() => {
        if (!capture || prefilledFor.current === capture.id || accounts.isLoading) return;
        prefilledFor.current = capture.id;
        const s = categories.find((a) => a.id === capture.suggested_account_id);
        const k = kindForAccount(s, isIn);
        if (s && k) { setKind(k); setAccountId(s.id); }
    }, [capture, categories, accounts.isLoading, isIn]);
    useEffect(() => { if (!capture) dictation.stop(); }, [capture]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!capture) return null;
    const close = () => { dictation.stop(); onClose(); };
    const pickKind = (k: MomoCaptureKind) => {
        setTapped(true);
        setKind((v) => (v === k ? null : k));
        // Keep a category only if it still belongs with the new choice.
        setAccountId((id) => (kindForAccount(categories.find((a) => a.id === id), isIn) === k ? id : null));
    };
    const missing = !kind ? 'Choose what it was'
        : kindDef?.category && kindCategories.length > 0 && !accountId ? 'Choose a category'
            : kindDef?.loan && loanWith.trim().length < 2 ? 'Say who it was with'
                : needsWallet && !walletId ? 'Choose the account' : null;
    const confirm = () => {
        if (missing) return;
        dictation.stop();
        onConfirm({
            kind, accountId: kindDef?.category ? accountId : null, description: note.trim() || null,
            walletId: needsWallet ? walletId : undefined, counterpartyName: kindDef?.loan ? loanWith.trim() : undefined,
        });
    };
    const last = !queue || queue.position >= queue.total;
    const suggested = !tapped && !!capture.suggested_account_id && accountId === capture.suggested_account_id;

    return (
        <Modal visible transparent animationType="fade" onRequestClose={close}>
            <View style={styles.backdrop}>
                <View style={styles.cardRow}>
                    {!!queue && (
                        <Pressable onPress={onPrev} disabled={!onPrev || queue.position <= 1} hitSlop={10} style={[styles.arrow, (!onPrev || queue.position <= 1) && { opacity: 0.3 }]} accessibilityLabel="Previous transaction">
                            <ChevronLeft size={22} color="#FFFFFF" />
                        </Pressable>
                    )}
                    <View style={styles.card}>
                        <ScrollView contentContainerStyle={styles.cardBody} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                            <View style={styles.header}>
                                <Text style={styles.title}>{queue ? 'Confirm your transaction' : 'You got a new transaction!'}</Text>
                                <Pressable onPress={close} hitSlop={8} style={styles.closeBtn} accessibilityLabel="Close"><X size={14} color="#505050" /></Pressable>
                            </View>
                            {!!queue && (
                                <View style={{ gap: 6 }}>
                                    <View style={styles.progressHead}>
                                        <Text style={styles.progressLabel}>PROGRESS</Text>
                                        <Text style={styles.progressLabel}>{queue.position} OUT OF {queue.total}</Text>
                                    </View>
                                    <View style={styles.progressTrack}>
                                        <View style={[styles.progressFill, { width: `${Math.max(4, Math.round((queue.position / Math.max(queue.total, 1)) * 100))}%` }]} />
                                    </View>
                                </View>
                            )}

                            <View style={styles.dateRow}>
                                <CalendarDays size={18} color={colors.text} />
                                <Text style={styles.date}>{longDate(capture.occurred_at)}</Text>
                            </View>

                            <View style={styles.typeBox}>
                                <View style={styles.typeHalf}>
                                    {isIn ? <ArrowDownToLine size={20} color={colors.blue} /> : <ArrowUpFromLine size={20} color={colors.danger} />}
                                    <Text style={styles.typeText}>{isIn ? 'Inflow' : 'Outflow'}</Text>
                                </View>
                                <View style={styles.typeDivider} />
                                <View style={styles.typeHalf}>
                                    <OutlineWalletLogo name={walletName} providerType={bookedWallet?.provider_type ?? 'MOBILE_MONEY'} providerName={bookedWallet?.provider_name ?? walletName} size={24} />
                                    <Text style={styles.typeText} numberOfLines={1}>{needsWallet && !walletId ? 'Which account?' : walletName}</Text>
                                </View>
                            </View>

                            <View style={styles.details}>
                                <View style={styles.detailsHeadRow}>
                                    <FileText size={12} color="#585858" />
                                    <Text style={styles.detailsHead}>Txn details</Text>
                                </View>
                                <Row label="Payment method" value={needsWallet && !walletId ? 'Mobile money' : walletName} />
                                {!!accountNumber && <Row label="Account number" value={accountNumber} />}
                                {!!accountName && <Row label="Account name" value={accountName} />}
                                <Row label="Txn date & time" value={dateTime(capture.occurred_at)} />
                                <Row label="Amount" value={formatKwacha(Number(capture.amount))} />
                            </View>

                            {needsWallet && (
                                <>
                                    <Text style={styles.sectionLabel}>Which account was this?</Text>
                                    <View style={styles.wrap}>
                                        {walletsQ.isLoading && <ActivityIndicator color={colors.blue} />}
                                        {wallets.map((w) => (
                                            <Pressable key={w.id} onPress={() => setWalletId((v) => (v === w.id ? null : w.id))} style={[styles.chip, walletId === w.id && styles.chipOn]}>
                                                <Text style={[styles.chipText, walletId === w.id && styles.chipTextOn]} numberOfLines={1}>{w.name}</Text>
                                            </Pressable>
                                        ))}
                                    </View>
                                </>
                            )}

                            <Text style={styles.sectionLabel}>Please choose how this should be treated</Text>
                            {guessing ? <Text style={styles.hint}>Working out what “{note.trim()}” was…</Text>
                                : fromNote?.found && kind ? <Text style={styles.hint}>Picked from what you typed. Tap another to change it.</Text>
                                    : fromNote && !fromNote.found && !kind ? <Text style={[styles.hint, { color: colors.warn }]}>Couldn’t tell what that was. Please tap one.</Text>
                                        : suggested ? <Text style={styles.hint}>Picked from what you chose last time with them.</Text> : null}
                            <View style={styles.wrap}>
                                {kinds.map((k) => (
                                    <Pressable key={k.key} onPress={() => pickKind(k.key)} style={[styles.chip, kind === k.key && styles.chipOn]}>
                                        <Text style={[styles.chipText, kind === k.key && styles.chipTextOn]}>{k.label}</Text>
                                    </Pressable>
                                ))}
                            </View>

                            {!!kindDef?.category && (
                                <>
                                    <Text style={styles.sectionLabel}>{isIn ? 'What kind of income?' : 'What kind of expense?'}</Text>
                                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row2} keyboardShouldPersistTaps="handled">
                                        {accounts.isLoading && <ActivityIndicator color={colors.blue} />}
                                        {kindCategories.map((a) => (
                                            <Pressable key={a.id} onPress={() => { setTapped(true); setAccountId((v) => (v === a.id ? null : a.id)); }} style={[styles.chipSmall, accountId === a.id && styles.chipOn]}>
                                                <Text style={[styles.chipText, accountId === a.id && styles.chipTextOn]} numberOfLines={1}>{a.name}</Text>
                                            </Pressable>
                                        ))}
                                        {!accounts.isLoading && kindCategories.length === 0 && <Text style={styles.hint}>No categories yet. It will be filed from your note.</Text>}
                                    </ScrollView>
                                </>
                            )}

                            {!!kindDef?.loan && (
                                <>
                                    <Text style={styles.sectionLabel}>Who was it with?</Text>
                                    <TextInput style={styles.whoInput} value={loanWith} onChangeText={setLoanWith} placeholder="Their name" placeholderTextColor={colors.textFaint} />
                                </>
                            )}

                            <View style={styles.inputRow}>
                                <TextInput
                                    style={styles.input} value={note} onChangeText={setNote}
                                    placeholder={dictation.listening ? 'Listening…' : 'Or you can tell me what it was for'}
                                    placeholderTextColor={colors.textFaint} returnKeyType="send"
                                    onSubmitEditing={() => { Keyboard.dismiss(); setGuessNow((n) => n + 1); }}
                                />
                                <Pressable onPress={dictation.toggle} style={[styles.iconBtn, dictation.listening && styles.iconBtnOn]} hitSlop={6} accessibilityLabel="Say what it was for">
                                    {dictation.listening ? <Square size={13} color="#FFFFFF" fill="#FFFFFF" /> : <Mic size={16} color={colors.textMuted} />}
                                </Pressable>
                                <Pressable onPress={() => { Keyboard.dismiss(); setGuessNow((n) => n + 1); }} style={styles.iconBtn} hitSlop={6} accessibilityLabel="Use this note">
                                    <SendHorizontal size={16} color={colors.blue} />
                                </Pressable>
                            </View>

                            <View style={styles.buttons}>
                                {!!queue && onSkip && (
                                    <Pressable onPress={() => { dictation.stop(); onSkip(); }} disabled={busy} style={({ pressed }) => [styles.skip, pressed && { opacity: 0.7 }]}>
                                        <Text style={styles.skipText}>Skip</Text>
                                    </Pressable>
                                )}
                                <Pressable onPress={confirm} disabled={busy || !!missing || guessing} style={({ pressed }) => [styles.done, { flex: 1 }, pressed && { opacity: 0.85 }, (busy || !!missing || guessing) && { opacity: 0.45 }]}>
                                    {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.doneText}>{missing ?? (last ? 'Done' : 'Next')}</Text>}
                                </Pressable>
                            </View>
                        </ScrollView>
                    </View>
                    {!!queue && (
                        <Pressable onPress={onSkip} disabled={!onSkip || last} hitSlop={10} style={[styles.arrow, (!onSkip || last) && { opacity: 0.3 }]} accessibilityLabel="Next transaction">
                            <ChevronRight size={22} color="#FFFFFF" />
                        </Pressable>
                    )}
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
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center', paddingVertical: 24 },
    cardRow: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 4, maxHeight: '100%' },
    arrow: { width: 28, height: 44, alignItems: 'center', justifyContent: 'center' },
    card: { flex: 1, maxWidth: 394, maxHeight: '100%', backgroundColor: colors.surface, borderRadius: radius.lg },
    cardBody: { paddingTop: 22, paddingBottom: 20, paddingHorizontal: 16, gap: 14 },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
    title: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 16, color: '#000000' },
    closeBtn: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#EDEDED', alignItems: 'center', justifyContent: 'center' },
    progressHead: { flexDirection: 'row', justifyContent: 'space-between' },
    progressLabel: { fontFamily: fonts.bodyBold, fontSize: 9, letterSpacing: 0.6, color: '#000000' },
    progressTrack: { height: 6, borderRadius: 3, backgroundColor: '#EEF0F2', overflow: 'hidden' },
    progressFill: { height: 6, borderRadius: 3, backgroundColor: '#1F2433' },
    dateRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
    date: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.text },
    typeBox: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#E6E8EC', borderRadius: 14, paddingVertical: 14, backgroundColor: '#FFFFFF' },
    typeHalf: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 8 },
    typeDivider: { width: 1, alignSelf: 'stretch', backgroundColor: '#E6E8EC' },
    typeText: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.text, flexShrink: 1 },
    details: { backgroundColor: '#F9FAFB', borderWidth: 1, borderColor: '#E6E6E6', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, gap: 8 },
    detailsHeadRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 2 },
    detailsHead: { fontFamily: fonts.bodyBold, fontSize: 11, color: '#585858' },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 20 },
    rowLabel: { fontFamily: fonts.body, fontSize: 11, color: '#585858', flexShrink: 0 },
    rowValue: { fontFamily: fonts.bodyBold, fontSize: 11, color: '#3A3A3A', flex: 1, textAlign: 'right' },
    sectionLabel: { fontFamily: fonts.bodyBold, fontSize: 11, color: '#000000', marginBottom: -4 },
    wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    row2: { gap: 8, paddingVertical: 2 },
    chip: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 12, backgroundColor: '#F2F4F5', borderWidth: 1, borderColor: '#F2F4F5' },
    chipSmall: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 10, backgroundColor: '#F2F4F5', borderWidth: 1, borderColor: '#F2F4F5' },
    chipOn: { backgroundColor: '#F6FAFF', borderColor: colors.blue },
    chipText: { fontFamily: fonts.body, fontSize: 12, color: '#585858' },
    chipTextOn: { fontFamily: fonts.bodyBold, color: '#00409A' },
    hint: { fontFamily: fonts.body, fontSize: 11, color: colors.textFaint, marginBottom: -6 },
    whoInput: { height: 40, borderRadius: 10, borderWidth: 1, borderColor: '#E6E8EC', paddingHorizontal: 14, fontFamily: fonts.body, fontSize: 13, color: colors.text },
    inputRow: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 44, borderRadius: 32, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: 'rgba(0,0,0,0.08)', paddingLeft: 18, paddingRight: 6 },
    input: { flex: 1, fontFamily: fonts.body, fontSize: 13, color: colors.text },
    iconBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
    iconBtnOn: { backgroundColor: colors.blue },
    done: { height: 51, borderRadius: radius.pill, backgroundColor: '#0047B3', alignItems: 'center', justifyContent: 'center' },
    buttons: { flexDirection: 'row', gap: 10, marginTop: 4 },
    skip: { height: 51, paddingHorizontal: 22, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
    skipText: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.textMuted },
    doneText: { fontFamily: fonts.bodyBold, fontSize: 16, color: '#FFFFFF' },
});
