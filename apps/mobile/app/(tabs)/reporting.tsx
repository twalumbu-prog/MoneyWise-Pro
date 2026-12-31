import { useMemo, useRef, useState, useCallback, useEffect } from 'react';
import { useTourReady, useTourScroll } from '../../src/lib/tour';
import { TourTarget } from '../../src/components/walkthrough/TourTarget';
import {
    View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator,
    Modal, RefreshControl, Image,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
    ChevronDown, ChevronLeft, ChevronRight, Filter, ArrowUpDown, Check, Settings, Wallet, X,
} from 'lucide-react-native';
import {
    reportService, budgetService, budgetsForRange, accountService, isPersonalOrgName,
    buildReportGroups, computeReportTotals, formatKwacha,
} from 'core';
import type { ReportView, ExpenditureMode, ExpenditureItem } from 'core';
import { AskSheet } from '../../src/components/assistant/AskSheet';
import { useAuth } from '../../src/context/AuthContext';
import { cacheStoreSync } from '../../src/platform/storage';
import { budgetsActivatedKey } from '../budgets';
import { extractEmojiAndName } from '../../src/utils/emoji';
import { BUDGET_BAR, BUDGET_TONES, budgetBarColor, budgetStatus, sectionShare, statusGroup, type StatusGroup } from '../../src/utils/budgetStatus';
import { MoneyWiseMark } from '../../src/components/AccountGlyph';
import { OutlineWalletLogo } from '../../src/components/home/OutlineWalletLogo';
import { ReportHero } from '../../src/components/reporting/ReportHero';
import { PeriodPager } from '../../src/components/reporting/PeriodPager';
import { DateRangeSheet } from '../../src/components/reporting/DateRangeSheet';
import { showDate } from '../../src/components/DatePicker';
import { BucketProgressBar } from '../../src/components/reporting/BucketProgressBar';
import { ReportChartView, type ChartTimeframe, type TrendPoint } from '../../src/components/reporting/ReportChartView';
import { AnimatedSegmented, AnimatedTabContent } from '../../src/components/AnimatedTabs';
import { colors, fonts, radius, textQuiet, type } from '../../src/theme/tokens';
import { OfflineNotice } from '../../src/components/OfflineNotice';
import { useTabBarSpace } from '../../src/components/navigation/GlassTabBar';

function buildChartPeriods(tf: ChartTimeframe): { startDate: string; endDate: string; label: string; shortLabel: string }[] {
    const periods: { startDate: string; endDate: string; label: string; shortLabel: string }[] = [];
    const today = new Date();
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    if (tf === '1D') {
        for (let i = 29; i >= 0; i--) {
            const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
            periods.push({
                startDate: iso(d), endDate: iso(d),
                label: d.toLocaleDateString('en-US', { day: 'numeric', month: 'short' }),
                shortLabel: d.toLocaleDateString('en-US', { day: 'numeric' }),
            });
        }
    } else if (tf === '1W') {
        let end = new Date(today.getFullYear(), today.getMonth(), today.getDate());
        for (let i = 0; i < 12; i++) {
            const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 6);
            periods.unshift({
                startDate: iso(start), endDate: iso(end),
                label: `${start.toLocaleDateString('en-US', { day: 'numeric', month: 'short' })} – ${end.toLocaleDateString('en-US', { day: 'numeric', month: 'short' })}`,
                shortLabel: end.toLocaleDateString('en-US', { day: 'numeric', month: 'short' }),
            });
            end = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 7);
        }
    } else if (tf === '3M') {
        for (let i = 7; i >= 0; i--) {
            const start = new Date(today.getFullYear(), today.getMonth() - i * 3, 1);
            const end = new Date(start.getFullYear(), start.getMonth() + 3, 0);
            periods.push({
                startDate: iso(start), endDate: iso(end),
                label: start.toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
                shortLabel: start.toLocaleDateString('en-US', { month: 'short' }),
            });
        }
    } else if (tf === 'YTD') {
        for (let mo = 0; mo <= today.getMonth(); mo++) {
            const start = new Date(today.getFullYear(), mo, 1);
            const end = new Date(today.getFullYear(), mo + 1, 0);
            periods.push({
                startDate: iso(start), endDate: iso(end),
                label: start.toLocaleDateString('en-US', { month: 'long' }),
                shortLabel: start.toLocaleDateString('en-US', { month: 'short' }),
            });
        }
    } else {
        for (let i = 11; i >= 0; i--) {
            const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
            const end = new Date(d.getFullYear(), d.getMonth() + 1, 0);
            periods.push({
                startDate: iso(d), endDate: iso(end),
                label: d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
                shortLabel: d.toLocaleDateString('en-US', { month: 'short' }),
            });
        }
    }
    return periods;
}

const toLocalISODate = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

type ReportPeriod = 'week' | 'month' | 'quarter' | 'year' | 'ytd' | 'custom';
const PERIOD_LABELS: Record<ReportPeriod, string> = {
    week: 'This week', month: 'This month', quarter: 'This quarter', year: 'This year', ytd: 'Year to date', custom: 'Custom',
};
const PERIOD_ORDER: ReportPeriod[] = ['week', 'month', 'quarter', 'year', 'ytd', 'custom'];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const shortDate = (d: Date) => `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}`;

/**
 * Date span for a preset period, `offset` periods back from the current one (0 = current, -1 = previous, …).
 * Weeks start on Monday; "Year to date" runs Jan 1 → today (or the same day in earlier years); "This year" → 31 Dec.
 * `title` says which period is being viewed (e.g. "November 2026", "Q4 2026").
 */
function periodRange(period: ReportPeriod, offset = 0) {
    const now = new Date();
    const y = now.getFullYear();
    let start: Date, end: Date, title: string;
    if (period === 'week') {
        const back = (now.getDay() + 6) % 7 - 7 * offset;
        start = new Date(y, now.getMonth(), now.getDate() - back);
        end = new Date(y, now.getMonth(), now.getDate() - back + 6);
        title = `${shortDate(start)} – ${shortDate(end)} ${end.getFullYear()}`;
    } else if (period === 'month') {
        start = new Date(y, now.getMonth() + offset, 1);
        end = new Date(y, now.getMonth() + offset + 1, 0);
        title = `${MONTHS[start.getMonth()]} ${start.getFullYear()}`;
    } else if (period === 'quarter') {
        const q = Math.floor(now.getMonth() / 3) * 3 + 3 * offset;
        start = new Date(y, q, 1);
        end = new Date(y, q + 3, 0);
        title = `Q${Math.floor(start.getMonth() / 3) + 1} ${start.getFullYear()}`;
    } else if (period === 'year') {
        start = new Date(y + offset, 0, 1);
        end = new Date(y + offset, 11, 31);
        title = `${y + offset}`;
    } else {
        start = new Date(y + offset, 0, 1);
        end = new Date(y + offset, now.getMonth(), now.getDate());
        title = offset === 0 ? `Year to date ${y}` : `Jan 1 – ${shortDate(end)} ${y + offset}`;
    }
    return { start: toLocalISODate(start), end: toLocalISODate(end), label: PERIOD_LABELS[period], title };
}

/**
 * Net worth rows show who holds the money: the company's own logo, the black bank or mobile money mark from Home, ours for a MoneyWise
 * wallet, and one plain icon for the rest. Income and expense rows have no picture until we have our own set of icons.
 */
const PROVIDER_NAME = /\b(mtn|momo|airtel|zamtel|zanaco|absa|fnb|first national|stanbic|indo[- ]zambia|izb|natsave|znbs|atlas mara|access bank|bank of china|ecobank|citibank|investrust|bank)\b/i;

function ReportGlyph({ name, logoUrl }: { name: string; logoUrl?: string | null }) {
    if (logoUrl) return <Image source={{ uri: logoUrl }} style={{ width: 28, height: 28, borderRadius: 6 }} resizeMode="contain" />;
    if (PROVIDER_NAME.test(name)) return <OutlineWalletLogo name={name} size={30} />;
    if (/\b(wallet|main)\b/i.test(name)) return <MoneyWiseMark size={16} />;
    return <Wallet size={20} color={textQuiet} strokeWidth={1.75} />;
}

type StatusFilter = 'all' | StatusGroup;
const STATUS_FILTERS: { id: StatusFilter; label: string }[] = [
    { id: 'all', label: 'All accounts' }, { id: 'look', label: 'Needs a look' }, { id: 'track', label: 'On track' }, { id: 'none', label: 'No target' },
];

/** What the big figure is called. A person has money left over; a business makes a profit. */
function heroLabel(view: ReportView, personal: boolean, period: ReportPeriod, offset: number, title?: string): string {
    if (view !== 'PROFIT_LOSS') return 'Net worth';
    if (!personal) return 'Total profit';
    if (period === 'custom') return 'Left over in these dates';
    if (offset < 0) return period === 'week' ? `Left over, ${title}` : `Left over in ${title}`;
    return period === 'ytd' ? 'Left over this year so far' : `Left over ${PERIOD_LABELS[period].toLowerCase()}`;
}

export default function ReportingScreen() {
    const barSpace = useTabBarSpace();
    const insets = useSafeAreaInsets();
    const router = useRouter();
    const queryClient = useQueryClient();
    const { organizationId, organizationName, userOrganizations } = useAuth();
    const currentOrg = userOrganizations.find((uo) => uo.organization?.id === organizationId)?.organization;
    const isPersonal = isPersonalOrgName(currentOrg?.name || organizationName || '');

    const [view, setView] = useState<ReportView>('PROFIT_LOSS');
    const [refreshing, setRefreshing] = useState(false);
    const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set(['INCOME', 'EXPENSE', 'ASSET', 'LIABILITY', 'EQUITY']));
    const [expandedAccount, setExpandedAccount] = useState<string | null>(null);

    // Budgets: device-local "activated" toggle set on the Budgets settings
    // screen. Re-read on focus so returning from there reflects the change
    // immediately without needing a full remount.
    const [budgetsActivated, setBudgetsActivated] = useState(() => cacheStoreSync.getItem(budgetsActivatedKey(organizationId)) !== 'false');
    useFocusEffect(useCallback(() => {
        setBudgetsActivated(cacheStoreSync.getItem(budgetsActivatedKey(organizationId)) !== 'false');
    }, [organizationId]));

    // Toolbar filters & settings
    const [excludeZeroSpend, setExcludeZeroSpend] = useState(true);
    const [sortField, setSortField] = useState<'amount' | 'name'>('amount');
    const [sortDesc, setSortDesc] = useState(true);
    const [isSortModalOpen, setIsSortModalOpen] = useState(false);
    const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
    const [isFilterOpen, setIsFilterOpen] = useState(false);

    // Custom Date Range Filter
    const [customFilter, setCustomFilter] = useState<{ start: string; end: string } | null>(null);
    const [period, setPeriod] = useState<ReportPeriod>('month');
    const [periodOffset, setPeriodOffset] = useState(0); // 0 = current period, -1 = the one before, …
    const [isPeriodMenuOpen, setIsPeriodMenuOpen] = useState(false);
    const [periodMenuTop, setPeriodMenuTop] = useState(0);
    const periodBtnRef = useRef<View>(null);
    const [isDateFilterOpen, setIsDateFilterOpen] = useState(false);

    // Chart Full Sub-Screen Slide
    const [chartOpen, setChartOpen] = useState(false);
    const [chartTimeframe, setChartTimeframe] = useState<ChartTimeframe>('1M');

    // Account items state (subaccount transactions)
    const [accountItems, setAccountItems] = useState<Record<string, ExpenditureItem[]>>({});
    const [accountItemsLoading, setAccountItemsLoading] = useState<Record<string, boolean>>({});

    const range = useMemo(() => {
        if (period === 'custom' && customFilter) return { start: customFilter.start, end: customFilter.end, label: `${showDate(customFilter.start)} – ${showDate(customFilter.end)}` };
        return periodRange(period, period === 'custom' ? 0 : periodOffset);
    }, [period, periodOffset, customFilter]);
    const canStep = period !== 'custom';
    const stepPeriod = useCallback((dir: -1 | 1) => setPeriodOffset((o) => Math.min(0, o + dir)), []); // never past the current period

    /** What one period's figures are read from. The periods either side are read ahead, so a swipe has something to show. */
    const reportQuery = (r: { start: string; end: string }) => {
        const yearBefore = (day: string) => { const d = new Date(day); d.setFullYear(d.getFullYear() - 1); return toLocalISODate(d); };
        return {
            queryKey: ['report', organizationId, view, r.start, r.end],
            queryFn: async () => {
                const mode: ExpenditureMode = view === 'PROFIT_LOSS' ? 'EXPENSE' : 'CASH_OUTFLOW';
                const [expData, budRows, accData, prevExpData] = await Promise.all([
                    reportService.getExpenditures(r.start, r.end, mode),
                    // Every row: budgets carry forward from earlier periods and are prorated to the range being viewed.
                    budgetService.getBudgets(),
                    accountService.getAll(),
                    reportService.getExpenditures(yearBefore(r.start), yearBefore(r.end), mode),
                ]);
                return { expData, budData: budgetsForRange(budRows, r.start, r.end), accData, prevExpData };
            },
        };
    };
    const beforeRange = useMemo(() => periodRange(period, periodOffset - 1), [period, periodOffset]);
    const afterRange = useMemo(() => periodRange(period, Math.min(0, periodOffset + 1)), [period, periodOffset]);
    const { data, isLoading, isError, refetch } = useQuery(reportQuery(range));
    const before = useQuery({ ...reportQuery(beforeRange), enabled: canStep });
    const after = useQuery({ ...reportQuery(afterRange), enabled: canStep && periodOffset < 0 });

    // The per-account transaction lists are fetched on first expand; drop them whenever the period or view changes
    // so a re-expand shows current postings instead of the first copy loaded.
    useEffect(() => {
        setAccountItems({});
        setExpandedAccount(null);
    }, [organizationId, view, range.start, range.end]);

    const onRefresh = useCallback(async () => {
        setRefreshing(true);
        setAccountItems({});
        setExpandedAccount(null);
        await refetch();
        queryClient.invalidateQueries({ queryKey: ['report'] });
        queryClient.invalidateQueries({ queryKey: ['accounts'] });
        setRefreshing(false);
    }, [refetch, queryClient]);

    /** One period's sections, rows and counts. Each account's label is worked out once: the rows show it and the filter counts by it. */
    const shape = useCallback((d: typeof data, r: { start: string; end: string }) => {
        const groups: any = d ? buildReportGroups(d.accData, d.expData, d.budData, d.prevExpData, view, { excludeZeroSpend, sortField, sortDesc }).groups : {};
        const today = toLocalISODate(new Date());
        const rows: Record<string, { item: any; status: ReturnType<typeof budgetStatus> }[]> = {};
        const counts: Record<StatusFilter, number> = { all: 0, look: 0, track: 0, none: 0 };
        for (const [key, group] of Object.entries(groups) as [string, any][]) {
            rows[key] = group.items
                .filter((i: any) => !excludeZeroSpend || (Number(i.total_amount) || 0) !== 0)
                .map((item: any) => ({ item, status: budgetsActivated ? budgetStatus(key, Number(item.total_amount) || 0, Number(item.budgeted_amount) || 0, { ...r, today }) : null }));
            for (const row of rows[key]) { counts.all++; counts[statusGroup(row.status)]++; }
        }
        return { groups, rows, counts };
    }, [view, excludeZeroSpend, sortField, sortDesc, budgetsActivated]);
    const now = useMemo(() => shape(data, range), [shape, data, range]);
    const earlier = useMemo(() => shape(before.data, beforeRange), [shape, before.data, beforeRange]);
    const later = useMemo(() => shape(after.data, afterRange), [shape, after.data, afterRange]);
    const counts = now.counts;

    const totals = useMemo(() => computeReportTotals(now.groups), [now]);
    const headline = view === 'PROFIT_LOSS' ? totals.totalProfit : totals.netWorth;

    // Only income and spending can be on track or not.
    const canFilter = budgetsActivated && view === 'PROFIT_LOSS';
    const filter: StatusFilter = canFilter ? statusFilter : 'all';
    const shownCount = filter === 'all' ? counts.all : counts[filter];

    const toggleGroup = (key: string) => setExpandedGroups((prev) => {
        const next = new Set(prev);
        next.has(key) ? next.delete(key) : next.add(key);
        return next;
    });

    const toggleAccountExpand = async (accountId: string) => {
        if (expandedAccount === accountId) {
            setExpandedAccount(null);
            return;
        }
        setExpandedAccount(accountId);

        if (!accountItems[accountId]) {
            setAccountItemsLoading((prev) => ({ ...prev, [accountId]: true }));
            try {
                const mode: ExpenditureMode = view === 'PROFIT_LOSS' ? 'EXPENSE' : 'CASH_OUTFLOW';
                const items = await reportService.getExpenditureItems(accountId, range.start, range.end, mode);
                setAccountItems((prev) => ({ ...prev, [accountId]: items }));
            } catch (err) {
                console.error('Failed to load subaccount items', err);
            } finally {
                setAccountItemsLoading((prev) => ({ ...prev, [accountId]: false }));
            }
        }
    };

    const chartPeriods = useMemo(() => buildChartPeriods(chartTimeframe), [chartTimeframe]);

    const { data: chartRaw, isLoading: chartLoading } = useQuery({
        queryKey: ['report-chart', organizationId, view, chartTimeframe],
        queryFn: async () =>
            Promise.all(chartPeriods.map((p) => reportService.getExpenditures(p.startDate, p.endDate, 'EXPENSE'))),
        enabled: chartOpen,
    });

    const chartPoints: TrendPoint[] = useMemo(() => {
        if (!chartRaw) return [];
        return chartPeriods.map((p, i) => {
            const exps = chartRaw[i] ?? [];
            let value: number;
            if (view === 'PROFIT_LOSS') {
                const revenue = exps.filter((e) => e.type === 'INCOME').reduce((s, e) => s + e.total_amount, 0);
                const expenses = exps.filter((e) => e.type === 'EXPENSE').reduce((s, e) => s + e.total_amount, 0);
                value = revenue - expenses;
            } else {
                const assets = exps.filter((e) => e.type === 'ASSET').reduce((s, e) => s + e.total_amount, 0);
                const liabilities = exps.filter((e) => e.type === 'LIABILITY').reduce((s, e) => s + e.total_amount, 0);
                value = assets - liabilities;
            }
            return { label: p.label, shortLabel: p.shortLabel, value };
        });
    }, [chartRaw, chartPeriods, view]);

    // The walkthrough points at where money went, which is on the Profit/Loss side.
    useTourReady(['reporting-list'], () => setView('PROFIT_LOSS'));
    useTourReady(['reporting-view', 'reporting-list', 'reporting-budgets'], () => setChartOpen(false));
    const tourScroll = useTourScroll('/reporting');

    if (chartOpen) {
        return (
            <View style={[styles.root, { flex: 1, paddingTop: insets.top + 12, paddingHorizontal: 20, paddingBottom: 10, gap: 14 }]}>
                <Text style={styles.title}>Reporting</Text>

                {/* Segmented View Toggle: Profit/Loss vs Net Worth */}
                <AnimatedSegmented
                    value={view}
                    onChange={(v) => setView(v as ReportView)}
                    trackStyle={styles.segment}
                    indicatorStyle={styles.segmentIndicator}
                    itemStyle={styles.segmentBtn}
                    items={(['NET_WORTH', 'PROFIT_LOSS'] as ReportView[]).map((v) => ({
                        value: v,
                        content: (
                            <Text style={[styles.segmentText, view === v && styles.segmentTextActive]}>
                                {v === 'PROFIT_LOSS' ? 'Profit/Loss' : 'Net Worth'}
                            </Text>
                        ),
                    }))}
                />

                <View style={{ flex: 1 }}>
                    <ReportChartView
                        reportView={view}
                        timeframe={chartTimeframe}
                        onTimeframeChange={setChartTimeframe}
                        points={chartPoints}
                        loading={chartLoading}
                        onClose={() => setChartOpen(false)}
                    />
                </View>
            </View>
        );
    }

    /** The sections of one period, as a page of the pager. Only the current page opens rows or offers buttons. */
    const cards = (o: number, current: boolean) => {
        const page = current ? now : o < periodOffset ? earlier : later;
        const pageData = current ? data : o < periodOffset ? before.data : after.data;
        const pageShown = filter === 'all' ? page.counts.all : page.counts[filter];
        return (
            <>
                        {!current && !pageData && <ActivityIndicator color={colors.blue} style={{ paddingVertical: 40 }} />}
                        {current && isError && !!data && <OfflineNotice style={{ marginHorizontal: 0 }} />}
                        {current && isError && !data && (
                            <View style={styles.errorCard}>
                                <Text style={styles.errorTitle}>Couldn’t load the report</Text>
                                <Pressable style={styles.emptyBtn} onPress={() => refetch()} accessibilityRole="button"><Text style={styles.emptyBtnText}>Try again</Text></Pressable>
                            </View>
                        )}

                        {/* Category Accordion Cards */}
                        {Object.entries(page.groups).map(([key, group]: [string, any]) => {
                            const all = page.rows[key] ?? [];
                            const shown = filter === 'all' ? all : all.filter((x) => statusGroup(x.status) === filter);
                            if (shown.length === 0) return null;

                            const isOpen = expandedGroups.has(key);
                            const sectionTotal = all.reduce((sum, { item }) => sum + Math.max(0, Number(item.total_amount) || 0), 0);
                            const pictures = key === 'ASSET' || key === 'LIABILITY';
                            const Group = (current && key === 'EXPENSE' ? TourTarget : View) as React.ComponentType<any>;

                            return (
                                <Group key={key} {...(current && key === 'EXPENSE' ? { id: 'reporting-list' } : {})} style={styles.groupCard}>
                                    <Pressable style={styles.groupHeader} onPress={() => toggleGroup(key)}>
                                        <View style={styles.groupHeaderMain}>
                                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                                <Text style={styles.groupName}>{group.groupName}</Text>
                                                <View style={styles.countBadge}>
                                                    <Text style={styles.countBadgeText}>{shown.length === all.length ? all.length : `${shown.length} of ${all.length}`}</Text>
                                                </View>
                                            </View>
                                            <Text style={styles.groupTotal}>{formatKwacha(group.totals.total_amount)}</Text>
                                        </View>
                                        {isOpen
                                            ? <ChevronDown size={18} color={colors.textMuted} />
                                            : <ChevronRight size={18} color={colors.textMuted} />}
                                    </Pressable>

                                    {/* Expanded Subaccounts */}
                                    {isOpen && (
                                        <View style={styles.subaccountsList}>
                                             {shown.map(({ item, status }) => {
                                                const isAccExpanded = current && expandedAccount === item.account_id;
                                                const txns = accountItems[item.account_id] || [];
                                                const isTxnsLoading = accountItemsLoading[item.account_id];
                                                const { cleanName } = extractEmojiAndName(item.account_name);
                                                const spent = Number(item.total_amount) || 0;
                                                const target = Number(item.budgeted_amount) || 0;
                                                const pct = target > 0 ? Math.max(0, (spent / target) * 100) : 0;
                                                const tone = status && BUDGET_TONES[status.tone];

                                                return (
                                                    <View key={item.account_id} style={styles.subaccountBox}>
                                                        <Pressable
                                                            style={styles.subaccountRow}
                                                            onPress={() => toggleAccountExpand(item.account_id)}
                                                        >
                                                            {pictures && (
                                                                <View style={styles.glyphTile}>
                                                                    <ReportGlyph name={item.account_name} logoUrl={item.logo_url} />
                                                                </View>
                                                            )}
                                                            <View style={styles.subaccountBody}>
                                                                <View style={styles.subaccountTop}>
                                                                    <Text style={styles.subaccountName} numberOfLines={1} ellipsizeMode="tail">
                                                                        {cleanName}
                                                                    </Text>
                                                                    <View style={styles.subaccountAmountWrap}>
                                                                        <Text style={styles.subaccountAmount}>{formatKwacha(item.total_amount)}</Text>
                                                                        {isAccExpanded
                                                                            ? <ChevronDown size={14} color={colors.textMuted} />
                                                                            : <ChevronRight size={14} color={colors.textMuted} />}
                                                                    </View>
                                                                </View>
                                                                {budgetsActivated && (
                                                                    <View style={styles.budgetBarTrack}>
                                                                        <View style={[styles.budgetBarFill, { width: `${Math.min(pct, 100)}%`, backgroundColor: budgetBarColor(key, spent, target) }]} />
                                                                    </View>
                                                                )}
                                                                <View style={styles.subaccountFoot}>
                                                                    <Text style={styles.budgetBarLabel} numberOfLines={1}>
                                                                        {budgetsActivated && target > 0 ? `${Math.round(pct)}% of ${formatKwacha(target)}` : sectionShare(key, spent, sectionTotal)}
                                                                    </Text>
                                                                    {status && tone && (
                                                                        <View style={[styles.statusLabel, { backgroundColor: tone.fill }, status.tone === 'neutral' && { paddingHorizontal: 0 }]}>
                                                                            <status.Icon size={12} color={tone.ink} strokeWidth={2.25} />
                                                                            <Text style={[styles.statusText, { color: tone.ink }]} numberOfLines={1}>{status.label}</Text>
                                                                        </View>
                                                                    )}
                                                                </View>
                                                            </View>
                                                        </Pressable>

                                                        {/* Color-coded time bucket progress bar on expansion */}
                                                        {isAccExpanded && (
                                                            <View style={styles.expandContent}>
                                                                <BucketProgressBar
                                                                    items={txns}
                                                                    currTotal={item.total_amount}
                                                                    groupId={key}
                                                                />

                                                                {/* Subaccount transactions history list */}
                                                                <View style={styles.txnsContainer}>
                                                                    <Text style={styles.txnsHeader}>Transactions</Text>
                                                                    {isTxnsLoading ? (
                                                                        <ActivityIndicator color={colors.blue} style={{ marginVertical: 8 }} />
                                                                    ) : txns.length === 0 ? (
                                                                        <Text style={styles.noTxnsText}>No transactions in this period.</Text>
                                                                    ) : (
                                                                        txns.map((t) => (
                                                                            <View key={t.id} style={styles.txnRow}>
                                                                                <View style={{ flex: 1, paddingRight: 8 }}>
                                                                                    <Text style={styles.txnDesc} numberOfLines={1}>{t.description}</Text>
                                                                                    <Text style={styles.txnDate}>{new Date(t.date).toLocaleDateString()}</Text>
                                                                                </View>
                                                                                <Text style={styles.txnAmount}>{formatKwacha(t.amount)}</Text>
                                                                            </View>
                                                                        ))
                                                                    )}
                                                                </View>
                                                            </View>
                                                        )}
                                                    </View>
                                                );
                                            })}
                                        </View>
                                    )}
                                </Group>
                            );
                        })}

                        {!!pageData && pageShown === 0 && (
                            <View style={styles.empty}>
                                <Text style={styles.emptyText}>
                                    {filter === 'look' ? 'Nothing needs a look. Every account is where it should be.' : filter === 'track' ? 'No account is on track in this period.' : filter === 'none' ? 'Every account has a target.' : 'No activity in this period.'}
                                </Text>
                                {!current ? null : filter !== 'all' ? (
                                    <Pressable style={styles.emptyBtn} onPress={() => setStatusFilter('all')} accessibilityRole="button"><Text style={styles.emptyBtnText}>Show all accounts</Text></Pressable>
                                ) : canStep && periodOffset === 0 ? (
                                    <Pressable style={styles.emptyBtn} onPress={() => stepPeriod(-1)} accessibilityRole="button"><Text style={styles.emptyBtnText}>See the period before</Text></Pressable>
                                ) : null}
                            </View>
                        )}
            </>
        );
    };

    return (
        // The scroll view sits below the status bar (as on Wallet). When it starts at the very top of the screen, the iOS tab bar
        // adds its own status-bar inset on top of ours, which leaves a blank band above the title.
        <View style={[styles.root, { paddingTop: insets.top + 12 }]}>
        <ScrollView
            {...tourScroll}
            style={{ flex: 1 }}
            contentContainerStyle={[styles.scroll, { paddingBottom: barSpace + 24 }]}
            refreshControl={
                <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.blue} />
            }
        >
            <View style={styles.header}>
                <Text style={styles.title}>Reporting</Text>
                {isPersonal && (
                    <View style={styles.headerActions}>
                        <TourTarget id="reporting-budgets">
                            <Pressable style={({ pressed }) => [styles.budgetsBtn, pressed && { opacity: 0.7 }]} onPress={() => router.push('/budgets')} accessibilityLabel="Budgets">
                                <Settings size={18} color={colors.blue} />
                                <Text style={styles.budgetsText}>Budgets</Text>
                            </Pressable>
                        </TourTarget>
                    </View>
                )}
            </View>

            {/* Segmented View Toggle: Profit/Loss vs Net Worth */}
            <TourTarget id="reporting-view"><AnimatedSegmented
                value={view}
                onChange={(v) => setView(v as ReportView)}
                trackStyle={styles.segment}
                indicatorStyle={styles.segmentIndicator}
                itemStyle={styles.segmentBtn}
                items={(['NET_WORTH', 'PROFIT_LOSS'] as ReportView[]).map((v) => ({
                    value: v,
                    content: (
                        <Text style={[styles.segmentText, view === v && styles.segmentTextActive]}>
                            {v === 'PROFIT_LOSS' ? 'Profit/Loss' : 'Net Worth'}
                        </Text>
                    ),
                }))}
            /></TourTarget>

            <AnimatedTabContent tabKey={view} index={view === 'PROFIT_LOSS' ? 1 : 0} style={{ gap: 14 }}>
                    <>
                        <ReportHero
                            label={heroLabel(view, isPersonal, period, periodOffset, (range as any).title)}
                            value={data ? formatKwacha(headline) : '—'}
                            loading={isLoading}
                            orgId={organizationId}
                            onChart={() => setChartOpen(true)}
                        />

                        {/* Toolbar: Date Range Label + Sort & Filter Buttons */}
                        <View style={styles.toolbar}>
                            <View ref={periodBtnRef} collapsable={false}>
                                <Pressable
                                    style={styles.periodBtn}
                                    onPress={() => {
                                        periodBtnRef.current?.measureInWindow((_x: number, y: number, _w: number, h: number) => {
                                            setPeriodMenuTop(y + h + 6);
                                            setIsPeriodMenuOpen(true);
                                        });
                                    }}
                                >
                                    <Text style={styles.periodBtnText} numberOfLines={1}>
                                        {period === 'custom' ? range.label : PERIOD_LABELS[period]}
                                    </Text>
                                    <ChevronDown size={16} color={colors.textMuted} />
                                </Pressable>
                            </View>

                            <View style={styles.toolbarActions}>
                                <Pressable
                                    style={[styles.iconPillBtn, filter !== 'all' && styles.iconPillBtnActive]}
                                    onPress={() => setIsFilterOpen(true)}
                                    hitSlop={6}
                                    accessibilityRole="button"
                                    accessibilityLabel="Filter accounts"
                                >
                                    <Filter size={18} color={filter !== 'all' ? colors.blue : textQuiet} />
                                </Pressable>
                                <Pressable
                                    style={styles.iconPillBtn}
                                    onPress={() => setIsSortModalOpen(true)}
                                    hitSlop={6}
                                    accessibilityRole="button"
                                    accessibilityLabel="Sort accounts"
                                >
                                    <ArrowUpDown size={18} color={textQuiet} />
                                </Pressable>
                            </View>
                        </View>

                        {canStep && (
                            <View style={styles.stepRow}>
                                <Pressable onPress={() => stepPeriod(-1)} style={styles.stepBtn} hitSlop={8} accessibilityLabel="Previous period">
                                    <ChevronLeft size={18} color={colors.text} />
                                </Pressable>
                                <Text style={styles.stepTitle} numberOfLines={1}>{(range as any).title}</Text>
                                <Pressable
                                    onPress={() => stepPeriod(1)}
                                    disabled={periodOffset >= 0}
                                    style={[styles.stepBtn, periodOffset >= 0 && { opacity: 0.3 }]}
                                    hitSlop={8}
                                    accessibilityLabel="Next period"
                                >
                                    <ChevronRight size={18} color={colors.text} />
                                </Pressable>
                            </View>
                        )}

                        {filter !== 'all' && (
                            <Pressable style={styles.filterChip} onPress={() => setStatusFilter('all')} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Showing ${shownCount} accounts: ${STATUS_FILTERS.find((f) => f.id === filter)!.label}. Tap to show all`}>
                                <Text style={styles.filterChipText}>{STATUS_FILTERS.find((f) => f.id === filter)!.label} · {shownCount}</Text>
                                <X size={14} color={colors.blue} />
                            </Pressable>
                        )}

                        <PeriodPager
                            key={`${view}:${period}`}
                            offset={canStep ? periodOffset : 0}
                            onStep={stepPeriod}
                            enabled={canStep}
                            render={(o, current) => cards(o, current)}
                        />
                    </>
            </AnimatedTabContent>

            {/* Period dropdown */}
            {isPeriodMenuOpen && (
                <Modal visible transparent animationType="fade" onRequestClose={() => setIsPeriodMenuOpen(false)}>
                    <Pressable style={StyleSheet.absoluteFill} onPress={() => setIsPeriodMenuOpen(false)}>
                        <View style={[styles.periodMenu, { top: periodMenuTop }]}>
                            {PERIOD_ORDER.map((key) => {
                                const selected = period === key;
                                return (
                                    <Pressable
                                        key={key}
                                        style={[styles.periodOption, selected && styles.sortOptionSelected]}
                                        onPress={() => {
                                            setIsPeriodMenuOpen(false);
                                            if (key === 'custom') {
                                                setIsDateFilterOpen(true);
                                            } else {
                                                setPeriod(key);
                                                setPeriodOffset(0);
                                            }
                                        }}
                                    >
                                        <Text style={[styles.sortOptionText, selected && styles.sortOptionTextSelected]}>
                                            {PERIOD_LABELS[key]}
                                        </Text>
                                        {selected && <Check size={14} color={colors.blue} />}
                                    </Pressable>
                                );
                            })}
                        </View>
                    </Pressable>
                </Modal>
            )}

            {/* Sort Modal */}
            {isSortModalOpen && (
                <Modal visible={isSortModalOpen} transparent animationType="fade" onRequestClose={() => setIsSortModalOpen(false)}>
                    <Pressable style={styles.modalOverlay} onPress={() => setIsSortModalOpen(false)}>
                        <View style={styles.sortBox}>
                            <Text style={styles.sortTitle}>Sort Accounts</Text>
                            {[
                                { label: 'Amount (High to Low)', field: 'amount', desc: true },
                                { label: 'Amount (Low to High)', field: 'amount', desc: false },
                                { label: 'Name (A to Z)', field: 'name', desc: false },
                                { label: 'Name (Z to A)', field: 'name', desc: true },
                            ].map((opt, idx) => {
                                const selected = sortField === opt.field && sortDesc === opt.desc;
                                return (
                                    <Pressable
                                        key={idx}
                                        style={[styles.sortOption, selected && styles.sortOptionSelected]}
                                        onPress={() => {
                                            setSortField(opt.field as any);
                                            setSortDesc(opt.desc);
                                            setIsSortModalOpen(false);
                                        }}
                                    >
                                        <Text style={[styles.sortOptionText, selected && styles.sortOptionTextSelected]}>
                                            {opt.label}
                                        </Text>
                                        {selected && <Check size={16} color={colors.blue} />}
                                    </Pressable>
                                );
                            })}
                        </View>
                    </Pressable>
                </Modal>
            )}

            {/* Filter: which accounts to list */}
            {isFilterOpen && (
                <Modal visible transparent animationType="fade" onRequestClose={() => setIsFilterOpen(false)}>
                    <Pressable style={styles.modalOverlay} onPress={() => setIsFilterOpen(false)}>
                        <View style={styles.sortBox}>
                            <Text style={styles.sortTitle}>Show</Text>
                            {canFilter && STATUS_FILTERS.map((f) => {
                                const selected = filter === f.id;
                                return (
                                    <Pressable
                                        key={f.id}
                                        style={[styles.sortOption, selected && styles.sortOptionSelected]}
                                        onPress={() => { setStatusFilter(f.id); setIsFilterOpen(false); }}
                                        accessibilityRole="radio"
                                        accessibilityState={{ checked: selected }}
                                    >
                                        <Text style={[styles.sortOptionText, selected && styles.sortOptionTextSelected]}>{f.label}</Text>
                                        <Text style={[styles.sortOptionText, selected && styles.sortOptionTextSelected]}>{counts[f.id]}</Text>
                                    </Pressable>
                                );
                            })}
                            <Pressable
                                style={[styles.sortOption, canFilter && styles.sortOptionApart]}
                                onPress={() => setExcludeZeroSpend(!excludeZeroSpend)}
                                accessibilityRole="checkbox"
                                accessibilityState={{ checked: !excludeZeroSpend }}
                            >
                                <Text style={styles.sortOptionText}>Include accounts at zero</Text>
                                <View style={[styles.tick, !excludeZeroSpend && styles.tickOn]}>{!excludeZeroSpend && <Check size={14} color="#FFFFFF" />}</View>
                            </Pressable>
                        </View>
                    </Pressable>
                </Modal>
            )}

            <DateRangeSheet
                visible={isDateFilterOpen}
                start={customFilter?.start ?? range.start}
                end={customFilter?.end ?? range.end}
                onClose={() => setIsDateFilterOpen(false)}
                onApply={(start, end) => { setCustomFilter({ start, end }); setPeriod('custom'); setIsDateFilterOpen(false); }}
            />
        </ScrollView>
        <AskSheet />
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvasAlt },
    scroll: { paddingHorizontal: 20, paddingBottom: 100, gap: 14 },
    title: { fontFamily: fonts.advercase, fontSize: 30, color: '#000000' },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    budgetsBtn: {
        height: 40, paddingLeft: 12, paddingRight: 16, borderRadius: 20, backgroundColor: colors.surface,
        borderWidth: 1, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', gap: 7,
    },
    budgetsText: { fontFamily: fonts.bodyBold, fontSize: 14, color: '#000000' },
    segment: {
        flexDirection: 'row', padding: 4, backgroundColor: colors.chipActiveBg,
        borderRadius: radius.pill,
    },
    segmentBtn: { flex: 1, paddingVertical: 9, borderRadius: radius.pill, alignItems: 'center' },
    segmentIndicator: {
        borderRadius: radius.pill, backgroundColor: colors.surface,
        shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 1,
    },
    segmentText: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.textMuted },
    segmentTextActive: { color: colors.text },
    stepRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    stepBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
    stepTitle: { flex: 1, textAlign: 'center', fontFamily: fonts.bodyBold, fontSize: 15, color: '#000000' },
    toolbar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 2 },
    periodBtn: {
        flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8, paddingHorizontal: 14,
        borderRadius: radius.pill, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.borderStrong,
    },
    periodBtnText: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.text },
    periodMenu: {
        position: 'absolute', left: 20, minWidth: 190, backgroundColor: colors.surface, borderRadius: radius.lg,
        padding: 6, borderWidth: 1, borderColor: colors.border,
        shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 8,
    },
    periodOption: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 11, paddingHorizontal: 12, borderRadius: radius.md },
    dateRangeBtn: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    dateRangeText: { fontFamily: fonts.bodyBold, fontSize: 18, color: '#000000' },
    clearFilterBtn: { padding: 4 },
    toolbarActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    iconPillBtn: {
        padding: 8, borderRadius: radius.pill, backgroundColor: colors.surface,
        borderWidth: 1, borderColor: colors.borderStrong,
    },
    iconPillBtnActive: { borderColor: colors.blue, backgroundColor: colors.tabActiveBg },
    groupCard: {
        backgroundColor: colors.surface, borderRadius: radius.lg, padding: 16,
        borderWidth: 1, borderColor: colors.border,
    },
    groupHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    groupHeaderMain: { flex: 1 },
    groupName: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text },
    countBadge: { backgroundColor: colors.canvasAlt, paddingHorizontal: 6, paddingVertical: 1, borderRadius: radius.pill },
    countBadgeText: { fontFamily: fonts.bodyBold, fontSize: type.caption, color: textQuiet },
    groupTotal: { fontFamily: fonts.bodyBold, fontSize: 16, color: '#000000', marginTop: 2 },
    budgetBarTrack: { height: 4, borderRadius: 2, backgroundColor: BUDGET_BAR.track, overflow: 'hidden' },
    budgetBarFill: { height: '100%', borderRadius: 2 },
    budgetBarLabel: { fontFamily: fonts.bodyMedium, fontSize: 11, color: textQuiet, flex: 1 },
    statusLabel: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 7, paddingVertical: 3, paddingHorizontal: 7 },
    statusText: { fontFamily: fonts.bodyMedium, fontSize: 11 },
    subaccountsList: { marginTop: 10, gap: 4, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: 6 },
    subaccountBox: { paddingVertical: 6 },
    subaccountRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4 },
    glyphTile: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
    subaccountBody: { flex: 1, minWidth: 0, gap: 5 },
    subaccountTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    subaccountAmountWrap: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    subaccountFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    subaccountName: { fontFamily: fonts.bodyMedium, fontSize: type.body, color: colors.text, flex: 1 },
    subaccountAmount: { fontFamily: fonts.bodyBold, fontSize: type.body, color: colors.text },
    expandContent: { marginTop: 6, paddingLeft: 10, paddingRight: 4 },
    txnsContainer: {
        backgroundColor: colors.canvasAlt, borderRadius: radius.md, padding: 10, marginTop: 8, gap: 6,
    },
    txnsHeader: { fontFamily: fonts.bodyBold, fontSize: type.caption, color: textQuiet },
    txnRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 },
    txnDesc: { fontFamily: fonts.bodyMedium, fontSize: type.body, color: colors.text },
    txnDate: { fontFamily: fonts.body, fontSize: type.caption, color: textQuiet },
    txnAmount: { fontFamily: fonts.bodyBold, fontSize: type.body, color: colors.text },
    noTxnsText: { fontFamily: fonts.body, fontSize: type.body, color: textQuiet },
    empty: { paddingVertical: 40, alignItems: 'center', gap: 12 },
    emptyText: { fontFamily: fonts.body, fontSize: type.title, color: textQuiet, textAlign: 'center' },
    emptyBtn: { minHeight: 44, paddingHorizontal: 20, borderRadius: radius.pill, backgroundColor: colors.tabActiveBg, alignItems: 'center', justifyContent: 'center' },
    emptyBtnText: { fontFamily: fonts.bodyBold, fontSize: type.body, color: colors.blue },
    filterChip: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: colors.tabActiveBg },
    filterChipText: { fontFamily: fonts.bodyBold, fontSize: type.body, color: colors.blue },
    sortOptionApart: { marginTop: 8, borderTopWidth: 1, borderTopColor: colors.border, borderRadius: 0, paddingTop: 16 },
    tick: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
    tickOn: { backgroundColor: colors.blue, borderColor: colors.blue },
    errorCard: { backgroundColor: colors.surface, borderRadius: radius.md, padding: 16, borderWidth: 1, borderColor: colors.danger, gap: 12, alignItems: 'flex-start' },
    errorTitle: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.danger },
    modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', alignItems: 'center', padding: 20 },
    sortBox: { width: '100%', maxWidth: 280, backgroundColor: colors.surface, borderRadius: radius.lg, padding: 16, gap: 4 },
    sortTitle: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text, marginBottom: 8 },
    sortOption: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 12, borderRadius: radius.md },
    sortOptionSelected: { backgroundColor: colors.tabActiveBg },
    sortOptionText: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.textMuted },
    sortOptionTextSelected: { fontFamily: fonts.bodyBold, color: colors.blue },
});
