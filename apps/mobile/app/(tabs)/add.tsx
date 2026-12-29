import { useEffect } from 'react';
import { useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { setQuickAddOpen } from '../../src/lib/barState';

/**
 * Not a page. On iOS 26 the system draws this tab as the round button at the end of the bar, and our + sits exactly over it
 * (see SystemBarOverlay). VoiceOver can still reach the system's own button, so choosing it goes Home and opens the menu.
 */
export default function AddTab() {
    const router = useRouter();
    const focused = useIsFocused();
    useEffect(() => { if (focused) { router.navigate('/'); setQuickAddOpen(true); } }, [focused, router]);
    return null;
}
