import { View, Text } from 'react-native';
import Svg, { G, Path } from 'react-native-svg';
import { Landmark, Banknote, Smartphone, Wallet, CreditCard } from 'lucide-react-native';
import { MTN_D, AIRTEL_D } from '../onboarding/personal/ProviderLogos';
import { BANK_MONO } from './bankMonoLogos';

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

/** The bank's own black mark, when we have one. */
function bankMark(name: string, providerName?: string | null): keyof typeof BANK_MONO | null {
    const s = `${providerName ?? ''} ${name}`.toLowerCase();
    if (/zanaco|zambia national commercial/.test(s)) return 'zanaco';
    if (/\bfnb\b|first national/.test(s)) return 'fnb';
    if (/bank of china|\bboc\b/.test(s)) return 'bank-of-china';
    if (/\baccess\b/.test(s)) return 'access';
    return null;
}

/**
 * An external wallet's company mark in plain black, with no ring or tile around it, so the Home list stays calm:
 * MTN's mark, Airtel's symbol (without the word), the bank's own mark for Zanaco, FNB, Access and Bank of China, and a
 * line icon for other banks, cash, cards and anything else. Zamtel has no single-colour mark yet, so it shows its initial.
 */
export const OutlineWalletLogo: React.FC<{ name: string; providerType?: string | null; providerName?: string | null; size?: number; color?: string }> = ({ name, providerType, providerName, size = 32, color = INK }) => {
    const kind = walletKind(name, providerType, providerName);
    const mark = kind === 'BANK' ? bankMark(name, providerName) : null;
    const glyph = Math.round(size * 0.78);
    const icon = Math.round(size * 0.68);
    const m = mark ? BANK_MONO[mark] : null;
    return (
        <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
            {kind === 'MTN' && (
                <Svg width={size} height={size * 0.5} viewBox="0 0 1280 640"><Path d={MTN_D} fill={color} /></Svg>
            )}
            {kind === 'AIRTEL' && (
                // The symbol only (the second path); the first is the "airtel" wordmark.
                <Svg width={glyph} height={glyph} viewBox="18 -0.6 41 41" preserveAspectRatio="xMidYMid meet">
                    <Path d={AIRTEL_D[1]} fill={color} />
                </Svg>
            )}
            {kind === 'ZAMTEL' && <Text style={{ fontSize: size * 0.62, fontWeight: '800', color, lineHeight: size * 0.8 }}>Z</Text>}
            {kind === 'BANK' && m && (
                <Svg width={glyph} height={glyph} viewBox={m.viewBox} preserveAspectRatio="xMidYMid meet">
                    <G transform={`translate(${m.tx},${m.ty})`}><Path d={m.d} fill={color} /></G>
                </Svg>
            )}
            {kind === 'BANK' && !m && <Landmark size={icon} color={color} strokeWidth={1.6} />}
            {kind === 'CASH' && <Banknote size={icon} color={color} strokeWidth={1.6} />}
            {kind === 'CARD' && <CreditCard size={icon} color={color} strokeWidth={1.6} />}
            {kind === 'MOBILE' && <Smartphone size={icon} color={color} strokeWidth={1.6} />}
            {kind === 'OTHER' && <Wallet size={icon} color={color} strokeWidth={1.6} />}
        </View>
    );
};
