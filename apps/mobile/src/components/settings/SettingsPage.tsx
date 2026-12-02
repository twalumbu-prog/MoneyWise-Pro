import type { ReactNode } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import { Stack } from 'expo-router';
import { ScreenHeader } from '../ScreenHeader';
import { AccountDetails } from './AccountDetails';
import { PayoutDetails } from './PayoutDetails';
import { colors, fonts } from '../../theme/tokens';

export function SettingsPage({ title, children }: { title: string; children: ReactNode }) {
    return (
        <View style={s.root}>
            <Stack.Screen options={{ headerShown: false }} />
            <ScreenHeader title={title} />
            <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">{children}</ScrollView>
        </View>
    );
}

/** A personal account's one profile page: photo and details, then where money reaches you. */
export function MyProfilePage() {
    return (
        <SettingsPage title="My Profile">
            <AccountDetails />
            <Text style={s.heading}>Where you get paid</Text>
            <PayoutDetails />
        </SettingsPage>
    );
}

const s = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvas },
    scroll: { padding: 20, gap: 14, paddingBottom: 48 },
    heading: { fontFamily: fonts.bodyBold, fontSize: 16, color: '#000000', marginTop: 8 },
});
