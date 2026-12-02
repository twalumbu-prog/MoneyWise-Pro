import { useEffect, useState } from 'react';
import { Tabs, Redirect, router } from 'expo-router';
import { NativeTabs, Icon, Label, VectorIcon } from 'expo-router/unstable-native-tabs';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { takePendingPayLink } from '../../src/lib/pendingPayLink';
import { Navigation, TrendingUp, Menu, House } from 'lucide-react-native';
import { isRequestorRole, onboardingService } from 'core';
import { useAuth } from '../../src/context/AuthContext';
import { usePersonalAccount } from '../../src/hooks/usePersonalAccount';
import { AstroidIcon } from '../../src/components/icons/AstroidIcon';
import { WalletCardsIcon } from '../../src/components/icons/WalletCardsIcon';
import { colors } from '../../src/theme/tokens';
import { GlassTabBar, ACTIVE_TAB_COLOR } from '../../src/components/navigation/GlassTabBar';
import { useSystemTabBar } from '../../src/theme/platform';

/**
 * The five tabs, and the role rule, come straight from the web mobile nav in
 * apps/web/src/components/Layout.tsx: a REQUESTOR sees neither Wallet nor BI.
 * Icons are labelless there; native convention wants labels, so they are shown
 * here — the one intentional divergence.
 */
export default function TabsLayout() {
    const { userRole, session, loading, organizationId } = useAuth();
    const isRequestor = isRequestorRole(userRole);
    // A personal account's first tab is Home (the Inbox moves behind its bell); businesses keep the Inbox.
    const { isPersonal } = usePersonalAccount();
    const [needsOnboarding, setNeedsOnboarding] = useState(false);
    const systemBar = useSystemTabBar();

    // A pay link that was opened before signing in: now that the person is in, open it.
    useEffect(() => {
        if (!session || !organizationId) return;
        const path = takePendingPayLink();
        if (path) setTimeout(() => router.push(path as any), 400);
    }, [session, organizationId]);

    useEffect(() => {
        if (!session || userRole !== 'ADMIN' || !organizationId) {
            setNeedsOnboarding(false);
            return;
        }
        let cancelled = false;
        onboardingService.getState()
            .then((s) => {
                if (cancelled) return;
                if (s.progress?.status !== 'COMPLETED') {
                    setNeedsOnboarding(true);
                } else {
                    setNeedsOnboarding(false);
                }
            })
            .catch(() => {});
        return () => { cancelled = true; };
    }, [session, userRole, organizationId]);

    // Signing out anywhere in the app drops straight back to login.
    if (!loading && !session) return <Redirect href="/(auth)/login" />;

    // Admin of an organization with incomplete onboarding must complete the wizard first.
    if (needsOnboarding) return <Redirect href="/onboarding" />;

    // iOS 26 and Android: the system's own tab bar (real Liquid Glass on iOS 26, Material 3 on Android). Older iOS and the web preview
    // keep our floating frosted bar.
    if (systemBar) {
        const home = isPersonal ? 'Home' : 'Inbox';
        return (
            <NativeTabs minimizeBehavior="never" tintColor={ACTIVE_TAB_COLOR} indicatorColor="#D3E3FD" backgroundColor={colors.surface} labelStyle={{ color: colors.textMuted }}>
                <NativeTabs.Trigger name="index">
                    <Label>{home}</Label>
                    <Icon sf={isPersonal ? { default: 'house', selected: 'house.fill' } : { default: 'paperplane', selected: 'paperplane.fill' }}
                        androidSrc={<VectorIcon family={MaterialIcons} name={isPersonal ? 'home' : 'send'} />} />
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="inbox" hidden />
                <NativeTabs.Trigger name="wallet" hidden={isRequestor}>
                    <Label>Wallet</Label>
                    <Icon sf={{ default: 'creditcard', selected: 'creditcard.fill' }} androidSrc={<VectorIcon family={MaterialIcons} name="account-balance-wallet" />} />
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="bi" hidden={isRequestor}>
                    <Label>Intelligence</Label>
                    <Icon sf="sparkles" androidSrc={<VectorIcon family={MaterialIcons} name="auto-awesome" />} />
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="reporting">
                    <Label>Reporting</Label>
                    <Icon sf="chart.line.uptrend.xyaxis" androidSrc={<VectorIcon family={MaterialIcons} name="trending-up" />} />
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="menu">
                    <Label>Menu</Label>
                    <Icon sf="line.3.horizontal" androidSrc={<VectorIcon family={MaterialIcons} name="menu" />} />
                </NativeTabs.Trigger>
            </NativeTabs>
        );
    }

    return (
        <Tabs
            tabBar={(props) => <GlassTabBar {...props} />}
            screenOptions={{
                headerShown: false,
                tabBarHideOnKeyboard: true,
                // Cross-fade + slight horizontal shift between tabs instead of
                // the flat instant swap — react-navigation v7's built-in tab
                // transition (bottom-tabs only offers 'none' | 'fade' | 'shift').
                animation: 'shift',
                tabBarActiveTintColor: ACTIVE_TAB_COLOR,
                tabBarInactiveTintColor: colors.textFaint,
                tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
            }}
        >
            <Tabs.Screen
                name="index"
                options={{
                    title: isPersonal ? 'Home' : 'Inbox',
                    tabBarIcon: ({ color, size }) => (isPersonal ? <House color={color} size={size} /> : <Navigation color={color} size={size} />),
                }}
            />
            <Tabs.Screen name="inbox" options={{ href: null }} />
            <Tabs.Screen
                name="wallet"
                options={{
                    title: 'Wallet',
                    href: isRequestor ? null : undefined,
                    tabBarIcon: ({ color, size }) => <WalletCardsIcon color={color} size={size} />,
                }}
            />
            <Tabs.Screen
                name="bi"
                options={{
                    title: 'Intelligence',
                    href: isRequestor ? null : undefined,
                    tabBarIcon: ({ color, size }) => <AstroidIcon color={color} size={size} />,
                }}
            />
            <Tabs.Screen
                name="reporting"
                options={{ title: 'Reporting', tabBarIcon: ({ color, size }) => <TrendingUp color={color} size={size} /> }}
            />
            <Tabs.Screen
                name="menu"
                options={{ title: 'Menu', tabBarIcon: ({ color, size }) => <Menu color={color} size={size} /> }}
            />
        </Tabs>
    );
}
