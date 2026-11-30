/**
 * Which of a person's accounts is which mobile money service: the matching rules capture uses to book into the right
 * account, kept apart from the service (no database) so they can be tested on their own.
 */
import type { MomoProvider } from './parser';

export const PROVIDER_WALLET: Record<MomoProvider, string> = { MTN: 'MTN MoMo', AIRTEL: 'Airtel Money', ZAMTEL: 'Zamtel Kwacha', OTHER: 'Mobile Money' };

export type WalletLike = { name: string; provider_type?: string | null; provider_name?: string | null };

/**
 * Which mobile money service an account is, from the provider chosen for it (when there is one) or else its name:
 * "Airtel", "airtel money" and "Airtel Money" are all Airtel; "MoMo", "Mtn" and "MTN Mobile Money" are all MTN. A bank
 * is never a mobile money account, whatever it is called.
 */
export function walletProvider(w: WalletLike): MomoProvider {
    if (w.provider_type === 'BANK') return 'OTHER';
    const of = (t: string): MomoProvider => {
        const s = t.toLowerCase();
        if (/\bmtn\b|momo/.test(s)) return 'MTN';
        if (/airtel/.test(s)) return 'AIRTEL';
        if (/zamtel|kwacha/.test(s)) return 'ZAMTEL';
        return 'OTHER';
    };
    const byProvider = of(w.provider_name ?? '');
    return byProvider !== 'OTHER' ? byProvider : of(w.name);
}

/** An account a capture created with the default name ("MTN MoMo", "Airtel Money"…), as opposed to one the person made. */
export const isDefaultNamed = (w: WalletLike, provider: MomoProvider) =>
    provider !== 'OTHER' && w.name.trim().toLowerCase() === PROVIDER_WALLET[provider].toLowerCase()
    && (w.provider_name ?? '').trim().toLowerCase() === PROVIDER_WALLET[provider].toLowerCase();

/**
 * The provider's account among the organisation's accounts, matched by provider, not by exact name, so a capture always
 * finds the account the person already has ("Airtel", "My MoMo", "Work line" set to MTN) instead of making another.
 * With more than one: the person's own before one a capture made, then the one whose name also says the provider,
 * then the first. None only when they have no account for this provider at all. Used for booking AND for comparing
 * balances, so both always look at the same account.
 */
export function pickProviderWallet<W extends WalletLike>(wallets: W[], provider: MomoProvider): W | undefined {
    if (provider === 'OTHER') return undefined;
    const same = wallets.filter((w) => walletProvider(w) === provider);
    if (same.length <= 1) return same[0];
    const own = same.filter((w) => !isDefaultNamed(w, provider));
    const pool = own.length ? own : same;
    const named = pool.filter((w) => walletProvider({ name: w.name }) === provider);
    return (named[0] ?? pool[0]);
}

export const isMadeUpMobileMoney = (w: WalletLike) =>
    w.name.trim().toLowerCase() === 'mobile money' && w.provider_type === 'MOBILE_MONEY' && (w.provider_name ?? '').trim().toLowerCase() === 'mobile money';

/**
 * Accounts a capture made that shouldn't exist: a made-up "Mobile Money", or a default-named one ("MTN MoMo") made
 * although the person already had their own account for that provider (matched by exact name only, back then).
 */
export function madeByMistake<W extends WalletLike>(all: W[]): W[] {
    return all.filter((w) => {
        if (isMadeUpMobileMoney(w)) return true;
        const p = walletProvider(w);
        return isDefaultNamed(w, p) && all.some((o) => o !== w && walletProvider(o) === p && !isDefaultNamed(o, p));
    });
}
