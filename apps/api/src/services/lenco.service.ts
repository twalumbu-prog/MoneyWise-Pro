import axios from 'axios';
import './lencoBlock'; // watches for Cloudflare block pages on every Lenco call

export interface LencoAccountResolution {
    accountName: string;
    accountNumber: string;
    bankName?: string;
}

export interface LencoPayoutRequest {
    amount: number;
    reference: string;
    account_number: string;
    bank_code: string;
    account_name: string;
    description: string;
}

/**
 * Turn Lenco's free-text `reasonForFailure` (present on a collection/transaction
 * once status is "failed" — see https://lenco-api.readme.io) into a stable code
 * plus a customer-facing message. Lenco doesn't document an enumerated set of
 * reason strings, so this matches on the substrings observed in practice; any
 * unrecognized reason still surfaces Lenco's own text (better than a generic
 * "declined") and a missing reason falls back to today's generic copy.
 */
export function classifyLencoFailureReason(rawReason: string | null | undefined): { code: string; message: string } {
    const raw = (rawReason || '').trim();
    const lower = raw.toLowerCase();

    if (/insufficient/.test(lower)) {
        return { code: 'insufficient_funds', message: 'Insufficient funds. Please top up your mobile money account and try again.' };
    }
    if (/pin/.test(lower)) {
        return { code: 'invalid_pin', message: 'Incorrect PIN entered on the mobile money prompt. Please try again.' };
    }
    if (/timeout|timed out|expir/.test(lower)) {
        return { code: 'prompt_expired', message: 'The prompt expired before it was approved. Please try again.' };
    }
    if (/cancel|declin|reject|not approved/.test(lower)) {
        return { code: 'declined', message: 'The payment was declined on your phone.' };
    }
    if (raw) {
        // Unrecognized but Lenco gave us something specific — show it verbatim
        // rather than masking it with a generic message.
        return { code: 'failed', message: raw };
    }
    return { code: 'declined', message: 'The payment was declined or not approved on your phone.' };
}

export class LencoService {
    private static readonly BASE_URL = 'https://api.lenco.co/access/v2';
    private static readonly SECRET_KEY = process.env.LENCO_SECRET_KEY;

    private static getHeaders(secretKey?: string) {
        return {
            'Authorization': `Bearer ${secretKey || this.SECRET_KEY}`,
            'Content-Type': 'application/json',
            'Accept': 'application/json'
        };
    }

    /**
     * Resolve account details (Bank Account)
     */
    static async resolveBankAccount(accountNumber: string, bankId: string, secretKey?: string): Promise<LencoAccountResolution> {
        try {
            const response = await axios.post(`${this.BASE_URL}/resolve/bank-account`, {
                accountNumber,
                bankId
            }, {
                headers: this.getHeaders(secretKey)
            });
            // V2 response structure: data: { accountName, accountNumber, bank: { name, ... } }
            const data = response.data.data;
            return {
                accountName: data.accountName,
                accountNumber: data.accountNumber,
                bankName: data.bank?.name
            };
        } catch (error: any) {
            console.error('Lenco bank resolution failed:', error.response?.data || error.message);
            throw new Error(error.response?.data?.message || 'Failed to resolve bank account');
        }
    }

    /**
     * Resolve account details (Mobile Money)
     */
    static async resolveMobileMoney(phone: string, operator: string, secretKey?: string): Promise<LencoAccountResolution> {
        try {
            const response = await axios.post(`${this.BASE_URL}/resolve/mobile-money`, {
                phone,
                operator,
                country: 'zm'
            }, {
                headers: this.getHeaders(secretKey)
            });
            const data = response.data.data;
            return {
                accountName: data.accountName,
                accountNumber: data.phone
            };
        } catch (error: any) {
            console.error('Lenco mobile money resolution failed:', error.response?.data || error.message);
            const resolveError: any = new Error(error.response?.data?.message || 'Failed to resolve mobile money account');
            // 4xx from Lenco = the number itself was rejected (not an outage); callers can map it to a 400.
            // A block page says nothing about the number, so it counts as an outage.
            resolveError.upstreamStatus = ['CLOUDFLARE_BLOCK', 'LENCO_IP'].includes(error.response?.data?.errorCode) ? 503 : error.response?.status;
            throw resolveError;
        }
    }

    /**
     * Create a payout (Transfer) - Mobile Money
     */
    static async createMobileMoneyPayout(payout: {
        amount: number,
        reference: string,
        phone: string,
        operator: string,
        narration: string
    }, subaccountId: string, secretKey?: string) {
        try {
            const body = {
                accountId: subaccountId, // debit account
                amount: payout.amount,
                reference: payout.reference,
                phone: payout.phone,
                operator: payout.operator,
                country: 'zm',
                narration: payout.narration
            };

            // Bounded so one slow payout cannot eat a whole batch's time budget. A
            // timeout here does NOT mean the transfer failed — callers must re-check
            // by reference before reporting a failure to the user.
            const response = await axios.post(`${this.BASE_URL}/transfers/mobile-money`, body, {
                headers: this.getHeaders(secretKey),
                timeout: 20000
            });
            return response.data.data;
        } catch (error: any) {
            console.error('Lenco payout creation failed:', error.response?.data || error.message);
            const payoutError: any = new Error(error.response?.data?.message || 'Failed to initiate transfer');
            // No HTTP response (timeout / dropped connection) or a 5xx: Lenco may well have
            // accepted the transfer. Callers must treat this as "unknown", not "failed".
            payoutError.upstreamStatus = error.response?.status;
            payoutError.outcomeUnknown = !error.response || error.response.status >= 500;
            throw payoutError;
        }
    }

    /**
     * Create a payout (Transfer) - Bank Account
     */
    static async createBankPayout(payout: {
        amount: number,
        reference: string,
        accountNumber: string,
        bankId: string,
        narration: string
    }, subaccountId: string, secretKey?: string) {
        try {
            const body = {
                accountId: subaccountId,
                amount: payout.amount,
                reference: payout.reference,
                accountNumber: payout.accountNumber,
                bankId: payout.bankId,
                country: 'zm',
                narration: payout.narration
            };

            // See createMobileMoneyPayout: a timeout is not a failed transfer.
            const response = await axios.post(`${this.BASE_URL}/transfers/bank-account`, body, {
                headers: this.getHeaders(secretKey),
                timeout: 20000
            });
            return response.data.data;
        } catch (error: any) {
            console.error('Lenco bank payout creation failed:', error.response?.data || error.message);
            const payoutError: any = new Error(error.response?.data?.message || 'Failed to initiate bank transfer');
            // No HTTP response (timeout / dropped connection) or a 5xx: Lenco may well have
            // accepted the transfer. Callers must treat this as "unknown", not "failed".
            payoutError.upstreamStatus = error.response?.status;
            payoutError.outcomeUnknown = !error.response || error.response.status >= 500;
            throw payoutError;
        }
    }

    /**
     * Transfer to another Lenco merchant by till/merchant number.
     *
     * Used to auto-sweep the MoneyWise platform commission out of the collecting
     * sub-account into the MoneyWise settlement merchant account (Blue Opus). Both
     * accounts live under the same master Lenco account, so this is an on-us move.
     *
     * POST /transfers/lenco-merchant
     *   { accountId (source/debit), amount, reference, tillNumber, narration }
     */
    static async transferToLencoMerchant(payout: {
        amount: number,
        reference: string,
        tillNumber: string,
        narration: string
    }, sourceAccountId: string, secretKey?: string) {
        try {
            const body = {
                accountId: sourceAccountId,
                amount: payout.amount,
                reference: payout.reference,
                tillNumber: payout.tillNumber,
                narration: payout.narration
            };

            const response = await axios.post(`${this.BASE_URL}/transfers/lenco-merchant`, body, {
                headers: this.getHeaders(secretKey)
            });
            return response.data.data;
        } catch (error: any) {
            console.error('Lenco merchant transfer failed:', error.response?.data || error.message);
            throw new Error(error.response?.data?.message || 'Failed to initiate merchant transfer');
        }
    }

    /** Lenco account details (type, name, tillNumber, balances) — read-only. */
    static async getAccountDetails(accountId: string, secretKey?: string) {
        try {
            const response = await axios.get(`${this.BASE_URL}/accounts/${accountId}`, {
                headers: this.getHeaders(secretKey),
                timeout: 20000
            });
            return response.data.data;
        } catch (error: any) {
            console.error('Lenco account details failed:', error.response?.data || error.message);
            throw new Error(error.response?.data?.message || 'Failed to fetch account details');
        }
    }

    /**
     * Get account balance
     */
    static async getAccountBalance(accountId: string, secretKey?: string) {
        try {
            const response = await axios.get(`${this.BASE_URL}/accounts/${accountId}/balance`, {
                headers: this.getHeaders(secretKey),
                timeout: 20000
            });
            return response.data.data;
        } catch (error: any) {
            console.error('Lenco balance check failed:', error.response?.data || error.message);
            throw new Error(error.response?.data?.message || 'Failed to fetch balance');
        }
    }

    /**
     * Get transaction by ID
     */
    static async getTransactionById(transactionId: string, secretKey?: string) {
        try {
            const response = await axios.get(`${this.BASE_URL}/transactions/${transactionId}`, {
                headers: this.getHeaders(secretKey)
            });
            return response.data.data;
        } catch (error: any) {
            console.error('Lenco transaction fetch failed:', error.response?.data || error.message);
            throw new Error(error.response?.data?.message || 'Failed to fetch transaction details');
        }
    }

    /**
     * List transactions for an account
     */
    static async getAccountTransactions(accountId: string, params: { from?: string; to?: string; type?: string; search?: string; page?: number } = {}, secretKey?: string) {
        try {
            const response = await axios.get(`${this.BASE_URL}/transactions`, {
                headers: this.getHeaders(secretKey),
                timeout: 20000,
                params: {
                    ...params,
                    accountId
                }
            });
            return response.data;
        } catch (error: any) {
            console.error('Lenco transactions list failed:', error.response?.data || error.message);
            throw new Error(error.response?.data?.message || 'Failed to list transactions');
        }
    }

    /**
     * Check transfer/payout status
     */
    static async getTransferStatus(reference: string, secretKey?: string) {
        try {
            const response = await axios.get(`${this.BASE_URL}/transfers/status/${reference}`, {
                headers: this.getHeaders(secretKey)
            });
            return response.data.data;
        } catch (error: any) {
            const lencoError = error.response?.data;
            const status = error.response?.status;
            
            // 1. Handle Not Found (Safe for idempotency check)
            if (status === 404 || lencoError?.message === 'Transfer was not found' || lencoError?.errorCode === '11') {
                return null;
            }

            // 2. Handle Blocked/Forbidden (e.g. Cloudflare)
            if (status === 403) {
                console.error(`[Lenco] Request blocked (403). Possible Cloudflare challenge. Ref: ${reference}`);
                throw new Error('Access to Lenco API was blocked by security filters. Please try again later.');
            }

            // 3. Handle other errors
            console.error(`[Lenco] Status check failed for ${reference}:`, lencoError || error.message);
            const errorMessage = typeof lencoError === 'string' ? lencoError : (lencoError?.message || error.message);
            throw new Error(`Lenco API error: ${errorMessage}`);
        }

    }


    /**
     * Get transfer details by Lenco ID
     */
    static async getTransferById(transferId: string, secretKey?: string) {
        try {
            const response = await axios.get(`${this.BASE_URL}/transfers/${transferId}`, {
                headers: this.getHeaders(secretKey)
            });
            return response.data.data;
        } catch (error: any) {
            console.error('Lenco transfer fetch failed:', error.response?.data || error.message);
            throw new Error(error.response?.data?.message || 'Failed to fetch transfer details');
        }
    }

    /**
     * Get list of banks with their codes
     */
    static async getBanks(secretKey?: string) {
        try {
            const response = await axios.get(`${this.BASE_URL}/banks`, {
                headers: this.getHeaders(secretKey)
            });
            // Filter for Zambia (ZM) banks primarily
            const allBanks = response.data.data;
            return allBanks.filter((b: any) => b.country?.toLowerCase() === 'zm' || !b.country);
        } catch (error: any) {
            console.error('Lenco banks list failed:', error.response?.data || error.message);
            throw new Error(error.response?.data?.message || 'Failed to fetch banks');
        }
    }

    /**
     * Normalize Zambian phone number to standard 10-digit format starting with 0
     */
    static normalizePhoneNumber(phone: string): string {
        if (!phone) return '';
        let clean = phone.replace(/[^0-9]/g, '');
        let normalized = clean.startsWith('260') ? '0' + clean.substring(3) : clean;
        if (normalized.length === 9 && (normalized.startsWith('9') || normalized.startsWith('7') || normalized.startsWith('5'))) {
            normalized = '0' + normalized;
        }
        return normalized;
    }

    /**
     * Helper to resolve mobile operator from phone number prefix (Zambia)
     */
    static resolveMobileOperator(phone: string): string | null {
        const normalized = this.normalizePhoneNumber(phone);
        
        if (normalized.startsWith('097') || normalized.startsWith('077')) return 'airtel';
        if (normalized.startsWith('096') || normalized.startsWith('076')) return 'mtn';
        if (normalized.startsWith('095') || normalized.startsWith('075')) return 'zamtel';
        
        return null;
    }

    /**
     * Resolve bank code/name (e.g. "FNB") to Lenco bank ID (e.g. "014")
     */
    static async findBankId(bankString: string, secretKey?: string): Promise<string> {
        const clean = String(bankString || '').trim().toLowerCase();
        if (!clean) return bankString;
        try {
            const bankList = await this.getBanks(secretKey);
            let match = bankList.find((b: any) => String(b.code || '').toLowerCase() === clean || String(b.id || '').toLowerCase() === clean);
            if (match) return match.id || match.code;
            match = bankList.find((b: any) => String(b.name || '').toLowerCase().includes(clean) || clean.includes(String(b.name || '').toLowerCase()));
            if (match) return match.id || match.code;
        } catch (err) {
            console.error('[findBankId] Failed to resolve bank name from Lenco:', err);
        }
        return bankString;
    }

    /**
     * Initiate a mobile money collection request. Customer approves on their
     * phone (USSD/push); status comes back `pay-offline` immediately, and the
     * caller must poll getCollectionStatus (or wait for the webhook) to learn
     * the final outcome.
     */
    static async initiateMobileMoneyCollection(collection: {
        amount: number,
        reference: string,
        phone: string,
        operator: 'airtel' | 'mtn' | 'tnm' | 'zamtel',
        country?: 'zm' | 'mw',
        bearer?: 'merchant' | 'customer'
    }, secretKey?: string) {
        try {
            const body: Record<string, any> = {
                amount: collection.amount,
                reference: collection.reference,
                phone: collection.phone,
                operator: collection.operator,
                country: collection.country || 'zm'
            };
            // Only pin the fee bearer when explicitly asked; otherwise let the
            // account's own default apply, matching the LencoPay widget (which
            // never sends a bearer either).
            if (collection.bearer) body.bearer = collection.bearer;

            const response = await axios.post(`${this.BASE_URL}/collections/mobile-money`, body, {
                headers: this.getHeaders(secretKey),
                timeout: 25000
            });
            return response.data.data;
        } catch (error: any) {
            console.error('Lenco mobile money collection failed:', error.response?.data || error.message);
            const collectionError: any = new Error(error.response?.data?.message || 'Failed to initiate mobile money collection');
            // No HTTP response (timeout / dropped connection) or a 5xx: Lenco may well have
            // created the charge and sent the prompt (2026-11-11: three Wing'in collections
            // timed out at 20s yet sat at pay-offline on Lenco). Callers must treat this as
            // "unknown", not "failed".
            collectionError.upstreamStatus = error.response?.status;
            collectionError.outcomeUnknown = !error.response || error.response.status >= 500;
            throw collectionError;
        }
    }

    /**
     * Check collection status
     */
    static async getCollectionStatus(reference: string, secretKey?: string) {
        try {
            const response = await axios.get(`${this.BASE_URL}/collections/status/${reference}`, {
                headers: this.getHeaders(secretKey)
            });
            return response.data.data;
        } catch (error: any) {
            const lencoError = error.response?.data;
            const status = error.response?.status;

            if (status === 404 || lencoError?.message === 'Payment details was not found') {
                return null;
            }

            if (status === 403) {
                console.error(`[Lenco] Collection status request blocked (403). Possible Cloudflare challenge. Ref: ${reference}`);
                throw new Error('Access to Lenco API was blocked by security filters. Please try again later.');
            }

            console.error('Lenco collection status check failed:', lencoError || error.message);
            const errorMessage = typeof lencoError === 'string' ? lencoError : (lencoError?.message || error.message);
            throw new Error(`Lenco API error: ${errorMessage}`);
        }
    }

    /**
     * List merchant collections from Lenco API
     */
    static async getCollections(params: { reference?: string; status?: string; page?: number } = {}, secretKey?: string) {
        try {
            const response = await axios.get(`${this.BASE_URL}/collections`, {
                headers: this.getHeaders(secretKey),
                timeout: 20000,
                params
            });
            return response.data;
        } catch (error: any) {
            console.error('Lenco collections list failed:', error.response?.data || error.message);
            throw new Error(error.response?.data?.message || 'Failed to list collections');
        }
    }


    /**
     * List transfers (payouts / on-us transfers) newest-first. Unlike /transactions these carry the merchant
     * reference, the reported fee and the status (failed payouts are only visible here).
     */
    static async listTransfers(params: { page?: number } = {}, secretKey?: string) {
        try {
            const response = await axios.get(`${this.BASE_URL}/transfers`, {
                headers: this.getHeaders(secretKey),
                timeout: 20000,
                params
            });
            return response.data;
        } catch (error: any) {
            console.error('Lenco transfers list failed:', error.response?.data || error.message);
            throw new Error(error.response?.data?.message || 'Failed to list transfers');
        }
    }

    /**
     * List all Lenco accounts (Subaccounts)
     */
    static async listAccounts(secretKey?: string) {
        try {
            const response = await axios.get(`${this.BASE_URL}/accounts`, {
                headers: this.getHeaders(secretKey)
            });
            return response.data.data;
        } catch (error: any) {
            console.error('Lenco list accounts failed:', error.response?.data || error.message);
            throw new Error(error.response?.data?.message || 'Failed to fetch Lenco accounts');
        }
    }

    /**
     * Create a new Lenco account (Subaccount)
     */
    static async createAccount(name: string, currency: string = 'ZMW', secretKey?: string) {
        try {
            const response = await axios.post(`${this.BASE_URL}/accounts`, {
                name,
                currency,
                type: 'default' // Or appropriate type based on Lenco V2
            }, {
                headers: this.getHeaders(secretKey),
                // Without a limit a slow Lenco answer outlasts the serverless function (45s), and the app only sees a bare "server had a problem".
                timeout: 20000
            });
            return response.data.data;
        } catch (error: any) {
            console.error('Lenco account creation failed:', error.response?.data || error.message);
            if (!error.response) throw new Error(`Lenco didn’t answer in time (${error.code || error.message}). Nothing was created; try again in a moment.`);
            throw new Error(error.response?.data?.message || 'Failed to create Lenco account');
        }
    }

    /**
     * Calculate estimated payout fee based on Zambian tariff tiers
     * @param amount The disbursement amount
     * @param type 'MOBILE_MONEY' or 'BANK'
     */
    static calculatePayoutFee(amount: number, type: 'MOBILE_MONEY' | 'BANK' | 'MONEYWISE' | 'MONEYWISE_PAY' | string): number {
        if (String(type || '').toUpperCase() === 'MONEYWISE' || String(type || '').toUpperCase() === 'MONEYWISE_PAY') return 0;
        // Updated tiered pricing based on Lenco V2 actuals for Zambia
        if (amount <= 150) return 8.50;
        if (amount <= 300) return 10.00;
        if (amount <= 501) return 11.00;
        if (amount <= 1000) return 12.00;
        if (amount <= 3000) return 15.00;
        if (amount <= 5000) return 18.00;
        return 20.00;
    }
}
