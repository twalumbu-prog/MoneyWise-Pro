import { apiJson } from '../api/apiFetch';

/** What the receipt AI read from an attached file. */
export interface ReceiptData {
    vendor?: string | null;
    vendor_address?: string | null;
    date?: string | null;
    time?: string | null;
    total_amount?: number | null;
    subtotal?: number | null;
    vat_amount?: number | null;
    vat_rate?: number | null;
    currency?: string | null;
    exchange_rate?: number | null;
    zmw_equivalent?: number | null;
    payment_method?: string | null;
    receipt_number?: string | null;
    line_items?: { description: string; quantity?: number; unit_price?: number; total?: number }[];
    notes?: string | null;
}
export interface TransactionReceipt {
    id: string;
    mime: string;
    url: string | null;
    /** Null when it could not be read. */
    data: ReceiptData | null;
    suggestedAccountId: string | null;
}
type Answer = { receipt: TransactionReceipt | null };

/** A receipt attached to a transaction (`targetId`: a waiting mobile money message or a cashbook entry). */
export const transactionReceiptService = {
    get: (targetId: string) => apiJson<Answer>(`/transaction-receipts/${targetId}`),
    attach: (targetId: string, fileBase64: string, mime: string) => apiJson<Answer>(`/transaction-receipts/${targetId}`, { method: 'POST', body: JSON.stringify({ fileBase64, mime }) }),
    reread: (targetId: string) => apiJson<Answer>(`/transaction-receipts/${targetId}/read`, { method: 'POST' }),
    remove: (targetId: string) => apiJson<{ ok: true }>(`/transaction-receipts/${targetId}`, { method: 'DELETE' }),
};
