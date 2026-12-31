/** Pure parts of a withdrawal: checking the amount, wording the instruction, and recognising the money when it arrives. */
export interface Payout { bankName?: string; accountNumber?: string; accountName?: string }

const clean = (v: unknown) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 80);
const r2 = (n: number) => Math.round(n * 100) / 100;

export function readAmount(body: any, value: number): { amount: number; everything: boolean } | { error: string } {
    const everything = body?.everything === true;
    const amount = r2(everything ? value : Number(body?.amount));
    if (!(amount > 0)) return { error: 'Enter how much to withdraw.' };
    if (amount > value + 0.005) return { error: `You have K${value.toFixed(2)} in this fund.` };
    return { amount, everything };
}

/** The bank account the investor put on their application. Incomplete details count as none. */
export function registeredBank(applicant: any): Payout {
    const bank = { bankName: clean(applicant?.bank_name), accountNumber: clean(applicant?.bank_account_number), accountName: clean(applicant?.bank_account_name) };
    return bank.bankName && bank.accountNumber ? bank : {};
}

export interface Arrival { ref: string; via: 'TRANSACTION' | 'STATEMENT'; date: string; amount: number; text: string; account: string }

const WINDOW_DAYS = 90;
const days = (a: string, b: string) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5;

/**
 * Which incoming bank amount, if any, is this withdrawal being paid. It must come in on or after the day asked. Either it names the company
 * and is close to the amount (fees and price moves change it a little), or it is exactly the amount and the only one that is.
 */
export function pickArrival(w: { amount: number; askedOn: string; company: string; rejected: string[] }, arrivals: Arrival[]): Arrival | null {
    const word = w.company.toLowerCase().split(/[^a-z0-9]+/).find((x) => x.length >= 4);
    const open = arrivals
        .filter((a) => !w.rejected.includes(a.ref) && days(w.askedOn, a.date) >= 0 && days(w.askedOn, a.date) <= WINDOW_DAYS)
        .sort((a, b) => a.date.localeCompare(b.date));
    const named = open.find((a) => !!word && a.text.toLowerCase().includes(word) && a.amount >= w.amount * 0.9 && a.amount <= w.amount * 1.1);
    if (named) return named;
    const exact = open.filter((a) => Math.abs(a.amount - w.amount) < 0.005);
    // A statement line and its booked transaction are the same money seen twice, not two candidates.
    const distinct = new Set(exact.map((a) => `${a.date}|${a.account}`));
    return distinct.size === 1 ? exact.find((a) => a.via === 'TRANSACTION') ?? exact[0] : null;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
export const escapeHtml = esc;
export const kwacha = (n: number) => `K${n.toLocaleString('en-ZM', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function requestRows(r: { investorName: string; email: string; accountNumber: string; fund: string; amount: number; everything: boolean; payout: Payout }): [string, string][] {
    const bank: [string, string][] = r.payout.accountNumber
        ? [['Pay to bank', r.payout.bankName ?? ''], ['Bank account number', r.payout.accountNumber], ['Name on account', r.payout.accountName || r.investorName]]
        : [['Pay to', 'The bank account registered on this account']];
    return [
        ['Investor', r.investorName],
        ['Account number', r.accountNumber],
        ['Fund', r.fund],
        ['Amount', r.everything ? `Everything in the fund (about ${kwacha(r.amount)} today)` : kwacha(r.amount)],
        ...bank,
        ['Email', r.email],
    ];
}

export const rowsTable = (rows: [string, string][]) =>
    `<table style="border-collapse:collapse;margin:12px 0;font-size:14px">${rows.map(([k, v]) => `<tr><td style="padding:3px 16px 3px 0;color:#64748b">${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>`;
