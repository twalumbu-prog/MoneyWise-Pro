import { useMemo, useState, useCallback } from 'react';
import { TourTarget } from '../components/walkthrough/TourTarget';
import {
    View, Text, SectionList, StyleSheet, ActivityIndicator,
    RefreshControl, TextInput, Pressable, ScrollView, Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, Plus, User, X, CalendarDays, ArrowDownLeft, ArrowUpRight, Trophy, ChevronLeft, CheckCheck } from 'lucide-react-native';
import {
    requisitionService, getStatusConfig, groupByDate, cashbookService, payrollService, isRequestorRole,
} from 'core';
import { RequisitionRow, type RequisitionRowData } from '../components/requisitions/RequisitionRow';
import { InflowCard } from '../components/inflows/InflowCard';
import { InflowDetailSheet } from '../components/inflows/InflowDetailSheet';
import { INFLOW_TABS, getInflowTab, type InflowRow } from '../components/inflows/inflowUtils';
import { OfflineNotice } from '../components/OfflineNotice';
import { NewMenuSheet } from '../components/requisitions/NewMenuSheet';
import { AccountMenuSheet } from '../components/requisitions/AccountMenuSheet';
import { WalkthroughCard } from '../components/walkthrough/WalkthroughCard';
import { walkthroughUi } from '../lib/walkthroughUi';
import { AnimatedSegmented, AnimatedTabContent } from '../components/AnimatedTabs';
import { useTabBarSpace } from '../components/navigation/GlassTabBar';
import { useAuth } from '../context/AuthContext';
import { useEmployers } from '../hooks/useEmployers';
import { colors, fonts, radius } from '../theme/tokens';

/** Status tabs, derived from core's config so they cannot drift from the web inbox. */
const TABS: { label: string; value: string }[] = [
    { label: 'All', value: 'ALL' },
    { label: 'Pending', value: 'PENDING_APPROVAL' },
    { label: 'Reviewed', value: 'REVIEWED' },
    { label: 'Disbursed', value: 'DISBURSED' },
    { label: 'Returned', value: 'CHANGE_SUBMITTED' },
    { label: 'Completed', value: 'COMPLETED' },
];

type InboxMode = 'outflows' | 'inflows';

/** `withTabBar`: the screen is the Inbox tab, so the bottom tab bar overlays it and floating controls must clear it. */
export function InboxScreen({ onBack, withTabBar = false }: { onBack?: () => void; withTabBar?: boolean }) {
    const insets = useSafeAreaInsets();
    const barSpace = useTabBarSpace();
    // Keep the plus button above the bottom tab bar (or just above the home indicator when there is none, as on the /inbox stack route).
    const fabBottom = (withTabBar ? barSpace : insets.bottom) + 16;
    const router = useRouter();
    const { user, userRole, organizationId, organizationName, userOrganizations } = useAuth();
    const isRequestor = isRequestorRole(userRole);

    const currentOrg = userOrganizations.find((uo) => uo.organization?.id === organizationId)?.organization;
    const activeOrgName = currentOrg?.name || organizationName || '';
    const isPersonal = activeOrgName.toLowerCase().includes('workspace') ||
        activeOrgName.toLowerCase().includes('personal') ||
        activeOrgName.toLowerCase().includes('individual') ||
        activeOrgName.toLowerCase().includes('private');

    const { employers } = useEmployers();
    const qc = useQueryClient();
    const [markingAll, setMarkingAll] = useState(false);
    // Home's Orders card opens straight on money coming in.
    const { mode: initialMode } = useLocalSearchParams<{ mode?: string }>();
    const [mode, setMode] = useState<InboxMode>(initialMode === 'inflows' ? 'inflows' : 'outflows');
    const [tab, setTab] = useState('ALL');
    const [inflowTab, setInflowTab] = useState('ALL');
    const [search, setSearch] = useState('');
    const sortOrder: 'desc' | 'asc' = 'desc';
    const [selectedInflow, setSelectedInflow] = useState<InflowRow | null>(null);
    const [newMenuOpen, setNewMenuOpen] = useState(false);
    const [accountMenuOpen, setAccountMenuOpen] = useState(false);

    const { data, isLoading, isError, error, refetch, isRefetching } = useQuery({
        queryKey: ['requisitions', organizationId],
        queryFn: () => requisitionService.getAll(),
        enabled: !!organizationId,
    });

    // Requestors see their own payslips as "inflows"; everyone else sees the
    // cash ledger's money-in entries — same split as web's RequisitionList.
    const {
        data: inflowsData, isLoading: inflowsLoading, isRefetching: inflowsRefetching, refetch: refetchInflows,
    } = useQuery({
        queryKey: ['inflows', organizationId, isRequestor, user?.id],
        queryFn: async (): Promise<InflowRow[]> => {
            if (isRequestor && user?.id) {
                const allStaff = await payrollService.listStaff();
                const me = allStaff.find((s) => s.user_id === user.id);
                if (!me) return [];
                const history = await payrollService.getStaffPayrollHistory(me.id);
                return history.map((h) => ({
                    id: h.id,
                    description: `Payroll Notification - ${h.payroll_runs.period_label}`,
                    debit: h.net_pay,
                    status: 'COMPLETED',
                    date: h.payroll_runs.run_at || new Date().toISOString(),
                    created_at: h.payroll_runs.run_at || new Date().toISOString(),
                    reference_number: 'PAYROLL',
                    account_type: 'BANK',
                }));
            }
            return (await cashbookService.getEntries({ entryType: 'INFLOW', limit: 1000 })) || [];
        },
        enabled: !!user && !!organizationId,
    });

    const visibleTabs = useMemo(() => {
        if (isPersonal) {
            return TABS.filter((t) => t.value !== 'PENDING_APPROVAL' && t.value !== 'REVIEWED');
        }
        return TABS;
    }, [isPersonal]);

    const rows: RequisitionRowData[] = Array.isArray(data) ? data : [];
    const inflows: InflowRow[] = Array.isArray(inflowsData) ? inflowsData : [];

    const sections = useMemo(() => {
        const q = search.trim().toLowerCase();
        const filtered = rows.filter((r) => {
            if (tab !== 'ALL' && getStatusConfig(r.status).tab !== tab) return false;
            if (!q) return true;
            return (
                r.description?.toLowerCase().includes(q) ||
                r.requestor_name?.toLowerCase().includes(q) ||
                String(r.estimated_total).includes(q)
            );
        });
        return groupByDate(filtered, (r) => r.created_at, sortOrder).map((g) => ({
            title: g.dateLabel,
            data: g.items,
        }));
    }, [rows, tab, search, sortOrder]);

    const countFor = useCallback(
        (value: string) =>
            value === 'ALL'
                ? rows.length
                : rows.filter((r) => getStatusConfig(r.status).tab === value).length,
        [rows],
    );

    const inflowCountFor = useCallback(
        (value: string) =>
            value === 'ALL'
                ? inflows.length
                : inflows.filter((r) => getInflowTab(r) === value).length,
        [inflows],
    );

    const inflowSections = useMemo(() => {
        const q = search.trim().toLowerCase();
        const filtered = inflows.filter((row) => {
            if (inflowTab !== 'ALL' && getInflowTab(row) !== inflowTab) return false;
            if (!q) return true;
            return (
                row.description?.toLowerCase().includes(q) ||
                (row.reference_number || '').toLowerCase().includes(q)
            );
        });
        return groupByDate(filtered, (r) => r.date || r.created_at || new Date().toISOString(), sortOrder).map((g) => ({
            title: g.dateLabel,
            data: g.items,
        }));
    }, [inflows, inflowTab, search, sortOrder]);

    const open = (id: string) => router.push(`/requisition/${id}`);

    // Mark all read: one call clears the new-flag on every request; the list and the badges follow.
    const unreadCount = rows.filter((r) => r.has_unread_updates).length;
    const markAllRead = async () => {
        if (markingAll || unreadCount === 0) return;
        setMarkingAll(true);
        qc.setQueryData<RequisitionRowData[]>(['requisitions', organizationId], (prev) => (Array.isArray(prev) ? prev.map((r) => ({ ...r, has_unread_updates: false })) : prev));
        try {
            await requisitionService.markAllRead();
        } catch (e: any) {
            Alert.alert('Could not mark all as read', e?.message ?? 'Please try again.');
            await qc.invalidateQueries({ queryKey: ['requisitions', organizationId] });
        } finally {
            setMarkingAll(false);
            void qc.invalidateQueries({ queryKey: ['badge-total'] });
        }
    };

    return (
        <View style={[styles.root, { paddingTop: insets.top + 12 }]}>
            <View style={styles.header}>
                <View style={styles.titleRow}>
                    {onBack && (
                        <Pressable onPress={onBack} hitSlop={12} accessibilityLabel="Back to Home" style={styles.backBtn}>
                            <ChevronLeft size={26} color={colors.text} />
                        </Pressable>
                    )}
                    <Text style={styles.title}>Inbox</Text>
                </View>
                <View style={styles.headerActions}>
                    {mode === 'outflows' && unreadCount > 0 ? (
                        <Pressable style={styles.iconBtn} onPress={markAllRead} disabled={markingAll} accessibilityLabel="Mark all as read">
                            <CheckCheck size={18} color={colors.blue} />
                        </Pressable>
                    ) : null}
                    <Pressable
                        style={styles.iconBtn}
                        onPress={walkthroughUi.openList}
                        accessibilityLabel="Getting started checklist"
                    >
                        <Trophy size={18} color={colors.blue} />
                    </Pressable>
                    <Pressable style={styles.iconBtn} onPress={() => router.push('/schedules')} accessibilityLabel="Schedules">
                        <CalendarDays size={18} color={colors.textMuted} />
                    </Pressable>
                    <Pressable
                        style={styles.iconBtn}
                        onPress={() => setAccountMenuOpen(true)}
                        accessibilityLabel="Account and Organizations"
                    >
                        <User size={18} color={colors.textMuted} />
                    </Pressable>
                </View>
            </View>

            <AnimatedSegmented
                value={mode}
                onChange={(v) => setMode(v as 'outflows' | 'inflows')}
                trackStyle={styles.modeRow}
                indicatorStyle={styles.modeIndicator}
                itemStyle={styles.modeBtn}
                items={[
                    {
                        value: 'outflows',
                        content: (
                            <>
                                <ArrowUpRight size={14} color={mode === 'outflows' ? colors.blue : colors.textFaint} />
                                <Text style={[styles.modeBtnText, mode === 'outflows' && styles.modeBtnTextActive]}>Outflows</Text>
                            </>
                        ),
                    },
                    {
                        value: 'inflows',
                        content: (
                            <>
                                <ArrowDownLeft size={14} color={mode === 'inflows' ? colors.blue : colors.textFaint} />
                                <Text style={[styles.modeBtnText, mode === 'inflows' && styles.modeBtnTextActive]}>Inflows</Text>
                            </>
                        ),
                    },
                ]}
            />

            <View style={styles.searchWrap}>
                <Search size={16} color={colors.textFaint} />
                <TextInput
                    style={styles.searchInput}
                    value={search}
                    onChangeText={setSearch}
                    placeholder={mode === 'inflows' ? 'Search inflows' : 'Search requests'}
                    placeholderTextColor={colors.textFaint}
                    returnKeyType="search"
                    autoCorrect={false}
                />
                {search.length > 0 && (
                    <Pressable onPress={() => setSearch('')} accessibilityLabel="Clear search" hitSlop={8}>
                        <X size={15} color={colors.textFaint} />
                    </Pressable>
                )}
            </View>

            {mode === 'outflows' ? (
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.tabsScroll}
                    contentContainerStyle={styles.tabs}
                >
                    {visibleTabs.map((t) => {
                        const active = tab === t.value;
                        const n = countFor(t.value);
                        return (
                            <Pressable
                                key={t.value}
                                onPress={() => setTab(t.value)}
                                style={[styles.tab, active && styles.tabActive]}
                            >
                                <Text style={[styles.tabText, active && styles.tabTextActive]}>
                                    {t.label}{n > 0 ? ` ${n}` : ''}
                                </Text>
                            </Pressable>
                        );
                    })}
                </ScrollView>
            ) : (
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.tabsScroll}
                    contentContainerStyle={styles.tabs}
                >
                    {INFLOW_TABS.map((t) => {
                        const active = inflowTab === t.value;
                        const n = inflowCountFor(t.value);
                        return (
                            <Pressable
                                key={t.value}
                                onPress={() => setInflowTab(t.value)}
                                style={[styles.tab, active && styles.tabActive]}
                            >
                                <Text style={[styles.tabText, active && styles.tabTextActive]}>
                                    {t.label}{n > 0 ? ` ${n}` : ''}
                                </Text>
                            </Pressable>
                        );
                    })}
                </ScrollView>
            )}

            {(mode === 'outflows' ? isLoading : inflowsLoading) && (
                <View style={styles.centre}><ActivityIndicator color={colors.blue} /></View>
            )}

            {mode === 'outflows' && isError && !!data && <OfflineNotice />}
            {mode === 'outflows' && isError && !data && !isLoading && (
                <View style={styles.errorCard}>
                    <Text style={styles.errorTitle}>Couldn’t load requests</Text>
                    <Text style={styles.errorBody}>{(error as Error)?.message}</Text>
                    <Text style={styles.errorHint}>Pull down to try again.</Text>
                </View>
            )}

            <AnimatedTabContent tabKey={mode} index={mode === 'inflows' ? 1 : 0} style={{ flex: 1 }}>
            {mode === 'inflows' ? (
                <SectionList
                    sections={inflowSections}
                    ListHeaderComponent={<WalkthroughCard />}
                    keyExtractor={(item) => String(item.id)}
                    stickySectionHeadersEnabled={false}
                    contentContainerStyle={styles.list}
                    refreshControl={
                        <RefreshControl refreshing={inflowsRefetching} onRefresh={() => { void refetchInflows(); }} tintColor={colors.blue} />
                    }
                    renderSectionHeader={({ section }) => <Text style={styles.dateLabel}>{section.title}</Text>}
                    renderItem={({ item, index, section }) => (
                        <View style={[styles.card, index === 0 && styles.cardFirst, index === section.data.length - 1 && styles.cardLast]}>
                            <InflowCard row={item} onPress={() => setSelectedInflow(item)} />
                            {index < section.data.length - 1 && <View style={styles.rowGap} />}
                        </View>
                    )}
                    ListEmptyComponent={
                        !inflowsLoading ? (
                            <View style={styles.empty}>
                                <Text style={styles.emptyText}>{search || inflowTab !== 'ALL' ? 'Nothing matches that filter.' : 'No inflows yet.'}</Text>
                                {!search && inflowTab === 'ALL' && <Text style={styles.emptySub}>Money-in from sales, deposits and payments will show up here.</Text>}
                            </View>
                        ) : undefined
                    }
                />
            ) : (
            <SectionList
                sections={sections}
                ListHeaderComponent={<WalkthroughCard />}
                keyExtractor={(item) => String(item.id)}
                stickySectionHeadersEnabled={false}
                contentContainerStyle={styles.list}
                refreshControl={
                    <RefreshControl
                        refreshing={isRefetching}
                        onRefresh={() => { void refetch(); }}
                        tintColor={colors.blue}
                    />
                }
                renderSectionHeader={({ section }) => (
                    <Text style={styles.dateLabel}>{section.title}</Text>
                )}
                // Each day renders as one card; rows are separated inside it, so the
                // card chrome is drawn by the section footer wrapper below.
                renderItem={({ item, index, section }) => (
                    <View
                        style={[
                            styles.card,
                            index === 0 && styles.cardFirst,
                            index === section.data.length - 1 && styles.cardLast,
                        ]}
                    >
                        <RequisitionRow req={item} onPress={() => open(item.id)} />
                        {index < section.data.length - 1 && <View style={styles.rowGap} />}
                    </View>
                )}
                ListEmptyComponent={
                    !isLoading && (!isError || !!data) ? (
                        <View style={styles.empty}>
                            <Text style={styles.emptyText}>
                                {search || tab !== 'ALL' ? 'Nothing matches that filter.' : 'No requests yet.'}
                            </Text>
                        </View>
                    ) : undefined
                }
            />
            )}
            </AnimatedTabContent>

            <TourTarget id="inbox-new" style={{ position: 'absolute', right: 20, bottom: fabBottom, width: 56, height: 56, borderRadius: 28 }}>
                <Pressable
                    style={[styles.fab, { position: 'relative', right: 0, bottom: 0 }]}
                    onPress={() => setNewMenuOpen(true)}
                    accessibilityLabel="New"
                >
                    <Plus size={24} color="#FFFFFF" />
                </Pressable>
            </TourTarget>

            <InflowDetailSheet inflow={selectedInflow} onClose={() => setSelectedInflow(null)} />

            <AccountMenuSheet visible={accountMenuOpen} onClose={() => setAccountMenuOpen(false)} />


            <NewMenuSheet
                visible={newMenuOpen}
                onClose={() => setNewMenuOpen(false)}
                mode={mode}
                userRole={userRole}
                isPersonal={isPersonal}
                employerName={employers.length === 1 ? employers[0].name : employers.length > 1 ? 'your employer' : undefined}
                onNewSale={() => {
                    setNewMenuOpen(false);
                    Alert.alert('New Sale', 'Recording sales from the app is coming in a later update — use the web app for now.');
                }}
                onManualEntry={() => { setNewMenuOpen(false); router.push(`/manual-entry?direction=${mode === 'inflows' ? 'in' : 'out'}`); }}
                onLogReceived={() => { setNewMenuOpen(false); router.push('/log-received'); }}
                onNewRequisition={() => { setNewMenuOpen(false); router.push('/requisition/new'); }}
                onSalaryAdvance={() => { setNewMenuOpen(false); router.push('/requisition/new-advance'); }}
                onStaffLoan={() => { setNewMenuOpen(false); router.push('/requisition/new-loan'); }}
                onInvest={() => { setNewMenuOpen(false); router.push('/requisition/new-invest'); }}
                onPayroll={() => { setNewMenuOpen(false); router.push('/apps/payroll/run'); }}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvas },
    header: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        paddingHorizontal: 20, marginBottom: 12,
    },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    backBtn: { marginLeft: -8 },
    title: { fontFamily: fonts.display, fontSize: 30, color: '#000000' },
    headerActions: { flexDirection: 'row', gap: 8 },
    iconBtn: {
        width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface,
        borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center',
    },
    searchWrap: {
        flexDirection: 'row', alignItems: 'center', gap: 8,
        marginHorizontal: 20, paddingHorizontal: 14, paddingVertical: 10,
        backgroundColor: colors.surface, borderRadius: radius.pill,
        borderWidth: 1, borderColor: colors.border,
    },
    searchInput: { flex: 1, fontFamily: fonts.body, fontSize: 14, color: colors.text, padding: 0 },
    tabsScroll: { flexGrow: 0, height: 52, marginTop: 12 },
    tabs: { paddingHorizontal: 20, gap: 8, alignItems: 'center' },
    tab: {
        paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.pill,
        backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
    },
    tabActive: { backgroundColor: colors.chipActiveBg, borderColor: colors.chipActiveBg },
    tabText: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.textMuted },
    tabTextActive: { color: colors.text },
    centre: { paddingVertical: 48, alignItems: 'center' },
    list: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 120 },
    dateLabel: {
        fontFamily: fonts.bodyBold, fontSize: 12, color: '#000000',
        paddingHorizontal: 10, marginTop: 12, marginBottom: 8,
    },
    card: {
        backgroundColor: colors.surface, paddingHorizontal: 20,
        borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.borderStrong,
    },
    cardFirst: {
        borderTopWidth: 1, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 20,
    },
    cardLast: {
        borderBottomWidth: 1, borderBottomLeftRadius: 20, borderBottomRightRadius: 20, paddingBottom: 20,
    },
    rowGap: { height: 28 },
    empty: { paddingVertical: 64, alignItems: 'center' },
    emptyText: { fontFamily: fonts.body, fontSize: 14, color: colors.textFaint },
    emptySub: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint, marginTop: 6, textAlign: 'center', paddingHorizontal: 30 },
    modeRow: {
        flexDirection: 'row', gap: 4, marginHorizontal: 20, marginBottom: 12, padding: 4,
        backgroundColor: colors.chipActiveBg, borderRadius: radius.pill,
    },
    modeBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 9, borderRadius: radius.pill },
    modeIndicator: {
        borderRadius: radius.pill,
        backgroundColor: colors.surface,
        shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 1,
    },
    modeBtnText: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.textFaint },
    modeBtnTextActive: { fontFamily: fonts.bodyBold, color: colors.text },
    errorCard: {
        marginHorizontal: 20, marginTop: 12, backgroundColor: colors.surface,
        borderRadius: radius.md, padding: 16, borderWidth: 1, borderColor: colors.danger,
    },
    errorTitle: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.danger },
    errorBody: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted, marginTop: 6, lineHeight: 19 },
    errorHint: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint, marginTop: 8 },
    fab: {
        position: 'absolute', right: 20, width: 56, height: 56, borderRadius: 28,
        backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center',
        shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 4 },
        elevation: 6,
    },
});
