import { apiJson } from '../api/apiFetch';

let banksSessionCache: any = null;

export const lencoService = {
    /** Pull this organization's Lenco transactions into the ledger right now (the "Cycle" button). */
    syncNow(): Promise<any> {
        return apiJson('/lenco/sync-now', { method: 'POST', body: JSON.stringify({}) });
    },

    getAccounts(): Promise<any> {
        return apiJson('/lenco/accounts');
    },

    provisionOrganizationSubaccount(organizationId: string): Promise<any> {
        return apiJson(`/lenco/organizations/${organizationId}/provision`, { method: 'POST' });
    },

    getAvailableAccounts(): Promise<any> {
        return apiJson('/lenco/available-accounts');
    },

    /**
     * Connects the business's own Lenco wallet with its keys, the way Master Fees does: public key, secret key and (optionally) the Account ID.
     * The server asks Lenco which accounts the secret key can see. When there are several (or none) it answers 409 with `needsAccountId`
     * and the `accounts` to choose from; read them from the thrown error's `data`.
     */
    connectWithKeys(input: { publicKey: string; secretKey: string; accountId?: string }): Promise<{ connected: true; accountId: string; accountName: string | null; balance: number | null; currency: string | null; message: string }> {
        return apiJson('/lenco/connect', { method: 'POST', body: JSON.stringify(input) });
    },

    /** Reads the live balance of the saved Lenco link ("Check"). */
    checkConnection(): Promise<{ connected: true; accountId: string; balance: number | null; currency: string | null; message: string }> {
        return apiJson('/lenco/connection');
    },

    linkOrganizationSubaccount(organizationId: string, lencoSubaccountId: string): Promise<any> {
        return apiJson(`/lenco/organizations/${organizationId}/link`, {
            method: 'POST',
            body: JSON.stringify({ lenco_subaccount_id: lencoSubaccountId }),
        });
    },

    verifyStatus(reference: string, transactionId?: string, organizationId?: string): Promise<any> {
        const params = new URLSearchParams();
        if (transactionId) params.append('transactionId', transactionId);
        if (organizationId) params.append('organizationId', organizationId);
        const qs = params.toString();
        return apiJson(`/lenco/verify-status/${reference}${qs ? `?${qs}` : ''}`);
    },

    getReconciliationSummary(organizationId: string): Promise<any> {
        return apiJson(`/lenco/reconcile/${organizationId}`);
    },

    // Callers fetch the list once when a screen opens and swallow errors, so a single dropped
    // request (flaky network, cold API) used to leave the bank dropdown empty until a reload.
    // Retry a few times, and keep a good list for the session.
    async getBanks(): Promise<any> {
        if (banksSessionCache) return banksSessionCache;
        let lastErr: any;
        for (let attempt = 0; attempt < 4; attempt++) {
            try {
                const list = await apiJson('/lenco/banks');
                const rows = Array.isArray(list) ? list : (list?.data || []);
                if (rows.length) banksSessionCache = list;
                return list;
            } catch (err) {
                lastErr = err;
                await new Promise(r => setTimeout(r, 500 * (attempt + 1)));
            }
        }
        throw lastErr;
    },

    resolveBankAccount(accountNumber: string, bankId: string, organizationId?: string): Promise<any> {
        // x-organization-id lets the public pay portal resolve against a specific
        // merchant's Lenco credentials while unauthenticated.
        return apiJson('/lenco/resolve-bank', {
            method: 'POST',
            headers: organizationId ? { 'x-organization-id': organizationId } : {},
            body: JSON.stringify({ accountNumber, bankId }),
        });
    },

    resolveMobileMoney(phone: string, operator: string, organizationId?: string): Promise<any> {
        return apiJson('/lenco/resolve-momo', {
            method: 'POST',
            headers: organizationId ? { 'x-organization-id': organizationId } : {},
            body: JSON.stringify({ phone, operator }),
        });
    },

    verifyDisbursementStatus(requisitionId: string): Promise<any> {
        return apiJson(`/requisitions/${requisitionId}/verify-disbursement`);
    },

    /**
     * The own-UX mobile-money checkout used by QuickPay/PublicPaymentLink —
     * server-initiates the Lenco collection directly rather than opening
     * Lenco's JS checkout widget (browser-only, no native equivalent).
     * Wallet-scoped, not auth-scoped (`initiatePublicMobileMoneyCollection`
     * resolves the organization from `walletId` itself), so it's exactly as
     * safe to call authenticated with the caller's own wallet as it is
     * unauthenticated from the public payment portal.
     */
    initiateMobileMoneyCollection(params: {
        reference: string; amount: number; phone: string; operator: string; walletId: string;
    }, opts: { signal?: AbortSignal } = {}): Promise<{ success: boolean; data: { status: string } }> {
        return apiJson('/lenco/public-collection/mobile-money', {
            method: 'POST',
            body: JSON.stringify(params),
            signal: opts.signal,
        });
    },

    /**
     * Logs the PENDING ledger intent for a wallet-scoped deposit before the
     * mobile-money charge is fired — must be called first, same order the
     * QuickLink/POS checkout uses. Public/wallet-scoped so it works for a
     * destination wallet the caller doesn't belong to (e.g. investing into
     * another organization).
     */
    logPublicWalletDepositIntent(reference: string, purpose: string, amount: number, walletId: string): Promise<any> {
        return apiJson('/lenco/public-wallet-deposit-intent', {
            method: 'POST',
            body: JSON.stringify({ reference, purpose, amount, walletId }),
        });
    },

    /** Server-held long-poll (holds up to ~22s) — call in a loop until `verified`. */
    longPollCollectionStatus(reference: string, organizationId: string, opts: { signal?: AbortSignal } = {}): Promise<{
        verified: boolean; status?: string; message?: string; completedAt?: string; initiatedAt?: string; referenceNumber?: string;
    }> {
        return apiJson(`/lenco/public-collection-longpoll/${reference}?organizationId=${organizationId}`, { signal: opts.signal });
    },

    /** Idempotent — writes the ledger entry once Lenco has confirmed the collection. */
    finalizeCollection(reference: string, organizationId: string, opts: { signal?: AbortSignal } = {}): Promise<any> {
        return apiJson(`/lenco/public-collection-finalize/${reference}?organizationId=${organizationId}`, { method: 'POST', signal: opts.signal });
    },

    cancelCollection(reference: string): Promise<any> {
        return apiJson('/lenco/public-collection/cancel', {
            method: 'POST',
            body: JSON.stringify({ reference }),
        });
    },

    getSaleReceiptDetails(entryId: string): Promise<any> {
        return apiJson(`/lenco/sale-receipt/${entryId}`);
    },

    /**
     * Estimated payout fee, from the Lenco V2 actuals for Zambia. Pure
     * arithmetic — no network — so it works offline and in the native app
     * unchanged.
     */
    calculatePayoutFee(amount: number, type: 'MOBILE_MONEY' | 'BANK' | 'MONEYWISE' | 'MONEYWISE_PAY' | string): number {
        // MoneyWise Pay (wallet-to-wallet) is an on-us Lenco transfer: nothing is charged to the sender. Mirrors the
        // API's calculatePayoutFee — without this the apps quoted a K8.50–K20 fee (and demanded that much extra
        // balance) for a transfer that costs nothing.
        const t = String(type || '').toUpperCase();
        if (t === 'MONEYWISE' || t === 'MONEYWISE_PAY') return 0;
        if (amount <= 150) return 8.50;
        if (amount <= 300) return 10.00;
        if (amount <= 501) return 11.00;
        if (amount <= 1000) return 12.00;
        if (amount <= 3000) return 15.00;
        if (amount <= 5000) return 18.00;
        return 20.00;
    },

    /**
     * Lipila's payout charge, taken from the Card Wallet on top of the amount: 1.5% rounded up to the cent, never less than K5 (a real K5 and
     * K10 bank payout each cost K5; same rule as Master Fees). Mirrors the API's payoutFee.
     */
    calculateLipilaPayoutFee(amount: number, _rail: 'mobile' | 'bank' = 'mobile'): number {
        const a = Number(amount);
        if (!(a > 0)) return 0;
        return Math.max(5, Math.ceil(a * 0.015 * 100 - 1e-9) / 100);
    },
};
