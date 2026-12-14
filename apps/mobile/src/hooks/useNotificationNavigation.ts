import { useEffect } from 'react';
import { Alert, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import * as Notifications from 'expo-notifications';
import { NOTIFICATION_ACTIONS, setupNotificationsAsync } from '../lib/notificationSetup';
import { WEB_ORIGIN } from '../platform/constants';

const TEST_RESULTS: Record<string, string> = {
    [NOTIFICATION_ACTIONS.SEND_REMINDER]: 'The "Send reminder" button works. Real reminders will open WhatsApp or SMS with the message ready.',
    [NOTIFICATION_ACTIONS.PAY_BACK]: 'The "Pay back" button works. Real ones will open the send-money screen, filled in.',
    [NOTIFICATION_ACTIONS.REVIEW_NOW]: 'The "Review now" button works. It opens your transactions to confirm.',
};

/** Server paths that have a screen in the app. Anything else (seller orders, Pay in 4, ads) opens on the web. */
const APP_PATHS = /^\/(?:$|savings|schedules|grow|loans|marketplace(?:$|\/requests|\/imported(?:$|\/orders)|\/listing\/))/;
/** A marketplace item is `/marketplace/<id>` on the web and `/marketplace/listing/<id>` here. */
const ITEM_PATH = /^\/marketplace\/([0-9a-f]{8}-[0-9a-f-]{27})$/i;

/**
 * Routes a tapped push notification to the screen it's about, using the
 * `data.type`/`data.id` pushService stamps on every notification it sends
 * (see apps/api/src/services/push.service.ts) — kept in sync with that file
 * by hand since the two run in different runtimes.
 */
export function useNotificationNavigation() {
    const router = useRouter();

    useEffect(() => {
        // Push notifications are a phone feature; the browser build has no notification module to ask.
        if (Platform.OS === 'web') return;
        // Channels and button sets must exist before a push that names them arrives, not only after sign-in.
        void setupNotificationsAsync();

        // `action` is the button pressed, or Notifications.DEFAULT_ACTION_IDENTIFIER for a tap on the notification itself.
        const handle = (data: Record<string, any> | undefined, action?: string) => {
            // Some pushes name the page itself (marketplace, loans, save reminders). Only a path inside MoneyWise is followed.
            const path = typeof data?.path === 'string' && /^\/(?!\/)/.test(data.path) ? data.path : null;
            if (path) {
                const item = path.match(ITEM_PATH);
                const inApp = item ? `/marketplace/listing/${item[1]}` : path;
                if (inApp === '/') router.navigate('/(tabs)' as any);
                else if (APP_PATHS.test(inApp)) router.push(inApp as any);
                else void WebBrowser.openBrowserAsync(`${WEB_ORIGIN}${path}`);
                return;
            }
            if (!data?.type) return;
            // A sample from Settings → Preferences: say what was pressed. The test for "to confirm" still opens the real screen.
            if (data.test && data.type !== 'momo_confirm') {
                Alert.alert('Test notification received', (action && TEST_RESULTS[action]) || 'Notifications of this kind are working on this phone.');
                return;
            }
            switch (data.type) {
                case 'partner_approval':
                    // Your partner needs you to approve or decline something.
                    if (data.approvalId) router.push(`/couple/approve/${data.approvalId}` as any);
                    break;
                case 'streak':
                    router.navigate('/(tabs)' as any);
                    break;
                case 'leaderboard':
                    router.push('/progress?tab=leaderboard' as any);
                    break;
                case 'partner_answer':
                case 'partner_goal':
                    router.push('/couple' as any);
                    break;
                case 'capture':
                    // A customer's proof of payment (WhatsApp, email): straight to it, to approve.
                    router.push((data.id ? `/captures/${data.id}` : '/captures') as any);
                    break;
                case 'capture_digest':
                    router.push('/captures' as any);
                    break;
                case 'momo_confirm':
                    // Captures waiting for a category: the full-page, one-after-another confirm screen.
                    // `source=entries`: what is waiting is booked transactions with no category (a friend's reminder says which).
                    router.push((data.source === 'entries' ? '/momo-confirm?source=entries' : '/momo-confirm') as any);
                    break;
                case 'insights':
                    router.push('/grow');
                    break;
                case 'grow_setup':
                    router.push('/grow/setup');
                    break;
                case 'requisition':
                    if (data.id) router.push(`/requisition/${data.id}`);
                    break;
                case 'requisitions':
                    router.push('/inbox' as any);
                    break;
                case 'cashbook':
                    router.push('/(tabs)/wallet');
                    break;
                case 'LOW_STOCK':
                    router.push((data.productId ? `/products/${data.productId}` : '/products') as any);
                    break;
                case 'savings_group':
                    if (data.id) router.push(`/savings/${data.id}`);
                    break;
                case 'invest_application':
                    router.push('/apps/invest/applications');
                    break;
                case 'organization_switch':
                    router.push('/(tabs)/menu');
                    break;
            }
        };

        // A tap while the app is backgrounded/killed is handled by the listener
        // below once it mounts; a tap that already launched the app (cold start)
        // needs this separate check for the response that got it there.
        Notifications.getLastNotificationResponseAsync().then((response) => {
            if (response) handle(response.notification.request.content.data as Record<string, any>, response.actionIdentifier);
        });

        const sub = Notifications.addNotificationResponseReceivedListener((response) => {
            handle(response.notification.request.content.data as Record<string, any>, response.actionIdentifier);
            // A button press does not clear the notification by itself on Android.
            if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) {
                void Notifications.dismissNotificationAsync(response.notification.request.identifier).catch(() => {});
            }
        });
        return () => sub.remove();
    }, [router]);
}
