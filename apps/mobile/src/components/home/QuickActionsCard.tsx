import { View, Text, Pressable, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { SendHorizontal, ArrowUpRight, ArrowDownLeft, CheckCheck, CalendarDays, BarChart3 } from 'lucide-react-native';
import { canAuthoriseRequisition, isRequestorRole } from 'core';
import { useAuth } from '../../context/AuthContext';
import { OtherServiceIcon } from '../icons/OtherServiceIcon';
import { HomeCard } from './HomeCard';
import { cardBorder, fonts, type } from '../../theme/tokens';

/**
 * The business (Pro) Home shortcuts, after the web dashboard's "Quick actions", limited to the ones the phone has a
 * screen for. Personal accounts keep the Services card instead.
 */
export const QuickActionsCard: React.FC = () => {
    const router = useRouter();
    const { userRole } = useAuth();
    const requestor = isRequestorRole(userRole);

    const items = [
        { icon: SendHorizontal, label: 'New request', href: '/requisition/new', show: true },
        { icon: ArrowUpRight, label: 'New expense', href: '/manual-entry?direction=out', show: !requestor },
        { icon: ArrowDownLeft, label: 'Record income', href: '/manual-entry?direction=in', show: !requestor },
        { icon: CheckCheck, label: 'Approvals', href: '/approvals', show: canAuthoriseRequisition(userRole) },
        { icon: CalendarDays, label: 'Schedules', href: '/schedules', show: true },
        { icon: BarChart3, label: 'Reports', href: '/reporting', show: !requestor },
    ].filter((i) => i.show);

    return (
        <HomeCard title="Quick Actions">
            <View style={styles.grid}>
                {items.map(({ icon: Icon, label, href }) => (
                    <View key={label} style={styles.cell}>
                        <Pressable onPress={() => router.push(href as any)} style={({ pressed }) => [styles.item, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel={label}>
                            <OtherServiceIcon><Icon size={22} color="#FFFFFF" strokeWidth={2} /></OtherServiceIcon>
                            <Text style={styles.label} numberOfLines={1}>{label}</Text>
                        </Pressable>
                    </View>
                ))}
            </View>
        </HomeCard>
    );
};

const styles = StyleSheet.create({
    grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, rowGap: 8 },
    cell: { width: '33.333%', paddingHorizontal: 4 },
    item: { alignItems: 'center', paddingVertical: 8, borderRadius: 24, borderWidth: 1, borderColor: cardBorder, gap: 4 },
    label: { fontFamily: fonts.bodyMedium, fontSize: type.caption, color: '#000000' },
});
