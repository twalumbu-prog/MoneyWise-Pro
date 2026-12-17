/**
 * Industry packs and the Getting Started checklist for MoneyWise Pro businesses.
 *
 * A pack is plain config: the regular costs to suggest, which data sources to rank first, and which checklist items to
 * push up. Onboarding (recurring step, sources ranking) and the dashboard's Getting Started card both read it, so the
 * business sees the same priorities in both places.
 */
import { BUSINESS_PAIN_POINTS, hasTeam, wantsStore, type BusinessAnswers } from './businessSteps';

export type RecurringCategory = 'BILLS' | 'SUBSCRIPTIONS' | 'LOAN_REPAYMENTS' | 'GENERAL_EXPENSES';
export type RecurringCadence = 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY';

export interface RecurringTemplate { key: string; title: string; category: RecurringCategory; cadence: RecurringCadence }

export type ChecklistKey =
    | 'connect_source' | 'first_payment' | 'send_invoice' | 'share_link' | 'fund_wallet' | 'pay_out' | 'reconcile'
    | 'regular_bills' | 'run_payroll' | 'cash_expense' | 'cash_sale' | 'phone_capture' | 'invite_team' | 'campaign';

export interface IndustryPack {
    key: string;
    /** Industry names from onboarding (StepIndustries) that use this pack. */
    industries: string[];
    recurring: string[];
    /** Data source keys ranked first in the sources step. */
    sources: string[];
    /** Checklist items pushed to the top. */
    priorities: ChecklistKey[];
}

/** Every regular cost the recurring step can suggest. Packs pick from these by key. */
export const RECURRING_TEMPLATES: RecurringTemplate[] = [
    { key: 'rent', title: 'Rent', category: 'BILLS', cadence: 'MONTHLY' },
    { key: 'salaries', title: 'Salaries', category: 'GENERAL_EXPENSES', cadence: 'MONTHLY' },
    { key: 'zesco', title: 'Electricity (ZESCO)', category: 'BILLS', cadence: 'MONTHLY' },
    { key: 'water', title: 'Water', category: 'BILLS', cadence: 'MONTHLY' },
    { key: 'airtime', title: 'Airtime and data', category: 'BILLS', cadence: 'MONTHLY' },
    { key: 'internet', title: 'Internet', category: 'SUBSCRIPTIONS', cadence: 'MONTHLY' },
    { key: 'software', title: 'Software subscriptions', category: 'SUBSCRIPTIONS', cadence: 'MONTHLY' },
    { key: 'loan', title: 'Loan repayment', category: 'LOAN_REPAYMENTS', cadence: 'MONTHLY' },
    { key: 'supplier', title: 'Supplier order', category: 'GENERAL_EXPENSES', cadence: 'WEEKLY' },
    { key: 'ingredients', title: 'Ingredients', category: 'GENERAL_EXPENSES', cadence: 'WEEKLY' },
    { key: 'gas', title: 'Cooking gas', category: 'BILLS', cadence: 'MONTHLY' },
    { key: 'cleaning', title: 'Cleaning', category: 'GENERAL_EXPENSES', cadence: 'MONTHLY' },
    { key: 'transport', title: 'Transport and fuel', category: 'GENERAL_EXPENSES', cadence: 'WEEKLY' },
    { key: 'inputs', title: 'Farm inputs', category: 'GENERAL_EXPENSES', cadence: 'MONTHLY' },
    { key: 'insurance', title: 'Insurance', category: 'BILLS', cadence: 'YEARLY' },
    { key: 'security', title: 'Security', category: 'BILLS', cadence: 'MONTHLY' },
    { key: 'napsa', title: 'NAPSA and NHIMA', category: 'BILLS', cadence: 'MONTHLY' },
];

export const INDUSTRY_PACKS: IndustryPack[] = [
    {
        key: 'retail', industries: ['Retail', 'Grocery', 'Pharmacy', 'Wholesale'],
        recurring: ['rent', 'supplier', 'zesco', 'salaries', 'security'],
        sources: ['wallet', 'phone_app'], priorities: ['cash_sale', 'first_payment', 'phone_capture'],
    },
    {
        key: 'food', industries: ['Restaurant', 'Entertainment'],
        recurring: ['rent', 'ingredients', 'gas', 'salaries', 'zesco'],
        sources: ['whatsapp', 'wallet'], priorities: ['share_link', 'cash_sale', 'first_payment'],
    },
    {
        key: 'hospitality', industries: ['Hotel', 'Beauty'],
        recurring: ['rent', 'zesco', 'water', 'cleaning', 'salaries'],
        sources: ['wallet', 'facebook', 'instagram'], priorities: ['share_link', 'first_payment', 'regular_bills'],
    },
    {
        key: 'education', industries: ['Education'],
        recurring: ['salaries', 'transport', 'zesco', 'napsa'],
        sources: ['wallet', 'gmail'], priorities: ['run_payroll', 'first_payment', 'reconcile'],
    },
    {
        key: 'services', industries: ['Professional Services', 'Technology', 'Real Estate', 'Healthcare'],
        recurring: ['rent', 'software', 'internet', 'salaries'],
        sources: ['gmail', 'wallet'], priorities: ['send_invoice', 'first_payment', 'reconcile'],
    },
    {
        key: 'production', industries: ['Agriculture', 'Manufacturing', 'Construction', 'Automotive', 'Logistics'],
        recurring: ['inputs', 'transport', 'loan', 'salaries'],
        sources: ['gmail', 'phone_app'], priorities: ['reconcile', 'send_invoice', 'pay_out'],
    },
    {
        key: 'microfinance', industries: ['Microfinance'],
        recurring: ['salaries', 'rent', 'software', 'napsa'],
        sources: ['wallet', 'phone_app'], priorities: ['first_payment', 'reconcile', 'pay_out'],
    },
    {
        key: 'ngo', industries: ['NGO'],
        recurring: ['salaries', 'rent', 'napsa'],
        sources: ['gmail', 'wallet'], priorities: ['reconcile', 'pay_out', 'invite_team'],
    },
];

export const packsFor = (industries: string[]): IndustryPack[] => INDUSTRY_PACKS.filter((p) => p.industries.some((i) => industries.includes(i)));

/** Regular costs to suggest, best first: the business's industry packs, then the usual ones every business has. */
export function recurringSuggestions(industries: string[], a: BusinessAnswers): RecurringTemplate[] {
    const keys: string[] = [];
    for (const p of packsFor(industries)) keys.push(...p.recurring);
    keys.push('rent', 'zesco', 'airtime');
    if (hasTeam(a)) keys.push('salaries', 'napsa');
    if (a.painPoints.includes('funding')) keys.push('loan');
    keys.push('internet', 'software', 'insurance');
    return [...new Set(keys)].map((k) => RECURRING_TEMPLATES.find((t) => t.key === k)!).filter(Boolean).slice(0, 8);
}

/** Extra weight for a data source from the business's industry packs (used to rank the sources step). */
export const packSourceBoost = (industries: string[], source: string) =>
    packsFor(industries).reduce((n, p) => n + (p.sources[0] === source ? 3 : p.sources.includes(source) ? 2 : 0), 0);

// ── Getting Started checklist ────────────────────────────────────────────────

export interface ChecklistItemDef {
    key: ChecklistKey;
    title: string;
    body: string;
    /** Where the button goes. */
    href: string;
    cta: string;
}

export const CHECKLIST_ITEMS: Record<ChecklistKey, ChecklistItemDef> = {
    connect_source: { key: 'connect_source', title: 'Connect a money source', body: 'Gmail, WhatsApp or Instagram, so transactions arrive without typing.', href: '/settings?tab=integrations', cta: 'Connect' },
    first_payment: { key: 'first_payment', title: 'Get your first customer payment', body: 'Send a payment link — the money lands in your wallet and is booked for you.', href: '/products', cta: 'Get paid' },
    send_invoice: { key: 'send_invoice', title: 'Send your first invoice', body: 'Invoice a customer; when they pay, it’s matched and booked.', href: '/sales/new', cta: 'Create invoice' },
    share_link: { key: 'share_link', title: 'Share your store link', body: 'Put it in your WhatsApp status and Instagram bio.', href: '/products', cta: 'Share' },
    fund_wallet: { key: 'fund_wallet', title: 'Fund your wallet', body: 'Deposit by mobile money or bank to pay suppliers and staff from MoneyWise.', href: '/cashbook', cta: 'Deposit' },
    pay_out: { key: 'pay_out', title: 'Pay a supplier or expense from MoneyWise', body: 'Payments from the wallet are recorded and categorised automatically.', href: '/requisitions/new', cta: 'Make a payment' },
    reconcile: { key: 'reconcile', title: 'Reconcile your bank', body: 'Upload a bank or mobile money statement and match it to your books.', href: '/cashbook', cta: 'Upload statement' },
    regular_bills: { key: 'regular_bills', title: 'Add your regular bills', body: 'Rent, salaries and subscriptions — reminded and booked on time.', href: '/schedules', cta: 'Add bills' },
    run_payroll: { key: 'run_payroll', title: 'Run your first payroll', body: 'Pay staff and get PAYE, NAPSA and NHIMA worked out for you.', href: '/apps/payroll', cta: 'Set up payroll' },
    cash_expense: { key: 'cash_expense', title: 'Record a cash expense', body: 'Snap the receipt; AI reads it and books it.', href: '/manual-entry', cta: 'Record expense' },
    cash_sale: { key: 'cash_sale', title: 'Record today’s cash sales', body: 'Ring up sales so your daily takings are in the books.', href: '/sales/new', cta: 'New sale' },
    phone_capture: { key: 'phone_capture', title: 'Record mobile money from your phone', body: 'The MoneyWise phone app reads your mobile money SMS and records each payment for you.', href: '/settings?tab=integrations', cta: 'Get the app' },
    invite_team: { key: 'invite_team', title: 'Invite your team', body: 'Staff request money, you approve, receipts arrive automatically.', href: '/settings?tab=users', cta: 'Invite' },
    campaign: { key: 'campaign', title: 'Send your first customer campaign', body: 'Email your customers about an offer, straight from Customers.', href: '/apps/crm', cta: 'Open Customers' },
};

/** What the business has really done, from GET /onboarding/walkthrough (each fact ticks itself; tapping a button never counts). */
export type ChecklistFacts = Partial<Record<ChecklistKey, boolean>>;

const BASE_ORDER: ChecklistKey[] = [
    'connect_source', 'first_payment', 'cash_sale', 'regular_bills', 'phone_capture', 'send_invoice', 'share_link',
    'fund_wallet', 'pay_out', 'cash_expense', 'reconcile', 'invite_team', 'run_payroll', 'campaign',
];

/** Pain point → checklist items it pushes up (the plan: "chasing customer payments" moves invoices and links up, and so on). */
const PAIN_PRIORITIES: Record<string, ChecklistKey[]> = {
    chasing_payments: ['send_invoice', 'first_payment'],
    taking_payments: ['first_payment', 'share_link'],
    more_sales: ['share_link', 'campaign'],
    unknown_profit: ['connect_source', 'cash_sale', 'cash_expense'],
    mixed_money: ['fund_wallet', 'pay_out'],
    no_time_books: ['connect_source', 'phone_capture'],
    cash_flow: ['regular_bills', 'send_invoice'],
    tax_ready: ['reconcile'],
    funding: ['reconcile'],
    staff_spending: ['invite_team', 'pay_out'],
    payroll_stress: ['run_payroll', 'regular_bills'],
};

const GOAL_PRIORITIES: Record<string, ChecklistKey[]> = {
    get_paid: ['first_payment'], sell_online: ['share_link'], bookkeeping: ['connect_source'], expenses: ['pay_out', 'invite_team'],
    payroll: ['run_payroll'], customers: ['campaign'], reports: ['reconcile'], accountant: ['reconcile'],
};

/**
 * The checklist for this business, best next step first. Items that don't apply drop out (team and payroll for a one-person
 * business; store items when they don't sell). Done items go to the end.
 */
export function orderedChecklist(a: BusinessAnswers, industries: string[], facts: ChecklistFacts): { key: ChecklistKey; done: boolean }[] {
    const score = new Map<ChecklistKey, number>(BASE_ORDER.map((k, i) => [k, BASE_ORDER.length - i]));
    const bump = (k: ChecklistKey, n: number) => score.set(k, (score.get(k) ?? 0) + n);
    for (const p of a.painPoints) for (const k of PAIN_PRIORITIES[p] ?? []) bump(k, 20);
    for (const g of a.goals) for (const k of GOAL_PRIORITIES[g] ?? []) bump(k, 10);
    for (const pack of packsFor(industries)) pack.priorities.forEach((k, i) => bump(k, 12 - i * 3));
    if (a.paymentMethods.includes('mobile_money')) bump('phone_capture', 8);
    if (a.paymentMethods.includes('credit')) bump('send_invoice', 8);
    if (a.paymentMethods.includes('cash')) bump('cash_sale', 6);

    const drop = new Set<ChecklistKey>();
    if (!hasTeam(a) && a.teamSize) { drop.add('invite_team'); drop.add('run_payroll'); }
    if (!wantsStore(a) && a.goals.length) drop.add('share_link');

    return BASE_ORDER
        .filter((k) => !drop.has(k))
        .map((k) => ({ key: k, done: !!facts[k] }))
        .sort((x, y) => Number(x.done) - Number(y.done) || (score.get(y.key) ?? 0) - (score.get(x.key) ?? 0));
}

/** A pain point turned into a weekly-email subject line (the plan: "Your profit this week" for "I don't know my profit"). */
export function weeklySubjectFor(a: BusinessAnswers): string {
    const p = a.painPoints[0];
    const label = BUSINESS_PAIN_POINTS.find((x) => x.key === p)?.key;
    switch (label) {
        case 'unknown_profit': return 'Your profit this week';
        case 'chasing_payments': return 'Who still owes you this week';
        case 'cash_flow': return 'Your cash position this week';
        case 'staff_spending': return 'What your team spent this week';
        case 'mixed_money': return 'Your business money this week';
        default: return 'Your money this week';
    }
}
