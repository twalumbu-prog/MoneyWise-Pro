import { useCallback, useEffect, useState } from 'react';
import {
    View, Text, ScrollView, Pressable, StyleSheet, TextInput, KeyboardAvoidingView, RefreshControl,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { Inbox, ArrowDownToLine, ArrowLeftRight, ArrowUp, Mic, Sprout, Settings, Users } from 'lucide-react-native';
import { AnimatedSegmented, AnimatedTabContent } from '../components/AnimatedTabs';
import { GrowPanel, useGrowSettings } from '../components/grow/GrowPanel';
import { useGrowNews } from '../components/grow/useGrowSeen';
import { useDictation } from '../hooks/useDictation';
import { VoiceWave } from '../components/assistant/VoiceWave';
import { TourTarget } from '../components/walkthrough/TourTarget';
import { AccountsCard } from '../components/home/AccountsCard';
import { HomeInsightsCard } from '../components/home/HomeInsightsCard';
import { PartnerApprovalsCard } from '../components/home/PartnerApprovalsCard';
import { OtherServicesCard } from '../components/home/OtherServicesCard';
import { QuickActionsCard } from '../components/home/QuickActionsCard';
import { ReceiveMoneySheet } from '../components/home/ReceiveMoneySheet';
import { QuickAddMenu } from '../components/home/QuickAddSheet';
import { cardShadow } from '../components/home/HomeCard';
import { useAuth } from '../context/AuthContext';
import { isRequestorRole } from 'core';
import { usePersonalOnboarding } from '../hooks/usePersonalOnboarding';
import { usePersonalAccount } from '../hooks/usePersonalAccount';
import { UserAvatar } from '../components/UserAvatar';
import { HeaderCount } from '../components/HeaderCount';
import { StreakChip } from '../engagement/StreakChip';
import { useFriendRequests } from '../engagement/FriendRequests';
import { AccountMenuSheet } from '../components/requisitions/AccountMenuSheet';
import { WalkthroughCard } from '../components/walkthrough/WalkthroughCard';
import { FinishSetupCard } from '../components/onboarding/personal/FinishSetupCard';
import { useAttentionCount } from '../hooks/useBadgeSync';
import { queueAssistantPrompt } from '../lib/assistantHandoff';
import { useTabBarSpace } from '../components/navigation/GlassTabBar';
import { setJoinedBar } from '../components/navigation/joinedBar';
import { hasLiquidGlass, useSystemTabBar } from '../theme/platform';
import { GlassDock } from '../components/home/GlassDock';
import { DailyBrief } from '../components/home/DailyBrief';
import { colors, fonts, radius } from '../theme/tokens';
import { useGrowRequest } from '../lib/goToGrow';

type HomeMode = 'home' | 'grow';

/**
 * Home — a MoneyWise personal account's first tab, with a Home | Grow toggle under the header. Home: the wallets and their balances, Receive / Send, where this month's money went,
 * the other services, and a box to ask the Assistant anything. Grow: the net-worth plan. The header stays; only its title changes. The Inbox (requests and notifications) is behind the bell.
 */
export function HomeScreen() {
    const barSpace = useTabBarSpace();
    const systemBar = useSystemTabBar();
    const insets = useSafeAreaInsets();
    const router = useRouter();
    const qc = useQueryClient();
    const attention = useAttentionCount();
    const friendRequests = useFriendRequests().data?.incoming.length ?? 0;
    const { userName, userRole } = useAuth();
    // The person's own picture: the photo or character they chose, else the sign-in photo, else their initial.
    const { logoUrl, isPersonal } = usePersonalAccount();
    // MoneyWise Pro (business) accounts get the same Home without the personal, social parts: Friends, partner approvals, streaks.
    // Grow is there for them too, worded for a business: the same plan, chart and month cards.
    const isPro = !isPersonal;
    const { state: profileState } = usePersonalOnboarding();
    const myAvatar = logoUrl ?? profileState?.profile.avatarUrl ?? profileState?.profile.providerPhotoUrl ?? null;
    const myName = [profileState?.profile.firstName, profileState?.profile.lastName].filter(Boolean).join(' ') || userName || 'You';
    const [receiveOpen, setReceiveOpen] = useState(false);
    const [quickAddOpen, setQuickAddOpen] = useState(false);
    const [accountMenuOpen, setAccountMenuOpen] = useState(false);
    const [question, setQuestion] = useState('');
    const [refreshing, setRefreshing] = useState(false);
    const [modeState, setMode] = useState<HomeMode>('home');
    // Staff who only raise requests don't see the business's figures.
    const canGrow = !isPro || !isRequestorRole(userRole);
    const mode: HomeMode = canGrow ? modeState : 'home';
    // A finished money task lands here on Grow.
    useGrowRequest(useCallback(() => setMode('grow'), []));
    const navigation = useNavigation();
    // With the custom tab bar, the Assistant box and the bar read as one card while Home (not Grow) is showing.
    const joined = !systemBar && mode === 'home';
    useFocusEffect(useCallback(() => { setJoinedBar(joined); return () => setJoinedBar(false); }, [joined]));
    const { hasPlan: growHasPlan, openSettings: openGrowSettings } = useGrowSettings();
    // A blue dot on the toggle: Grow's figures have moved since it was last opened.
    const growNews = useGrowNews() && mode !== 'grow';

    // Grow takes the whole screen: the bottom tab bar goes away while it shows (and always returns).
    useEffect(() => {
        navigation.setOptions({ tabBarStyle: mode === 'grow' ? { display: 'none' } : undefined });
        return () => navigation.setOptions({ tabBarStyle: undefined });
    }, [mode, navigation]);
    const { listening, level, toggle: toggleDictation, stop: stopDictation } = useDictation(question, setQuestion);

    const ask = () => {
        // Sending (by the button or the keyboard's Send key) closes the microphone, so nothing is dictated into the cleared box.
        stopDictation();
        const q = question.trim();
        if (!q) return;
        queueAssistantPrompt(q);
        setQuestion('');
        router.navigate('/bi');
    };

    // iOS 26: a glass sheet of our own that reaches behind the system bar, so the two look like one piece.
    const glass = hasLiquidGlass();
    const assistantRow = (
        <>
        <TextInput
            style={styles.assistantInput}
            value={question}
            onChangeText={setQuestion}
            placeholder="Ask me to do anything"
            placeholderTextColor={glass ? colors.textFaint : '#D6D3D1'}
            returnKeyType="send"
            onSubmitEditing={ask}
            accessibilityLabel="Ask the Assistant"
        />
        <Pressable
            style={[styles.mic, listening && styles.micListening]}
            onPress={toggleDictation}
            accessibilityRole="button"
            accessibilityLabel={listening ? 'Stop dictation' : 'Dictate'}
        >
            {listening ? <VoiceWave level={level} /> : <Mic size={15} color={colors.textMuted} />}
        </Pressable>
        <Pressable onPress={ask} disabled={!question.trim()} style={[styles.send, !question.trim() && styles.sendDisabled]} accessibilityRole="button" accessibilityLabel="Send to the Assistant">
            <ArrowUp size={17} color="#FFFFFF" />
        </Pressable>
        </>
    );

    const onRefresh = useCallback(async () => {
        setRefreshing(true);
        await Promise.all([
            qc.invalidateQueries({ queryKey: ['cashbook-entries', 'overview'] }),
            qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('home-') }),
            qc.invalidateQueries({ queryKey: ['requisitions'] }),
            qc.invalidateQueries({ queryKey: ['savings'] }),
            qc.invalidateQueries({ queryKey: ['badge-total'] }),
            ...['progress', 'leaderboard', 'challenge-path', 'friend-requests'].map((k) => qc.invalidateQueries({ queryKey: [k] })),
            qc.invalidateQueries({ queryKey: ['momo-capture', 'list'] }),
        ]);
        setRefreshing(false);
    }, [qc]);

    return (
        <View style={{ flex: 1 }}>
        <KeyboardAvoidingView style={[styles.root, mode === 'grow' && { backgroundColor: '#FFFFFF' }, { paddingTop: insets.top }]} behavior="padding">
            <View style={styles.header}>
                {/* The emoji sits in its own Text in the system font: inside the title's custom font Android drew it over the word. */}
                <View style={styles.titleRow}>
                    {mode !== 'grow' && !isPro && <Text style={styles.titleEmoji}>📮</Text>}
                    <Text style={styles.title}>{mode === 'grow' ? 'Grow' : 'Home'}</Text>
                </View>
                {/* One white pill: the actions, then the account avatar */}
                <View style={styles.pill}>
                    {!isPro && <StreakChip />}
                    {mode === 'grow' ? (
                        growHasPlan ? (
                            <Pressable style={({ pressed }) => [styles.pillBtn, pressed && styles.pillBtnPressed]} onPress={openGrowSettings} accessibilityRole="button" accessibilityLabel="Grow plan settings">
                                <Settings size={20} color={colors.textMuted} />
                            </Pressable>
                        ) : null
                    ) : (
                        <>
                            {/* Straight to your partners and friends, without going through Menu */}
                            {!isPro && <Pressable style={({ pressed }) => [styles.pillBtn, pressed && styles.pillBtnPressed]} onPress={() => router.push('/couple' as any)} accessibilityRole="button" accessibilityLabel={friendRequests > 0 ? `Friends, ${friendRequests} request${friendRequests === 1 ? '' : 's'}` : 'Friends'}>
                                <Users size={20} color={colors.textMuted} />
                                {friendRequests > 0 && <HeaderCount value={friendRequests} color={colors.danger} />}
                            </Pressable>}
                            <Pressable style={({ pressed }) => [styles.pillBtn, pressed && styles.pillBtnPressed]} onPress={() => router.navigate('/inbox')} accessibilityRole="button" accessibilityLabel={attention > 0 ? `Inbox, ${attention} need attention` : 'Inbox'}>
                                <Inbox size={20} color={colors.textMuted} />
                                {attention > 0 && <HeaderCount value={attention} color={colors.danger} />}
                            </Pressable>
                        </>
                    )}
                    <Pressable style={styles.avatarBtn} onPress={() => setAccountMenuOpen(true)} accessibilityRole="button" accessibilityLabel="Account and Organizations">
                        <UserAvatar url={myAvatar} name={myName} size={40} />
                    </Pressable>
                </View>
            </View>

            {/* Home | Grow */}
            {canGrow && <View style={styles.toggleWrap}>
                <AnimatedSegmented
                    value={mode}
                    onChange={(v) => setMode(v as HomeMode)}
                    trackStyle={styles.segment}
                    indicatorStyle={styles.segmentIndicator}
                    itemStyle={styles.segmentBtn}
                    items={(['home', 'grow'] as HomeMode[]).map((v) => ({
                        value: v,
                        content: (
                            <View style={styles.segmentInner}>
                                {v === 'grow' && <Sprout size={15} color={mode === 'grow' ? '#16A34A' : colors.textMuted} />}
                                <Text style={[styles.segmentText, mode === v && styles.segmentTextActive]}>{v === 'home' ? 'Home' : 'Grow'}</Text>
                                {v === 'grow' && growNews && <View style={styles.newsDot} accessibilityLabel="New changes" />}
                            </View>
                        ),
                    }))}
                />
            </View>}

            <AnimatedTabContent tabKey={mode} index={mode === 'grow' ? 1 : 0} style={{ flex: 1 }}>
            {mode === 'grow' ? (
                <GrowPanel embedded />
            ) : (
            <View style={{ flex: 1 }}>
            <ScrollView
                style={{ flex: 1 }}
                contentContainerStyle={[styles.scroll, { paddingBottom: 96 + barSpace }]}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.blue} />}
            >
                {!isPro && <FinishSetupCard />}
                <WalkthroughCard />
                <AccountsCard />

                <View style={styles.quick}>
                    <Pressable onPress={() => setReceiveOpen(true)} style={({ pressed }) => [styles.quickHalf, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel="Receive money">
                        <ArrowDownToLine size={16} color="#000000" strokeWidth={1.8} />
                        <Text style={styles.quickText}>Receive Money</Text>
                    </Pressable>
                    <View style={styles.quickDivider} />
                    <TourTarget id="inbox-new" style={{ flex: 1 }}>
                        <Pressable onPress={() => router.push('/requisition/new')} style={({ pressed }) => [styles.quickHalf, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel={isPro ? 'New request' : 'Send money'}>
                            <ArrowLeftRight size={16} color="#000000" strokeWidth={1.8} />
                            <Text style={styles.quickText}>{isPro ? 'New Request' : 'Send Money'}</Text>
                        </Pressable>
                    </TourTarget>
                </View>

                {!isPro && <PartnerApprovalsCard />}

                <HomeInsightsCard />
                {isPro ? <QuickActionsCard /> : <OtherServicesCard />}
            </ScrollView>

            {!glass && (
                <View style={[styles.assistantWrap, joined ? styles.assistantWrapJoined : null, { bottom: joined ? barSpace - 4 : barSpace }]}>
                    <View style={[styles.assistant, joined && styles.assistantJoined]}>{assistantRow}</View>
                </View>
            )}
            </View>
            )}
            </AnimatedTabContent>

            {/* The + and the bubble menu that grows out of it (Home only, not Grow) */}
            {mode === 'home' && <QuickAddMenu open={quickAddOpen} onOpenChange={setQuickAddOpen} bottom={barSpace + 50} pro={isPro} />}
            <ReceiveMoneySheet visible={receiveOpen} onClose={() => setReceiveOpen(false)} />
            <AccountMenuSheet visible={accountMenuOpen} onClose={() => setAccountMenuOpen(false)} />
            <DailyBrief name={myName} />
        </KeyboardAvoidingView>
        {/* Outside the sliding Home | Grow content: Liquid Glass doesn't draw inside a view that fades in. */}
        {glass && mode === 'home' && !quickAddOpen && <GlassDock>{assistantRow}</GlassDock>}
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvas },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 12, marginBottom: 4 },
    title: { fontFamily: fonts.advercase, fontSize: 30, color: '#000000' },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
    titleEmoji: { fontSize: 24, lineHeight: 32 },
    actions: { flexDirection: 'row', gap: 8 },
    iconSlot: { width: 40, height: 40 },
    toggleWrap: { paddingHorizontal: 20, paddingBottom: 12 },
    segment: { flexDirection: 'row', padding: 4, backgroundColor: colors.chipActiveBg, borderRadius: radius.pill },
    segmentBtn: { flex: 1, paddingVertical: 9, borderRadius: radius.pill, alignItems: 'center' },
    segmentIndicator: {
        borderRadius: radius.pill, backgroundColor: colors.surface,
        shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 1,
    },
    segmentInner: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    segmentText: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.textMuted },
    segmentTextActive: { color: colors.text },
    newsDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: colors.blue },
    // Exactly the Inbox page's header buttons: 40pt circles, hairline border, 18pt icon.
    pill: {
        flexDirection: 'row', alignItems: 'center', gap: 2, height: 48, paddingLeft: 6, paddingRight: 4, borderRadius: 24,
        backgroundColor: '#FFFFFF', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(0,0,0,0.06)',
    },
    pillBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
    pillBtnPressed: { backgroundColor: '#E4E4E7', transform: [{ scale: 0.95 }] },
    avatarBtn: { width: 40, height: 40, borderRadius: 20, overflow: 'hidden' },
    iconBtn: {
        width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface,
        borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center',
    },
    badge: {
        position: 'absolute', top: -4, right: -4, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4,
        backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.canvas,
    },
    badgeText: { fontFamily: fonts.bodyBold, fontSize: 10, color: '#FFFFFF' },
    scroll: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 96, gap: 16 },
    quick: {
        flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFFFF', borderRadius: 24, borderWidth: 1, borderColor: '#E4E4E7', minHeight: 64,
        ...cardShadow,
    },
    quickHalf: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 20 },
    quickText: { fontFamily: fonts.bodyMedium, fontSize: 14, color: '#000000' },
    quickDivider: { width: StyleSheet.hairlineWidth * 2, height: 22, backgroundColor: '#D4D4D4' },
    // Same look as the Schedules + button; sits just above the Assistant box, on the right.
    fab: {
        position: 'absolute', right: 20, bottom: 88, width: 56, height: 56, borderRadius: 28,
        backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center',
        shadowColor: colors.blue, shadowOpacity: 0.35, shadowRadius: 8, shadowOffset: { width: 0, height: 4 },
        elevation: 6,
    },
    assistantWrap: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 },
    assistantWrapJoined: { paddingHorizontal: 14, paddingBottom: 0 },
    assistantJoined: { borderBottomLeftRadius: 0, borderBottomRightRadius: 0, borderBottomWidth: 0, shadowOpacity: 0, elevation: 0 },
    assistant: {
        flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#FFFFFF', borderRadius: 32, minHeight: 56, paddingLeft: 24, paddingRight: 11,
        borderWidth: 1, borderColor: 'rgba(0,0,0,0.05)', ...cardShadow,
    },
    assistantInput: { flex: 1, fontFamily: fonts.body, fontSize: 14, color: colors.text, paddingVertical: 10, letterSpacing: 0 },
    // The Assistant composer's own mic and send buttons.
    mic: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.canvasAlt, alignItems: 'center', justifyContent: 'center' },
    micListening: { backgroundColor: '#EF4444' },
    send: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
    sendDisabled: { opacity: 0.3 },
});
