import { useEffect, useState } from 'react';
import { Tabs, Redirect, router } from 'expo-router';
import { NativeTabs, Icon, Label } from 'expo-router/unstable-native-tabs';
import { takePendingPayLink } from '../../src/lib/pendingPayLink';
import { TrendingUp, Menu, House } from 'lucide-react-native';
import { isRequestorRole, onboardingService } from 'core';
import { useAuth } from '../../src/context/AuthContext';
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
    // The first tab is Home for every account; the Inbox is behind the bell on Home.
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

    // iOS 26: the system's own tab bar (real Liquid Glass), with the same icons as our floating bar
    // (drawn as images in assets/tabs; iOS tints them). Android, older iOS and the web preview use our floating bar.
    if (systemBar) {
        return (
            <NativeTabs minimizeBehavior="never" tintColor={ACTIVE_TAB_COLOR} indicatorColor="#D3E3FD" backgroundColor={colors.surface} labelStyle={{ color: colors.textMuted }}>
                <NativeTabs.Trigger name="index">
                    <Label>Home</Label>
                    <Icon src={require('../../assets/tabs/home.png')} />
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="wallet" hidden={isRequestor}>
                    <Label>Wallet</Label>
                    <Icon src={require('../../assets/tabs/wallet.png')} />
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="bi" hidden={isRequestor}>
                    <Label>Intelligence</Label>
                    <Icon src={require('../../assets/tabs/intelligence.png')} />
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="reporting">
                    <Label>Reporting</Label>
                    <Icon src={require('../../assets/tabs/reporting.png')} />
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="menu">
                    <Label>Menu</Label>
                    <Icon src={require('../../assets/tabs/menu.png')} />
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
                    title: 'Home',
                    tabBarIcon: ({ color, size }) => <House color={color} size={size} />,
                }}
            />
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
