import { apiFetch, apiJson } from '../api/apiFetch';
import type { IdExtraction } from '../reference/investorOnboarding';

export interface InvestmentTarget {
    id: string;
    organizationId: string;
    walletId: string;
    displayName: string;
    category: string | null;
    description: string | null;
    logoUrl: string | null;
    /** Links this company to a catalog provider in the app (e.g. 'longhorn'). */
    providerKey: string | null;
    requiresAccount: boolean;
    /** Names offered in the application's "Sales Person" picker. */
    salesPeople: string[];
    factSheetUrl: string | null;
}

/** One company the person has invested with: what went in, what it is worth now, and the gain or loss. */
export interface PortfolioHolding {
    targetId: string;
    name: string;
    logoUrl: string | null;
    invested: number;
    currentValue: number;
    gain: number;
    /** Percent, negative for a loss. */
    gainPct: number;
    /** False until a current value has been recorded (the holding then shows as unchanged). */
    valued: boolean;
    valuedAt: string | null;
}

/** One time money was put into a fund. `confirmed` is false while the units are our own estimate. */
export interface FundPurchase { date: string; amount: number; units: number; price: number; confirmed: boolean; /** How much of this deposit has since been withdrawn. */ takenOut?: number }

/** What the person holds in one fund, worked out from the fund's real prices. */
export interface FundPosition {
    fundId: string; targetId: string; name: string; units: number; invested: number; averagePrice: number; latestNav: number; asOf: string; stale: boolean;
    value: number; gain: number; gainPct: number;
    /** Missing from servers older than December 2026. */
    purchases?: FundPurchase[];
}

export interface Portfolio {
    holdings: PortfolioHolding[];
    positions?: FundPosition[];
    totals: { invested: number; currentValue: number; gain: number; gainPct: number };
}

export interface WithdrawalPayout { bankName?: string; accountNumber?: string; accountName?: string }
export interface InvestmentWithdrawal {
    id: string; targetId: string; fundId: string; amount: number; everything: boolean; payout: WithdrawalPayout;
    /** PENDING until the money shows up in the investor's bank records, or they say it has. */
    status: 'PENDING' | 'CONFIRMED' | 'CANCELLED'; createdAt: string;
    receivedAmount: number | null; receivedOn: string | null; receivedVia: 'TRANSACTION' | 'STATEMENT' | 'MANUAL' | null; receivedAccount: string | null;
    /** True on the one read that found the money, so holdings can be refreshed. */
    justConfirmed?: boolean;
}

export type InvestorAccountStatus = 'PENDING_REVIEW' | 'INFO_REQUESTED' | 'ACTIVE' | 'REJECTED' | 'SUSPENDED';

/** The caller's account / application with one company. */
export interface MyInvestorAccount {
    id: string;
    targetId: string;
    source: 'REGISTERED' | 'CONNECTED';
    status: InvestorAccountStatus;
    accountNumber: string | null;
    reviewNote: string | null;
    createdAt: string;
    updatedAt: string;
}

export interface InvestorApplicationSummary {
    id: string;
    source: 'REGISTERED' | 'CONNECTED';
    status: InvestorAccountStatus;
    accountNumber: string | null;
    name: string | null;
    email: string | null;
    phone: string | null;
    hasPdf: boolean;
    emailSent: boolean;
    emailError: string | null;
    reviewNote: string | null;
    reviewedAt: string | null;
    createdAt: string;
    updatedAt: string;
}

export interface InvestorApplicationDetail extends Omit<InvestorApplicationSummary, 'name' | 'email' | 'phone' | 'hasPdf' | 'emailSent'> {
    applicant: Record<string, string> | null;
    /** The live NRC register check for the details in this application. */
    identityCheck?: { state: string; message: string; checkedAt?: string; reference?: string; differences?: string[] };
    documents: Record<string, { label: string; url: string | null }>;
    pdfUrl: string | null;
    declarationAcceptedAt: string | null;
    emailSentAt: string | null;
    investments: { id: string; reference: string; method: string; amount_paid: number; amount_received: number | null; status: string; product_name: string | null; created_at: string }[];
}

/** The person's reusable KYC details — saved once, submitted to any investment company in one tap. */
export interface KycProfile {
    exists: boolean;
    /** Everything a company needs is present and the uploads are still in storage. */
    complete: boolean;
    missing: string[];
    applicant: Record<string, string> | null;
    idType: string | null;
    documents: Record<string, string>;
    /** Short-lived links for previewing the uploads. */
    documentUrls: Record<string, string | null>;
    updatedAt: string | null;
}

export interface PayoutSettings {
    isInvestmentCompany: boolean;
    bankName: string | null;
    branch: string | null;
    accountNumber: string | null;
    accountName: string | null;
    forwardDeposits: boolean;
    proofOfPaymentEmail: string | null;
}

/**
 * Real (non-demo) investment targets — organizations that can receive actual
 * money through the Invest feature, via mobile money (existing wallet-scoped
 * Lenco collection, see lencoService) or an internal MoneyWise wallet
 * transfer (walletTransfer below).
 */
export const investmentService = {
    async getTargets(): Promise<InvestmentTarget[]> {
        const response = await apiFetch('/investments/targets');
        return response.json();
    },

    async walletTransfer(sourceWalletId: string, targetId: string, amount: number, description?: string, productName?: string) {
        const response = await apiFetch('/investments/wallet-transfer', {
            method: 'POST',
            body: JSON.stringify({ sourceWalletId, targetId, amount, description, productName }),
        });
        return response.json();
    },

    /** Registers a mobile-money investment before payment so the books can follow it automatically. */
    async recordIntent(reference: string, investmentTargetId: string, amount: number, productName?: string) {
        const response = await apiFetch('/investments/intents', {
            method: 'POST',
            body: JSON.stringify({ reference, investmentTargetId, amount, productName }),
        });
        return response.json();
    },

    /** Asks the server to book a paid investment now instead of waiting for its next sweep. */
    async confirm(reference: string) {
        const response = await apiFetch(`/investments/confirm/${encodeURIComponent(reference)}`, { method: 'POST' });
        return response.json();
    },

    // ── Investor accounts ────────────────────────────────────────────────────

    /** The caller's account or application with each company they have approached. */
    getPortfolio(): Promise<Portfolio> {
        return apiJson<Portfolio>('/investments/portfolio');
    },
    getWithdrawals(): Promise<InvestmentWithdrawal[]> {
        return apiJson<InvestmentWithdrawal[]>('/investments/withdrawals');
    },
    /** The bank account registered with a company, which is where it pays. Empty when MoneyWise doesn't hold it. */
    getRegisteredBank(targetId: string): Promise<{ bank: WithdrawalPayout }> {
        return apiJson(`/investments/withdrawals/bank/${encodeURIComponent(targetId)}`);
    },
    /** Emails the company a request to take money out. Nothing moves until the company pays. */
    requestWithdrawal(body: { fundId: string; amount: number; everything: boolean }): Promise<InvestmentWithdrawal> {
        return apiJson('/investments/withdrawals', { method: 'POST', body: JSON.stringify(body) });
    },
    closeWithdrawal(id: string, action: 'CONFIRM' | 'CANCEL' | 'REOPEN'): Promise<InvestmentWithdrawal> {
        return apiJson(`/investments/withdrawals/${encodeURIComponent(id)}/close`, { method: 'POST', body: JSON.stringify({ action }) });
    },
    /** Records what one holding is worth today (there is no live price feed from the companies). */
    setHoldingValue(targetId: string, value: number): Promise<PortfolioHolding> {
        return apiJson<PortfolioHolding>(`/investments/portfolio/${encodeURIComponent(targetId)}/value`, { method: 'PUT', body: JSON.stringify({ value }) });
    },
    getMyAccounts(): Promise<MyInvestorAccount[]> {
        return apiJson<MyInvestorAccount[]>('/investments/my-accounts');
    },

    /** Links an account number the investor already holds with the company. */
    connectAccount(targetId: string, accountNumber: string): Promise<MyInvestorAccount> {
        return apiJson('/investments/accounts/connect', { method: 'POST', body: JSON.stringify({ targetId, accountNumber }) });
    },

    /** Submits the onboarding application (the API builds the PDF and emails the company). */
    applyForAccount(payload: { targetId: string; applicant: Record<string, string>; documents: Record<string, string>; declaration: boolean }): Promise<MyInvestorAccount> {
        return apiJson('/investments/accounts/apply', { method: 'POST', body: JSON.stringify(payload) });
    },

    getKycProfile(): Promise<KycProfile> {
        return apiJson<KycProfile>('/investments/kyc-profile');
    },

    saveKycProfile(body: { applicant: Record<string, string>; idType: string; documents: Record<string, string> }): Promise<KycProfile> {
        return apiJson<KycProfile>('/investments/kyc-profile', { method: 'PUT', body: JSON.stringify(body) });
    },

    /** One-click: submits the saved KYC profile to a company. */
    applyWithKycProfile(payload: { targetId: string; declaration: boolean; salesPerson?: string }): Promise<MyInvestorAccount> {
        return apiJson('/investments/accounts/apply-with-kyc', { method: 'POST', body: JSON.stringify(payload) });
    },

    /** Has the server's AI read an uploaded ID (already in storage) and return what it could extract. */
    extractIdDetails(path: string, idType: string): Promise<IdExtraction> {
        return apiJson('/investments/accounts/extract-id', { method: 'POST', body: JSON.stringify({ path, idType }) });
    },

    // Company side (CRM → Investors)
    listApplications(status?: string): Promise<InvestorApplicationSummary[]> {
        return apiJson(`/investments/applications${status ? `?status=${encodeURIComponent(status)}` : ''}`);
    },
    getApplication(id: string): Promise<InvestorApplicationDetail> {
        return apiJson(`/investments/applications/${id}`);
    },
    reviewApplication(id: string, body: { status: InvestorAccountStatus; accountNumber?: string; note?: string }) {
        return apiJson(`/investments/applications/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
    },
    getPayoutSettings(): Promise<PayoutSettings> {
        return apiJson('/investments/payout-settings');
    },
    savePayoutSettings(body: { bankName: string; branch?: string; accountNumber: string; accountName?: string; forwardDeposits: boolean }): Promise<PayoutSettings> {
        return apiJson('/investments/payout-settings', { method: 'PUT', body: JSON.stringify(body) });
    },
};
