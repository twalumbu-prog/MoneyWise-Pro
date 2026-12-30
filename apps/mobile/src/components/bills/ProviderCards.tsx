import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Zap } from 'lucide-react-native';
import { ProviderMark } from '../payments/ProviderMark';
import { hapticTick } from '../../lib/haptics';
import { colors, fonts } from '../../theme/tokens';

/** Each network's own soft colour, the same as its account label. */
const TINT: Record<string, string> = { Airtel: '#FDECEC', MTN: '#FFF4C2', Zamtel: '#E4F5EA' };

/** The companies to choose from, as big square cards with their logos. One that can't be paid now says so instead of being missing. */
export function ProviderCards({ providers, value, onPick, fallback }: {
    providers: { name: string; available: boolean; /** Said under a card that can't be picked. */ note?: string }[]; value: string; onPick: (name: string) => void; fallback: typeof Zap;
}) {
    return (
        <View style={s.grid}>
            {providers.map((p) => {
                const on = p.name === value;
                const logo = p.name in TINT; // these logos already spell out the name
                return (
                    <View key={p.name} style={s.cell}>
                        <Pressable
                            onPress={() => { hapticTick(); onPick(p.name); }}
                            disabled={!p.available}
                            style={({ pressed }) => [s.card, { backgroundColor: TINT[p.name] ?? colors.chipActiveBg }, on && s.on, !p.available && { opacity: 0.45 }, pressed && { opacity: 0.75 }]}
                            accessibilityRole="button"
                            accessibilityLabel={p.available ? p.name : `${p.name}, ${(p.note ?? 'Not available now').toLowerCase()}`}
                            accessibilityState={{ selected: on, disabled: !p.available }}
                        >
                            <ProviderMark provider={p.name} size={logo ? 72 : 52} fallback={fallback} />
                            {!logo && <Text style={s.name} numberOfLines={2}>{p.name}</Text>}
                        </Pressable>
                        {!p.available && <Text style={s.off}>{p.note ?? 'Not available now'}</Text>}
                    </View>
                );
            })}
        </View>
    );
}

const s = StyleSheet.create({
    grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -5, rowGap: 10 },
    cell: { width: '33.333%', paddingHorizontal: 5, gap: 4 },
    card: { aspectRatio: 1, borderRadius: 20, borderWidth: 2, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 6 },
    on: { borderColor: colors.blue },
    name: { fontFamily: fonts.bodyBold, fontSize: 13, lineHeight: 16, color: colors.text, textAlign: 'center' },
    off: { fontFamily: fonts.body, fontSize: 12, color: '#5B6472', textAlign: 'center' },
});
