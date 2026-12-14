import { onboardingTasks } from './businessTasks';

/**
 * MoneyWise Pro business onboarding (flow BUSINESS_V2): the step list, the questions, and the rules that pick which
 * steps show and in what order. Kept in core so web and mobile build the same flow.
 *
 * Progress is stored per step key in onboarding_progress.steps ({ "<key>": { state, at, data? } }), never by position,
 * so reordering or adding a step never breaks saved progress. Question steps keep their answers in `data`.
 *
 * The API keeps its own copy of the keys (apps/api/src/services/businessOnboarding/steps.ts).
 */

export type BusinessStepKey =
    // About the business (questions first: the answers shape everything after)
    | 'business_name' | 'pain_points' | 'goals' | 'customer_channels' | 'money_flows' | 'payment_confirmations' | 'team_size' | 'records'
    // Connect: every integration in one place, straight after the questions, so what they bring in fills the rest
    | 'sources' | 'first_findings'
    // Profile (pre-filled from a connected Facebook page). connect_social is retired: Facebook is on the sources step.
    | 'connect_social' | 'profile'
    // Records and books
    | 'import' | 'accounts'
    // Store
    | 'categories' | 'products' | 'store_share'
    // The money machine: regular costs and the team
    | 'recurring' | 'team'
    // Guided first tasks: one real task each, straight after the step that makes it possible (businessTasks.ts)
    | 'task_books' | 'task_paid' | 'task_control'
    // Start: wallet, then one last thing (phone app, how they heard about us)
    | 'wallet' | 'first_win';

export type BusinessChapter = 'about' | 'connect' | 'profile' | 'money' | 'store' | 'machine' | 'start';

export const BUSINESS_CHAPTERS: Record<BusinessChapter, string> = {
    about: 'About your business',
    connect: 'Connect your accounts',
    profile: 'Your profile',
    money: 'Your records and books',
    store: 'Your Store and Catalogue',
    machine: 'Your money machine',
    start: 'Get started',
};

export type BusinessStepState = 'done' | 'skipped';

export interface BusinessStepRecord {
    state: BusinessStepState;
    at: string;
    data?: Record<string, unknown>;
}

export type BusinessStepsMap = Partial<Record<BusinessStepKey, BusinessStepRecord>>;

export interface BusinessStepDef {
    key: BusinessStepKey;
    chapter: BusinessChapter;
    /** Required steps show no Skip. */
    required: boolean;
    title: string;
    /** One line under the title: why this step matters. */
    subtitle: string;
    /** Shown in the (?) help panel. */
    help: string;
}

export const BUSINESS_STEPS: Record<BusinessStepKey, BusinessStepDef> = {
    business_name: {
        key: 'business_name', chapter: 'about', required: true,
        title: 'What’s your business called?',
        subtitle: 'This is the name customers see on your store, invoices and receipts.',
        help: 'Use the trading name your customers know. You can change it later in Settings.',
    },
    goals: {
        key: 'goals', chapter: 'about', required: true,
        title: 'What do you want MoneyWise to do for you?',
        subtitle: 'Pick all that apply. We’ll set things up around them.',
        help: 'Your answers decide which steps come next and what we suggest first. Nothing is switched off — every feature stays available.',
    },
    customer_channels: {
        key: 'customer_channels', chapter: 'about', required: true,
        title: 'Where do customers place orders with you?',
        subtitle: 'Pick every place you take orders or talk to customers.',
        help: 'Where your customers talk to you is where your orders are. Connecting those places means sales get recorded without typing — so we suggest connecting them first.',
    },
    pain_points: {
        key: 'pain_points', chapter: 'about', required: false,
        title: 'What are the biggest challenges your business faces?',
        subtitle: 'Pick all that apply. We’ll start with what’s holding you back most.',
        help: 'We use this to decide whether to start with getting paid and selling, or with getting your books in order. Your answer is private to MoneyWise.',
    },
    team_size: {
        key: 'team_size', chapter: 'about', required: true,
        title: 'How many people work in the business?',
        subtitle: 'Including you.',
        help: 'If you work with others, we’ll help you invite them, set who approves spending, and get payroll ready.',
    },
    records: {
        key: 'records', chapter: 'about', required: true,
        title: 'Do you have records you’d like to bring in?',
        subtitle: 'Customers, sales, expenses or past books — and the format they’re in.',
        help: 'Starting with your history means your reports and customer list are complete from day one. Pick every format you have.',
    },
    money_flows: {
        key: 'money_flows', chapter: 'about', required: false,
        title: 'How do customers pay you?',
        subtitle: 'Pick every way money comes in.',
        help: 'MoneyWise books money automatically from your wallet, mobile money messages, bank emails and chats. Knowing how you get paid lets us suggest the right ones.',
    },
    payment_confirmations: {
        key: 'payment_confirmations', chapter: 'about', required: false,
        title: 'Where do you see that a payment has arrived?',
        subtitle: 'Pick every place you check. We’ll suggest connecting those first.',
        help: 'Wherever you see a payment arrive is where MoneyWise can pick it up and book it for you — SMS alerts, bank emails or the proof customers send.',
    },
    connect_social: {
        key: 'connect_social', chapter: 'profile', required: false,
        title: 'Connect your Facebook or Instagram page',
        subtitle: 'We’ll fill in your profile for you, and capture orders and payment chats.',
        help: 'We read your page’s name, picture, phone, website, address and category to fill your profile. Messages from customers become sales and contacts in your CRM. You can disconnect at any time in Settings → Integrations.',
    },
    profile: {
        key: 'profile', chapter: 'profile', required: true,
        title: 'Confirm your business details',
        subtitle: 'This is how customers will see you.',
        help: 'Your logo, phone and city appear on your store, payment links, invoices and receipts. A full street address is only needed later, for invoices and verification.',
    },
    sources: {
        key: 'sources', chapter: 'connect', required: true,
        title: 'Connect where your money data lives',
        subtitle: 'Pick at least one. Every source is money we record for you, without typing — and it fills in the rest of your setup.',
        help: 'MoneyWise reads payment alerts, statements and order chats, then records and categorises each transaction with AI. What we find also fills in the next steps: your Facebook page fills your profile, and your history suggests your regular payments. You need at least one way for money data to come in. You can add more any time in Settings → Integrations.',
    },
    first_findings: {
        key: 'first_findings', chapter: 'connect', required: false,
        title: 'Here’s what we found',
        subtitle: 'This is MoneyWise doing your books.',
        help: 'These came from the sources you just connected. Confirm or fix a few categories — every correction teaches the AI how your business works.',
    },
    import: {
        key: 'import', chapter: 'money', required: false,
        title: 'Bring in your records',
        subtitle: 'Start with your full picture, not a blank page.',
        help: 'Pick how you want to bring your records in. You can also do this later — nothing here is lost if you skip.',
    },
    accounts: {
        key: 'accounts', chapter: 'money', required: true,
        title: 'How should we group your income and costs?',
        subtitle: 'Your chart of accounts — built for your business by AI.',
        help: 'These are the categories your reports use. Rename, switch off or add accounts. You can change them later.',
    },
    categories: {
        key: 'categories', chapter: 'store', required: false,
        title: 'What do you sell?',
        subtitle: 'Pick the categories that describe your products and services.',
        help: 'Categories organise your store and help us suggest products.',
    },
    products: {
        key: 'products', chapter: 'store', required: false,
        title: 'Add your products and services',
        subtitle: 'Each one gets a payment link you can share on WhatsApp and Instagram.',
        help: 'Customers pay through your store or links, and every payment is recorded automatically.',
    },
    store_share: {
        key: 'store_share', chapter: 'store', required: false,
        title: 'Your store is live — share it',
        subtitle: 'Customers pay you here and it’s recorded automatically.',
        help: 'Put the link in your WhatsApp status, Instagram bio and Facebook page, or print the QR code for your counter.',
    },
    recurring: {
        key: 'recurring', chapter: 'machine', required: false,
        title: 'What do you pay regularly?',
        subtitle: 'We’ll remind you before each one is due, and record it when it goes out.',
        help: 'Each one becomes a schedule. When it’s due, MoneyWise asks you to approve the payment and books it for you. Change or remove them any time in Schedules.',
    },
    team: {
        key: 'team', chapter: 'machine', required: false,
        title: 'Invite your team',
        subtitle: 'So you’re not the only one doing it all. Staff ask for money in the app, you approve it, and receipts show where every kwacha went.',
        help: 'Share the team link or invite people by email. People who use the link ask to join and wait for your approval. You can change roles later in Settings → Users.',
    },
    wallet: {
        key: 'wallet', chapter: 'start', required: false,
        title: 'Activate your wallet',
        subtitle: 'Money in and out of your wallet needs no data entry.',
        help: 'Your MoneyWise wallet receives customer payments and pays suppliers and staff. Every movement is recorded and categorised for you.',
    },
    // The guided tasks take their title and reason from the task picked for this business (ONBOARDING_TASKS); these are fallbacks.
    task_books: {
        key: 'task_books', chapter: 'connect', required: false,
        title: 'Try it: your books',
        subtitle: 'One quick, real task, so you see how MoneyWise keeps your books.',
        help: 'This takes under a minute and uses your real data. Everything you do here can be changed or undone later. Skip it if you’d rather do it later — it stays on your Getting Started list.',
    },
    task_paid: {
        key: 'task_paid', chapter: 'money', required: false,
        title: 'Try it: getting paid',
        subtitle: 'One quick, real task, so you see how MoneyWise gets you paid.',
        help: 'Nothing is charged and no money moves. You see exactly what your customer will see. Skip it if you’d rather do it later — it stays on your Getting Started list.',
    },
    task_control: {
        key: 'task_control', chapter: 'machine', required: false,
        title: 'Try it: getting payday ready',
        subtitle: 'One quick, real task, so you see how MoneyWise handles your team’s pay.',
        help: 'Nothing is paid out. You can change or remove what you add here at any time.',
    },
    first_win: {
        key: 'first_win', chapter: 'start', required: false,
        title: 'One last thing',
        subtitle: 'Get the phone app, so payments on your phone are recorded too.',
        help: 'The phone app reads mobile money SMS and snaps receipts. Everything else stays on your Getting Started list on the dashboard.',
    },
};

// ── Question options ─────────────────────────────────────────────────────────

export interface ChoiceOption { key: string; label: string; hint?: string }

export const BUSINESS_GOALS: ChoiceOption[] = [
    { key: 'get_paid', label: 'Get paid online and by mobile money' },
    { key: 'sell_online', label: 'Sell online with a store and payment links' },
    { key: 'bookkeeping', label: 'Do my bookkeeping automatically' },
    { key: 'expenses', label: 'Track expenses and approve staff spending' },
    { key: 'payroll', label: 'Run payroll' },
    { key: 'customers', label: 'Know my customers and market to them' },
    { key: 'reports', label: 'Get reports for the bank, investors or ZRA' },
    { key: 'accountant', label: 'I’m an accountant managing clients’ books' },
];

/** `focus` = which half of the product the pain points to: selling and getting paid, or getting the finances in order. */
export const BUSINESS_PAIN_POINTS: (ChoiceOption & { focus: 'store' | 'finance' | 'team' })[] = [
    { key: 'chasing_payments', label: 'Chasing customers to pay', focus: 'store' },
    { key: 'more_sales', label: 'Getting more sales and customers', focus: 'store' },
    { key: 'taking_payments', label: 'Taking payments easily', focus: 'store' },
    { key: 'stock', label: 'Keeping track of stock', focus: 'store' },
    { key: 'unknown_profit', label: 'Not knowing if I’m making a profit', focus: 'finance' },
    { key: 'mixed_money', label: 'Personal and business money mixed up', focus: 'finance' },
    { key: 'no_time_books', label: 'No time for bookkeeping', focus: 'finance' },
    { key: 'cash_flow', label: 'Running out of cash', focus: 'finance' },
    { key: 'tax_ready', label: 'Getting tax and compliance ready', focus: 'finance' },
    { key: 'funding', label: 'Getting a loan or investor', focus: 'finance' },
    { key: 'staff_spending', label: 'Staff spending without receipts', focus: 'team' },
    { key: 'payroll_stress', label: 'Paying salaries and statutory returns on time', focus: 'team' },
];

export const BUSINESS_TEAM_SIZES: ChoiceOption[] = [
    { key: 'solo', label: 'Just me' },
    { key: '2_5', label: '2 – 5 people' },
    { key: '6_20', label: '6 – 20 people' },
    { key: '21_plus', label: '21 or more' },
];

export const BUSINESS_RECORD_FORMATS: ChoiceOption[] = [
    { key: 'none', label: 'Nothing to bring — I’m starting fresh' },
    { key: 'spreadsheet', label: 'Spreadsheets', hint: 'Excel, Google Sheets or CSV' },
    { key: 'accounting_app', label: 'Another accounting app', hint: 'QuickBooks, Sage, Xero, Pastel' },
    { key: 'statements', label: 'Bank or mobile money statements', hint: 'PDF or Excel' },
    { key: 'paper', label: 'Paper or a notebook' },
];

export const BUSINESS_RECORD_KINDS: ChoiceOption[] = [
    { key: 'customers', label: 'Customers' },
    { key: 'products', label: 'Products and prices' },
    { key: 'transactions', label: 'Past sales and expenses' },
    { key: 'balances', label: 'Opening balances' },
    { key: 'employees', label: 'Employees and salaries' },
    { key: 'suppliers', label: 'Suppliers' },
];

export const BUSINESS_ACCOUNTING_APPS: ChoiceOption[] = [
    { key: 'quickbooks', label: 'QuickBooks' },
    { key: 'sage', label: 'Sage' },
    { key: 'xero', label: 'Xero' },
    { key: 'pastel', label: 'Pastel' },
    { key: 'other', label: 'Other' },
];

export const BUSINESS_PAYMENT_METHODS: ChoiceOption[] = [
    { key: 'airtel_money', label: 'Airtel Money' },
    { key: 'mtn_momo', label: 'MTN Mobile Money' },
    { key: 'zamtel_kwacha', label: 'Zamtel Kwacha' },
    { key: 'bank_transfer', label: 'Bank transfer or deposit' },
    { key: 'cash', label: 'Cash' },
    { key: 'card', label: 'Card' },
    { key: 'credit', label: 'On credit / invoices' },
];

const MOBILE_MONEY_METHODS = ['airtel_money', 'mtn_momo', 'zamtel_kwacha', 'mobile_money'];

/** Where the business sells and talks to customers. `sources` = the connect-step cards this points to. */
/** Where customers place orders. `sources` = the connect-step cards this points to. */
export const BUSINESS_CUSTOMER_CHANNELS: (ChoiceOption & { sources: string[] })[] = [
    { key: 'whatsapp', label: 'WhatsApp', hint: 'Chats, status, groups', sources: ['whatsapp'] },
    { key: 'facebook', label: 'Facebook and Messenger', sources: ['facebook'] },
    { key: 'instagram', label: 'Instagram', sources: ['instagram'] },
    { key: 'tiktok', label: 'TikTok', sources: [] },
    { key: 'in_person', label: 'In person', hint: 'Shop, school, office, market or deliveries', sources: ['phone_app'] },
    { key: 'calls_sms', label: 'Phone calls and SMS', sources: ['phone_app'] },
    { key: 'email', label: 'Email', sources: ['gmail'] },
    { key: 'website', label: 'My own website', sources: [] },
];

/**
 * Where they see that a payment has arrived — the strongest sign of which account to connect.
 * `records` = what a connected card would record, for "We'll record …" on that card.
 */
export const BUSINESS_PAYMENT_CONFIRMATIONS: (ChoiceOption & { sources: string[]; records?: string })[] = [
    { key: 'sms', label: 'SMS on my phone', hint: 'Airtel, MTN, Zamtel or bank alerts', sources: ['phone_app'], records: 'your payment SMS' },
    { key: 'whatsapp', label: 'Customers send proof on WhatsApp', hint: 'Screenshots or messages', sources: ['whatsapp'], records: 'the payment proof customers send' },
    { key: 'email_proof', label: 'Customers send proof by email', hint: 'Receipts or screenshots', sources: ['gmail'], records: 'the payment proof customers email you' },
    { key: 'email', label: 'Email alerts from my bank', sources: ['gmail'], records: 'your bank’s email alerts' },
    { key: 'bank_app', label: 'I check my bank or mobile money app', sources: [] },
    { key: 'statements', label: 'Bank statements', hint: 'At the end of the month', sources: ['gmail'], records: 'your emailed bank statements' },
    { key: 'in_person', label: 'Cash in hand, or a receipt book', sources: [] },
];

const joinAnd = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/**
 * Why a connect card is suggested, from the person's own answers — e.g. "You take orders on WhatsApp. We'll record
 * the payment proof customers send." Empty when the answers don't point to this card.
 */
export function sourceReason(a: Pick<BusinessAnswers, 'orderChannels' | 'confirmations'>, sourceKey: string): string {
    const picked = BUSINESS_CUSTOMER_CHANNELS.filter((c) => a.orderChannels.includes(c.key) && c.sources.includes(sourceKey)).map((c) => c.key);
    // Apps read as one group ("on Facebook and Instagram"); the rest each have their own phrase.
    const apps = picked.filter((k) => ['whatsapp', 'facebook', 'instagram', 'tiktok'].includes(k))
        .map((k) => BUSINESS_CUSTOMER_CHANNELS.find((c) => c.key === k)!.label.replace(/ and Messenger$/, ''));
    const PHRASES: Record<string, string> = { calls_sms: 'by phone and SMS', email: 'by email', in_person: 'in person', website: 'on your website' };
    const places = [...(apps.length ? [`on ${joinAnd(apps)}`] : []), ...picked.filter((k) => PHRASES[k]).map((k) => PHRASES[k])];
    const records = BUSINESS_PAYMENT_CONFIRMATIONS
        .filter((c) => a.confirmations.includes(c.key) && c.sources.includes(sourceKey) && c.records)
        .map((c) => c.records as string);
    return [
        places.length ? `You take orders ${joinAnd(places)}.` : '',
        records.length ? `We’ll record ${joinAnd(records)}.` : '',
    ].filter(Boolean).join(' ');
}

/**
 * How much the order and payment answers lift a connect-step card. Where payment confirmations arrive weighs most
 * (that's the money we can record), then each place orders come in.
 */
export function channelSourceBoost(a: Pick<BusinessAnswers, 'orderChannels' | 'confirmations'>, sourceKey: string): number {
    const hits = (list: (ChoiceOption & { sources: string[] })[], keys: string[]) =>
        keys.filter((k) => list.find((c) => c.key === k)?.sources.includes(sourceKey)).length;
    return hits(BUSINESS_PAYMENT_CONFIRMATIONS, a.confirmations) * 6 + hits(BUSINESS_CUSTOMER_CHANNELS, a.orderChannels) * 4;
}

export const BUSINESS_REFERRAL_SOURCES: ChoiceOption[] = [
    { key: 'friend', label: 'A friend or another business' },
    { key: 'social', label: 'Facebook, Instagram or TikTok' },
    { key: 'whatsapp', label: 'WhatsApp' },
    { key: 'search', label: 'Google search' },
    { key: 'event', label: 'An event or training' },
    { key: 'accountant', label: 'My accountant' },
    { key: 'sales', label: 'The MoneyWise team' },
    { key: 'other', label: 'Other' },
];

// ── Answers → flow ───────────────────────────────────────────────────────────

export interface BusinessAnswers {
    goals: string[];
    painPoints: string[];
    painOther: string;
    referral: string | null;
    /** Every place customers place orders. */
    orderChannels: string[];
    /** Where they see that a payment has arrived. */
    confirmations: string[];
    /** The bank accounts they're paid into, in their words (optional). */
    banks: string;
    teamSize: string | null;
    recordFormats: string[];
    recordKinds: string[];
    accountingApp: string | null;
    paymentMethods: string[];
}

const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** The answers saved so far, read from the question steps' `data`. */
export function answersFromSteps(steps: BusinessStepsMap): BusinessAnswers {
    const d = (k: BusinessStepKey) => (steps[k]?.data || {}) as Record<string, unknown>;
    return {
        goals: strArr(d('goals').goals),
        painPoints: strArr(d('pain_points').painPoints),
        painOther: typeof d('pain_points').painOther === 'string' ? (d('pain_points').painOther as string) : '',
        // Asked on the last step (first_win); earlier versions asked it on goals, and before that on pain points.
        referral: str(d('first_win').referral) ?? str(d('goals').referral) ?? str(d('pain_points').referral),
        // { channels } now; the first version saved { main, others }.
        orderChannels: (() => {
            const c = d('customer_channels');
            const list = strArr(c.channels);
            return list.length ? list : [...new Set([str(c.main), ...strArr(c.others)].filter((x): x is string => !!x))];
        })(),
        // Its own step now; the first version asked it on money_flows.
        confirmations: steps.payment_confirmations ? strArr(d('payment_confirmations').confirmations) : strArr(d('money_flows').confirmations),
        banks: typeof d('money_flows').banks === 'string' ? (d('money_flows').banks as string) : '',
        teamSize: str(d('team_size').teamSize),
        recordFormats: strArr(d('records').formats),
        recordKinds: strArr(d('records').kinds),
        accountingApp: str(d('records').accountingApp),
        // Each mobile money network is its own answer now; 'mobile_money' still stands for "any of them" downstream.
        paymentMethods: (() => {
            const m = strArr(d('money_flows').paymentMethods);
            return m.some((x) => MOBILE_MONEY_METHODS.includes(x)) && !m.includes('mobile_money') ? [...m, 'mobile_money'] : m;
        })(),
    };
}

export type BusinessFocus = 'store' | 'finance';

/**
 * Lead with the store (selling, getting paid) or with the books (connect data, chart of accounts)?
 * Pain points weigh most; goals break ties; with no signal we lead with finance, the core of the product.
 */
export function businessFocus(a: BusinessAnswers): BusinessFocus {
    let store = 0;
    let finance = 0;
    for (const p of a.painPoints) {
        const def = BUSINESS_PAIN_POINTS.find((x) => x.key === p);
        if (def?.focus === 'store') store += 2;
        if (def?.focus === 'finance') finance += 2;
    }
    for (const g of a.goals) {
        if (g === 'get_paid' || g === 'sell_online' || g === 'customers') store += 1;
        if (g === 'bookkeeping' || g === 'reports' || g === 'expenses' || g === 'accountant') finance += 1;
    }
    return store > finance ? 'store' : 'finance';
}

export const hasRecordsToImport = (a: BusinessAnswers) => a.recordFormats.some((f) => f !== 'none');
export const hasTeam = (a: BusinessAnswers) => !!a.teamSize && a.teamSize !== 'solo';

/** Selling or getting paid is part of why they came: the store chapter shows. */
export const wantsStore = (a: BusinessAnswers) =>
    a.goals.some((g) => g === 'sell_online' || g === 'get_paid' || g === 'customers')
    || a.painPoints.some((p) => BUSINESS_PAIN_POINTS.find((x) => x.key === p)?.focus === 'store');

/** What the sources step saved: accounts actually connected, and sources picked to set up next (wallet, phone app). */
export function sourcesFromSteps(steps: BusinessStepsMap): { connected: string[]; planned: string[] } {
    const d = (steps.sources?.data || {}) as Record<string, unknown>;
    return { connected: strArr(d.connected), planned: strArr(d.planned) };
}

/** The sources step is required: at least one connected, or the wallet / phone app picked to set up. */
export const sourcesChosen = (s: { connected: string[]; planned: string[] }) => s.connected.length + s.planned.length > 0;

/** Picking only the wallet as a source makes wallet activation required, so nobody finishes with no way for money data to come in. */
export function walletRequired(steps: BusinessStepsMap): boolean {
    const s = sourcesFromSteps(steps);
    return s.connected.length === 0 && s.planned.includes('wallet') && !s.planned.includes('phone_app');
}

/** Whether a step must be finished (no Skip), including the rules that depend on earlier answers. */
export function isStepRequired(key: BusinessStepKey, steps: BusinessStepsMap): boolean {
    if (key === 'wallet') return walletRequired(steps);
    return BUSINESS_STEPS[key].required;
}

const QUESTION_STEPS: BusinessStepKey[] = ['business_name', 'pain_points', 'goals', 'customer_channels', 'money_flows', 'payment_confirmations', 'team_size', 'records'];

/**
 * The steps this business sees, in order. Questions come first, then every integration in one place (sources), so
 * what they bring in fills the rest: a Facebook page fills the profile, history suggests the regular payments.
 * - focus "store" puts the store before the records and books, "finance" the other way round;
 * - the store chapter shows only when selling or getting paid is part of why they came;
 * - "here's what we found" shows once a source that brings data in (Gmail, chats) is connected;
 * - "nothing to bring" hides the import step, "just me" hides the team step.
 * Steps already saved stay in the list even if a later answer would hide them, so progress never disappears.
 */
export function businessFlow(steps: BusinessStepsMap): BusinessStepKey[] {
    const a = answersFromSteps(steps);
    const src = sourcesFromSteps(steps);
    const tasks = tasksForSteps(steps);
    const task = (key: 'task_books' | 'task_paid' | 'task_control', on: boolean): BusinessStepKey[] => (on || steps[key] ? [key] : []);
    const connect: BusinessStepKey[] = ['sources'];
    if (src.connected.some((c) => c !== 'wallet') || steps.first_findings) connect.push('first_findings');
    connect.push(...task('task_books', !!tasks.books));
    const money: BusinessStepKey[] = [];
    if (hasRecordsToImport(a) || steps.import) money.push('import');
    // The chart of accounts is now built in the background (API ensureChart); only a business that already saw the step keeps it.
    if (steps.accounts) money.push('accounts');
    const store: BusinessStepKey[] = wantsStore(a) || steps.categories || steps.products ? ['categories', 'products', 'store_share'] : [];
    const middle = [...(businessFocus(a) === 'store' ? [...store, ...money] : [...money, ...store]), ...task('task_paid', !!tasks.paid)];
    const machine: BusinessStepKey[] = ['recurring', ...(hasTeam(a) || steps.team ? ['team' as const] : []), ...task('task_control', !!tasks.control)];
    return [...QUESTION_STEPS, ...connect, 'profile', ...middle, ...machine, 'wallet', 'first_win'];
}

/**
 * The guided tasks for this business. A task step already saved keeps the task it showed, so a later answer never
 * swaps a task someone has started; otherwise "here's what we found" says whether there is anything to check.
 */
export function tasksForSteps(steps: BusinessStepsMap) {
    const fd = (steps.first_findings?.data ?? {}) as Record<string, unknown>;
    // Payments booked, or payments and orders read in mail and chats: either gives "Try it in your books" something to classify.
    const findings = Number(fd.transactions ?? 0) + Number(fd.captured ?? 0);
    const t = onboardingTasks(answersFromSteps(steps), { hasFindings: findings > 0 });
    const saved = (k: 'task_books' | 'task_paid' | 'task_control') => str((steps[k]?.data as Record<string, unknown> | undefined)?.task);
    return {
        books: (saved('task_books') ?? t.books) as typeof t.books,
        paid: (saved('task_paid') ?? t.paid) as typeof t.paid,
        control: (saved('task_control') ?? t.control) as typeof t.control,
    };
}

/** Steps of the old numbered wizard, so a business that started there resumes in the right place (5 = industry, the last profile step). */
export const LEGACY_STEP_KEYS: Partial<Record<number, BusinessStepKey>> = {
    1: 'business_name', 5: 'profile', 6: 'categories', 7: 'products', 8: 'accounts', 9: 'wallet',
};

/** The placeholder name sign-up gives a business before onboarding asks for the real one. */
export const isPlaceholderBusinessName = (name: string | null | undefined) => /^.+['’]s Business( \d+)?$/i.test(String(name || '').trim());
