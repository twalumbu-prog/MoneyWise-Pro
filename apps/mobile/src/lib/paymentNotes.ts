/**
 * Suggestions for "What is it for?", from what this person has written before. The note is what the payment is
 * categorised by, so the best suggestion is what they called the same payment last time.
 */
export interface PastPayment {
    description?: string | null;
    recipient_account?: string | null;
    recipient_name?: string | null;
    estimated_total?: number | string | null;
    created_at?: string | null;
}

const clean = (v?: string | null) => (v ?? '').replace(/\s+/g, ' ').trim();
const key = (v?: string | null) => clean(v).toLowerCase();
/** Phone numbers match whether written 097…, 26097… or +26097…. */
const accountKey = (v?: string | null) => { const t = key(v); const d = t.replace(/\D/g, ''); return /^\+?[\d\s-]{9,}$/.test(t) ? d.slice(-9) : t; };

/** Common notes for the time of day and month, for when there is no history to go on. */
function usual(now: Date): string[] {
    const h = now.getHours();
    const meal = h < 11 ? 'Breakfast' : h < 16 ? 'Lunch' : 'Dinner';
    const monthly = now.getDate() >= 25 || now.getDate() <= 5 ? ['Rent'] : [];
    return [...monthly, meal, 'Transport', 'Groceries', 'Rent'];
}

export function suggestNotes(past: PastPayment[], to: { account?: string | null; name?: string | null; amount?: number }, typed = '', limit = 4, now = new Date()): string[] {
    const scores = new Map<string, { text: string; score: number }>();
    const account = accountKey(to.account);
    const name = key(to.name);
    for (const p of past) {
        const text = clean(p.description);
        // Skip notes nobody typed, and ones too long to be a chip.
        if (text.length < 3 || text.length > 40 || /^(sent to|invoice)\b/i.test(text)) continue;
        const samePerson = (!!account && accountKey(p.recipient_account) === account) || (!!name && key(p.recipient_name) === name);
        const amount = Number(p.estimated_total) || 0;
        const near = !!to.amount && amount > 0 && Math.abs(amount - to.amount) <= to.amount * 0.1;
        const when = p.created_at ? new Date(p.created_at) : null;
        const days = when ? Math.max(0, (now.getTime() - when.getTime()) / 864e5) : 365;
        const sameHour = !!when && Math.abs(when.getHours() - now.getHours()) <= 2;
        const score = 1 / (1 + days / 30) + (samePerson ? 6 : 0) + (samePerson && near ? 4 : near ? 1 : 0) + (sameHour ? 0.5 : 0);
        const k = text.toLowerCase();
        const had = scores.get(k);
        // The best match counts in full; repeats add a little.
        scores.set(k, had ? { text: had.text, score: Math.max(had.score, score) + 0.3 } : { text, score });
    }
    const ranked = [...scores.values()].sort((a, b) => b.score - a.score).map((s) => s.text);
    const q = key(typed);
    const all = [...new Map([...ranked, ...usual(now)].map((t) => [t.toLowerCase(), t])).values()];
    return all.filter((t) => !q || (t.toLowerCase().includes(q) && t.toLowerCase() !== q)).slice(0, limit);
}
