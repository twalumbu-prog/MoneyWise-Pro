/**
 * Pure rules for recognising which mobile money sales a wallet deposit paid for. No I/O, so they can be tested on
 * their own (npm run test:transfers). The rules never guess: anything ambiguous is left for a person.
 */

const round2 = (n: number) => Math.round(n * 100) / 100;
const DAY = 86_400_000;

/** The collection charge is 1%, sometimes with K5 on top; the last K0.50 absorbs rounding to whole kwacha. */
export const maxCollectionFee = (gross: number) => round2(gross * 0.01 + 5 + 0.5);
/** When the deposit names the receipts, the pair is certain and a somewhat larger charge is still a charge. */
export const maxNamedFee = (gross: number) => round2(gross * 0.02 + 5);

export interface SaleCandidate {
    reference: string;            // api_sales.external_reference
    receiptNumber: string | null; // MoneyWise sales receipt, e.g. REC-2026-0134
    amount: number;
    date: string;                 // YYYY-MM-DD
}

export interface DepositToMatch { amount: number; date: string; description: string | null }

export interface SaleMatch { sales: SaleCandidate[]; gross: number; fee: number; how: 'RECEIPT_NUMBER' | 'AMOUNT' }

/** The till / booking system's receipt number carried by a sale reference ("kaizen:mew3:2026-12-06:r206" → "206"). */
export const sourceReceiptOf = (reference: string): string | null => /:r(\d+)$/i.exec(reference)?.[1] ?? null;

/** Receipt numbers named in a deposit's narration. Room numbers, night counts and dates are not receipts. */
export function receiptsInNarration(description: string | null | undefined): string[] {
    const text = String(description ?? '').split(' | Ref:')[0].trim();
    if (!text) return [];
    const list = /\d{1,6}(?:\s*(?:,|&|\+|\/|\band\b)\s*[#r]?\d{1,6})*/i.source;
    const bare = new RegExp(`^[#r]?(${list})$`, 'i').exec(text);
    const named = new RegExp(`\\b(?:receipts?|rcpt|rec)\\b\\.?\\s*(?:nos?\\b\\.?)?\\s*[#:]?\\s*(${list})`, 'i').exec(text);
    const found = (bare ?? named)?.[1];
    return found ? [...new Set((found.match(/\d+/g) ?? []).map(n => String(Number(n))))] : [];
}

const within = (sale: string, deposit: string, before: number, after: number) => {
    const gap = (Date.parse(deposit) - Date.parse(sale)) / DAY;
    return gap <= before && gap >= -after;
};

const fits = (gross: number, net: number, limit = maxCollectionFee) => {
    const fee = round2(gross - net);
    return fee >= 0 && fee <= limit(gross) ? fee : null;
};

/** `open` are the sales not yet moved to the wallet. */
export function matchDeposit(deposit: DepositToMatch, open: SaleCandidate[]): SaleMatch | null {
    const receipts = receiptsInNarration(deposit.description);

    if (receipts.length) {
        const sales: SaleCandidate[] = [];
        for (const n of receipts) {
            const hits = open.filter(s => sourceReceiptOf(s.reference) === n && within(s.date, deposit.date, 45, 2));
            if (hits.length !== 1) return null; // a named receipt is missing (or doubled): wait, don't substitute
            sales.push(hits[0]);
        }
        const gross = round2(sales.reduce((t, s) => t + s.amount, 0));
        const fee = fits(gross, deposit.amount, maxNamedFee);
        return fee === null ? null : { sales, gross, fee, how: 'RECEIPT_NUMBER' };
    }

    const hits = open.filter(s => within(s.date, deposit.date, 3, 1) && fits(s.amount, deposit.amount) !== null);
    if (hits.length !== 1) return null;
    return { sales: hits, gross: hits[0].amount, fee: fits(hits[0].amount, deposit.amount)!, how: 'AMOUNT' };
}
