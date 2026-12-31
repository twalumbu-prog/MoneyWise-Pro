import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { usePersonalOnboarding } from '../../../hooks/usePersonalOnboarding';
import { cardBorder, colors, fonts, radius, textQuiet, type } from '../../../theme/tokens';

/**
 * "Finish setting up", on the Learn page: the onboarding steps that were skipped, each opening that one step on its own.
 * Gone once everything is done, and for accounts not on the PERSONAL_V2 flow.
 */
export function FinishSetupList() {
    const router = useRouter();
    const { state, checklist } = usePersonalOnboarding();
    if (!state || state.status !== 'COMPLETED') return null;
    const open = checklist.filter((i) => !i.done);
    if (open.length === 0) return null;

    return (
        <View>
            <View style={styles.head}>
                <Text style={styles.title} accessibilityRole="header">Finish setting up</Text>
                <Text style={styles.count}>{checklist.length - open.length} of {checklist.length} done</Text>
            </View>
            <View style={styles.card}>
                {open.map(({ def }, i) => (
                    <Pressable
                        key={def.key}
                        onPress={() => router.push({ pathname: '/personal-onboarding', params: { step: def.key, single: '1' } } as any)}
                        style={({ pressed }) => [styles.row, i > 0 && styles.line, pressed && { opacity: 0.6 }]}
                        accessibilityRole="button"
                    >
                        <Text style={styles.rowText}>{def.checklistLabel}</Text>
                        <ChevronRight size={18} color={colors.textFaint} />
                    </Pressable>
                ))}
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    head: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginBottom: 10 },
    title: { flex: 1, fontFamily: fonts.bodyBold, fontSize: type.heading, color: colors.text },
    count: { fontFamily: fonts.body, fontSize: type.body, color: textQuiet },
    card: { borderRadius: radius.lg, borderWidth: 1, borderColor: cardBorder, paddingHorizontal: 18 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 50 },
    line: { borderTopWidth: 1, borderTopColor: colors.border },
    rowText: { flex: 1, fontFamily: fonts.bodyMedium, fontSize: type.title, color: colors.text },
});
