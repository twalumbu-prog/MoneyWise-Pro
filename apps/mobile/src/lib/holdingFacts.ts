/** Plain sums for what someone holds. */
export const money = (n: number) => `K${Math.abs(n).toLocaleString('en-ZM', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const signedMoney = (n: number) => (Math.abs(n) < 0.005 ? money(0) : `${n > 0 ? '+' : '−'}${money(n)}`);
export const signedPct = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(2)}%`;

/** Whether money that went in on `date` is still inside a minimum time such as "6 Months". Unknown wording means no. */
export function insideMinimumTime(date: string, period: string | undefined, today = new Date()): boolean {
    const m = period?.match(/(\d+)\s*(month|year)/i);
    if (!m) return false;
    const until = new Date(`${date}T12:00:00Z`);
    until.setUTCMonth(until.getUTCMonth() + Number(m[1]) * (/year/i.test(m[2]) ? 12 : 1));
    return today < until;
}
