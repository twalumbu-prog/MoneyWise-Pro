import { View, Text } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Landmark, Banknote, Smartphone, Wallet, CreditCard } from 'lucide-react-native';
import { MTN_D, AIRTEL_D } from '../onboarding/personal/ProviderLogos';

const INK = '#000000';

type Kind = 'MTN' | 'AIRTEL' | 'ZAMTEL' | 'BANK' | 'CASH' | 'CARD' | 'MOBILE' | 'OTHER';

/** Which company an external wallet belongs to, from its provider and name ("MTN MoMo", "Airtel Money", "Zanaco"…). */
export function walletKind(name: string, providerType?: string | null, providerName?: string | null): Kind {
    const s = `${providerName ?? ''} ${name}`.toLowerCase();
    if (/\bmtn\b|momo/.test(s)) return 'MTN';
    if (/airtel/.test(s)) return 'AIRTEL';
    if (/zamtel|kwacha/.test(s)) return 'ZAMTEL';
    if (/\bcash\b/.test(s) || name === 'CASH') return 'CASH';
    if (/\bcard\b|visa/.test(s)) return 'CARD';
    if (providerType === 'BANK' || /bank|zanaco|absa|fnb|stanbic|indo|natsave|znbs|atlas|access|ecobank|citi|investrust/.test(s)) return 'BANK';
    if (providerType === 'MOBILE_MONEY' || /mobile money/.test(s)) return 'MOBILE';
    return 'OTHER';
}

/**
 * An external wallet's company mark in black outline (no brand colours), so the Home list stays calm: MTN and Airtel
 * from their own logo shapes, Zamtel as its initial, and banks, cash and others as a line icon, all in a thin black ring.
 */
export const OutlineWalletLogo: React.FC<{ name: string; providerType?: string | null; providerName?: string | null; size?: number }> = ({ name, providerType, providerName, size = 32 }) => {
    const kind = walletKind(name, providerType, providerName);
    const icon = Math.round(size * 0.5);
    return (
        <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 1.25, borderColor: INK, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }}>
            {kind === 'MTN' && (
                <Svg width={size * 0.72} height={size * 0.36} viewBox="0 0 1280 640"><Path d={MTN_D} fill={INK} /></Svg>
            )}
            {kind === 'AIRTEL' && (
                <Svg width={size * 0.6} height={size * 0.6} viewBox="-2.3 -2.3 81.22 81.66" preserveAspectRatio="xMidYMid meet">
                    {AIRTEL_D.map((d, i) => <Path key={i} d={d} fill={INK} />)}
                </Svg>
            )}
            {kind === 'ZAMTEL' && <Text style={{ fontSize: size * 0.42, fontWeight: '800', color: INK, marginTop: -1 }}>Z</Text>}
            {kind === 'BANK' && <Landmark size={icon} color={INK} strokeWidth={1.6} />}
            {kind === 'CASH' && <Banknote size={icon} color={INK} strokeWidth={1.6} />}
            {kind === 'CARD' && <CreditCard size={icon} color={INK} strokeWidth={1.6} />}
            {kind === 'MOBILE' && <Smartphone size={icon} color={INK} strokeWidth={1.6} />}
            {kind === 'OTHER' && <Wallet size={icon} color={INK} strokeWidth={1.6} />}
        </View>
    );
};
