/**
 * Merchants and wordings whose meaning is the same for everyone: "SOCHESCARE AIRTEL NETWORKS" is Airtel bundles, Starlink
 * is internet, ZESCO is electricity. This says only WHAT a payee is. What it means for one person is decided by their own
 * history first (someone who buys ZESCO for others files it as passing through), so this is a starting point, not a rule.
 * Pure: no database here.
 */
export interface Merchant { key: string; label: string; test: RegExp; /** Fitting account names, best first. */ accounts: RegExp[] }

const INTERNET = [/internet|data|airtime|communicat|telephone|phone/i, /utilit/i];
const UTILITIES = [/electric|zesco|power/i, /utilit/i];
const DINING = [/dining|restaurant|eating|takeaway|lunch|meals?/i, /food|entertain/i];
const GROCERIES = [/grocer/i, /food|household/i];
const FUEL = [/fuel/i, /transport|vehicle|motor|travel/i];
const TRANSPORT = [/transport|travel|taxi|bus/i];

/** Money out only. First match wins, so the specific ones come first. */
export const MERCHANTS: Merchant[] = [
    { key: 'ELECTRICITY', label: 'ZESCO electricity', test: /\bzesco\b/i, accounts: UTILITIES },
    { key: 'WATER', label: 'a water bill', test: /\b(lwsc|water (and|&) sew|nkana water|kafubu|southern water)/i, accounts: [/water/i, /utilit/i] },
    { key: 'TV', label: 'a TV subscription', test: /\b(dstv|gotv|multichoice|topstar|netflix|showmax|spotify|youtube premium)\b/i, accounts: [/subscription/i, /entertain/i, /utilit/i] },
    { key: 'BUNDLES', label: 'airtime or bundles', test: /\b(soche\w*|self ?care|starlink|bundles?|airtime|liquid (telecom|home|intelligent)|paratus|zamnet|internet)\b/i, accounts: INTERNET },
    { key: 'TOLL', label: 'a road toll', test: /\b(nrfa|toll ?gates?|national road fund|l1pila)\b/i, accounts: TRANSPORT },
    { key: 'FUEL', label: 'a fuel station', test: /\b(puma|total ?energies|engen|rubis|mount meru|oryx|filling station|service station|petroda|lake petroleum)\b/i, accounts: FUEL },
    { key: 'RIDE', label: 'a ride', test: /\b(yango|bolt|ulendo|taxi|bus services?|coach(es)?)\b/i, accounts: TRANSPORT },
    { key: 'DINING', label: 'a restaurant', test: /\b(hungry lion|kfc|debonairs|steers|galitos|pizza|restaurant|cafe|coffee|grill|bakery|mugg|eatery|fast ?foods?)\b/i, accounts: DINING },
    { key: 'GROCERIES', label: 'a supermarket', test: /\b(shoprite|pick ?n ?pay|choppies|spar|superspar|game stores?|supermarkets?|food lovers?|melissa|minimart|mini mart|grocer\w*|butcher\w*)\b/i, accounts: GROCERIES },
    { key: 'HEALTH', label: 'a health payment', test: /\b(pharmac\w*|chemist|clinic|hospital|medical|dental|link pharm\w*)\b/i, accounts: [/health|medic|pharm/i] },
    { key: 'SCHOOL', label: 'a school payment', test: /\b(school|college|university|academy|tuition|nursery)\b/i, accounts: [/school|education|tuition/i] },
    { key: 'CHURCH', label: 'a church', test: /\b(church|ministr(y|ies)|tithe|offering|parish|chapel)\b/i, accounts: [/tithe|offering|church|donation|giving/i] },
    { key: 'BETTING', label: 'betting', test: /\b(bet(way|pawa|lion|ting)?|castle ?bet|premier ?bet|gal ?sport)\b/i, accounts: [/betting|gambl/i, /entertain/i] },
];

export interface AccountLike { id: string; name: string; type: string; is_active?: boolean | null; code?: string | null }

/** The merchant a payment out went to, with the person's own account that fits it (none when they have no such account). */
export function knownMerchant(direction: string, who: string | null | undefined, text: string | null | undefined, chart: AccountLike[]): { merchant: Merchant; account: AccountLike | null } | null {
    if (direction !== 'OUT') return null;
    // The payee's name first; the message's own words only when the name says nothing ("You have bought a 1GB bundle").
    const name = String(who ?? '');
    const merchant = MERCHANTS.find((m) => m.test.test(name))
        ?? (name.trim() ? undefined : MERCHANTS.find((m) => m.key === 'BUNDLES' && /\b(bundle|airtime)\b/i.test(String(text ?? ''))));
    if (!merchant) return null;
    const own = chart.filter((a) => a.type === 'EXPENSE' && a.is_active !== false);
    for (const re of merchant.accounts) { const a = own.find((x) => re.test(x.name)); if (a) return { merchant, account: a }; }
    return { merchant, account: null };
}
