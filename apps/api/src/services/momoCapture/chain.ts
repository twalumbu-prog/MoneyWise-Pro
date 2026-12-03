/**
 * Keeps a provider account's running balance true to what its messages say.
 *
 * Walks the account's entries in the order the money actually moved. At every message that states a balance, whatever
 * the running figure is off by is explained where it happened:
 *   - money out, and the provider holds slightly LESS than the amounts add up to: the provider's transaction charge;
 *   - anything else: money that moved without a message reaching us (or the balance before the first one).
 * Pure: no database, so it can be tested on real sequences.
 */

export interface ChainEntry { date: string; at: number; delta: number }
/** A message that states a balance. `at` = when the money moved; direction 'NONE' = a plain balance check. */
export interface ChainAnchor { id: string; date: string; at: number; balance: number; direction: 'IN' | 'OUT' | 'NONE'; amount: number }
export interface ChainFix { kind: 'CHARGE' | 'GAP'; anchorId: string; date: string; at: number; delta: number; balance: number; first: boolean }

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The most a charge on a payment of this size can plausibly be; a bigger difference is a missing transaction. */
export const chargeCap = (amount: number) => Math.min(100, Math.max(5, r2(amount * 0.06)));

/** Entries belonging to one transaction (it and its stated fee) are stamped within a few milliseconds of it. */
const SAME_TXN_MS = 5;
/** A charge sits just after its payment, an unexplained difference just before the transaction that revealed it. */
export const CHARGE_AFTER_MS = 10;
export const GAP_BEFORE_MS = 10;

const order = (a: { date: string; at: number }, b: { date: string; at: number }) => a.date.localeCompare(b.date) || a.at - b.at;

export function planChain(entries: ChainEntry[], anchors: ChainAnchor[]): ChainFix[] {
    const es = [...entries].sort(order);
    const as = [...anchors].sort(order);
    const fixes: ChainFix[] = [];
    let running = 0;
    let i = 0;
    as.forEach((a, n) => {
        const until = { date: a.date, at: a.at + SAME_TXN_MS };
        while (i < es.length && order(es[i], until) <= 0) running = r2(running + es[i++].delta);
        const diff = r2(a.balance - running);
        if (Math.abs(diff) >= 0.005) {
            const isCharge = n > 0 && a.direction === 'OUT' && diff < 0 && -diff <= chargeCap(a.amount) + 0.001;
            fixes.push({ kind: isCharge ? 'CHARGE' : 'GAP', anchorId: a.id, date: a.date, at: isCharge ? a.at + CHARGE_AFTER_MS : a.at - GAP_BEFORE_MS, delta: diff, balance: a.balance, first: n === 0 });
        }
        running = a.balance;
    });
    return fixes;
}
