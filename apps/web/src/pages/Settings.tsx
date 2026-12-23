import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { QuickBooksIntegration } from '../components/settings/integrations/QuickBooksIntegration';
import { LencoIntegration } from '../components/settings/integrations/LencoIntegration';
import { MetaMessagingIntegration } from '../components/settings/integrations/MetaMessagingIntegration';
import { MasterfeesIntegration } from '../components/settings/integrations/MasterfeesIntegration';
import { IntegrationLogo } from '../components/settings/integrations/IntegrationLogo';
import { SageIntegration } from '../components/settings/integrations/SageIntegration';
import { GmailIntegration, GmailLogo } from '../components/settings/integrations/GmailIntegration';
import { LipilaIntegration } from '../components/settings/integrations/LipilaIntegration';
import { MomoCaptureIntegration } from '../components/settings/integrations/MomoCaptureIntegration';
import { CaptureSettingsIntegration } from '../components/settings/integrations/CaptureSettingsIntegration';
import { useAuth } from '../context/AuthContext';
import { TapToPay } from '../components/settings/TapToPay';
import { DeveloperAPI } from '../components/settings/DeveloperAPI';
import { InvestorPayouts } from '../components/settings/InvestorPayouts';
import { useQuery } from '@tanstack/react-query';
import { investmentService, apiJson } from 'core';
import {
    Settings as SettingsIcon,
    Users,
    FileText,
    Share2,
    User,
    CreditCard,
    Code2,
    Landmark,
    CheckCircle2,
    ScanLine
} from 'lucide-react';
import { GeneralSettings } from '../components/settings/GeneralSettings';
import { UserManagement } from '../components/settings/UserManagement';
import { ChartOfAccounts } from '../components/settings/ChartOfAccounts';
import { MyProfileSettings } from '../components/settings/MyProfileSettings';
import { SubscriptionBilling } from '../components/settings/SubscriptionBilling';
import { Layout } from '../components/Layout';
import { ImportPanel, VatSettingsPanel } from '../components/accounting/AccountingParts';
import { SmartImportCard } from '../components/smartImport/SmartImportCard';

/** Which integrations this organisation has connected — drives the "Connected" label on the cards. */
interface IntegrationsOverview {
    quickbooks: boolean; sage: boolean; masterfees: boolean; lenco: boolean; gmail: boolean; meta: boolean;
    messaging: { whatsapp: boolean; facebook: boolean; instagram: boolean };
}

const ConnectedBadge: React.FC = () => (
    <span className="absolute top-4 right-4 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold">
        <CheckCircle2 className="h-3.5 w-3.5" /> Connected
    </span>
);

export const Settings: React.FC = () => {
    const [searchParams, setSearchParams] = useSearchParams();
    const [activeTab, setActiveTab] = useState(searchParams.get('tab') || 'profile');

    // Investment companies get an extra tab for the bank account their investor deposits are forwarded to.
    const { data: payoutInfo } = useQuery({
        queryKey: ['investor-payout-settings'],
        queryFn: () => investmentService.getPayoutSettings(),
        retry: false,
        staleTime: 5 * 60_000,
    });

    const { data: overview, refetch: refetchOverview } = useQuery({
        queryKey: ['integrations-overview'],
        queryFn: () => apiJson<IntegrationsOverview>('/integrations/overview'),
        retry: false,
        staleTime: 60_000,
    });

    type IntegrationKey = 'quickbooks' | 'sage' | 'lenco' | 'masterfees' | 'meta' | 'gmail' | 'lipila' | 'momo' | 'capture';
    // ?tab=integrations&open=gmail opens that integration's card directly (used by onboarding's "Connect" buttons).
    const [activeIntegration, setActiveIntegration] = useState<IntegrationKey | null>(() => {
        const open = searchParams.get('open');
        return open && ['quickbooks', 'sage', 'lenco', 'masterfees', 'meta', 'gmail', 'lipila', 'momo', 'capture'].includes(open) ? open as IntegrationKey : null;
    });
    const { userRole } = useAuth();
    // Card payments through Lipila are switched on business by business, so the card only shows for those that have it.
    const lipilaAvailable = useQuery({ queryKey: ['lipila', 'available'], queryFn: () => apiJson<{ available?: boolean; configured?: boolean }>('/lipila/settings'), staleTime: 300_000, retry: false });
    const [integrationError, setIntegrationError] = useState<string | null>(null);

    // Back on the grid (they may just have connected something inside a card): refresh the "Connected" labels.
    useEffect(() => {
        if (activeTab === 'integrations' && !activeIntegration) {
            refetchOverview();
            lipilaAvailable.refetch();
        }
    }, [activeTab, activeIntegration]);

    useEffect(() => {
        // Handle QuickBooks OAuth callback params (?status=success|error)
        const syncStatus = searchParams.get('status');
        if (syncStatus === 'success' || syncStatus === 'error') {
            setActiveTab('integrations');
            setActiveIntegration('quickbooks');
            if (syncStatus === 'error') {
                setIntegrationError(searchParams.get('message') || 'Failed to connect');
            }
            return;
        }
        // Handle Master Fees OAuth callback params (?mf_status=success|error)
        const mfStatus = searchParams.get('mf_status');
        if (mfStatus === 'success' || mfStatus === 'error') {
            setActiveTab('integrations');
            setActiveIntegration('masterfees');
            if (mfStatus === 'error') {
                setIntegrationError(searchParams.get('mf_message') || 'Master Fees connection failed');
            }
            return;
        }
        // Back from Composio's sign-in (?composio=gmail|facebook|instagram) — the card finishes the connection itself
        const quickConnect = searchParams.get('composio');
        if (quickConnect === 'gmail' || quickConnect === 'facebook' || quickConnect === 'instagram') {
            setActiveTab('integrations');
            setActiveIntegration(quickConnect === 'gmail' ? 'gmail' : 'meta');
            return;
        }
        // Gmail OAuth callback (?gmail=connected|error) — the card reads and clears its own params
        const gmailStatus = searchParams.get('gmail');
        if (gmailStatus === 'connected' || gmailStatus === 'error') {
            setActiveTab('integrations');
            setActiveIntegration('gmail');
        }
    }, [searchParams]);

    const handleTabChange = (tab: string) => {
        setActiveTab(tab);
        setSearchParams({ tab });
        setIntegrationError(null);
        setActiveIntegration(null);
    };

    return (
        <Layout noPadding>
            <div className="flex-1 h-full p-4 bg-slate-100 md:bg-transparent md:pt-0 flex flex-col justify-start items-start w-full overflow-hidden">
                <div className="self-stretch flex-1 flex justify-start items-start gap-2.5 w-full overflow-hidden">
                    <div className="flex-1 h-full p-3.5 bg-white rounded-[20px] flex flex-col justify-start items-center gap-7 overflow-hidden shadow-sm w-full md:border md:border-gray-200">
                        <div className="self-stretch h-full flex flex-col justify-start items-center gap-3 w-full">

                            {/* Header */}
                            <div className="self-stretch flex justify-between items-center w-full flex-shrink-0">
                                <div className="flex justify-start items-center gap-2">
                                    <SettingsIcon className="w-4 h-4 text-gray-900" />
                                    <div className="justify-center text-gray-900 text-base font-semibold font-['DM_Sans'] leading-5">Settings</div>
                                </div>
                            </div>

                            {/* Tabs Row */}
                            <div className="self-stretch flex-shrink-0 overflow-x-auto no-scrollbar">
                                <div className="flex items-center gap-1 p-1 bg-[#F8FAFD] md:bg-[#F8FAFD] rounded-[10px] min-w-max">
                                    {[
                                        { id: 'general', label: 'General Settings', icon: <SettingsIcon className="w-2.5 h-2.5" /> },
                                        { id: 'profile', label: 'My Profile', icon: <User className="w-2.5 h-2.5" /> },
                                        { id: 'users', label: 'Team Members', icon: <Users className="w-2.5 h-2.5" /> },
                                        { id: 'coa', label: 'Chart of Accounts', icon: <FileText className="w-2.5 h-2.5" /> },
                                        { id: 'vat', label: 'VAT', icon: <FileText className="w-2.5 h-2.5" /> },
                                        { id: 'import', label: 'Import Data', icon: <FileText className="w-2.5 h-2.5" /> },
                                        { id: 'integrations', label: 'Integrations', icon: <Share2 className="w-2.5 h-2.5" /> },
                                        { id: 'tap', label: 'Tap to pay', icon: <Share2 className="w-2.5 h-2.5" /> },
                                        { id: 'billing', label: 'Subscription & Billing', icon: <CreditCard className="w-2.5 h-2.5" /> },
                                        { id: 'api', label: 'MoneyWise API', icon: <Code2 className="w-2.5 h-2.5" /> },
                                        ...(payoutInfo?.isInvestmentCompany ? [{ id: 'investor-payouts', label: 'Investor Payouts', icon: <Landmark className="w-2.5 h-2.5" /> }] : []),
                                    ].map(tab => (
                                        <button
                                            key={tab.id}
                                            {...(tab.id === 'users' ? { 'data-tour-target': 'settings-team-tab' } : tab.id === 'integrations' ? { 'data-tour-target': 'settings-integrations-tab' } : {})}
                                            onClick={() => handleTabChange(tab.id)}
                                            className={`px-3.5 py-1.5 rounded-lg text-[11px] whitespace-nowrap transition-all flex items-center gap-1.5 ${
                                                activeTab === tab.id
                                                    ? 'font-bold bg-white text-[#1F1F1F] shadow-sm'
                                                    : 'font-normal text-gray-500 hover:text-gray-700'
                                            }`}
                                        >
                                            {tab.icon}
                                            {tab.label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Main Content Area */}
                            <div className={`self-stretch flex-1 bg-white rounded-xl outline outline-1 outline-offset-[-1px] outline-gray-200 flex flex-col justify-start items-start w-full ${activeTab === 'billing' ? 'overflow-hidden' : 'overflow-y-auto'}`}>
                                <div className={`w-full p-4 sm:p-6 min-w-0 ${activeTab === 'billing' ? 'flex-1 flex flex-col min-h-0 overflow-hidden' : 'flex-1'}`}>
                                    {/* Profile Tab */}
                                    {activeTab === 'profile' && <MyProfileSettings />}

                                    {/* General Tab */}
                                    {activeTab === 'general' && <GeneralSettings />}

                                    {/* Users Tab */}
                                    {activeTab === 'users' && <UserManagement />}

                                    {/* Chart of Accounts Tab */}
                                    {activeTab === 'coa' && <ChartOfAccounts />}

                                    {activeTab === 'vat' && <VatSettingsPanel />}
                                    {activeTab === 'import' && (<><SmartImportCard from="settings" /><ImportPanel /></>)}

                                    {/* Integrations Tab */}
                                    {activeTab === 'integrations' && (
                                        <div className="space-y-6">
                                            {!activeIntegration ? (
                                                <>
                                                    <div className="flex justify-between items-center">
                                                        <div>
                                                            <h3 className="text-lg font-bold text-[#1F1F1F]">Integrations</h3>
                                                            <p className="text-sm text-gray-500">Manage connections to external services.</p>
                                                        </div>
                                                    </div>

                                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                        {/* QuickBooks Card */}
                                                        <button
                                                            onClick={() => setActiveIntegration('quickbooks')}
                                                            className="relative flex flex-col items-start p-6 bg-white border border-gray-200 rounded-2xl shadow-sm hover:shadow-md hover:border-brand-green/30 transition-all text-left group"
                                                        >
                                                            {overview?.quickbooks && <ConnectedBadge />}
                                                            <IntegrationLogo name="quickbooks" className="mb-4 group-hover:scale-105 transition-transform" />
                                                            <h4 className="text-base font-bold text-gray-900 mb-1">QuickBooks Online</h4>
                                                            <p className="text-sm text-gray-500">Sync expenses and chart of accounts</p>
                                                        </button>

                                                        {/* Sage Card */}
                                                        <button
                                                            onClick={() => setActiveIntegration('sage')}
                                                            className="relative flex flex-col items-start p-6 bg-white border border-gray-200 rounded-2xl shadow-sm hover:shadow-md hover:border-brand-green/30 transition-all text-left group"
                                                        >
                                                            {overview?.sage && <ConnectedBadge />}
                                                            <IntegrationLogo name="sage" className="mb-4 group-hover:scale-105 transition-transform" />
                                                            <h4 className="text-base font-bold text-gray-900 mb-1">Sage Accounting</h4>
                                                            <p className="text-sm text-gray-500">Post journals to Sage Business Cloud (Pastel Online)</p>
                                                        </button>

                                                        {/* Lenco Card */}
                                                        <button
                                                            onClick={() => setActiveIntegration('lenco')}
                                                            className="relative flex flex-col items-start p-6 bg-white border border-gray-200 rounded-2xl shadow-sm hover:shadow-md hover:border-brand-pink/30 transition-all text-left group"
                                                        >
                                                            {overview?.lenco && <ConnectedBadge />}
                                                            <IntegrationLogo name="lenco" wide className="mb-4 group-hover:scale-105 transition-transform" />
                                                            <h4 className="text-base font-bold text-gray-900 mb-1">Lenco Banking</h4>
                                                            <p className="text-sm text-gray-500">Manage corporate wallets and transfers</p>
                                                        </button>

                                                        {/* Master Fees Card */}
                                                        <button
                                                            onClick={() => setActiveIntegration('masterfees')}
                                                            className="relative flex flex-col items-start p-6 bg-white border border-gray-200 rounded-2xl shadow-sm hover:shadow-md hover:border-brand-navy/30 transition-all text-left group"
                                                        >
                                                            {overview?.masterfees && <ConnectedBadge />}
                                                            <IntegrationLogo name="masterfees" className="mb-4 group-hover:scale-105 transition-transform" />
                                                            <h4 className="text-base font-bold text-gray-900 mb-1">Master Fees</h4>
                                                            <p className="text-sm text-gray-500">Sync school invoices, fee revenue &amp; receivables</p>
                                                        </button>
                                                        {/* Messaging (Meta) Card */}
                                                        <button
                                                            onClick={() => setActiveIntegration('meta')}
                                                            className="relative flex flex-col items-start p-6 bg-white border border-gray-200 rounded-2xl shadow-sm hover:shadow-md hover:border-brand-navy/30 transition-all text-left group"
                                                        >
                                                            {overview?.meta && <ConnectedBadge />}
                                                            <div className="flex -space-x-2 mb-4">
                                                                <IntegrationLogo name="whatsapp" className="group-hover:scale-105 transition-transform" />
                                                                <IntegrationLogo name="facebook" className="group-hover:scale-105 transition-transform" />
                                                                <IntegrationLogo name="instagram" className="group-hover:scale-105 transition-transform" />
                                                            </div>
                                                            <h4 className="text-base font-bold text-gray-900 mb-1">WhatsApp, Facebook &amp; Instagram</h4>
                                                            <p className="text-sm text-gray-500">Spot orders and payments in customer messages</p>
                                                        </button>
                                                        {/* Lipila card payments */}
                                                        {lipilaAvailable.data?.available && (
                                                            <button
                                                                onClick={() => setActiveIntegration('lipila')}
                                                                className="relative flex flex-col items-start p-6 bg-white border border-gray-200 rounded-2xl shadow-sm hover:shadow-md hover:border-brand-navy/30 transition-all text-left group"
                                                            >
                                                            {lipilaAvailable.data?.configured && <ConnectedBadge />}
                                                                <div className="h-12 w-12 bg-[#0B57D0] rounded-xl flex items-center justify-center text-white mb-4 group-hover:scale-105 transition-transform shadow-sm">
                                                                    <CreditCard className="h-6 w-6" />
                                                                </div>
                                                                <h4 className="text-base font-bold text-gray-900 mb-1">Lipila Card Payments</h4>
                                                                <p className="text-sm text-gray-500">Take card payments straight into your own Card Wallet</p>
                                                            </button>
                                                        )}
                                                        {/* Mobile money & SMS Card */}
                                                        <button
                                                            data-tour-target="integration-momo"
                                                            onClick={() => setActiveIntegration('momo')}
                                                            className="relative flex flex-col items-start p-6 bg-white border border-gray-200 rounded-2xl shadow-sm hover:shadow-md hover:border-brand-navy/30 transition-all text-left group"
                                                        >
                                                            <IntegrationLogo name="moneywise_app" className="mb-4 group-hover:scale-105 transition-transform" />
                                                            <h4 className="text-base font-bold text-gray-900 mb-1">Mobile Money &amp; SMS</h4>
                                                            <p className="text-sm text-gray-500">Review messages your phone captures and how they are booked</p>
                                                        </button>
                                                        {/* Gmail Card */}
                                                        <button
                                                            onClick={() => setActiveIntegration('gmail')}
                                                            className="relative flex flex-col items-start p-6 bg-white border border-gray-200 rounded-2xl shadow-sm hover:shadow-md hover:border-brand-navy/30 transition-all text-left group"
                                                        >
                                                            {overview?.gmail && <ConnectedBadge />}
                                                            <GmailLogo className="mb-4 group-hover:scale-105 transition-transform" />
                                                            <h4 className="text-base font-bold text-gray-900 mb-1">Gmail</h4>
                                                            <p className="text-sm text-gray-500">Pick up receipts, invoices and payment emails</p>
                                                        </button>
                                                        {/* Transaction capture Card: the on/off switch for everything the channels above bring in */}
                                                        <button
                                                            onClick={() => setActiveIntegration('capture')}
                                                            className="relative flex flex-col items-start p-6 bg-white border border-gray-200 rounded-2xl shadow-sm hover:shadow-md hover:border-brand-navy/30 transition-all text-left group"
                                                        >
                                                            <div className="h-12 w-12 bg-[#006AFF] rounded-xl flex items-center justify-center text-white mb-4 group-hover:scale-105 transition-transform shadow-sm">
                                                                <ScanLine className="h-6 w-6" />
                                                            </div>
                                                            <h4 className="text-base font-bold text-gray-900 mb-1">Transaction capture</h4>
                                                            <p className="text-sm text-gray-500">Turn WhatsApp payments, receipts and mobile money messages into entries you approve</p>
                                                        </button>
                                                    </div>
                                                </>
                                            ) : activeIntegration === 'quickbooks' ? (
                                                <QuickBooksIntegration
                                                    onBack={() => setActiveIntegration(null)}
                                                    initialError={integrationError}
                                                />
                                            ) : activeIntegration === 'sage' ? (
                                                <SageIntegration onBack={() => setActiveIntegration(null)} />
                                            ) : activeIntegration === 'capture' ? (
                                                <CaptureSettingsIntegration onBack={() => setActiveIntegration(null)} canEdit={userRole === 'ADMIN' || userRole === 'OWNER'} />
                                            ) : activeIntegration === 'meta' ? (
                                                <MetaMessagingIntegration onBack={() => setActiveIntegration(null)} />
                                            ) : activeIntegration === 'lipila' ? (
                                                <LipilaIntegration onBack={() => setActiveIntegration(null)} />
                                            ) : activeIntegration === 'momo' ? (
                                                <MomoCaptureIntegration onBack={() => setActiveIntegration(null)} />
                                            ) : activeIntegration === 'gmail' ? (
                                                <GmailIntegration onBack={() => setActiveIntegration(null)} />
                                            ) : activeIntegration === 'masterfees' ? (
                                                <MasterfeesIntegration
                                                    onBack={() => setActiveIntegration(null)}
                                                    initialError={integrationError}
                                                />
                                            ) : (
                                                <LencoIntegration
                                                    onBack={() => setActiveIntegration(null)}
                                                />
                                            )}
                                        </div>
                                    )}

                                    {/* Subscription & Billing Tab */}
                                    {activeTab === 'billing' && <SubscriptionBilling />}

                                    {/* MoneyWise API Tab */}
                                    {activeTab === 'api' && <DeveloperAPI />}

                                    {/* Investor payouts (investment companies only) */}
                                    {activeTab === 'investor-payouts' && <InvestorPayouts />}
                                    {activeTab === 'tap' && <TapToPay />}

                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </Layout>
    );
};
