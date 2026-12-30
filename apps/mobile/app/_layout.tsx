import { useEffect, useRef, useState } from 'react';
import { WalkthroughRoot } from '../src/components/walkthrough/WalkthroughRoot';
import { BrandSplash } from '../src/components/BrandSplash';
import { KeyboardDoneBar } from '../src/components/KeyboardDoneBar';
import { Animated, Easing, StyleSheet, Platform } from 'react-native';
import { Stack, usePathname } from 'expo-router';
import { trackScreen } from '../src/lib/analytics';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { useIsRestoring } from '@tanstack/react-query';
import * as SplashScreen from 'expo-splash-screen';
import {
    useFonts,
    Figtree_400Regular,
    Figtree_500Medium,
    Figtree_700Bold,
} from '@expo-google-fonts/figtree';

import { initCore } from '../src/platform';
import { AuthProvider, useAuth } from '../src/context/AuthContext';
import { queryClient, persister, MAX_CACHE_AGE_MS } from '../src/lib/queryClient';
import { useOfflineSync } from '../src/hooks/useOfflineSync';
import { OfflineIndicator } from '../src/components/OfflineIndicator';
import { useNotificationNavigation } from '../src/hooks/useNotificationNavigation';
import { useBadgeSync } from '../src/hooks/useBadgeSync';
import { CelebrationHost } from '../src/engagement/CelebrationHost';
import { useMomoCaptureFlush } from '../src/hooks/useMomoCaptureFlush';
import { AppLockProvider } from '../src/context/AppLockContext';
import { SendResultHost } from '../src/components/payments/SendResultHost';
import { ClipboardCapturePrompt } from '../src/components/ClipboardCapturePrompt';
import { AppUpdatePrompt } from '../src/components/AppUpdate';
import '../src/lib/appOrigin';
import { installTextScaling } from '../src/lib/responsive';
import { colors } from '../src/theme/tokens';

// Hand `core` its native implementations before any service call can fire.
// Module scope, not an effect: services are reachable from the first render.
initCore();
// iPhone SE-sized screens: shrink type to fit (does nothing on larger phones).
installTextScaling();

SplashScreen.preventAutoHideAsync().catch(() => {});

/**
 * Holds the splash until the session is known AND the persisted query cache
 * has finished restoring from disk.
 *
 * Without the isRestoring check, screens mount and call useQuery() before
 * AsyncStorage has handed the persister its data back — so `data` is briefly
 * undefined and `isLoading` is briefly true even though a perfectly good
 * cached copy is about to land a moment later. Every screen's loading
 * spinner then flashes on and off, and any conditional "loading ? spinner :
 * content" layout jumps because the two branches aren't the same size. This
 * gate keeps that flash behind the splash instead of on-screen: <Stack> and
 * its screens still mount and fire their queries underneath it (so the
 * restore + first paint happen in parallel, not in series), and the gate
 * only ever lifts once there's nothing left to flash.
 *
 * The redirect itself lives in the group layouts, not here. Router hooks must be
 * used BELOW the navigator, and an earlier version of this file called
 * useSegments()/useRouter() in the same component that rendered <Stack> — which
 * React rejects as an invalid hook call and takes the whole app down.
 */
const SessionGate: React.FC = () => {
    const { loading } = useAuth();
    const isRestoring = useIsRestoring();
    const busy = loading || isRestoring;
    const opacity = useRef(new Animated.Value(1)).current;
    const [gone, setGone] = useState(false);

    // Once there is nothing left to flash, fade the splash away to reveal the app instead of cutting to it.
    useEffect(() => {
        if (busy) { setGone(false); opacity.setValue(1); return; }
        Animated.timing(opacity, { toValue: 0, duration: 450, easing: Easing.out(Easing.quad), useNativeDriver: true })
            .start(({ finished }) => { if (finished) setGone(true); });
    }, [busy, opacity]);

    if (gone) return null;
    return (
        <Animated.View style={[styles.splash, { opacity }]} pointerEvents={busy ? 'auto' : 'none'}>
            <BrandSplash />
        </Animated.View>
    );
};

/** Tapping a push notification navigates to the screen it's about. No UI of its own. */
const PushNotificationTapHandler: React.FC = () => {
    useNotificationNavigation();
    return null;
};

/** Records each screen the person visits (screen_viewed). No UI of its own. */
const ScreenTracker: React.FC = () => {
    const pathname = usePathname();
    useEffect(() => { trackScreen(pathname); }, [pathname]);
    return null;
};

/** Keeps the iOS app-icon badge in step with what needs the person's attention. No UI of its own. */
const BadgeSync: React.FC = () => {
    useBadgeSync();
    return null;
};

/** Watches the connection and sends what was saved on the phone while offline. No UI of its own. */
const OfflineSync: React.FC = () => {
    useOfflineSync();
    return null;
};

/** Sends any mobile money messages the Android listeners queued while offline. No UI of its own. */
const MomoCaptureFlush: React.FC = () => {
    useMomoCaptureFlush();
    return null;
};

export default function RootLayout() {
    const [fontsLoaded, fontError] = useFonts({
        Figtree_400Regular,
        Figtree_500Medium,
        Figtree_700Bold,
        'Advercase-Bold': require('../assets/fonts/Advercase-Bold.ttf'),
        'Advercase-Regular': require('../assets/fonts/Advercase-Regular.ttf'),
    });

    useEffect(() => {
        // Hide on font error too — a fallback face beats an app stuck on splash.
        if (fontsLoaded || fontError) SplashScreen.hideAsync().catch(() => {});
    }, [fontsLoaded, fontError]);

    if (!fontsLoaded && !fontError) return null;

    return (
        <SafeAreaProvider>
            <PersistQueryClientProvider
                client={queryClient}
                persistOptions={{ persister, maxAge: MAX_CACHE_AGE_MS }}
            >
                <AuthProvider>
                    <AppLockProvider>
                    <StatusBar style="dark" />
                    <KeyboardDoneBar />
                    <SendResultHost />
                    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.canvas } }}>
                        <Stack.Screen name="index" />
                        <Stack.Screen name="(auth)" />
                        <Stack.Screen name="onboarding" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="business-onboarding" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="(tabs)" />
                        <Stack.Screen name="inbox" options={{ animation: 'slide_from_right' }} />
                        {/* The system's own bottom sheet: Apple's on iPhone, Material's on Android. */}
                        <Stack.Screen name="ask" options={{ presentation: 'formSheet', sheetAllowedDetents: 'fitToContents', sheetGrabberVisible: true, sheetCornerRadius: Platform.OS === 'android' ? 28 : undefined, contentStyle: { backgroundColor: '#FFFFFF' } }} />
                        <Stack.Screen name="assistant" options={{ animation: 'slide_from_right' }} />
                        {/* The link a connected service (Gmail) returns to: it only steps back, so it shouldn't slide. */}
                        <Stack.Screen name="integrations-return" options={{ animation: 'none' }} />
                        <Stack.Screen name="requisition/[id]" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="requisition/new" options={{ animation: 'slide_from_bottom' }} />
                        <Stack.Screen name="bills/index" options={{ animation: 'slide_from_bottom' }} />
                        <Stack.Screen name="bills/pay" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="requisition/new-loan" options={{ animation: 'slide_from_bottom' }} />
                        <Stack.Screen name="requisition/new-advance" options={{ animation: 'slide_from_bottom' }} />
                        <Stack.Screen name="requisition/new-invest" options={{ animation: 'slide_from_bottom' }} />
                        <Stack.Screen name="manual-entry" options={{ animation: 'slide_from_bottom' }} />
                        <Stack.Screen name="log-received" options={{ animation: 'slide_from_bottom' }} />
                        <Stack.Screen name="savings/index" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="grow/index" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="grow/setup" options={{ animation: 'slide_from_bottom' }} />
                        <Stack.Screen name="savings/[id]" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="savings/join/[code]" options={{ animation: 'fade' }} />
                        <Stack.Screen name="rewards/[scope]" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="pl/[token]" options={{ presentation: 'transparentModal', animation: 'none', contentStyle: { backgroundColor: 'transparent' } }} />
                        <Stack.Screen name="pay/[username]" options={{ presentation: 'transparentModal', animation: 'none', contentStyle: { backgroundColor: 'transparent' } }} />
                        <Stack.Screen name="schedules" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="wallet/entry/[id]" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="wallet/deposit" options={{ animation: 'slide_from_bottom' }} />
                        <Stack.Screen name="wallet/transfer" options={{ animation: 'slide_from_bottom' }} />
                        <Stack.Screen name="wallet/new" options={{ animation: 'slide_from_bottom' }} />
                        <Stack.Screen name="wallet/pay-link" options={{ animation: 'slide_from_bottom' }} />
                        <Stack.Screen name="wallet/import" options={{ animation: 'slide_from_bottom' }} />
                        <Stack.Screen name="wallet/lenco-transfer" options={{ animation: 'slide_from_bottom' }} />
                        <Stack.Screen name="approvals" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="disbursements" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="vouchers/index" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="vouchers/[id]" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="audit" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="products/index" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="products/[id]" options={{ animation: 'slide_from_bottom' }} />
                        <Stack.Screen name="settings/profile" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="settings/kyc-profile" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="kyc-capture" options={{ animation: 'slide_from_right', headerShown: false }} />
                        <Stack.Screen name="settings/preferences" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="settings/customer-rewards" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="settings/security" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="settings/general" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="settings/team" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="settings/integrations" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="settings/whatsapp" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="settings/investor-payouts" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="apps/index" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="apps/payroll/index" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="apps/payroll/config" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="apps/payroll/run/index" options={{ animation: 'slide_from_bottom' }} />
                        <Stack.Screen name="apps/payroll/run/[id]" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="apps/payroll/staff/[id]" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="apps/payroll/staff/new" options={{ animation: 'slide_from_bottom' }} />
                        <Stack.Screen name="apps/payroll/staff/import" options={{ animation: 'slide_from_bottom' }} />
                        <Stack.Screen name="apps/invest/index" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="apps/invest/company/[id]" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="apps/invest/product/[id]" options={{ animation: 'slide_from_right' }} />
                        <Stack.Screen name="apps/invest/register/[targetId]" options={{ animation: 'slide_from_bottom' }} />
                        <Stack.Screen name="apps/invest/applications" options={{ animation: 'slide_from_right' }} />
                    </Stack>
                    {/* After the pages, so it is drawn over them. */}
                    <CelebrationHost />
                    <WalkthroughRoot />
                    <SessionGate />
                    <PushNotificationTapHandler />
                    <ScreenTracker />
                    <BadgeSync />
                    <MomoCaptureFlush />
                    <OfflineSync />
                    <OfflineIndicator />
                    <ClipboardCapturePrompt />
                    <AppUpdatePrompt />
                    </AppLockProvider>
                </AuthProvider>
            </PersistQueryClientProvider>
        </SafeAreaProvider>
    );
}

const styles = StyleSheet.create({
    splash: {
        ...StyleSheet.absoluteFillObject,
        backgroundColor: '#FFFFFF',
    },
});
