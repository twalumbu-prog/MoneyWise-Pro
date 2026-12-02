import { View, StyleSheet } from 'react-native';
import Svg, { Defs, LinearGradient, Stop, Path, Circle } from 'react-native-svg';
import { Calendar, Compass, Crown, Flame, Gem, Lock, PiggyBank, Receipt, Rocket, Shield, Target, TrendingUp, Zap, type LucideIcon } from 'lucide-react-native';
import { fonts } from '../theme/tokens';
import { Text } from 'react-native';

/**
 * The drawn medals for awards, personal records and leagues. Each family has its own shape (a flame-day hexagon, a money shield,
 * a mission star, an explorer circle) and each tier its own metal, so no two look like the same sticker.
 */
export type MedalShape = 'hexagon' | 'shield' | 'burst' | 'circle' | 'gem';
export interface Metal { light: string; dark: string; rim: string }

export const METALS: Record<string, Metal> = {
    BRONZE: { light: '#F4B183', dark: '#B4622D', rim: '#8A4A22' },
    SILVER: { light: '#E6ECF5', dark: '#8E9BB0', rim: '#6B778C' },
    GOLD: { light: '#FFE27A', dark: '#E3A008', rim: '#B27B00' },
    SAPPHIRE: { light: '#8FC2FF', dark: '#0B57D0', rim: '#0842A0' },
    DIAMOND: { light: '#C9F7FF', dark: '#22B8CF', rim: '#0E7490' },
    PLATINUM: { light: '#D9CCFF', dark: '#7C5CE0', rim: '#5B3FC0' },
    FLAME: { light: '#FFC46B', dark: '#F05A12', rim: '#C2410C' },
    LEAF: { light: '#A7F3C0', dark: '#16A34A', rim: '#0F7A37' },
    LOCKED: { light: '#EEF0F3', dark: '#CDD2DA', rim: '#B8BEC8' },
};
export const LEAGUE_METALS = ['BRONZE', 'SILVER', 'GOLD', 'SAPPHIRE', 'DIAMOND'];

const PATHS: Record<Exclude<MedalShape, 'circle'>, string> = {
    hexagon: 'M50 3 L91 26.5 L91 73.5 L50 97 L9 73.5 L9 26.5 Z',
    shield: 'M50 3 L90 16 L90 50 C90 74 73 89 50 97 C27 89 10 74 10 50 L10 16 Z',
    burst: 'M50 2 L61 17 L79 11 L80 30 L98 36 L87 51 L98 66 L80 71 L79 91 L61 84 L50 98 L39 84 L21 91 L20 71 L2 66 L13 51 L2 36 L20 30 L21 11 L39 17 Z',
    gem: 'M26 8 L74 8 L96 36 L50 96 L4 36 Z',
};

export function Medal({ shape, metal, Icon, size = 64, locked, label }: { shape: MedalShape; metal: string; Icon: LucideIcon; size?: number; locked?: boolean; label?: string }) {
    const m = METALS[locked ? 'LOCKED' : metal] ?? METALS.BRONZE;
    const id = `medal-${locked ? 'LOCKED' : metal}`;
    const outline = (scale: number, fill: string, stroke?: string) => {
        const t = `translate(${50 * (1 - scale)} ${50 * (1 - scale)}) scale(${scale})`;
        return shape === 'circle'
            ? <Circle cx="50" cy="50" r={47 * scale} fill={fill} stroke={stroke} strokeWidth={stroke ? 3 : 0} />
            : <Path d={PATHS[shape]} transform={t} fill={fill} stroke={stroke} strokeWidth={stroke ? 3 : 0} strokeLinejoin="round" />;
    };
    return (
        <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
            <Svg width={size} height={size} viewBox="0 0 100 100" style={StyleSheet.absoluteFill}>
                <Defs>
                    <LinearGradient id={id} x1="0" y1="0" x2="1" y2="1"><Stop offset="0" stopColor={m.light} /><Stop offset="1" stopColor={m.dark} /></LinearGradient>
                </Defs>
                {outline(1, m.rim)}
                {outline(0.88, `url(#${id})`)}
                {outline(0.66, 'none', 'rgba(255,255,255,0.55)')}
                <Path d="M24 30 Q36 16 54 15" stroke="rgba(255,255,255,0.75)" strokeWidth="4" strokeLinecap="round" fill="none" />
            </Svg>
            <View style={label ? { marginTop: -size * 0.12 } : undefined}>
                {locked ? <Lock size={size * 0.3} color="#8A93A3" /> : <Icon size={size * (label ? 0.28 : 0.38)} color="#FFFFFF" strokeWidth={2.4} />}
            </View>
            {!!label && !locked && <Text style={[s.label, { bottom: size * 0.17, fontSize: size * 0.19 }]}>{label}</Text>}
        </View>
    );
}

/** How one award is drawn, from what it is for. */
export function awardArt(a: { id: string; family: string; tier: string; progress: { need: number } | null }): { shape: MedalShape; metal: string; Icon: LucideIcon; label?: string } {
    const metal = a.tier;
    if (a.id.startsWith('streak_')) return { shape: 'hexagon', metal, Icon: Flame, label: a.id.slice('streak_'.length) };
    if (a.id.startsWith('txn_')) return { shape: 'shield', metal, Icon: Receipt, label: a.id.slice('txn_'.length) };
    if (/sav|tiny/i.test(a.id)) return { shape: a.family === 'MISSION' ? 'burst' : 'shield', metal, Icon: a.id === 'tiny_start' ? Rocket : PiggyBank };
    if (a.family === 'EXPLORE') return { shape: 'circle', metal, Icon: Compass };
    if (a.family === 'MISSION') return { shape: 'burst', metal, Icon: Target };
    if (a.family === 'CONSISTENCY') return { shape: 'hexagon', metal, Icon: Calendar };
    if (a.tier === 'PLATINUM') return { shape: 'gem', metal, Icon: Gem };
    if (a.tier === 'GOLD') return { shape: 'shield', metal, Icon: Crown };
    return { shape: 'shield', metal, Icon: /act_/.test(a.id) ? Zap : TrendingUp };
}

export const LEAGUE_ICON = Shield;

const s = StyleSheet.create({
    label: { position: 'absolute', fontFamily: fonts.bodyBold, color: '#FFFFFF' },
});
