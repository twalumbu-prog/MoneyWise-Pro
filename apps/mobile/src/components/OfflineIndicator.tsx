import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, { Easing, interpolate, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Check, CloudUpload, WifiOff } from 'lucide-react-native';
import { fonts } from '../theme/tokens';
import { probe, useOnline } from '../lib/offline/connectivity';
import { discardOutboxItem, retryFailedItem, useOutbox } from '../lib/offline/outbox';
import { useAuth } from '../context/AuthContext';
import { flushOutbox } from '../lib/offline/outbox';
import { androidSystemStatusAvailable } from '../lib/offline/liveActivity';

/**
 * Tells the person that the phone is offline, for as long as it is, and says "Back online" for a moment when it ends.
 *
 * iPhones with a Dynamic Island: a black capsule is drawn over the island, a little wider than it, with a signal mark on one side
 * of the camera and the number of saved items on the other. It opens into a money card (what's saved, as a row of coins waiting to
 * be sent), then settles back for as long as the phone is offline. Tap to open it again. When the connection returns it opens in
 * green, the coins fill in, and it goes.
 * Android phones with their own island / chip (HyperOS, One UI, Pixel): the phone shows it there, and nothing is drawn here.
 * Every other phone: a slim pill just under the status bar does the same job.
 *
 * (This lives inside the app. A true system Live Activity, visible while the app is closed, needs native iOS code; see the notes.)
 */

const ISLAND_W = 196, ISLAND_H = 37, ISLAND_TOP = 11;
const OPEN_H = 112, PILL_OPEN_H = 80;
const COINS = 8;
/** How long "Back online" stays up. */
const SYNCED_MS = 3000;
const AMBER = '#F5A524', GREEN = '#34C759';

/** Decides when there is something to show. The capsule is only mounted while there is, so it always starts from a clean, visible state. */
export const OfflineIndicator: React.FC = () => {
    const online = useOnline();
    const waiting = useOutbox().filter((i) => !i.failed).length;
    const [mode, setMode] = useState<'hidden' | 'offline' | 'synced'>('hidden');
    const [syncedCount, setSyncedCount] = useState(0);
    const peak = useRef(0); // the most that were waiting during this outage

    useEffect(() => { if (!online) peak.current = Math.max(peak.current, waiting); }, [online, waiting]);
    useEffect(() => {
        if (!online) { setMode('offline'); return; }
        setSyncedCount(peak.current); peak.current = 0;
        setMode((m) => (m === 'offline' ? 'synced' : m));
        // The only thing that takes it down, and nothing the person taps can stop it.
        const t = setTimeout(() => setMode('hidden'), SYNCED_MS);
        return () => clearTimeout(t);
    }, [online]);

    return mode === 'hidden' ? null : <Capsule mode={mode} syncedCount={syncedCount} />;
};

const Capsule: React.FC<{ mode: 'offline' | 'synced'; syncedCount: number }> = ({ mode, syncedCount }) => {
    const items = useOutbox();
    const insets = useSafeAreaInsets();
    const reduced = useReducedMotion();
    const { user, organizationId } = useAuth();
    const hasIsland = Platform.OS === 'ios' && insets.top >= 51;
    const openW = Math.min(366, useWindowDimensions().width - 22);

    const waiting = items.filter((i) => !i.failed);
    const failed = items.filter((i) => i.failed);

    const open = useSharedValue(0);                        // 0 = island size / compact, 1 = swollen
    const vis = useSharedValue(1);                         // 1 = present, 0 = gone
    const pulse = useSharedValue(0);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const swell = (ms: number) => {
        open.value = reduced ? withTiming(1, { duration: 120 }) : withSpring(1, { damping: 13, stiffness: 170, mass: 0.8 });
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => { open.value = withSpring(0, { damping: 17, stiffness: 190 }); }, ms);
    };

    useEffect(() => {
        vis.value = 1;
        if (mode === 'offline') {
            pulse.value = withRepeat(withSequence(withTiming(1, { duration: 900, easing: Easing.inOut(Easing.quad) }), withTiming(0, { duration: 900, easing: Easing.inOut(Easing.quad) })), -1);
            swell(4200);
        } else {
            pulse.value = withTiming(1, { duration: 200 });
            swell(SYNCED_MS - 500);
            vis.value = withDelay(SYNCED_MS - 300, withTiming(0, { duration: 260 }));
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mode]);
    useEffect(() => { if (mode === 'offline' && waiting.length > 0) swell(2600); /* a new item was just saved: show it */ // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [waiting.length]);
    useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

    const onPress = () => {
        if (mode === 'offline') {
            if (open.value > 0.5) open.value = withSpring(0, { damping: 17, stiffness: 190 }); else swell(4200);
            void probe();
        } else if (user) void flushOutbox({ userId: user.id, orgId: organizationId });
    };

    const tint = mode === 'synced' ? GREEN : AMBER;

    const capsule = useAnimatedStyle(() => ({
        opacity: vis.value,
        width: interpolate(open.value, [0, 1], hasIsland ? [ISLAND_W, openW] : [112, openW]),
        height: interpolate(open.value, [0, 1], hasIsland ? [ISLAND_H, OPEN_H] : [30, PILL_OPEN_H]),
        borderRadius: interpolate(open.value, [0, 1], hasIsland ? [ISLAND_H / 2, 44] : [15, 28]),
    }));
    const breathe = useAnimatedStyle(() => ({ opacity: 0.6 + 0.4 * pulse.value }));
    const detail = useAnimatedStyle(() => ({ opacity: interpolate(open.value, [0.55, 1], [0, 1], 'clamp') }));
    const compactLabel = useAnimatedStyle(() => ({ opacity: interpolate(open.value, [0, 0.3], [1, 0], 'clamp') }));

    // Android phones with their own island / status-bar chip show the status there (liveActivity.ts): never draw a second one.
    const phoneShowsIt = Platform.OS === 'android' && androidSystemStatusAvailable();

    const top = hasIsland ? ISLAND_TOP : insets.top + 4;
    const synced = mode === 'synced';
    const count = synced ? syncedCount : waiting.length;
    const title = synced ? 'Back online' : 'You’re offline';
    const sub = synced
        ? (count > 0 ? `${count} ${count === 1 ? 'entry' : 'entries'} sent` : 'Everything is up to date')
        : (count > 0 ? `${count} ${count === 1 ? 'entry' : 'entries'} safe on your phone` : 'Keep going. It all saves on your phone');
    const Mark = synced ? Check : WifiOff;

    return (
        <View pointerEvents="box-none" style={[styles.wrap, { top }]}>
            {!phoneShowsIt && <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${title}. ${sub}`}>
                <Animated.View style={[styles.capsule, { borderColor: `${tint}55` }, capsule]}>
                    {/* resting: the mark one side of the camera, the count the other */}
                    <Animated.View style={[StyleSheet.absoluteFill, styles.compact, !hasIsland && styles.compactPill, compactLabel]} pointerEvents="none">
                        <Animated.View style={[styles.mini, { backgroundColor: `${tint}26` }, breathe]}><Mark size={13} color={tint} strokeWidth={2.8} /></Animated.View>
                        {!hasIsland && <Text style={styles.compactText}>{synced ? 'Online' : 'Offline'}</Text>}
                        {count > 0
                            ? <View style={[styles.countPill, { backgroundColor: tint }]}><Text style={styles.countText}>{count}</Text></View>
                            : hasIsland ? <Animated.View style={[styles.dot, { backgroundColor: tint, marginRight: 8 }, breathe]} /> : null}
                    </Animated.View>
                    {/* open: a money card under the camera */}
                    <Animated.View style={[StyleSheet.absoluteFill, styles.card, { paddingTop: hasIsland ? 34 : 10 }, detail]} pointerEvents="none">
                        <View style={styles.cardRow}>
                            <View style={[styles.disc, { backgroundColor: `${tint}22`, borderColor: tint }]}><Mark size={19} color={tint} strokeWidth={2.6} /></View>
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text style={styles.title} numberOfLines={1}>{title}</Text>
                                <Text style={styles.sub} numberOfLines={1}>{sub}</Text>
                            </View>
                            <View style={styles.big}>
                                {count > 0 ? <Text style={[styles.bigText, { color: tint }]}>{count}</Text> : <CloudUpload size={22} color={tint} />}
                                {count > 0 && <Text style={styles.bigCaption}>{synced ? 'sent' : 'to send'}</Text>}
                            </View>
                        </View>
                        {hasIsland && (
                            <View style={styles.coins}>
                                {Array.from({ length: COINS }, (_, i) => {
                                    const used = i < Math.min(count, COINS);
                                    return <View key={i} style={[styles.coin, used ? (synced ? { backgroundColor: tint, borderColor: tint } : { borderColor: tint, backgroundColor: `${tint}33` }) : null]} />;
                                })}
                            </View>
                        )}
                    </Animated.View>
                </Animated.View>
            </Pressable>}
            {mode === 'offline' && failed.length > 0 && (
                <View style={styles.failed}>
                    <Text style={styles.failedText} numberOfLines={2}>{failed.length} saved {failed.length === 1 ? 'item' : 'items'} could not sync: {failed[0].failed}</Text>
                    <View style={{ flexDirection: 'row', gap: 14 }}>
                        <Pressable onPress={() => retryFailedItem(failed[0].id)}><Text style={styles.failedAction}>Retry</Text></Pressable>
                        <Pressable onPress={() => discardOutboxItem(failed[0].id)}><Text style={[styles.failedAction, { color: '#FF6B6B' }]}>Remove</Text></Pressable>
                    </View>
                </View>
            )}
        </View>
    );
};

const styles = StyleSheet.create({
    wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 9999, elevation: 9999 },
    capsule: { backgroundColor: '#000', overflow: 'hidden', alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
    compact: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 7 },
    compactPill: { justifyContent: 'center', gap: 7 },
    compactText: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#FFFFFF' },
    mini: { width: 23, height: 23, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    countPill: { minWidth: 23, height: 21, borderRadius: 11, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
    countText: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#0B0B0C' },
    dot: { width: 8, height: 8, borderRadius: 4 },
    card: { paddingHorizontal: 18, justifyContent: 'center', gap: 9 },
    cardRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    disc: { width: 40, height: 40, borderRadius: 20, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
    title: { fontFamily: fonts.bodyBold, fontSize: 14.5, color: '#FFFFFF' },
    sub: { fontFamily: fonts.body, fontSize: 11.5, color: 'rgba(255,255,255,0.7)', marginTop: 1 },
    big: { minWidth: 44, alignItems: 'center' },
    bigText: { fontFamily: fonts.bodyBold, fontSize: 24, lineHeight: 27 },
    bigCaption: { fontFamily: fonts.bodyBold, fontSize: 9, color: 'rgba(255,255,255,0.55)', letterSpacing: 0.4 },
    coins: { flexDirection: 'row', gap: 5, paddingBottom: 2 },
    coin: { flex: 1, height: 6, borderRadius: 3, borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)', backgroundColor: 'rgba(255,255,255,0.08)' },
    failed: { marginTop: 8, marginHorizontal: 24, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 16, backgroundColor: '#1C1C1E', gap: 6 },
    failedText: { fontFamily: fonts.body, fontSize: 12, color: '#FFFFFF' },
    failedAction: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#7BB0FF' },
});
