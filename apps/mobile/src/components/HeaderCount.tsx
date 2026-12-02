import { Text, StyleSheet } from 'react-native';
import { fonts } from '../theme/tokens';

/**
 * A count in the Home header: small and raised at the icon's top right, like the "th" after a date, so the pill stays narrow
 * on small phones. The button it sits in needs no extra width for it.
 */
export function HeaderCount({ value, color }: { value: number; color: string }) {
    return <Text style={[s.count, { color }]} allowFontScaling={false} numberOfLines={1}>{value > 99 ? '99+' : value}</Text>;
}

const s = StyleSheet.create({
    count: { position: 'absolute', top: 4, left: 25, fontFamily: fonts.bodyBold, fontSize: 10, lineHeight: 12 },
});
