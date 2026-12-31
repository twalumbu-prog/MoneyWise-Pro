import { tour } from '../src/lib/tour';
import { learn } from '../src/lib/learn';
import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, ActivityIndicator, KeyboardAvoidingView, Alert, StyleSheet } from 'react-native';
import Animated, { useSharedValue, useReducedMotion } from 'react-native-reanimated';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, CheckCircle2 } from 'lucide-react-native';
import { momoCaptureService, engagementService, cashbookService, accountService, apiJson, MOMO_CAPTURE_KINDS } from 'core';
import type { CashbookEntry } from 'core';
import { isUnclassified } from '../src/hooks/useUnclassified';
import type { Boards } from '../src/components/momo/RewardLeaderboard';
import { useAuth } from '../src/context/AuthContext';
import type { MomoCapture, ActivityResult, DisciplineView, ProgressView, Account } from 'core';
import { MomoReviewForm, type MomoReviewChoice } from '../src/components/momo/MomoReviewForm';
import type { ReviewDraft } from '../src/components/momo/reviewDraft';
import { ConfirmReward } from '../src/components/momo/ConfirmReward';
import { PointsCounter, PointsGain } from '../src/components/momo/PointsCounter';
import { colors, fonts, radius } from '../src/theme/tokens';
import { MOMO_CAPTURES_KEY } from '../src/lib/momoCapture';
import { STARTER_COUNT } from '../src/lib/starterImport';
import { bookCapture, bookEntryAsCash } from '../src/lib/cashWithdrawal';
import { PROGRESS_QUERY_KEY, STREAK_QUERY_KEY } from '../src/engagement/CelebrationHost';
import { useGoBack } from '../src/hooks/useGoBack';
import { hapticTick, hapticSuccess } from '../src/lib/haptics';
import { stepIn, stepOut } from '../src/lib/stepFade';
import { useFinishToGrow } from '../src/lib/goToGrow';

const SWIPE_DISTANCE = 60;
const SWIPE_VELOCITY = 600;
const SETTLE_MS = 20000; // how long the reward's figures wait for bookings that are still going through

interface Done { direction: 'IN' | 'OUT'; amount: number; who: string | null; accountName: string | null; label: string }

/**
 * Confirm the waiting transactions one after another, as a page of its own (it used to be a popup over the Captured
 * transactions list). Opened by "Get Started" on an account's Categorize card (`?wallet=` limits it to that account), the
 * Home to-do and the daily "to confirm" push. `?setup=1` is sign-up on Android: only the newest few, then back to the step.
 *
 * The topmost bar names the page and has the back button; a thin bar under it says how far along you are. Swipe the page
 * left (next) and right (previous) to move between transactions; what was chosen or typed is kept, and nothing is booked
 * until Next. Next books the current one, gives a little "+10" straight away, and moves on to the next one still waiting;
 * the ones already confirmed stay in the row, locked, so you can swipe back and see them. A snapshot of the waiting list is taken when the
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
    const { wallet, source, setup } = useLocalSearchParams<{ wallet?: string; source?: string; setup?: string }>();
    const { organizationId, session } = useAuth();
    // `source=entries`: the booked transactions with no category yet (the Wallets tab), not captured messages.
    const entriesMode = source === 'entries';

    // A list cached from earlier may hold ones already confirmed elsewhere (the prompt's Record button): wait for a fresh one.
    const list = useQuery({
        queryKey: entriesMode ? ['cashbook-entries', 'to-categorize', organizationId] : [...MOMO_CAPTURES_KEY, 'PENDING'],
        queryFn: async (): Promise<MomoCapture[]> => {
            if (!entriesMode) return momoCaptureService.list('PENDING');
            const ov = await cashbookService.getOverview();
            const all = (ov.entries ?? []) as CashbookEntry[];
            // The categories this person uses most each way, so the pop-up can list the likely ones first.
            const uses = { IN: new Map<string, number>(), OUT: new Map<string, number>() };
            for (const e of all) if (e.account_id && !isUnclassified(e)) { const m = uses[(e.debit ?? 0) > 0 ? 'IN' : 'OUT']; m.set(e.account_id, (m.get(e.account_id) ?? 0) + 1); }
            const ranked = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
            const rankedFor = { IN: ranked(uses.IN), OUT: ranked(uses.OUT) };
            return all.filter(isUnclassified).map((e) => {
                const inflow = (e.debit ?? 0) > 0;
                const w = e.account_type === 'MONEYWISE_WALLET' ? String((e as any).wallet_id ?? '') : String(e.account_type ?? '');
                const text = e.description || (inflow ? 'Money received' : 'Money sent');
                return {
                    id: String(e.id), source: 'SMS', provider: 'OTHER', sender: null, raw_text: text, direction: inflow ? 'IN' : 'OUT',
                    amount: inflow ? e.debit : e.credit, fee: null, balance_after: e.balance_after ?? null, counterparty: text.replace(/^(MoneyWise Pay from|From|To)\s+/i, ''),
                    provider_reference: null, occurred_at: e.date, status: 'PENDING', cashbook_entry_id: String(e.id), matched_entry_id: null,
                    external_wallet_id: w || 'entry', wallet_id: w, ranked_account_ids: rankedFor[inflow ? 'IN' : 'OUT'],
                } as unknown as MomoCapture;
            });
        },
        staleTime: 0,
        refetchOnMount: 'always',
    });
    // Booked ones carry no suggestion of their own. Fetched beside the list, so the first transaction shows at once.
    const suggested = useQuery({
        queryKey: [...MOMO_CAPTURES_KEY, 'suggestions', organizationId],
        // A plain object: the cache is saved to disk, and a Map comes back from there empty and without its methods.
        queryFn: () => momoCaptureService.suggestions().then((l) => Object.fromEntries(l.filter((s) => s.entryId).map((s) => [String(s.entryId), s]))),
        enabled: entriesMode && !!organizationId, staleTime: 60_000, retry: false,
    });
    const [items, setItems] = useState<MomoCapture[] | null>(null);
    useEffect(() => {
        if (items === null && list.data && !list.isFetching) setItems(setup ? list.data.slice(0, STARTER_COUNT) : wallet ? list.data.filter((c) => c.wallet_id === wallet) : list.data);
    }, [items, list.data, list.isFetching, wallet, setup]);

    const [pos, setPos] = useState(0);
    const [moved, setMoved] = useState(false);
    const [booked, setBooked] = useState<string[]>([]);
    // What was chosen or typed for each one, so swiping away and back loses nothing.
    const drafts = useRef<Map<string, ReviewDraft>>(new Map());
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
    const [beforeMonth, setBeforeMonth] = useState<DisciplineView | null>(null);
    useEffect(() => { engagementService.discipline().then(setBeforeMonth).catch(() => undefined); }, []);
    // What the server says this sitting has earned. It limits each day, so later ones can earn less.
    const earned = results.reduce((t, r) => t + (r.points?.earned ?? 0), 0);
    const [beforeBoards, setBeforeBoards] = useState<Boards | null>(null);
    useEffect(() => {
        Promise.all([engagementService.leaderboard('friends'), engagementService.leaderboard('everyone')])
            .then(([friends, everyone]) => setBeforeBoards({ friends, everyone })).catch(() => undefined);
    }, []);

    // ---- bookings run in the background; these track which went through and are still going.
    const ok = useRef<Map<string, Done>>(new Map());
    const inFlight = useRef<Set<Promise<unknown>>>(new Set());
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
     * Everything is done (or the last one was skipped): show the reward at once. Nothing is waited for;
     * the points and the figures that depend on the bookings fill in behind it.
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
    const bookEntry = async (item: MomoCapture, choice: MomoReviewChoice) => {
        const { id, direction, occurred_at: occurredAt } = item;
        // The note first: the booking after it re-posts the entry, so the books carry the wording too.
        if (choice.note) await cashbookService.describeEntry(id, `${item.raw_text} · ${choice.note}`);
        // Cash taken out: it moved into their Cash account, then what the cash was for is booked from Cash.
        if (choice.cashWithdrawal) { await bookEntryAsCash(id, occurredAt, choice); return; }
        const k = MOMO_CAPTURE_KINDS.find((x) => x.key === choice.kind);
        if (k?.loan) {
            const tag = choice.kind === 'LOAN_REPAID' ? 'REPAID' : choice.kind;
            await apiJson('/debts/tag', { method: 'POST', body: JSON.stringify({ entryId: id, tag, counterpartyName: choice.counterpartyName }) });
            return;
        }
        if (choice.passThrough) {
            // Who it is for goes into the wording, ahead of the message, so it can be read back.
            if (choice.description) await cashbookService.describeEntry(id, [choice.description, item.raw_text].filter(Boolean).join(' · '));
            await cashbookService.markPassThrough(id);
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
        if (!accountId) throw new Error('There is no matching account for that yet. Pick Income or Expense and choose an account.');
        await cashbookService.updateAccount(id, accountId);
    };

    /** Books one and moves on. */
    const confirm = (id: string, choice: MomoReviewChoice) => {
        const item = items?.find((c) => c.id === id);
        if (!item || booked.includes(id) || ok.current.has(id)) return;
        const accountName = choice.accountId ? (qc.getQueryData<Account[]>(['accounts']) ?? []).find((a) => a.id === choice.accountId)?.name ?? null : null;
        const who = choice.counterpartyName || (item.counterparty || '').replace(/\+?\d[\d ]{5,}/g, '').replace(/\s+/g, ' ').trim() || null;
        const detail = accountName ? accountName.replace(/^[^\p{L}\p{N}]+/u, '').trim() : choice.counterpartyName || null;
        const label = choice.cashWithdrawal ? 'Cash withdrawal' : choice.passThrough ? 'Held for someone else' : choice.transferWalletId ? 'Transfer' : choice.kind === 'OTHER_INCOME' ? 'Income' : !choice.kind && choice.accountId ? (item.direction === 'IN' ? 'Income' : 'Expense') : kindLabel(choice.kind);
        const done: Done = { direction: item.direction, amount: Number(item.amount), who, accountName, label };
        const nextBooked = [...booked, id];
        setBooked(nextBooked);
        const spentOn = choice.cashWithdrawal ? (choice.cashUses?.length ? choice.cashUses.map((u) => u.label).filter(Boolean).join(', ') : 'not spent yet') : null;
        setSavedAs((m) => ({ ...m, [id]: `${label}${spentOn ? ` · ${spentOn}` : detail ? ` · ${detail}` : ''}` }));
        ok.current.set(id, done);
        hapticSuccess();
        tour.did('sorted');
        if (setup && session) learn.sortedAtSignUp(session.user.id);

        // Booking runs in the background while the next one is already on screen. A failure puts it back to waiting.
        const send = entriesMode ? bookEntry(item, choice) : bookCapture(item, choice);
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

            {/* The topmost bar: the back button, and what this page is in the middle. */}
            <View style={[styles.header, { paddingTop: insets.top + 6 }]}>
                <View style={styles.side}>
                <Pressable style={styles.back} onPress={goBack} hitSlop={6} accessibilityRole="button" accessibilityLabel="Go back">
                    <ChevronLeft size={24} color="#000000" />
                </Pressable>
                </View>
                <Text style={styles.pageTitle} numberOfLines={1} accessibilityRole="header">{phase === 'reward' ? 'All done' : 'Sort your Transaction'}</Text>
                {/* Goes up as each one is saved. */}
                <View style={[styles.side, { alignItems: 'flex-end' }]}><PointsCounter points={earned} /></View>
            </View>

            {phase === 'reward' && summary ? (
                <ConfirmReward
                    confirmed={summary.confirmed}
                    left={Math.max(0, total - summary.confirmed)}
                    before={before}
                    after={after}
                    results={results}
                    learned={summary.learned}
                    beforeMonth={beforeMonth}
                    done={summary.done}
                    beforeBoards={beforeBoards}
                    settled={settled}
                    // In the middle of a walkthrough or of signing up, back to where it carries on rather than to Grow.
                    onDone={() => (setup || tour.state().lesson ? goBack() : finishToGrow(goBack))}
                />
            ) : items === null ? (
                <ActivityIndicator style={{ marginTop: 60 }} color={colors.blue} />
            ) : items.length === 0 ? (
                <View style={styles.empty}>
                    <CheckCircle2 size={44} color={colors.positiveInk} />
                    <Text style={styles.emptyTitle}>All caught up</Text>
                    <Text style={styles.emptySub}>There are no transactions waiting to be sorted.</Text>
                    <Pressable onPress={goBack} style={({ pressed }) => [styles.emptyBtn, pressed && { opacity: 0.85 }]}><Text style={styles.emptyBtnText}>Back</Text></Pressable>
                </View>
            ) : current && (
                <>
                    {/* Swiping is how you move; a screen reader does it by adjusting this. */}
                    <View
                        style={styles.progress} accessible accessibilityRole="adjustable" accessibilityLabel="Transaction" accessibilityValue={{ text: `${pos + 1} out of ${total}` }}
                        accessibilityActions={[{ name: 'increment', label: 'Next transaction' }, { name: 'decrement', label: 'Previous transaction' }]}
                        onAccessibilityAction={(e) => goTo(pos + (e.nativeEvent.actionName === 'increment' ? 1 : -1))}
                    >
                        <View style={styles.progressHead}>
                            <Text style={styles.progressLabel}>PROGRESS</Text>
                            <Text style={styles.progressLabel}>{pos + 1} OUT OF {total}</Text>
                        </View>
                        <View style={styles.progressTrack}>
                            <View style={[styles.progressFill, { width: `${Math.max(3, Math.round(((pos + 1) / Math.max(total, 1)) * 100))}%` }]} />
                        </View>
                    </View>

                    {/* The app has no gesture root of its own, so this screen brings one for its swipe. */}
                    <GestureHandlerRootView style={{ flex: 1 }}>
                        <GestureDetector gesture={swipe}>
                            <View style={styles.pager}>
                                <Animated.View
                                    key={current.id}
                                    style={{ flex: 1 }}
                                    entering={moved && !reduced ? stepIn(dirSV) : undefined}
                                    exiting={reduced ? undefined : stepOut(dirSV)}
                                >
                                    <MomoReviewForm
                                        key={current.id}
                                        layout="page"
                                        capture={current}
                                        suggestion={suggested.data?.[current.id]}
                                        busy={false}
                                        locked={locked}
                                        savedAs={savedAs[current.id]}
                                        primaryLabel={waiting <= 1 ? 'Done' : 'Next'}
                                        onSkip={waiting > 1 || !locked ? skip : undefined}
                                        onConfirm={(choice) => confirm(current.id, choice)}
                                        draft={drafts.current.get(current.id)}
                                        onDraft={(d) => { drafts.current.set(current.id, d); }}
                                        footerInset={Math.max(insets.bottom, 12)}
                                    />
                                </Animated.View>
                            </View>
                        </GestureDetector>
                    </GestureHandlerRootView>
                </>
            )}
            {/* The main button is 51 high above the home-indicator space; on the reward screen it spans the width. */}
            <PointsGain points={earned} lift={Math.max(insets.bottom, 12) + 92} shift={phase === 'reward' ? 0 : 89} />
        </KeyboardAvoidingView>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: '#FFFFFF' },
    header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingBottom: 4, zIndex: 1 },
    side: { width: 72 },
    back: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
    pageTitle: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 16, color: '#000000', textAlign: 'center' },
    progress: { paddingHorizontal: 20, paddingTop: 6, paddingBottom: 10, gap: 5 },
    progressHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    progressLabel: { fontFamily: fonts.bodyBold, fontSize: 9, letterSpacing: 0.8, color: '#000000' },
    progressTrack: { height: 5, borderRadius: 3, backgroundColor: '#F5F5F5', overflow: 'hidden' },
    progressFill: { height: 5, borderRadius: 3, backgroundColor: '#27272A' },
    pager: { flex: 1, overflow: 'hidden' },
    empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 40, paddingBottom: 80 },
    emptyTitle: { fontFamily: fonts.bodyBold, fontSize: 18, color: colors.text },
    emptySub: { fontFamily: fonts.body, fontSize: 14, color: colors.textMuted, textAlign: 'center', lineHeight: 20 },
    emptyBtn: { marginTop: 8, paddingHorizontal: 28, paddingVertical: 12, borderRadius: radius.pill, backgroundColor: '#0047B3' },
    emptyBtnText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#FFFFFF' },
});
