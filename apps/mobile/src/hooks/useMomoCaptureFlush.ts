import { useEffect } from 'react';
import { Alert, AppState, Platform } from 'react-native';
import { useAuth } from '../context/AuthContext';
import { androidCaptureAvailable, iosIntentAvailable, flushQueued, onIosForeground, captureNoticeDue, clearCaptureDevice, markCaptureNoticeSeen } from '../lib/momoCapture';

/** Each time the app comes to the foreground, send anything capture queued offline (Android listeners, iOS action). */
export function useMomoCaptureFlush() {
    const { user } = useAuth();

    // Signed in as a different account from the one capture runs for: say so once, so a second person on this phone can
    // stop it, and the owner switching between their own logins can keep it.
    useEffect(() => {
        if (!user?.id) return;
        const owner = captureNoticeDue();
        if (!owner) return;
        Alert.alert(
            'Mobile money capture is still on',
            `Messages on this phone still go to ${owner.label}, not this account.`,
            [
                { text: 'Stop it', style: 'destructive', onPress: clearCaptureDevice },
                { text: 'Keep it', onPress: markCaptureNoticeSeen },
            ],
        );
    }, [user?.id]);

    useEffect(() => {
        if (!(Platform.OS === 'android' ? androidCaptureAvailable : iosIntentAvailable)) return;
        const run = Platform.OS === 'ios' ? onIosForeground : flushQueued;
        void run();
        const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void run(); });
        return () => sub.remove();
    }, []);
}
