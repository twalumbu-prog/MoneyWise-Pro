import { useEffect, useMemo, useRef, useState } from 'react';
import { useTourReady, useTourScroll } from '../../src/lib/tour';
import { TourTarget } from '../../src/components/walkthrough/TourTarget';
import {
    View, Text, StyleSheet, ScrollView, FlatList, Pressable, TextInput,
    ActivityIndicator, RefreshControl, NativeSyntheticEvent, NativeScrollEvent, Linking, Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
    Search, ArrowUpDown, X, ArrowDownToLine, ArrowLeftRight, Link2, AlertCircle, Mail, CreditCard,
} from 'lucide-react-native';
import { cashbookService, lencoService, lipilaService, groupByDate, isRequestorRole, isPersonalOrgName, onboardingService } from 'core';
import type { CashbookEntry, MomoCapture } from 'core';
import { AskSheet } from '../../src/components/assistant/AskSheet';
import { useAuth } from '../../src/context/AuthContext';
import {
    WalletCard, AddWalletCard, useCardWidth, CARD_GAP, CARD_HEIGHT,
} from '../../src/components/wallet/WalletCard';
import { TransactionRow, CaptureRow } from '../../src/components/wallet/TransactionRow';
import { MomoReviewModal, type MomoReviewChoice } from '../../src/components/momo/MomoReviewModal';
import { useUnclassified, isUnclassified } from '../../src/hooks/useUnclassified';
import { MOMO_CAPTURES_KEY } from '../../src/lib/momoCapture';
import { entryLabel } from '../../src/lib/entryLabel';
import { bookCapture } from '../../src/lib/cashWithdrawal';
import { OfflineNotice } from '../../src/components/OfflineNotice';
import { AnimatedSegmented, AnimatedTabContent, useTabShift } from '../../src/components/AnimatedTabs';
import Animated from 'react-native-reanimated';
import { PiggyBankIcon } from '../../src/components/icons/PiggyBankIcon';
import { colors, fonts, radius } from '../../src/theme/tokens';
import { VirtualCardTab } from '../../src/components/wallet/VirtualCardTab';
import { useTabBarSpace } from '../../src/components/navigation/GlassTabBar';

type Group = 'MONEYWISE' | 'EXTERNAL' | 'VIRTUAL';
/** A row in the list: a booked transaction, or a captured message still waiting to be confirmed. */
type ListRow = { kind: 'entry'; id: string; date: string; e: CashbookEntry } | { kind: 'capture'; id: string; date: string; c: MomoCapture };

export default function WalletScreen() {
    const barSpace = useTabBarSpace();
    const insets = useSafeAreaInsets();
    const router = useRouter();
    const { userRole, organizationName, organizationId, userName } = useAuth();
    // Personal workspaces are one person's money, so the card names the person ("Stephen Kapambwe"),
    // not the auto-generated "Stephen's Workspace"; business cards keep the organisation's name.
    const cardHolder = isPersonalOrgName(organizationName)
        ? (userName?.trim() || (organizationName || '').replace(/['’]s\s+(workspace|personal.*)$/i, '').trim() || organizationName)
        : organizationName;
    const isRequestor = isRequestorRole(userRole);
    const cardWidth = useCardWidth();

    const [group, setGroup] = useState<Group>('MONEYWISE');
    // The same slide+fade as the card panel, shared by the Categorize card, the Transactions heading and every day's rows.
    const shift = useTabShift(group, group === 'EXTERNAL' ? 1 : group === 'VIRTUAL' ? 2 : 0);
    const [slide, setSlide] = useState(0);
    const [search, setSearch] = useState('');
    const [searchOpen, setSearchOpen] = useState(false);
    const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
    const carousel = useRef<ScrollView>(null);

    const { data, isLoading, isError, error, refetch, isRefetching } = useQuery({
        queryKey: ['cashbook-entries', 'overview', organizationId],
        queryFn: () => cashbookService.getOverview(),
        enabled: !!organizationId,
    });

    // Pull-to-refresh pulls from Lenco, not just our cache: first book any paid-but-PENDING
    // deposits straight from Lenco (fast, by reference), then run this org's full Lenco sync
    // in the background (it can take a while) and refresh again when it lands.
    const qc = useQueryClient();
    const [syncing, setSyncing] = useState(false);
    const syncWithLenco = async () => {
        if (syncing) return;
        setSyncing(true);
        try {
            await cashbookService.settlePending().catch(() => undefined);
            // Waiting messages are part of each account's list, so a pull reloads them too.
            await Promise.all([refetch(), qc.invalidateQueries({ queryKey: MOMO_CAPTURES_KEY })]);
        } finally {
            setSyncing(false);
        }
        lencoService.syncNow()
            .then(() => { void refetch(); qc.invalidateQueries({ queryKey: ['cashbook-entries'] }); })
            .catch(() => undefined);
    };

    const { data: walletStatus } = useQuery({
        queryKey: ['wallet-status', organizationId],
        queryFn: () => onboardingService.getWalletStatus(),
        enabled: !!organizationId,
    });

    const wallets: any[] = data?.wallets ?? [];
    const externalBalances: Record<string, number> = data?.externalBalances ?? {};
    const externalAccounts = data?.additionalExternalAccounts ?? [];
    const entries: CashbookEntry[] = data?.entries ?? [];

    // The Card Wallet card shows Lipila's live balance (not just what the books hold), refreshed every minute while it's on screen.
    const hasCardWallet = group === 'EXTERNAL' && !isRequestor && externalAccounts.some((a) => a.id === 'LIPILA_WALLET');
    const { data: lipilaWallet } = useQuery({ queryKey: ['lipila', 'wallet', organizationId], queryFn: () => lipilaService.wallet(), enabled: !!organizationId && hasCardWallet, staleTime: 30_000, refetchInterval: hasCardWallet ? 60_000 : false });
    const liveCardBalance = lipilaWallet?.balance ?? null;

    const cards = useMemo((): { id: string; name: string; balance: number; brand?: 'visa'; logo?: { name: string; providerType: string | null; providerName: string | null } }[] => {
        if (group === 'MONEYWISE') {
            if (wallets.length === 0) {
                // Requestors never create wallets, so they see the org's single
                // main wallet as a zeroed card rather than an empty rail.
                return isRequestor
                    ? [{ id: 'main', name: 'Main Wallet', balance: data?.balance ?? 0 }]
                    : [];
            }
            return wallets.map((w: any) => ({
                id: String(w.id),
                // The Main Wallet shows Lenco's live figure when it can be had; say so, and say when it falls back to the books.
                name: `${w.name ?? 'Wallet'}${w.balance_source === 'LENCO_LIVE' ? ' · Live' : w.live_unavailable ? ' · Books only' : ''}`,
                balance: Number(w.balance ?? 0),
            }));
        }
        return externalAccounts.map((a) => (a.id === 'LIPILA_WALLET'
            // The Card Wallet shows Lipila's live balance and a card network's mark.
            ? { id: a.id, name: a.name, balance: liveCardBalance ?? externalBalances[a.id] ?? 0, brand: 'visa' as const }
            : {
                id: a.id,
                name: a.name,
                balance: externalBalances[a.id] ?? 0,
                // An outside account shows its own company's mark (Airtel, MTN, the bank) instead of MoneyWise's.
                logo: { name: a.name, providerType: (a as any).provider_type ?? null, providerName: (a as any).provider_name ?? null },
            }));
    }, [group, wallets, externalAccounts, externalBalances, isRequestor, data?.balance, liveCardBalance]);

    // The trailing add-card is a slide too, in whichever group it appears.
    const slideCount = cards.length + (isRequestor ? 0 : 1);

    // Transactions still to classify, per account: the warning on the card, the "Categorize" prompt and the PENDING rows.
    const unclassified = useUnclassified();
    const currentCard = cards[Math.min(slide, Math.max(cards.length - 1, 0))];
    const toClassify = group !== 'VIRTUAL' && currentCard ? unclassified.count(currentCard.id) : 0;
    const startClassifying = () => {
        if (!currentCard) return;
        if ((unclassified.capturesByWallet[currentCard.id]?.length ?? 0) > 0) { router.push(`/momo-confirm?wallet=${currentCard.id}` as any); return; }
        // Booked ones with no category go through the same confirm flow as the captured ones.
        if (entries.some((e) => (group === 'MONEYWISE' ? String((e as any).wallet_id ?? '') : String(e.account_type)) === currentCard.id && isUnclassified(e))) router.push(`/momo-confirm?source=entries&wallet=${currentCard.id}` as any);
    };

    // Confirming a captured message from this page: the same prompt and booking as the Captured transactions page.
    const [reviewing, setReviewing] = useState<MomoCapture | null>(null);
    const book = useMutation({
        // A transfer or a cash withdrawal is booked as such (bookCapture), not only a category.
        mutationFn: ({ id, occurredAt, ...c }: { id: string; occurredAt: string } & MomoReviewChoice) => bookCapture({ id, occurred_at: occurredAt }, c),
        onSuccess: () => { void qc.invalidateQueries({ queryKey: MOMO_CAPTURES_KEY }); void qc.invalidateQueries({ queryKey: ['cashbook-entries'] }); },
        onError: (e: Error) => { Alert.alert('Could not record it', e.message); void qc.invalidateQueries({ queryKey: MOMO_CAPTURES_KEY }); },
    });

    // The walkthrough points at the MoneyWise side of the page.
    useTourReady(['wallet-cards', 'wallet-deposit', 'wallet-activate', 'wallet-paylink'], () => { if (group !== 'MONEYWISE') { setGroup('MONEYWISE'); setSlide(0); } });
    const tourScroll = useTourScroll('/wallet');

    // Opened from Home's Accounts card: show that account.
    const params = useLocalSearchParams<{ group?: string; account?: string }>();
    const openedFor = useRef<string | null>(null);
    useEffect(() => {
        if ((params.group === 'EXTERNAL' || params.group === 'MONEYWISE') && params.account !== openedFor.current) setGroup(params.group);
    }, [params.group, params.account]);
    useEffect(() => {
        if (!params.account || openedFor.current === params.account) return;
        const i = cards.findIndex((c) => c.id === params.account);
        if (i < 0) return;
        openedFor.current = params.account;
        setTimeout(() => goToSlide(i), 50);
    }, [params.account, cards]); // eslint-disable-line react-hooks/exhaustive-deps

    const sections = useMemo(() => {
        const q = search.trim().toLowerCase();
        // Each card shows only ITS OWN transactions, like the web wallet page (which asks the
        // server for one wallet / account at a time). Without this every wallet's activity —
        // including savings pots — piled into the main wallet's list and the totals didn't add up.
        const card = cards[Math.min(slide, Math.max(cards.length - 1, 0))];
        const inCard = (e: CashbookEntry) => {
            if (group === 'MONEYWISE') {
                if (e.account_type !== 'MONEYWISE_WALLET') return false;
                return !card || card.id === 'main' || String((e as any).wallet_id ?? '') === card.id;
            }
            return !card || e.account_type === card.id;
        };
        // A card deposit that was started but never paid is only an intent: it shows once its status switches to paid, not before.
        const unpaidIntent = (e: CashbookEntry) => e.status === 'PENDING' && String(e.description ?? '').startsWith('PENDING_INTENT');
        const filtered: ListRow[] = entries.filter((e) =>
            !unpaidIntent(e) && inCard(e) && (
                !q ||
                e.description?.toLowerCase().includes(q) ||
                entryLabel(e).toLowerCase().includes(q) ||
                e.reference_number?.toLowerCase().includes(q)),
        ).map((e) => ({ kind: 'entry' as const, id: e.id, date: e.date, e }));
        // Captured messages for this account that aren't confirmed yet sit in the list with the rest, marked PENDING.
        const waiting: ListRow[] = (card ? unclassified.capturesByWallet[card.id] ?? [] : [])
            .filter((c) => !q || (c.counterparty ?? '').toLowerCase().includes(q))
            .map((c) => ({ kind: 'capture' as const, id: c.id, date: c.occurred_at, c }));
        return groupByDate([...waiting, ...filtered], (r) => r.date, sortOrder);
    }, [entries, cards, slide, group, search, sortOrder, unclassified.capturesByWallet]);

    const onCarouselScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        const i = Math.round(e.nativeEvent.contentOffset.x / (cardWidth + CARD_GAP));
        if (i !== slide) setSlide(i);
    };

    const goToSlide = (i: number) => {
        carousel.current?.scrollTo({ x: i * (cardWidth + CARD_GAP), animated: true });
        setSlide(i);
    };

    const isInactiveWallet = group === 'MONEYWISE' && walletStatus && !walletStatus.activated;

    return (
        <View style={[styles.root, { paddingTop: insets.top + 12 }]}>
            <FlatList
                {...tourScroll}
                data={group === 'VIRTUAL' ? [] : sections}
                keyExtractor={(s) => s.dateKey}
                contentContainerStyle={[styles.list, { paddingBottom: barSpace + 40 }]}
                refreshControl={
                    <RefreshControl
                        refreshing={syncing || isRefetching}
                        onRefresh={() => { void syncWithLenco(); }}
                        tintColor={colors.blue}
                    />
                }
                ListHeaderComponent={
                    <View>
                        <View style={styles.titleRow}>
                            <Text style={[styles.title, { paddingHorizontal: 0, marginBottom: 0 }]}>Wallet</Text>
                            <TourTarget id="wallet-savings">
                                <Pressable style={({ pressed }) => [styles.savingsBtn, pressed && { opacity: 0.7 }]} onPress={() => router.push('/savings')} accessibilityLabel="Savings">
                                    <PiggyBankIcon size={19} color={colors.blue} />
                                    <Text style={styles.savingsText}>Savings</Text>
                                </Pressable>
                            </TourTarget>
                        </View>

                        <TourTarget id="wallet-groups"><AnimatedSegmented
                            value={group}
                            onChange={(v) => { const g = v as Group; setGroup(g); setSlide(0); goToSlide(0); }}
                            trackStyle={styles.segment}
                            indicatorStyle={styles.segmentIndicator}
                            itemStyle={styles.segmentBtn}
                            items={(['MONEYWISE', 'EXTERNAL', 'VIRTUAL'] as Group[]).map((g) => ({
                                value: g,
                                content: (
                                    <Text style={[styles.segmentText, group === g && styles.segmentTextActive]} numberOfLines={1}>
                                        {g === 'MONEYWISE' ? 'Wallets' : g === 'EXTERNAL' ? 'External' : 'Virtual Card'}
                                    </Text>
                                ),
                            }))}
                        /></TourTarget>

                        {group === 'VIRTUAL' ? (
                            <View style={{ marginTop: 6 }}><VirtualCardTab /></View>
                        ) : (<>
                        <AnimatedTabContent tabKey={group} index={group === 'EXTERNAL' ? 1 : 0}>
                                {isLoading ? (
                                    <View style={[styles.cardSkeleton, { width: cardWidth }]}>
                                        <ActivityIndicator color={colors.blue} />
                                    </View>
                                ) : (
                                    <TourTarget id="wallet-cards"><ScrollView
                                        ref={carousel}
                                        horizontal
                                        showsHorizontalScrollIndicator={false}
                                        snapToInterval={cardWidth + CARD_GAP}
                                        decelerationRate="fast"
                                        onScroll={onCarouselScroll}
                                        scrollEventThrottle={16}
                                        contentContainerStyle={styles.carousel}
                                    >
                                        {cards.map((c) => (
                                            <WalletCard
                                                key={c.id}
                                                name={c.name}
                                                balance={c.balance}
                                                logo={(c as any).logo}
                                                alert={unclassified.count(c.id) > 0}
                                                brand={c.brand}
                                                organizationName={cardHolder}
                                                dots={slideCount > 1 ? { count: slideCount, active: slide, onSelect: goToSlide } : undefined}
                                            />
                                        ))}
                                        {group === 'MONEYWISE' && !isRequestor && (
                                            <AddWalletCard
                                                label={wallets.length === 0 ? 'Add Wallet' : 'Add Subwallet'}
                                                onPress={() => router.push('/wallet/new?kind=MONEYWISE')}
                                            />
                                        )}
                                        {group === 'EXTERNAL' && !isRequestor && (
                                            <AddWalletCard label="Add External Account" onPress={() => router.push('/wallet/new?kind=EXTERNAL')} />
                                        )}
                                    </ScrollView></TourTarget>
                                )}

                                {!isRequestor && group === 'MONEYWISE' && (
                                    <View style={styles.actionBar}>
                                        <TourTarget id="wallet-deposit" style={{ flex: 1 }}><Action icon={ArrowDownToLine} label="Deposit" onPress={() => router.push('/wallet/deposit')} /></TourTarget>
                                        <View style={styles.actionDivider} />
                                        <Action icon={ArrowLeftRight} label="Transfer" onPress={() => router.push('/wallet/transfer')} />
                                        <View style={styles.actionDivider} />
                                        <TourTarget id="wallet-paylink" style={{ flex: 1 }}><Action
                                            icon={Link2}
                                            label="Pay Link"
                                            onPress={() => {
                                                const card = cards[Math.min(slide, cards.length - 1)];
                                                router.push({
                                                    pathname: '/wallet/pay-link',
                                                    params: { walletId: card?.id ?? '', walletName: card?.name ?? '' },
                                                });
                                            }}
                                        /></TourTarget>
                                    </View>
                                )}

                                {!isRequestor && group === 'EXTERNAL' && cards[Math.min(slide, Math.max(cards.length - 1, 0))]?.id === 'LIPILA_WALLET' && (
                                    <>
                                        <View style={styles.actionBar}>
                                            <Action icon={CreditCard} label="Deposit by card" onPress={() => router.push('/wallet/deposit?method=card')} />
                                        </View>
                                    </>
                                )}
                            </AnimatedTabContent>

                        {toClassify > 0 && (
                            <Animated.View style={[styles.classifyCard, shift]}>
                                <View style={styles.classifyHead}>
                                    <Text style={styles.classifyTitle}>Sort Your Transactions</Text>
                                    <View style={styles.classifyBadge}><Text style={styles.classifyBadgeText}>{toClassify > 99 ? '99+' : toClassify}</Text></View>
                                </View>
                                <Text style={styles.classifySub}>Sort your transactions to keep your Budget information accurate.</Text>
                                <Pressable onPress={startClassifying} style={({ pressed }) => [styles.classifyBtn, pressed && { opacity: 0.85 }]} accessibilityRole="button">
                                    <Text style={styles.classifyBtnText}>Get Started</Text>
                                </Pressable>
                            </Animated.View>
                        )}

                        <Animated.View style={[styles.txHeader, shift]}>
                            {searchOpen ? (
                                <View style={styles.searchRow}>
                                    <Pressable onPress={() => { setSearchOpen(false); setSearch(''); }} hitSlop={10}>
                                        <X size={19} color={colors.textMuted} />
                                    </Pressable>
                                    <TextInput
                                        autoFocus
                                        style={styles.searchInput}
                                        value={search}
                                        onChangeText={setSearch}
                                        placeholder="Search transactions…"
                                        placeholderTextColor={colors.textFaint}
                                    />
                                </View>
                            ) : (
                                <>
                                    <Text style={styles.txTitle}>Transactions</Text>
                                    <View style={styles.txActions}>
                                        <Pressable onPress={() => setSearchOpen(true)} hitSlop={8} accessibilityLabel="Search transactions">
                                            <Search size={19} color={colors.textMuted} />
                                        </Pressable>
                                        <Pressable
                                            onPress={() => setSortOrder((s) => (s === 'desc' ? 'asc' : 'desc'))}
                                            hitSlop={8}
                                            accessibilityLabel="Toggle sort order"
                                        >
                                            <ArrowUpDown size={19} color={sortOrder === 'asc' ? colors.blue : colors.textMuted} />
                                        </Pressable>
                                    </View>
                                </>
                            )}
                        </Animated.View>

                        {isError && !!data && <OfflineNotice style={{ marginHorizontal: 0 }} />}
                        {isError && !data && (
                            <View style={styles.errorCard}>
                                <Text style={styles.errorTitle}>Couldn’t load the ledger</Text>
                                <Text style={styles.errorBody}>{(error as Error)?.message}</Text>
                            </View>
                        )}
                        </>)}
                    </View>
                }
                renderItem={({ item }) => (
                    <Animated.View style={[styles.dayBlock, shift]}>
                        <Text style={styles.dayLabel}>{item.dateLabel}</Text>
                        <View style={styles.dayCard}>
                            {item.items.map((r, i) => (
                                <View key={`${r.kind}-${r.id}`}>
                                    {r.kind === 'entry'
                                        ? <TransactionRow entry={r.e} markUnclassified={unclassified.personal} onPress={() => router.push(`/wallet/entry/${r.id}`)} />
                                        : <CaptureRow capture={r.c} onPress={() => router.push(`/wallet/capture/${r.c.id}` as any)} />}
                                    {i < item.items.length - 1 && <View style={styles.divider} />}
                                </View>
                            ))}
                        </View>
                    </Animated.View>
                )}
                ListEmptyComponent={
                    group !== 'VIRTUAL' && !isLoading && (!isError || !!data) ? (
                        isInactiveWallet ? (
                            <TourTarget id="wallet-activate"><View style={styles.inactiveCard}>
                                <View style={styles.inactiveIconBox}>
                                    <AlertCircle size={24} color="#D97706" />
                                </View>
                                <View style={styles.inactiveInfo}>
                                    <Text style={styles.inactiveTitle}>{isPersonalOrgName(organizationName) ? 'Your wallet isn’t on yet' : 'Your Wallet is Inactive'}</Text>
                                    <Text style={styles.inactiveSub}>
                                        {walletStatus?.poolAvailable || walletStatus?.linked
                                            ? 'You skipped wallet activation during setup. Activate your wallet now to complete account setup and start receiving payments.'
                                            : isPersonalOrgName(organizationName) ? 'Send our team a message and we’ll turn it on for you. Then you can add money, send it and pay bills.'
                                            : 'An account has not been provisioned for your organization yet. Contact our team to have your wallet provisioned.'}
                                    </Text>
                                </View>
                                {walletStatus?.poolAvailable || walletStatus?.linked ? (
                                    <Pressable
                                        style={({ pressed }) => [styles.activateBtn, { opacity: pressed ? 0.85 : 1 }]}
                                        onPress={() => router.push('/onboarding')}
                                    >
                                        <Text style={styles.activateBtnText}>Activate Now →</Text>
                                    </Pressable>
                                ) : (
                                    <Pressable
                                        style={({ pressed }) => [styles.contactBtn, { opacity: pressed ? 0.85 : 1 }]}
                                        onPress={() => Linking.openURL(`mailto:masterfees101@gmail.com?subject=Wallet%20Activation%20Request%20-%20${encodeURIComponent(organizationName || 'My Business')}`)}
                                    >
                                        <Mail size={14} color="#FFFFFF" />
                                        <Text style={styles.contactBtnText}>Contact Team</Text>
                                    </Pressable>
                                )}
                            </View></TourTarget>
                        ) : (
                            <View style={styles.empty}>
                                <Text style={styles.emptyText}>
                                    {search ? 'No transactions match that search.' : 'No transactions yet.'}
                                </Text>
                            </View>
                        )
                    ) : undefined
                }
            />
            <MomoReviewModal
                capture={reviewing}
                busy={book.isPending}
                onClose={() => setReviewing(null)}
                onConfirm={(choice) => { if (reviewing) book.mutate({ id: reviewing.id, occurredAt: reviewing.occurred_at, ...choice }); setReviewing(null); }}
            />
            <AskSheet />
        </View>
    );
}

const Action: React.FC<{ icon: any; label: string; onPress: () => void }> = ({ icon: Icon, label, onPress }) => (
    <Pressable
        onPress={onPress}
        style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}
        accessibilityRole="button"
    >
        <Icon size={16} color="#000000" strokeWidth={1.5} />
        <Text style={styles.actionText}>{label}</Text>
    </Pressable>
);

const styles = StyleSheet.create({
    // Same inset and frame as the action bar and transaction cards; sits 12 from the wallet card so the two read as one group, with a wider gap above the transactions.
    classifyCard: {
        marginHorizontal: 20, marginTop: 12, backgroundColor: colors.surface, borderRadius: 18,
        borderWidth: 1, borderColor: colors.border, paddingHorizontal: 16, paddingVertical: 16, gap: 8,
    },
    classifyHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
    classifyTitle: { flex: 1, fontFamily: fonts.advercaseRegular, fontSize: 18, color: '#141A2E' },
    classifyBadge: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: '#E11D1D', alignItems: 'center', justifyContent: 'center' },
    classifyBadgeText: { fontFamily: fonts.bodyBold, fontSize: 11, color: '#FFFFFF' },
    classifySub: { fontFamily: fonts.body, fontSize: 12, color: '#3A3A3A', lineHeight: 17 },
    classifyBtn: { marginTop: 4, height: 40, borderRadius: 8, backgroundColor: '#141A2E', alignItems: 'center', justifyContent: 'center' },
    classifyBtnText: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#FFFFFF' },
    root: { flex: 1, backgroundColor: colors.canvasAlt },
    list: { paddingBottom: 120 },
    title: { fontFamily: fonts.advercase, fontSize: 30, color: '#000000', paddingHorizontal: 20, marginBottom: 14 },
    titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, marginBottom: 14 },
    savingsBtn: {
        height: 40, paddingLeft: 12, paddingRight: 16, borderRadius: 20, backgroundColor: colors.surface,
        borderWidth: 1, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', gap: 7,
    },
    savingsText: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#000000' },
    segment: {
        flexDirection: 'row', marginHorizontal: 20, marginBottom: 18, padding: 4,
        backgroundColor: colors.chipActiveBg, borderRadius: radius.pill,
    },
    segmentBtn: { flex: 1, paddingVertical: 9, borderRadius: radius.pill, alignItems: 'center' },
    segmentIndicator: {
        borderRadius: radius.pill,
        backgroundColor: colors.surface,
        shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 1,
    },
    segmentText: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.textMuted },
    segmentTextActive: { color: colors.text },
    carousel: { paddingHorizontal: 20, gap: CARD_GAP },
    cardSkeleton: {
        height: CARD_HEIGHT, marginHorizontal: 20, borderRadius: 18,
        backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center',
    },
    actionBar: {
        flexDirection: 'row', alignItems: 'center', marginHorizontal: 20, marginTop: 12,
        backgroundColor: colors.surface, borderRadius: radius.md,
        borderWidth: 1, borderColor: colors.borderStrong, paddingVertical: 15, paddingHorizontal: 10,
    },
    action: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
    actionText: { fontFamily: fonts.bodyMedium, fontSize: 14, color: '#000000' },
    actionDivider: { width: 1, height: 20, backgroundColor: colors.borderStrong },
    txHeader: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        paddingHorizontal: 22, paddingTop: 34, paddingBottom: 8, minHeight: 74,
    },
    txTitle: { fontFamily: fonts.bodyBold, fontSize: 20, color: colors.text },
    txActions: { flexDirection: 'row', gap: 18 },
    searchRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
    searchInput: {
        flex: 1, fontFamily: fonts.body, fontSize: 14, color: colors.text,
        backgroundColor: colors.surface, borderRadius: radius.md,
        paddingHorizontal: 14, paddingVertical: 9,
        borderWidth: 1, borderColor: colors.border,
    },
    dayBlock: { paddingHorizontal: 20, marginBottom: 12 },
    dayLabel: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#000000', paddingHorizontal: 6, marginBottom: 8 },
    dayCard: {
        backgroundColor: colors.surface, borderRadius: 18, paddingHorizontal: 16,
        borderWidth: 1, borderColor: colors.border,
    },
    divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
    empty: { paddingVertical: 56, alignItems: 'center' },
    emptyText: { fontFamily: fonts.body, fontSize: 14, color: colors.textFaint },
    errorCard: {
        marginHorizontal: 20, backgroundColor: colors.surface, borderRadius: radius.md,
        padding: 16, borderWidth: 1, borderColor: colors.danger,
    },
    errorTitle: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.danger },
    errorBody: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, marginTop: 6, lineHeight: 19 },
    inactiveCard: {
        marginHorizontal: 20,
        marginBottom: 16,
        padding: 16,
        backgroundColor: '#FFFBEB',
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: '#FDE68A',
        gap: 12,
    },
    inactiveIconBox: {
        width: 40,
        height: 40,
        borderRadius: radius.md,
        backgroundColor: '#FEF3C7',
        alignItems: 'center',
        justifyContent: 'center',
    },
    inactiveInfo: {
        gap: 4,
    },
    inactiveTitle: {
        fontFamily: fonts.bodyBold,
        fontSize: 15,
        color: '#000000',
    },
    inactiveSub: {
        fontFamily: fonts.body,
        fontSize: 13,
        color: colors.textMuted,
        lineHeight: 18,
    },
    activateBtn: {
        backgroundColor: colors.blue,
        paddingVertical: 10,
        paddingHorizontal: 16,
        borderRadius: radius.pill,
        alignItems: 'center',
        justifyContent: 'center',
        alignSelf: 'flex-start',
    },
    activateBtnText: {
        fontFamily: fonts.bodyBold,
        fontSize: 13,
        color: '#FFFFFF',
    },
    contactBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: '#0B57D0',
        paddingVertical: 10,
        paddingHorizontal: 16,
        borderRadius: radius.pill,
        alignSelf: 'flex-start',
    },
    contactBtnText: {
        fontFamily: fonts.bodyBold,
        fontSize: 13,
        color: '#FFFFFF',
    },
});
