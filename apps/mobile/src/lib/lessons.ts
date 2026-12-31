import { assistantRoute } from './barState';
import type { TourStep } from './tour';

/** What the server reports the workspace has actually done (apps/api walkthrough.controller.ts). */
export interface LearnFacts {
    deposited: boolean; savingsCreated: boolean; savingsFunded: boolean; sentMoney: boolean; invested: boolean;
    budgetSet: boolean; usedAssistant: boolean; teamInvited: boolean; profilePhoto: boolean; businessProfile: boolean;
}

export type LearnRole = 'personal' | 'owner' | 'approver' | 'requester';

/** What a lesson needs to know about this person to say the right thing. */
export interface LessonCtx {
    role: LearnRole;
    /** Captured payments waiting, and the page that sorts them. */
    captures: number;
    sortRoute: string | null;
    /** Already sorted some of their own while signing up. */
    sortedBefore?: boolean;
    walletActive: boolean;
    bills: boolean;
}

export interface Lesson {
    id: string;
    title: string;
    sub: string;
    roles: LearnRole[];
    steps: (c: LessonCtx) => TourStep[];
    /** Shown only when it applies (bill payments switched on, say). */
    when?: (c: LessonCtx) => boolean;
    /** Really done, whether or not the lesson was taken. */
    done?: (f: LearnFacts) => boolean;
    /** Said when it gets done: "You …". */
    achieved?: string;
    /** Questions this answers: "how do I …". */
    asks?: RegExp;
    /** Lessons this one already teaches. */
    covers?: string[];
}

const at = (...paths: string[]) => (p: string) => paths.includes(p);
const under = (p: string) => (path: string) => path.startsWith(p);

const ALL: LearnRole[] = ['personal', 'owner', 'approver', 'requester'];
const BIZ: LearnRole[] = ['owner', 'approver', 'requester'];
const BOOKS: LearnRole[] = ['owner', 'approver'];

// ── Steps used by more than one lesson ────────────────────────────────────────
const ACCOUNTS: TourStep = {
    target: 'home-accounts', onScreen: at('/'), route: '/', advance: 'next',
    title: 'All your money, in one place', body: 'Mobile money, banks and your MoneyWise wallet. A red triangle means a payment there needs sorting.',
};

/** Why any of this is worth doing, said straight after the first one is sorted. */
const WHY: TourStep = {
    target: 'home-switch', onScreen: at('/'), route: '/', advance: 'next', fixed: true,
    title: (did) => (did.has('sorted') || did.has('practised') ? 'Why sorting is worth it' : 'What it all adds up to'),
    body: 'Sorting shows where your money goes, so you can save some and invest some. Grow adds it all up as your net worth: what you own, minus what you owe.',
};

/** Sorted their first payments while signing up and none are waiting: nothing to show them, only why it's worth it. */
const knowsSorting = (c: LessonCtx) => !!c.sortedBefore && !c.sortRoute;

/** Sorting a payment for real, or an example when nothing has come in yet. */
const sorting = (c: LessonCtx): TourStep[] => {
    if (c.sortRoute === '/momo-confirm') {
        return [
            { target: 'home-track', onScreen: at('/'), route: '/', advance: 'tap', title: 'Your payments arrive by themselves', body: 'We read your mobile money messages. You just say what each one was for.', hint: 'Tap Sort now' },
            { target: 'sort-category', also: 'sort-next', onScreen: at('/momo-confirm'), route: '/momo-confirm', advance: 'tap', until: 'sorted', doneNote: 'First one sorted', title: 'Say what this one was for', body: 'We fill in our best guess. If it’s right, tap the blue button. If it’s wrong or empty, tap here and choose. We remember for next time.' },
        ];
    }
    if (c.sortRoute) {
        // A long list: MoneyWise offers to file the ones it is sure of in one go.
        return [
            { target: 'home-track', onScreen: at('/'), route: '/', advance: 'tap', title: 'Your payments arrive by themselves', body: 'We read your mobile money messages. You have a few waiting, so we’ll sort the ones we’re sure of and ask about the rest.', hint: 'Tap Sort now' },
            { target: 'sort-many', onScreen: at(c.sortRoute), route: c.sortRoute, advance: 'next', title: 'Check, then sort them together', body: 'Look over what we’ve matched and change anything that’s wrong. We remember for next time.' },
        ];
    }
    return [
        { target: 'home-accounts', onScreen: at('/'), route: '/', advance: 'next', title: 'Payments can arrive by themselves', body: 'We read your mobile money messages, and you just say what each one was for. Nothing is waiting yet, so try an example.', button: 'Try an example' },
        { target: 'sort-category', also: 'sort-next', onScreen: at('/learn/practice'), route: '/learn/practice', advance: 'tap', until: 'practised', title: 'Say what this one was for', body: 'We fill in our best guess. If it’s right, tap the blue button. If it’s wrong, tap here and choose.' },
    ];
};

const askStep = (c: LessonCtx, title: TourStep['title'], more?: TourStep['more']): TourStep => ({
    target: 'ask-box', onScreen: at('/'), route: '/', advance: 'next', fixed: true, title, more, button: 'Done',
    body: c.role === 'personal'
        ? 'Just ask here, in your own words. Use + to add something yourself. Lessons live in Menu, under Learn.'
        : 'Just ask here, in your own words. Lessons live in Menu, under Learn.',
});

const REQUEST: TourStep = {
    target: 'inbox-new', onScreen: at('/'), route: '/', advance: 'next',
    title: 'Every payment starts as a request', body: 'Say how much, who to and what for. That way there is always a record of who asked and why.',
};
const INBOX: TourStep = {
    target: 'home-inbox', onScreen: at('/'), route: '/', advance: 'next', fixed: true,
    title: 'Requests wait here', body: 'When someone on your team asks to spend, it lands in your Inbox to approve or send back.',
};

// ── The lessons ───────────────────────────────────────────────────────────────
export const LESSONS: Lesson[] = [
    {
        id: 'start', title: 'Show me around', sub: 'The essentials, in about a minute', roles: ALL, covers: ['know'],
        steps: (c) => {
            if (c.role === 'personal') return [ACCOUNTS, ...(knowsSorting(c) ? [{ ...WHY, title: 'Why sorting is worth it' }] : [...sorting(c), WHY]), askStep(c, 'Need anything else?', { label: 'What’s next', route: '/learn' })];
            if (c.role === 'requester') {
                return [REQUEST, { ...INBOX, title: 'Follow your request here', body: 'Your Inbox shows where each request is: waiting, approved or paid. Open one to add its receipt.' }];
            }
            const books: TourStep = { ...ACCOUNTS, title: 'Your business money, in one place', body: 'Your MoneyWise wallets first, then the outside accounts you track. Tap one to see its payments.' };
            return c.role === 'owner'
                ? [books, INBOX, REQUEST, askStep(c, 'Need anything else?')]
                : [INBOX, books, askStep(c, 'Need anything else?')];
        },
    },

    // The five that grow net worth, in the order money moves: in, held, out, kept, put to work.
    {
        id: 'sort', title: 'Sort what comes in', sub: 'Say what each payment was for', roles: ['personal', 'owner', 'approver'], when: (c) => c.role === 'personal' || c.captures > 0, steps: sorting,
        asks: /\b(sort|categor|classif|confirm|captur)/i,
    },
    {
        id: 'know', title: 'Know where your money is', sub: 'Every account and its balance', roles: ['personal'],
        asks: /\b(balance|account|how much (do|have) i|red triangle)/i,
        steps: () => [
            ACCOUNTS,
            { target: 'home-accounts', onScreen: at('/'), route: '/', advance: 'next', title: 'Tap an account to open it', body: 'You’ll see everything in and out of it. Press and hold to choose which accounts show here.' },
        ],
    },
    {
        id: 'see', title: 'See where it goes', sub: 'What came in and what you spent', roles: ['personal', 'owner', 'approver'],
        asks: /\b(report|spen[dt]|where.*(go|went)|profit|loss)/i,
        steps: (c) => [
            c.role === 'personal'
                ? { target: 'reporting-view', onScreen: at('/reporting'), route: '/reporting', advance: 'next', title: 'What you have, and what you spent', body: 'Net Worth is what you own minus what you owe. Profit/Loss is what came in against what you spent.' }
                : { target: 'reporting-view', onScreen: at('/reporting'), route: '/reporting', advance: 'next', title: 'What it’s worth, and what it made', body: 'Net Worth is what it owns minus what it owes. Profit/Loss is what it earned against what it spent.' },
            { target: 'reporting-list', onScreen: at('/reporting'), route: '/reporting', advance: 'next', optional: true, title: 'Tap any line to look inside', body: 'It opens to show the payments behind the number.' },
            { target: 'reporting-budgets', onScreen: at('/reporting'), route: '/reporting', advance: 'next', optional: true, title: 'Decide what’s enough', body: 'In Budgets you choose a monthly limit for food, transport or anything else. This page then shows how close you are.' },
        ],
    },
    {
        id: 'save', title: 'Save for something', sub: 'Keep it apart from spending money', roles: ['personal'],
        done: (f) => f.savingsCreated, achieved: 'started saving for something', asks: /\bsav(e|ing)/i,
        steps: () => [
            { target: 'wallet-savings', onScreen: at('/wallet'), route: '/wallet', advance: 'tap', title: 'Savings has its own place', body: 'Money you put here is kept apart, so you don’t spend it by accident.', hint: 'Tap Savings' },
            { target: 'savings-create', onScreen: at('/savings'), route: '/savings?tab=GOAL', advance: 'next', title: 'Give it a name and an amount', body: 'Tap + to add a goal, like school fees or a phone. You can start with any amount.' },
        ],
    },
    {
        id: 'invest', title: 'Put money to work', sub: 'See the funds before you decide', roles: ['personal', 'owner'],
        done: (f) => f.invested, achieved: 'made your first investment', asks: /\b(invest|fund)/i,
        steps: () => [
            { target: 'menu-invest', onScreen: at('/menu'), route: '/menu', advance: 'tap', title: 'Invest lives in Menu', body: 'It lists the companies and funds you can put money into from MoneyWise.', hint: 'Tap Invest' },
            { target: 'invest-list', onScreen: under('/apps/invest'), route: '/apps/invest', advance: 'next', title: 'Look before you put money in', body: 'Open one to read how it works. Investments can go down as well as up. What you hold counts in your net worth.' },
        ],
    },

    // Paying from MoneyWise.
    {
        id: 'wallet', title: 'Let payments sort themselves', sub: 'Pay from your MoneyWise wallet', roles: ['personal'],
        asks: /\b(wallet|deposit|top ?up|add money)/i,
        steps: (c) => [
            {
                target: 'wallet-cards', onScreen: at('/wallet'), route: '/wallet', advance: 'next', title: 'Pay from here and it sorts itself',
                body: c.walletActive
                    ? 'When you send, pay bills, save or invest from this wallet, we already know what it was for. Payments made outside MoneyWise need you to say.'
                    : 'Once this wallet is active, whatever you send, pay, save or invest from it is sorted for you. Payments made outside MoneyWise need you to say.',
            },
            c.walletActive
                ? { target: 'wallet-deposit', onScreen: at('/wallet'), route: '/wallet', advance: 'next', optional: true, title: 'Put money in first', body: 'Tap Deposit to move money here from your mobile money.' }
                : { target: 'wallet-activate', onScreen: at('/wallet'), route: '/wallet', advance: 'next', optional: true, title: 'Turn it on when you’re ready', body: 'Your wallet isn’t active yet. This card gets it started. The rest of MoneyWise works without it.' },
            { target: 'wallet-savings', onScreen: at('/wallet'), route: '/wallet', advance: 'next', title: 'Keep some apart', body: 'Savings holds money for things that matter, away from what you spend every day.' },
        ],
    },
    {
        id: 'send', title: 'Send money', sub: 'To a phone, a bank or a MoneyWise user', roles: ['personal'],
        done: (f) => f.sentMoney, achieved: 'sent money', asks: /\b(send|transfer|pay (some|a person|my))/i,
        steps: () => [
            { target: 'inbox-new', onScreen: at('/'), route: '/', advance: 'tap', title: 'Send from Home', body: 'What you send from here is sorted for you. You can always change what it was for.', hint: 'Tap Send' },
            { target: 'send-form', onScreen: at('/requisition/new'), route: '/requisition/new', advance: 'next', title: 'Amount, then who', body: 'Nothing leaves until you’ve checked it on the last page.' },
        ],
    },
    {
        id: 'bills', title: 'Buy airtime or pay a bill', sub: 'Airtime, data, power, water and TV', roles: ['personal', 'owner'], when: (c) => c.bills,
        asks: /\b(bill|airtime|data|bundle|electric|zesco|water|tv)\b/i,
        steps: () => [
            { target: 'home-bills', onScreen: at('/'), route: '/', advance: 'tap', title: 'Bills are on Home', body: 'They are paid from your MoneyWise wallet.', hint: 'Tap Bills' },
            { target: 'bills-list', onScreen: at('/bills'), route: '/bills', advance: 'next', optional: true, title: 'Choose what to pay', body: 'After the first time, it waits under Pay again, so you don’t type the number twice.' },
        ],
    },

    // Keep going.
    {
        id: 'grow', title: 'Plan your net worth', sub: 'Your targets, and how you’re doing', roles: ['personal', 'owner'], asks: /\b(grow|net ?worth|plan)\b/i,
        steps: () => [
            { target: 'home-grow', onScreen: at('/'), route: '/', advance: 'next', title: 'This is where it adds up', body: 'Your net worth is what you own minus what you owe. Sorting keeps the number right. Saving and investing help it grow.' },
            { target: 'grow-start', onScreen: at('/'), route: '/', advance: 'next', optional: true, title: 'Set your targets', body: 'Choose what you want to earn, spend, save and invest. We’ll show each month whether you’re on track.' },
        ],
    },
    {
        id: 'budget', title: 'Set a limit', sub: 'A monthly cap for anything you choose', roles: ['personal', 'owner', 'approver'],
        done: (f) => f.budgetSet, achieved: 'set a budget', asks: /\b(budget|limit|overspend)/i,
        steps: (c) => [
            ...(c.role === 'personal' ? [{ target: 'reporting-budgets', onScreen: at('/reporting'), route: '/reporting', advance: 'tap', title: 'Budgets are in Reporting', body: 'Set a monthly limit for the things you want to spend less on.', hint: 'Tap Budgets' } as TourStep] : []),
            { target: 'budgets-activate', onScreen: at('/budgets'), route: '/budgets', advance: 'next', title: 'Keep this on, then set amounts', body: 'Type a monthly amount for anything you care about below, then save. You can change it anytime.' },
        ],
    },
    {
        id: 'due', title: 'Never miss a bill', sub: 'Get a reminder before it’s due', roles: ALL, asks: /\b(remind|due|schedule|calendar)/i,
        steps: () => [{ target: 'schedules-add', onScreen: at('/schedules'), route: '/schedules', advance: 'next', button: 'Done', title: 'Add what’s due', body: 'Rent, school fees, a subscription. Say how much and when, and we’ll remind you before the day.' }],
    },
    {
        id: 'ask', title: 'Ask for anything', sub: 'Questions about your money, answered', roles: ['personal', 'owner', 'approver'],
        done: (f) => f.usedAssistant, achieved: 'asked your first question', asks: /\b(ask|assistant|intelligence)\b/i,
        steps: () => [{ target: 'assistant-composer', onScreen: at('/assistant', '/bi'), route: assistantRoute(), advance: 'next', fixed: true, button: 'Done', title: 'Ask in your own words', body: 'Try “Where did my money go this month?” If it suggests a change, nothing happens until you approve it.' }],
    },
    {
        id: 'partners', title: 'Share with family', sub: 'You choose what they can see', roles: ['personal'], asks: /\b(partner|family|couple|friend|share)/i,
        steps: () => [{ target: 'home-friends', onScreen: at('/'), route: '/', advance: 'tap', fixed: true, title: 'Partners and friends', body: 'Invite someone here. They only see what you choose to share.', hint: 'Tap to open' }],
    },

    // Business.
    {
        id: 'request', title: 'Ask to spend', sub: 'Make a request and follow it', roles: BIZ, done: (f) => f.sentMoney, achieved: 'got your first request paid', asks: /\b(request|requisition|spend|pay)\b/i,
        steps: () => [
            { ...REQUEST, advance: 'tap', hint: 'Tap Request' },
            { target: 'send-form', onScreen: at('/requisition/new'), route: '/requisition/new', advance: 'next', title: 'Amount, then who and what for', body: 'You check it all on the last page. Then it goes to whoever approves.' },
        ],
    },
    {
        id: 'approve', title: 'Approve a request', sub: 'Pay it, or send it back', roles: BOOKS, asks: /\bapprov/i,
        steps: () => [
            { ...INBOX, advance: 'tap', hint: 'Tap the Inbox' },
            { target: 'inbox-list', onScreen: at('/inbox'), route: '/inbox', advance: 'next', button: 'Done', title: 'Open one to decide', body: 'You’ll see who asked, how much and why. Approve it, or send it back and say what’s missing.' },
        ],
    },
    {
        id: 'paid', title: 'Get paid by a customer', sub: 'Share a link they can pay', roles: ['owner'], asks: /\b(paid|link|customer|invoice)\b/i,
        steps: () => [{ target: 'wallet-paylink', onScreen: at('/wallet'), route: '/wallet', advance: 'tap', title: 'Send a link instead of a number', body: 'Your customer opens it and pays. The money lands in this wallet.', hint: 'Tap Pay Link' }],
    },
    {
        id: 'bizwallet', title: 'Your business wallet', sub: 'Money in, money out, other accounts', roles: BOOKS, asks: /\b(wallet|deposit|top ?up)/i,
        done: (f) => f.deposited, achieved: 'funded your wallet',
        steps: () => [
            { target: 'wallet-cards', onScreen: at('/wallet'), route: '/wallet', advance: 'next', title: 'Swipe between your wallets', body: 'The list below shows the payments for the card you’re on.' },
            { target: 'wallet-groups', onScreen: at('/wallet'), route: '/wallet', advance: 'next', title: 'Banks and mobile money', body: 'Accounts you hold outside MoneyWise are under External.' },
        ],
    },
    {
        id: 'team', title: 'Invite your team', sub: 'Everyone sees only what their role allows', roles: ['owner'], done: (f) => f.teamInvited, achieved: 'invited your first teammate', asks: /\b(team|staff|invite|colleague)/i,
        steps: () => [
            { target: 'menu-team', onScreen: at('/menu'), route: '/menu', advance: 'tap', title: 'Your team is in Menu', body: 'Staff ask to spend, approvers decide.', hint: 'Tap Team Members' },
            { target: 'team-add', onScreen: at('/settings/team'), route: '/settings/team', advance: 'next', title: 'Add someone', body: 'Enter their email and choose their role. They’ll get an invitation.' },
        ],
    },
    {
        id: 'profile', title: 'Add your business details', sub: 'They appear on invoices and receipts', roles: ['owner'], done: (f) => f.businessProfile, achieved: 'added your business details', asks: /\b(logo|address|business details|profile)/i,
        steps: () => [
            { target: 'menu-general', onScreen: at('/menu'), route: '/menu', advance: 'tap', title: 'Settings are in Menu', body: 'Your phone, address and logo go on what customers receive.', hint: 'Tap General Settings' },
            { target: 'settings-details', onScreen: at('/settings/general'), route: '/settings/general', advance: 'next', title: 'Fill in what customers should see', body: 'Then tap Save changes.' },
        ],
    },

    // A look round the Menu, offered the first time it opens.
    {
        id: 'menu', title: 'What’s in Menu', sub: 'Services, settings and lessons', roles: ALL,
        steps: (c) => [
            { target: 'menu-services', onScreen: at('/menu'), route: '/menu', advance: 'next', title: c.role === 'personal' ? 'Where savings can go to work' : 'The rest of your tools', body: c.role === 'personal' ? 'Invest shows funds you can put money into. Loans and the marketplace are here too.' : 'Products, apps, investments and more open from here.' },
            { target: 'menu-learn', onScreen: at('/menu'), route: '/menu', advance: 'next', title: 'Forgot how something works?', body: 'Every lesson is here, to take again whenever you like.' },
        ],
    },
];

export const lessonById = (id: string) => LESSONS.find((l) => l.id === id);
export const lessonsFor = (c: LessonCtx) => LESSONS.filter((l) => l.roles.includes(c.role) && (!l.when || l.when(c)));

/** How the Learn page groups them. */
export const LEARN_GROUPS: Record<'personal' | 'business', { title: string; sub?: string; ids: string[] }[]> = {
    personal: [
        { title: 'Grow your net worth', sub: 'Five short lessons, in order.', ids: ['sort', 'know', 'see', 'save', 'invest'] },
        { title: 'Pay from MoneyWise', ids: ['wallet', 'send', 'bills'] },
        { title: 'Keep going', ids: ['grow', 'budget', 'due', 'ask', 'partners'] },
    ],
    business: [
        { title: 'Every day', ids: ['request', 'approve', 'sort', 'paid', 'bizwallet', 'see'] },
        { title: 'Set up', ids: ['profile', 'team', 'budget', 'due'] },
        { title: 'Keep going', ids: ['grow', 'bills', 'invest', 'ask'] },
    ],
};

/** Offered the first time each place is opened: which lesson, and how it is put. */
export interface Offer { lesson: string; title: string; body: string }
export type Place = 'home' | 'grow' | 'wallet' | 'reporting' | 'menu' | 'bi';
export function offerFor(place: Place, c: LessonCtx): Offer | null {
    const staff = c.role === 'requester';
    switch (place) {
        case 'home': return { lesson: 'start', title: 'Want to see how it works?', body: 'About a minute. You can stop anytime.' };
        case 'grow': return staff || c.role === 'approver' ? null : { lesson: 'grow', title: 'New to Grow?', body: 'See how your net worth is worked out and what moves it.' };
        case 'wallet': return staff ? null : c.role === 'personal'
            ? { lesson: 'wallet', title: 'New to Wallet?', body: 'See how paying from here saves you the sorting.' }
            : { lesson: 'bizwallet', title: 'New to Wallet?', body: 'See where each account’s money is.' };
        case 'reporting': return staff ? null : { lesson: 'see', title: 'New to Reporting?', body: 'See how to find where the money went.' };
        case 'menu': return { lesson: 'menu', title: 'New to Menu?', body: 'A quick look at what’s in here.' };
        case 'bi': return staff ? null : { lesson: 'ask', title: 'New to Intelligence?', body: 'See what you can ask about your money.' };
    }
}

/** The lesson that answers "how do I …?", if there is one. Only for questions about how to do something. */
export function lessonForQuestion(text: string, c: LessonCtx): Lesson | null {
    if (!/\b(how (do|can|to|does|should)|show me how|teach me|where (do|can|is))\b/i.test(text)) return null;
    return lessonsFor(c).find((l) => l.id !== 'start' && l.asks?.test(text)) ?? null;
}

// ── One thing to learn, in the morning summary ────────────────────────────────
export interface TipState { sorted: number; intents: string[]; done: (id: string) => boolean; seen: (id: string) => boolean; /** Lessons this person can take. */ open: (id: string) => boolean }
const TIPS: { id: string; title: string; body: string; intent?: string; ready?: (s: TipState) => boolean }[] = [
    { id: 'see', title: 'See where your money went', body: 'You’ve sorted enough payments for Reporting to be useful.', ready: (s) => s.sorted >= 5 },
    { id: 'sort', title: 'Sort what comes in', body: 'Say what each payment was for. Everything else here builds on it.', ready: (s) => s.sorted === 0 },
    { id: 'due', title: 'Never miss a bill', body: 'Tell us what’s due and we’ll remind you before the day.', intent: 'pay_bills' },
    { id: 'save', title: 'Give your money a name', body: 'Set a goal and keep it apart from what you spend.', intent: 'save' },
    { id: 'invest', title: 'See the funds before you decide', body: 'Read how each one works. There’s no need to put money in today.', intent: 'invest' },
    { id: 'grow', title: 'See what you own, minus what you owe', body: 'Grow shows your net worth and what moves it.', intent: 'grow_net_worth' },
    { id: 'partners', title: 'Manage money together', body: 'Invite someone and choose what they can see.', intent: 'family' },
    { id: 'wallet', title: 'Let payments sort themselves', body: 'What you pay from your MoneyWise wallet doesn’t need sorting.' },
    { id: 'know', title: 'Know where your money is', body: 'Every account and its balance, on one card.' },
    { id: 'save', title: 'Give your money a name', body: 'Set a goal and keep it apart from what you spend.' },
    { id: 'budget', title: 'Want to spend less on something?', body: 'Choose a monthly limit and see how close you are.', ready: (s) => s.sorted >= 5 },
    { id: 'grow', title: 'See what you own, minus what you owe', body: 'Grow shows your net worth and what moves it.' },
    { id: 'invest', title: 'See the funds before you decide', body: 'Read how each one works. There’s no need to put money in today.' },
];
/** The one tip for today: what they came for first, never something already done or already shown. */
export function tipFor(s: TipState) {
    const open = TIPS.filter((t) => s.open(t.id) && !s.done(t.id) && !s.seen(t.id) && (!t.ready || t.ready(s)) && (!t.intent || s.intents.includes(t.intent)));
    return open[0] ?? null;
}
