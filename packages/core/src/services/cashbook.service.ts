import { apiFetch, apiJson } from '../api/apiFetch';

export interface CashbookEntry {
    id: string;
    date: string;
    description: string;
    debit: number;
    credit: number;
    balance_after: number;
    entry_type: 'DISBURSEMENT' | 'RETURN' | 'ADJUSTMENT' | 'OPENING_BALANCE' | 'CLOSING_BALANCE' | 'INFLOW' | 'EXPENSE';
    account_type: 'CASH' | 'AIRTEL_MONEY' | 'BANK' | 'MONEYWISE_WALLET';
    requisition_id?: string;
    created_by?: string;
    status?: 'PENDING' | 'COMPLETED' | 'ACCOUNTED' | 'UNACCOUNTED';
    reference_number?: string;
    account_id?: string;
    /** Set when the transaction is tagged as part of a debt (loan received, repayment made, ...). */
    debt_id?: string | null;
    debt_tag?: string | null;
    external_reference?: string;
    organization_id?: string;
    accounts?: { id: string; name: string; code: string };
    qb_sync_status?: 'PENDING' | 'SUCCESS' | 'FAILED' | 'SKIPPED';
    qb_sync_error?: string;
    qb_sync_at?: string;
    qb_purchase_id?: string;
    qb_deposit_id?: string;
    requisitions?: {
        id: string;
        reference_number: string;
        status: string;
        description: string;
        actual_total: number;
        requestor: { name: string };
        disbursements: any[];
        type?: string;
        department?: string;
        audit_score?: number;
        qb_sync_status?: 'PENDING' | 'SUCCESS' | 'FAILED' | 'SKIPPED';
        qb_sync_error?: string;
        qb_sync_at?: string;
        line_items?: Array<{
            id: string;
            description: string;
            quantity: number;
            unit_price: number;
            estimated_amount: number;
            actual_amount?: number;
            account_id?: string;
            accounts?: {
                id: string;
                code: string;
                name: string;
            };
        }>;
    };
    users?: { name: string };
    mf_payment_channel?: string;
    sender_name?: string;
    sender_phone?: string;
}

export interface CashbookSummary {
    openingBalance: number;
    totalReceipts: number;
    totalPayments: number;
    closingBalance: number;
    netMovement: number;
}

export interface ManualEntryResult {
    entryId: string;
    referenceNumber: string | null;
    direction: 'IN' | 'OUT';
    amount: number;
    date: string;
    externalWallet: { id: string; name: string };
    category: { id: string; code: string; name: string; emoji: string | null; source: 'USER' | 'AI'; reasoning: string | null; confidence: number | null } | null;
}

export interface TransferOptions {
    direction: 'IN' | 'OUT';
    linked: boolean;
    /** Marked as a transfer, the other side not in yet. */
    waiting: boolean;
    accounts: { id: string; name: string; kind: 'WALLET' | 'EXTERNAL'; matches: { id: string; date: string; description: string; amount: number }[] }[];
}

export interface HeldPerson { name: string; purpose: string | null; held: number; lastAt: string }

export const cashbookService = {
    async getEntries(filters?: {
        startDate?: string;
        endDate?: string;
        entryType?: string;
        accountType?: string;
        walletId?: string;
        limit?: number;
    }) {
        const params = new URLSearchParams();

        if (filters?.startDate) params.append('startDate', filters.startDate);
        if (filters?.endDate) params.append('endDate', filters.endDate);
        if (filters?.entryType) params.append('entryType', filters.entryType);
        if (filters?.accountType) params.append('accountType', filters.accountType);
        if (filters?.walletId) params.append('walletId', filters.walletId);
        if (filters?.limit) params.append('limit', filters.limit.toString());

        const response = await apiFetch(`/cashbook?${params.toString()}`);
        return response.json();
    },

    /** Books this org's recent PENDING deposits that Lenco reports as paid (pull-to-refresh). */
    async settlePending(): Promise<{ checked: number; finalized: number }> {
        return apiJson('/cashbook/settle-pending', { method: 'POST', body: JSON.stringify({}) });
    },

    /**
     * One-round-trip payload for the Wallet page: entries for the selected
     * account/wallet, its balance, all three external balances, the wallet
     * list, and the org-wide recent samples powering the "new" dots.
     */
    async getOverview(filters?: {
        startDate?: string;
        endDate?: string;
        accountType?: string;
        walletId?: string;
    }): Promise<{
        entries: any[];
        balance: number;
        externalBalances: Record<string, number>;
        additionalExternalAccounts?: { id: string; name: string; provider_type?: string | null; provider_name?: string | null }[];
        wallets: any[];
        recent: { moneywise: any[]; external: any[] };
    }> {
        const params = new URLSearchParams();
        if (filters?.startDate) params.append('startDate', filters.startDate);
        if (filters?.endDate) params.append('endDate', filters.endDate);
        if (filters?.accountType) params.append('accountType', filters.accountType);
        if (filters?.walletId) params.append('walletId', filters.walletId);

        const response = await apiFetch(`/cashbook/overview?${params.toString()}`);
        return response.json();
    },

    async getBalance(accountType: string = 'CASH', organizationId?: string, walletId?: string) {
        const params = new URLSearchParams({ accountType });
        if (organizationId) params.append('organizationId', organizationId);
        if (walletId) params.append('walletId', walletId);

        const response = await apiFetch(`/cashbook/balance?${params.toString()}`);
        const data = await response.json();
        return data.balance;
    },


    async getSummary(startDate: string, endDate: string, accountType: string = 'CASH', walletId?: string) {
        const params = new URLSearchParams({ startDate, endDate, accountType });
        if (walletId) params.append('walletId', walletId);
        const response = await apiFetch(`/cashbook/summary?${params.toString()}`);
        return response.json();
    },

    async reconcile(physicalCount: number, denominations?: any, notes?: string, accountType: string = 'CASH') {
        const response = await apiFetch('/cashbook/reconcile', {
            method: 'POST',
            body: JSON.stringify({ physicalCount, denominations, notes, accountType }),
        });
        return response.json();
    },

    async returnCash(requisitionId: string, amount: number, description?: string) {
        const response = await apiFetch('/cashbook/return', {
            method: 'POST',
            body: JSON.stringify({ requisitionId, amount, description }),
        });
        return response.json();
    },

    async closeBook(physicalCount: number, date: string, notes?: string, accountType: string = 'CASH', walletId?: string) {
        const response = await apiFetch('/cashbook/close', {
            method: 'POST',
            body: JSON.stringify({ physicalCount, date, notes, accountType, walletId }),
        });
        return response.json();
    },

    async logInflow(data: {
        personName: string;
        purpose: string;
        contactDetails: string;
        date: string;
        amount: number;
        denominations: any;
        accountType?: string;
    }) {
        const response = await apiFetch('/cashbook/inflow', {
            method: 'POST',
            body: JSON.stringify(data),
        });
        return response.json();
    },

    async recordManualSale(payload: {
        items: Array<{ id?: string; quantity: number; price: number; check_in?: string; check_out?: string; custom?: boolean; name?: string; income_account_id?: string | null }>;
        amount: number;
        paymentDate: string;
        accountType: 'CASH' | 'AIRTEL_MONEY' | 'BANK';
        methodLabel: string;
        customerName: string;
        customerPhone: string;
    }): Promise<{ reference: string; referenceNumber: string | null; amount: number; entryId: string | null }> {
        const response = await apiFetch('/cashbook/manual-sale', {
            method: 'POST',
            body: JSON.stringify(payload),
        });
        return response.json();
    },

    async logWalletDepositIntent(reference: string, purpose: string, amount: number, walletId?: string) {
        const response = await apiFetch('/cashbook/wallet-deposit-intent', {
            method: 'POST',
            body: JSON.stringify({ reference, purpose, amount, walletId }),
        });
        return response.json();
    },

    async classifyBulk(requisitionIds?: string[]) {
        const response = await apiFetch('/cashbook/classify-bulk', {
            method: 'POST',
            body: JSON.stringify({ requisitionIds }),
        });
        return response.json();
    },

    async postToQuickBooks(entryId: string, accountId: string) {
        const response = await apiFetch('/cashbook/post-to-qb', {
            method: 'POST',
            body: JSON.stringify({ entryId, accountId }),
        });
        return response.json();
    },

    /** AI picks the category for ONE entry from the org's own chart of accounts (income for money in, expense for money out). */
    async classifyEntry(entryId: string): Promise<{
        classified: boolean;
        account?: { id: string; code: string | null; name: string };
        confidence?: number;
        reasoning?: string | null;
        message?: string;
    }> {
        return apiJson(`/cashbook/${entryId}/classify`, { method: 'POST', body: JSON.stringify({}) });
    },

    /** Money that only passes through: not income or spending, and no longer waiting to be classified. */
    /** The person's other accounts, each with the records that look like the other side of this entry. */
    transferOptions(entryId: string): Promise<TransferOptions> {
        return apiJson(`/cashbook/${entryId}/transfer-options`);
    },

    /** This money moved between two of their own accounts. */
    markTransfer(entryId: string, walletId: string, counterpartEntryId?: string): Promise<{ status: 'LINKED' | 'CREATED' | 'WAITING'; fee: number }> {
        return apiJson(`/cashbook/${entryId}/transfer`, { method: 'POST', body: JSON.stringify({ walletId, counterpartEntryId }) });
    },

    undoTransfer(entryId: string): Promise<{ unlinked: boolean }> {
        return apiJson(`/cashbook/${entryId}/transfer`, { method: 'DELETE' });
    },

    /** The people money has been held for, and how much is still held for each. */
    async heldMoney(): Promise<HeldPerson[]> {
        return (await apiJson<{ people: HeldPerson[] }>('/cashbook/held-money')).people;
    },

    markPassThrough(entryId: string): Promise<{ success: boolean }> {
        return apiJson(`/cashbook/${entryId}/pass-through`, { method: 'POST', body: JSON.stringify({}) });
    },

    async updateAccount(entryId: string, accountId: string) {
        const response = await apiFetch(`/cashbook/${entryId}/account`, {
            method: 'PATCH',
            body: JSON.stringify({ accountId }),
        });
        return response.json();
    },

    /** Changes only the wording of an entry; its category and status stay as they are. */
    describeEntry(entryId: string, description: string): Promise<{ success: boolean }> {
        return apiJson(`/cashbook/${entryId}/description`, { method: 'PATCH', body: JSON.stringify({ description }) });
    },

    async narrateEntry(entryId: string, description: string, accountId?: string) {
        const response = await apiFetch(`/cashbook/${entryId}/narrate`, {
            method: 'PATCH',
            body: JSON.stringify({ description, accountId }),
        });
        return response.json();
    },

    /** `forDisbursement` also lists the business's Card Wallet (id "CARD_WALLET"), which pays out to mobile money numbers only. */
    async getWallets(opts?: { forDisbursement?: boolean }) {
        const response = await apiFetch(`/cashbook/wallets${opts?.forDisbursement ? '?for=disbursement' : ''}`);
        return response.json();
    },

    async createWallet(name: string, qbAccountId?: string, qbAccountName?: string) {
        const response = await apiFetch('/cashbook/wallets', {
            method: 'POST',
            body: JSON.stringify({ name, qbAccountId, qbAccountName }),
        });
        return response.json();
    },

    async transfer(sourceWalletId: string, destinationWalletId: string, amount: number, description?: string) {
        const response = await apiFetch('/cashbook/wallets/transfer', {
            method: 'POST',
            body: JSON.stringify({ sourceWalletId, destinationWalletId, amount, description }),
        });
        return response.json();
    },

    // Records the cash-side outflow of a Transfer to MoneyWise, AFTER the funding
    // Lenco deposit (reference) has cleared. Idempotent on the reference.
    async transferToWallet(amount: number, reference: string, sourceAccountType: 'CASH' | 'AIRTEL_MONEY' | 'BANK' = 'CASH', walletName?: string) {
        const response = await apiFetch('/cashbook/transfer-to-wallet', {
            method: 'POST',
            body: JSON.stringify({ amount, reference, sourceAccountType, walletName }),
        });
        return response.json();
    },

    /** Records a transaction that happened on an external account; the server's AI picks the category. */
    async recordManualEntry(payload: {
        direction: 'IN' | 'OUT'; amount: number; description: string; date?: string; externalWalletId: string; accountId?: string;
        /** Phone-generated id: makes a retry of the same entry safe (booked once). */
        clientId?: string;
    }): Promise<ManualEntryResult> {
        const response = await apiFetch('/cashbook/manual-entry', { method: 'POST', body: JSON.stringify(payload) });
        return response.json();
    },

    /** Changes the category (chart-of-accounts row) an entry is booked to. */
    async setEntryAccount(entryId: string, accountId: string) {
        const response = await apiFetch(`/cashbook/${entryId}/account`, { method: 'PATCH', body: JSON.stringify({ accountId }) });
        return response.json();
    },

    async getExternalWallets() {
        const response = await apiFetch('/cashbook/external-wallets');
        return response.json();
    },

    async createExternalWallet(payload: { name: string; providerType: string; providerName?: string; qbAccountId?: string }) {
        const response = await apiFetch('/cashbook/external-wallets', {
            method: 'POST',
            body: JSON.stringify(payload),
        });
        return response.json();
    },

    async deleteExternalWallet(id: string) {
        const response = await apiFetch(`/cashbook/external-wallets/${id}`, {
            method: 'DELETE',
        });
        return response.json();
    },

    async previewStatementImport(id: string, rows: any[]) {
        const response = await apiFetch(`/cashbook/external-wallets/${id}/import-preview`, {
            method: 'POST',
            body: JSON.stringify({ rows }),
        });
        return response.json();
    },

    async importStatement(id: string, items: any[]) {
        const response = await apiFetch(`/cashbook/external-wallets/${id}/import-statement`, {
            method: 'POST',
            body: JSON.stringify({ items }),
        });
        return response.json();
    }
};
