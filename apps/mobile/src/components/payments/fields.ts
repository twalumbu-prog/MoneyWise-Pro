import { StyleSheet } from 'react-native';
import { colors, fonts, radius } from '../../theme/tokens';

/** One look for every field on the payment screens: a soft pill, an icon on the left, 14pt text. */
export const fieldStyles = StyleSheet.create({
    box: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, paddingHorizontal: 16, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.canvasAlt },
    input: { flex: 1, alignSelf: 'stretch', fontFamily: fonts.body, fontSize: 14, color: colors.text, padding: 0 },
    text: { fontFamily: fonts.body, fontSize: 14 },
});
export const FIELD_ICON = 18;
