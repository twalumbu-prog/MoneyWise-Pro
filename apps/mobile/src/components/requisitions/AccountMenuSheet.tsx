import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator, Alert, ScrollView, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { X, Check, LogOut } from 'lucide-react-native';
import { OrgAvatar } from '../OrgAvatar';
import { useAuth } from '../../context/AuthContext';
import { colors, fonts, radius } from '../../theme/tokens';
import { SheetModal } from '../SheetModal';
import { AnimatedSegmented, AnimatedTabContent } from '../AnimatedTabs';

interface Props {
    visible: boolean;
    onClose: () => void;
}

function getRoleLabel(role: string | null) {
    if (!role) return 'Member';
    switch (role.toUpperCase()) {
        case 'ADMIN': return 'Administrator';
        case 'ACCOUNTANT': return 'Senior Accountant';
        case 'CASHIER': return 'Financial Cashier';
        case 'REQUESTOR': return 'Staff Member';
        default: return role;
    }
}

const isPersonalOrg = (name?: string | null) => {
    if (!name) return false;
    const n = name.toLowerCase();
    return n.includes('workspace') || n.includes('personal') || n.includes('individual');
};

export const AccountMenuSheet: React.FC<Props> = ({ visible, onClose }) => {
    const insets = useSafeAreaInsets();
    // Always the same height, so the sheet doesn't jump when switching tabs.
    const { height: screenHeight } = useWindowDimensions();
    const router = useRouter();
    const queryClient = useQueryClient();
    const {
        user, userName, userRole, organizationId, organizationName,
        userOrganizations, switchOrganization, signOut,
    } = useAuth();

    const [switchingId, setSwitchingId] = useState<string | null>(null);

    const isCurrentPersonal = isPersonalOrg(organizationName);
    const [activeTab, setActiveTab] = useState<'PERSONAL' | 'BUSINESS'>(isCurrentPersonal ? 'PERSONAL' : 'BUSINESS');

    const activeOrgs = userOrganizations.filter((uo) => uo.status === 'ACTIVE' || !uo.status);
    const personalOrgs = activeOrgs.filter((uo) => isPersonalOrg(uo.organization?.name));
    const businessOrgs = activeOrgs.filter((uo) => !isPersonalOrg(uo.organization?.name));

    // The account in use is always first; the rest keep their order.
    const currentList = [...(activeTab === 'PERSONAL' ? personalOrgs : businessOrgs)]
        .sort((a, b) => Number(b.organization?.id === organizationId) - Number(a.organization?.id === organizationId));

    const handleSwitch = async (targetOrgId: string) => {
        if (targetOrgId === organizationId || switchingId) return;
        setSwitchingId(targetOrgId);
        try {
            await switchOrganization(targetOrgId);
            await queryClient.invalidateQueries();
            onClose();
            router.replace('/');
        } catch (err: any) {
            Alert.alert('Switch Failed', err?.message || 'Failed to switch organization');
        } finally {
            setSwitchingId(null);
        }
    };

    const handleSignOut = () => {
        onClose();
        Alert.alert('Sign out?', 'You’ll need to sign in again to use MoneyWise.', [
            { text: 'Cancel', style: 'cancel' },
            {
                text: 'Sign out',
                style: 'destructive',
                onPress: async () => {
                    try {
                        await signOut();
                    } finally {
                        router.replace('/(auth)/login');
                    }
                },
            },
        ]);
    };

    const currentOrg = userOrganizations.find((uo) => uo.organization?.id === organizationId)?.organization;

    return (
        <SheetModal visible={visible} onRequestClose={onClose}>
            <View style={[styles.sheet, { height: Math.round(screenHeight * 0.67), paddingBottom: Math.max(insets.bottom, 16) }]}>
                <View style={styles.handle} />

                <View style={styles.header}>
                    <OrgAvatar name={organizationName || userName || 'U'} url={currentOrg?.logo_url} size={44} />
                    <View style={styles.userMain}>
                        <Text style={styles.userName} numberOfLines={1}>
                            {userName || user?.email || 'Account'}
                        </Text>
                        <Text style={styles.userRole}>
                            {getRoleLabel(userRole)} {organizationName ? `• ${organizationName}` : ''}
                        </Text>
                    </View>
                    <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
                        <X size={18} color={colors.textFaint} />
                    </Pressable>
                </View>

                {/* Personal | MoneyWise Pro */}
                <View style={styles.tabWrap}>
                    <AnimatedSegmented
                        value={activeTab}
                        onChange={(v) => setActiveTab(v as 'PERSONAL' | 'BUSINESS')}
                        trackStyle={styles.tabTrack}
                        indicatorStyle={styles.tabIndicator}
                        itemStyle={styles.tabBtn}
                        items={(['PERSONAL', 'BUSINESS'] as const).map((tab) => ({
                            value: tab,
                            content: (
                                <Text style={[styles.tabBtnText, activeTab === tab && styles.tabBtnTextActive]}>
                                    {tab === 'PERSONAL' ? `Personal (${personalOrgs.length})` : `MoneyWise Pro (${businessOrgs.length})`}
                                </Text>
                            ),
                        }))}
                    />
                </View>

                <AnimatedTabContent tabKey={activeTab} index={activeTab === 'BUSINESS' ? 1 : 0} style={styles.scroll}>
                <ScrollView
                    key={activeTab}
                    style={styles.scroll}
                    contentContainerStyle={styles.body}
                    showsVerticalScrollIndicator={true}
                    bounces={true}
                >
                    <Text style={styles.sectionTitle}>
                        {activeTab === 'PERSONAL' ? 'PERSONAL ACCOUNT' : 'MONEYWISE PRO ACCOUNTS'}
                    </Text>

                    {currentList.length > 0 ? (
                        currentList.map((uo) => {
                            const org = uo.organization;
                            if (!org) return null;
                            const isCurrent = org.id === organizationId;
                            const isSwitchingThis = switchingId === org.id;

                            return (
                                <Pressable
                                    key={org.id}
                                    disabled={isCurrent || !!switchingId}
                                    onPress={() => void handleSwitch(org.id)}
                                    style={({ pressed }) => [
                                        styles.orgRow,
                                        isCurrent && styles.orgRowActive,
                                        pressed && !isCurrent && { opacity: 0.7 },
                                    ]}
                                >
                                    <OrgAvatar name={org.name} url={org.logo_url} size={36} />
                                    <View style={styles.orgMain}>
                                        <Text style={[styles.orgName, isCurrent && styles.orgNameActive]} numberOfLines={1}>
                                            {org.name}
                                        </Text>
                                        <Text style={styles.orgRoleSub}>
                                            {getRoleLabel(uo.role)}
                                        </Text>
                                    </View>
                                    {isSwitchingThis ? (
                                        <ActivityIndicator size="small" color={colors.blue} />
                                    ) : isCurrent ? (
                                        <View style={styles.activeBadge}>
                                            <Check size={14} color={colors.textMuted} />
                                            <Text style={styles.activeBadgeText}>Active</Text>
                                        </View>
                                    ) : null}
                                </Pressable>
                            );
                        })
                    ) : (
                        <View style={styles.emptyBox}>
                            <Text style={styles.emptyText}>
                                {activeTab === 'PERSONAL'
                                    ? 'No Personal Account found.'
                                    : 'No MoneyWise Pro business accounts found.'}
                            </Text>
                        </View>
                    )}

                </ScrollView>
                </AnimatedTabContent>

                <View style={styles.footer}>
                    <Pressable
                        onPress={handleSignOut}
                        style={({ pressed }) => [styles.signOutRow, pressed && { opacity: 0.7 }]}
                    >
                        <View style={styles.signOutIconWrap}>
                            <LogOut size={18} color={colors.danger} />
                        </View>
                        <Text style={styles.signOutText}>Sign Out</Text>
                    </Pressable>
                </View>
            </View>
        </SheetModal>
    );
};

const styles = StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,42,60,0.5)' },
    sheet: {
        position: 'absolute', left: 0, right: 0, bottom: 0,
        backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24,
        overflow: 'hidden',
    },
    handle: { width: 48, height: 5, borderRadius: 3, backgroundColor: colors.border, alignSelf: 'center', marginTop: 10 },
    header: {
        flexDirection: 'row', alignItems: 'center', gap: 14,
        paddingHorizontal: 20, paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: colors.canvasAlt,
    },
    avatar: {
        width: 44, height: 44, borderRadius: 22, backgroundColor: colors.navy,
        alignItems: 'center', justifyContent: 'center',
    },
    avatarText: { fontFamily: fonts.bodyBold, fontSize: 16, color: '#FFFFFF' },
    userMain: { flex: 1, gap: 2 },
    userName: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.navy },
    userRole: { fontFamily: fonts.bodyMedium, fontSize: 12, color: colors.textMuted },
    closeBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.canvasAlt, alignItems: 'center', justifyContent: 'center' },
    scroll: { flex: 1 },
    body: { paddingHorizontal: 20, paddingTop: 4, gap: 10, paddingBottom: 16 },
    tabWrap: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 8 },
    footer: { paddingHorizontal: 20, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.border },
    tabTrack: {
        flexDirection: 'row',
        backgroundColor: '#F3F4F6',
        borderRadius: radius.pill,
        padding: 4,
    },
    tabBtn: {
        flex: 1,
        paddingVertical: 8,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: radius.pill,
    },
    tabIndicator: {
        borderRadius: radius.pill,
        backgroundColor: '#FFFFFF',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.1,
        shadowRadius: 3,
        elevation: 2,
    },
    tabBtnText: {
        fontFamily: fonts.bodyMedium,
        fontSize: 12.5,
        color: '#6B7280',
    },
    tabBtnTextActive: {
        fontFamily: fonts.bodyBold,
        color: colors.navy,
    },
    emptyBox: {
        padding: 20,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.canvasAlt,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.border,
    },
    emptyText: {
        fontFamily: fonts.bodyMedium,
        fontSize: 13,
        color: colors.textMuted,
        textAlign: 'center',
    },
    sectionTitle: {
        fontFamily: fonts.bodyBold, fontSize: 11, color: colors.textFaint,
        letterSpacing: 1.1, marginBottom: 4,
    },
    orgRow: {
        flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14,
        borderRadius: radius.md, borderWidth: 1, borderColor: colors.border,
        backgroundColor: colors.surface,
    },
    orgRowActive: { borderColor: '#B4BAC4' },
    orgIconWrap: {
        width: 36, height: 36, borderRadius: 18, backgroundColor: colors.canvasAlt,
        alignItems: 'center', justifyContent: 'center',
    },
    orgIconWrapActive: {
        backgroundColor: '#EBF4FF',
    },
    orgMain: { flex: 1, gap: 2 },
    orgName: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    orgNameActive: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.navy },
    orgRoleSub: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted },
    activeBadge: {
        flexDirection: 'row', alignItems: 'center', gap: 4,
        paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill,
        backgroundColor: '#F3F4F6',
    },
    activeBadgeText: { fontFamily: fonts.bodyBold, fontSize: 11, color: colors.textMuted },
    signOutRow: {
        flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14,
        borderRadius: radius.md, borderWidth: 1, borderColor: '#FEE2E2',
        backgroundColor: '#FEF2F2',
    },
    signOutIconWrap: {
        width: 36, height: 36, borderRadius: 18, backgroundColor: '#FEE2E2',
        alignItems: 'center', justifyContent: 'center',
    },
    signOutText: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.danger },
});
