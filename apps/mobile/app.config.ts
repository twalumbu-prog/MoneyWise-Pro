import type { ExpoConfig } from 'expo/config';
import { existsSync } from 'fs';

/**
 * Android push (FCM): Firebase's google-services.json, either as an EAS file env var
 * (GOOGLE_SERVICES_JSON) or checked in at apps/mobile/google-services.json. Absent until the Firebase
 * project exists — builds keep working, Android just can't mint push tokens. See docs/android-push-setup.md.
 */
const GOOGLE_SERVICES_FILE = process.env.GOOGLE_SERVICES_JSON || (existsSync('./google-services.json') ? './google-services.json' : undefined);

/**
 * Bundle identifier is reverse-DNS of the production web app,
 * moneywise.blueopus.cloud. It is PERMANENT once the app ships — changing it
 * later means a brand-new store listing that loses installs and reviews.
 */
const BUNDLE_ID = 'cloud.blueopus.moneywise';

/** Public web origin. Backs universal/app links and anything we hand off to a browser. */
const WEB_ORIGIN = 'https://moneywise.blueopus.cloud';

/**
 * Local `expo run:ios`/`prebuild` builds sign with whatever Apple ID is
 * logged into Xcode. A free/personal team can't provision the Associated
 * Domains or Push Notifications capabilities at all (Apple rejects the
 * profile outright), so this flag drops both for a local device/simulator
 * build and keeps them for the real EAS/production build, which signs with
 * the paid team. Set MONEYWISE_PERSONAL_TEAM_BUILD=1 when running
 * prebuild/run:ios locally with a personal team.
 */
const PERSONAL_TEAM_BUILD = process.env.MONEYWISE_PERSONAL_TEAM_BUILD === '1';
/** Team ID for Stephen Kapambwe's personal Apple ID — local dev builds only. */
const PERSONAL_TEAM_ID = 'K87UMM96D7';

/**
 * Mobile money capture reads incoming MoMo/Airtel/Zamtel SMS (modules/momo-capture). RECEIVE_SMS/READ_SMS are
 * restricted on Google Play until the SMS permissions declaration is approved, so a Play build can set
 * MOMO_SMS_CAPTURE=0 to ship without them; the notification-access route keeps working either way.
 */
const MOMO_SMS_CAPTURE = process.env.MOMO_SMS_CAPTURE !== '0';

const PLUGINS: ExpoConfig['plugins'] = [
    'expo-router',
    'expo-secure-store',
    'expo-font',
    // `image` is required for Android — without it the config plugin never
    // generates the splashscreen_logo drawable and resource linking fails at
    // build time. iOS never needed it because its splash asset was copied
    // into Images.xcassets by hand (see the AppIcon.appiconset comment above),
    // which papered over the same gap there.
    ['expo-splash-screen', { image: './assets/splash-logo.png', backgroundColor: '#FFFFFF', resizeMode: 'contain', imageWidth: 150 }],
    // The config plugin is what actually writes these strings into the native
    // projects; the infoPlist block above only covers the iOS side and Android
    // needs its own permission entries.
    [
        'expo-image-picker',
        {
            photosPermission:
                'MoneyWise needs access to your photos so you can attach receipts to a request.',
            cameraPermission:
                'MoneyWise uses the camera so you can photograph receipts and attach them to a request.',
        },
    ],
    // Lets "Send money → Mobile Money" search the phone's contacts by name. Contacts are read on the
    // device only to fill in a number; nothing is uploaded.
    [
        'expo-contacts',
        {
            contactsPermission:
                'MoneyWise reads your contacts so you can pick who to send money to by name. Contacts stay on your phone.',
        },
    ],
    // Sets the iOS deployment target to 16.4 -- expo-speech-recognition's
    // native module requires it (Apple's on-device Speech APIs used there
    // were introduced across 16.x). Every other native dependency here
    // supports the default 15.1, so this floor exists solely for
    // dictation. Reasonable for a 2026 app: iOS 16 shipped September
    // 2022, so this excludes only very old, unsupported hardware.
    ['expo-build-properties', { ios: { deploymentTarget: '16.4' } }],
    // Sign in with Apple (App Store guideline 4.8 requires it whenever another social login is offered).
    'expo-apple-authentication',
    'expo-web-browser',
    // Puts the "Capture mobile money message" App Intent into the app target so Shortcuts lists it after install.
    './modules/momo-capture/plugin/withMomoCaptureIntents',
    // The iPhone capture guide plays its how-to video in a floating picture-in-picture window over Shortcuts.
    ['expo-video', { supportsPictureInPicture: true, supportsBackgroundPlayback: true }],
    // Newer Xcode refuses CocoaPods that still target iOS 9-12: raise them to 15.1 after prebuild.
    './plugins/withPodsMinIosTarget',
    // Builds the Live Activity widget extension from targets/offline-activity (Dynamic Island / lock screen offline indicator).
    '@bacons/apple-targets',
    // App PIN with Face ID / fingerprint unlock (Settings → Security).
    ['expo-local-authentication', { faceIDPermission: 'MoneyWise uses Face ID to unlock the app.' }],
    [
        'expo-speech-recognition',
        {
            microphonePermission:
                'MoneyWise uses the microphone so you can dictate a question to the Assistant.',
            speechRecognitionPermission:
                'MoneyWise uses speech recognition to turn your dictation into text for the Assistant.',
        },
    ],
];

// Adds the Push Notifications capability, which a personal team can't
// provision — omitted entirely for a local personal-team build.
if (!PERSONAL_TEAM_BUILD) {
    PLUGINS!.push([
        'expo-notifications',
        {
            // Brand navy, matching the splash/adaptive-icon background — shows
            // behind the small Android status-bar notification icon.
            color: '#002E3B',
        },
    ]);
}

const config: ExpoConfig = {
    name: 'MoneyWise Pro',
    slug: 'moneywise-pro',
    // The Expo project (d844c494) lives in this team; it holds the Play Store signing key.
    owner: 'kevon101s-team',
    // 0.2.0: adds a native module (expo-local-authentication). runtimeVersion follows this, so OTA updates for 0.1.x binaries stop here.
    // 0.3.0: adds the local momo-capture native module (SMS receiver + notification listener).
    // 0.5.0: adds @shopify/react-native-skia (the Grow chart draws on the GPU). Native, so 0.4.0 binaries never get it.
    // 0.4.0: adds the local tap-nfc native module (Android shares a payment request by NFC tap).
    // 0.6.0: momo-capture gets an iOS side (App Intent "Capture mobile money message", Keychain key, clipboard checks).
    // 0.7.0: iOS capture saves on the phone first, filters on the phone, notifies, retries in the background (BGTask).
    // 0.8.0: adds the offline-activity native module and its widget extension (the Dynamic Island / lock screen "MoneyWise is offline" Live Activity). Native, so 0.7.x binaries never get it.
    // 0.9.0: adds expo-blur and expo-glass-effect (the frosted / Liquid Glass tab bar). Native, so 0.8.x binaries never get it;
    //        the 0.8.0 store version keeps its own update stream.
    // 0.10.0: adds @react-native-community/datetimepicker (the phone's own calendar). Native, so 0.9.x binaries never get it.
    version: '0.10.0',
    orientation: 'portrait',
    scheme: 'moneywise',
    userInterfaceStyle: 'light',
    // Official brand mark — the white "M" waveform on the navy gradient.
    // Also copied directly into ios/MoneyWisePro/Images.xcassets/AppIcon.appiconset
    // since that native project is already generated (prebuilt); this field is
    // what a future `expo prebuild` will read to regenerate it from scratch.
    icon: './assets/icon.png',
    // No newArchEnabled flag: SDK 57 is New Architecture only.

    // Pinned to the native ABI so an over-the-air update can never ship JS that
    // calls a native module the installed binary doesn't have. Bump only when
    // native dependencies change.
    runtimeVersion: { policy: 'appVersion' },
    // OTA: JS-only changes ship with `eas update --channel production` — no store build. runtimeVersion follows
    // the app version, so a native change (new module, permission) must bump `version` and ship as a real build.
    updates: { url: 'https://u.expo.dev/d844c494-6997-4b34-aad1-194ddb3e6362', fallbackToCacheTimeout: 0 },

    ios: {
        bundleIdentifier: BUNDLE_ID,
        supportsTablet: false,
        // The Sign in with Apple capability needs a paid team; a free personal-team local build can't carry it.
        ...(PERSONAL_TEAM_BUILD ? {} : { usesAppleSignIn: true }),
        ...(PERSONAL_TEAM_BUILD
            ? { appleTeamId: PERSONAL_TEAM_ID }
            : { associatedDomains: [`applinks:${WEB_ORIGIN.replace('https://', '')}`] }),
        infoPlist: {
            // Receipts are the core input to a requisition; statements arrive as files.
            NSCameraUsageDescription:
                'MoneyWise uses the camera so you can photograph receipts and attach them to a request.',
            NSPhotoLibraryUsageDescription:
                'MoneyWise needs access to your photos so you can attach receipts and documents to a request.',
            NSFaceIDUsageDescription:
                'MoneyWise uses Face ID to unlock the app without re-entering your password.',
            ITSAppUsesNonExemptEncryption: false,
            // Lets the app show the "MoneyWise is offline" Live Activity in the Dynamic Island / on the lock screen.
            NSSupportsLiveActivities: true,
        },
    },

    android: {
        package: BUNDLE_ID,
        ...(GOOGLE_SERVICES_FILE ? { googleServicesFile: GOOGLE_SERVICES_FILE } : {}),
        // The source icon already bakes in its own navy background, so it's
        // used as the foreground layer as-is rather than a transparent cutout
        // over adaptiveIcon's backgroundColor.
        adaptiveIcon: { foregroundImage: './assets/icon.png', backgroundColor: '#EEF5FF' },
        ...(MOMO_SMS_CAPTURE ? { permissions: ['android.permission.RECEIVE_SMS', 'android.permission.READ_SMS'] } : {}),
        // Not used by the app: the React Native template adds the overlay permission and expo-contacts adds write access.
        // Blocking them keeps the Play permission review (and the install prompt) to what the app really does.
        // expo-video adds media-playback foreground service access for background playback, which only the iPhone
        // Shortcuts guide video uses (picture in picture); the Android player never stays active in the background.
        blockedPermissions: ['android.permission.SYSTEM_ALERT_WINDOW', 'android.permission.WRITE_CONTACTS', 'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK'],
        intentFilters: [
            {
                action: 'VIEW',
                autoVerify: true,
                data: [{ scheme: 'https', host: WEB_ORIGIN.replace('https://', '') }],
                category: ['BROWSABLE', 'DEFAULT'],
            },
        ],
    },

    plugins: PLUGINS,

    experiments: {
        typedRoutes: true,
        // Metro honours tsconfig `paths` by default. This app maps `react` ->
        // ./node_modules/@types/react so tsc types RN 0.81 against React 19
        // instead of the hoisted root's React 18 — but that mapping is a
        // TYPE-only redirect, and at bundle time it made Metro try to load a
        // types-only package as runtime code. Type resolution and module
        // resolution must not share this config.
        tsconfigPaths: false,
    },

    extra: {
        // Mirrors apps/web's VITE_* vars. Values come from EAS env / .env at build
        // time; the web origin is a constant because it is where the app hands off
        // customer-facing payment pages.
        apiUrl: process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000',
        supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ?? '',
        supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
        webOrigin: WEB_ORIGIN,
        // PostHog (usage analytics). Public project key, safe to ship in the app. Defaulted here because an update published without
        // the env var once switched analytics off on every phone.
        posthogKey: process.env.EXPO_PUBLIC_POSTHOG_KEY || 'phc_mMEW6tf48STKDEcUZPqLxkbVp8P5pTeaQwRfHsf4pogz',
        posthogHost: process.env.EXPO_PUBLIC_POSTHOG_HOST ?? 'https://us.i.posthog.com',
        // iCloud link to the hand-made "MoneyWise MoMo Capture" shortcut — only used by binaries older than 0.6.0's App Intent.
        momoShortcutUrl: process.env.EXPO_PUBLIC_MOMO_SHORTCUT_URL ?? '',
        eas: { projectId: 'd844c494-6997-4b34-aad1-194ddb3e6362' },
    },
};

export default config;
