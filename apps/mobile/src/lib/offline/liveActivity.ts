import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

/**
 * The system-level "MoneyWise is offline" indicator: a Live Activity that shows in the Dynamic Island, and as a banner on the lock
 * screen of iPhones without one, even after the person has left the app. (The in-app capsule, OfflineIndicator, covers while the
 * app is open and on every other phone.)
 *
 * Needs the OfflineActivity native module, which ships from app version 0.8.0. On Android, on older iPhone builds, or when the person
 * has switched Live Activities off, every call here quietly does nothing.
 */

interface OfflineActivityNative {
    isSupported(): boolean;
    show(waiting: number, online: boolean, synced: number): Promise<boolean>;
    end(waiting: number, synced: number, dismissAfter: number): Promise<void>;
}

const native: OfflineActivityNative | null = Platform.OS === 'ios' ? requireOptionalNativeModule<OfflineActivityNative>('OfflineActivity') : null;

let supported: boolean | null = null;
export const liveActivityAvailable = (): boolean => {
    if (!native) return false;
    if (supported === null) { try { supported = native.isSupported(); } catch { supported = false; } }
    return supported;
};

/**
 * Android phones with their own island / status-bar chip (Android 16+: HyperOS, One UI, Pixel) show the status THERE, through a
 * "Live Update" notification posted by the momo-capture module, and the app draws no pill, so there are never two. Every other phone
 * gets the app's own pill (OfflineIndicator). Both stay up for as long as the phone is offline and go once it is back.
 *
 * Only a running app can take that notification down, so it is removed whenever the app leaves the screen (hideSystemStatus) and
 * put back if the phone is still offline when the person returns. Left up, it used to stay long after the connection was back.
 */
interface AndroidStatusNative {
    systemStatusSupported?(): boolean;
    showSystemStatus?(chip: string, title: string, text: string): boolean;
    clearSystemStatus?(): void;
}
const androidNative: AndroidStatusNative | null = Platform.OS === 'android' ? requireOptionalNativeModule<AndroidStatusNative>('MomoCapture') : null;

/** True when this Android phone shows MoneyWise's connection status in its own island / chip (so the app draws nothing). */
export const androidSystemStatusAvailable = (): boolean => {
    try { return !!androidNative?.showSystemStatus && !!androidNative.systemStatusSupported?.(); } catch { return false; }
};

/** How long "Back online" stays up. */
const ONLINE_MS = 4000;
let peakWaiting = 0;       // the most that were waiting during this outage: what "synced" reports when the connection returns
let outage = false;        // "offline" was said, so "back online" is worth saying
let hideTimer: ReturnType<typeof setTimeout> | null = null;

/** Android: takes the status down now: after "Back online", on leaving the app, and at start in case an earlier run left one behind. */
export function hideSystemStatus() {
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
    try { androidNative?.clearSystemStatus?.(); } catch { /* ignore */ }
}

/** Call whenever the connection or the number of saved items changes, and when the person returns to the app while offline. */
export async function syncLiveActivity(online: boolean, waiting: number): Promise<void> {
    const android = androidSystemStatusAvailable();
    if (!android && !liveActivityAvailable()) { hideSystemStatus(); return; }
    try {
        if (!online) {
            outage = true;
            peakWaiting = Math.max(peakWaiting, waiting);
            if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
            if (android) androidNative?.showSystemStatus?.('Offline', 'MoneyWise is offline',
                waiting > 0 ? `${waiting} saved on your phone. They sync when you're back online.` : "Working from your phone. Changes sync when you're back online.");
            else await native?.show(waiting, false, 0);
        } else if (outage) {
            const synced = peakWaiting;
            outage = false; peakWaiting = 0;
            if (hideTimer) clearTimeout(hideTimer);
            hideTimer = setTimeout(hideSystemStatus, ONLINE_MS);
            if (android) androidNative?.showSystemStatus?.('Online', 'Back online', synced > 0 ? `${synced} synced` : 'All caught up');
            else await native?.end(0, synced, 4);
        } else if (!hideTimer) { // online with nothing to say: remove what an earlier run of the app may have left up
            if (android) hideSystemStatus(); else await native?.end(0, 0, 0);
        }
    } catch { /* never let an indicator break the app */ }
}
