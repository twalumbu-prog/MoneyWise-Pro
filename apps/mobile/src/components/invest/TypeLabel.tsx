import { StyleSheet, Text, View } from 'react-native';
import { TYPE_CONFIG, type InvestProductType } from '../../data/investCatalog';
import { colors, fonts } from '../../theme/tokens';

/** What kind of investment this is, with its own coloured dot: Unit Trust, Fixed Deposit or Bond. */
export const TypeLabel = ({ type }: { type: InvestProductType }) => (
    <View style={s.pill}>
        <View style={[s.dot, { backgroundColor: TYPE_CONFIG[type].dot }]} />
        <Text style={s.text} numberOfLines={1}>{TYPE_CONFIG[type].label}</Text>
    </View>
);

const s = StyleSheet.create({
    pill: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surface, paddingHorizontal: 9, paddingVertical: 3 },
    dot: { width: 7, height: 7, borderRadius: 4 },
    text: { fontFamily: fonts.bodyMedium, fontSize: 12, lineHeight: 16, color: colors.text },
});
