import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, ActivityIndicator, KeyboardAvoidingView, Alert, StyleSheet } from 'react-native';
import Animated, { useSharedValue, useReducedMotion, FadeInDown, FadeOutUp } from 'react-native-reanimated';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, CheckCircle2 } from 'lucide-react-native';
import { momoCaptureService, engagementService, cashbookService, accountService, apiJson, MOMO_CAPTURE_KINDS } from 'core';
import type { CashbookEntry } from 'core';
import { isUnclassified } from '../src/hooks/useUnclassified';
import type { Boards } from '../src/components/momo/RewardLeaderboard';
import { useAuth } from '../src/context/AuthContext';
import type { MomoCapture, ActivityResult, ProgressView, Account } from 'core';
import { MomoReviewForm, type MomoReviewChoice } from '../src/components/momo/MomoReviewForm';
import { ConfirmReward, POINTS_PER_ACTION } from '../src/components/momo/ConfirmReward';
import { colors, fonts, radius } from '../src/theme/tokens';
import { MOMO_CAPTURES_KEY } from '../src/lib/momoCapture';
import { bookCapture, bookEntryAsCash } from '../src/lib/cashWithdrawal';
import { PROGRESS_QUERY_KEY, STREAK_QUERY_KEY } from '../src/engagement/CelebrationHost';
import { useGoBack } from '../src/hooks/useGoBack';
import { hapticTick, hapticSuccess } from '../src/lib/haptics';
import { pushIn, pushOut } from '../src/lib/pagePush';
import { useFinishToGrow } from '../src/lib/goToGrow';

const SWIPE_DISTANCE = 60;
const SWIPE_VELOCITY = 600;
const SETTLE_MS = 20000; // how long the reward's figures wait for bookings that are still going through

interface Done { direction: 'IN' | 'OUT'; amount: number; who: string | null; accountName: string | null; label: string }

/**
 * Confirm the waiting transactions one after another, as a page of its own (it used to be a popup over the Captured
 * transactions list). Opened by "Get Started" on an account's Categorize card (`?wallet=` limits it to that account), the
 * Home to-do and the daily "to confirm" push.
 *
 * The topmost bar names the page and has the back button, like Schedules. Between transactions you tap the arrows or
 * swipe the page left (next) and right (previous). Ticking a choice saves it (see MomoReviewForm), and each save gives a
 * little "+10" straight away. Confirming books the current one and moves on to the next one still waiting; the ones already
 * confirmed stay in the row, locked, so you can swipe back and see them. A snapshot of the waiting list is taken when the
 * page opens, so booking one (which refreshes the list) never shifts what comes next.
 *
 * When none are left it shows what you earned (ConfirmReward): discipline points, the streak, the badge you are closest
 * to, and what MoneyWise learned. The numbers come from the progress system, read before you start and again at the end.
 */
export default function MomoConfirmScreen() {
    const qc = useQueryClient();
    const insets = useSafeAreaInsets();
    const goBack = useGoBack('/(tabs)/wallet');
    const finishToGrow = useFinishToGrow();
    const reduced = useReducedMotion();
    const dirSV = useSharedValue(1);
    const { wallet, source } = useLocalSearchParams<{ wallet?: string; source?: string }>();
    const { organizationId } = useAuth();
    // `source=entries`: the booked transactions with no category yet (the Wallets tab), not captured messages.
    const entriesMode = source === 'entries';

    // A list cached from earlier may hold ones already confirmed elsewhere (the prompt's Record button): wait for a fresh one.
    const list = useQuery({
        queryKey: entriesMode ? ['cashbook-entries', 'to-categorize', organizationId] : [...MOMO_CAPTURES_KEY, 'PENDING'],
        queryFn: async (): Promise<MomoCapture[]> => {
            if (!entriesMode) return momoCaptureService.list('PENDING');
            const ov = await cashbookService.getOverview();
            return ((ov.entries ?? []) as CashbookEntry[]).filter(isUnclassified).map((e) => {
                const inflow = (e.debit ?? 0) > 0;
                const w = e.account_type === 'MONEYWISE_WALLET' ? String((e as any).wallet_id ?? '') : String(e.account_type ?? '');
                const text = e.description || (inflow ? 'Money received' : 'Money sent');
                return {
                    id: String(e.id), source: 'SMS', provider: 'OTHER', sender: null, raw_text: text, direction: inflow ? 'IN' : 'OUT',
                    amount: inflow ? e.debit : e.credit, fee: null, balance_after: e.balance_after ?? null, counterparty: text.replace(/^(MoneyWise Pay from|From|To)\s+/i, ''),
                    provider_reference: null, occurred_at: e.date, status: 'PENDING', cashbook_entry_id: String(e.id), matched_entry_id: null,
                    external_wallet_id: w || 'entry', wallet_id: w,
                } as unknown as MomoCapture;
            });
        },
        staleTime: 0,
        refetchOnMount: 'always',
    });
    const [items, setItems] = useState<MomoCapture[] | null>(null);
    useEffect(() => {
        if (items === null && list.data && !list.isFetching) setItems(wallet ? list.data.filter((c) => c.wallet_id === wallet) : list.data);
    }, [items, list.data, list.isFetching, wallet]);

    const [pos, setPos] = useState(0);
    const [moved, setMoved] = useState(false);
    const [booked, setBooked] = useState<string[]>([]);
    const [savedAs, setSavedAs] = useState<Record<string, string>>({});
    const [phase, setPhase] = useState<'work' | 'reward'>('work');
    // The bookings are through, so what they changed (categories, leaderboard) can be read.
    const [settled, setSettled] = useState(false);
    const alive = useRef(true);
    useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
    const total = items?.length ?? 0;
    const current = items?.[pos] ?? null;
    const isBooked = (id: string) => booked.includes(id);
    const waiting = items ? items.filter((c) => !isBooked(c.id)).length : 0;

    // ---- the progress system's side: what you had before, what the actions returned, what you have after.
    const [before, setBefore] = useState<ProgressView | null>(null);
    const [after, setAfter] = useState<ProgressView | null>(null);
    const [results, setResults] = useState<ActivityResult[]>([]);
    useEffect(() => { engagementService.progress().then(setBefore).catch(() => undefined); }, []);
    const [beforeBoards, setBeforeBoards] = useState<Boards | null>(null);
    useEffect(() => {
        Promise.all([engagementService.leaderboard('friends'), engagementService.leaderboard('everyone')])
            .then(([friends, everyone]) => setBeforeBoards({ friends, everyone })).catch(() => undefined);
    }, []);

    // ---- bookings run in the background; these track which went through and are still going.
    const ok = useRef<Map<string, Done>>(new Map());
    const inFlight = useRef<Set<Promise<unknown>>>(new Set());
    const [bump, setBump] = useState(0);
    useEffect(() => {
        if (!bump) return;
        const t = setTimeout(() => setBump(0), 1100);
        return () => clearTimeout(t);
    }, [bump]);

    const kindLabel = (k: string | null | undefined) => MOMO_CAPTURE_KINDS.find((x) => x.key === k)?.label ?? 'Saved';

    const goTo = (to: number) => {
        if (!items || to < 0 || to >= items.length || to === pos) return;
        hapticTick();
        dirSV.value = to > pos ? 1 : -1;
        setMoved(true);
        setPos(to);
    };

    /** The nearest one still waiting after `from`, else the nearest before it; -1 when none is. */
    const nextWaiting = (from: number, done: string[]) => {
        if (!items) return -1;
        for (let i = from + 1; i < items.length; i++) if (!done.includes(items[i].id)) return i;
        for (let i = 0; i < from; i++) if (!done.includes(items[i].id)) return i;
        return -1;
    };

    /**
     * Everything is done (or the last one was skipped): show the reward at once. The points are known here (10 for each one),
     * so nothing is waited for; the figures that depend on the bookings fill in behind it.
     */
    const finish = async () => {
        if (phase !== 'work') return;
        if (booked.length === 0 && ok.current.size === 0) { goBack(); return; }
        setPhase('reward');
        await Promise.race([Promise.allSettled([...inFlight.current]), new Promise((r) => setTimeout(r, SETTLE_MS))]);
        void qc.invalidateQueries({ queryKey: PROGRESS_QUERY_KEY });
        void qc.invalidateQueries({ queryKey: STREAK_QUERY_KEY });
        if (!alive.current) return;
        if (ok.current.size === 0) { goBack(); return; }
        setSettled(true);
        try { setAfter(await engagementService.progress()); } catch { /* the reward works without it */ }
    };

    /** A booked transaction with no category: give it one (or tag it as a loan), instead of booking a captured message. */
    const bookEntry = async (id: string, direction: 'IN' | 'OUT', choice: MomoReviewChoice, occurredAt: string) => {
        // Cash taken out: it moved into their Cash account, then what the cash was for is booked from Cash.
        if (choice.cashWithdrawal) { await bookEntryAsCash(id, occurredAt, choice); return; }
        const k = MOMO_CAPTURE_KINDS.find((x) => x.key === choice.kind);
        if (k?.loan) {
            const tag = choice.kind === 'LOAN_REPAID' ? 'REPAID' : choice.kind;
            await apiJson('/debts/tag', { method: 'POST', body: JSON.stringify({ entryId: id, tag, counterpartyName: choice.counterpartyName }) });
            return;
        }
        if (choice.transferWalletId) {
            await cashbookService.markTransfer(id, choice.transferWalletId);
            return;
        }
        let accountId = choice.accountId ?? null;
        if (!accountId) {
            // Salary, Gift, Savings, Investment: the person's own account of that name.
            const all = qc.getQueryData<Account[]>(['accounts']) ?? await accountService.getAll();
            const re = { SALARY: /salar|wage|pay/i, GIFT: /gift/i, SAVINGS: /saving/i, INVESTMENT: /invest/i }[choice.kind as 'SALARY'] ?? /./;
            const type = direction === 'IN' ? 'INCOME' : 'EXPENSE';
            accountId = all.find((a) => a.is_active && a.type === type && re.test(a.name))?.id ?? null;
        }
        if (!accountId) throw new Error('There is no matching account for that yet. Pick Other income or Expense and choose an account.');
        await cashbookService.updateAccount(id, accountId);
    };

    /** Books one. `flush` is true when it was left while a tick-save was counting down: it is saved, the page does not move. */
    const confirm = (id: string, choice: MomoReviewChoice, opts?: { flush?: boolean }) => {
        const item = items?.find((c) => c.id === id);
        if (!item || booked.includes(id) || ok.current.has(id)) return;
        const accountName = choice.accountId ? (qc.getQueryData<Account[]>(['accounts']) ?? []).find((a) => a.id === choice.accountId)?.name ?? null : null;
        const who = choice.counterpartyName || (item.counterparty || '').replace(/\+?\d[\d ]{5,}/g, '').replace(/\s+/g, ' ').trim() || null;
        const detail = accountName ? accountName.replace(/^[^\p{L}\p{N}]+/u, '').trim() : choice.counterpartyName || null;
        const label = choice.cashWithdrawal ? 'Cash withdrawal' : choice.transferWalletId ? 'Transfer' : kindLabel(choice.kind);
        const done: Done = { direction: item.direction, amount: Number(item.amount), who, accountName, label };
        const nextBooked = [...booked, id];
        setBooked(nextBooked);
        const spentOn = choice.cashWithdrawal ? (choice.cashUses?.length ? choice.cashUses.map((u) => u.label).filter(Boolean).join(', ') : 'not spent yet') : null;
        setSavedAs((m) => ({ ...m, [id]: `${label}${spentOn ? ` · ${spentOn}` : detail ? ` · ${detail}` : ''}` }));
        ok.current.set(id, done);
        hapticSuccess();
        setBump((n) => n + 1);

        // Booking runs in the background while the next one is already on screen. A failure puts it back to waiting.
        const send = entriesMode ? bookEntry(id, item.direction, choice, item.occurred_at) : bookCapture(item, choice);
        const p: Promise<unknown> = send.then(async () => {
            void qc.invalidateQueries({ queryKey: MOMO_CAPTURES_KEY });
            void qc.invalidateQueries({ queryKey: ['cashbook-entries'] });
            try { const r = await engagementService.activity('CONFIRM'); setResults((prev) => [...prev, r]); } catch { /* the booking stands; the points catch up next time */ }
        }).catch((e: Error) => {
            ok.current.delete(id);
            setBooked((b) => b.filter((x) => x !== id));
            setSavedAs((m) => { const { [id]: _gone, ...rest } = m; return rest; });
            Alert.alert('Could not record it', e.message);
            void qc.invalidateQueries({ queryKey: MOMO_CAPTURES_KEY });
        }).finally(() => { inFlight.current.delete(p); });
        inFlight.current.add(p);

        if (opts?.flush) return;
        const next = nextWaiting(pos, nextBooked);
        if (next < 0) void finish(); else goTo(next);
    };
    const skip = () => {
        const next = nextWaiting(pos, booked);
        if (next < 0) void finish(); else goTo(next);
    };

    // Swipe the page: left for the next transaction, right for the one before. Only a clearly sideways drag counts, so
    // the form still scrolls up and down.
    const swipe = useMemo(() => Gesture.Pan()
        .runOnJS(true)
        .activeOffsetX([-24, 24])
        .failOffsetY([-18, 18])
        .onEnd((e) => {
            if (e.translationX <= -SWIPE_DISTANCE || e.velocityX <= -SWIPE_VELOCITY) goTo(pos + 1);
            else if (e.translationX >= SWIPE_DISTANCE || e.velocityX >= SWIPE_VELOCITY) goTo(pos - 1);
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pos, items]);

    const doneCount = booked.length;
    const locked = !!current && isBooked(current.id);

    // What the reward screen needs, read from what was booked.
    const summary = useMemo(() => {
        if (phase !== 'reward') return null;
        const all = [...ok.current.values()];
        const learned: { who: string; label: string }[] = [];
        for (const d of all) {
            if (!d.who || !d.accountName) continue;
            const label = d.accountName.replace(/^[^\p{L}\p{N}]+/u, '').trim();
            if (!learned.some((l) => l.who === d.who)) learned.push({ who: d.who, label });
        }
        return {
            confirmed: all.length,
            done: entriesMode ? { entryIds: [...ok.current.keys()] } : { captureIds: [...ok.current.keys()] },
            learned,
        };
    }, [phase, settled, booked]);

    return (
        <KeyboardAvoidingView style={styles.root} behavior="padding">
            <Stack.Screen options={{ headerShown: false }} />

            {/* The topmost bar: back button and what this page is, the same shape as Schedules. */}
            <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
                <Pressable style={styles.iconBtn} onPress={goBack} accessibilityRole="button" accessibilityLabel="Go back">
                    <ChevronLeft size={20} color={colors.textMuted} />
                </Pressable>
                {/* The app's ordinary page-header text (as ScreenHeader), not a display title: this page's content is the star. */}
                <Text style={[styles.pageTitle, phase === 'reward' && { textAlign: 'center' }]} numberOfLines={1} accessibilityRole="header">{phase === 'reward' ? 'All done' : 'Confirm your transaction'}</Text>
                {/* Balances the back button so "All done" sits in the middle of the bar. */}
                {phase === 'reward' && <View style={styles.iconSpacer} />}
            </View>

            {phase === 'reward' && summary ? (
                <ConfirmReward
                    confirmed={summary.confirmed}
                    left={Math.max(0, total - summary.confirmed)}
                    before={before}
                    after={after}
                    results={results}
                    learned={summary.learned}
                    done={summary.done}
                    beforeBoards={beforeBoards}
                    settled={settled}
                    onDone={() => finishToGrow(goBack)}
                />
            ) : items === null ? (
                <ActivityIndicator style={{ marginTop: 60 }} color={colors.blue} />
            ) : items.length === 0 ? (
                <View style={styles.empty}>
                    <CheckCircle2 size={44} color={colors.positiveInk} />
                    <Text style={styles.emptyTitle}>All caught up</Text>
                    <Text style={styles.emptySub}>There are no transactions waiting to be confirmed.</Text>
                    <Pressable onPress={goBack} style={({ pressed }) => [styles.emptyBtn, pressed && { opacity: 0.85 }]}><Text style={styles.emptyBtnText}>Back</Text></Pressable>
                </View>
            ) : current && (
                <>
                    <View style={styles.navRow}>
                        <Pressable onPress={() => goTo(pos - 1)} disabled={pos <= 0} hitSlop={8} style={[styles.arrow, pos <= 0 && { opacity: 0.3 }]} accessibilityLabel="Previous transaction">
                            <ChevronLeft size={20} color={colors.text} />
                        </Pressable>
                        <View style={{ flex: 1, gap: 6 }}>
                            <View style={styles.progressHead}>
                                <Text style={styles.progressLabel}>TRANSACTION {pos + 1} OF {total}</Text>
                                <View style={styles.confirmedWrap}>
                                    {bump > 0 && (
                                        <Animated.Text key={bump} entering={FadeInDown.springify().damping(14)} exiting={FadeOutUp} style={styles.bump}>+{POINTS_PER_ACTION}</Animated.Text>
                                    )}
                                    <Text style={styles.progressLabel}>{doneCount} CONFIRMED</Text>
                                </View>
                            </View>
                            <View style={styles.progressTrack}>
                                <View style={[styles.progressFill, { width: `${Math.max(4, Math.round((doneCount / Math.max(total, 1)) * 100))}%` }]} />
                            </View>
                        </View>
                        <Pressable onPress={() => goTo(pos + 1)} disabled={pos >= total - 1} hitSlop={8} style={[styles.arrow, pos >= total - 1 && { opacity: 0.3 }]} accessibilityLabel="Next transaction">
                            <ChevronRight size={20} color={colors.text} />
                        </Pressable>
                    </View>
                    <Text style={styles.swipeHint}>Swipe left or right to move between transactions</Text>

                    {/* The app has no gesture root of its own, so this screen brings one for its swipe. */}
                    <GestureHandlerRootView style={{ flex: 1 }}>
                        <GestureDetector gesture={swipe}>
                            <View style={styles.pager}>
                                <Animated.View
                                    key={current.id}
                                    style={{ flex: 1 }}
                                    entering={moved && !reduced ? pushIn(dirSV) : undefined}
                                    exiting={reduced ? undefined : pushOut(dirSV)}
                                >
                                    <MomoReviewForm
                                        key={current.id}
                                        layout="page"
                                        capture={current}
                                        busy={false}
                                        autoSave
                                        locked={locked}
                                        savedAs={savedAs[current.id]}
                                        primaryLabel={waiting <= 1 ? 'Done' : 'Next'}
                                        onSkip={waiting > 1 || !locked ? skip : undefined}
                                        onConfirm={(choice, opts) => confirm(current.id, choice, opts)}
                                        footerInset={Math.max(insets.bottom, 12)}
                                    />
                                </Animated.View>
                            </View>
                        </GestureDetector>
                    </GestureHandlerRootView>
                </>
            )}
        </KeyboardAvoidingView>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: '#FFFFFF' },
    header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingBottom: 12, marginBottom: 4 },
    iconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
    iconSpacer: { width: 40 },
    pageTitle: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 17, color: colors.text },
    navRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 4 },
    arrow: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
    progressHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    progressLabel: { fontFamily: fonts.bodyBold, fontSize: 9, letterSpacing: 0.6, color: '#000000' },
    confirmedWrap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    bump: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#16A34A' },
    progressTrack: { height: 6, borderRadius: 3, backgroundColor: '#E5E7EB', overflow: 'hidden' },
    progressFill: { height: 6, borderRadius: 3, backgroundColor: '#1F2433' },
    swipeHint: { fontFamily: fonts.body, fontSize: 11, color: colors.textFaint, textAlign: 'center', paddingTop: 8, paddingBottom: 10 },
    pager: { flex: 1, overflow: 'hidden' },
    empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 40, paddingBottom: 80 },
    emptyTitle: { fontFamily: fonts.bodyBold, fontSize: 18, color: colors.text },
    emptySub: { fontFamily: fonts.body, fontSize: 14, color: colors.textMuted, textAlign: 'center', lineHeight: 20 },
    emptyBtn: { marginTop: 8, paddingHorizontal: 28, paddingVertical: 12, borderRadius: radius.pill, backgroundColor: '#0047B3' },
    emptyBtnText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#FFFFFF' },
});
