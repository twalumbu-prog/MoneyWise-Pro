/** Which of a person's own expense accounts each kind of bill belongs in, most exact first. */
const FITS: Record<string, RegExp[]> = {
    airtime: [/airtime/i, /\b(phone|mobile|data|internet|communication)/i, /utilit/i],
    data: [/\bdata\b|bundle/i, /internet|airtime/i, /\b(phone|mobile|communication)/i, /utilit/i],
    electricity: [/electric|zesco|\bpower\b/i, /utilit/i],
    water: [/\bwater\b/i, /utilit/i],
    tv: [/\b(tv|dstv|gotv|television)\b/i, /subscription/i, /entertainment/i, /utilit/i],
};

export interface BillAccount { id: string; name: string }

/**
 * The account a bill is spending from, when the kind of bill settles it. Null when nothing fits: the payment is then
 * recorded without a category, for the person to say.
 */
export function billAccount(category: string | null | undefined, accounts: BillAccount[]): BillAccount | null {
    for (const fit of FITS[String(category ?? '').toLowerCase()] ?? []) {
        const hit = accounts.find((a) => fit.test(a.name));
        if (hit) return hit;
    }
    return null;
}
