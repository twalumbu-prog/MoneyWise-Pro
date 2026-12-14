import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { View, Text, Pressable, ScrollView, TextInput, ActivityIndicator, Keyboard, StyleSheet } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, cancelAnimation, Easing } from 'react-native-reanimated';
import { FileText, CalendarDays, ArrowDownToLine, ArrowUpFromLine, Undo2, Plus, X } from 'lucide-react-native';
import { useQuery } from '@tanstack/react-query';
import { accountService, cashbookService, formatKwacha, MOMO_CAPTURE_KINDS } from 'core';
import type { MomoCapture, MomoCaptureKind } from 'core';
import { colors, fonts, radius } from '../../theme/tokens';
import { AnimatedCheck } from '../auth/AnimatedCheck';
import { hapticTick } from '../../lib/haptics';
import { OutlineWalletLogo } from '../home/OutlineWalletLogo';
import { isCashWithdrawal } from '../../lib/cashWithdrawal';

const PROVIDER_LABEL: Record<MomoCapture['provider'], string> = { MTN: 'MTN MoMo', AIRTEL: 'Airtel Money', ZAMTEL: 'Zamtel Kwacha', OTHER: 'Mobile money' };

export interface MomoReviewChoice {
    accountId: string | null;
    description: string | null;
    walletId?: string | null;
    kind: MomoCaptureKind | null;
    counterpartyName?: string | null;
    /** Set when it was money moved to / from another of the person's own accounts. */
    transferWalletId?: string | null;
    /** Cash taken out: it moves into their Cash account (the booking finds or sets that up). */
    cashWithdrawal?: boolean;
    /** What that cash was used for; each is booked as a cash expense. Empty = not spent yet, it stays in Cash. */
    cashUses?: CashUse[];
}

/** One thing the withdrawn cash was spent on. */
export interface CashUse { amount: number; accountId: string | null; label?: string | null; note?: string | null }
type CashLine = { key: number; amount: string; accountId: string | null; note: string };
const toNumber = (s: string) => { const n = Number(String(s).replace(/,/g, '').trim()); return Number.isFinite(n) ? n : 0; };
const fmtInput = (n: number) => (Math.round(n * 100) / 100).toString();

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

/**
 * The other party's number: at the start of the contact for Airtel ("770676303 CLIVE NGANDU"; a till or agent code is
 * shorter), else the phone number in the message itself (MTN puts it in brackets: "(260971234567)"). Shown as 0971234567.
 * Never the SMS sender ("AirtelMoney", "MoMo"): that is the operator.
 */
export function numberFromMessage(counterparty: string | null | undefined, raw: string | null | undefined): string | null {
    const lead = (counterparty || '').match(/^\s*(\+?\d{5,13})\b/)?.[1];
    const phone = lead ?? (raw || '').match(/(?:^|[^\d.])(\+?260\d{9}|0[79]\d{8}|[79]\d{8})(?!\d|\.\d)/)?.[1];
    if (!phone) return null;
    const d = phone.replace(/\D/g, '');
    if (d.length === 12 && d.startsWith('260')) return `0${d.slice(3)}`;
    if (d.length === 9 && /^[79]/.test(d)) return `0${d}`;
    return d;
}

const SAVE_MS = 2000; // how long a ticked choice can still be undone before it is saved

/** The follow-up each choice asks for, so the booking has more context than the bare choice. */
const ASK: Record<MomoCaptureKind, { title: string; placeholder?: string }> = {
    EXPENSE: { title: 'Choose the account' },
    OTHER_INCOME: { title: 'Choose the account' },
    LOAN_REPAID: { title: 'Who did you pay back?', placeholder: 'Their name' },
    LOAN_GIVEN: { title: 'Who did you lend to?', placeholder: 'Their name' },
    LOAN_RECEIVED: { title: 'Who lent you this?', placeholder: 'Their name' },
    REPAYMENT_RECEIVED: { title: 'Who paid you back?', placeholder: 'Their name' },
    SALARY: { title: 'Who paid you?', placeholder: 'Employer or source' },
    GIFT: { title: 'Who gave you this?', placeholder: 'Their name' },
    SAVINGS: { title: 'What are you saving for?', placeholder: 'A goal or account' },
    INVESTMENT: { title: 'Which investment?', placeholder: 'Where it went' },
};
/** What a name means for the booking: the loan choices tag a debt with that person; the rest read as the entry's description. */
const describeWho = (kind: MomoCaptureKind, who: string): string | null =>
    ({ SALARY: `Salary from ${who}`, GIFT: `Gift from ${who}`, SAVINGS: `Savings: ${who}`, INVESTMENT: `Investment: ${who}` } as Partial<Record<MomoCaptureKind, string>>)[kind] ?? null;

type FormKind = { key: MomoCaptureKind | 'TRANSFER' | 'CASH'; label: string; direction: 'IN' | 'OUT'; category?: 'INCOME' | 'EXPENSE'; loan?: boolean };

/**
 * One captured transaction to confirm: when it happened, whether money came in or went out and through which account, the
 * details from the message, and the plain choices for how to treat it (Salary, Gift, Loan received, ... for money in;
 * Expense, Loan repaid, Savings, ... for money out). Nothing is chosen for you. Each choice is a row with a tick (the same
 * animated tick as choosing Personal or Pro at sign-up); picking one opens what it needs: which account for Expense and
 * Other income, a name for a loan, salary, gift, saving or investment. Whatever is chosen goes into the same booking
 * capture always made (the server's captureKinds); the follow-up only adds context.
 *
 * Ticking is what saves (with `autoSave`): the moment the follow-up is given (an account tapped, or a name confirmed with its
 * own tick) a short "Saving... Undo" countdown runs and then it is booked, so the main button is not the only way. Leaving
 * the transaction in that time saves it straight away.
 *
 * Shared by the one-off popup (`layout="card"`: everything scrolls together, the buttons at the end) and the full-page
 * confirm screen (`layout="page"`: the buttons stay pinned at the bottom). Render it with `key={capture.id}`: a new
 * capture starts clean, and nothing carries over from the last one.
 */
export function MomoReviewForm({ capture, busy, onConfirm, onSkip, primaryLabel, layout, header, footerInset = 0, locked, savedAs, autoSave, infoOnly, onStartCategorize }: {
    capture: MomoCapture;
    busy: boolean;
    /** `flush` is true when the transaction was left while a tick-save was counting down. */
    onConfirm: (choice: MomoReviewChoice, opts?: { flush?: boolean }) => void;
    /** Shows a Skip button beside the main one. */
    onSkip?: () => void;
    /** The main button's text once it can be saved: 'Done' or 'Next'. */
    primaryLabel: string;
    layout: 'card' | 'page';
    /** Drawn above the details, inside the scrolling area (the popup's title and close button). */
    header?: ReactNode;
    /** Extra space under the pinned buttons, for the home-indicator area. */
    footerInset?: number;
    /** Already confirmed: the details stay readable, the choices are replaced by `savedAs`. */
    locked?: boolean;
    /** Show just what the message says, with one button to start categorizing (the popup opened from a list row). */
    infoOnly?: boolean;
    onStartCategorize?: () => void;
    savedAs?: string;
    /** Ticking saves it (after the undo countdown), not only the main button. */
    autoSave?: boolean;
}) {
    const isIn = capture.direction === 'IN';
    const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => accountService.getAll() });
    // Cash taken out at an agent or ATM went into their own cash: offered first, and already picked, since the message says so.
    const withdrawal = isCashWithdrawal(capture);
    const amount = Number(capture.amount) || 0;
    // Their own money moving is neither income nor spending, so it is offered beside the other choices, first.
    const kinds: FormKind[] = [
        ...(withdrawal ? [{ key: 'CASH' as const, label: 'Cash withdrawal (into my Cash)', direction: 'OUT' as const }] : []),
        { key: 'TRANSFER', label: isIn ? 'Transfer from my account' : 'Transfer to my account', direction: isIn ? 'IN' : 'OUT' },
        ...MOMO_CAPTURE_KINDS.filter((k) => k.direction === (isIn ? 'IN' : 'OUT')),
    ];
    const [transferId, setTransferId] = useState<string | null>(null);
    const [kind, setKind] = useState<FormKind['key'] | null>(withdrawal ? 'CASH' : null);
    // What the withdrawn cash was used for: lines of amount + category, or "not spent yet".
    const [lines, setLines] = useState<CashLine[]>([{ key: 0, amount: fmtInput(amount), accountId: null, note: '' }]);
    const [notSpent, setNotSpent] = useState(false);
    const nextLineKey = useRef(1);
    const usedTotal = lines.reduce((s, l) => s + toNumber(l.amount), 0);
    const leftInCash = Math.round((amount - usedTotal) * 100) / 100;
    const updateLine = (key: number, patch: Partial<CashLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
    const addLine = () => { hapticTick(); setNotSpent(false); setLines((ls) => [...ls, { key: nextLineKey.current++, amount: fmtInput(Math.max(0, leftInCash)), accountId: null, note: '' }]); };
    const removeLine = (key: number) => { hapticTick(); setLines((ls) => (ls.length > 1 ? ls.filter((l) => l.key !== key) : ls)); };
    // A choice that opens its follow-up scrolls itself to the top of the screen, so the follow-up is in view.
    const scroller = useRef<ScrollView>(null);
    const listY = useRef(0);
    const cardY = useRef<Record<string, number>>({});
    const kindDef = kinds.find((k) => k.key === kind);
    const ask = kind === 'CASH' ? { title: 'What did you use the cash for?', placeholder: '' }
        : kind === 'TRANSFER' ? { title: isIn ? 'Which account did it come from?' : 'Which account did it go to?', placeholder: '' } : kind ? ASK[kind] : null;

    // The accounts for Expense / Other income: the suggested one first, then the person's most-used, then the rest.
    const categories = useMemo(() => {
        const list = (accounts.data ?? []).filter((a) => a.is_active && a.type === (isIn ? 'INCOME' : 'EXPENSE'));
        const rank = new Map<string, number>();
        (capture.ranked_account_ids ?? []).forEach((id, i) => rank.set(id, i + 1));
        if (capture.suggested_account_id) rank.set(capture.suggested_account_id, 0);
        return list.map((a, i) => ({ a, i })).sort((x, y) => (rank.get(x.a.id) ?? 1000 + x.i) - (rank.get(y.a.id) ?? 1000 + y.i)).map(({ a }) => a);
    }, [accounts.data, isIn, capture.ranked_account_ids, capture.suggested_account_id]);
    const [accountId, setAccountId] = useState<string | null>(null);
    const [who, setWho] = useState('');
    /** The follow-up has been given on purpose (an account tapped, a name ticked): the tick-save countdown may start. */
    const [committed, setCommitted] = useState(false);

    // A message the app couldn't place asks which of the person's accounts it went through.
    const needsWallet = capture.provider === 'OTHER' && !capture.external_wallet_id;
    const walletsQ = useQuery({ queryKey: ['external-wallets'], queryFn: () => cashbookService.getExternalWallets() });
    const wallets: { id: string; name: string; provider_type?: string | null; provider_name?: string | null }[] = Array.isArray(walletsQ.data) ? walletsQ.data : ((walletsQ.data as any)?.data ?? []);
    const [walletId, setWalletId] = useState<string | null>(null);
    const bookedWallet = wallets.find((w) => w.id === (walletId ?? capture.external_wallet_id));
    const walletName = bookedWallet?.name ?? PROVIDER_LABEL[capture.provider];
    // The other accounts money can have moved between: MoneyWise wallets and the person's own accounts.
    const ownWalletsQ = useQuery({ queryKey: ['wallets-payment-flow'], queryFn: async () => (await cashbookService.getWallets() as any[]).map((w) => ({ id: String(w.id), name: String(w.name), balance: Number(w.balance) || 0, isMain: !!w.is_main })), enabled: kind === 'TRANSFER' });
    const thisAccountId = walletId ?? capture.external_wallet_id ?? capture.wallet_id ?? null;
    const transferTargets = [...(ownWalletsQ.data ?? []), ...wallets].filter((w) => w.id !== thisAccountId && w.name !== walletName);

    const accountNumber = numberFromMessage(capture.counterparty, capture.raw_text);
    const accountName = (capture.counterparty || '').replace(/\+?\d[\d ]{5,}/g, '').replace(/\s+/g, ' ').trim() || null;

    const needsCategory = !!kindDef?.category && categories.length > 0;
    const nameOk = who.trim().length >= 2;
    // Cash: "not spent yet", or every line has an amount and what it was for, and together they are no more than was taken out.
    const cashMissing = notSpent ? null
        : lines.some((l) => toNumber(l.amount) <= 0) ? 'Enter how much'
            : lines.some((l) => !l.accountId) && categories.length > 0 ? 'Choose what it was for'
                : leftInCash < -0.005 ? 'More than you withdrew' : null;
    const complete = !!kind && (!needsWallet || !!walletId) && (kind === 'CASH' ? !cashMissing : kind === 'TRANSFER' ? !!transferId : kindDef?.category ? (!needsCategory || !!accountId) : nameOk);
    const missing = !kind ? 'Choose how to treat it'
        : needsWallet && !walletId ? 'Which account was this?'
            : kind === 'CASH' ? cashMissing
            : kind === 'TRANSFER' ? (transferId ? null : 'Choose the account')
                : kindDef?.category ? (needsCategory && !accountId ? 'Choose the account' : null)
                : !nameOk ? 'Add a name' : null;

    const choice = (): MomoReviewChoice => ({
        kind: kind === 'TRANSFER' || kind === 'CASH' ? null : kind,
        transferWalletId: kind === 'TRANSFER' ? transferId : null,
        cashWithdrawal: kind === 'CASH',
        cashUses: kind === 'CASH' && !notSpent ? lines.map((l) => ({
            amount: toNumber(l.amount), accountId: l.accountId, note: l.note.trim() || null,
            label: (accounts.data ?? []).find((a) => a.id === l.accountId)?.name.replace(/^[^\p{L}\p{N}]+/u, '').trim() ?? null,
        })) : undefined,
        accountId: kindDef?.category ? accountId : null,
        description: kind && kind !== 'TRANSFER' && kind !== 'CASH' && kindDef && !kindDef.category && !kindDef.loan ? describeWho(kind, who.trim()) : null,
        counterpartyName: kindDef?.loan ? who.trim() : undefined,
        walletId: needsWallet ? walletId : undefined,
    });

    // ---- ticking saves: a short countdown the person can undo, then it is booked.
    const [saving, setSaving] = useState(false);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pending = useRef<MomoReviewChoice | null>(null);
    const alive = useRef(true);
    const latest = useRef({ onConfirm, choice });
    latest.current = { onConfirm, choice };
    const bar = useSharedValue(1);
    const barStyle = useAnimatedStyle(() => ({ width: `${bar.value * 100}%` }));
    const selectionKey = `${kind}|${accountId}|${who.trim()}|${walletId}|${transferId}`;

    useEffect(() => () => { alive.current = false; }, []); // declared first, so it runs first when the form goes away
    useEffect(() => {
        if (!autoSave || locked || !committed || !complete) return;
        const c = latest.current.choice();
        pending.current = c;
        setSaving(true);
        bar.value = 1;
        bar.value = withTiming(0, { duration: SAVE_MS, easing: Easing.linear });
        timer.current = setTimeout(() => {
            timer.current = null; pending.current = null; setSaving(false);
            latest.current.onConfirm(c);
        }, SAVE_MS);
        return () => {
            if (timer.current) { clearTimeout(timer.current); timer.current = null; }
            cancelAnimation(bar);
            if (alive.current) { pending.current = null; setSaving(false); }
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [autoSave, locked, committed, complete, selectionKey]);
    // Leaving the transaction while it counts down books it now.
    useEffect(() => () => { if (pending.current) { const c = pending.current; pending.current = null; latest.current.onConfirm(c, { flush: true }); } }, []);

    const undo = () => { hapticTick(); setCommitted(false); };
    const pickKind = (k: FormKind['key']) => {
        if (locked) return;
        hapticTick();
        setCommitted(false);
        setAccountId(null);
        setTransferId(null);
        const opening = kind !== k;
        setKind(opening ? k : null);
        if (opening) setTimeout(() => scroller.current?.scrollTo({ y: Math.max(0, listY.current + (cardY.current[k] ?? 0) - 12), animated: true }), 80);
    };
    const pickAccount = (id: string) => { hapticTick(); setAccountId(id); setCommitted(true); };
    const commitName = (name?: string) => {
        const n = (name ?? who).trim();
        if (n.length < 2) return;
        Keyboard.dismiss();
        if (name !== undefined) setWho(name);
        hapticTick();
        setCommitted(true);
    };
    const confirmNow = () => {
        if (missing || locked) return;
        if (timer.current) { clearTimeout(timer.current); timer.current = null; }
        pending.current = null;
        setSaving(false);
        onConfirm(choice());
    };

    const savingEl = (
        <View style={styles.savingBar}>
            <View style={styles.savingRow}>
                <Text style={styles.savingText}>Saving{kindDef ? ` as ${kindDef.label}` : ''}…</Text>
                <Pressable onPress={undo} hitSlop={8} style={styles.undoBtn} accessibilityRole="button" accessibilityLabel="Undo"><Undo2 size={14} color={colors.blue} /><Text style={styles.undoText}>Undo</Text></Pressable>
            </View>
            <View style={styles.savingTrack}><Animated.View style={[styles.savingFill, barStyle]} /></View>
        </View>
    );
    const content = (
        <>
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

            {needsWallet && !infoOnly && (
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


            {infoOnly ? null : locked ? (
                <View style={styles.savedCard}>
                    <AnimatedCheck checked size={24} fill="#16A34A" border="#16A34A" />
                    <Text style={styles.savedText}>{savedAs ? `Saved as ${savedAs}` : 'Saved'}</Text>
                </View>
            ) : (
                <>
                    <Text style={styles.sectionLabel}>How should this be treated?</Text>
                    <View style={{ gap: 10 }} onLayout={(e) => { listY.current = e.nativeEvent.layout.y; }}>
                        {kinds.map((k) => {
                            const on = kind === k.key;
                            return (
                                <View key={k.key} style={[styles.kindCard, on && styles.kindCardOn]} onLayout={(e) => { cardY.current[k.key] = e.nativeEvent.layout.y; }}>
                                    <Pressable onPress={() => pickKind(k.key)} style={styles.kindHead} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={k.label}>
                                        <Text style={[styles.kindLabel, on && styles.kindLabelOn]}>{k.label}</Text>
                                        <AnimatedCheck checked={on} />
                                    </Pressable>
                                    {on && !!ask && (
                                        <View style={styles.ctx}>
                                            <Text style={styles.ctxTitle}>{ask.title}</Text>
                                            {kind === 'CASH' ? (
                                                <>
                                                    <Text style={styles.hint}>{formatKwacha(amount)} moves from {walletName} into your Cash. Say what you spent it on so it’s tracked too.</Text>
                                                    {!notSpent && lines.map((l, i) => (
                                                        <View key={l.key} style={styles.useCard}>
                                                            <View style={styles.useTop}>
                                                                <Text style={styles.useLabel}>{lines.length > 1 ? `Spent on (${i + 1})` : 'Spent on'}</Text>
                                                                {lines.length > 1 && (
                                                                    <Pressable onPress={() => removeLine(l.key)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Remove this line"><X size={16} color={colors.textMuted} /></Pressable>
                                                                )}
                                                            </View>
                                                            <View style={styles.useAmountRow}>
                                                                <Text style={styles.useCurrency}>K</Text>
                                                                <TextInput
                                                                    style={styles.useAmount} value={l.amount} keyboardType="decimal-pad" selectTextOnFocus
                                                                    onChangeText={(v) => updateLine(l.key, { amount: v.replace(/[^0-9.,]/g, '') })}
                                                                    accessibilityLabel="Amount spent"
                                                                />
                                                            </View>
                                                            {accounts.isLoading ? <ActivityIndicator color={colors.blue} /> : (
                                                                <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.useChips}>
                                                                    {categories.map((a) => (
                                                                        <Pressable key={a.id} onPress={() => { hapticTick(); updateLine(l.key, { accountId: a.id }); }} style={[styles.chip, l.accountId === a.id && styles.chipOn]} accessibilityRole="radio" accessibilityState={{ selected: l.accountId === a.id }}>
                                                                            <Text style={[styles.chipText, l.accountId === a.id && styles.chipTextOn]} numberOfLines={1}>{a.name.replace(/^[^\p{L}\p{N}]+/u, '').trim() || a.name}</Text>
                                                                        </Pressable>
                                                                    ))}
                                                                </ScrollView>
                                                            )}
                                                            <TextInput
                                                                style={styles.nameInput} value={l.note} onChangeText={(v) => updateLine(l.key, { note: v })}
                                                                placeholder="Note (optional), e.g. vegetables at the market" placeholderTextColor={colors.textFaint} returnKeyType="done"
                                                            />
                                                        </View>
                                                    ))}
                                                    {!notSpent && (
                                                        <Text style={[styles.hint, leftInCash < -0.005 && { color: colors.danger }]}>
                                                            {leftInCash < -0.005 ? `That’s ${formatKwacha(-leftInCash)} more than you withdrew.`
                                                                : leftInCash > 0.005 ? `${formatKwacha(leftInCash)} stays in your Cash.` : 'All of it is accounted for.'}
                                                        </Text>
                                                    )}
                                                    <View style={styles.wrap}>
                                                        {!notSpent && leftInCash > 0.005 && (
                                                            <Pressable onPress={addLine} style={[styles.chip, styles.addChip]} accessibilityRole="button">
                                                                <Plus size={14} color={colors.blue} /><Text style={[styles.chipText, { color: colors.blue }]}>Add another</Text>
                                                            </Pressable>
                                                        )}
                                                        <Pressable onPress={() => { hapticTick(); setNotSpent((v) => !v); }} style={[styles.chip, notSpent && styles.chipOn]} accessibilityRole="checkbox" accessibilityState={{ checked: notSpent }}>
                                                            <Text style={[styles.chipText, notSpent && styles.chipTextOn]}>Not spent yet</Text>
                                                        </Pressable>
                                                    </View>
                                                    {notSpent && <Text style={styles.hint}>It all stays in your Cash. Record what you buy with it later as a cash expense.</Text>}
                                                </>
                                            ) : kind === 'TRANSFER' ? (
                                                ownWalletsQ.isLoading ? <ActivityIndicator color={colors.blue} /> : (
                                                    <View style={styles.wrap}>
                                                        {transferTargets.map((w) => (
                                                            <Pressable key={w.id} onPress={() => { hapticTick(); setTransferId(w.id); setCommitted(true); }} style={[styles.chip, transferId === w.id && styles.chipOn]} accessibilityRole="radio" accessibilityState={{ selected: transferId === w.id }}>
                                                                <Text style={[styles.chipText, transferId === w.id && styles.chipTextOn]} numberOfLines={1}>{w.name}</Text>
                                                            </Pressable>
                                                        ))}
                                                    </View>
                                                )
                                            ) : kindDef?.category ? (
                                                accounts.isLoading ? <ActivityIndicator color={colors.blue} /> : categories.length === 0 ? (
                                                    <Text style={styles.hint}>No accounts of this kind yet. It will go under a general one.</Text>
                                                ) : (
                                                    <View style={styles.wrap}>
                                                        {categories.map((a) => (
                                                            <Pressable key={a.id} onPress={() => pickAccount(a.id)} style={[styles.chip, accountId === a.id && styles.chipOn]} accessibilityRole="radio" accessibilityState={{ selected: accountId === a.id }}>
                                                                <Text style={[styles.chipText, accountId === a.id && styles.chipTextOn]} numberOfLines={1}>
                                                                    {a.name.replace(/^[^\p{L}\p{N}]+/u, '').trim() || a.name}{a.id === capture.suggested_account_id ? '  ·  suggested' : ''}
                                                                </Text>
                                                            </Pressable>
                                                        ))}
                                                    </View>
                                                )
                                            ) : (
                                                <>
                                                    <View style={styles.nameRow}>
                                                        <TextInput
                                                            style={styles.nameInput} value={who}
                                                            onChangeText={(v) => { setWho(v); setCommitted(false); }}
                                                            placeholder={ask.placeholder} placeholderTextColor={colors.textFaint}
                                                            autoCapitalize="words" returnKeyType="done" onSubmitEditing={() => commitName()}
                                                        />
                                                        {!!autoSave && (
                                                            <Pressable onPress={() => commitName()} disabled={!nameOk} hitSlop={6} accessibilityRole="button" accessibilityLabel="Save">
                                                                <AnimatedCheck checked={committed && nameOk} size={28} />
                                                            </Pressable>
                                                        )}
                                                    </View>
                                                    {!!accountName && who.trim().toLowerCase() !== accountName.toLowerCase() && (
                                                        <Pressable onPress={() => (autoSave ? commitName(accountName) : (setWho(accountName), hapticTick()))} style={styles.suggestion} accessibilityRole="button">
                                                            <Text style={styles.suggestionText} numberOfLines={1}>Use “{accountName}”</Text>
                                                        </Pressable>
                                                    )}
                                                </>
                                            )}
                                                                            {saving && layout !== 'page' && savingEl}
                                        </View>
                                    )}
                                </View>
                            );
                        })}
                    </View>
                </>
            )}
        </>
    );
    const buttons = infoOnly ? (
        <View style={styles.buttons}>
            <Pressable onPress={onStartCategorize} style={({ pressed }) => [styles.done, { flex: 1 }, pressed && { opacity: 0.85 }]}>
                <Text style={styles.doneText}>Categorize</Text>
            </Pressable>
        </View>
    ) : (
        <View style={layout === 'page' ? styles.pinned : styles.buttons}>
            {!!onSkip && !locked && (
                <Pressable onPress={onSkip} disabled={busy} style={({ pressed }) => [styles.skip, pressed && { opacity: 0.7 }]}>
                    <Text style={styles.skipText}>Skip</Text>
                </Pressable>
            )}
            <Pressable onPress={confirmNow} disabled={busy || !!missing || !!locked} style={({ pressed }) => [styles.done, { flex: 1 }, pressed && { opacity: 0.85 }, (busy || !!missing || !!locked) && { opacity: 0.45 }]}>
                {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.doneText}>{locked ? 'Saved' : missing ?? primaryLabel}</Text>}
            </Pressable>
        </View>
    );

    if (layout === 'page') {
        return (
            <View style={{ flex: 1 }}>
                <ScrollView ref={scroller} contentContainerStyle={styles.pageBody} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>{content}</ScrollView>
                <View style={[styles.footer, { paddingBottom: footerInset }]}>{saving && <View style={{ paddingBottom: 12 }}>{savingEl}</View>}{buttons}</View>
            </View>
        );
    }
    return (
        <ScrollView ref={scroller} contentContainerStyle={styles.cardBody} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {header}
            {content}
            {buttons}
        </ScrollView>
    );
}

const Row: React.FC<{ label: string; value: string }> = ({ label, value }) => (
    <View style={styles.row}>
        <Text style={styles.rowLabel}>{label}</Text>
        <Text style={styles.rowValue} numberOfLines={1}>{value}</Text>
    </View>
);

const styles = StyleSheet.create({
    cardBody: { paddingTop: 22, paddingBottom: 20, paddingHorizontal: 16, gap: 14 },
    // Full-page layout: the form scrolls, the buttons stay pinned under it.
    pageBody: { paddingTop: 8, paddingBottom: 24, paddingHorizontal: 20, gap: 14 },
    footer: { paddingHorizontal: 20, paddingTop: 12, backgroundColor: '#FFFFFF', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderStrong },
    pinned: { flexDirection: 'row', gap: 10 },
    kindCard: { borderRadius: 14, borderWidth: 1, borderColor: '#E6E8EC', backgroundColor: '#FFFFFF', overflow: 'hidden' },
    kindCardOn: { borderColor: '#000000' },
    kindHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 14 },
    kindLabel: { fontFamily: fonts.bodyMedium, fontSize: 15, color: colors.text },
    kindLabelOn: { fontFamily: fonts.bodyBold },
    ctx: { paddingHorizontal: 16, paddingBottom: 16, gap: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#E6E8EC', paddingTop: 12 },
    ctxTitle: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#585858' },
    nameRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    nameInput: { flex: 1, height: 44, borderRadius: 12, borderWidth: 1, borderColor: '#E6E8EC', paddingHorizontal: 14, fontFamily: fonts.body, fontSize: 14, color: colors.text, backgroundColor: '#FFFFFF' },
    suggestion: { alignSelf: 'flex-start', maxWidth: '100%', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10, backgroundColor: '#F2F4F5' },
    suggestionText: { fontFamily: fonts.bodyMedium, fontSize: 12, color: '#585858' },
    savingBar: { gap: 6, marginTop: 2 },
    savingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    savingText: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#16A34A' },
    undoBtn: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    undoText: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.blue },
    savingTrack: { height: 3, borderRadius: 2, backgroundColor: '#DCFCE7', overflow: 'hidden' },
    savingFill: { height: 3, borderRadius: 2, backgroundColor: '#16A34A' },
    savedCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 14, backgroundColor: '#F0FDF4', borderWidth: 1, borderColor: '#BBF7D0' },
    savedText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#166534' },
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
    useCard: { gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: '#E6E8EC', backgroundColor: '#FAFBFC' },
    useTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    useLabel: { fontFamily: fonts.bodyBold, fontSize: 11, color: '#585858' },
    useAmountRow: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 44, borderRadius: 12, borderWidth: 1, borderColor: '#E6E8EC', paddingHorizontal: 14, backgroundColor: '#FFFFFF' },
    useCurrency: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text },
    useAmount: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text, paddingVertical: 0 },
    useChips: { gap: 8, paddingRight: 8 },
    addChip: { flexDirection: 'row', alignItems: 'center', gap: 4 },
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
