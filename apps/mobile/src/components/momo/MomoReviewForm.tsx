import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { View, Text, Pressable, ScrollView, TextInput, ActivityIndicator, StyleSheet } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { CalendarDays, ArrowDownToLine, ArrowUpFromLine, ChevronDown, CheckCircle2, LayoutGrid, WalletCards } from 'lucide-react-native';
import { useQuery } from '@tanstack/react-query';
import { accountService, cashbookService, formatKwacha, MOMO_CAPTURE_KINDS } from 'core';
import type { MomoCapture, MomoCaptureKind, MomoSuggestion, MomoSuggestedAnswer } from 'core';
import { colors, fonts, radius } from '../../theme/tokens';
import { hapticTick } from '../../lib/haptics';
import { isCashWithdrawal } from '../../lib/cashWithdrawal';
import { AccountGlyph } from '../AccountGlyph';
import { OutlineWalletLogo } from '../home/OutlineWalletLogo';
import { CategorySheet, type TransferTarget } from './CategorySheet';
import { ReceiptAttach, useReceipt } from './Receipt';
import { ASK_NAME, KIND_EMOJI, NOTHING_PICKED, cashMissing, friendlyDay, plainName, toNumber, type FormKind, type Picked, type ReviewDraft } from './reviewDraft';

const PROVIDER_LABEL: Record<MomoCapture['provider'], string> = { MTN: 'MTN MoMo', AIRTEL: 'Airtel Money', ZAMTEL: 'Zamtel Kwacha', OTHER: 'Bank or mobile money' };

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
    /** Held for someone else and paid on: neither income nor spending. */
    passThrough?: boolean;
    /** What that cash was used for; each is booked as a cash expense. Empty = not spent yet, it stays in Cash. */
    cashUses?: CashUse[];
    /** What the person typed about it, on its own (`description` already has it for captured messages). */
    note?: string | null;
}

/** One thing the withdrawn cash was spent on. */
export interface CashUse { amount: number; accountId: string | null; label?: string | null; note?: string | null }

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

/** What a name means for the booking: the loan choices tag a debt with that person; the rest read as the entry's description. */
const describeWho = (kind: Picked['kind'], who: string): string | null =>
    ({ SALARY: `Salary from ${who}`, GIFT: `Gift from ${who}`, SAVINGS: `Savings: ${who}`, INVESTMENT: `Investment: ${who}` } as Partial<Record<string, string>>)[kind ?? ''] ?? null;

/** The review choice that books a suggested loan. Suggestions with no matching choice here are not shown. */
const LOAN_KIND: Record<string, MomoCaptureKind> = { LOAN_RECEIVED: 'LOAN_RECEIVED', REPAID: 'LOAN_REPAID', LOAN_GIVEN: 'LOAN_GIVEN', REPAYMENT_RECEIVED: 'REPAYMENT_RECEIVED' };

/**
 * Accounts the server files under a choice of their own (Salary, Gift, Savings, Investment). Sent as "Other income" or
 * "Expense" they would be swapped for another account, so for these the account goes on its own.
 */
const OWN_KIND = { IN: /salar|wage|payroll|gift|allowance/i, OUT: /saving|invest/i };
/** How many of the ranked accounts are listed under "Most likely". */
const LIKELY = 5;

/**
 * One transaction to confirm. A card says when it happened, which way the money went and through which account, with the
 * details from the message under it. Below that, one card holds the category: MoneyWise's suggestion, already filled in and
 * marked as such, or an invitation to choose. Pressing it opens the pop-up (CategorySheet) that asks for the type and then
 * the account. Then a note, if they want one. Nothing is booked until the main button is pressed.
 *
 * Shared by the one-off popup (`layout="card"`: everything scrolls together, the buttons at the end) and the full-page
 * confirm screen (`layout="page"`: the buttons stay pinned at the bottom). Render it with `key={capture.id}`: a new
 * capture starts clean, or from its `draft` when the page kept one.
 */
export function MomoReviewForm({ capture, busy, onConfirm, onSkip, primaryLabel, layout, header, footerInset = 0, locked, savedAs, infoOnly, onStartCategorize, suggestion: given, draft: kept, onDraft }: {
    capture: MomoCapture;
    /** What MoneyWise thinks it is, when it was fetched apart from the capture. */
    suggestion?: MomoSuggestion | null;
    busy: boolean;
    onConfirm: (choice: MomoReviewChoice) => void;
    /** Shows a Skip button beside the main one. */
    onSkip?: () => void;
    /** The main button's text once it can be saved: 'Done' or 'Next'. */
    primaryLabel: string;
    layout: 'card' | 'page';
    /** Drawn above the details, inside the scrolling area (the popup's title and close button). */
    header?: ReactNode;
    /** Extra space under the pinned buttons, for the home-indicator area. */
    footerInset?: number;
    /** Already confirmed: everything stays readable, nothing can be changed. */
    locked?: boolean;
    /** Show just what the message says, with one button to start categorizing (the popup opened from a list row). */
    infoOnly?: boolean;
    onStartCategorize?: () => void;
    savedAs?: string;
    /** What was chosen here before, and where to keep what is chosen now. */
    draft?: ReviewDraft;
    onDraft?: (d: ReviewDraft) => void;
}) {
    const isIn = capture.direction === 'IN';
    const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => accountService.getAll() });
    const amount = Number(capture.amount) || 0;
    // Cash taken out at an agent or ATM went into their own cash: offered first, and already picked, since the message says so.
    const withdrawal = isCashWithdrawal(capture);
    const kinds: FormKind[] = [
        ...(withdrawal ? [{ key: 'CASH' as const, label: 'Cash withdrawal (into my Cash)', direction: 'OUT' as const }] : []),
        // Money in mirrors money out: one "Income" type holding every income account (salary and gifts among them).
        ...MOMO_CAPTURE_KINDS.filter((k) => k.direction === (isIn ? 'IN' : 'OUT') && k.key !== 'SALARY' && k.key !== 'GIFT')
            .map((k) => (k.key === 'OTHER_INCOME' ? { ...k, label: 'Income' } : k))
            .sort((a, b) => Number(b.key === 'OTHER_INCOME') - Number(a.key === 'OTHER_INCOME')),
        { key: 'TRANSFER', label: isIn ? 'Transfer from my account' : 'Transfer to my account', direction: isIn ? 'IN' : 'OUT' },
        {
            key: 'PASS', direction: isIn ? 'IN' : 'OUT', label: isIn ? 'Holding it for someone' : 'Handing on money I held',
            hint: isIn ? 'Not your income. It’s theirs until you pass it on.' : 'Not your spending. This was money that belonged to someone else.',
        },
    ];
    const [draft, setDraft] = useState<ReviewDraft>(kept ?? { ...NOTHING_PICKED, kind: withdrawal ? 'CASH' : null, note: '', walletId: null });
    const patch = (p: Partial<ReviewDraft>) => setDraft((d) => ({ ...d, ...p }));
    const [sheet, setSheet] = useState(false);
    const keep = useRef(onDraft);
    keep.current = onDraft;
    useEffect(() => { keep.current?.(draft); }, [draft]);
    const { kind, accountId, transferId, walletId } = draft;
    const who = draft.who.trim();
    const kindDef = kinds.find((k) => k.key === kind);

    // A message the app couldn't place asks which of the person's accounts it went through.
    const needsWallet = capture.provider === 'OTHER' && !capture.external_wallet_id;
    const walletsQ = useQuery({ queryKey: ['external-wallets'], queryFn: () => cashbookService.getExternalWallets() });
    const wallets: TransferTarget[] = Array.isArray(walletsQ.data) ? walletsQ.data : ((walletsQ.data as any)?.data ?? []);
    const bookedWallet = wallets.find((w) => w.id === (walletId ?? capture.external_wallet_id));
    const walletName = bookedWallet?.name ?? PROVIDER_LABEL[capture.provider];
    const heldQ = useQuery({ queryKey: ['held-money'], queryFn: () => cashbookService.heldMoney(), enabled: sheet, staleTime: 0, retry: false });
    // The other accounts money can have moved between: MoneyWise wallets and the person's own accounts.
    const ownWalletsQ = useQuery({ queryKey: ['wallets-payment-flow'], queryFn: async () => (await cashbookService.getWallets() as any[]).map((w) => ({ id: String(w.id), name: String(w.name), balance: Number(w.balance) || 0, isMain: !!w.is_main })), enabled: sheet || kind === 'TRANSFER' });
    const thisAccountId = walletId ?? capture.external_wallet_id ?? capture.wallet_id ?? null;
    const targets: TransferTarget[] = [...(ownWalletsQ.data ?? []), ...wallets].filter((w) => w.id !== thisAccountId && w.name !== walletName);

    const accountNumber = numberFromMessage(capture.counterparty, capture.raw_text);
    const accountName = (capture.counterparty || '').replace(/\+?\d[\d ]{5,}/g, '').replace(/\s+/g, ' ').trim() || null;

    // ---- what MoneyWise thinks it is: only answers this screen can book, and never for cash taken out (already known).
    const suggestion = given ?? capture.suggestion ?? null;
    const type = isIn ? 'INCOME' : 'EXPENSE';
    const chart = useMemo(() => (accounts.data ?? []).filter((a) => a.is_active && a.type === type), [accounts.data, type]);
    const usable = (a: MomoSuggestedAnswer) => a.kind === 'PASS_THROUGH' || (a.kind === 'TRANSFER' && !!a.walletId && a.walletId !== thisAccountId)
        || (a.kind === 'LOAN' && !!LOAN_KIND[a.debtTag ?? '']) || (a.kind === 'ACCOUNT' && a.accountType === type && (!accounts.data || chart.some((c) => c.id === a.accountId)));
    // Without the newer suggestions, the category last used with this contact is the suggestion.
    const usual = suggestion ? undefined : chart.find((a) => a.id === capture.suggested_account_id);
    const best: Picked | null = (() => {
        if (withdrawal) return null;
        const category = isIn ? 'OTHER_INCOME' as const : 'EXPENSE' as const;
        const b = suggestion?.best;
        if (!b) return usual ? { ...NOTHING_PICKED, kind: category, accountId: usual.id, label: usual.name, auto: true } : null;
        if (!usable(b)) return null;
        const base = { ...NOTHING_PICKED, label: b.label, auto: true };
        if (b.kind === 'PASS_THROUGH') return { ...base, kind: 'PASS', who: accountName ?? '' };
        if (b.kind === 'TRANSFER') return { ...base, kind: 'TRANSFER', transferId: b.walletId };
        if (b.kind === 'LOAN') return { ...base, kind: LOAN_KIND[b.debtTag ?? ''], who: accountName ?? '' };
        return { ...base, kind: category, accountId: b.accountId };
    })();
    // Filled in when it is known (it can arrive after the page has), and only while nothing has been chosen.
    const bestKey = best ? `${best.kind}|${best.accountId}|${best.transferId}` : '';
    useEffect(() => {
        if (!best || locked || infoOnly || sheet) return;
        setDraft((d) => (d.kind ? d : { ...d, ...best }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [bestKey, locked, infoOnly, sheet]);

    // A receipt is better evidence than history: the category it points to replaces a suggestion (never their own choice).
    const receipt = useReceipt(capture.id);
    const fromReceipt = chart.find((a) => a.id === receipt.data?.suggestedAccountId);
    useEffect(() => {
        if (!fromReceipt || withdrawal || locked || infoOnly) return;
        setDraft((d) => (d.kind && !d.auto ? d : { ...d, ...NOTHING_PICKED, kind: isIn ? 'OTHER_INCOME' : 'EXPENSE', accountId: fromReceipt.id, label: fromReceipt.name, auto: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fromReceipt?.id, locked, infoOnly]);

    // The accounts to choose from, most likely first: what it may be, then the person's most used, then the rest.
    const likelyIds = [
        ...[suggestion?.best, ...(suggestion?.options ?? [])].map((a) => (a?.kind === 'ACCOUNT' ? a.accountId : null)),
        capture.suggested_account_id ?? null, ...(capture.ranked_account_ids ?? []),
    ].filter((id, i, all): id is string => !!id && all.indexOf(id) === i && chart.some((a) => a.id === id));
    const rank = new Map(likelyIds.map((id, i) => [id, i]));
    const categories = [...chart].sort((x, y) => (rank.get(x.id) ?? 1e6) - (rank.get(y.id) ?? 1e6) || plainName(x.name).localeCompare(plainName(y.name)));

    const missing = needsWallet && !walletId ? 'Which account was this?'
        : !kind ? 'Choose a category'
            : kind === 'PASS' ? (who.length < 2 ? 'Add a name' : null)
                : kind === 'CASH' ? cashMissing(draft, amount, chart.length > 0)
                    : kind === 'TRANSFER' ? (transferId ? null : 'Choose the account')
                        : kindDef?.category ? (accounts.data && chart.length > 0 && !accountId ? 'Choose the account' : null)
                            : who.length < 2 ? 'Add a name' : null;

    const account = (accounts.data ?? []).find((a) => a.id === accountId);
    const choice = (): MomoReviewChoice => {
        const note = draft.note.replace(/\s+/g, ' ').trim();
        const named = kindDef && !kindDef.category && !kindDef.loan ? describeWho(kind, who) : null;
        const contact = capture.counterparty ? `${kind === 'CASH' ? 'Cash withdrawal from' : isIn ? 'Received from' : 'Paid to'} ${capture.counterparty}` : null;
        const alone = !!kindDef?.category && !!account && OWN_KIND[isIn ? 'IN' : 'OUT'].test(account.name);
        // Held money says who it is for in its wording: that is where the list of people is read back from.
        const clean = (s: string) => s.replace(/[·()|]/g, ' ').replace(/\s+/g, ' ').trim();
        const purpose = clean(draft.purpose);
        const held = kind === 'PASS' ? `Held for ${clean(who)}${purpose ? ` (${purpose})` : ''}` : null;
        return {
            kind: kind === 'TRANSFER' || kind === 'CASH' || kind === 'PASS' || alone ? null : kind,
            passThrough: kind === 'PASS',
            transferWalletId: kind === 'TRANSFER' ? transferId : null,
            cashWithdrawal: kind === 'CASH',
            cashUses: kind === 'CASH' && !draft.notSpent ? draft.lines.map((l) => {
                const a = (accounts.data ?? []).find((x) => x.id === l.accountId);
                return { amount: toNumber(l.amount), accountId: l.accountId, note: l.note.trim() || null, label: a ? plainName(a.name) : null };
            }) : undefined,
            accountId: kindDef?.category ? accountId : null,
            // The note is added to who it was with, not put in its place.
            description: held ? [held, note || contact].filter(Boolean).join(' · ').slice(0, 300) : note ? [named ?? contact, note].filter(Boolean).join(' · ').slice(0, 300) : named,
            counterpartyName: kindDef?.loan || held ? who : undefined,
            walletId: needsWallet ? walletId : undefined,
            note: note || null,
        };
    };

    const openSheet = () => { if (locked) return; hapticTick(); setSheet(true); };
    const main = () => {
        if (locked || busy) return;
        if (missing) { openSheet(); return; }
        onConfirm(choice());
    };

    // ---- the category card: what it is, and under it what kind of money that makes it.
    const target = targets.find((t) => t.id === transferId);
    const typeName = isIn ? 'Income' : 'Expense';
    const label = draft.label ? plainName(draft.label) : null;
    const chosen: { title: string; sub: string } | null = !kind ? null
        : kind === 'PASS' ? { title: kindDef?.label ?? '', sub: who ? `${isIn ? 'From' : 'For'} ${who}${draft.purpose.trim() ? ` · ${draft.purpose.trim()}` : ''}` : 'Add a name' }
            : kind === 'TRANSFER' ? { title: target?.name ?? label ?? 'Transfer', sub: isIn ? 'Transfer from my account' : 'Transfer to my account' }
                : kind === 'CASH' ? {
                    title: 'Cash withdrawal',
                    sub: draft.notSpent ? 'Not spent yet, stays in Cash' : draft.lines.map((l) => (accounts.data ?? []).find((a) => a.id === l.accountId)?.name).filter((n): n is string => !!n).map(plainName).join(', ') || 'Say what it was for',
                }
                    : kindDef?.category ? { title: account ? plainName(account.name) : label ?? kindDef.label, sub: typeName }
                        : { title: kindDef?.label ?? '', sub: kindDef?.loan ? (who ? `${isIn ? 'From' : 'To'} ${who}` : 'Add a name') : who ? `${typeName} · ${who}` : ASK_NAME[kind]?.title ?? typeName };

    const scroller = useRef<ScrollView>(null);
    const showNote = () => setTimeout(() => scroller.current?.scrollToEnd({ animated: true }), 250); // once the keyboard is up

    const card = (
        <View style={styles.card}>
            <View style={styles.cardTop}>
                <View style={[styles.col, { justifyContent: 'flex-start' }]}>
                    <CalendarDays size={18} color="#3A3A3A" strokeWidth={1.6} />
                    <Text style={styles.colText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{friendlyDay(capture.occurred_at)}</Text>
                </View>
                <View style={styles.col}>
                    {isIn ? <ArrowDownToLine size={19} color={colors.blue} /> : <ArrowUpFromLine size={19} color={colors.danger} />}
                    <Text style={styles.colText} numberOfLines={1}>{isIn ? 'Inflow' : 'Outflow'}</Text>
                </View>
                <View style={[styles.col, { justifyContent: 'flex-end' }]}>
                    {!(needsWallet && !walletId) && <OutlineWalletLogo name={walletName} providerType={bookedWallet?.provider_type ?? 'MOBILE_MONEY'} providerName={bookedWallet?.provider_name ?? walletName} size={22} />}
                    <Text style={styles.colText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{needsWallet && !walletId ? 'Which account?' : walletName}</Text>
                </View>
            </View>
            <View style={styles.details}>
                <View style={styles.detailsHeadRow}>
                    <WalletCards size={12} color="#3A3A3A" />
                    <Text style={styles.detailsHead}>Txn Details</Text>
                </View>
                <Row label="Payment Method" value={needsWallet && !walletId ? PROVIDER_LABEL[capture.provider] : walletName} />
                {!!accountNumber && <Row label="Account Number" value={accountNumber} />}
                {!!accountName && <Row label="Account Name" value={accountName} />}
                <Row label="Txn Date & Time" value={dateTime(capture.occurred_at)} />
                <Row label="Amount" value={formatKwacha(amount)} />
            </View>
        </View>
    );

    const content = (
        <>
            {card}

            {needsWallet && !infoOnly && !locked && (
                <View style={{ gap: 10 }}>
                    <Text style={styles.section}>Which account was this?</Text>
                    <View style={styles.wrap}>
                        {walletsQ.isLoading && <ActivityIndicator color={colors.blue} />}
                        {wallets.map((w) => (
                            <Pressable key={w.id} onPress={() => { hapticTick(); patch({ walletId: walletId === w.id ? null : w.id }); }} style={[styles.chip, walletId === w.id && styles.chipOn]} accessibilityRole="radio" accessibilityState={{ selected: walletId === w.id }}>
                                <Text style={[styles.chipText, walletId === w.id && styles.chipTextOn]} numberOfLines={1}>{w.name}</Text>
                            </Pressable>
                        ))}
                    </View>
                </View>
            )}

            {!infoOnly && (
                <>
                    <View style={{ gap: 12 }}>
                        <Text style={styles.section} accessibilityRole="header">{locked ? 'Category' : 'Categorise this transaction'}</Text>

                        <Pressable onPress={openSheet} disabled={locked} style={({ pressed }) => [styles.pick, pressed && { opacity: 0.85 }]} accessibilityRole="button"
                            accessibilityLabel={chosen ? `${chosen.title}, ${chosen.sub}${draft.auto ? '. Auto-suggested' : ''}${locked ? '. Saved' : '. Change'}` : savedAs ?? 'Choose a category'}>
                            <View style={styles.pickRow}>
                                <View style={styles.iconBox}>
                                    {!kind ? (locked ? <CheckCircle2 size={22} color="#16A34A" /> : <LayoutGrid size={20} color={colors.textFaint} />)
                                        : kind === 'TRANSFER' && target ? <OutlineWalletLogo name={target.name} providerType={target.provider_type} providerName={target.provider_name} size={28} />
                                            : kindDef?.category && (account || label) ? <AccountGlyph name={account?.name ?? draft.label ?? ''} type={type} size={24} />
                                                : <Text style={{ fontSize: 24 }}>{KIND_EMOJI[kind]}</Text>}
                                </View>
                                <View style={{ flex: 1, gap: 2 }}>
                                    <Text style={styles.pickTitle} numberOfLines={2}>{chosen?.title ?? (locked ? savedAs ?? 'Saved' : 'Choose a category')}</Text>
                                    {(!!chosen || !locked) && <Text style={styles.pickSub} numberOfLines={1}>{chosen?.sub ?? `${typeName}, loan, transfer and more`}</Text>}
                                </View>
                                {!locked && (
                                    <View style={styles.change}>
                                        <Text style={styles.changeText}>{chosen ? 'Change' : 'Select'}</Text>
                                        <ChevronDown size={16} color="#1E293B" />
                                    </View>
                                )}
                            </View>
                            {(locked || (draft.auto && !!chosen)) && (
                                <View style={styles.pickFoot}>
                                    {locked ? <CheckCircle2 size={16} color="#16A34A" /> : <SparkleMark />}
                                    <Text style={styles.pickFootText}>{locked ? 'Saved' : fromReceipt?.id === accountId ? 'Suggested from your receipt' : 'This transaction was Auto-suggested'}</Text>
                                </View>
                            )}
                        </Pressable>
                    </View>

                    {/* The note and the receipt sit together. */}
                    <View style={{ gap: 12 }}>
                    {(!locked || !!draft.note.trim()) && (
                        <View style={{ gap: 8 }}>
                            <Text style={styles.noteLabel}>{locked ? 'Your note' : 'Add a Note to the transaction (Optional)'}</Text>
                            <TextInput
                                style={styles.note} value={draft.note} onChangeText={(note) => patch({ note })} editable={!locked} multiline maxLength={200}
                                placeholder={isIn ? 'Payment for the chairs I sold...' : 'I bought food from shoprite...'} placeholderTextColor={colors.textFaint}
                                onFocus={showNote} accessibilityLabel="Note about this transaction"
                            />
                        </View>
                    )}
                    <ReceiptAttach targetId={capture.id} amount={amount} />
                    </View>

                    <CategorySheet
                        people={Array.isArray(heldQ.data) ? heldQ.data : []}
                        visible={sheet} kinds={kinds} value={draft} amount={amount} isIn={isIn} walletName={walletName} messageName={accountName}
                        accounts={categories} likely={Math.min(LIKELY, likelyIds.length)} accountsLoading={accounts.isLoading}
                        targets={targets} targetsLoading={ownWalletsQ.isLoading}
                        onPick={patch} onClose={() => setSheet(false)}
                    />
                </>
            )}
        </>
    );
    // Something still to choose: the button opens the pop-up for it. Only the account question is answered on the page itself.
    const off = busy || !!locked || (needsWallet && !walletId);
    const buttons = infoOnly ? (
        <View style={styles.buttons}>
            <Pressable onPress={onStartCategorize} style={({ pressed }) => [styles.done, pressed && { opacity: 0.85 }]}><Text style={styles.doneText}>Categorize</Text></Pressable>
        </View>
    ) : (
        <View style={styles.buttons}>
            {!!onSkip && !locked && (
                <Pressable onPress={onSkip} disabled={busy} style={({ pressed }) => [styles.skip, pressed && { opacity: 0.7 }]} accessibilityRole="button"><Text style={styles.skipText}>Skip</Text></Pressable>
            )}
            <Pressable onPress={main} disabled={off} style={({ pressed }) => [styles.done, pressed && { opacity: 0.85 }, off && { opacity: 0.45 }]} accessibilityRole="button">
                {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.doneText}>{locked ? 'Saved' : missing ?? primaryLabel}</Text>}
            </Pressable>
        </View>
    );

    if (layout === 'page') {
        return (
            <View style={{ flex: 1 }}>
                <ScrollView ref={scroller} contentContainerStyle={styles.pageBody} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}>{content}</ScrollView>
                <View style={[styles.footer, { paddingBottom: footerInset }]}>{buttons}</View>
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

/** The four-point star that marks something MoneyWise suggested. */
const SparkleMark = () => (
    <Svg width={16} height={16} viewBox="0 0 16 16" fill="none">
        <Defs><LinearGradient id="sparkleMark" x1="0" y1="0" x2="1" y2="1"><Stop offset="0" stopColor="#006AFF" /><Stop offset="1" stopColor="#C04BF2" /></LinearGradient></Defs>
        <Path d="M7 2.6Q8 .6 9 2.6C10 5 11 6 13.4 7Q15.4 8 13.4 9C11 10 10 11 9 13.4Q8 15.4 7 13.4C6 11 5 10 2.6 9Q.6 8 2.6 7C5 6 6 5 7 2.6Z" stroke="url(#sparkleMark)" strokeWidth={1.2} strokeLinejoin="round" />
    </Svg>
);

const styles = StyleSheet.create({
    cardBody: { paddingTop: 22, paddingBottom: 20, paddingHorizontal: 16, gap: 22 },
    // Full-page layout: the form scrolls, the buttons stay pinned under it.
    pageBody: { paddingTop: 10, paddingBottom: 24, paddingHorizontal: 22, gap: 30 },
    footer: { paddingHorizontal: 22, paddingTop: 12, backgroundColor: '#FFFFFF' },
    card: { borderRadius: 12, borderWidth: 1, borderColor: '#E5E5E5', backgroundColor: '#FFFFFF', overflow: 'hidden' },
    cardTop: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 15 },
    // As wide as what is in it: a long date or account name takes the room the short ones leave.
    col: { flexGrow: 1, flexShrink: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
    colText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#000000', flexShrink: 1 },
    details: { backgroundColor: '#F9FAFB', borderTopWidth: 1, borderTopColor: '#E5E5E5', paddingHorizontal: 18, paddingTop: 13, paddingBottom: 16, gap: 7 },
    detailsHeadRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    detailsHead: { fontFamily: fonts.bodyBold, fontSize: 11, color: '#3A3A3A' },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 20 },
    rowLabel: { fontFamily: fonts.body, fontSize: 11, color: '#52525B', flexShrink: 0 },
    rowValue: { fontFamily: fonts.bodyBold, fontSize: 11, color: '#52525B', flex: 1, textAlign: 'right' },
    section: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#1E293B' },
    pick: {
        borderRadius: 16, borderWidth: 1, borderColor: '#E4E4E7', backgroundColor: '#FFFFFF', paddingHorizontal: 14, paddingVertical: 14, gap: 12,
        shadowColor: '#000000', shadowOpacity: 0.1, shadowRadius: 4, shadowOffset: { width: 0, height: 4 }, elevation: 3,
    },
    pickRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    iconBox: { width: 48, height: 48, borderRadius: 12, borderWidth: 1, borderColor: '#F1F1F3', backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
    pickTitle: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#000000' },
    pickSub: { fontFamily: fonts.body, fontSize: 12, color: '#52525B' },
    change: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    changeText: { fontFamily: fonts.body, fontSize: 13, color: colors.blue },
    pickFoot: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: 1, borderTopColor: '#F1F1F3', paddingTop: 11 },
    pickFootText: { fontFamily: fonts.body, fontSize: 12, color: '#52525B' },
    noteLabel: { fontFamily: fonts.body, fontSize: 14, color: '#737373' },
    note: { minHeight: 88, borderRadius: 12, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#FFFFFF', paddingHorizontal: 14, paddingTop: 12, paddingBottom: 12, fontFamily: fonts.body, fontSize: 14, lineHeight: 20, color: colors.text, textAlignVertical: 'top' },
    wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 12, backgroundColor: '#F2F4F5', borderWidth: 1, borderColor: '#F2F4F5' },
    chipOn: { backgroundColor: '#F6FAFF', borderColor: colors.blue },
    chipText: { fontFamily: fonts.body, fontSize: 12, color: '#585858' },
    chipTextOn: { fontFamily: fonts.bodyBold, color: '#00409A' },
    buttons: { flexDirection: 'row', gap: 10 },
    done: { flex: 1, height: 51, borderRadius: radius.pill, backgroundColor: '#0047B3', alignItems: 'center', justifyContent: 'center' },
    doneText: { fontFamily: fonts.bodyBold, fontSize: 16, color: '#FFFFFF' },
    skip: { height: 51, paddingHorizontal: 22, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
    skipText: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.textMuted },
});
