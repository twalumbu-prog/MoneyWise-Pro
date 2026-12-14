import { useEffect } from 'react';
import { View, ActivityIndicator } from 'react-native';
import { router } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { colors } from '../src/theme/tokens';

/**
 * Where Gmail (and other connected services) send the browser back to: moneywise://integrations-return?…
 * The screen that opened the sign-in reads the result from its auth session; on Android the same link also reaches the
 * router, which used to show "Unmatched Route". This page only steps back to that screen, after refreshing what it shows.
 */
export default function IntegrationsReturn() {
    const qc = useQueryClient();
    useEffect(() => {
        void qc.invalidateQueries();
        const t = setTimeout(() => {
            if (router.canGoBack()) router.back();
            else router.replace('/');
        }, 0);
        return () => clearTimeout(t);
    }, [qc]);
    return (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface }}>
            <ActivityIndicator color={colors.blue} />
        </View>
    );
}
