/**
 * Guided first tasks in business onboarding: up to three short, real tasks, one at a time, each placed straight after
 * the step that makes it possible. The owner learns what MoneyWise does by doing it once, and arrives on a dashboard
 * that already has their own data on it (the to-do-app pattern: "add one or two things now").
 *
 * One task of each kind at most: books (after connecting accounts), getting paid (after the store or the books
 * chapter) and control (after the money machine). Which task of a kind is picked comes from the pain points (weigh
 * twice) and goals. Everything a task creates is real and undoable; no money moves.
 */
import type { BusinessAnswers } from './businessSteps';
import type { ChecklistKey } from './businessPacks';

export type OnboardingTaskKind = 'books' | 'paid' | 'control';

export type OnboardingTaskKey =
    | 'confirm_categories' | 'mark_personal' | 'record_sale'
    | 'send_invoice' | 'payment_link'
    | 'approve_request' | 'add_employee';

export interface OnboardingTaskDef {
    key: OnboardingTaskKey;
    kind: OnboardingTaskKind;
    /** The step title. */
    title: string;
    /** What MoneyWise does for them once this exists ("see it land"). */
    payoff: string;
    /** Where the result lives, for the "see it" link. */
    href: string;
    hrefLabel: string;
    /** The Getting Started item this ticks. */
    checklist: ChecklistKey | null;
    /** Pain points and goals that point to this task, with the line that ties it to them. */
    reasons: Record<string, string>;
    /** Shown when nothing they picked points here (the task was picked as the default of its kind). */
    fallbackReason: string;
}

export const ONBOARDING_TASKS: Record<OnboardingTaskKey, OnboardingTaskDef> = {
    confirm_categories: {
        key: 'confirm_categories', kind: 'books',
        title: 'Check what we recorded for you',
        payoff: 'Every check teaches MoneyWise how your business works. Next time it files these on its own.',
        href: '/cashbook', hrefLabel: 'See them in your Cash Ledger', checklist: 'connect_source',
        reasons: {
            unknown_profit: 'You said you’re not sure you’re making a profit. Profit is only right when each payment is in the right place.',
            no_time_books: 'You said you have no time for bookkeeping. This is the only part left for you, and it gets shorter every time.',
            tax_ready: 'You want tax-ready books. Correct categories are what your accountant and ZRA look at.',
            funding: 'Lenders and investors read your reports. They start with every payment in the right place.',
            bookkeeping: 'You want your bookkeeping done for you. Here’s what it looks like.',
            reports: 'Your reports are built from these. Check a few, and they’re right from day one.',
            accountant: 'This is what your clients’ books look like: recorded for them, checked by you.',
        },
        fallbackReason: 'These came in by themselves from what you connected. Check that each one is in the right place.',
    },
    mark_personal: {
        key: 'mark_personal', kind: 'books',
        title: 'Take personal spending out of the business',
        payoff: 'It’s booked as Owner’s Drawings: still on record, but no longer counted as a business cost, so your profit is true.',
        href: '/cashbook', hrefLabel: 'See it in your Cash Ledger', checklist: null,
        reasons: {
            mixed_money: 'You said personal and business money get mixed up. Mark one payment that was for you, not the business.',
        },
        fallbackReason: 'Mark one payment that was for you, not the business.',
    },
    record_sale: {
        key: 'record_sale', kind: 'books',
        title: 'Record one sale from today',
        payoff: 'It’s in your books as income, and your dashboard has its first real number.',
        href: '/cashbook', hrefLabel: 'See it in your Cash Ledger', checklist: 'cash_sale',
        reasons: {
            unknown_profit: 'You said you’re not sure you’re making a profit. Profit starts with what came in today.',
            no_time_books: 'You said you have no time for bookkeeping. A sale takes ten seconds, and the books write themselves.',
            cash_flow: 'Knowing what came in today is the first half of knowing your cash.',
        },
        fallbackReason: 'Nothing has synced yet, so start your books with one real sale.',
    },
    send_invoice: {
        key: 'send_invoice', kind: 'paid',
        title: 'Invoice one customer who owes you',
        payoff: 'It’s in “Owed to you”. It comes with a pay link, and when they pay it’s matched and booked for you.',
        href: '/invoices', hrefLabel: 'See it in Invoices', checklist: 'send_invoice',
        reasons: {
            chasing_payments: 'You said chasing customers to pay is a problem. An invoice with a pay link does the chasing for you.',
            cash_flow: 'You said cash runs short. Money owed to you is the fastest cash you can collect.',
        },
        fallbackReason: 'Send an invoice that customers can pay by mobile money or card.',
    },
    payment_link: {
        key: 'payment_link', kind: 'paid',
        title: 'Make a payment link',
        payoff: 'Customers pay by mobile money or card, and the money lands already recorded. No screenshots to check.',
        href: '/products', hrefLabel: 'See it in Products', checklist: 'first_payment',
        reasons: {
            taking_payments: 'You said taking payments is hard. A link takes mobile money and card, and records each payment.',
            more_sales: 'Send this link in any chat, and customers can buy straight away.',
            get_paid: 'You want to get paid online and by mobile money. This is how.',
            sell_online: 'This is how you sell online: one link per product, paid by mobile money or card.',
            customers: 'Everyone who pays a link becomes a customer in your CRM.',
        },
        fallbackReason: 'A link customers pay by mobile money or card.',
    },
    approve_request: {
        key: 'approve_request', kind: 'control',
        title: 'Make a spending request, and approve it',
        payoff: 'This is how your team asks for money: you approve with one tap, and the receipt comes back to you.',
        href: '/requisitions', hrefLabel: 'See it in Requests', checklist: null,
        reasons: {
            staff_spending: 'You said staff spend without receipts. From now on, every kwacha is asked for, approved and receipted.',
            expenses: 'You want to approve staff spending. Here’s the whole loop, with you on both sides.',
        },
        fallbackReason: 'See how spending is asked for and approved.',
    },
    add_employee: {
        key: 'add_employee', kind: 'control',
        title: 'Add one employee',
        payoff: 'They’re ready for payroll: PAYE, NAPSA and NHIMA are worked out for you on payday.',
        href: '/apps/payroll', hrefLabel: 'See them in Payroll', checklist: null,
        reasons: {
            payroll_stress: 'You said paying salaries and returns on time is hard. Payday starts with your team list.',
            payroll: 'You want to run payroll. Start with one person.',
        },
        fallbackReason: 'Payday starts with your team list.',
    },
};

/** The onboarding step each kind of task shows on. */
export const TASK_STEP_FOR_KIND = { books: 'task_books', paid: 'task_paid', control: 'task_control' } as const;
export type TaskStepKey = (typeof TASK_STEP_FOR_KIND)[OnboardingTaskKind];

/** What we know about the business that decides whether a task can be done now. */
export interface TaskFacts {
    /** Connected sources have recorded transactions to check. */
    hasFindings: boolean;
}

function score(a: BusinessAnswers, def: OnboardingTaskDef): number {
    let n = 0;
    for (const p of a.painPoints) if (def.reasons[p]) n += 2;
    for (const g of a.goals) if (def.reasons[g]) n += 1;
    return n;
}

/**
 * The tasks this business gets, one per kind at most.
 * - books always has one: checking what was recorded (or marking personal spending, for mixed money) when connected
 *   sources brought transactions in; otherwise recording one sale.
 * - getting paid and control only when their answers point there.
 */
export function onboardingTasks(a: BusinessAnswers, facts: TaskFacts): Partial<Record<OnboardingTaskKind, OnboardingTaskKey>> {
    const out: Partial<Record<OnboardingTaskKind, OnboardingTaskKey>> = {};

    if (!facts.hasFindings) out.books = 'record_sale';
    else out.books = score(a, ONBOARDING_TASKS.mark_personal) > score(a, ONBOARDING_TASKS.confirm_categories) ? 'mark_personal' : 'confirm_categories';

    const best = (keys: OnboardingTaskKey[], tieBreak: (k: OnboardingTaskKey) => number = () => 0) => {
        const ranked = keys.map((k) => ({ k, s: score(a, ONBOARDING_TASKS[k]) + tieBreak(k) })).filter((x) => x.s > 0).sort((x, y) => y.s - x.s);
        return ranked[0]?.k;
    };
    // Paying on credit leans to invoices; mobile money and card lean to links.
    const paid = best(['send_invoice', 'payment_link'], (k) =>
        (k === 'send_invoice' && a.paymentMethods.includes('credit') ? 0.5 : 0)
        + (k === 'payment_link' && (a.paymentMethods.includes('mobile_money') || a.paymentMethods.includes('card')) ? 0.25 : 0));
    if (paid) out.paid = paid;
    // The spending-request task (approve_request) is no longer offered in onboarding; anyone who started it keeps it.
    const control = best(['add_employee']);
    if (control) out.control = control;
    return out;
}

/** The line that ties a task to what they told us: their strongest matching pain point, then goal, then the default. */
export function taskReason(a: BusinessAnswers, key: OnboardingTaskKey): string {
    const def = ONBOARDING_TASKS[key];
    const hit = a.painPoints.find((p) => def.reasons[p]) ?? a.goals.find((g) => def.reasons[g]);
    return hit ? def.reasons[hit] : def.fallbackReason;
}

/** What a finished task saved on its step (onboarding_progress.steps.task_*.data). */
export interface TaskResult {
    task: OnboardingTaskKey;
    /** How many things it created or changed (2 when they did "one more"). */
    count: number;
    /** One short line per thing, for the recap: "Sale · K250 · Chitenge". */
    items: string[];
    /** Money in or out that it put in the books (for the finish screen's profit card). */
    moneyIn?: number;
    moneyOut?: number;
}
