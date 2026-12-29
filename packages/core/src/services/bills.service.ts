import { apiJson } from '../api/apiFetch';

export interface BillProduct { id: string; name: string; category: string; provider: string; type: string; amountType: 'fixed' | 'variable'; amount: number | null; needsLookup: boolean }
export interface BillPayment { id: string; product_id: string; category: string; product_name: string; account_number: string; amount: number | string; status: 'CREATED' | 'PENDING' | 'SUCCESSFUL' | 'FAILED' | 'UNKNOWN'; failed_reason: string | null; created_at: string; last_response?: any }
export interface BillsStatus { available: boolean; canBuy: boolean; maxAmount: number; needsWallet?: boolean; fromWallet?: boolean; walletAvailable?: number | null }

/** Bill payments (airtime, data, water) for the Buy tab. Only workspaces the API lists get `available: true`; everyone else keeps seeing "coming soon". */
export const billsService = {
    status(): Promise<BillsStatus> { return apiJson('/bills/status'); },
    async products(category: 'airtime' | 'data' | 'water' | 'tv' | 'electricity' = 'airtime'): Promise<BillProduct[]> { return (await apiJson<{ products: BillProduct[] }>(`/bills/products?category=${category}`)).products; },
    /** Checks a data or water account with Lenco before paying. Throws with Lenco's reason if the account isn't found. */
    async lookup(p: { productId: string; accountNumber: string; amount?: number }): Promise<any> { return (await apiJson<{ account: any }>('/bills/lookup', { method: 'POST', body: JSON.stringify(p) })).account; },
    async history(): Promise<BillPayment[]> { return (await apiJson<{ payments: BillPayment[] }>('/bills/history')).payments; },
    /** The idempotency key must stay the same for retries of one purchase, so a timeout can never pay twice. */
    async pay(p: { productId: string; accountNumber: string; amount?: number; idempotencyKey: string }): Promise<BillPayment> {
        return (await apiJson<{ payment: BillPayment }>('/bills/pay', { method: 'POST', body: JSON.stringify(p) })).payment;
    },
};
