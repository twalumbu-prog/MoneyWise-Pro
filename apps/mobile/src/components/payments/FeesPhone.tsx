import { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Phone } from 'lucide-react-native';
import { schoolFeesService, zambianMobileDigits } from 'core';
import { PrimaryButton } from './PrimaryButton';
import { fieldStyles, FIELD_ICON } from './fields';
import { colors, fonts, type } from '../../theme/tokens';
import { SERVICE_ART } from '../icons/serviceArt';
import { F, FeesAlert, fs } from './feesUi';

/**
 * The number the schools have for the parent. It is the link to the children, so this is all that is asked: no code.
 * It is saved on the account, so it is only asked once (and can be changed from the children list).
 */
export function FeesPhone({ initial, onDone, onCancel }: { initial?: string | null; onDone: () => void; onCancel?: () => void }) {
    const [number, setNumber] = useState(initial ? initial.replace(/^\+260/, '0') : '');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const digits = zambianMobileDigits(number);

    const save = async () => {
        if (!digits) return;
        setBusy(true); setError(null);
        try { await schoolFeesService.setPhone(`+260${digits}`); onDone(); }
        catch (e: any) { setError(e?.message || 'We couldn’t save that number. Please try again.'); }
        finally { setBusy(false); }
    };

    return (
        <ScrollView contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled">
            <Image source={SERVICE_ART.school} style={styles.art} accessibilityIgnoresInvertColors />
            <View style={{ gap: 6 }}>
                <Text style={fs.pageTitle}>Find your children</Text>
                <Text style={styles.lead}>Enter the phone number your child’s school has for you. It shows us who to pay for.</Text>
            </View>
            <View style={[fieldStyles.box, { borderRadius: 14 }]}>
                <Phone size={FIELD_ICON} color={colors.textFaint} />
                <TextInput
                    style={fieldStyles.input} value={number} onChangeText={(v) => { setNumber(v); setError(null); }}
                    keyboardType="phone-pad" textContentType="telephoneNumber" autoComplete="tel" autoFocus accessibilityLabel="Phone number the school has for you"
                    placeholder="097 123 4567" placeholderTextColor={colors.textFaint} autoCorrect={false} onSubmitEditing={save}
                />
            </View>
            {!!error && <FeesAlert>{error}</FeesAlert>}
            <View style={{ gap: 16 }}>
                <PrimaryButton label="Find my children" disabled={!digits} busy={busy} onPress={save} />
                {onCancel && <Pressable onPress={onCancel} hitSlop={10} accessibilityRole="button" style={{ alignSelf: 'center' }}><Text style={fs.link}>Cancel</Text></Pressable>}
            </View>
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    // From the top, so the keyboard never covers the field or the button.
    wrap: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 28, gap: 20 },
    art: { width: 72, height: 72, resizeMode: 'contain' },
    lead: { fontFamily: fonts.body, fontSize: type.title, lineHeight: 20, color: F.quiet },
});
