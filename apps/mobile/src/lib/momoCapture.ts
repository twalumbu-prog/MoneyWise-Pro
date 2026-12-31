import { PermissionsAndroid, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import * as Linking from 'expo-linking';
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import { momoCaptureService } from 'core';
import { cacheStore, cacheStoreSync } from '../platform/storage';
import { bringInStarter, STARTER_COUNT } from './starterImport';

/**
 * Mobile money capture on this device.
 *
 * Android: the local `momo-capture` native module (modules/momo-capture) runs an SMS receiver and a notification
 * listener that keep working with the app closed; they send matching messages straight to the API with the user's
 * capture key, so this file only configures them, reports their status and walks the permission screens.
 *
 * iOS: no app can read SMS or other apps' notifications, so capture runs through a Shortcuts automation
 * ("When I get a message containing ZMW → Capture mobile money message"). From 0.6.0 the action is an App Intent built
 * into MoneyWise (modules/momo-capture/app-target), so it's in Shortcuts as soon as the app is installed and it reads
 * the capture key from the Keychain. Older binaries fall back to the hand-made iCloud shortcut + pasted key.
 */

interface NativeStatus {
    notificationAccess: boolean;
    smsPermission: boolean;
    smsReadPermission: boolean;
    hasToken: boolean;
    smsEnabled: boolean;
    notificationsEnabled: boolean;
    queued: number;
    lastSentAt: number | null;
    lastError: string | null;
    /** What each listener last saw and did with it. Absent on a binary built before these were added. */
    smsSeenAt?: number | null;
    smsSeenResult?: string | null;
    notifSeenAt?: number | null;
    notifSeenResult?: string | null;
    listenerState?: string | null;
    /** Whether Android lets MoneyWise show the Record / Dismiss prompt, and what happened to the last one. */
    canPrompt?: boolean;
    promptResult?: string | null;
}

interface MomoCaptureNative {
    configure(options: {
        apiUrl: string; token?: string; smsEnabled: boolean; notificationsEnabled: boolean;
        senderPattern?: string; providerPackages?: string[]; captureAll?: boolean;
    }): void;
    clear(): void;
    getStatus(): NativeStatus;
    openNotificationAccessSettings(): void;
    openAppSettings(): void;
    flush(): Promise<number>;
    importSmsHistory(sinceMs: number, max: number): Promise<number>;
}

/** null on iOS, and on an Android binary built before the module existed (an OTA can't add native code). */
const native: MomoCaptureNative | null = Platform.OS === 'android' ? requireOptionalNativeModule<MomoCaptureNative>('MomoCapture') : null;

export interface IosCaptureStatus {
    hasToken: boolean; queued: number; lastSentAt: number | null; lastError: string | null; intentAvailable: boolean;
    /** Messages the automation handed over that the phone's filter kept off the server (personal texts). 0.7.0+. */
    filteredCount?: number;
    /** The last time the automation ran the action, and what the phone did with what it was handed. Newer binaries only. */
    lastRunAt?: number | null;
    lastRunResult?: 'sent' | 'saved' | 'nokey' | 'off' | 'filtered' | 'empty' | null;
    lastRunLength?: number;
}
interface DeviceRules { amount: string; money: string; allow?: string }
interface MomoCaptureIosNative {
    configure(options: { apiUrl: string; token?: string; rules?: DeviceRules; notify?: boolean }): void;
    clear(): void;
    getStatus(): IosCaptureStatus;
    flush(): Promise<number>;
    // 0.7.0+: on-phone filter rules, "captured" notifications.
    setRules?(rules: DeviceRules): void;
    requestNotificationPermission?(): Promise<boolean>;
    pasteboardChangeCount(): number;
    pasteboardMightBeMessage(): Promise<boolean>;
}
/** null on Android, and on an iPhone binary older than 0.6.0. */
const iosNative: MomoCaptureIosNative | null = Platform.OS === 'ios' ? requireOptionalNativeModule<MomoCaptureIosNative>('MomoCapture') : null;

const API_URL: string = (Constants.expoConfig?.extra as any)?.apiUrl ?? '';
const SHORTCUT_URL: string = (Constants.expoConfig?.extra as any)?.momoShortcutUrl ?? '';

/** Sender IDs / notification titles that count as a provider. Matched case-insensitively, natively. */
const SENDER_PATTERN = '(momo|mtn|airtel|zamtel|kwacha)';
/**
 * The same, plus banks: used only after the person turns "Bank messages" on (Android), because capture was agreed to as
 * MTN, Airtel and Zamtel only. Short names need a word's edge ("Zuba" is a person, not UBA). Keep in step with
 * INSTITUTIONS in the API's momoCapture/parser.ts.
 */
const SENDER_PATTERN_WITH_BANKS = '(momo|mtn|airtel|zamtel|kwacha'
    + '|\\bfnb(?:\\b|bank|zambia)|first national bank|\\bzanaco|\\bstanbic|\\babsa(?:\\b|bank|alert|zambia)|\\bindo\\s?zambia|\\bizb(?:\\b|bank|alert)'
    + '|\\batlas\\s?mara|\\becobank|\\buba(?:\\b|bank|zambia)|\\bnatsave|\\binvestrust|\\bfirst\\s?capital\\b|\\baccess\\s?bank|\\bcavmont|\\bbancabc'
    + '|\\bstandard\\s?chartered|\\bstanchart|\\bciti\\s?bank|\\bzicb(?:\\b|bank|alert)|\\bab\\s?bank|\\bfirst\\s?alliance|\\bbank\\s?of\\s?china)';
const BANKS_KEY = 'momo-capture:bank-messages';
/** Whether this phone's owner chose to have bank messages read too (Android). Off until they do. */
export async function bankMessagesOn(): Promise<boolean> {
    try { return (await cacheStore.get(BANKS_KEY)) === '1'; } catch { return false; }
}
/** Turns bank messages on or off on this phone, keeping whichever sources (notifications, SMS) are already on. */
export async function setBankMessages(on: boolean): Promise<void> {
    if (captureElsewhere()) return;
    await cacheStore.set(BANKS_KEY, on ? '1' : '0');
    const s = native?.getStatus();
    if (s) await setAndroidSources({ notifications: s.notificationsEnabled, sms: s.smsEnabled }, { askToPrompt: false });
}
/**
 * Provider apps whose own notifications should be read too (besides the default SMS app). Add package ids here once
 * confirmed on a real device — a wrong id is harmless, it just never matches.
 */
const PROVIDER_PACKAGES: string[] = [];

export const MOMO_SETTINGS_KEY = ['momo-capture', 'settings'];
export const MOMO_CAPTURES_KEY = ['momo-capture', 'list'];

export const androidCaptureAvailable = !!native;
/** This iPhone has the built-in "Capture mobile money message" action (0.6.0+). */
export const iosIntentAvailable = !!iosNative;
/** Older iPhone binaries can still use the hand-made iCloud shortcut, if one is published. */
export const iosShortcutAvailable = Platform.OS === 'ios' && !iosNative && !!SHORTCUT_URL;
export const iosCaptureAvailable = iosIntentAvailable || iosShortcutAvailable;

// ── Whose capture this phone is running ──────────────────────────────────────
//
// Capture belongs to the phone, not to whoever is signed in: signing out or switching accounts leaves it running for the
// account that set it up, until that account turns it off or another account sets capture up here. Under any other
// account the status getters below read as "not set up", so no screen claims it as theirs.

const OWNER_KEY = 'momo-capture:owner';
const NOTICE_KEY = 'momo-capture:notice-seen';
export interface CaptureOwner { userId: string; label: string }
let viewer: CaptureOwner | null = null;

function captureOwner(): CaptureOwner | null {
    try { return JSON.parse(cacheStoreSync.getItem(OWNER_KEY) ?? 'null'); } catch { return null; }
}
/** The account capture runs for, when that isn't the one signed in now. */
export function captureElsewhere(): CaptureOwner | null {
    const owner = captureOwner();
    return owner && viewer && owner.userId !== viewer.userId ? owner : null;
}
/** Whether messages are being sent (or kept to send) from this phone, whichever account is signed in. */
function captureRunning(): boolean {
    try {
        const a = native?.getStatus();
        if (a) return a.smsEnabled || a.notificationsEnabled;
        const i = iosNative?.getStatus();
        return !!i && (i.hasToken || i.queued > 0);
    } catch { return false; }
}
function claimCapture() {
    if (!viewer) return;
    cacheStoreSync.setItem(OWNER_KEY, JSON.stringify(viewer));
    cacheStoreSync.removeItem(NOTICE_KEY);
}
function releaseCapture() {
    cacheStoreSync.removeItem(OWNER_KEY);
    cacheStoreSync.removeItem(NOTICE_KEY);
}

/** Told who is signed in. A phone already capturing from before owners were recorded belongs to that person. */
export function setCaptureViewer(user: { id: string; email?: string | null } | null) {
    if ((user?.id ?? null) === (viewer?.userId ?? null)) return;
    viewer = user ? { userId: user.id, label: user.email || 'another account' } : null;
    if (viewer && !captureOwner() && captureRunning()) claimCapture();
}

/** The owner to tell this account about, once: capture on this phone is still going to someone else's login. */
export function captureNoticeDue(): CaptureOwner | null {
    const owner = captureElsewhere();
    if (!owner || !captureRunning()) return null;
    return noticeSeenBy().includes(viewer!.userId) ? null : owner;
}
function noticeSeenBy(): string[] {
    try { return JSON.parse(cacheStoreSync.getItem(NOTICE_KEY) ?? '[]'); } catch { return []; }
}
export function markCaptureNoticeSeen() {
    if (viewer) cacheStoreSync.setItem(NOTICE_KEY, JSON.stringify([...noticeSeenBy(), viewer.userId]));
}

/**
 * Moves this phone's capture from another account to the one signed in. What the other account still has waiting is sent
 * with its own key first: it must never go out under the new one.
 */
async function handOver(): Promise<void> {
    const other = captureElsewhere();
    if (!other) return;
    const phone = native ?? iosNative;
    try { await phone?.flush(); } catch { /* checked below */ }
    const left = phone?.getStatus();
    if (left && left.queued > 0 && left.hasToken) {
        throw new Error(`Messages for ${other.label} are still waiting to send. Check your connection and try again.`);
    }
    phone?.clear();
    // The other account's choices aren't this one's.
    await cacheStore.set(BANKS_KEY, '0');
    await cacheStore.remove(FIRST_IMPORT_KEY);
}

export function getIosStatus(): IosCaptureStatus | null {
    if (captureElsewhere()) return null;
    try { return iosNative?.getStatus() ?? null; } catch { return null; }
}

/**
 * Must stay false in release builds: the phone filter keeps only mobile money / bank messages, which is what the
 * onboarding screen and the Play Store data-safety answers promise. true sends EVERY text to the server (it was used
 * only while capture was being validated).
 */
const CAPTURE_EVERYTHING = false;

const DEVICE_ID_KEY = 'momo-capture:device-id';
/** This phone's own identity for capture: its key is its own, so other phones on the same account keep working. */
export async function deviceInfo(): Promise<{ deviceId: string; label: string; platform: 'ios' | 'android' }> {
    let id = await cacheStore.get(DEVICE_ID_KEY);
    if (!id) {
        const hex = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
        id = `${hex(8)}-${hex(4)}-${hex(4)}-${hex(4)}-${hex(12)}`;
        await cacheStore.set(DEVICE_ID_KEY, id);
    }
    const platform = Platform.OS === 'android' ? 'android' : 'ios';
    const name = (Constants as any).deviceName as string | undefined;
    return { deviceId: id, label: (name && name.trim()) || (platform === 'android' ? 'Android' : 'iPhone'), platform };
}

/** Issues a fresh capture key and keeps it in this iPhone's Keychain for the Shortcuts action. Nothing to paste. */
export async function connectIphone(): Promise<void> {
    if (!iosNative) throw new Error('Update MoneyWise to set up capture on this iPhone.');
    const { token } = await momoCaptureService.rotateToken(await deviceInfo());
    await handOver();
    iosNative.configure({ apiUrl: API_URL, token });
    claimCapture();
    // Anything kept while this iPhone had no key goes out now.
    void iosNative.flush().catch(() => undefined);
    // The "captured: K2.00 received…" notification after each message. Declining is fine: capture still works.
    try { await iosNative.requestNotificationPermission?.(); } catch { /* ignore */ }
    await refreshIosRules();
}

/**
 * The phone keeps only messages that look like mobile money / bank messages (everything else never leaves it). The
 * rules ship with the app; the server's copy overrides them so new wording is a deploy, not an app release.
 */
export async function refreshIosRules(): Promise<void> {
    if (!iosNative?.setRules) return;
    // Capture-everything: open the phone filter right away (works offline too), then take the server's rules on top.
    if (CAPTURE_EVERYTHING) { try { iosNative.setRules({ amount: '(?s).', money: '(?s).', allow: '(?s).' }); } catch { /* ignore */ } }
    try { iosNative.setRules(await momoCaptureService.deviceRules()); } catch { /* keep the last rules */ }
}

export const pasteboardChangeCount = (): number | null => { try { return iosNative?.pasteboardChangeCount() ?? null; } catch { return null; } };
export const pasteboardMightBeMessage = async (): Promise<boolean> => { try { return (await iosNative?.pasteboardMightBeMessage()) ?? false; } catch { return false; } };

export function getAndroidStatus(): NativeStatus | null {
    try {
        const s = native?.getStatus() ?? null;
        if (!s || !captureElsewhere()) return s;
        // Permissions are the phone's; the switches and what was sent are the other account's.
        return {
            ...s, hasToken: false, smsEnabled: false, notificationsEnabled: false, queued: 0, lastSentAt: null, lastError: null,
            smsSeenAt: null, smsSeenResult: null, notifSeenAt: null, notifSeenResult: null, listenerState: null, promptResult: null,
        };
    } catch { return null; }
}

/**
 * Turns Android sources on/off. Fetches a capture key the first time (or when the server rejected the old one —
 * the native layer drops a rejected key).
 *
 * Switching a source on must take effect on the phone even when the network is down: issuing a key is the only part
 * that needs one. If that fails, the switch still turns on locally (capture itself stays off, since the native side
 * won't send without a key) and the screen's own "no capture key" hint explains why — rather than the toggle
 * silently doing nothing, which is what it looked like before this always ran. `flushQueued` retries the key on the
 * next foreground, so it recovers on its own once the connection is back.
 */
export async function setAndroidSources(sources: { notifications: boolean; sms: boolean }, opts: { askToPrompt?: boolean } = {}) {
    if (!native) throw new Error('This version of the app can’t capture messages yet. Update MoneyWise from the Play Store.');
    const status = native.getStatus();
    const anyOn = sources.notifications || sources.sms;
    const takingOver = !!captureElsewhere();
    // Switching "off" under an account that never had it on must not stop the owner's capture.
    if (takingOver && !anyOn) return;
    let token: string | undefined;
    if (anyOn && (takingOver || !status.hasToken)) {
        try { token = (await momoCaptureService.rotateToken(await deviceInfo())).token; }
        catch (e) {
            // Without its own key this account can't take the phone over: leave the owner's capture as it is.
            if (takingOver) throw e;
            console.warn('[MoMo capture] could not issue a capture key; will retry later:', e);
        }
    }
    await handOver();
    // The Record / Dismiss prompt is an ordinary notification, which Android 13+ only shows with this permission.
    if (anyOn && opts.askToPrompt !== false && Number(Platform.Version) >= 33) {
        try { await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS); } catch { /* capture still works without the prompt */ }
    }
    native.configure({
        apiUrl: API_URL, token, smsEnabled: sources.sms, notificationsEnabled: sources.notifications,
        senderPattern: (await bankMessagesOn()) ? SENDER_PATTERN_WITH_BANKS : SENDER_PATTERN, providerPackages: PROVIDER_PACKAGES, captureAll: CAPTURE_EVERYTHING,
    });
    if (anyOn) claimCapture();
}

export async function requestSmsPermission(): Promise<'granted' | 'denied' | 'blocked'> {
    if (Platform.OS !== 'android') return 'denied';
    const res = await PermissionsAndroid.requestMultiple([
        PermissionsAndroid.PERMISSIONS.RECEIVE_SMS,
        PermissionsAndroid.PERMISSIONS.READ_SMS,
    ]);
    const values = Object.values(res);
    if (values.every((v) => v === PermissionsAndroid.RESULTS.GRANTED)) return 'granted';
    return values.some((v) => v === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) ? 'blocked' : 'denied';
}

export const openNotificationAccessSettings = () => native?.openNotificationAccessSettings();
export const openAppSettings = () => (native ? native.openAppSettings() : Linking.openSettings());

/** The first time SMS capture is turned on, MoneyWise reads this many of the newest texts. */
export const FIRST_IMPORT_COUNT = 300;
/** After that, "Import recent messages" reads this many of the newest texts. */
export const RECENT_IMPORT_COUNT = 100;

/**
 * Whether this binary asks for SMS access at all. A Play build made with MOMO_SMS_CAPTURE=0 leaves it out, and then
 * nothing can read past messages, so the import isn't offered.
 */
export const smsReadingInBuild: boolean = Platform.OS === 'android'
    && ((Constants.expoConfig?.android as any)?.permissions ?? []).some((p: string) => String(p).includes('READ_SMS'));

/**
 * Reads the newest [max] texts in the inbox and queues the mobile money ones (the rest never leave the phone). The
 * count is of TEXTS read, not of money messages found (app 0.8.0+; older binaries stop after [max] money messages).
 * Returns how many money messages were queued. Server-side dedupe makes re-running safe.
 */
export async function importSmsHistory(days = 30, max = 500): Promise<number> {
    if (!native) return 0;
    const other = captureElsewhere();
    if (other) throw new Error(`This phone’s capture goes to ${other.label}. Turn capture on for this account first.`);
    const n = await native.importSmsHistory(Date.now() - days * 24 * 3600 * 1000, max);
    return n;
}

/**
 * Catches the phone back up: the newest [max] texts, however long ago. Safe to run as often as wanted: a message
 * already booked, dismissed, or waiting is never duplicated, both locally (the same text within 15 minutes is dropped
 * before it's even queued) and on the server (same transaction id, or the same wording within 15 minutes).
 */
export async function importRecentMessages(max = RECENT_IMPORT_COUNT): Promise<number> {
    return importSmsHistory(3650, max);
}

const FIRST_IMPORT_KEY = 'momo-capture:first-import-done';
/** Whether this phone has already done its first (300-text) import. */
export async function firstImportDone(): Promise<boolean> {
    try { return (await cacheStore.get(FIRST_IMPORT_KEY)) === '1'; } catch { return false; }
}

export interface OpeningBalance { provider: 'MTN' | 'AIRTEL' | 'ZAMTEL'; name: string; found: boolean; balance?: number; asOf?: string }

/**
 * The first import, when SMS capture is first turned on: reads the newest 300 texts, waits until the money messages
 * among them have reached MoneyWise, then sets each mobile money account from the newest balance its messages state.
 * Later catch-ups use importRecentMessages (100). Balances are best effort: if the server can't set them, the import
 * still counts.
 */
/** Longest the first import waits for the phone to finish sending before it reads the balances anyway. */
const FIRST_IMPORT_WAIT_MS = 75_000;
let firstImportRun: Promise<{ imported: number; balances: OpeningBalance[] }> | null = null;

/**
 * One run at a time, app-wide: a second tap, the screen opened again, or Settings while it runs all share the same
 * run instead of starting another (two runs at once each set the opening balance, which doubled it).
 */
export function importFirstTime(): Promise<{ imported: number; balances: OpeningBalance[] }> {
    if (!firstImportRun) firstImportRun = runFirstImport().finally(() => { firstImportRun = null; });
    return firstImportRun;
}

async function runFirstImport(): Promise<{ imported: number; balances: OpeningBalance[] }> {
    const imported = await importRecentMessages(FIRST_IMPORT_COUNT);
    try { await cacheStore.set(FIRST_IMPORT_KEY, '1'); } catch { /* asks again next time: harmless */ }
    // The phone sends queued messages one by one in the background; wait for them before reading balances, but not
    // forever (on a slow connection the button kept spinning): whatever is still queued keeps sending by itself.
    if (imported > 0) {
        try {
            await Promise.race([native?.flush(), new Promise((resolve) => setTimeout(resolve, FIRST_IMPORT_WAIT_MS))]);
        } catch { /* whatever is left is retried later */ }
    }
    let balances: OpeningBalance[] = [];
    try { balances = await momoCaptureService.openingBalances(); } catch (e) { console.warn('[MoMo capture] opening balances failed:', e); }
    return { imported, balances };
}

/** Longest one send may take during sign-up before the person can carry on; the phone keeps sending by itself. */
const STARTER_SEND_MS = 25_000;
const STARTER_TOTAL_MS = 45_000;
const pendingCount = async () => (await momoCaptureService.list('PENDING')).length;
let starterRun: Promise<StarterResult> | null = null;

export interface StarterResult { waiting: number; unsent: boolean; balances: OpeningBalance[] }

/**
 * Sign-up on Android: instead of the newest 300 texts, just the newest few payments, to sort there and then (see
 * bringInStarter). Balances are set from them as in the first import. It counts as the first import, so switching SMS
 * capture on later doesn't pour the rest in; "Import recent messages" in Settings does that when the person wants it.
 */
export function importStarter(): Promise<StarterResult> {
    if (!starterRun) starterRun = runStarter().finally(() => { starterRun = null; });
    return starterRun;
}

async function runStarter(): Promise<StarterResult> {
    const r = await bringInStarter({
        read: (texts) => importRecentMessages(texts),
        send: async () => {
            try { await Promise.race([native?.flush(), new Promise((resolve) => setTimeout(resolve, STARTER_SEND_MS))]); } catch { /* retried by the phone */ }
            return (native?.getStatus().queued ?? 0) === 0;
        },
        waiting: pendingCount,
    }, STARTER_COUNT, FIRST_IMPORT_COUNT, Date.now() + STARTER_TOTAL_MS);
    // With nothing sent yet, the full first import is still to come.
    if (!r.unsent) { try { await cacheStore.set(FIRST_IMPORT_KEY, '1'); } catch { /* harmless */ } }
    let balances: OpeningBalance[] = [];
    try { balances = await momoCaptureService.openingBalances(); } catch (e) { console.warn('[MoMo capture] opening balances failed:', e); }
    return { ...r, balances };
}

/**
 * Retries anything the background listeners couldn't send (no signal at the time). If a source is switched on but the
 * phone has lost its capture key (the server rejected it), a new key is issued first: otherwise capture stays silently
 * off while the switches still read on.
 */
export async function flushQueued(): Promise<void> {
    try {
        const s = native?.getStatus();
        // Only for the owner: another account's key would silently move the phone's messages to it.
        if (s && !s.hasToken && (s.smsEnabled || s.notificationsEnabled) && !captureElsewhere()) {
            await setAndroidSources({ notifications: s.notificationsEnabled, sms: s.smsEnabled }, { askToPrompt: false });
        }
    } catch { /* signed out or offline: the next foreground tries again */ }
    try { await (native ?? iosNative)?.flush(); } catch { /* next foreground tries again */ }
}

let rulesFetchedAt = 0;
/** App foreground (iOS): send what's waiting, and refresh the on-phone filter rules at most every 6 hours. */
export async function onIosForeground(): Promise<void> {
    await flushQueued();
    if (Date.now() - rulesFetchedAt > 6 * 3600 * 1000) { rulesFetchedAt = Date.now(); await refreshIosRules(); }
}

// ── iOS Shortcut ─────────────────────────────────────────────────────────────

const IOS_SETUP_KEY = 'momo-capture:ios-setup-v1';

export async function isIosShortcutSetUp(): Promise<boolean> {
    return (await cacheStore.get(IOS_SETUP_KEY)) === '1';
}
export async function markIosShortcutSetUp(done: boolean) {
    if (done) await cacheStore.set(IOS_SETUP_KEY, '1'); else await cacheStore.remove(IOS_SETUP_KEY);
}

/**
 * Issues a new capture key, puts it on the clipboard and opens the shortcut's iCloud page. The shortcut's import
 * question ("Paste your MoneyWise capture key") takes it from there. Re-running replaces the key — the old shortcut
 * copy stops working, which is what "reconnect" should mean.
 */
export async function installIosShortcut(): Promise<void> {
    if (!SHORTCUT_URL) throw new Error('The MoneyWise shortcut isn’t published yet.');
    const { token } = await momoCaptureService.rotateToken();
    claimCapture();
    await Clipboard.setStringAsync(token);
    await Linking.openURL(SHORTCUT_URL);
}

export const openShortcutsApp = () => Linking.openURL('shortcuts://').catch(() => undefined);

/** Stops capture on this device and invalidates the key, so a forgotten shortcut or old phone can't keep sending. */
export async function disconnectCapture(): Promise<void> {
    if (!captureElsewhere()) clearCaptureDevice();
    // Only this phone's key: the account's other phones keep capturing.
    await momoCaptureService.revokeToken((await deviceInfo()).deviceId);
}

/**
 * Forgets the key on this phone: capture turned off, the account deleted, or someone else on this phone said to stop it.
 * NOT for sign-out, which leaves capture running for its owner.
 */
export function clearCaptureDevice() {
    try { native?.clear(); iosNative?.clear(); } catch { /* ignore */ }
    releaseCapture();
    // The next person to set it up decides about bank messages for themselves.
    void cacheStore.set(BANKS_KEY, '0').catch(() => undefined);
    void markIosShortcutSetUp(false);
}
