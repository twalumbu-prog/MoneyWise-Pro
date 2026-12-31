import { View, Text, ScrollView, Pressable, StyleSheet, Alert, Linking, Image } from 'react-native';
import { useTourReady, useTourScroll } from '../../src/lib/tour';
import { TourTarget } from '../../src/components/walkthrough/TourTarget';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useState } from 'react';
import { useRouter } from 'expo-router';
import {
    ShieldCheck, GraduationCap, ShoppingBag, LayoutGrid, TrendingUp, Landmark, Store,
    User, Settings as SettingsIcon, Users, LogOut, Plug, FolderTree, FileText, Lock, UserX, SlidersHorizontal, Nfc,
    MessageSquareText, Trophy, Gift, Heart,
} from 'lucide-react-native';
import { userService, investmentService, rewardsService } from 'core';
import { useQuery } from '@tanstack/react-query';
import { AskSheet } from '../../src/components/assistant/AskSheet';
import { useAuth } from '../../src/context/AuthContext';
import { captureElsewhere, clearCaptureDevice } from '../../src/lib/momoCapture';
import { usePersonalAccount } from '../../src/hooks/usePersonalAccount';
import { OtherServiceIcon } from '../../src/components/icons/OtherServiceIcon';
import { SegmentedToggle } from '../../src/components/rewards/RewardsUI';
import { AnimatedTabContent } from '../../src/components/AnimatedTabs';
import { RewardsTab, REWARDS_OVERVIEW_KEY } from '../../src/components/rewards/RewardsTab';
import { colors, fonts, radius } from '../../src/theme/tokens';
import { useTabBarSpace } from '../../src/components/navigation/GlassTabBar';
import { AppVersionRow } from '../../src/components/AppUpdate';

/**
 * The Menu tab, mirroring apps/web/src/pages/Menu.tsx exactly: a profile
 * card, the Other Services grid, then settings — no separate queues section
 * (Approvals/Disbursements/Vouchers aren't on web's Menu either).
 */
export default function MenuScreen() {
    const barSpace = useTabBarSpace();
    const insets = useSafeAreaInsets();
    const router = useRouter();
    const { user, userRole, userName, organizationName, signOut } = useAuth();

    const { isPersonal, logoUrl } = usePersonalAccount();
    // A picture that can't be loaded falls back to the placeholder rather than an empty gray circle.
    const [failedLogo, setFailedLogo] = useState<string | null>(null);

    // General (settings, as always) or Rewards. The blue dot says a reward is ready to redeem.
    const [tab, setTab] = useState<'general' | 'rewards'>('general');
    const { data: rewards } = useQuery({ queryKey: REWARDS_OVERVIEW_KEY, queryFn: () => rewardsService.overview(), staleTime: 60_000, retry: false });
    const rewardReady = !!rewards?.businesses.some((b) => b.rewardReady && b.redeemable);

    // Only an admin of an investment company has investor deposits to forward.
    const { data: payoutSettings } = useQuery({
        queryKey: ['investor-payout-settings'],
        queryFn: () => investmentService.getPayoutSettings(),
        enabled: userRole === 'ADMIN' && !isPersonal,
        staleTime: 5 * 60_000,
    });

    const confirmDeleteAccount = () =>
        Alert.alert(
            'Delete your account?',
            'This permanently removes your login and personal details. Financial records kept by your organisation for its books are retained without your name. This cannot be undone.',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Continue',
                    style: 'destructive',
                    onPress: () =>
                        Alert.alert('Are you absolutely sure?', 'Your account will be deleted immediately.', [
                            { text: 'Cancel', style: 'cancel' },
                            {
                                text: 'Delete my account',
                                style: 'destructive',
                                onPress: async () => {
                                    try {
                                        await userService.deleteMyAccount();
                                    } catch (e: any) {
                                        Alert.alert('Could not delete account', e?.message || 'Please try again.');
                                        return;
                                    }
                                    if (!captureElsewhere()) clearCaptureDevice();
                                    try { await signOut(); } finally { router.replace('/(auth)/login'); }
                                },
                            },
                        ]),
                },
            ],
        );

    useTourReady(['menu-learn', 'menu-services', 'menu-invest', 'menu-general', 'menu-team'], () => setTab('general'));
    const tourScroll = useTourScroll('/menu');

    const allServices = [
        { icon: ShieldCheck, label: 'Audit', go: () => router.push('/audit'), proOnly: true },
        { icon: ShoppingBag, label: 'Products', go: () => router.push('/products'), proOnly: true },
        { icon: LayoutGrid, label: 'Apps', go: () => router.push('/apps'), proOnly: true },
        { icon: TrendingUp, label: 'Invest', go: () => router.push('/apps/invest'), proOnly: false },
        { icon: Landmark, label: 'Loans', go: () => router.push('/loans' as any), proOnly: false },
        { icon: Store, label: 'Marketplace', go: () => router.push('/marketplace' as any), proOnly: false },
    ];

    const services = isPersonal ? allServices.filter((s) => !s.proOnly) : allServices;

    return (
        <View style={styles.root}>
        <ScrollView style={styles.root} {...tourScroll} contentContainerStyle={[styles.scroll, { paddingTop: insets.top + 12, paddingBottom: barSpace + 24 }]}>
            <Text style={styles.title}>Menu</Text>

            <Pressable style={({ pressed }) => [styles.profileCard, pressed && { opacity: 0.7 }]} onPress={() => router.push((isPersonal ? '/settings/general' : '/settings/profile') as any)} accessibilityRole="button" accessibilityLabel="Open my profile">
                {logoUrl && logoUrl !== failedLogo ? (
                    <Image source={{ uri: logoUrl }} style={isPersonal ? styles.avatarPersonalImg : styles.avatarImg} onError={() => setFailedLogo(logoUrl)} />
                ) : (
                    <View style={isPersonal ? styles.avatarPersonal : styles.avatar}><User size={isPersonal ? 34 : 26} color={colors.textMuted} /></View>
                )}
                <View style={styles.profileMain}>
                    {isPersonal ? (
                        <>
                            <Text style={styles.orgName} numberOfLines={1}>
                                {userName || user?.email?.split('@')[0] || 'Personal User'}
                            </Text>
                            <Text style={styles.email} numberOfLines={1}>
                                {user?.email || ''}
                            </Text>
                        </>
                    ) : (
                        <>
                            <Text style={styles.orgName} numberOfLines={1}>
                                {organizationName || 'My Business'}
                            </Text>
                            <Text style={styles.role}>{userRole ?? ''}</Text>
                            <Text style={styles.email} numberOfLines={1}>
                                {userName || user?.email}
                            </Text>
                        </>
                    )}
                </View>
            </Pressable>

            <SegmentedToggle
                value={tab} onChange={setTab}
                options={[{ value: 'general', label: 'General', icon: SettingsIcon }, { value: 'rewards', label: 'Rewards', icon: Trophy, dot: rewardReady }]}
            />

            <AnimatedTabContent tabKey={tab} index={tab === 'rewards' ? 1 : 0} style={{ gap: 14 }}>
            {tab === 'rewards' ? <RewardsTab /> : (<>
            <TourTarget id="menu-services"><View style={styles.card}>
                <Text style={styles.cardTitle}>Other Services</Text>
                <View style={styles.grid}>
                    {services.map((s) => {
                        const Icon = s.icon;
                        return (
                            <TourTarget key={s.label} id={`menu-${s.label.toLowerCase()}`} style={{ width: '31%', flexGrow: 1 }}>
                                <Pressable
                                    onPress={s.go}
                                    style={({ pressed }) => [styles.gridItem, { width: '100%' }, pressed && { opacity: 0.6 }]}
                                >
                                    <OtherServiceIcon><Icon size={22} color="#FFFFFF" strokeWidth={2} /></OtherServiceIcon>
                                    <Text style={styles.gridLabel}>{s.label}</Text>
                                </Pressable>
                            </TourTarget>
                        );
                    })}
                </View>
            </View></TourTarget>

            <View style={styles.card}>
                <Text style={styles.cardTitle}>Settings</Text>
                <TourTarget id="menu-learn"><Pressable onPress={() => router.push('/learn' as any)} style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]} accessibilityRole="button">
                    <GraduationCap size={18} color={colors.blue} />
                    <View style={styles.rowMain}>
                        <Text style={styles.rowLabel}>Learn</Text>
                        <Text style={styles.rowSub}>{isPersonal ? 'Short lessons, and anything left to set up' : 'Short lessons on using MoneyWise'}</Text>
                    </View>
                </Pressable></TourTarget>
                {isPersonal ? (
                    <TourTarget id="menu-general"><Pressable onPress={() => router.push('/settings/general')} style={({ pressed }) => [styles.row, styles.rowBorder, pressed && { opacity: 0.6 }]}>
                        <User size={18} color={colors.blue} />
                        <View style={styles.rowMain}>
                            <Text style={styles.rowLabel}>My Profile</Text>
                            <Text style={styles.rowSub}>Photo, account details & where you get paid</Text>
                        </View>
                    </Pressable></TourTarget>
                ) : <Pressable
                    onPress={() => router.push('/settings/profile')}
                    style={({ pressed }) => [styles.row, styles.rowBorder, pressed && { opacity: 0.6 }]}
                >
                    <User size={18} color={colors.blue} />
                    <View style={styles.rowMain}>
                        <Text style={styles.rowLabel}>My Profile</Text>
                        <Text style={styles.rowSub}>Your account & disbursement details</Text>
                    </View>
                </Pressable>}
                <Pressable
                    onPress={() => router.push('/tap' as any)}
                    style={({ pressed }) => [styles.row, styles.rowBorder, pressed && { opacity: 0.6 }]}
                >
                    <Nfc size={18} color={colors.blue} />
                    <View style={styles.rowMain}>
                        <Text style={styles.rowLabel}>Tap to pay</Text>
                        <Text style={styles.rowSub}>Pay or get paid by other MoneyWise users</Text>
                    </View>
                </Pressable>
                {isPersonal && (
                    <Pressable
                        onPress={() => router.push('/couple' as any)}
                        style={({ pressed }) => [styles.row, styles.rowBorder, pressed && { opacity: 0.6 }]}
                    >
                        <Heart size={18} color={colors.blue} />
                        <View style={styles.rowMain}>
                            <Text style={styles.rowLabel}>Partners</Text>
                            <Text style={styles.rowSub}>Couple and friends: share only what you choose</Text>
                        </View>
                    </Pressable>
                )}
                {isPersonal && (
                    <Pressable
                        onPress={() => router.push('/settings/preferences')}
                        style={({ pressed }) => [styles.row, styles.rowBorder, pressed && { opacity: 0.6 }]}
                    >
                        <SlidersHorizontal size={18} color={colors.blue} />
                        <View style={styles.rowMain}>
                            <Text style={styles.rowLabel}>Preferences</Text>
                            <Text style={styles.rowSub}>Notifications, AI models & salary</Text>
                        </View>
                    </Pressable>
                )}
                <Pressable
                    onPress={() => router.push('/settings/momo-capture')}
                    style={({ pressed }) => [styles.row, styles.rowBorder, pressed && { opacity: 0.6 }]}
                >
                    <MessageSquareText size={18} color={colors.blue} />
                    <View style={styles.rowMain}>
                        <Text style={styles.rowLabel}>Mobile money and bank messages</Text>
                        <Text style={styles.rowSub}>Record transactions from messages on this phone</Text>
                    </View>
                </Pressable>
                {!isPersonal && ['ADMIN', 'ACCOUNTANT', 'CASHIER'].includes(userRole ?? '') && (
                    <Pressable
                        onPress={() => router.push('/settings/customer-rewards')}
                        style={({ pressed }) => [styles.row, styles.rowBorder, pressed && { opacity: 0.6 }]}
                    >
                        <Gift size={18} color={colors.blue} />
                        <View style={styles.rowMain}>
                            <Text style={styles.rowLabel}>Customer rewards</Text>
                            <Text style={styles.rowSub}>Reward rules & customer vouchers</Text>
                        </View>
                    </Pressable>
                )}
                <Pressable
                    onPress={() => router.push('/settings/security')}
                    style={({ pressed }) => [styles.row, styles.rowBorder, pressed && { opacity: 0.6 }]}
                >
                    <Lock size={18} color={colors.blue} />
                    <View style={styles.rowMain}>
                        <Text style={styles.rowLabel}>Security</Text>
                        <Text style={styles.rowSub}>App PIN, Face ID & fingerprint</Text>
                    </View>
                </Pressable>
                <Pressable
                    onPress={() => router.push('/settings/kyc-profile')}
                    style={({ pressed }) => [styles.row, styles.rowBorder, pressed && { opacity: 0.6 }]}
                >
                    <ShieldCheck size={18} color={colors.blue} />
                    <View style={styles.rowMain}>
                        <Text style={styles.rowLabel}>KYC Profile</Text>
                        <Text style={styles.rowSub}>Save your details once for investment accounts</Text>
                    </View>
                </Pressable>
                {!isPersonal && <TourTarget id="menu-general"><Pressable
                    onPress={() => router.push('/settings/general')}
                    style={({ pressed }) => [styles.row, styles.rowBorder, pressed && { opacity: 0.6 }]}
                >
                    <SettingsIcon size={18} color={colors.blue} />
                    <View style={styles.rowMain}>
                        <Text style={styles.rowLabel}>General Settings</Text>
                        <Text style={styles.rowSub}>Organisation & departments</Text>
                    </View>
                </Pressable></TourTarget>}
                <Pressable
                    onPress={() => router.push('/settings/chart-of-accounts')}
                    style={({ pressed }) => [styles.row, styles.rowBorder, pressed && { opacity: 0.6 }]}
                >
                    <FolderTree size={18} color={colors.blue} />
                    <View style={styles.rowMain}>
                        <Text style={styles.rowLabel}>Chart of Accounts</Text>
                        <Text style={styles.rowSub}>Manage personal categories & emojis</Text>
                    </View>
                </Pressable>
                {!isPersonal && (
                    <TourTarget id="menu-team"><Pressable
                        onPress={() => router.push('/settings/team')}
                        style={({ pressed }) => [styles.row, styles.rowBorder, pressed && { opacity: 0.6 }]}
                    >
                        <Users size={18} color={colors.blue} />
                        <View style={styles.rowMain}>
                            <Text style={styles.rowLabel}>Team Members</Text>
                            <Text style={styles.rowSub}>Manage staff access</Text>
                        </View>
                    </Pressable></TourTarget>
                )}
                {!isPersonal && (
                    <Pressable
                        onPress={() => router.push('/settings/integrations')}
                        style={({ pressed }) => [styles.row, styles.rowBorder, pressed && { opacity: 0.6 }]}
                    >
                        <Plug size={18} color={colors.blue} />
                        <View style={styles.rowMain}>
                            <Text style={styles.rowLabel}>Integrations</Text>
                            <Text style={styles.rowSub}>WhatsApp, QuickBooks and more</Text>
                        </View>
                    </Pressable>
                )}
                {!isPersonal && payoutSettings?.isInvestmentCompany && (
                    <Pressable
                        onPress={() => router.push('/settings/investor-payouts')}
                        style={({ pressed }) => [styles.row, styles.rowBorder, pressed && { opacity: 0.6 }]}
                    >
                        <Landmark size={18} color={colors.blue} />
                        <View style={styles.rowMain}>
                            <Text style={styles.rowLabel}>Investor Payouts</Text>
                            <Text style={styles.rowSub}>Bank account for investor deposits</Text>
                        </View>
                    </Pressable>
                )}
            </View>

            <View style={styles.card}>
                <Text style={styles.cardTitle}>Legal & account</Text>
                <Pressable
                    onPress={() => Linking.openURL('https://moneywise.blueopus.cloud/privacy')}
                    style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}
                >
                    <Lock size={18} color={colors.blue} />
                    <View style={styles.rowMain}>
                        <Text style={styles.rowLabel}>Privacy Policy</Text>
                    </View>
                </Pressable>
                <Pressable
                    onPress={() => Linking.openURL('https://moneywise.blueopus.cloud/terms')}
                    style={({ pressed }) => [styles.row, styles.rowBorder, pressed && { opacity: 0.6 }]}
                >
                    <FileText size={18} color={colors.blue} />
                    <View style={styles.rowMain}>
                        <Text style={styles.rowLabel}>Terms of Service</Text>
                    </View>
                </Pressable>
                <Pressable
                    onPress={confirmDeleteAccount}
                    style={({ pressed }) => [styles.row, styles.rowBorder, pressed && { opacity: 0.6 }]}
                >
                    <UserX size={18} color={colors.danger} />
                    <View style={styles.rowMain}>
                        <Text style={[styles.rowLabel, { color: colors.danger }]}>Delete my account</Text>
                        <Text style={styles.rowSub}>Permanently remove your login and personal data</Text>
                    </View>
                </Pressable>
            </View>

            <Pressable
                onPress={() =>
                    Alert.alert('Sign out?', 'You’ll need to sign in again to use MoneyWise.', [
                        { text: 'Cancel', style: 'cancel' },
                        {
                            text: 'Sign out',
                            style: 'destructive',
                            onPress: async () => {
                                try {
                                    await signOut();
                                } finally {
                                    router.replace('/(auth)/login');
                                }
                            },
                        },
                    ])
                }
                style={({ pressed }) => [styles.signOut, pressed && { opacity: 0.6 }]}
            >
                <LogOut size={17} color={colors.danger} />
                <Text style={styles.signOutText}>Sign Out</Text>
            </Pressable>

            <AppVersionRow />
            </>)}
            </AnimatedTabContent>
        </ScrollView>
        <AskSheet />
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvasAlt },
    scroll: { paddingHorizontal: 20, paddingBottom: 120, gap: 14 },
    title: { fontFamily: fonts.advercase, fontSize: 30, color: '#000000', marginBottom: 4 },
    profileCard: {
        flexDirection: 'row', alignItems: 'center', gap: 16,
        backgroundColor: colors.surface, borderRadius: radius.lg, padding: 20,
        borderWidth: 1, borderColor: colors.border,
    },
    avatar: {
        width: 56, height: 56, borderRadius: 28, backgroundColor: colors.canvasAlt,
        alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.borderStrong,
    },
    // Personal accounts get a larger photo with a blue ring so it reads clearly.
    avatarImg: { width: 56, height: 56, borderRadius: 28, borderWidth: 1, borderColor: colors.borderStrong },
    avatarPersonal: {
        width: 84, height: 84, borderRadius: 42, backgroundColor: colors.canvasAlt,
        alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: colors.blue,
    },
    avatarPersonalImg: { width: 84, height: 84, borderRadius: 42, borderWidth: 3, borderColor: colors.blue },
    profileMain: { flex: 1, gap: 2 },
    orgName: { fontFamily: fonts.bodyBold, fontSize: 17, color: colors.navy },
    role: { fontFamily: fonts.bodyBold, fontSize: 10, color: colors.textFaint, letterSpacing: 1.2 },
    email: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted },
    card: {
        backgroundColor: colors.surface, borderRadius: radius.lg, padding: 20,
        borderWidth: 1, borderColor: colors.border,
    },
    cardTitle: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text, marginBottom: 6 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 13 },
    rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
    rowMain: { flex: 1, gap: 2 },
    rowLabel: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    rowSub: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint },
    grid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 8, gap: 10 },
    gridItem: {
        width: '31%', flexGrow: 1, alignItems: 'center', gap: 8, paddingVertical: 14,
        borderWidth: 1, borderColor: '#E5E7EB', borderRadius: radius.lg, backgroundColor: colors.surface,
    },
    gridLabel: { fontFamily: fonts.bodyMedium, fontSize: 12, color: colors.text },
    signOut: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
        paddingVertical: 16, borderRadius: radius.md,
        backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
    },
    signOutText: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.danger },
});
