import { apiJson } from '../api/apiFetch';

export type RecipientMethod = 'MOBILE' | 'BANK' | 'MONEYWISE';

/** Someone you have sent money to, or starred. */
export interface SavedRecipient {
    id: string;
    method: RecipientMethod;
    name: string | null;
    /** The mobile number, the bank account number, or the MoneyWise account id. */
    account: string;
    /** The mobile operator (AIRTEL / MTN / ZAMTEL) or the bank id. Empty for MoneyWise. */
    bankCode: string;
    swiftCode: string | null;
    holderPhone: string | null;
    username: string | null;
    moneywiseId: string | null;
    targetOrganizationId: string | null;
    logoUrl: string | null;
    favorite: boolean;
    useCount: number;
    lastUsedAt: string | null;
}

/** What identifies a recipient when saving or starring one. */
export interface RecipientInput {
    method: RecipientMethod;
    account: string;
    bankCode?: string;
    name?: string | null;
    swiftCode?: string | null;
    holderPhone?: string | null;
    username?: string | null;
    moneywiseId?: string | null;
    targetOrganizationId?: string | null;
    logoUrl?: string | null;
}

/** Favourite and recent recipients for Send money. */
export const recipientsService = {
    list(): Promise<{ favorites: SavedRecipient[]; recents: SavedRecipient[] }> {
        return apiJson('/recipients');
    },
    /** A payment went out: remember them as a recent. */
    recordUse(r: RecipientInput): Promise<SavedRecipient> {
        return apiJson('/recipients/used', { method: 'POST', body: JSON.stringify(r) });
    },
    /** Star or unstar. */
    async setFavorite(r: RecipientInput, favorite: boolean): Promise<SavedRecipient | null> {
        const res = await apiJson<{ recipient: SavedRecipient | null }>('/recipients/favorite', { method: 'PUT', body: JSON.stringify({ ...r, favorite }) });
        return res?.recipient ?? null;
    },
    remove(id: string): Promise<{ ok: true }> {
        return apiJson(`/recipients/${id}`, { method: 'DELETE' });
    },
};
