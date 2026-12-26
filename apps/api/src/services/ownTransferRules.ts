/**
 * Pure rules for money moving between a person's (or business's) OWN accounts. No I/O, so they can be tested on their
 * own (npm run test:own-transfers).
 *
 * The case that made these necessary: a deposit into the MoneyWise wallet paid from Airtel. MoneyWise books the K3,200
 * that arrived; Airtel's message says K3,232 left (the K32 collection fee on top), to "BROADPAY ZAMBIA LIMITED". Same
 * money, two records, different amounts — so an exact-amount match never paired them, the deposit was categorised as
 * income and the Airtel side as something else again.
 */

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The Lenco/BroadPay collection charge is 1%; allow some room for a different tariff, never enough to pair strangers. */
export const AUTO_FEE_FRACTION = 0.035;
/** A transfer the person points out themselves may carry a bigger charge (a cash-out or bank fee). */
export const MANUAL_FEE_FRACTION = 0.1;
export const MANUAL_FEE_FLOOR = 50;

/** How far apart the wallet deposit and the phone's message may be and still be paired without being asked. */
export const AUTO_WINDOW_MS = 30 * 60 * 1000;
export const MANUAL_WINDOW_DAYS = 3;

/** The fee when `out` left one account and `in` arrived in another, or null when these cannot be the same movement. */
export function transferFee(out: number, into: number, mode: 'AUTO' | 'MANUAL'): number | null {
    const o = round2(out), i = round2(into);
    if (!(o > 0) || !(i > 0)) return null;
    const fee = round2(o - i);
    if (fee < 0) return null;
    const cap = mode === 'AUTO' ? round2(Math.max(0.5, i * AUTO_FEE_FRACTION)) : round2(Math.max(MANUAL_FEE_FLOOR, i * MANUAL_FEE_FRACTION));
    return fee <= cap ? fee : null;
}

/** A mobile money message for a payment into Lenco (BroadPay), which is how money reaches a MoneyWise wallet. */
export const isLencoCollectionMessage = (text: unknown): boolean => /broadpay|payment to lenco|\blenco\b/i.test(String(text ?? ''));

const OWN_MOVEMENT_TEXT = new RegExp([
    String.raw`\b(transfer(red|ring)?|mov(e|ed|ing)|send(ing)?|sent)\b[^|]{0,40}\b(from|to) my\b`,
    String.raw`\b(from|to) my (own )?(airtel|mtn|momo|zamtel|bank|account|wallet|mobile money|cash)`,
    String.raw`\btop[\s-]?up\b`,
    String.raw`\btransfer to moneywise\b`,
    String.raw`\bown (account|funds|money)\b`,
].join('|'), 'i');

/**
 * Money that is the person's own, moving: never income, whatever the AI makes of the words. A deposit made with the
 * app's Deposit button (reference ending -WDEP) is paid from the person's own phone, so it is one by construction.
 */
export function isOwnMoneyMovement(description: unknown, externalReference?: unknown): boolean {
    if (/-WDEP$/i.test(String(externalReference ?? ''))) return true;
    return OWN_MOVEMENT_TEXT.test(String(description ?? '').split(' | Ref:')[0]);
}

export interface Leg { id: string; amount: number; at: number }

/**
 * The best partner for one side of a transfer among the other side's candidates: it must be a possible fee and close
 * enough in time; the smallest fee wins, then the nearest in time.
 */
export function pickPartner<T extends Leg>(side: 'OUT' | 'IN', self: Leg, others: T[], mode: 'AUTO' | 'MANUAL'): T | null {
    return rankPartners(side, self, others, mode)[0] ?? null;
}

export function rankPartners<T extends Leg>(side: 'OUT' | 'IN', self: Leg, others: T[], mode: 'AUTO' | 'MANUAL'): T[] {
    const window = mode === 'AUTO' ? AUTO_WINDOW_MS : MANUAL_WINDOW_DAYS * 86_400_000;
    return others
        .map((o) => ({ o, fee: side === 'OUT' ? transferFee(self.amount, o.amount, mode) : transferFee(o.amount, self.amount, mode), gap: Math.abs(o.at - self.at) }))
        .filter((x) => x.fee !== null && x.gap <= window)
        .sort((a, b) => a.fee! - b.fee! || a.gap - b.gap)
        .map((x) => x.o);
}

export interface MessageLeg { direction: string; amount: number | string; at: number; text: string }

// A bank message that points at a mobile money wallet: "Ref.B2w; 0772530093" (bank to wallet, with the number).
const TO_OR_FROM_A_WALLET = /\bb2w\b|\bw2b\b|\bwallet\b|\bmobile money\b|(?<!\d)(?:\+?260|0)[79]\d{8}(?!\d)/i;

/**
 * Whether a bank's message and a mobile money message are the two sides of one transfer between the person's own accounts.
 * Each alone reads as a payment or as income. The amounts must be equal, the directions opposite and the times close, and
 * one of the two must say so: an equal amount by itself could be a friend paying back what was just paid to someone else.
 */
export function isBankWalletPair(bank: MessageLeg, wallet: MessageLeg): boolean {
    if (bank.direction === wallet.direction) return false;
    if (!(Number(bank.amount) > 0) || round2(Number(bank.amount)) !== round2(Number(wallet.amount))) return false;
    if (Math.abs(bank.at - wallet.at) > AUTO_WINDOW_MS) return false;
    return TO_OR_FROM_A_WALLET.test(bank.text) || isOwnMoneyMovement(wallet.text);
}
