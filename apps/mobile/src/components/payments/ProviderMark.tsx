import { Image, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Zap } from 'lucide-react-native';
import { AIRTEL_D, MTN_D } from '../onboarding/personal/ProviderLogos';
import { colors } from '../../theme/tokens';

/** The business being paid, in its own colours. `fallback` is the bill type's icon, for those we have no logo for. */
export function ProviderMark({ provider, size, fallback: Fallback }: { provider: string; size: number; fallback: typeof Zap }) {
    const p = provider.toLowerCase();
    // The logos stand on their own: no circle or border around them.
    if (p.includes('airtel')) return (
        <Svg width={size} height={size} viewBox="-2.3 -2.3 81.22 81.66">
            {AIRTEL_D.map((d, i) => <Path key={i} d={d} fill="#F21016" />)}
        </Svg>
    );
    if (p.includes('mtn')) return (
        <Svg width={size} height={size} viewBox="0 0 1280 640">
            <Path d={MTN_D} fill="#000000" />
        </Svg>
    );
    if (p.includes('zamtel')) return <Image source={require('../../../assets/provider-logos/zamtel.png')} style={{ width: size, height: size }} resizeMode="contain" accessibilityIgnoresInvertColors />;
    if (p.includes('zesco')) return <Image source={require('../../../assets/provider-logos/zesco.png')} style={{ width: size, height: size }} resizeMode="contain" accessibilityIgnoresInvertColors />;
    return (
        <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.chipActiveBg, alignItems: 'center', justifyContent: 'center' }}>
            <Fallback size={size * 0.46} color={colors.navy} />
        </View>
    );
}
