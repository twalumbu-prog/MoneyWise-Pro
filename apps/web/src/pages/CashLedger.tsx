import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { cashbookService, CashbookEntry } from '../services/cashbook.service';
import { departmentService } from '../services/department.service';
import { Layout } from '../components/Layout';
import { lencoService } from '../services/lenco.service';
import {
    Receipt,
    Lock,
    PlusCircle,
    Sparkles,
    X,
    Search,
    ArrowDownUp,
    ChevronRight,
    ChevronDown,
    Loader2,
    AlertCircle,
    CheckCircle2,
    Clock,
    RotateCcw,
    Check,
    RefreshCw,
    Download,
    Upload,
    Flag,
    Link2,
    ArrowDownToLine,
    ArrowLeftRight,
    ListFilter,
    Mail,
    ArrowRight,
    Send,
} from 'lucide-react';
import { DesktopRequisitionWorkspace } from '../components/requisitions/DesktopRequisitionWorkspace';
import '../styles/cashbook.css';
import CloseBalanceModal from '../components/CloseBalanceModal';
import CashInflowModal from '../components/CashInflowModal';
import CreateWalletModal from '../components/CreateWalletModal';
import CreateExternalWalletModal from '../components/CreateExternalWalletModal';
import ImportStatementModal from '../components/ImportStatementModal';
import TransferModal from '../components/TransferModal';
import TransferToWalletModal from '../components/TransferToWalletModal';
import ShareWalletLinkModal from '../components/ShareWalletLinkModal';
import { useAuth } from '../context/AuthContext';
import { CaptureEvidenceLink } from '../components/capture/CaptureEvidenceLink';
import { usePersonalAccount } from '../hooks/usePersonalAccount';
import { DebtTagModal } from '../components/debts/DebtTagModal';
import { useDebtTags, debtOptionsFor, DebtTagDef } from '../components/debts/debtTags';
import { getStatusConfig, requisitionService } from '../services/requisition.service';
import { accountService, Account } from '../services/account.service';
import { onboardingService, WalletStatus } from '../services/onboarding.service';
import RequisitionModal from '../components/requisitions/RequisitionModal';
import DepositProofPreview from '../components/wallets/DepositProofPreview';
import { Requisition } from '../services/requisition.service';
import ExportLedgerModal from '../components/ExportLedgerModal';
import { ApplyPaymentModal, ReceivableAllocationPanel, isReceivableAccount } from '../components/accounting/ApplyPaymentModal';
import { exportToCSV, exportToExcel, exportToPDF } from '../utils/export.utils';
import { SegmentedControl, AnimatedTabContent, TabPillGroup } from '../components/AnimatedTabs';
import { VirtualCardTab } from '../components/wallets/VirtualCard';
import { useNewnessTracker, isNewSinceStored } from '../hooks/useNewnessTracker';
import { formatKwacha, apiJson } from 'core';
import { LipilaWalletPanel, LIPILA_WALLET_KEY, type LipilaWalletSummary } from '../components/wallets/LipilaWalletPanel';


const SearchableAccountSelect: React.FC<{
    value: string;
    options: any[];
    onChange: (value: string) => void;
    placeholder?: string;
    isSaving?: boolean;
}> = ({ value, options, onChange, placeholder = "Select account...", isSaving = false }) => {
    const [isOpen, setIsOpen] = useState(false);
    const [search, setSearch] = useState("");
    const dropdownRef = useRef<HTMLDivElement>(null);

    const selectedOption = options.find(opt => opt.id === value);

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
                setIsOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const filteredOptions = options.filter(opt =>
        (opt.name || "").toLowerCase().includes(search.toLowerCase()) ||
        (opt.code || "").toLowerCase().includes(search.toLowerCase())
    );

    return (
        <div className="relative w-full" ref={dropdownRef}>
            <div
                onClick={(e) => { e.stopPropagation(); if (!isSaving) setIsOpen(!isOpen); }}
                className={`flex items-center justify-between px-3 py-2 bg-[#F8FAFD]/50 border rounded-xl transition-all text-xs font-medium
                    ${isSaving ? 'opacity-60 cursor-wait' : 'cursor-pointer'}
                    ${isOpen ? 'border-blue-400 ring-4 ring-[#E8F0FE] bg-white' : 'border-[rgba(116,119,117,0.14)] hover:border-[#AECBFA]'}`}
            >
                <span className={`truncate mr-2 ${selectedOption ? 'text-[#1F1F1F] font-bold' : 'text-[#80868B]'}`}>
                    {selectedOption ? `${selectedOption.code} · ${selectedOption.name}` : placeholder}
                </span>
                {isSaving ? (
                    <Loader2 size={14} className="text-[#0B57D0] flex-shrink-0 animate-spin" />
                ) : (
                    <ChevronDown size={14} className={`text-[#80868B] flex-shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                )}
            </div>

            {isOpen && !isSaving && (
                <div 
                    className="absolute z-[100] w-full mt-2 bg-white rounded-2xl shadow-xl border border-[rgba(116,119,117,0.14)] overflow-hidden animate-in fade-in zoom-in-95 duration-100"
                    onClick={(e) => e.stopPropagation()}
                    style={{ minWidth: '300px' }}
                >
                    <div className="p-2 border-b border-[rgba(116,119,117,0.10)]">
                        <div className="relative">
                            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#80868B]" />
                            <input
                                autoFocus
                                type="text"
                                placeholder="Search accounts..."
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                                className="w-full pl-9 pr-3 py-2 bg-[#F8FAFD] border-none rounded-xl text-xs focus:ring-0 placeholder:text-[#80868B] font-medium"
                            />
                        </div>
                    </div>
                    <div className="max-h-[240px] overflow-y-auto p-1 custom-scrollbar">
                        {filteredOptions.length > 0 ? (
                            filteredOptions.map((opt) => (
                                <button
                                    key={opt.id}
                                    onClick={() => {
                                        onChange(opt.id);
                                        setIsOpen(false);
                                        setSearch("");
                                    }}
                                    className={`w-full text-left px-3 py-2.5 rounded-xl text-xs transition-colors flex flex-col gap-0.5
                                        ${value === opt.id ? 'bg-[#E8F0FE] text-[#0842A0]' : 'hover:bg-[#F8FAFD] text-[#3C4043]'}`}
                                >
                                    <span className="font-bold">{opt.name}</span>
                                    <span className="text-[10px] opacity-60 tracking-wider uppercase font-black">{opt.code}</span>
                                </button>
                            ))
                        ) : (
                            <div className="p-4 text-center text-[#80868B] text-xs">No accounts found</div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};


// Moneywise logo mark (same artwork as the sidebar top bar), drawn in currentColor so it can sit on any card.
const MoneywiseMark: React.FC<{ className?: string }> = ({ className }) => (
    <svg viewBox="0 0 26 18" fill="none" className={className} aria-hidden>
        <path d="M2.85474 12.4959L6.10299 4.53705C6.78008 2.87804 9.12932 2.87804 9.80642 4.53705L11.203 7.95881C11.88 9.61782 14.2293 9.61782 14.9064 7.95881L16.3029 4.53705C16.98 2.87804 19.3293 2.87804 20.0063 4.53705L23.2546 12.4959" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
        <path d="M25 9.46973L19.3273 9.46973" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <path d="M6.5636 9.4707H1" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
);

// Desktop wallet/external-account card — new sidebar-nav era Wallets design.
// Active card gets the premium dark treatment; inactive cards sit muted in the
// horizontally-scrollable row (no more wrap-to-new-row grid).
const DesktopWalletCard: React.FC<{
    label: string;
    amount: string;
    orgName: string;
    isActive: boolean;
    onClick: () => void;
}> = ({ label, amount, orgName, isActive, onClick }) => (
    <button
        onClick={onClick}
        className={`w-64 h-28 flex-shrink-0 text-left p-4 rounded-xl flex flex-col justify-between transition-all ${
            isActive
                ? 'bg-gradient-to-r from-[#001533] to-[#003580] border border-transparent'
                : 'bg-white border border-gray-100 hover:bg-gray-50'
        }`}
    >
        <div className="flex items-center justify-between gap-2">
            <span className={`text-[10px] font-normal uppercase tracking-wide truncate ${isActive ? 'text-white' : 'text-[#A0A4A8]'}`}>
                {label}
            </span>
            <MoneywiseMark className={`w-6 h-[17px] flex-shrink-0 ${isActive ? 'text-white' : 'text-[#C4C7CA]'}`} />
        </div>
        <div className={`text-2xl tracking-tight whitespace-nowrap truncate ${isActive ? 'font-bold text-white' : 'font-normal text-[#A0A4A8]'}`}>
            {amount}
        </div>
        <div className="flex items-end justify-between gap-2">
            <span className={`text-[8px] font-extrabold uppercase tracking-wide truncate ${isActive ? 'text-white/70' : 'text-[#C4C7CA]'}`}>
                {orgName}
            </span>
            <span className={`font-advercase text-xs font-normal flex-shrink-0 ${isActive ? 'text-white/70' : 'text-[#C4C7CA]'}`}>
                Moneywise
            </span>
        </div>
    </button>
);

// A single icon+label segment inside the Deposit / Transfer / Pay Link bar.
const ToolbarAction: React.FC<{
    icon: React.ComponentType<any>;
    label: string;
    onClick: () => void;
    disabled?: boolean;
}> = ({ icon: Icon, label, onClick, disabled }) => (
    <button
        onClick={onClick}
        disabled={disabled}
        className={`flex items-center gap-2 px-3.5 h-full text-xs font-normal whitespace-nowrap transition-opacity ${disabled ? 'opacity-35 cursor-not-allowed' : 'text-[#1F1F1F] hover:opacity-70'}`}
    >
        <Icon size={13} className="text-[#1F1F1F]" strokeWidth={1.75} />
        {label}
    </button>
);

const renderMobileStatusIcon = (status: string) => {
    const config = getStatusConfig(status);
    const colorClass = config.color === 'blue' ? 'text-[#0B57D0]' : 
                       config.color === 'emerald' ? 'text-[#34A853]' :
                       config.color === 'amber' ? 'text-[#FBBC04]' :
                       config.color === 'red' ? 'text-[#EA4335]' :
                       config.color === 'purple' ? 'text-purple-500' : 'text-[#80868B]';

    switch (config.iconType) {
        case 'clock': return <Clock size={12} className={colorClass} />;
        case 'check-circle': return <CheckCircle2 size={12} className={colorClass} />;
        case 'check': return <Check size={12} className={colorClass} />;
        case 'alert': return <AlertCircle size={12} className={colorClass} />;
        case 'rotate': return <RotateCcw size={12} className={colorClass} />;
        default: return <Clock size={12} className={colorClass} />;
    }
};


const CashLedger: React.FC = () => {
    const navigate = useNavigate();
    // Desktop "Send Money": the new-requisition workspace opens in place of the wallets card; closing returns to it.
    const [isSendMoneyOpen, setIsSendMoneyOpen] = useState(false);
    const [selectedEntry, setSelectedEntry] = useState<CashbookEntry | null>(null);
    // Inflow being classified as Accounts Receivable → pick the customer invoice(s) it settles.
    const [applyPayment, setApplyPayment] = useState<{ entry: CashbookEntry; accountId: string } | null>(null);
    // Personal accounts can tag a transaction as a loan, advance or repayment, from the same category list.
    const { isPersonal } = usePersonalAccount();
    const debtTags = useDebtTags(isPersonal).data;
    const [debtTagging, setDebtTagging] = useState<{ entry: CashbookEntry; tag: DebtTagDef } | null>(null);
    // Which line-item/entry account dropdown currently has a save in flight —
    // drives the inline spinner in SearchableAccountSelect for instant feedback.
    const [savingAccountKey, setSavingAccountKey] = useState<string | null>(null);
    const [depositProofEntry, setDepositProofEntry] = useState<CashbookEntry | null>(null);
    const [postingReview, setPostingReview] = useState<{
        type: 'INFLOW' | 'REQUISITION';
        data: any;
        entry?: CashbookEntry;
    } | null>(null);
    const [isPosting, setIsPosting] = useState(false);
    const [postSuccess, setPostSuccess] = useState<{
        qbId: string;
        type: string;
    } | null>(null);
    const [startDate, setStartDate] = useState('');
    const [endDate, setEndDate] = useState('');
    // Widened beyond the built-in Cash/Airtel/Bank/Wallet set to also allow the
    // dynamic Master Fees external accounts (see `externalAccounts` below).
    const [selectedAccountType, setSelectedAccountType] = useState<string>('MONEYWISE_WALLET');
    const [isCloseModalOpen, setIsCloseModalOpen] = useState(false);
    const [isInflowModalOpen, setIsInflowModalOpen] = useState(false);
    const [isClassifying, setIsClassifying] = useState(false);
    const [classificationResults, setClassificationResults] = useState<any[]>([]);
    const [isResultsModalOpen, setIsResultsModalOpen] = useState(false);
    const [selectedRequisition, setSelectedRequisition] = useState<Requisition | null>(null);
    const [isRequisitionModalOpen, setIsRequisitionModalOpen] = useState(false);
    const [isExportModalOpen, setIsExportModalOpen] = useState(false);

    const [isFilterMenuOpen, setIsFilterMenuOpen] = useState(false);
    const [isSearchExpanded, setIsSearchExpanded] = useState(false);
    const [editingNarration, setEditingNarration] = useState<{ [entryId: string]: string }>({});

    // Org department config

    // Search, Sort, and Filter State
    const [searchQuery, setSearchQuery] = useState('');
    const [sortBy, setSortBy] = useState<'DATE_DESC' | 'DATE_ASC' | 'AMOUNT_HIGH' | 'AMOUNT_LOW'>('DATE_DESC');
    const [filterDepartment, setFilterDepartment] = useState<string>('ALL');
    const [filterAccount, setFilterAccount] = useState<string>('ALL');
    const [filterStatus, setFilterStatus] = useState<string>('ALL');

    // Wallets & Subwallets State
    const [selectedWalletId, setSelectedWalletId] = useState<string | undefined>(undefined);
    const [categoryGroup, setCategoryGroup] = useState<'MONEYWISE' | 'EXTERNAL' | 'VIRTUAL'>('MONEYWISE');
    const [isCreateWalletModalOpen, setIsCreateWalletModalOpen] = useState(false);
    const [isCreateExtWalletOpen, setIsCreateExtWalletOpen] = useState(false);
    const [isImportStatementOpen, setIsImportStatementOpen] = useState(false);
    const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);
    const [isCashTransferModalOpen, setIsCashTransferModalOpen] = useState(false);
    const [isShareModalOpen, setIsShareModalOpen] = useState(false);
    const [shareWalletId, setShareWalletId] = useState<string | null>(null);
    const [verifyingEntryId, setVerifyingEntryId] = useState<string | null>(null);
    const [generatingReceiptId, setGeneratingReceiptId] = useState<string | null>(null);
    // Detail panel section collapse: Transaction Info hidden by default, others shown.
    const [panelSections, setPanelSections] = useState({
        transactionInfo: false,
        financialSummary: true,
        lineItems: true,
        accounting: true,
    });
    const togglePanelSection = (key: keyof typeof panelSections) =>
        setPanelSections(prev => ({ ...prev, [key]: !prev[key] }));
    const [showPendingIntents, setShowPendingIntents] = useState(false);
    // Desktop transactions table row selection — visual only for now, no bulk actions wired yet.
    const [selectedTxnIds, setSelectedTxnIds] = useState<Set<string>>(new Set());
    const [isDesktopSearchOpen, setIsDesktopSearchOpen] = useState(false);

    const { userRole, organizationName, organizationId, refreshNotifications } = useAuth();
    const isRequestor = userRole === 'REQUESTOR';

    const [walletStatus, setWalletStatus] = useState<WalletStatus | null>(null);
    const isInactiveWallet = !!(walletStatus && !walletStatus.activated && categoryGroup === 'MONEYWISE');
    const hasAvailablePool = !!(walletStatus?.poolAvailable || walletStatus?.linked);

    // Stamp "wallets last visited" so the sidebar badge can clear after the
    // user lands here. Do it per org so org-switches don't bleed into each other.
    useEffect(() => {
        if (!organizationId) return;
        try {
            localStorage.setItem(`moneywise:nav_wallets_since_${organizationId}`, String(Date.now()));
        } catch {
            /* localStorage unavailable — badge just won't clear */
        }
        refreshNotifications();

        onboardingService.getWalletStatus()
            .then(s => setWalletStatus(s))
            .catch(() => {});
    }, [organizationId, refreshNotifications]);

    // Mobile wallet-card carousel (snap-scroll) state
    const walletScrollRef = useRef<HTMLDivElement>(null);
    const walletScrollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [activeSlide, setActiveSlide] = useState(0);

    // "New since last visit" glow for the Main Wallets / External Accounts
    // toggle + transaction rows. Newness is tracked with a cutoff PER WALLET
    // (and per external account type), because money can land in several
    // wallets at once: each wallet's highlight must survive until that
    // specific wallet's ledger has actually been displayed. A small org-wide
    // recent-entries sample per category powers the toggle dots, independent
    // of the paginated `entries` list for the selected wallet.
    const newnessKey = (suffix: string) => `wallet_seen_${organizationId}_${suffix}`;
    // Tracker for whichever wallet/account is currently displayed — the fade
    // countdown only ever runs against the visible list's own key.
    const walletSeen = useNewnessTracker(
        organizationId
            ? (categoryGroup === 'MONEYWISE'
                ? (selectedAccountType === 'MASTERFEES' || selectedAccountType === 'LIPILA_WALLET'
                    ? newnessKey(`a_${selectedAccountType}`)
                    : (selectedWalletId ? newnessKey(`w_${selectedWalletId}`) : null))
                : newnessKey(`a_${selectedAccountType}`))
            : null
    );
    // ── Cached queries ───────────────────────────────────────────────────────
    // This page previously fired ~11 uncached requests per visit behind a
    // full-screen "Synchronizing Ledger" spinner. It's now ONE round trip
    // (GET /cashbook/overview — the server fans out in parallel next to the
    // DB) through the persisted cache: revisits paint instantly and revalidate
    // in the background. staleTime 0 keeps the old always-refresh-on-focus
    // behavior, so a payment completed in a Lenco popup/redirect is reflected
    // the moment the user returns to the app.
    const queryClient = useQueryClient();
    const effectiveWalletId = selectedAccountType === 'MONEYWISE_WALLET' ? selectedWalletId : undefined;

    const {
        data: overview,
        isFetching: overviewFetching,
        isPlaceholderData: overviewIsPlaceholder,
    } = useQuery({
        queryKey: ['cashbook-overview', organizationId, { startDate, endDate, accountType: selectedAccountType, walletId: effectiveWalletId }],
        queryFn: () => cashbookService.getOverview({ startDate, endDate, accountType: selectedAccountType, walletId: effectiveWalletId }),
        enabled: !!organizationId,
        staleTime: 0,
        // Switching wallets/filters keeps the previous list on screen instead
        // of flashing the full-page spinner (mirrors the old keep-stale render).
        placeholderData: keepPreviousData,
    });

    // Which wallet/account the table is showing. While the next one is still loading (previous rows kept
    // on screen as placeholder data) the key holds, so the slide only plays once the new rows are ready.
    const currentViewKey = `${categoryGroup}:${selectedAccountType}:${effectiveWalletId ?? ''}`;
    const settledViewKeyRef = useRef(currentViewKey);
    if (!overviewIsPlaceholder) settledViewKeyRef.current = currentViewKey;
    const tableViewKey = settledViewKeyRef.current;

    // "Cycle": run the Lenco sync for this organization immediately instead of waiting for the
    // 5-minute cron, then refetch the ledger so any missing transactions appear straight away.
    const [isCycling, setIsCycling] = useState(false);
    const [cycleMessage, setCycleMessage] = useState<string | null>(null);
    const handleCycle = async () => {
        if (isCycling) return;
        setIsCycling(true);
        setCycleMessage(null);
        try {
            const res = await lencoService.syncNow();
            const r = res?.results?.[0];
            if (r && r.success === false) {
                setCycleMessage(`Sync failed: ${r.error || 'Lenco unavailable'}`);
            } else {
                const added = Number(r?.syncedCount || 0) + Number(r?.finalizedCount || 0);
                setCycleMessage(res?.throttled ? 'Just synced' : added > 0 ? `${added} new transaction${added === 1 ? '' : 's'}` : 'Up to date');
            }
            await queryClient.invalidateQueries({ queryKey: ['cashbook-overview'] });
        } catch (err: any) {
            setCycleMessage(err?.message ? `Sync failed: ${err.message}` : 'Sync failed');
        } finally {
            setIsCycling(false);
            setTimeout(() => setCycleMessage(null), 6000);
        }
    };

    const entries: CashbookEntry[] = overview?.entries ?? [];
    const balance = overview?.balance ?? 0;
    const externalBalances: Record<string, number> = overview?.externalBalances ?? { CASH: 0, AIRTEL_MONEY: 0, BANK: 0 };
    // Lipila's own balance for the Lipila wallet tile, asked live (the tile itself only exists for businesses that connected Lipila).
    const lipilaTile = (overview?.additionalExternalAccounts ?? []).find((a: any) => a.id === 'LIPILA_WALLET');
    const lipilaLive = useQuery({ queryKey: LIPILA_WALLET_KEY(organizationId), queryFn: () => apiJson<LipilaWalletSummary>('/lipila/wallet'), enabled: !!organizationId && !!lipilaTile, staleTime: 30_000, retry: false });
    const lipilaBalance = lipilaLive.data?.balance ?? (externalBalances['LIPILA_WALLET'] || 0);
    const wallets: any[] = overview?.wallets ?? [];
    const recentMoneywiseEntries: CashbookEntry[] = overview?.recent?.moneywise ?? [];
    const recentExternalEntries: CashbookEntry[] = overview?.recent?.external ?? [];
    // Matches the old single loadData() flag for the spinner/glow logic.
    const loading = overviewFetching || !organizationId;

    // Keep the open transaction-detail sidebar in sync with the query cache.
    // `selectedEntry` is a snapshot taken when the row was clicked; without this,
    // a mutation made from inside the sidebar (e.g. categorizing via the account
    // dropdown) invalidates `entries` but the sidebar keeps rendering the stale
    // object, so the change only appears after closing and reopening it.
    useEffect(() => {
        if (!selectedEntry) return;
        const updated = entries.find(e => e.id === selectedEntry.id);
        if (updated && updated !== selectedEntry) {
            setSelectedEntry(updated);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [entries]);

    const { data: accounts = [] } = useQuery<Account[]>({
        queryKey: ['accounts', organizationId],
        queryFn: () => accountService.getAll(),
        enabled: !!organizationId,
    });

    // Same key as the Inbox page — navigating between the two reuses one fetch.
    const { data: departmentConfig } = useQuery({
        queryKey: ['departments', organizationId],
        queryFn: () => departmentService.list(),
        enabled: !!organizationId,
    });
    const useDepartments = departmentConfig?.use_departments ?? false;
    const orgDepartments = React.useMemo(
        () => (departmentConfig?.use_departments ? departmentConfig.departments.map(d => d.name) : []),
        [departmentConfig]
    );
    // Compare on the full created_at timestamp; the `date` column is day-granular
    // (parses to midnight) and would never read as newer than the visit cutoff.
    const entryStamp = (e: any) => (e.created_at as string) || e.date;
    // Toggle dots: check each sampled entry against its OWN wallet's stored
    // cutoff (pure localStorage reads — no timers), skipping hidden PENDING
    // intents. A dot therefore persists until the user opens the specific
    // wallet holding the new payment and its list actually renders.
    const hasNewMoneywise = !!organizationId && recentMoneywiseEntries.some(e =>
        e.status !== 'PENDING' && isNewSinceStored(newnessKey(`w_${(e as any).wallet_id}`), entryStamp(e))
    );
    const hasNewExternal = !!organizationId && recentExternalEntries.some(e =>
        e.status !== 'PENDING' && isNewSinceStored(newnessKey(`a_${e.account_type}`), entryStamp(e))
    );

    // Default wallet selection once wallets arrive, or when the selected one
    // disappears (e.g. archived). Replaces the old loadWallets(shouldSetDefault):
    // callers that want to force a reset to Main just setSelectedWalletId(undefined).
    useEffect(() => {
        if (wallets.length === 0) return;
        const exists = wallets.some((w: any) => w.id === selectedWalletId);
        if (!selectedWalletId || !exists) {
            const mainWallet = wallets.find((w: any) => w.is_main) || wallets[0];
            setSelectedWalletId(mainWallet.id);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [wallets, selectedWalletId]);

    // Snap the mobile wallet carousel back to the first card when switching
    // between MoneyWise wallets and external accounts.
    useEffect(() => {
        setActiveSlide(0);
        walletScrollRef.current?.scrollTo({ left: 0 });
    }, [categoryGroup]);

    // Wallets arrive asynchronously after the initial render (which shows just
    // the "Add Subwallet" card while the fetch is in flight). Once real wallet
    // cards get inserted before it, force the carousel back to slide 0 — even
    // with scroll-anchoring disabled this keeps the very first load reliably
    // landing on the first wallet instead of wherever it happened to settle.
    const hadWalletsRef = useRef(false);
    useEffect(() => {
        if (wallets.length > 0 && !hadWalletsRef.current) {
            hadWalletsRef.current = true;
            setActiveSlide(0);
            walletScrollRef.current?.scrollTo({ left: 0 });
        }
    }, [wallets]);

    // Refresh ledger data AND the currently-open requisition so status-driven UI
    // (e.g. approve/reject buttons after a revert to draft) updates instantly
    // without needing to close and reopen the modal.
    const handleStatusChange = async () => {
        await loadData();
        if (selectedRequisition) {
            try {
                const updated = await requisitionService.getById(selectedRequisition.id);
                setSelectedRequisition(updated as any);
            } catch (err) {
                console.error('Failed to refresh requisition after status change:', err);
            }
        }
    };

    // Refresh everything after a mutation (close balance, inflow, transfer,
    // classification…). Resolves once the active query has refetched, so
    // callers that await it can rely on fresh data being on screen.
    const loadData = async () => {
        await queryClient.invalidateQueries({ queryKey: ['cashbook-overview', organizationId] });
    };

    const handleExport = async (format: 'csv' | 'xlsx' | 'pdf', exportStartDate: string, exportEndDate: string) => {
        try {
            const exportEntries = await cashbookService.getEntries({ 
                startDate: exportStartDate, 
                endDate: exportEndDate, 
                accountType: selectedAccountType,
                walletId: selectedAccountType === 'MONEYWISE_WALLET' ? selectedWalletId : undefined
            });
            
            const period = { start: exportStartDate, end: exportEndDate };
            const filename = `Cash_Ledger_${selectedAccountType}_${exportStartDate}_to_${exportEndDate}`;

            if (format === 'csv') {
                exportToCSV(exportEntries, filename);
            } else if (format === 'xlsx') {
                exportToExcel(exportEntries, filename, period);
            } else if (format === 'pdf') {
                exportToPDF(exportEntries, filename, period);
            }
        } catch (error) {
            console.error('Failed to export ledger:', error);
            alert('Failed to generate export. Please try again.');
        }
    };

    const handleBulkClassify = async () => {
        if (unclassifiedCount === 0) {
            alert('Great job! All completed transactions are already classified.');
            return;
        }

        if (!confirm(`This will use AI to classify ${unclassifiedCount} unclassified transactions. Continue?`)) return;

        setIsClassifying(true);
        try {
            const result = await cashbookService.classifyBulk();
            if (result.count > 0 && result.results) {
                setClassificationResults(result.results);
                setIsResultsModalOpen(true);
                loadData(); // Reload to show new classifications
            } else {
                alert(result.message);
            }
        } catch (error: any) {
            console.error('Classification failed', error);
            alert('Failed to classify transactions: ' + error.message);
        } finally {
            setIsClassifying(false);
        }
    };


    const countUnclassified = () => {
        let count = 0;
        if (Array.isArray(entries)) {
            entries.forEach(entry => {
                if (entry.requisitions?.status === 'COMPLETED' && entry.requisitions.line_items) {
                    const unclassifiedItems = entry.requisitions.line_items.filter((item: any) => !item.accounts);
                    if (unclassifiedItems.length > 0) count++;
                }
            });
        }
        return count;
    };

    const unclassifiedCount = countUnclassified();

    // Derived State for Filters
    const uniqueDepartments = React.useMemo(() => {
        if (orgDepartments.length > 0) return orgDepartments;
        const depts = new Set<string>();
        if (Array.isArray(entries)) {
            entries.forEach(entry => {
                if (entry.requisitions?.department) depts.add(entry.requisitions.department);
            });
        }
        return Array.from(depts).sort();
    }, [entries, orgDepartments]);

    const uniqueAccounts = React.useMemo(() => {
        const accs = new Set<string>();
        if (Array.isArray(entries)) {
            entries.forEach(entry => {
                entry.requisitions?.line_items?.forEach((item: any) => {
                    if (item.accounts?.name) {
                        accs.add(item.accounts.name);
                    }
                });
            });
        }
        return Array.from(accs).sort();
    }, [entries]);

    const uniqueStatuses = React.useMemo(() => {
        const stats = new Set<string>();
        if (Array.isArray(entries)) {
            entries.forEach(entry => {
                let status = '';
                if (entry.entry_type === 'INFLOW' || entry.entry_type === 'ADJUSTMENT' || entry.entry_type === 'EXPENSE') {
                    status = entry.qb_sync_status === 'SUCCESS' || entry.status === 'ACCOUNTED' ? 'ACCOUNTED' : entry.status || 'PENDING';
                } else if (entry.entry_type === 'DISBURSEMENT' && entry.requisitions) {
                    status = entry.requisitions.qb_sync_status === 'SUCCESS' || entry.requisitions.status === 'ACCOUNTED' ? 'ACCOUNTED' : entry.requisitions.status;
                }
                if (status) stats.add(status);
            });
        }
        return Array.from(stats).sort();
    }, [entries]);

    // Processed Data (Search, Filter, Sort)
    const processedEntries = React.useMemo(() => {
        let result = Array.isArray(entries) ? [...entries] : [];

        // Filter out pending checkouts/intents by default unless toggled
        if (!showPendingIntents) {
            result = result.filter(entry => {
                const isPendingIntent = entry.status === 'PENDING' &&
                    entry.entry_type === 'INFLOW' &&
                    (entry.description?.startsWith('PENDING_INTENT:') || entry.description?.includes('PENDING_INTENT:'));
                return !isPendingIntent;
            });
        }

        // Always hide net-zero reconciliation entries (kept in DB for sync dedup, not user-facing)
        result = result.filter(entry => {
            const isNetZeroReconciliation = Number(entry.debit) === 0 &&
                Number(entry.credit) === 0 &&
                entry.description?.includes('[Reconciled:');
            return !isNetZeroReconciliation;
        });

        // 1. Dropdown Filters
        if (filterDepartment !== 'ALL') {
            result = result.filter(entry => entry.requisitions?.department === filterDepartment);
        }

        if (filterAccount !== 'ALL') {
            result = result.filter(entry => {
                // Return true if any line item in this entry matches the account filter
                return entry.requisitions?.line_items?.some((item: any) => item.accounts?.name === filterAccount);
            });
        }

        if (filterStatus !== 'ALL') {
            result = result.filter(entry => {
                let status = '';
                if (entry.entry_type === 'INFLOW' || entry.entry_type === 'ADJUSTMENT' || entry.entry_type === 'EXPENSE') {
                    status = entry.qb_sync_status === 'SUCCESS' || entry.status === 'ACCOUNTED' ? 'ACCOUNTED' : entry.status || 'PENDING';
                } else if (entry.entry_type === 'DISBURSEMENT' && entry.requisitions) {
                    status = entry.requisitions.qb_sync_status === 'SUCCESS' || entry.requisitions.status === 'ACCOUNTED' ? 'ACCOUNTED' : entry.requisitions.status;
                }
                return status === filterStatus;
            });
        }

        // 2. Text Search
        if (searchQuery.trim() !== '') {
            const query = searchQuery.toLowerCase();
            result = result.filter(entry => {
                const desc = (entry.description?.split(' | Ref:')[0] || '').toLowerCase();
                const reqDesc = (entry.requisitions?.description?.split(' | Ref:')[0] || '').toLowerCase();
                const refNum = entry.requisitions?.reference_number?.toLowerCase() || '';
                const requestor = entry.requisitions?.requestor?.name?.toLowerCase() || '';
                return desc.includes(query) || reqDesc.includes(query) || refNum.includes(query) || requestor.includes(query);
            });
        }

        // 3. Sort
        result.sort((a, b) => {
            if (sortBy === 'DATE_DESC') return new Date(b.date).getTime() - new Date(a.date).getTime();
            if (sortBy === 'DATE_ASC') return new Date(a.date).getTime() - new Date(b.date).getTime();

            // Amount sorting (treating Debit vs Credit)
            // For ledger sorting, we usually sort by absolute transaction value or net impact. 
            // We'll use the larger of the two (since it's usually one or the other).
            const amtA = Math.max(Number(a.debit || 0), Number(a.credit || 0));
            const amtB = Math.max(Number(b.debit || 0), Number(b.credit || 0));

            if (sortBy === 'AMOUNT_HIGH') return amtB - amtA;
            if (sortBy === 'AMOUNT_LOW') return amtA - amtB;

            return 0;
        });

        return result;

    }, [entries, searchQuery, filterDepartment, filterAccount, filterStatus, sortBy, showPendingIntents]);

    // Collapse batch payouts (e.g. payroll: several DISBURSEMENT rows sharing one
    // requisition_id) into ONE synthetic consolidated line, requisition-style. The
    // parent keeps the requisition_id so the existing expandable breakdown drawer
    // shows the per-employee sub-lines; the individual child ledger rows (which each
    // reconcile 1:1 against their own Lenco debit) are hidden from the list.
    const collapseBatchDisbursements = (list: CashbookEntry[]): CashbookEntry[] => {
        const byReq: Record<string, CashbookEntry[]> = {};
        for (const e of list) {
            if (e.entry_type === 'DISBURSEMENT' && e.requisition_id && Number(e.credit) > 0) {
                (byReq[e.requisition_id] = byReq[e.requisition_id] || []).push(e);
            }
        }
        const out: CashbookEntry[] = [];
        const consumed = new Set<string>();
        for (const e of list) {
            const kids = e.entry_type === 'DISBURSEMENT' && e.requisition_id ? byReq[e.requisition_id] : undefined;
            if (kids && kids.length > 1) {
                if (consumed.has(e.requisition_id!)) continue; // children folded into the parent
                consumed.add(e.requisition_id!);
                const total = Math.round(kids.reduce((s, k) => s + Number(k.credit || 0), 0) * 100) / 100;
                // The batch's balance is the balance AFTER its chronologically latest payout.
                // Don't rely on list order: it is newest-first, so "the last child" was the
                // EARLIEST payout and the line showed K100,074.98 instead of K4,272.99.
                const latest = kids.reduce((a, b) => {
                    const ka = `${a.date}|${(a as any).created_at || ''}|${a.id}`;
                    const kb = `${b.date}|${(b as any).created_at || ''}|${b.id}`;
                    return kb > ka ? b : a;
                });
                out.push({
                    ...(e as any),
                    id: `batch-${e.requisition_id}`,
                    description: e.requisitions?.description || `Batch payout (${kids.length} payments)`,
                    credit: total,
                    debit: 0,
                    balance_after: latest.balance_after,
                } as any);
            } else {
                out.push(e);
            }
        }
        return out;
    };

    const groupedEntries = React.useMemo(() => {
        const groups: { month: string, entries: CashbookEntry[] }[] = [];
        processedEntries.forEach(entry => {
            const date = new Date(entry.date);
            const monthYear = date.toLocaleString('default', { month: 'long', year: 'numeric' }).replace(' ', ' · ');
            let group = groups.find(g => g.month === monthYear);
            if (!group) {
                group = { month: monthYear, entries: [] };
                groups.push(group);
            }
            group.entries.push(entry);
        });
        for (const g of groups) g.entries = collapseBatchDisbursements(g.entries);
        return groups;
    }, [processedEntries]);

    // Arm the fade countdown ONLY once the sync has finished and the visible,
    // filtered list for the currently selected wallet/account actually contains
    // a new row on screen. A slow "Synchronizing Ledger" spinner therefore
    // never eats into the highlight window, and a payment sitting in a
    // different wallet keeps its glow until that wallet's UI has rendered it.
    const displayedHasNew = !loading && processedEntries.some(e => walletSeen.isNew(entryStamp(e)));
    useEffect(() => {
        if (displayedHasNew) walletSeen.observe();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [displayedHasNew]);

    // Money formatting lives in `core`; the web ledger and the native wallet must
    // never render the same row differently. Output is byte-identical to what
    // this file produced before.
    const formatCurrency = formatKwacha;

    const formatDateSlash = (dateString: string) => {
        try {
            const date = new Date(dateString);
            const day = date.getDate().toString().padStart(2, '0');
            const month = (date.getMonth() + 1).toString().padStart(2, '0');
            const year = date.getFullYear();
            return `${day}/${month}/${year}`;
        } catch (e) {
            return '';
        }
    };

    const getMobileFlagColor = (entry: CashbookEntry) => {
        const isUnclassified = !entry.account_id && entry.entry_type === 'DISBURSEMENT';
        const isLowAudit = entry.requisitions?.audit_score !== undefined && entry.requisitions.audit_score < 70;
        const isRejected = entry.requisitions?.status === 'REJECTED';
        
        if (isUnclassified || isLowAudit || isRejected) {
            return 'text-[#EA4335] fill-[#EA4335]/10';
        }
        return 'text-[#0B57D0] fill-[#0B57D0]/10';
    };

    const getResolvedStatus = (entry: CashbookEntry): string => {
        if (entry.entry_type === 'CLOSING_BALANCE') return 'CLOSED';
        if (entry.entry_type === 'OPENING_BALANCE') return 'OPENING';
        if (entry.entry_type === 'INFLOW' || entry.entry_type === 'ADJUSTMENT' || entry.entry_type === 'EXPENSE') {
            return entry.qb_sync_status === 'SUCCESS' || entry.status === 'ACCOUNTED' ? 'ACCOUNTED' : entry.status || 'PENDING';
        } else if (entry.requisitions) {
            return entry.requisitions.qb_sync_status === 'SUCCESS' || entry.requisitions.status === 'ACCOUNTED' ? 'ACCOUNTED' : entry.requisitions.status;
        }
        return entry.status || 'PENDING';
    };

    const getEntryStatus = (entry: CashbookEntry) => {
        if (entry.entry_type === 'CLOSING_BALANCE') return <span className="inline-flex items-center text-[10px] font-normal uppercase tracking-wider text-slate-700"><Lock size={10} className="mr-1" /> Closed</span>;
        if (entry.entry_type === 'OPENING_BALANCE') return <span className="inline-flex items-center text-[10px] font-normal uppercase tracking-wider text-indigo-700">Opening</span>;
        
        const status = getResolvedStatus(entry);
        if (status === 'CLOSED' || status === 'OPENING') return null;
        
        const config = getStatusConfig(status);

        const getStatusIcon = (iconType: string, color: string) => {
            const colorClass = color === 'blue' ? 'text-[#0B57D0]' : 
                               color === 'emerald' ? 'text-[#34A853]' :
                               color === 'amber' ? 'text-[#FBBC04]' :
                               color === 'red' ? 'text-[#EA4335]' :
                               color === 'purple' ? 'text-purple-500' : 'text-[#80868B]';

            switch (iconType) {
                case 'clock': return <Clock size={12} className={colorClass} />;
                case 'check-circle': return <CheckCircle2 size={12} className={colorClass} />;
                case 'check': return <Check size={12} className={colorClass} />;
                case 'alert': return <AlertCircle size={12} className={colorClass} />;
                case 'rotate': return <RotateCcw size={12} className={colorClass} />;
                default: return <Clock size={12} className={colorClass} />;
            }
        };

        return (
            <div className="flex items-center w-fit">
                {getStatusIcon(config.iconType, config.color)}
                <span className="text-[10px] font-normal uppercase tracking-[0.15em] ml-1.5 text-[#1F1F1F]">
                    {config.label}
                </span>
            </div>
        );
    };

    const handlePostToQB = async (req: any, entry: CashbookEntry) => {
        setPostingReview({
            type: 'REQUISITION',
            data: req,
            entry
        });
    };

    const handleAccountChange = async (lineItemId: string, accountId: string) => {
        setSavingAccountKey(lineItemId);
        try {
            await requisitionService.updateLineItemAccount(lineItemId, accountId);
            await loadData();
        } catch (error: any) {
            alert('Failed to update account: ' + error.message);
        } finally {
            setSavingAccountKey(null);
        }
    };

    const handleLedgerAccountChange = async (entryId: string, accountId: string) => {
        setSavingAccountKey(entryId);
        try {
            await cashbookService.updateAccount(entryId, accountId);
            await loadData();
        } catch (error: any) {
            alert('Failed to update account: ' + error.message);
        } finally {
            setSavingAccountKey(null);
        }
    };

    const handlePassThrough = async (entryId: string) => {
        setSavingAccountKey(entryId);
        try {
            await cashbookService.markPassThrough(entryId);
            await loadData();
        } catch (error: any) {
            alert('Failed to mark as passing through: ' + error.message);
        } finally {
            setSavingAccountKey(null);
        }
    };

    const handleAccountAndNarrate = async (entryId: string, description: string, accountId?: string) => {
        setSavingAccountKey(entryId);
        try {
            await cashbookService.narrateEntry(entryId, description, accountId);
            const newEditing = { ...editingNarration };
            delete newEditing[entryId];
            setEditingNarration(newEditing);
            await loadData();
        } catch (error: any) {
            alert('Failed to save transaction details: ' + error.message);
        } finally {
            setSavingAccountKey(null);
        }
    };

    const confirmPostRequisition = async (req: any) => {
        try {
            setIsPosting(true);
            const result = await requisitionService.postToQuickBooks(req.id, {});
            setPostSuccess({ qbId: result.qb_expense_id, type: 'Expense' });
            setPostingReview(null);
            loadData();
        } catch (error: any) {
            alert('Failed to post to QuickBooks: ' + error.message);
        } finally {
            setIsPosting(false);
        }
    };


    const handleApproveCategorization = async (requisitionId: string) => {
        try {
            await requisitionService.approveCategorization(requisitionId);
            alert('Categorization approved successfully!');
            loadData();
        } catch (error: any) {
            alert('Failed to approve categorization: ' + error.message);
        }
    };


    const handlePostLedgerToQB = async (entry: CashbookEntry) => {
        setPostingReview({
            type: 'INFLOW',
            data: entry,
            entry
        });
    };

    const confirmPostLedger = async (entry: CashbookEntry) => {
        try {
            setIsPosting(true);
            const result = await cashbookService.postToQuickBooks(entry.id, entry.account_id!);
            if (result.success) {
                setPostSuccess({ qbId: result.qbId, type: entry.entry_type === 'INFLOW' ? 'Deposit' : 'Journal Entry' });
                setPostingReview(null);
                loadData();
            } else {
                alert('Failed to post: ' + (result.error?.Message || result.error || 'Unknown error'));
            }
        } catch (error: any) {
            alert('Failed to post to QuickBooks: ' + error.message);
        } finally {
            setIsPosting(false);
        }
    };

    const handleVerifyPendingInflow = async (entry: CashbookEntry) => {
        const reference = entry.external_reference || entry.description.match(/Ref:\s*([^\s|]+)/)?.[1];
        if (!reference) {
            alert('No transaction reference found for this entry.');
            return;
        }

        try {
            setVerifyingEntryId(entry.id);
            const res = await lencoService.verifyStatus(reference, undefined, entry.organization_id);
            if (res.verified) {
                alert('Transaction verified successfully! The ledger has been updated.');
                loadData();
            } else if (res.status === 'DELETED') {
                alert('This payment intent was never successfully generated on Lenco (it was abandoned/cancelled). We have cleaned up and removed this pending intent from the ledger.');
                loadData();
            } else {
                alert(`Transaction status check returned: ${res.status || 'pending'}. The payment gateway hasn't reported this transaction as successful yet.`);
            }
        } catch (error: any) {
            console.error('Failed to verify transaction status:', error);
            alert('Failed to verify transaction status: ' + error.message);
        } finally {
            setVerifyingEntryId(null);
        }
    };

    const handleDownloadReceipt = async (entryId: string) => {
        try {
            setGeneratingReceiptId(entryId);
            const details = await lencoService.getSaleReceiptDetails(entryId);

            const { jsPDF } = await import('jspdf');
            const doc = new jsPDF({
                orientation: 'portrait',
                unit: 'mm',
                format: 'a4'
            });

            // Color Palette
            const primaryColor = '#1F1F1F'; // slate-900
            const accentColor = '#0B57D0'; // blue-600

            // 1. Draw branding header
            doc.setFont('Helvetica', 'bold');
            doc.setFontSize(20);
            doc.setTextColor(primaryColor);
            doc.text(details.org.name.toUpperCase(), 20, 25);

            doc.setFontSize(9);
            doc.setFont('Helvetica', 'normal');
            doc.setTextColor('#5F6368'); // slate-500
            doc.text('Official Payment Receipt', 20, 31);

            // Right-aligned title
            doc.setFont('Helvetica', 'bold');
            doc.setFontSize(11);
            doc.setTextColor(accentColor);
            doc.text('RECEIPT', 190, 25, { align: 'right' });

            // Divider
            doc.setDrawColor('#E8EAED'); // slate-200
            doc.setLineWidth(0.5);
            doc.line(20, 36, 190, 36);

            // 2. Receipt metadata
            doc.setFont('Helvetica', 'normal');
            doc.setFontSize(9);
            doc.setTextColor('#3C4043'); // slate-700
            doc.text(`Receipt No: #${details.receiptNumber}`, 20, 46);
            doc.text(`Date: ${new Date(details.date).toLocaleString()}`, 20, 52);
            doc.text(`Payment Method: Lenco (Card/Mobile Money)`, 20, 58);

            doc.text(`Bill To:`, 120, 46);
            doc.setFont('Helvetica', 'bold');
            doc.text(details.customerName, 120, 52);
            doc.setFont('Helvetica', 'normal');
            doc.text(`Phone: ${details.customerPhone}`, 120, 58);

            // Divider
            doc.line(20, 65, 190, 65);

            // 3. Products Table Header
            doc.setFillColor('#F8FAFD'); // slate-50
            doc.rect(20, 72, 170, 8, 'F');
            doc.setFont('Helvetica', 'bold');
            doc.setFontSize(9);
            doc.setTextColor('#5F6368'); // slate-600
            doc.text('Item Description', 24, 77);
            doc.text('Qty', 110, 77, { align: 'center' });
            doc.text('Unit Price (K)', 145, 77, { align: 'right' });
            doc.text('Total (K)', 186, 77, { align: 'right' });

            let y = 86;
            doc.setFont('Helvetica', 'normal');
            doc.setTextColor('#3C4043');

            details.items.forEach((item: any) => {
                doc.text(item.name, 24, y);
                doc.text(item.quantity.toString(), 110, y, { align: 'center' });
                doc.text(Number(item.price).toFixed(2), 145, y, { align: 'right' });
                doc.text(Number(item.total).toFixed(2), 186, y, { align: 'right' });

                // Underline for items
                doc.setDrawColor('#F1F3F4');
                doc.line(20, y + 3, 190, y + 3);
                y += 10;
            });

            // 4. Financial Calculations
            const calculationsStartY = y + 5;
            y += 5;
            doc.setFont('Helvetica', 'normal');
            doc.text('Subtotal:', 140, y, { align: 'right' });
            doc.text(`K ${Number(details.subtotal).toFixed(2)}`, 186, y, { align: 'right' });

            y += 6;
            doc.text('Processing Fee (2.5%):', 140, y, { align: 'right' });
            doc.text(`K ${Number(details.processingFee).toFixed(2)}`, 186, y, { align: 'right' });

            y += 8;
            doc.setFont('Helvetica', 'bold');
            doc.setFontSize(10);
            doc.setTextColor(primaryColor);
            doc.text('Total Paid:', 140, y, { align: 'right' });
            doc.text(`K ${Number(details.totalPaid).toFixed(2)}`, 186, y, { align: 'right' });

            // Generate and draw QR code on the left side of calculations
            try {
                const qrText = `Receipt Verification
Merchant: ${details.org.name}
Receipt No: #${details.receiptNumber}
Client: ${details.customerName}
Phone: ${details.customerPhone}
Amount: ZMW ${Number(details.subtotal).toFixed(2)}
Total Paid: ZMW ${Number(details.totalPaid).toFixed(2)}
Date: ${new Date(details.date).toLocaleString()}
Status: VERIFIED`;

                // inline helper function for QR code URL fetching
                const qrCodeDataUrl = await new Promise<string>((resolve, reject) => {
                    const img = new Image();
                    img.crossOrigin = 'anonymous';
                    img.src = `https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${encodeURIComponent(qrText)}`;
                    img.onload = () => {
                        const canvas = document.createElement('canvas');
                        canvas.width = img.width;
                        canvas.height = img.height;
                        const ctx = canvas.getContext('2d');
                        if (ctx) {
                            ctx.drawImage(img, 0, 0);
                            resolve(canvas.toDataURL('image/png'));
                        } else {
                            reject(new Error('Failed to get 2D context'));
                        }
                    };
                    img.onerror = (e) => reject(e);
                });

                doc.addImage(qrCodeDataUrl, 'PNG', 20, calculationsStartY - 2, 28, 28);

                // Add small helper label
                doc.setFont('Helvetica', 'normal');
                doc.setFontSize(6.5);
                doc.setTextColor('#9AA0A6'); // slate-400
                doc.text('SCAN TO VERIFY RECEIPT', 34, calculationsStartY + 29, { align: 'center' });
            } catch (qrErr) {
                console.error('Failed to add QR code to PDF:', qrErr);
            }

            // Divider
            y += 10;
            doc.setDrawColor('#E8EAED');
            doc.line(20, y, 190, y);

            // 5. Footer
            y += 12;
            doc.setFont('Helvetica', 'italic');
            doc.setFontSize(9);
            doc.setTextColor('#9AA0A6'); // slate-400
            doc.text('Thank you for your payment!', 105, y, { align: 'center' });

            y += 5;
            doc.setFont('Helvetica', 'normal');
            doc.setFontSize(8);
            doc.text('Secured by MoneyWise Ledger Gateway', 105, y, { align: 'center' });

            // Save PDF
            doc.save(`receipt-${details.receiptNumber}.pdf`);
        } catch (err: any) {
            console.error('Failed to generate receipt PDF:', err);
            alert(err.message || 'Failed to download receipt');
        } finally {
            setGeneratingReceiptId(null);
        }
    };

    // Full-page spinner only for the very first load; switching wallets/accounts keeps the page and table in place.
    if (loading && !overview) {
        return (
            <Layout noPadding={true} backgroundColor="bg-[#F8FAFD] md:bg-white">
                <div className="flex flex-col items-center justify-center min-h-[60vh]">
                    <div className="relative">
                        <div className="w-16 h-16 border-4 border-[#0B57D0]/10 border-t-[#0B57D0] rounded-full animate-spin" />
                        <Loader2 className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-[#0B57D0] animate-pulse" size={24} strokeWidth={2.5} />
                    </div>
                    <p className="mt-6 text-sm font-black uppercase tracking-[0.2em] text-[#80868B] animate-pulse">
                        Synchronizing Ledger
                    </p>
                </div>
            </Layout>
        );
    }

    // MoneyWise <-> External toggle, styled & animated like the Reports tabs.
    const handleCategoryChange = (group: 'MONEYWISE' | 'EXTERNAL' | 'VIRTUAL') => {
        setCategoryGroup(group);
        if (group === 'VIRTUAL') return; // the virtual card tab has no wallet or account of its own
        if (group === 'MONEYWISE') {
            setSelectedAccountType('MONEYWISE_WALLET');
            if (wallets.length > 0) {
                const mainWallet = wallets.find(w => w.is_main) || wallets[0];
                setSelectedWalletId(mainWallet.id);
            }
        } else {
            setSelectedAccountType('CASH');
            setSelectedWalletId(undefined);
        }
    };
    const categoryIndex = categoryGroup === 'MONEYWISE' ? 0 : 1;

    // ----- Mobile wallet-card carousel helpers -----
    // additionalExternalAccounts is server-decided (only present for orgs with
    // Master Fees connected — see getCashbookOverview). MASTERFEES (the
    // separate-Lenco-account collections bucket) belongs with the real wallets,
    // not the external accounts — it's still Lenco-managed money, just routed
    // through a different account than the org's main wallet. MASTERFEES_MANUAL
    // (staff-entered payments, no processor involved) stays an external account,
    // same footing as Cash/Bank/Airtel Money.
    const masterFeesLencoTile = (overview?.additionalExternalAccounts ?? []).find(a => a.id === 'MASTERFEES');
    type MoneywiseCard =
        | { kind: 'wallet'; id: string; name: string; balance: number; is_main?: boolean; live?: boolean; liveUnavailable?: string }
        | { kind: 'masterfees'; name: string; balance: number }
        | { kind: 'lipila'; name: string; balance: number };
    const moneywiseCards: MoneywiseCard[] = [
        ...wallets.map((w: any): MoneywiseCard => ({ kind: 'wallet', id: w.id, name: w.name, balance: w.balance || 0, is_main: w.is_main, live: w.balance_source === 'LENCO_LIVE', liveUnavailable: w.live_unavailable })),
        ...(masterFeesLencoTile ? [{ kind: 'masterfees' as const, name: masterFeesLencoTile.name, balance: externalBalances['MASTERFEES'] || 0 }] : []),
        ...(lipilaTile ? [{ kind: 'lipila' as const, name: lipilaTile.name, balance: lipilaBalance }] : []),
    ];
    const externalAccounts: { id: string; name: string }[] = [
        { id: 'CASH', name: 'Cash Account' },
        ...(overview?.additionalExternalAccounts ?? []).filter(a => a.id !== 'MASTERFEES' && a.id !== 'LIPILA_WALLET'),
    ];
    // Position of the selected wallet/account in the card row — drives the slide direction of the desktop table.
    const tableSlideIndex = (() => {
        const order: string[] = categoryGroup === 'MONEYWISE'
            ? moneywiseCards.map(c => c.kind === 'wallet' ? c.id : c.kind === 'lipila' ? 'LIPILA_WALLET' : 'MASTERFEES')
            : externalAccounts.map(a => a.id);
        const sel = categoryGroup === 'MONEYWISE'
            ? (selectedAccountType === 'MONEYWISE_WALLET' ? selectedWalletId : selectedAccountType)
            : selectedAccountType;
        return categoryIndex * 100 + Math.max(0, order.indexOf(String(sel)));
    })();
    const slideCount = categoryGroup === 'MONEYWISE'
        ? Math.max(moneywiseCards.length, 1) + (!isRequestor && moneywiseCards.length > 0 ? 1 : 0)
        : externalAccounts.length;

    const walletStride = () => {
        const el = walletScrollRef.current;
        const first = el?.firstElementChild as HTMLElement | null;
        return first ? first.offsetWidth + 16 : 0; // 16px = gap-4
    };

    // Track the snapped slide while scrolling; once the scroll settles, promote
    // the snapped card to the selected wallet / external account.
    const handleWalletCarouselScroll = () => {
        const stride = walletStride();
        const el = walletScrollRef.current;
        if (!el || !stride) return;
        const idx = Math.max(0, Math.min(slideCount - 1, Math.round(el.scrollLeft / stride)));
        setActiveSlide(idx);
        if (walletScrollTimer.current) clearTimeout(walletScrollTimer.current);
        walletScrollTimer.current = setTimeout(() => {
            if (categoryGroup === 'MONEYWISE') {
                const card = moneywiseCards[idx];
                if (!card) return;
                if (card.kind === 'wallet') {
                    if (card.id !== selectedWalletId || selectedAccountType !== 'MONEYWISE_WALLET') {
                        setSelectedAccountType('MONEYWISE_WALLET');
                        setSelectedWalletId(card.id);
                    }
                } else if (card.kind === 'lipila') {
                    if (selectedAccountType !== 'LIPILA_WALLET') setSelectedAccountType('LIPILA_WALLET');
                } else if (selectedAccountType !== 'MASTERFEES') {
                    setSelectedAccountType('MASTERFEES');
                }
            } else {
                const acc = externalAccounts[idx];
                if (acc && acc.id !== selectedAccountType) setSelectedAccountType(acc.id as any);
            }
        }, 160);
    };

    const scrollToSlide = (idx: number) => {
        const el = walletScrollRef.current;
        const stride = walletStride();
        if (!el || !stride) return;
        el.scrollTo({ left: idx * stride, behavior: 'smooth' });
    };

    if (categoryGroup === 'VIRTUAL') {
        const virtualTab = (value: 'MONEYWISE' | 'EXTERNAL' | 'VIRTUAL', body: React.ReactNode, active: boolean, dot?: boolean) => ({
            value,
            buttonClassName: 'px-3.5 h-6 text-[10px] font-bold',
            activeButtonClassName: 'text-[#1F1F1F]',
            label: (<>{dot && <span className="w-1.5 h-1.5 rounded-full bg-[#0B57D0] md:bg-[#0842A0] flex-shrink-0" />}<span className={active ? 'text-[#1F1F1F]' : 'text-[#5F6368]'}>{body}</span></>),
        });
        return (
            <Layout noPadding={true} backgroundColor="bg-[#F8FAFD] md:bg-white">
                {/* Same frame as Main Wallets and External Accounts: on desktop the tab sits in the same card with the same small tab row. */}
                <div className="flex min-h-screen flex-col bg-[#F8FAFD] pb-24 pt-2 md:min-h-[calc(100vh-56px)] md:bg-white md:px-4 md:pb-4 md:pt-0">
                    <div className="mx-auto mb-1 mt-3 w-full max-w-3xl px-4 md:hidden">
                        <SegmentedControl
                            variant="capsule"
                            value={categoryGroup}
                            onChange={(v) => handleCategoryChange(v as 'MONEYWISE' | 'EXTERNAL' | 'VIRTUAL')}
                            options={[
                                { value: 'MONEYWISE', label: <span className="inline-flex items-center gap-1.5">Main Wallets</span> },
                                { value: 'EXTERNAL', label: <span className="inline-flex items-center gap-1.5">External Accounts</span> },
                                { value: 'VIRTUAL', label: <span className="inline-flex items-center gap-1.5">Virtual Card</span> },
                            ]}
                        />
                    </div>
                    <div className="md:flex md:flex-1 md:flex-col md:gap-4 md:rounded-[20px] md:border md:border-[rgba(116,119,117,0.22)] md:bg-white md:p-3.5">
                        <div className="hidden items-center justify-between md:flex">
                            <TabPillGroup
                                value={categoryGroup}
                                onChange={(v) => handleCategoryChange(v as 'MONEYWISE' | 'EXTERNAL' | 'VIRTUAL')}
                                trackClassName="h-8 p-1 bg-[#F7F7F8] md:bg-[#F7F7F8] rounded-[10px] flex items-center gap-1"
                                indicatorClassName="bg-white rounded-lg shadow-sm"
                                tabs={[
                                    virtualTab('MONEYWISE', 'Main Wallets', false, hasNewMoneywise),
                                    virtualTab('EXTERNAL', 'External Accounts', false, hasNewExternal),
                                    virtualTab('VIRTUAL', 'Virtual Card', true),
                                ]}
                            />
                        </div>
                        <VirtualCardTab wallets={wallets.map((w: any) => ({ id: String(w.id), name: String(w.name), balance: Number(w.balance) || 0, is_main: !!w.is_main }))} />
                    </div>
                </div>
            </Layout>
        );
    }

    const mobileCanTransfer = categoryGroup === 'MONEYWISE'
        ? wallets.length > 1
        : selectedAccountType === 'CASH' && wallets.length > 0;
    const mobileCanPayLink = categoryGroup === 'MONEYWISE' && !!selectedWalletId;

    return (
        <Layout noPadding={true} backgroundColor="bg-[#F8FAFD] md:bg-white">
            {/* ============ MOBILE LAYOUT ============ */}
            <div className="md:hidden flex flex-col min-h-screen bg-[#F8FAFD] pb-24 pt-2 overflow-x-hidden">

                {/* Mobile Category Toggle */}
                <div className="px-4 mb-5">
                    <SegmentedControl
                        variant="capsule"
                        value={categoryGroup}
                        onChange={(v) => handleCategoryChange(v as 'MONEYWISE' | 'EXTERNAL' | 'VIRTUAL')}
                        options={[
                            {
                                value: 'MONEYWISE',
                                label: (
                                    <span className="inline-flex items-center gap-1.5">
                                        {hasNewMoneywise && <span className="w-1.5 h-1.5 rounded-full bg-[#0B57D0] flex-shrink-0" />}
                                        Main Wallets
                                    </span>
                                ),
                            },
                            {
                                value: 'EXTERNAL',
                                label: (
                                    <span className="inline-flex items-center gap-1.5">
                                        {hasNewExternal && <span className="w-1.5 h-1.5 rounded-full bg-[#0B57D0] flex-shrink-0" />}
                                        External Accounts
                                    </span>
                                ),
                            },
                            { value: 'VIRTUAL', label: <span className="inline-flex items-center gap-1.5">Virtual Card</span> },
                        ]}
                    />
                </div>

                {/* Mobile Wallet Cards - Horizontal Swipeable Carousel */}
                <AnimatedTabContent tabKey={categoryGroup} index={categoryIndex}>
                {(() => {
                    // One shared renderer so MoneyWise wallets, external accounts and
                    // the empty state all get the identical premium dark card.
                    const renderWalletCard = (key: string, name: string, balance: number) => (
                        <div
                            key={key}
                            className="snap-center shrink-0 w-[calc(100vw-2.5rem)] h-44 px-4 py-5 bg-gradient-to-l from-[#0842A0] to-[#0B57D0] rounded-2xl  flex flex-col justify-between overflow-hidden text-white"
                        >
                            <div className="flex items-center gap-2">
                                <span className="flex-1 font-figtree text-xs font-normal uppercase tracking-wide leading-4 text-white truncate">
                                    {name}
                                </span>
                                <MoneywiseMark className="w-8 h-5 text-white flex-shrink-0" />
                            </div>
                            <div className="text-[34px] font-bold leading-8 tracking-tight whitespace-nowrap">
                                K {formatCurrency(balance).replace('K', '')}
                                {wallets.find((w: any) => w.id === key)?.balance_source === 'LENCO_LIVE' && (
                                    <span className="ml-2 align-middle text-[10px] font-bold uppercase tracking-wider text-white/70">Live from Lenco</span>
                                )}
                                {wallets.find((w: any) => w.id === key)?.live_unavailable && (
                                    <span className="ml-2 align-middle text-[10px] font-bold uppercase tracking-wider text-amber-200" title={wallets.find((w: any) => w.id === key)?.live_unavailable}>Books only</span>
                                )}
                            </div>
                            <div className="flex items-end gap-2">
                                <span className="flex-1 font-figtree text-xs font-extrabold uppercase tracking-wide text-white/70 truncate">
                                    {organizationName || 'MoneyWise'}
                                </span>
                                <span className="font-advercase text-sm font-bold text-white/70">Moneywise</span>
                            </div>
                            {slideCount > 1 && (
                                <div className="flex justify-center items-center gap-2.5 pt-1">
                                    {Array.from({ length: slideCount }).map((_, i) => (
                                        <button
                                            key={i}
                                            onClick={(e) => { e.stopPropagation(); scrollToSlide(i); }}
                                            aria-label={`Go to card ${i + 1}`}
                                            className={`w-2 h-2 rounded-full transition-all duration-300 ease-out ${
                                                i === activeSlide ? 'bg-white scale-110' : 'bg-zinc-300/25'
                                            }`}
                                        />
                                    ))}
                                </div>
                            )}
                        </div>
                    );

                    return (
                        <div
                            ref={walletScrollRef}
                            onScroll={handleWalletCarouselScroll}
                            className="flex overflow-x-auto no-scrollbar gap-4 pb-5 px-5 snap-x snap-mandatory scroll-smooth"
                            style={{ overflowAnchor: 'none' }}
                        >
                            {categoryGroup === 'MONEYWISE' ? (
                                <>
                                    {moneywiseCards.map((card) =>
                                        card.kind === 'wallet'
                                            ? renderWalletCard(card.id, card.name, card.balance)
                                            : card.kind === 'lipila'
                                                ? renderWalletCard('LIPILA_WALLET', card.name, card.balance)
                                                : renderWalletCard('MASTERFEES', card.name, card.balance)
                                    )}
                                    {moneywiseCards.length === 0 && isRequestor && renderWalletCard('empty', 'Main Wallet', 0)}
                                    {!isRequestor && (
                                        <div
                                            onClick={() => setIsCreateWalletModalOpen(true)}
                                            className="snap-center shrink-0 w-[calc(100vw-2.5rem)] h-44 flex flex-col justify-center items-center rounded-2xl text-center border-2 border-dashed border-[rgba(116,119,117,0.22)] bg-white hover:border-[#C4C7C5] text-[#80868B] hover:text-[#5F6368] transition-all duration-300 cursor-pointer p-5"
                                        >
                                            <PlusCircle size={28} strokeWidth={2.5} />
                                            <span className="text-xs font-bold uppercase tracking-widest block mt-2">
                                                {wallets.length === 0 ? 'Add Wallet' : 'Add Subwallet'}
                                            </span>
                                        </div>
                                    )}
                                </>
                            ) : (
                                externalAccounts.map((acc) => renderWalletCard(acc.id, acc.name, externalBalances[acc.id] || 0))
                            )}
                        </div>
                    );
                })()}

                {selectedAccountType === 'LIPILA_WALLET' && categoryGroup === 'MONEYWISE' && (
                    <div className="px-5"><LipilaWalletPanel organizationId={organizationId} /></div>
                )}

                {/* Deposit / Transfer / Pay Link action bar */}
                {!isRequestor && (
                    <div className="mx-5 mb-2 bg-white rounded-xl shadow-[0px_4px_4px_0px_rgba(0,0,0,0.10)] outline outline-1 outline-offset-[-1px] outline-zinc-200 px-3 py-4 flex items-center overflow-hidden">
                        <button
                            onClick={() => setIsInflowModalOpen(true)}
                            className="flex-1 flex items-center justify-center gap-2 active:scale-95 transition-transform"
                        >
                            <ArrowDownToLine size={16} className="text-black" strokeWidth={1.5} />
                            <span className="text-sm font-medium text-black leading-5">Deposit</span>
                        </button>
                        <div className="w-px h-5 bg-neutral-300 flex-shrink-0" />
                        <button
                            onClick={() => {
                                if (!mobileCanTransfer) return;
                                if (categoryGroup === 'MONEYWISE') setIsTransferModalOpen(true);
                                else setIsCashTransferModalOpen(true);
                            }}
                            className={`flex-1 flex items-center justify-center gap-1.5 active:scale-95 transition-transform ${mobileCanTransfer ? '' : 'opacity-35'}`}
                        >
                            <ArrowLeftRight size={16} className="text-black" strokeWidth={1.5} />
                            <span className="text-sm font-medium text-black leading-5">Transfer</span>
                        </button>
                        <div className="w-px h-5 bg-neutral-300 flex-shrink-0" />
                        <button
                            onClick={() => {
                                if (!mobileCanPayLink) return;
                                setShareWalletId(selectedWalletId ?? null);
                                setIsShareModalOpen(true);
                            }}
                            className={`flex-1 flex items-center justify-center gap-1.5 active:scale-95 transition-transform ${mobileCanPayLink ? '' : 'opacity-35'}`}
                        >
                            <Link2 size={16} className="text-black" strokeWidth={1.5} />
                            <span className="text-sm font-medium text-black leading-5">Pay Link</span>
                        </button>
                    </div>
                )}
                </AnimatedTabContent>

                {/* Mobile Transactions Header & Control Pill */}
                <div className="px-6 py-4 flex items-center justify-between">
                    {isSearchExpanded ? (
                        <div className="flex items-center gap-3 w-full animate-in fade-in slide-in-from-left-2 duration-200">
                            <button
                                onClick={() => {
                                    setIsSearchExpanded(false);
                                    setSearchQuery('');
                                }}
                                className="p-2 -ml-2 text-[#5F6368] hover:text-[#1F1F1F] transition-colors"
                            >
                                <ChevronRight className="rotate-180" size={20} strokeWidth={2.5} />
                            </button>
                            <div className="relative flex-1">
                                <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#80868B]" strokeWidth={2.5} />
                                <input
                                    autoFocus
                                    type="text"
                                    placeholder="Search transactions..."
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    className="w-full pl-10 pr-4 py-2 bg-[#E9EEF6]/70 border-none rounded-2xl text-[14px] font-medium text-[#1F1F1F] placeholder:text-[#80868B] focus:outline-none focus:ring-2 focus:ring-[#0B57D0]/10 focus:bg-white transition-all"
                                />
                            </div>
                        </div>
                    ) : (
                        <>
                            <h2 className="font-figtree text-xl font-semibold text-neutral-900 leading-5">Transactions</h2>
                            <div className="flex items-center">
                                <button
                                    onClick={() => setIsSearchExpanded(true)}
                                    className="w-10 h-10 flex items-center justify-center text-neutral-700 hover:text-[#1F1F1F] active:scale-90 transition-all rounded-full"
                                    aria-label="Search"
                                >
                                    <Search size={19} strokeWidth={2} />
                                </button>
                                <button
                                    onClick={() => setSortBy(sortBy === 'DATE_DESC' ? 'DATE_ASC' : 'DATE_DESC')}
                                    className={`w-10 h-10 flex items-center justify-center hover:text-[#1F1F1F] active:scale-90 transition-all rounded-full ${
                                        sortBy === 'DATE_ASC' ? 'rotate-180 text-[#0B57D0]' : 'text-neutral-700'
                                    }`}
                                    aria-label="Sort"
                                >
                                    <ArrowDownUp size={17} strokeWidth={2} />
                                </button>
                                <button
                                    onClick={() => setIsFilterMenuOpen(!isFilterMenuOpen)}
                                    className={`w-10 h-10 flex items-center justify-center hover:text-[#1F1F1F] active:scale-90 transition-all rounded-full ${
                                        isFilterMenuOpen || (useDepartments && filterDepartment !== 'ALL') || filterStatus !== 'ALL'
                                            ? 'text-[#0B57D0]'
                                            : 'text-neutral-700'
                                    }`}
                                    aria-label="Filter"
                                >
                                    <ListFilter size={18} strokeWidth={2} />
                                </button>
                            </div>
                        </>
                    )}
                </div>

                {/* Mobile Filter Menu */}
                {isFilterMenuOpen && (
                    <div className="mx-6 mb-5 p-4 bg-white rounded-3xl border border-[rgba(116,119,117,0.14)] shadow-md flex flex-col gap-3.5 animate-in slide-in-from-top-2 duration-200">
                        {useDepartments && uniqueDepartments.length > 0 && (
                        <div className="flex flex-col">
                            <span className="text-[9px] font-black uppercase text-[#80868B] tracking-widest mb-1.5 ml-0.5">Department</span>
                            <select
                                value={filterDepartment}
                                onChange={(e) => setFilterDepartment(e.target.value)}
                                className="bg-[#F8FAFD] border border-[rgba(116,119,117,0.14)] rounded-xl px-3 py-2.5 text-xs font-bold text-[#3C4043] focus:outline-none"
                            >
                                <option value="ALL">All Departments</option>
                                {uniqueDepartments.map(dept => <option key={dept} value={dept}>{dept}</option>)}
                            </select>
                        </div>
                        )}
                        <div className="flex flex-col">
                            <span className="text-[9px] font-black uppercase text-[#80868B] tracking-widest mb-1.5 ml-0.5">Status</span>
                            <select
                                value={filterStatus}
                                onChange={(e) => setFilterStatus(e.target.value)}
                                className="bg-[#F8FAFD] border border-[rgba(116,119,117,0.14)] rounded-xl px-3 py-2.5 text-xs font-bold text-[#3C4043] focus:outline-none"
                            >
                                <option value="ALL">All Statuses</option>
                                {uniqueStatuses.map(stat => <option key={stat} value={stat}>{stat}</option>)}
                            </select>
                        </div>
                        <div className="flex items-center gap-2 py-1 ml-0.5">
                            <label className="flex items-center gap-2 cursor-pointer select-none">
                                <input
                                    type="checkbox"
                                    checked={showPendingIntents}
                                    onChange={(e) => setShowPendingIntents(e.target.checked)}
                                    className="rounded border-[#C4C7C5] text-[#0B57D0] focus:ring-[#0B57D0] w-4 h-4 cursor-pointer"
                                />
                                <span className="text-xs font-bold text-[#5F6368]">Show Pending Checkout Intents</span>
                            </label>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div className="flex flex-col">
                                <span className="text-[9px] font-black uppercase text-[#80868B] tracking-widest mb-1.5 ml-0.5">Start Date</span>
                                <input
                                    type="date"
                                    value={startDate}
                                    onChange={(e) => setStartDate(e.target.value)}
                                    className="bg-[#F8FAFD] border border-[rgba(116,119,117,0.14)] rounded-xl px-3 py-2.5 text-xs font-bold text-[#3C4043] focus:outline-none"
                                />
                            </div>
                            <div className="flex flex-col">
                                <span className="text-[9px] font-black uppercase text-[#80868B] tracking-widest mb-1.5 ml-0.5">End Date</span>
                                <input
                                    type="date"
                                    value={endDate}
                                    onChange={(e) => setEndDate(e.target.value)}
                                    className="bg-[#F8FAFD] border border-[rgba(116,119,117,0.14)] rounded-xl px-3 py-2.5 text-xs font-bold text-[#3C4043] focus:outline-none"
                                />
                            </div>
                        </div>
                        <button
                            onClick={() => { setFilterDepartment('ALL'); setFilterAccount('ALL'); setFilterStatus('ALL'); setSearchQuery(''); }}
                            className="text-[10px] font-black uppercase tracking-widest text-[#0B57D0] text-left mt-1 ml-0.5"
                        >
                            Reset Filters
                        </button>
                    </div>
                )}

                {/* Mobile Transaction List (Grouped by Month) */}
                <div className="flex-1 bg-transparent">
                    {loading && (
                        <div className="flex flex-col items-center justify-center py-24">
                            <div className="w-10 h-10 border-4 border-[#0B57D0]/10 border-t-[#0B57D0] rounded-full animate-spin" />
                            <p className="mt-4 text-[11px] font-black uppercase tracking-[0.2em] text-[#80868B] animate-pulse">Syncing Ledger</p>
                        </div>
                    )}

                    {!loading && groupedEntries.length === 0 && (
                        isInactiveWallet ? (
                            <div className="mx-4 my-10 p-6 bg-gradient-to-r from-[#FEF7E0] to-orange-50 border border-[#FEEFC3]/80 rounded-2xl flex flex-col items-center text-center gap-3 shadow-sm">
                                <div className="w-12 h-12 rounded-2xl bg-[#FBBC04]/10 text-[#E37400] flex items-center justify-center flex-shrink-0">
                                    <AlertCircle className="w-6 h-6" />
                                </div>
                                <div>
                                    <h4 className="text-base font-bold text-[#1F1F1F]">Your Wallet is Inactive</h4>
                                    <p className="text-xs text-[#5F6368] mt-1 max-w-sm">
                                        {hasAvailablePool
                                            ? 'You skipped wallet activation during setup. Activate your wallet now to complete account setup and start receiving payments.'
                                            : 'An account has not been provisioned for your organization yet. Contact our team to have your wallet provisioned.'}
                                    </p>
                                </div>
                                {hasAvailablePool ? (
                                    <button
                                        onClick={() => navigate('/onboarding')}
                                        className="w-full max-w-xs py-3 bg-[#0B57D0] hover:bg-[#0842A0] text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 transition-all shadow-sm active:scale-95 mt-1"
                                    >
                                        <ArrowRight className="w-4 h-4" />
                                        Activate Now
                                    </button>
                                ) : (
                                    <a
                                        href={`mailto:masterfees101@gmail.com?subject=Wallet%20Activation%20Request%20-%20${encodeURIComponent(organizationName || 'My Business')}&body=Hello%20MoneyWise%20Team%2C%0A%0APlease%20activate%20and%20provision%20a%20wallet%20for%20our%20organization%3A%20${encodeURIComponent(organizationName || 'My Business')}.%0A%0AThank%20you!`}
                                        className="w-full max-w-xs py-3 bg-[#0B57D0] hover:bg-[#0842A0] text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 transition-all shadow-sm active:scale-95 mt-1"
                                    >
                                        <Mail className="w-4 h-4" />
                                        Contact Team
                                    </a>
                                )}
                            </div>
                        ) : (
                            <div className="flex flex-col items-center justify-center py-24">
                                <div className="p-5 bg-white rounded-full mb-4 shadow-sm border border-[rgba(116,119,117,0.14)]">
                                    <Receipt className="h-10 w-10 text-[#9AA0A6]" strokeWidth={1.5} />
                                </div>
                                <p className="text-[#1F1F1F] font-bold">No transactions found</p>
                                <p className="text-sm text-[#80868B] mt-1">Try adjusting your date range or filters.</p>
                            </div>
                        )
                    )}

                    {!loading && groupedEntries.map((group) => (
                        <div key={group.month} className="mb-4">
                            {/* Month Group Header */}
                            <div className="pl-10 py-2">
                                <span className="text-base font-semibold text-black leading-5">
                                    {group.month.split(' · ')[1] === String(new Date().getFullYear())
                                        ? group.month.split(' · ')[0]
                                        : group.month}
                                </span>
                            </div>

                            {/* Transaction Rows in Card */}
                            <div className="mx-5 bg-white rounded-[20px] shadow-[0px_4px_4px_0px_rgba(0,0,0,0.10)] outline outline-1 outline-offset-[-1px] outline-gray-200 overflow-hidden">
                                {group.entries.map((entry) => {
                                    const isOutflow = entry.credit > 0;
                                    const amount = isOutflow ? entry.credit : entry.debit;
                                    const refNum = entry.reference_number || entry.requisitions?.reference_number || entry.requisition_id?.slice(0, 8);
                                    const rawDescription = entry.requisitions?.description || entry.description;
                                    const description = rawDescription ? rawDescription.split(' | Ref:')[0] : '';
                                    const isNew = walletSeen.isNew(entryStamp(entry));

                                    return (
                                        <React.Fragment key={entry.id}>
                                            <div
                                                className={`px-5 py-[22px] flex items-start justify-between active:bg-[#F8FAFD] transition-colors ${
                                                    selectedEntry?.id === entry.id ? 'bg-[#F8FAFD]/50' : ''
                                                }`}
                                                onClick={() => {
                                                    if (entry.requisition_id || entry.entry_type === 'DISBURSEMENT' || entry.entry_type === 'EXPENSE' || entry.entry_type === 'INFLOW' || entry.entry_type === 'ADJUSTMENT') {
                                                        setSelectedEntry(entry);
                                                        setPanelSections({ transactionInfo: false, financialSummary: true, lineItems: true, accounting: true });
                                                    }
                                                }}
                                            >
                                                {/* Left Side: Description + Flag + Ref */}
                                                <div className="flex-1 mr-4">
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        <span className={`text-base leading-tight transition-all duration-500 ${isNew ? 'font-bold text-black' : 'font-medium text-black'}`}>
                                                            {description}
                                                        </span>
                                                        {isNew && (
                                                            <span className="px-1.5 py-0.5 bg-[#0B57D0] rounded-full text-[9px] font-bold text-white leading-none tracking-wide">
                                                                NEW
                                                            </span>
                                                        )}
                                                        {(entry.requisition_id || entry.entry_type === 'DISBURSEMENT') && (
                                                            <Flag
                                                                size={14}
                                                                className={`flex-shrink-0 ${getMobileFlagColor(entry)}`}
                                                                strokeWidth={1.5}
                                                            />
                                                        )}
                                                    </div>
                                                    {(() => {
                                                        const status = getResolvedStatus(entry);
                                                        const showStatus = status && status !== 'CLOSED' && status !== 'OPENING';
                                                        if (!showStatus && !refNum) return null;
                                                        return (
                                                            <div className="flex items-center gap-1.5 mt-2">
                                                                {showStatus && (() => {
                                                                    const config = getStatusConfig(status);
                                                                    return (
                                                                        <div className="flex items-center w-fit">
                                                                            {renderMobileStatusIcon(status)}
                                                                            <span className="font-grotesk text-xs font-normal text-neutral-700 ml-1 leading-none">
                                                                                {config.label}
                                                                            </span>
                                                                        </div>
                                                                    );
                                                                })()}
                                                                {showStatus && refNum && (
                                                                    <span className="text-[10px] text-[#9AA0A6] font-bold">•</span>
                                                                )}
                                                                {refNum && (
                                                                    <span className="font-grotesk text-xs font-normal text-neutral-700">
                                                                        {refNum}
                                                                    </span>
                                                                )}
                                                            </div>
                                                        );
                                                    })()}
                                                </div>

                                                {/* Right Side: Amount + Date */}
                                                <div className="flex flex-col items-end">
                                                    <span className="text-base font-medium leading-tight text-black">
                                                        {isOutflow ? '-' : '+'}K{formatCurrency(amount).replace('K', '')}
                                                    </span>
                                                    <span className="font-grotesk text-xs font-normal text-neutral-700 mt-2">
                                                        {formatDateSlash(entry.date)}
                                                    </span>
                                                </div>
                                            </div>
                                            
                                            {/* Detail is now shown in the side panel — no inline accordion */}
                                        </React.Fragment>
                                    );
                                })}
                            </div>
                        </div>
                    ))}
                </div>
            </div>

            {/* ============ DESKTOP LAYOUT ============ */}
            {/* Desktop: sidebar-nav era Wallets page */}
            <div className="hidden md:flex md:flex-col px-4 pb-4 pt-0 md:min-h-[calc(100vh-56px)]">
            {isSendMoneyOpen ? (
                <div className="flex-1 flex flex-col animate-in fade-in slide-in-from-bottom-2 duration-300">
                    <DesktopRequisitionWorkspace onClose={() => setIsSendMoneyOpen(false)} onSuccess={() => { loadData(); }} />
                </div>
            ) : (
            <div className="animate-in fade-in duration-200 flex-1 flex flex-col"><div className="bg-white rounded-[20px] p-3.5 flex flex-col gap-4 md:border md:border-[rgba(116,119,117,0.22)] md:flex-1">

                {/* Row 1: Main Wallets / External Accounts toggle + action bar */}
                <div className="flex items-center justify-between">
                    <TabPillGroup
                        value={categoryGroup}
                        onChange={(v) => handleCategoryChange(v as 'MONEYWISE' | 'EXTERNAL' | 'VIRTUAL')}
                        trackClassName="h-8 p-1 bg-[#F8FAFD] md:bg-[#F8FAFD] rounded-[10px] flex items-center gap-1"
                        indicatorClassName="bg-white rounded-lg shadow-sm"
                        tabs={[
                            {
                                value: 'MONEYWISE',
                                buttonClassName: 'px-3.5 h-6 text-[10px] font-bold',
                                activeButtonClassName: 'text-[#1F1F1F]',
                                label: (
                                    <>
                                        {hasNewMoneywise && <span className="w-1.5 h-1.5 rounded-full bg-[#0B57D0] md:bg-[#0842A0] flex-shrink-0" />}
                                        <span className={categoryGroup === 'MONEYWISE' ? 'text-[#1F1F1F]' : 'text-[#5F6368]'}>Main Wallets</span>
                                    </>
                                ),
                            },
                            {
                                value: 'EXTERNAL',
                                buttonClassName: 'px-3.5 h-6 text-[10px] font-bold',
                                activeButtonClassName: 'text-[#1F1F1F]',
                                label: (
                                    <>
                                        {hasNewExternal && <span className="w-1.5 h-1.5 rounded-full bg-[#0B57D0] md:bg-[#0842A0] flex-shrink-0" />}
                                        <span className={categoryGroup === 'EXTERNAL' ? 'text-[#1F1F1F]' : 'text-[#5F6368]'}>External Accounts</span>
                                    </>
                                ),
                            },
                            {
                                value: 'VIRTUAL',
                                buttonClassName: 'px-3.5 h-6 text-[10px] font-bold',
                                activeButtonClassName: 'text-[#1F1F1F]',
                                label: <span className="text-[#5F6368]">Virtual Card</span>,
                            },
                        ]}
                    />

                    {!isRequestor && (
                        <div className="h-8 px-1 bg-white rounded-lg shadow-[0px_2px_8px_0px_rgba(17,24,39,0.08)] outline outline-[0.5px] outline-offset-[-0.5px] outline-[#E9EEF6] flex items-center font-bold">
                            {categoryGroup === 'MONEYWISE' ? (
                                <>
                                    <ToolbarAction icon={ArrowDownToLine} label="Deposit" onClick={() => setIsInflowModalOpen(true)} />
                                    <div className="w-[1px] h-4 bg-[#E9EEF6]" />
                                    <ToolbarAction icon={Send} label="Send Money" onClick={() => setIsSendMoneyOpen(true)} />
                                    <div className="w-[1px] h-4 bg-[#E9EEF6]" />
                                    <ToolbarAction
                                        icon={ArrowLeftRight}
                                        label="Transfer"
                                        disabled={!mobileCanTransfer}
                                        onClick={() => {
                                            if (!mobileCanTransfer) return;
                                            setIsTransferModalOpen(true);
                                        }}
                                    />
                                    <div className="w-[1px] h-4 bg-[#E9EEF6]" />
                                    <ToolbarAction
                                        icon={Link2}
                                        label="Pay Link"
                                        disabled={!mobileCanPayLink}
                                        onClick={() => {
                                            if (!mobileCanPayLink) return;
                                            setShareWalletId(selectedWalletId ?? null);
                                            setIsShareModalOpen(true);
                                        }}
                                    />
                                </>
                            ) : (
                                <>
                                    <ToolbarAction icon={PlusCircle} label="Add Wallet" onClick={() => setIsCreateExtWalletOpen(true)} />
                                    <div className="w-[1px] h-4 bg-[#E9EEF6]" />
                                    <ToolbarAction
                                        icon={Upload}
                                        label="Start Bank Reconciliation"
                                        disabled={!selectedWalletId || selectedWalletId === 'CASH'}
                                        onClick={() => setIsImportStatementOpen(true)}
                                    />
                                 </>
                            )}
                        </div>
                    )}
                </div>

                {/* Wallet cards — horizontally scrollable, no more wrap-to-new-row */}
                <div className="flex items-center gap-4 overflow-x-auto no-scrollbar p-2 -m-2">
                    {categoryGroup === 'MONEYWISE' ? (
                        <>
                            {moneywiseCards.map((card) => card.kind === 'wallet' ? (
                                <DesktopWalletCard
                                    key={card.id}
                                    label={`${card.name}${card.is_main ? ' (Main)' : ''}${card.live ? ' · Live' : card.liveUnavailable ? ' · Books only' : ''}`}
                                    amount={`K ${formatCurrency(card.balance).replace('K', '')}`}
                                    orgName={organizationName || 'MoneyWise'}
                                    isActive={selectedAccountType === 'MONEYWISE_WALLET' && selectedWalletId === card.id}
                                    onClick={() => { setSelectedAccountType('MONEYWISE_WALLET'); setSelectedWalletId(card.id); }}
                                />
                            ) : card.kind === 'lipila' ? (
                                <DesktopWalletCard
                                    key="LIPILA_WALLET"
                                    label={card.name}
                                    amount={`K ${formatCurrency(card.balance).replace('K', '')}`}
                                    orgName={organizationName || 'MoneyWise'}
                                    isActive={selectedAccountType === 'LIPILA_WALLET'}
                                    onClick={() => setSelectedAccountType('LIPILA_WALLET')}
                                />
                            ) : (
                                <DesktopWalletCard
                                    key="MASTERFEES"
                                    label={card.name}
                                    amount={`K ${formatCurrency(card.balance).replace('K', '')}`}
                                    orgName={organizationName || 'MoneyWise'}
                                    isActive={selectedAccountType === 'MASTERFEES'}
                                    onClick={() => setSelectedAccountType('MASTERFEES')}
                                />
                            ))}
                        </>
                    ) : (
                        externalAccounts.map((acc) => (
                            <DesktopWalletCard
                                key={acc.id}
                                label={acc.name}
                                amount={`K ${formatCurrency(externalBalances[acc.id] || 0).replace('K', '')}`}
                                orgName={organizationName || 'MoneyWise'}
                                isActive={selectedAccountType === acc.id}
                                onClick={() => setSelectedAccountType(acc.id as any)}
                            />
                        ))
                    )}
                </div>

                {selectedAccountType === 'LIPILA_WALLET' && categoryGroup === 'MONEYWISE' && <LipilaWalletPanel organizationId={organizationId} />}

                {/* Transactions header */}
                <div className="flex items-center justify-between pt-2 flex-wrap gap-3">
                    <span className="text-xl font-semibold text-[#1F1F1F]">Transactions</span>
                    <div className="flex items-center gap-3 flex-wrap">
                        {isDesktopSearchOpen ? (
                            <div className="relative">
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9AA0A6]" size={14} />
                                <input
                                    autoFocus
                                    type="text"
                                    placeholder="Search..."
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    onBlur={() => { if (!searchQuery) setIsDesktopSearchOpen(false); }}
                                    className="w-48 pl-8 pr-3 py-2 bg-white border border-[rgba(116,119,117,0.22)] rounded-lg text-xs font-medium text-[#1F1F1F] placeholder:text-[#9AA0A6] focus:ring-2 focus:ring-[#0B57D0]/10 transition-all"
                                />
                            </div>
                        ) : (
                            <button
                                onClick={() => setIsDesktopSearchOpen(true)}
                                className={`p-2 rounded-lg border border-[rgba(116,119,117,0.22)] transition-all ${searchQuery ? 'text-[#0B57D0] bg-[#E9EEF6] border-[#0B57D0]/20' : 'text-[#80868B] hover:text-[#5F6368] hover:bg-[#F8FAFD]'}`}
                                title="Search"
                            >
                                <Search size={14} />
                            </button>
                        )}
                        <button
                            onClick={() => setSortBy(sortBy === 'DATE_DESC' ? 'DATE_ASC' : 'DATE_DESC')}
                            className={`p-2 rounded-lg border border-[rgba(116,119,117,0.22)] transition-all ${sortBy === 'DATE_ASC' ? 'text-[#0B57D0] bg-[#E9EEF6] border-[#0B57D0]/20' : 'text-[#80868B] hover:text-[#5F6368] hover:bg-[#F8FAFD]'}`}
                            title="Sort by date"
                        >
                            <ArrowDownUp size={14} />
                        </button>
                        <button
                            onClick={() => setIsFilterMenuOpen(!isFilterMenuOpen)}
                            className={`p-2 rounded-lg border border-[rgba(116,119,117,0.22)] transition-all ${isFilterMenuOpen || (useDepartments && filterDepartment !== 'ALL') || filterAccount !== 'ALL' || filterStatus !== 'ALL' || startDate || endDate ? 'text-[#0B57D0] bg-[#E9EEF6] border-[#0B57D0]/20' : 'text-[#80868B] hover:text-[#5F6368] hover:bg-[#F8FAFD]'}`}
                            title="Filters"
                        >
                            <ListFilter size={14} />
                        </button>
                        <button
                            onClick={() => setIsExportModalOpen(true)}
                            className="p-2 rounded-lg border border-[rgba(116,119,117,0.22)] text-[#80868B] hover:text-[#0B57D0] hover:bg-[#F8FAFD] transition-all"
                            title="Export ledger"
                        >
                            <Download size={14} />
                        </button>
                        {selectedAccountType === 'MONEYWISE_WALLET' && (
                            <>
                                <button
                                    onClick={handleCycle}
                                    disabled={isCycling}
                                    className="p-2 rounded-lg border border-[rgba(116,119,117,0.22)] text-[#80868B] hover:text-[#0B57D0] hover:bg-[#F8FAFD] transition-all disabled:opacity-60"
                                    title="Cycle — sync with Lenco now"
                                >
                                    <RefreshCw size={14} className={isCycling ? 'animate-spin text-[#0B57D0]' : ''} />
                                </button>
                                {cycleMessage && (
                                    <span className="text-[10px] font-semibold text-[#5F6368] whitespace-nowrap">{cycleMessage}</span>
                                )}
                            </>
                        )}
                        {selectedAccountType !== 'MONEYWISE_WALLET' && selectedAccountType !== 'LIPILA_WALLET' && (
                            <button
                                onClick={() => setIsCloseModalOpen(true)}
                                className="p-2 rounded-lg border border-[rgba(116,119,117,0.22)] text-[#80868B] hover:text-[#0B57D0] hover:bg-[#F8FAFD] transition-all"
                                title="Close balance"
                            >
                                <Lock size={14} />
                            </button>
                        )}
                        {unclassifiedCount > 0 && (
                            <button
                                onClick={handleBulkClassify}
                                disabled={isClassifying}
                                className="flex items-center gap-1.5 px-3 py-2 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all disabled:opacity-50"
                            >
                                <Sparkles size={12} className={isClassifying ? 'animate-spin' : ''} />
                                {isClassifying ? 'Classifying...' : `Classify AI (${unclassifiedCount})`}
                            </button>
                        )}
                        {categoryGroup === 'MONEYWISE' && !isRequestor && (
                            <button
                                onClick={() => setIsCreateWalletModalOpen(true)}
                                className="h-8 px-4 bg-[#0B57D0] md:bg-[#0842A0] rounded-lg flex items-center gap-2 hover:opacity-90 transition-opacity"
                            >
                                <span className="text-white text-xs font-bold">New Wallet</span>
                            </button>
                        )}
                    </div>
                </div>

                {/* Filter panel */}
                {isFilterMenuOpen && (
                    <div className="flex flex-wrap items-end gap-4 p-4 bg-[#F8FAFD] rounded-2xl animate-in slide-in-from-top-2 duration-200">
                        {useDepartments && uniqueDepartments.length > 0 && (
                        <div className="flex flex-col">
                            <span className="text-[9px] font-black uppercase text-[#80868B] tracking-widest mb-1.5 ml-1">Department</span>
                            <select
                                value={filterDepartment}
                                onChange={(e) => setFilterDepartment(e.target.value)}
                                className="bg-white border border-[rgba(116,119,117,0.22)] rounded-xl px-3 py-2 text-xs font-bold text-[#3C4043] focus:outline-none min-w-[150px]"
                            >
                                <option value="ALL">All Departments</option>
                                {uniqueDepartments.map(dept => <option key={dept} value={dept}>{dept}</option>)}
                            </select>
                        </div>
                        )}
                        <div className="flex flex-col">
                            <span className="text-[9px] font-black uppercase text-[#80868B] tracking-widest mb-1.5 ml-1">Category Account</span>
                            <select
                                value={filterAccount}
                                onChange={(e) => setFilterAccount(e.target.value)}
                                className="bg-white border border-[rgba(116,119,117,0.22)] rounded-xl px-3 py-2 text-xs font-bold text-[#3C4043] focus:outline-none min-w-[150px]"
                            >
                                <option value="ALL">All Accounts</option>
                                {uniqueAccounts.map(acc => <option key={acc} value={acc}>{acc}</option>)}
                            </select>
                        </div>
                        <div className="flex flex-col">
                            <span className="text-[9px] font-black uppercase text-[#80868B] tracking-widest mb-1.5 ml-1">Status</span>
                            <select
                                value={filterStatus}
                                onChange={(e) => setFilterStatus(e.target.value)}
                                className="bg-white border border-[rgba(116,119,117,0.22)] rounded-xl px-3 py-2 text-xs font-bold text-[#3C4043] focus:outline-none min-w-[150px]"
                            >
                                <option value="ALL">All Statuses</option>
                                {uniqueStatuses.map(stat => <option key={stat} value={stat}>{stat}</option>)}
                            </select>
                        </div>
                        <div className="flex flex-col">
                            <span className="text-[9px] font-black uppercase text-[#80868B] tracking-widest mb-1.5 ml-1">From</span>
                            <input
                                type="date"
                                value={startDate}
                                onChange={(e) => setStartDate(e.target.value)}
                                className="bg-white border border-[rgba(116,119,117,0.22)] rounded-xl px-3 py-2 text-xs font-bold text-[#3C4043] focus:outline-none"
                            />
                        </div>
                        <div className="flex flex-col">
                            <span className="text-[9px] font-black uppercase text-[#80868B] tracking-widest mb-1.5 ml-1">To</span>
                            <input
                                type="date"
                                value={endDate}
                                onChange={(e) => setEndDate(e.target.value)}
                                className="bg-white border border-[rgba(116,119,117,0.22)] rounded-xl px-3 py-2 text-xs font-bold text-[#3C4043] focus:outline-none"
                            />
                        </div>
                        <label className="flex items-center gap-2 cursor-pointer select-none pb-2.5">
                            <input
                                type="checkbox"
                                checked={showPendingIntents}
                                onChange={(e) => setShowPendingIntents(e.target.checked)}
                                className="rounded border-[#C4C7C5] text-[#0B57D0] focus:ring-[#0B57D0] w-4 h-4 cursor-pointer"
                            />
                            <span className="text-xs font-bold text-[#5F6368]">Show Pending Checkout Intents</span>
                        </label>
                        <button
                            onClick={() => { setFilterDepartment('ALL'); setFilterAccount('ALL'); setFilterStatus('ALL'); setSearchQuery(''); setStartDate(''); setEndDate(''); }}
                            className="pb-2.5 px-2 text-[10px] font-black uppercase tracking-widest text-[#0B57D0] hover:opacity-70 transition-opacity"
                        >
                            Reset
                        </button>
                    </div>
                )}

                {/* Transactions table */}
                <AnimatedTabContent tabKey={tableViewKey} index={tableSlideIndex} className="flex-1 flex flex-col min-h-[200px]">
                <div className={`flex-1 rounded-xl border border-gray-200 overflow-hidden overflow-x-auto transition-opacity duration-150 ${overviewIsPlaceholder ? 'opacity-60' : ''}`}>
                    <table className="w-full h-full text-left [&_tr>:first-child]:pl-[26px] [&_tr>:last-child]:pr-[26px]">
                        <thead>
                            <tr className="border-b border-gray-100">
                                <th className="py-2.5 px-3 w-9"></th>
                                <th className="py-2.5 px-3 text-xs font-semibold text-[#1F1F1F]">Date</th>
                                <th className="py-2.5 px-3 text-xs font-semibold text-[#1F1F1F]">Description</th>
                                <th className="py-2.5 px-3 text-xs font-semibold text-[#1F1F1F] text-center">Inflows (K)</th>
                                <th className="py-2.5 px-3 text-xs font-semibold text-[#1F1F1F] text-center">Outflows (K)</th>
                                <th className="py-2.5 px-3 text-xs font-semibold text-[#1F1F1F] text-center">Balance</th>
                                <th className="py-2.5 px-3 w-8"></th>
                            </tr>
                        </thead>
                        <tbody>
                            {groupedEntries.length === 0 ? (
                                <tr>
                                    <td colSpan={7} className="py-20 text-center">
                                        {isInactiveWallet ? (
                                            <div className="flex flex-col items-center justify-center max-w-md mx-auto p-6 bg-gradient-to-r from-[#FEF7E0] to-orange-50 border border-[#FEEFC3]/80 rounded-2xl shadow-sm">
                                                <div className="w-12 h-12 rounded-2xl bg-[#FBBC04]/10 text-[#E37400] flex items-center justify-center mb-3">
                                                    <AlertCircle className="w-6 h-6" />
                                                </div>
                                                <h4 className="text-base font-bold text-[#1F1F1F]">Your Wallet is Inactive</h4>
                                                <p className="text-xs text-[#5F6368] mt-1 mb-4">
                                                    {hasAvailablePool
                                                        ? 'You skipped wallet activation during setup. Activate your wallet now to complete account setup and start receiving payments.'
                                                        : 'An account has not been provisioned for your organization yet. Contact our team to have your wallet provisioned and activated.'}
                                                </p>
                                                {hasAvailablePool ? (
                                                    <button
                                                        onClick={() => navigate('/onboarding')}
                                                        className="px-5 py-2.5 bg-[#0B57D0] hover:bg-[#0842A0] text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 transition-all shadow-sm active:scale-95"
                                                    >
                                                        <ArrowRight className="w-4 h-4" />
                                                        Activate Now
                                                    </button>
                                                ) : (
                                                    <a
                                                        href={`mailto:masterfees101@gmail.com?subject=Wallet%20Activation%20Request%20-%20${encodeURIComponent(organizationName || 'My Business')}&body=Hello%20MoneyWise%20Team%2C%0A%0APlease%20activate%20and%20provision%20a%20wallet%20for%20our%20organization%3A%20${encodeURIComponent(organizationName || 'My Business')}.%0A%0AThank%20you!`}
                                                        className="px-5 py-2.5 bg-[#0B57D0] hover:bg-[#0842A0] text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 transition-all shadow-sm active:scale-95"
                                                    >
                                                        <Mail className="w-4 h-4" />
                                                        Contact Team
                                                    </a>
                                                )}
                                            </div>
                                        ) : (
                                            <div className="flex flex-col items-center justify-center">
                                                <div className="h-20 w-20 bg-[#F8FAFD] rounded-full flex items-center justify-center text-[#9AA0A6] mb-6 border border-[rgba(116,119,117,0.22)]">
                                                    <Receipt size={32} strokeWidth={1.5} />
                                                </div>
                                                <p className="text-[#1F1F1F] font-bold">No transactions found</p>
                                                <p className="text-sm text-[#80868B] mt-1">Try adjusting your filters or search query.</p>
                                            </div>
                                        )}
                                    </td>
                                </tr>
                            ) : (
                                groupedEntries.map((group) => (
                                    <React.Fragment key={group.month}>
                                        {group.entries.map((entry) => (
                                            <React.Fragment key={entry.id}>
                                                <tr
                                                    className={`group cursor-pointer transition-colors bg-[linear-gradient(#f3f4f6,#f3f4f6)] bg-no-repeat bg-[position:14px_100%] bg-[size:calc(100%-28px)_1px] ${selectedEntry?.id === entry.id ? 'bg-[#F8FAFD]' : 'hover:bg-[#F8FAFD]/70'}`}
                                                    onClick={() => { setSelectedEntry(entry); setPanelSections({ transactionInfo: false, financialSummary: true, lineItems: true, accounting: true }); }}
                                                >
                                                    <td className="py-3.5 px-3" onClick={(e) => e.stopPropagation()}>
                                                        <input
                                                            type="checkbox"
                                                            checked={selectedTxnIds.has(entry.id)}
                                                            onChange={() => setSelectedTxnIds(prev => {
                                                                const next = new Set(prev);
                                                                if (next.has(entry.id)) next.delete(entry.id); else next.add(entry.id);
                                                                return next;
                                                            })}
                                                            className="w-3.5 h-3.5 appearance-none bg-white rounded shadow-[inset_0px_2px_4px_0px_rgba(0,0,0,0.05)] border-[0.50px] border-indigo-300 checked:bg-[#0B57D0] checked:border-[#0B57D0] cursor-pointer"
                                                        />
                                                    </td>
                                                    <td className="py-3.5 px-3">
                                                        <span className="text-xs font-normal text-[#5F6368] whitespace-nowrap">
                                                            {new Date(entry.date).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' })}
                                                        </span>
                                                    </td>
                                                    <td className="py-3.5 px-3 max-w-[320px]">
                                                        <div className="text-xs font-medium text-[#1F1F1F] truncate">
                                                            {entry.requisitions?.description || entry.description}
                                                        </div>
                                                        <div className="flex items-center gap-3 mt-1">
                                                            {getEntryStatus(entry)}
                                                            {(entry.reference_number || entry.requisitions?.reference_number || entry.requisition_id) && (
                                                                <span className="text-[10px] font-normal text-[#5F6368]">
                                                                    #{entry.reference_number || entry.requisitions?.reference_number || entry.requisition_id?.slice(0, 8)}
                                                                </span>
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td className="py-3.5 px-3 text-center">
                                                        {entry.debit > 0 ? (
                                                            <span className="text-xs font-normal text-[#1F1F1F]">{formatCurrency(entry.debit).replace('K', '')}</span>
                                                        ) : <span className="text-gray-200">-</span>}
                                                    </td>
                                                    <td className="py-3.5 px-3 text-center">
                                                        {entry.credit > 0 ? (
                                                            <span className="text-xs font-normal text-[#1F1F1F]">{formatCurrency(entry.credit).replace('K', '')}</span>
                                                        ) : <span className="text-gray-200">-</span>}
                                                    </td>
                                                    <td className="py-3.5 px-3 text-center">
                                                        <span className="text-xs font-normal text-[#5F6368]">{formatCurrency(entry.balance_after).replace('K', '')}</span>
                                                    </td>
                                                    <td className="py-3.5 px-3 text-center">
                                                        {(entry.requisition_id || entry.entry_type === 'DISBURSEMENT' || entry.entry_type === 'EXPENSE' || entry.entry_type === 'INFLOW' || entry.entry_type === 'ADJUSTMENT') && (
                                                            <ChevronRight size={14} className={`text-[#9AA0A6] group-hover:text-[#80868B] transition-transform ${selectedEntry?.id === entry.id ? 'text-[#0B57D0]' : ''}`} strokeWidth={2.5} />
                                                        )}
                                                    </td>
                                                </tr>
                                                {/* Detail is now shown in the side panel — no inline accordion */}
                                            </React.Fragment>
                                        ))}
                                    </React.Fragment>
                                ))
                            )}
                            {/* Filler row: soaks up leftover height so the table frame always reaches the bottom of the card */}
                            <tr aria-hidden><td colSpan={7} className="p-0" /></tr>
                        </tbody>
                    </table>
                </div>
                </AnimatedTabContent>
            </div>
            </div>
            )}
            </div>

            {/* Classification Results Modal */}
            {isResultsModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
                    <div className="bg-white rounded-[32px] shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden border border-[rgba(116,119,117,0.14)]">
                        <div className="p-8 border-b border-[rgba(116,119,117,0.10)] flex justify-between items-center bg-white">
                            <div>
                                <h3 className="text-xl font-black text-[#1F1F1F] flex items-center tracking-tight">
                                    <div className="p-2 bg-[#FEF7E0] rounded-xl mr-3" />
                                    Classification Results
                                </h3>
                            </div>
                            <button
                                onClick={() => setIsResultsModalOpen(false)}
                                className="p-3 hover:bg-[#F8FAFD] rounded-2xl text-[#80868B] hover:text-[#1F1F1F] transition-all border border-transparent hover:border-[rgba(116,119,117,0.14)]"
                            >
                                <X size={20} strokeWidth={2.5} />
                            </button>
                        </div>

                        <div className="flex-1 overflow-y-auto p-8 space-y-6 bg-[#F8FAFD]/30">
                            {classificationResults.map((result: any, index: number) => (
                                <div key={index} className="bg-white rounded-[24px] p-6 border border-[rgba(116,119,117,0.14)] shadow-sm transition-all hover:shadow-md hover:border-[rgba(116,119,117,0.22)]">
                                    <div className="flex justify-between items-start mb-4">
                                        <div className="font-bold text-[#1F1F1F] text-[15px]">{result.description}</div>
                                        <div className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                                            result.method === 'RULE' ? 'bg-[#E8F0FE] text-[#0B57D0]' : 'bg-purple-50 text-purple-600'
                                        }`}>
                                            {result.method === 'RULE' ? 'Rule Match' : 'AI Analysis'}
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>

                        <div className="p-8 border-t border-[rgba(116,119,117,0.10)] bg-white flex justify-end">
                            <button
                                onClick={() => setIsResultsModalOpen(false)}
                                className="bg-[#0B57D0] hover:bg-[#0842A0] text-white px-8 py-3 rounded-2xl font-black text-xs uppercase tracking-[0.2em] transition-all shadow-lg shadow-none"
                            >
                                Done
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Review Posting Modal */}
            {postingReview && (
                <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-[rgba(32,33,36,0.4)] backdrop-blur-md animate-in fade-in duration-200">
                    <div className="bg-white rounded-[40px] shadow-2xl w-full max-w-2xl overflow-hidden border border-white/20 animate-in zoom-in-95 duration-300">
                        <div className="p-10 border-b border-[rgba(116,119,117,0.10)]">
                            <div className="flex justify-between items-start">
                                <div>
                                    <h3 className="text-2xl font-black text-[#1F1F1F] tracking-tight mb-2">Review QuickBooks Posting</h3>
                                    <p className="text-[#5F6368] text-sm font-medium">Verify the double-entry accounting treatment before syncing.</p>
                                </div>
                                <button
                                    onClick={() => setPostingReview(null)}
                                    className="p-3 hover:bg-[#F8FAFD] rounded-2xl text-[#80868B] hover:text-[#1F1F1F] transition-all"
                                >
                                    <X size={24} strokeWidth={2.5} />
                                </button>
                            </div>
                        </div>

                        <div className="p-10 bg-[#F8FAFD]/30 overflow-y-auto max-h-[50vh]">
                            <div className="bg-white rounded-[32px] border border-slate-100 shadow-sm overflow-hidden">
                                <table className="w-full border-collapse">
                                    <thead className="sticky top-0 z-10 bg-[#F8FAFD]">
                                        <tr className="bg-[#F8FAFD]/50">
                                            <th className="text-left py-5 px-6 text-[10px] font-black text-[#80868B] uppercase tracking-[0.2em]">Account & Description</th>
                                            <th className="text-right py-5 px-6 text-[10px] font-black text-[#80868B] uppercase tracking-[0.2em] w-32">Debit</th>
                                            <th className="text-right py-5 px-6 text-[10px] font-black text-[#80868B] uppercase tracking-[0.2em] w-32">Credit</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-50">
                                        {postingReview.type === 'REQUISITION' ? (
                                            <>
                                                {/* Expense Side */}
                                                {(postingReview.data.line_items || []).map((item: any, i: number) => (
                                                    <tr key={i}>
                                                        <td className="py-5 px-6">
                                                            <div className="font-bold text-[#1F1F1F] text-sm">{accounts.find(a => a.id === item.account_id)?.name || 'Uncategorized'}</div>
                                                            <div className="text-[11px] text-[#80868B] font-medium">{item.description}</div>
                                                        </td>
                                                        <td className="py-5 px-6 text-right font-bold text-[#1F1F1F]">{formatCurrency(item.actual_amount ?? item.estimated_amount ?? 0).replace('K', '')}</td>
                                                        <td className="py-5 px-6 text-right text-[#DADCE0]">-</td>
                                                    </tr>
                                                ))}
                                                {/* Payment Side */}
                                                <tr>
                                                    <td className="py-5 px-6 pl-10">
                                                        <div className="font-bold text-[#1F1F1F] text-sm">MoneyWise Wallet / Cash</div>
                                                        <div className="text-[11px] text-[#80868B] font-medium">Payment for {postingReview.data.reference_number}</div>
                                                    </td>
                                                    <td className="py-5 px-6 text-right text-[#DADCE0]">-</td>
                                                    <td className="py-5 px-6 text-right font-bold text-rose-600">{formatCurrency(postingReview.entry?.credit || 0).replace('K', '')}</td>
                                                </tr>
                                            </>
                                        ) : (
                                            <>
                                                {/* Directional Logic: If it has a debit, it's an Inflow (Debit Wallet). 
                                                    If it has a credit, it's a Charge/Expense (Credit Wallet). */}
                                                {Number(postingReview.entry?.debit || 0) > 0 ? (
                                                    <>
                                                        {/* Regular Inflow: Debit Wallet, Credit Income Account */}
                                                        <tr>
                                                            <td className="py-5 px-6">
                                                                <div className="font-bold text-[#1F1F1F] text-sm">MoneyWise Wallet</div>
                                                                <div className="text-[11px] text-[#80868B] font-medium">Inflow receipt</div>
                                                            </td>
                                                            <td className="py-5 px-6 text-right font-bold text-[#1E8E3E]">{formatCurrency(postingReview.entry?.debit || 0).replace('K', '')}</td>
                                                            <td className="py-5 px-6 text-right text-[#DADCE0]">-</td>
                                                        </tr>
                                                        <tr>
                                                            <td className="py-5 px-6 pl-10">
                                                                <div className="font-bold text-[#1F1F1F] text-sm">{accounts.find(a => a.id === postingReview.entry?.account_id)?.name || 'Uncategorized'}</div>
                                                                <div className="text-[11px] text-[#80868B] font-medium">{postingReview.entry?.description}</div>
                                                            </td>
                                                            <td className="py-5 px-6 text-right text-[#DADCE0]">-</td>
                                                            <td className="py-5 px-6 text-right font-bold text-[#1F1F1F]">{formatCurrency(postingReview.entry?.debit || 0).replace('K', '')}</td>
                                                        </tr>
                                                    </>
                                                ) : (
                                                    <>
                                                        {/* Transaction Charge: Debit Expense Account, Credit Wallet */}
                                                        <tr>
                                                            <td className="py-5 px-6">
                                                                <div className="font-bold text-[#1F1F1F] text-sm">{accounts.find(a => a.id === postingReview.entry?.account_id)?.name || 'Uncategorized'}</div>
                                                                <div className="text-[11px] text-[#80868B] font-medium">{postingReview.entry?.description}</div>
                                                            </td>
                                                            <td className="py-5 px-6 text-right font-bold text-[#1F1F1F]">{formatCurrency(postingReview.entry?.credit || 0).replace('K', '')}</td>
                                                            <td className="py-5 px-6 text-right text-[#DADCE0]">-</td>
                                                        </tr>
                                                        <tr>
                                                            <td className="py-5 px-6 pl-10">
                                                                <div className="font-bold text-[#1F1F1F] text-sm">MoneyWise Wallet</div>
                                                                <div className="text-[11px] text-[#80868B] font-medium">Service / Transaction Fee</div>
                                                            </td>
                                                            <td className="py-5 px-6 text-right text-[#DADCE0]">-</td>
                                                            <td className="py-5 px-6 text-right font-bold text-rose-600">{formatCurrency(postingReview.entry?.credit || 0).replace('K', '')}</td>
                                                        </tr>
                                                    </>
                                                )}
                                            </>
                                        )}
                                    </tbody>
                                    <tfoot className="sticky bottom-0 z-10">
                                        <tr className="bg-slate-900 text-white">
                                            <td className="py-6 px-6 font-black text-xs uppercase tracking-widest">Total Balance</td>
                                            <td className="py-6 px-6 text-right font-black text-sm">
                                                {formatCurrency(postingReview.type === 'REQUISITION' 
                                                    ? (postingReview.data.line_items || []).reduce((acc: number, item: any) => acc + Number(item.actual_amount ?? item.estimated_amount ?? 0), 0)
                                                    : (Number(postingReview.entry?.debit || 0) > 0 ? (postingReview.entry?.debit || 0) : (postingReview.entry?.credit || 0))).replace('K', '')}
                                            </td>
                                            <td className="py-6 px-6 text-right font-black text-sm">
                                                {formatCurrency(postingReview.type === 'REQUISITION' 
                                                    ? (postingReview.entry?.credit || 0)
                                                    : (Number(postingReview.entry?.debit || 0) > 0 ? (postingReview.entry?.debit || 0) : (postingReview.entry?.credit || 0))).replace('K', '')}
                                            </td>
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>
                        </div>

                        <div className="p-10 flex justify-end gap-4 bg-white">
                            <button
                                onClick={() => setPostingReview(null)}
                                className="px-8 py-4 rounded-2xl font-bold text-[#5F6368] hover:bg-[#F8FAFD] transition-all text-xs uppercase tracking-widest"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={() => postingReview.type === 'REQUISITION' ? confirmPostRequisition(postingReview.data) : confirmPostLedger(postingReview.entry!)}
                                disabled={isPosting}
                                className="bg-[#0B57D0] md:bg-[#0842A0] hover:bg-[#0842A0] text-white px-10 py-4 rounded-2xl font-black text-xs uppercase tracking-[0.2em] transition-all shadow-xl shadow-blue-200 flex items-center disabled:opacity-50 disabled:shadow-none"
                            >
                                {isPosting ? (
                                    <>
                                        <Loader2 className="animate-spin mr-3" size={18} />
                                        Posting...
                                    </>
                                ) : (
                                    <>
                                        <Check className="mr-3" size={18} strokeWidth={3} />
                                        Confirm & Post
                                    </>
                                )}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Post Success Overlay */}
            {postSuccess && (
                <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-emerald-950/40 backdrop-blur-sm animate-in fade-in duration-500">
                    <div className="bg-white rounded-[48px] shadow-2xl p-12 text-center max-w-md border border-[#CEEAD6] animate-in zoom-in-95 duration-500">
                        <div className="w-24 h-24 bg-[#34A853] rounded-[32px] flex items-center justify-center mx-auto mb-8 shadow-lg shadow-emerald-200">
                            <Check size={48} className="text-white" strokeWidth={3} />
                        </div>
                        <h3 className="text-3xl font-black text-[#1F1F1F] mb-4 tracking-tight">Successfully Posted!</h3>
                        <p className="text-[#5F6368] font-medium mb-10">
                            The {postSuccess.type} has been successfully synchronized with QuickBooks Online.
                        </p>
                        <div className="bg-[#F8FAFD] rounded-3xl p-6 mb-10 flex items-center justify-between border border-slate-100">
                            <div className="text-left">
                                <div className="text-[10px] font-black text-[#80868B] uppercase tracking-widest mb-1">QuickBooks ID</div>
                                <div className="text-sm font-bold text-[#1F1F1F]">{postSuccess.qbId}</div>
                            </div>
                            <div className="px-3 py-1 bg-[#CEEAD6] text-[#137333] rounded-lg text-[10px] font-black uppercase tracking-widest">
                                Validated
                            </div>
                        </div>
                        <button
                            onClick={() => setPostSuccess(null)}
                            className="w-full bg-[#0B57D0] hover:bg-[#0842A0] text-white py-5 rounded-[24px] font-black text-xs uppercase tracking-[0.2em] transition-all shadow-xl shadow-none"
                        >
                            Back to Ledger
                        </button>
                    </div>
                </div>
            )}

            {/* Shared Modals (both layouts) */}
            <CloseBalanceModal
                isOpen={isCloseModalOpen}
                onClose={() => setIsCloseModalOpen(false)}
                onSuccess={() => {
                    const nextDay = new Date(endDate);
                    nextDay.setDate(nextDay.getDate() + 1);
                    setEndDate(nextDay.toISOString().split('T')[0]);
                    loadData();
                }}
                currentSystemBalance={balance}
                accountType={selectedAccountType}
                walletId={selectedAccountType === 'MONEYWISE_WALLET' ? selectedWalletId : undefined}
            />
            <CashInflowModal
                isOpen={isInflowModalOpen}
                onClose={() => setIsInflowModalOpen(false)}
                onSuccess={loadData}
                initialInflowType={selectedAccountType === 'MONEYWISE_WALLET' ? 'WALLET' : 'CASH'}
                isReadOnlyType={selectedAccountType === 'MONEYWISE_WALLET'}
                walletId={selectedAccountType === 'MONEYWISE_WALLET' ? selectedWalletId : undefined}
                walletName={selectedAccountType === 'MONEYWISE_WALLET' ? wallets.find((w: any) => w.id === selectedWalletId)?.name : undefined}
            />

            <RequisitionModal 
                isOpen={isRequisitionModalOpen}
                requisition={selectedRequisition}
                onClose={() => {
                    setIsRequisitionModalOpen(false);
                    setSelectedRequisition(null);
                }}
                onStatusChange={handleStatusChange}
            />

            {debtTagging && <DebtTagModal entry={debtTagging.entry} tag={debtTagging.tag} onClose={() => setDebtTagging(null)} onDone={() => { loadData(); }} />}

            <ApplyPaymentModal
                isOpen={!!applyPayment}
                entry={applyPayment?.entry ?? null}
                receivableAccountId={applyPayment?.accountId ?? null}
                onClose={() => setApplyPayment(null)}
                onDone={() => { loadData(); }}
            />

            <ExportLedgerModal
                isOpen={isExportModalOpen}
                onClose={() => setIsExportModalOpen(false)}
                onExport={handleExport}
                defaultStartDate={startDate}
                defaultEndDate={endDate}
            />

            <CreateWalletModal
                isOpen={isCreateWalletModalOpen}
                onClose={() => setIsCreateWalletModalOpen(false)}
                onSuccess={async () => {
                    // Force reselection of the Main wallet once the fresh list lands.
                    setSelectedWalletId(undefined);
                    await loadData();
                }}
            />

            <CreateExternalWalletModal
                isOpen={isCreateExtWalletOpen}
                onClose={() => setIsCreateExtWalletOpen(false)}
                onSuccess={async () => {
                    await loadData();
                }}
            />

            <ImportStatementModal
                isOpen={isImportStatementOpen}
                onClose={() => setIsImportStatementOpen(false)}
                onSuccess={async () => {
                    await loadData();
                }}
                walletId={selectedWalletId || ''}
                walletName={externalAccounts.find(a => a.id === selectedWalletId)?.name || ''}
            />

            <TransferModal
                isOpen={isTransferModalOpen}
                onClose={() => setIsTransferModalOpen(false)}
                onSuccess={loadData}
                wallets={wallets}
                initialSourceWalletId={selectedWalletId}
            />

            <TransferToWalletModal
                isOpen={isCashTransferModalOpen}
                onClose={() => setIsCashTransferModalOpen(false)}
                onSuccess={loadData}
                wallets={wallets}
                sourceBalance={externalBalances.CASH || 0}
                sourceAccountType="CASH"
            />

            <ShareWalletLinkModal
                isOpen={isShareModalOpen}
                onClose={() => {
                    setIsShareModalOpen(false);
                    setShareWalletId(null);
                }}
                walletName={wallets.find(w => w.id === shareWalletId)?.name || ''}
                shareUrl={shareWalletId ? `${window.location.origin}/pay/${shareWalletId}` : ''}
                walletId={shareWalletId}
                onGenerateInvoiceLink={shareWalletId ? () => {
                    const wid = shareWalletId;
                    setIsShareModalOpen(false);
                    setShareWalletId(null);
                    navigate(`/sales/new?mode=link&wallet=${wid}`);
                } : undefined}
            />
            {/* ── Transaction Detail Side Panel ─────────────────────────────────── */}
            {selectedEntry && (() => {
                const entry = selectedEntry;
                const isOutflow = entry.credit > 0;
                const amount = isOutflow ? entry.credit : entry.debit;
                const req: any = entry.requisitions || {};
                const items: any[] = req.line_items || [];
                const disbursement = req.disbursements?.[0];
                const rawDescription = req.description || entry.description || '';
                const displayDescription = rawDescription.split(' | Ref:')[0];
                const refNum = entry.reference_number || req.reference_number || entry.requisition_id?.slice(0, 8);

                const actualExpenditure = items.length > 0
                    ? items.reduce((acc: number, item: any) => acc + Number(item.actual_amount ?? item.estimated_amount ?? 0), 0)
                    : Number(req.actual_total ?? 0);
                const confirmedChange = Number(disbursement?.confirmed_change_amount || 0);
                const totalPrepared = Number(disbursement?.total_prepared || entry.credit || 0);
                const discrepancy = totalPrepared - actualExpenditure - confirmedChange;

                // Resolved status for display
                const resolvedStatus = (() => {
                    if (entry.entry_type === 'CLOSING_BALANCE') return 'CLOSED';
                    if (entry.entry_type === 'OPENING_BALANCE') return 'OPENING';
                    if (entry.requisitions) {
                        return (entry.requisitions.qb_sync_status === 'SUCCESS' || entry.requisitions.status === 'ACCOUNTED')
                            ? 'ACCOUNTED' : entry.requisitions.status;
                    }
                    return (entry.qb_sync_status === 'SUCCESS' || entry.status === 'ACCOUNTED')
                        ? 'ACCOUNTED' : (entry.status || 'PENDING');
                })();

                const statusBadge = (s: string) => {
                    const map: Record<string, string> = {
                        ACCOUNTED:   'bg-[#E6F4EA] text-[#1E8E3E] border border-[#CEEAD6]',
                        COMPLETED:   'bg-[#E8F0FE] text-[#0B57D0] border border-[#D2E3FC]',
                        CATEGORIZED: 'bg-[#E8F0FE] text-[#0B57D0] border border-[#D2E3FC]',
                        EXPENSED:    'bg-[#FEF7E0] text-[#E37400] border border-[#FEEFC3]',
                        DISBURSED:   'bg-[#FEF7E0] text-[#E37400] border border-[#FEEFC3]',
                        PENDING:     'bg-[#FEF7E0] text-[#E37400] border border-[#FEEFC3]',
                        UNACCOUNTED: 'bg-rose-50 text-rose-600 border border-rose-100',
                        RECEIVED:    'bg-[#FEF7E0] text-[#E37400] border border-[#FEEFC3]',
                    };
                    return map[s] || 'bg-[#E9EEF6] text-[#5F6368]';
                };

                const entryTypeLabel: Record<string, string> = {
                    INFLOW:          'Inflow',
                    DISBURSEMENT:    'Disbursement',
                    EXPENSE:         'Expense',
                    ADJUSTMENT:      'Adjustment',
                    RETURN:          'Return',
                    OPENING_BALANCE: 'Opening Balance',
                    CLOSING_BALANCE: 'Closing Balance',
                };

                return (
                    <div className="fixed inset-0 z-50 flex justify-end" onClick={() => setSelectedEntry(null)}>
                        {/* Backdrop */}
                        <div className="absolute inset-0 bg-black/20 backdrop-blur-[2px]" />

                        {/* Panel */}
                        <div
                            className="relative w-full max-w-md h-full bg-white shadow-2xl flex flex-col overflow-hidden animate-in slide-in-from-right duration-300"
                            onClick={e => e.stopPropagation()}
                        >
                            {/* ── Header ───────────────────────────────────────────── */}
                            <div className="px-5 pt-5 pb-4 border-b border-[rgba(116,119,117,0.14)] flex-shrink-0">
                                <div className="flex items-start justify-between mb-3">
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#E9EEF6] text-[#5F6368] uppercase tracking-wide">
                                            {entryTypeLabel[entry.entry_type] || entry.entry_type}
                                        </span>
                                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${statusBadge(resolvedStatus)} uppercase tracking-wide`}>
                                            {resolvedStatus === 'CATEGORIZED' ? 'COMPLETED' : resolvedStatus}
                                        </span>
                                    </div>
                                    <div className="flex items-center gap-1.5 flex-shrink-0">
                                        {entry.entry_type === 'INFLOW' && (
                                            <button
                                                type="button"
                                                onClick={() => setDepositProofEntry(entry)}
                                                title="Download Proof of Deposit"
                                                className="p-1.5 rounded-lg text-[#80868B] hover:bg-[#E9EEF6] hover:text-[#0B57D0] transition flex-shrink-0"
                                            >
                                                <Download size={16} />
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            onClick={() => setSelectedEntry(null)}
                                            className="p-1.5 rounded-lg text-[#80868B] hover:bg-[#E9EEF6] transition flex-shrink-0"
                                        >
                                            <X size={16} />
                                        </button>
                                    </div>
                                </div>
                                <h2 className="text-sm font-bold text-[#1F1F1F] leading-snug pr-2">{displayDescription}</h2>
                                <p className={`text-2xl font-black mt-1 ${isOutflow ? 'text-rose-600' : 'text-[#1F1F1F]'}`}>
                                    {isOutflow ? '-' : '+'}{formatCurrency(amount)}
                                </p>
                                <p className="text-[11px] text-[#80868B] font-medium mt-0.5">{formatDateSlash(entry.date)}</p>
                            </div>

                            {/* ── Scrollable body ───────────────────────────────────── */}
                            <div className="flex-1 overflow-y-auto">

                                {/* Section: Transaction Info */}
                                <div className="px-5 border-b border-[rgba(116,119,117,0.10)]">
                                    <button
                                        type="button"
                                        onClick={() => togglePanelSection('transactionInfo')}
                                        className="w-full flex items-center justify-between py-4"
                                    >
                                        <p className="text-[10px] font-black uppercase tracking-widest text-[#80868B]">Transaction Info</p>
                                        <ChevronDown size={13} className={`text-[#80868B] transition-transform duration-200 ${panelSections.transactionInfo ? 'rotate-180' : ''}`} />
                                    </button>
                                    {panelSections.transactionInfo && (
                                    <div className="pb-4">
                                    <div className="bg-[#F8FAFD] rounded-2xl divide-y divide-gray-100 overflow-hidden">
                                        {refNum && (
                                            <div className="flex items-center justify-between px-3.5 py-2.5">
                                                <span className="text-[11px] font-semibold text-[#5F6368]">Reference</span>
                                                <span className="text-[11px] font-bold text-[#1F1F1F] font-mono">{refNum}</span>
                                            </div>
                                        )}
                                        {(req.requestor?.name || entry.users?.name) && (
                                            <div className="flex items-center justify-between px-3.5 py-2.5">
                                                <span className="text-[11px] font-semibold text-[#5F6368]">
                                                    {entry.requisition_id ? 'Requestor' : 'Created By'}
                                                </span>
                                                <span className="text-[11px] font-bold text-[#1F1F1F]">
                                                    {req.requestor?.name || entry.users?.name}
                                                </span>
                                            </div>
                                        )}
                                        {req.department && (
                                            <div className="flex items-center justify-between px-3.5 py-2.5">
                                                <span className="text-[11px] font-semibold text-[#5F6368]">Department</span>
                                                <span className="text-[11px] font-bold text-[#1F1F1F]">{req.department}</span>
                                            </div>
                                        )}
                                        {entry.external_reference && (
                                            <div className="flex items-center justify-between px-3.5 py-2.5">
                                                <span className="text-[11px] font-semibold text-[#5F6368]">External Ref</span>
                                                <span className="text-[11px] font-bold text-[#1F1F1F] font-mono truncate max-w-[180px]">{entry.external_reference}</span>
                                            </div>
                                        )}
                                        <CaptureEvidenceLink entryId={entry.id} />
                                        {/* Inflow-specific: show sender name/phone (from structured fields, fallback to description parse) + channel */}
                                        {entry.entry_type === 'INFLOW' && (() => {
                                            // Prefer the structured sender_name/sender_phone fields. For historical
                                            // entries created before those columns existed, fall back to parsing the
                                            // description: MasterFees uses "… — Name", product sales use "Cust: <name-or-phone>".
                                            const custMatch = entry.description?.match(/Cust:\s*([^|]+)/i);
                                            const custValue = custMatch?.[1]?.trim() || null;
                                            const custIsPhone = !!custValue && /^\+?\d[\d\s-]{5,}$/.test(custValue);

                                            const payerName = (entry as any).sender_name
                                                || (custValue && !custIsPhone ? custValue : null)
                                                || (entry.description?.includes(' — ')
                                                    ? entry.description.split(' — ').pop()?.split(' | Ref:')[0]?.trim()
                                                    : null);
                                            const payerPhone = (entry as any).sender_phone
                                                || (custValue && custIsPhone ? custValue : null);
                                            const ch = entry.mf_payment_channel || '';
                                            const methodLabel = ch.startsWith('BANK:')
                                                ? `Bank Transfer (${ch.replace('BANK:', '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())})`
                                                : ch === 'BANK' ? 'Bank Transfer'
                                                : ch === 'MOBILE' ? 'Mobile Money'
                                                : ch === 'OTHER' ? 'Cash / Other'
                                                : ch || null;
                                            return (
                                                <>
                                                    {payerName && (
                                                        <div className="flex items-center justify-between px-3.5 py-2.5">
                                                            <span className="text-[11px] font-semibold text-[#5F6368]">Depositor Name</span>
                                                            <span className="text-[11px] font-bold text-[#1F1F1F]">{payerName}</span>
                                                        </div>
                                                    )}
                                                    {payerPhone && (
                                                        <div className="flex items-center justify-between px-3.5 py-2.5">
                                                            <span className="text-[11px] font-semibold text-[#5F6368]">Phone / Account</span>
                                                            <span className="text-[11px] font-bold text-[#1F1F1F] font-mono">{payerPhone}</span>
                                                        </div>
                                                    )}
                                                    {methodLabel && (
                                                        <div className="flex items-center justify-between px-3.5 py-2.5">
                                                            <span className="text-[11px] font-semibold text-[#5F6368]">Payment Method</span>
                                                            <span className="text-[11px] font-bold text-[#1F1F1F]">{methodLabel}</span>
                                                        </div>
                                                    )}
                                                </>
                                            );
                                        })()}
                                        {/* Payment destination — payment_method + recipient on requisitions; account/bank on disbursement row */}
                                        {isOutflow && (() => {
                                            // payment_method and recipient_name live on the requisition; the
                                            // disbursement row carries the verified account/bank code used at payout.
                                            const recipientName = disbursement?.recipient_account_name || req.recipient_name || disbursement?.recipient_name;
                                            const recipientAccount = disbursement?.recipient_account || req.recipient_account;
                                            const bankCode = disbursement?.recipient_bank_code || req.recipient_bank_code;
                                            // req.payment_method carries the actual destination channel
                                            // (MOBILE_MONEY / BANK_TRANSFER) when it was recorded at requisition
                                            // time. disbursement.payment_method is a DIFFERENT field — it records
                                            // the SOURCE wallet/account the cash was drawn from (e.g.
                                            // 'MONEYWISE_WALLET'), not where it went, so it's never used for the
                                            // channel label. The bank_code itself distinguishes a mobile operator
                                            // (mtn/airtel/zamtel) from a real bank code, which is the most
                                            // reliable channel signal we actually have at payout time.
                                            const MOBILE_OPERATORS = ['mtn', 'airtel', 'zamtel'];
                                            const bankCodeIsMobile = !!bankCode && MOBILE_OPERATORS.includes(String(bankCode).toLowerCase());
                                            const payMethod = req.payment_method || (bankCodeIsMobile ? 'MOBILE_MONEY' : null);
                                            const isMobile = payMethod === 'MOBILE_MONEY' || bankCodeIsMobile;
                                            const methodLabel = isMobile ? 'Mobile Money'
                                                : payMethod === 'BANK_TRANSFER' ? 'Bank Transfer'
                                                : payMethod === 'WALLET' ? 'MoneyWise Wallet'
                                                : payMethod || null;
                                            if (!methodLabel && !recipientName && !recipientAccount) return null;
                                            return (
                                                <>
                                                    {methodLabel && (
                                                        <div className="flex items-center justify-between px-3.5 py-2.5">
                                                            <span className="text-[11px] font-semibold text-[#5F6368]">Payment Method</span>
                                                            <span className="text-[11px] font-bold text-[#1F1F1F]">{methodLabel}</span>
                                                        </div>
                                                    )}
                                                    {recipientName && (
                                                        <div className="flex items-center justify-between px-3.5 py-2.5">
                                                            <span className="text-[11px] font-semibold text-[#5F6368]">Recipient Name</span>
                                                            <span className="text-[11px] font-bold text-[#1F1F1F]">{recipientName}</span>
                                                        </div>
                                                    )}
                                                    {recipientAccount && (
                                                        <div className="flex items-center justify-between px-3.5 py-2.5">
                                                            <span className="text-[11px] font-semibold text-[#5F6368]">
                                                                {isMobile ? 'Phone Number' : 'Account Number'}
                                                            </span>
                                                            <span className="text-[11px] font-bold text-[#1F1F1F] font-mono">{recipientAccount}</span>
                                                        </div>
                                                    )}
                                                    {bankCode && !isMobile && (
                                                        <div className="flex items-center justify-between px-3.5 py-2.5">
                                                            <span className="text-[11px] font-semibold text-[#5F6368]">Bank Code</span>
                                                            <span className="text-[11px] font-bold text-[#1F1F1F]">{bankCode}</span>
                                                        </div>
                                                    )}
                                                </>
                                            );
                                        })()}
                                        <div className="flex items-center justify-between px-3.5 py-2.5">
                                            <span className="text-[11px] font-semibold text-[#5F6368]">Account Type</span>
                                            <span className="text-[11px] font-bold text-[#1F1F1F]">{entry.account_type?.replace(/_/g, ' ')}</span>
                                        </div>
                                        {entry.accounts && (
                                            <div className="flex items-center justify-between px-3.5 py-2.5">
                                                <span className="text-[11px] font-semibold text-[#5F6368]">Accounting Account</span>
                                                <span className="text-[11px] font-bold text-[#1F1F1F]">{entry.accounts.code} · {entry.accounts.name}</span>
                                            </div>
                                        )}
                                        {entry.qb_sync_status && (
                                            <div className="flex items-center justify-between px-3.5 py-2.5">
                                                <span className="text-[11px] font-semibold text-[#5F6368]">QuickBooks</span>
                                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                                    entry.qb_sync_status === 'SUCCESS' ? 'bg-[#CEEAD6] text-[#137333]' :
                                                    entry.qb_sync_status === 'FAILED'  ? 'bg-rose-100 text-rose-700' :
                                                    'bg-[#E9EEF6] text-[#5F6368]'
                                                }`}>
                                                    {entry.qb_sync_status}
                                                </span>
                                            </div>
                                        )}
                                        {req.audit_score !== undefined && (
                                            <div className="flex items-center justify-between px-3.5 py-2.5">
                                                <span className="text-[11px] font-semibold text-[#5F6368]">Audit Score</span>
                                                <span className={`text-[11px] font-bold ${req.audit_score < 70 ? 'text-rose-600' : 'text-[#1E8E3E]'}`}>
                                                    {req.audit_score}%
                                                </span>
                                            </div>
                                        )}
                                    </div>
                                    </div>
                                    )}
                                </div>

                                {/* Section: Amounts summary (requisition only) */}
                                {entry.requisition_id && (
                                    <div className="px-5 border-b border-[rgba(116,119,117,0.10)]">
                                        <button
                                            type="button"
                                            onClick={() => togglePanelSection('financialSummary')}
                                            className="w-full flex items-center justify-between py-4"
                                        >
                                            <p className="text-[10px] font-black uppercase tracking-widest text-[#80868B]">Financial Summary</p>
                                            <ChevronDown size={13} className={`text-[#80868B] transition-transform duration-200 ${panelSections.financialSummary ? 'rotate-180' : ''}`} />
                                        </button>
                                    {panelSections.financialSummary && (
                                    <div className="pb-4">
                                        <div className="grid grid-cols-3 gap-2">
                                            <div className="bg-[#F8FAFD] rounded-xl p-2.5">
                                                <span className="text-[9px] font-bold text-[#80868B] uppercase tracking-wider block leading-tight">Disbursed</span>
                                                <span className="text-[13px] font-extrabold text-[#1F1F1F] block mt-1 leading-none">{formatCurrency(totalPrepared)}</span>
                                            </div>
                                            <div className="bg-[#F8FAFD] rounded-xl p-2.5">
                                                <span className="text-[9px] font-bold text-[#80868B] uppercase tracking-wider block leading-tight">Expenditure</span>
                                                <span className="text-[13px] font-extrabold text-[#1F1F1F] block mt-1 leading-none">{formatCurrency(actualExpenditure)}</span>
                                            </div>
                                            <div className={`rounded-xl p-2.5 ${Math.abs(discrepancy) > 0.01 ? 'bg-rose-50' : 'bg-[#F8FAFD]'}`}>
                                                <span className={`text-[9px] font-bold uppercase tracking-wider block leading-tight ${Math.abs(discrepancy) > 0.01 ? 'text-rose-500' : 'text-[#80868B]'}`}>Discrepancy</span>
                                                <span className={`text-[13px] font-extrabold block mt-1 leading-none ${Math.abs(discrepancy) > 0.01 ? 'text-rose-600' : 'text-[#1F1F1F]'}`}>
                                                    {formatCurrency(discrepancy)}
                                                </span>
                                            </div>
                                        </div>
                                        {confirmedChange > 0 && (
                                            <div className="mt-2 flex items-center justify-between bg-[#E6F4EA] rounded-xl px-3 py-2">
                                                <span className="text-[9px] font-bold text-[#1E8E3E] uppercase tracking-wider">Change Returned</span>
                                                <span className="text-[13px] font-extrabold text-[#1E8E3E]">{formatCurrency(confirmedChange)}</span>
                                            </div>
                                        )}
                                    </div>
                                    )}
                                    </div>
                                )}

                                {/* Section: Line Items / Categorization */}
                                {entry.requisition_id && items.length > 0 && (
                                    <div className="px-5 border-b border-[rgba(116,119,117,0.10)]">
                                        <button
                                            type="button"
                                            onClick={() => togglePanelSection('lineItems')}
                                            className="w-full flex items-center justify-between py-4"
                                        >
                                            <p className="text-[10px] font-black uppercase tracking-widest text-[#80868B]">Line Items & Categorization</p>
                                            <ChevronDown size={13} className={`text-[#80868B] transition-transform duration-200 ${panelSections.lineItems ? 'rotate-180' : ''}`} />
                                        </button>
                                    {panelSections.lineItems && (
                                    <div className="pb-4">
                                    <div className="flex flex-col gap-2">
                                            {items.map((item: any, idx: number) => (
                                                <div key={item.id || idx} className="bg-white border border-[rgba(116,119,117,0.14)] shadow-[0px_2px_6px_0px_rgba(0,0,0,0.06)] rounded-2xl p-3.5 flex flex-col gap-2">
                                                    <div className="flex justify-between items-start">
                                                        <div className="flex-1 min-w-0 pr-2">
                                                            <p className="text-[11px] font-semibold text-[#1F1F1F] leading-tight">{item.description}</p>
                                                            <p className="text-[10px] text-[#80868B] mt-0.5">Line Item #{idx + 1} · Qty {item.quantity || 1}</p>
                                                        </div>
                                                        <div className="text-right flex-shrink-0">
                                                            <p className="text-[11px] font-black text-[#1F1F1F]">{formatCurrency(item.actual_amount ?? item.estimated_amount)}</p>
                                                            {item.actual_amount !== undefined && item.actual_amount !== item.estimated_amount && (
                                                                <p className="text-[10px] text-[#80868B] line-through">{formatCurrency(item.estimated_amount)}</p>
                                                            )}
                                                        </div>
                                                    </div>
                                                    <SearchableAccountSelect
                                                        value={item.account_id || ''}
                                                        options={accounts}
                                                        onChange={(val) => handleAccountChange(item.id, val)}
                                                        placeholder="Categorize expense…"
                                                        isSaving={savingAccountKey === item.id}
                                                    />
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                    )}
                                    </div>
                                )}

                                {/* Section: Accounting (inflow / standalone disbursement) */}
                                {(entry.entry_type === 'INFLOW' || entry.entry_type === 'ADJUSTMENT' ||
                                  ((entry.entry_type === 'DISBURSEMENT' || entry.entry_type === 'EXPENSE') && !entry.requisition_id)) && (
                                    <div className="px-5 border-b border-[rgba(116,119,117,0.10)]">
                                        <button
                                            type="button"
                                            onClick={() => togglePanelSection('accounting')}
                                            className="w-full flex items-center justify-between py-4"
                                        >
                                            <p className="text-[10px] font-black uppercase tracking-widest text-[#80868B]">Accounting Treatment</p>
                                            <ChevronDown size={13} className={`text-[#80868B] transition-transform duration-200 ${panelSections.accounting ? 'rotate-180' : ''}`} />
                                        </button>
                                    {panelSections.accounting && (
                                    <div className="pb-4">
                                        <div className="bg-white border border-[rgba(116,119,117,0.14)] shadow-[0px_2px_6px_0px_rgba(0,0,0,0.06)] rounded-2xl p-3.5 flex flex-col gap-2.5">
                                            {/* Description + Amount row */}
                                            <div className="flex justify-between items-start">
                                                <div className="flex-1 min-w-0 pr-2">
                                                    {entry.status === 'UNACCOUNTED' ? (
                                                        <div className="flex gap-2">
                                                            <input
                                                                type="text"
                                                                value={editingNarration[entry.id] !== undefined ? editingNarration[entry.id] : entry.description.split(' | Ref:')[0]}
                                                                onChange={(e) => setEditingNarration({ ...editingNarration, [entry.id]: e.target.value })}
                                                                placeholder="Enter narration / purpose…"
                                                                className="flex-1 px-3 py-1.5 bg-[#F8FAFD] border border-[rgba(116,119,117,0.22)] rounded-xl focus:border-[#0B57D0] outline-none text-[11px] font-semibold text-gray-800"
                                                                onClick={e => e.stopPropagation()}
                                                            />
                                                            <button
                                                                type="button"
                                                                onClick={async (e) => {
                                                                    e.stopPropagation();
                                                                    const desc = editingNarration[entry.id] !== undefined ? editingNarration[entry.id] : entry.description.split(' | Ref:')[0];
                                                                    if (!desc.trim()) { alert('Narration cannot be empty.'); return; }
                                                                    let finalDesc = desc;
                                                                    if (entry.description.includes(' | Ref:')) {
                                                                        finalDesc = `${desc} | Ref:${entry.description.split(' | Ref:')[1]}`;
                                                                    }
                                                                    await handleAccountAndNarrate(entry.id, finalDesc, entry.account_id);
                                                                }}
                                                                className="flex-shrink-0 px-3 py-1.5 bg-brand-navy text-white rounded-xl text-[10px] font-bold uppercase tracking-widest"
                                                            >
                                                                Save
                                                            </button>
                                                        </div>
                                                    ) : (
                                                        <>
                                                            <p className="text-[11px] font-semibold text-[#1F1F1F] leading-tight truncate">
                                                                {entry.description.split(' | Ref:')[0]}
                                                            </p>
                                                            <p className="text-[10px] text-[#80868B] mt-0.5">
                                                                {entry.entry_type === 'INFLOW' ? 'Credit entry' : 'Debit entry'}
                                                            </p>
                                                        </>
                                                    )}
                                                </div>
                                                <div className="text-right flex-shrink-0">
                                                    <p className="text-[11px] font-black text-[#1F1F1F]">{formatCurrency(entry.debit || entry.credit)}</p>
                                                </div>
                                            </div>
                                            {/* Account select */}
                                            <SearchableAccountSelect
                                                value={entry.debt_tag ? `debt:${entry.debt_tag}` : entry.account_id || ''}
                                                options={isPersonal ? [...debtOptionsFor(debtTags, entry), ...accounts] : accounts}
                                                onChange={(val) => {
                                                    // A debt tag (loan received, repayment made, ...): ask who it is with, then tag it.
                                                    if (val.startsWith('debt:')) {
                                                        const tag = (debtTags ?? []).find((t) => t.key === val.slice(5));
                                                        if (tag) setDebtTagging({ entry, tag });
                                                        return;
                                                    }
                                                    // Money received and classified to Accounts Receivable: choose which customer/invoice it settles.
                                                    if (entry.entry_type === 'INFLOW' && isReceivableAccount(accounts.find(a => a.id === val))) {
                                                        setApplyPayment({ entry, accountId: val });
                                                        return;
                                                    }
                                                    if (entry.status === 'UNACCOUNTED') {
                                                        const desc = editingNarration[entry.id] !== undefined ? editingNarration[entry.id] : entry.description.split(' | Ref:')[0];
                                                        let finalDesc = desc;
                                                        if (entry.description.includes(' | Ref:')) {
                                                            finalDesc = `${desc} | Ref:${entry.description.split(' | Ref:')[1]}`;
                                                        }
                                                        handleAccountAndNarrate(entry.id, finalDesc, val);
                                                    } else {
                                                        handleLedgerAccountChange(entry.id, val);
                                                    }
                                                }}
                                                placeholder={entry.entry_type === 'INFLOW' ? 'Select Credit Account…' : 'Select Debit Account…'}
                                                isSaving={savingAccountKey === entry.id}
                                            />
                                            {(entry.entry_type === 'INFLOW' || entry.entry_type === 'EXPENSE') && !entry.requisition_id && entry.status !== 'PENDING' && (
                                                entry.accounts?.code === 'SYS-PASS-THROUGH' ? (
                                                    <p className="mt-2 text-[10px] text-[#80868B]">Passing through: not counted as income or spending.</p>
                                                ) : (
                                                    <button type="button" disabled={savingAccountKey === entry.id} onClick={() => handlePassThrough(entry.id)}
                                                        title="Money that just came in and went out again. Not income or spending."
                                                        className="mt-2 w-full rounded-lg border border-[#C4C7C5] bg-white px-3 py-2 text-[11px] font-bold text-[#1F1F1F] hover:bg-[#F0F4F9] disabled:opacity-50">
                                                        Just passing through (not income or spending)
                                                    </button>
                                                )
                                            )}
                                            {entry.entry_type === 'INFLOW' && isReceivableAccount(accounts.find(a => a.id === entry.account_id)) && (
                                                <ReceivableAllocationPanel
                                                    entry={entry}
                                                    onEdit={() => setApplyPayment({ entry, accountId: entry.account_id! })}
                                                />
                                            )}
                                        </div>
                                    </div>
                                    )}
                                    </div>
                                )}
                            </div>

                            {/* ── Sticky Action Footer ──────────────────────────────── */}
                            <div className="flex-shrink-0 border-t border-[rgba(116,119,117,0.14)] px-5 py-4 bg-white flex flex-col gap-2.5">

                                {/* ── Primary actions row: View Details (left) + Post to QB (right) ── */}
                                {(entry.requisition_id ||
                                  (!entry.requisition_id && entry.status !== 'PENDING' &&
                                   entry.qb_sync_status !== 'SUCCESS' &&
                                   (entry.entry_type === 'INFLOW' || entry.entry_type === 'ADJUSTMENT' ||
                                    entry.entry_type === 'DISBURSEMENT' || entry.entry_type === 'EXPENSE')) ||
                                  req.qb_sync_status === 'SUCCESS' ||
                                  (!entry.requisition_id && entry.qb_sync_status === 'SUCCESS')) && (
                                    <div className="flex gap-2.5">
                                        {/* View Full Details — left */}
                                        {entry.requisition_id && (
                                            <button
                                                type="button"
                                                onClick={async () => {
                                                    const requisitionId = entry.requisition_id!;
                                                    setIsRequisitionModalOpen(true);
                                                    try {
                                                        const fullReq = await requisitionService.getById(requisitionId);
                                                        setSelectedRequisition(fullReq as any);
                                                    } catch {
                                                        setSelectedRequisition({
                                                            id: req.id,
                                                            reference_number: req.reference_number || 'N/A',
                                                            description: req.description || entry.description,
                                                            status: req.status || 'COMPLETED',
                                                            total_amount: req.actual_total || entry.debit || entry.credit || 0,
                                                        } as any);
                                                    }
                                                }}
                                                className="flex-1 h-10 px-3 flex items-center justify-center gap-2 bg-white hover:bg-[#F8FAFD] border border-stone-900 rounded-lg text-xs font-normal text-black transition-colors"
                                            >
                                                View Full Details
                                            </button>
                                        )}

                                        {/* Post to QuickBooks — requisition (right) */}
                                        {entry.requisition_id && (req.status === 'ACCOUNTED' || req.status === 'COMPLETED' || req.status === 'CATEGORIZED') && req.qb_sync_status !== 'SUCCESS' && (
                                            <button
                                                type="button"
                                                onClick={() => handlePostToQB(req, entry)}
                                                className="flex-1 h-10 px-3 flex items-center justify-center gap-2 bg-[#0B57D0] hover:bg-zinc-800 rounded-lg text-xs font-bold text-white transition-colors"
                                            >
                                                <RefreshCw size={12} className="text-white" />
                                                Post to QuickBooks
                                            </button>
                                        )}

                                        {/* Post to QuickBooks — standalone ledger entry (right / full-width when no View Details) */}
                                        {!entry.requisition_id && entry.status !== 'PENDING' && entry.qb_sync_status !== 'SUCCESS' &&
                                         (entry.entry_type === 'INFLOW' || entry.entry_type === 'ADJUSTMENT' ||
                                          entry.entry_type === 'DISBURSEMENT' || entry.entry_type === 'EXPENSE') && (
                                            <button
                                                type="button"
                                                disabled={!entry.account_id}
                                                onClick={() => {
                                                    if (!entry.account_id) { alert('Please select an accounting account first'); return; }
                                                    handlePostLedgerToQB(entry);
                                                }}
                                                className={`flex-1 h-10 px-3 flex items-center justify-center gap-2 rounded-lg text-xs font-bold transition-colors ${
                                                    entry.account_id
                                                        ? 'bg-[#0B57D0] hover:bg-zinc-800 text-white'
                                                        : 'bg-[#E9EEF6] text-[#80868B] cursor-not-allowed'
                                                }`}
                                            >
                                                <RefreshCw size={12} className={entry.account_id ? 'text-white' : 'text-[#80868B]'} />
                                                Post to QuickBooks
                                            </button>
                                        )}

                                        {/* Already synced badge — occupies the right slot */}
                                        {(req.qb_sync_status === 'SUCCESS' || (!entry.requisition_id && entry.qb_sync_status === 'SUCCESS')) && (
                                            <div className="flex-1 h-10 flex items-center justify-center gap-2 bg-[#E6F4EA] text-[#1E8E3E] border border-[#CEEAD6] rounded-lg text-xs font-bold">
                                                <CheckCircle2 size={13} />
                                                Posted to QuickBooks
                                            </div>
                                        )}
                                    </div>
                                )}

                                {/* Verify pending inflow — full width, contextual */}
                                {(entry.entry_type === 'INFLOW' || entry.entry_type === 'ADJUSTMENT') && entry.status === 'PENDING' && (
                                    <button
                                        type="button"
                                        disabled={verifyingEntryId === entry.id}
                                        onClick={() => handleVerifyPendingInflow(entry)}
                                        className="w-full flex items-center justify-center gap-2 py-2.5 bg-[#0B57D0] hover:bg-[#0842A0] text-white rounded-xl text-[11px] font-bold uppercase tracking-widest transition-all disabled:opacity-50"
                                    >
                                        {verifyingEntryId === entry.id
                                            ? <><Loader2 size={13} className="animate-spin" />Checking Gateway…</>
                                            : <><RefreshCw size={13} />Verify Transaction</>}
                                    </button>
                                )}

                                {/* Approve categorization — full width, contextual */}
                                {(req.status === 'EXPENSED' || req.status === 'DISBURSED' || req.status === 'RECEIVED') && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const allHaveAccount = items.every((item: any) => !!item.account_id);
                                            if (!allHaveAccount) { alert('Please categorize all line items before approving'); return; }
                                            handleApproveCategorization(req.id);
                                        }}
                                        className="w-full flex items-center justify-center gap-2 py-2.5 bg-[#0B57D0] hover:bg-[#0842A0] text-white rounded-xl text-[11px] font-bold uppercase tracking-widest transition-all"
                                    >
                                        <CheckCircle2 size={13} />
                                        Approve Categorization
                                    </button>
                                )}

                                {/* Download receipt (product sales) — full width, contextual */}
                                {(entry.status === 'COMPLETED' || entry.status === 'ACCOUNTED') &&
                                 entry.entry_type === 'INFLOW' &&
                                 (entry.description?.startsWith('Sale:') || entry.description?.includes('Sale: Products') || entry.description?.includes('Revenue: Products')) && (
                                    <button
                                        type="button"
                                        disabled={generatingReceiptId === entry.id}
                                        onClick={() => handleDownloadReceipt(entry.id)}
                                        className="w-full flex items-center justify-center gap-2 py-2.5 bg-[#0B57D0] hover:bg-[#0842A0] text-white rounded-xl text-[11px] font-bold uppercase tracking-widest transition-all disabled:opacity-50"
                                    >
                                        {generatingReceiptId === entry.id
                                            ? <><Loader2 size={13} className="animate-spin" />Generating PDF…</>
                                            : <><Download size={13} />Download Receipt</>}
                                    </button>
                                )}
                            </div>
                        </div>
                    </div>
                );
            })()}

            {depositProofEntry && (
                <DepositProofPreview
                    entry={depositProofEntry}
                    onClose={() => setDepositProofEntry(null)}
                />
            )}
        </Layout>
    );
};

export default CashLedger;
