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

/**
 * The mobile money service a person's own words name ("sent by Airtel", "paid via MoMo", "Zamtel Kwacha"). Stricter than
 * the SMS parser's detectProvider: "kwacha" alone is the currency, not Zamtel, and a chat says it all the time.
 */
export function providerNamedIn(text: string | null | undefined): MomoProvider {
    const s = String(text || '').toLowerCase();
    const named = [/\bmtn\b|\bmomo\b/.test(s) && 'MTN', /\bairtel\b/.test(s) && 'AIRTEL', /\bzamtel\b/.test(s) && 'ZAMTEL'].filter(Boolean) as MomoProvider[];
    return named.length === 1 ? named[0] : 'OTHER';   // two services named: don't guess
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

/**
 * The person's own account for a bank ("FNB", "Zanaco"), by name, for a message that came from that bank. Only an account
 * that names the bank counts, and one of type BANK beats a same-named other kind; with none, or two equally good, nothing
 * is picked and the person chooses, because a bank payment filed under the wrong account is worse than one waiting.
 */
export function pickBankWallet<W extends WalletLike>(wallets: W[], institution: string | null | undefined): W | undefined {
    if (!institution) return undefined;
    const key = institution.toLowerCase().replace(/[^a-z0-9]/g, '');
    const named = wallets.filter((w) => `${w.name} ${w.provider_name ?? ''}`.toLowerCase().replace(/[^a-z0-9]/g, '').includes(key));
    const banks = named.filter((w) => w.provider_type === 'BANK');
    const pool = banks.length ? banks : named.filter((w) => !w.provider_type || w.provider_type === 'CUSTOM');
    return pool.length === 1 ? pool[0] : undefined;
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

/** A booked entry, enough to tell whether two records are the same transaction. */
export interface EntryLike { id: string; date: string; debit: number; credit: number; description?: string | null; entry_type?: string | null }

/** A "Balance set to K… from the … message" correction: not a transaction, never a double. */
/** The wording of an account's balance-correction row: today's, and the older "Balance set to K…" that earlier versions wrote. */
export const BALANCE_CORRECTION_TEXT = /· (Balance set to K|Difference from your balance message)/;
export const isBalanceAdjustment = (e: EntryLike) =>
    String(e.entry_type ?? '').toUpperCase() === 'ADJUSTMENT' || BALANCE_CORRECTION_TEXT.test(String(e.description ?? ''));

/**
 * Entries in `from` that look like a transaction already recorded in `into`: same direction, same amount (to the
 * ngwee) and dated within a day of each other. Each entry in `into` pairs at most once, so two real K50 payments on
 * the same day are only treated as doubles if both sides have two. Adjustments are left out. Pure.
 */
export function findDoubles(from: EntryLike[], into: EntryLike[]): { entryId: string; twinId: string }[] {
    const day = (d: string) => Math.floor(Date.parse(`${String(d).slice(0, 10)}T00:00:00Z`) / 86_400_000);
    const used = new Set<string>();
    const out: { entryId: string; twinId: string }[] = [];
    for (const e of from) {
        if (isBalanceAdjustment(e)) continue;
        const twin = into.find((t) => !used.has(t.id) && !isBalanceAdjustment(t)
            && Math.abs(Number(t.debit) - Number(e.debit)) < 0.005 && Math.abs(Number(t.credit) - Number(e.credit)) < 0.005
            && (Number(e.debit) > 0 || Number(e.credit) > 0)
            && Math.abs(day(t.date) - day(e.date)) <= 1);
        if (twin) { used.add(twin.id); out.push({ entryId: e.id, twinId: twin.id }); }
    }
    return out;
}
