import type { MomoCaptureKind } from 'core';

/** How a transaction can be treated: the server's kinds, plus the ones where the money is not income or spending. */
export type KindKey = MomoCaptureKind | 'TRANSFER' | 'CASH' | 'PASS';
export interface FormKind { key: KindKey; label: string; direction: 'IN' | 'OUT'; category?: 'INCOME' | 'EXPENSE'; loan?: boolean; /** A line under the label, where the label alone doesn't say enough. */ hint?: string }

/** One line of what withdrawn cash was spent on, as typed. */
export interface CashLine { key: number; amount: string; accountId: string | null; note: string }

/** What has been chosen for one transaction so far. Kept by the confirm page, so swiping away and back loses nothing. */
export interface ReviewDraft {
    kind: KindKey | null;
    accountId: string | null;
    transferId: string | null;
    who: string;
    /** Held money only: what it is for. */
    purpose: string;
    lines: CashLine[];
    notSpent: boolean;
    /** The suggestion's own wording, shown until the accounts or wallets have loaded. */
    label: string | null;
    /** MoneyWise chose this and the person has not changed it. */
    auto: boolean;
    note: string;
    walletId: string | null;
}

/** The part of a draft the pop-up decides. */
export type Picked = Pick<ReviewDraft, 'kind' | 'accountId' | 'transferId' | 'who' | 'purpose' | 'lines' | 'notSpent' | 'label' | 'auto'>;
export const NOTHING_PICKED: Picked = { kind: null, accountId: null, transferId: null, who: '', purpose: '', lines: [], notSpent: false, label: null, auto: false };

export const toNumber = (s: string) => { const n = Number(String(s).replace(/,/g, '').trim()); return Number.isFinite(n) ? n : 0; };

/** What still has to be filled in for withdrawn cash: null when it is "not spent yet", or every line is complete and they fit. */
export function cashMissing(p: Pick<ReviewDraft, 'lines' | 'notSpent'>, amount: number, hasCategories: boolean): string | null {
    if (p.notSpent) return null;
    if (!p.lines.length) return 'What was it for?';
    if (p.lines.some((l) => toNumber(l.amount) <= 0)) return 'Enter how much';
    if (hasCategories && p.lines.some((l) => !l.accountId)) return 'Choose what it was for';
    const used = p.lines.reduce((s, l) => s + toNumber(l.amount), 0);
    return used - amount > 0.005 ? 'More than you withdrew' : null;
}

/** An account's name without the emoji in front of it. */
export const plainName = (name: string) => name.replace(/^[^\p{L}\p{N}]+/u, '').trim() || name;

/** The line under each type, saying what belongs there. Money passing through words its own (it reads both ways). */
export const KIND_HINT: Partial<Record<KindKey, string>> = {
    EXPENSE: 'Something you bought or paid for.',
    LOAN_REPAID: 'Paying back money you borrowed.',
    LOAN_GIVEN: 'Money you lent and expect back.',
    SAVINGS: 'Money you’re setting aside.',
    INVESTMENT: 'Money put in to earn more.',
    CASH: 'Money you took out as cash.',
    LOAN_RECEIVED: 'Money you borrowed and will pay back.',
    REPAYMENT_RECEIVED: 'Someone returning money you lent.',
    OTHER_INCOME: 'Salary, sales, interest, gifts and other money you got.',
};

/** The follow-up a choice with a name asks for. */
export const ASK_NAME: Partial<Record<KindKey, { title: string; placeholder: string }>> = {
    LOAN_REPAID: { title: 'Who did you pay back?', placeholder: 'Their name' },
    LOAN_GIVEN: { title: 'Who did you lend to?', placeholder: 'Their name' },
    LOAN_RECEIVED: { title: 'Who lent you this?', placeholder: 'Their name' },
    REPAYMENT_RECEIVED: { title: 'Who paid you back?', placeholder: 'Their name' },
    SALARY: { title: 'Who paid you?', placeholder: 'Employer or source' },
    GIFT: { title: 'Who gave you this?', placeholder: 'Their name' },
    SAVINGS: { title: 'What are you saving for?', placeholder: 'A goal or account' },
    INVESTMENT: { title: 'Which investment?', placeholder: 'Where it went' },
};

export const KIND_EMOJI: Record<KindKey, string> = {
    EXPENSE: '💸', OTHER_INCOME: '💵', SALARY: '💰', GIFT: '🎁', LOAN_RECEIVED: '🏦', REPAYMENT_RECEIVED: '🤝', LOAN_REPAID: '🤝',
    LOAN_GIVEN: '🤲', SAVINGS: '🐷', INVESTMENT: '📈', TRANSFER: '🔁', CASH: '🏧', PASS: '📤',
};

/** The day as people say it: Today, Yesterday, else "25th December" (with the year when it is not this one). */
export function friendlyDay(iso: string, now = new Date()): string {
    const d = new Date(iso);
    const day = (x: Date) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()) / 86_400_000;
    const ago = day(now) - day(d);
    if (ago === 0) return 'Today';
    if (ago === 1) return 'Yesterday';
    const n = d.getDate();
    const suffix = n > 10 && n < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
    const thisYear = d.getFullYear() === now.getFullYear();
    return `${n}${suffix} ${d.toLocaleDateString('en-GB', { month: thisYear ? 'long' : 'short' })}${thisYear ? '' : ` ${d.getFullYear()}`}`;
}
