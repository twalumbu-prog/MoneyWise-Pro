/**
 * The few plain choices a captured transaction is confirmed with, instead of the whole list of categories.
 *
 * Money in: Salary, Gift, Loan received, Paid back to me, Other income.
 * Money out: Expense, Loan repaid, Loan given, Savings, Investment.
 *
 * Each choice is only a way of picking the ledger account the booking goes to; the booking itself is the same one
 * capture always made. Salary, Gift, Savings and Investment go to the person's own matching account (found by name, or
 * set up once). Expense and Other income still name a category, so budgets stay right. The four loan choices go to the
 * debts accounts and tag the transaction to a debt with the person it was with, so it shows on the debts list too.
 * Pure: no database here.
 */

export const CAPTURE_KINDS = ['SALARY', 'GIFT', 'LOAN_RECEIVED', 'REPAYMENT_RECEIVED', 'OTHER_INCOME', 'EXPENSE', 'LOAN_REPAID', 'LOAN_GIVEN', 'SAVINGS', 'INVESTMENT'] as const;
export type CaptureKind = typeof CAPTURE_KINDS[number];

interface KindDef {
    direction: 'IN' | 'OUT';
    /** The debt tag (debts.service DEBT_TAGS) a loan choice books as. */
    debtTag?: 'LOAN_RECEIVED' | 'REPAYMENT_RECEIVED' | 'REPAID' | 'LOAN_GIVEN';
    /** The person's own account of this kind: its type and a name that fits; set up with this code and name when there is none. */
    own?: { type: 'INCOME' | 'EXPENSE'; nameLike: RegExp; code: string; name: string };
    /** Filed under one of the person's categories of this type (their usual one for the contact, what they typed, or a
     * sure guess); when none is known, under `general`. */
    category?: 'INCOME' | 'EXPENSE';
    general?: { type: 'INCOME' | 'EXPENSE'; nameLike: RegExp; code: string; name: string };
}

export const KIND: Record<CaptureKind, KindDef> = {
    SALARY: { direction: 'IN', own: { type: 'INCOME', nameLike: /salar|wage|payroll/i, code: 'INC-SALARY', name: 'Salary & Wages' } },
    GIFT: { direction: 'IN', own: { type: 'INCOME', nameLike: /gift|allowance/i, code: 'INC-GIFTS', name: 'Gifts & Allowances' } },
    LOAN_RECEIVED: { direction: 'IN', debtTag: 'LOAN_RECEIVED' },
    REPAYMENT_RECEIVED: { direction: 'IN', debtTag: 'REPAYMENT_RECEIVED' },
    OTHER_INCOME: { direction: 'IN', category: 'INCOME', general: { type: 'INCOME', nameLike: /^(other|misc)/i, code: 'INC-OTHER', name: 'Other Income' } },
    EXPENSE: { direction: 'OUT', category: 'EXPENSE', general: { type: 'EXPENSE', nameLike: /^(general|other|misc)/i, code: 'EXP-GENERAL', name: 'General Expenses' } },
    LOAN_REPAID: { direction: 'OUT', debtTag: 'REPAID' },
    LOAN_GIVEN: { direction: 'OUT', debtTag: 'LOAN_GIVEN' },
    SAVINGS: { direction: 'OUT', own: { type: 'EXPENSE', nameLike: /saving/i, code: 'EXP-SAVINGS', name: 'Savings & Investments' } },
    INVESTMENT: { direction: 'OUT', own: { type: 'EXPENSE', nameLike: /invest/i, code: 'EXP-SAVINGS', name: 'Savings & Investments' } },
};

export const isCaptureKind = (v: unknown): v is CaptureKind => typeof v === 'string' && (CAPTURE_KINDS as readonly string[]).includes(v);

interface AccountLike { id: string; name: string; type: string; is_active?: boolean | null }

/** The person's own account for a Salary / Gift / Savings / Investment choice (or the general one for Expense / Other income), if they already have one. */
export function ownAccountFor(kind: CaptureKind, chart: AccountLike[]): AccountLike | undefined {
    const own = KIND[kind].own ?? KIND[kind].general;
    if (!own) return undefined;
    return chart.find((a) => a.is_active !== false && a.type === own.type && own.nameLike.test(a.name));
}

/**
 * Which plain choice an account already chosen for a transaction belongs to: how a suggestion (the category last used
 * with that contact, or one read from a typed note) is shown as one of the choices.
 */
export function kindForAccount(account: AccountLike | undefined | null, direction: 'IN' | 'OUT'): CaptureKind | null {
    if (!account) return null;
    if (direction === 'IN' && account.type === 'INCOME') {
        if (KIND.SALARY.own!.nameLike.test(account.name)) return 'SALARY';
        if (KIND.GIFT.own!.nameLike.test(account.name)) return 'GIFT';
        return 'OTHER_INCOME';
    }
    if (direction === 'OUT' && account.type === 'EXPENSE') {
        if (KIND.SAVINGS.own!.nameLike.test(account.name)) return 'SAVINGS';
        if (KIND.INVESTMENT.own!.nameLike.test(account.name)) return 'INVESTMENT';
        return 'EXPENSE';
    }
    return null;
}
