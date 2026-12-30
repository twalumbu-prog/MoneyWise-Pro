import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, X } from 'lucide-react-native';
import { useAuth } from '../../context/AuthContext';
import { usePersonalAccount } from '../../hooks/usePersonalAccount';
import { usePersonalOnboarding } from '../../hooks/usePersonalOnboarding';
import { AccountMenuSheet } from '../requisitions/AccountMenuSheet';
import { UserAvatar } from '../UserAvatar';
import { GlassButton } from '../GlassButton';
import { colors, fonts } from '../../theme/tokens';

/** Whose money this is: the account's picture in a blue ring, as on Home. Tapping it switches account. */
export function AccountAvatar() {
    const [open, setOpen] = useState(false);
    const { userName } = useAuth();
    const { logoUrl } = usePersonalAccount();
    const { state } = usePersonalOnboarding();
    const picture = logoUrl ?? state?.profile.avatarUrl ?? state?.profile.providerPhotoUrl ?? null;
    const name = [state?.profile.firstName, state?.profile.lastName].filter(Boolean).join(' ') || userName || 'You';
    return (
        <>
            <Pressable onPress={() => setOpen(true)} style={styles.ring} accessibilityRole="button" accessibilityLabel="Account and Organizations">
                <UserAvatar url={picture} name={name} size={36} />
            </Pressable>
            <AccountMenuSheet visible={open} onClose={() => setOpen(false)} />
        </>
    );
}

/** The top of a payment step: close or back on the left, the title in the middle, the account on the right. */
export function StepHeader({ title, onBack, close, right }: { title: string; onBack: () => void; close?: boolean; /** In place of the account picture. */ right?: React.ReactNode }) {
    const insets = useSafeAreaInsets();
    const Icon = close ? X : ArrowLeft;
    return (
        <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
            <GlassButton onPress={onBack} label={close ? 'Close' : 'Back'} size={44}>
                <Icon size={20} color={colors.navy} strokeWidth={2.2} />
            </GlassButton>
            <Text style={styles.title} numberOfLines={1}>{title}</Text>
            {right ?? <AccountAvatar />}
        </View>
    );
}

const styles = StyleSheet.create({
    header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingBottom: 8 },
    title: { flex: 1, textAlign: 'center', fontFamily: fonts.bodyBold, fontSize: 16, color: colors.navy },
    ring: { width: 44, height: 44, borderRadius: 22, borderWidth: 2, borderColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
});
