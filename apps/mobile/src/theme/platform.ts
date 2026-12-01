import { Platform } from 'react-native';
import { isLiquidGlassAvailable } from 'expo-glass-effect';

let glass: boolean | null = null;
/** True on iOS builds that can draw the system's real Liquid Glass (iOS 26+). Checked once. */
export function hasLiquidGlass(): boolean {
    if (glass === null) {
        try { glass = Platform.OS === 'ios' && isLiquidGlassAvailable(); } catch { glass = false; }
    }
    return glass;
}

/**
 * Which tab bar is drawn: the system's own (iOS 26 Liquid Glass, Android Material) via NativeTabs, or our floating frosted bar
 * (older iOS, and the web preview).
 */
export const useSystemTabBar = (): boolean => Platform.OS === 'android' || hasLiquidGlass();
