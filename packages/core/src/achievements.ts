export type BadgeTier = 'BRONZE' | 'SILVER' | 'GOLD' | 'PLATINUM';
/** How each tier looks. Bronze, silver, gold and platinum read at a glance and stay readable on white. */
export const TIER_STYLE: Record<BadgeTier, { label: string; color: string; soft: string; ink: string }> = {
    BRONZE: { label: 'Bronze', color: '#B87333', soft: '#FBEFE3', ink: '#7A4A1E' },
    SILVER: { label: 'Silver', color: '#8A94A6', soft: '#EEF1F6', ink: '#4B5565' },
    GOLD: { label: 'Gold', color: '#E0A100', soft: '#FFF6D6', ink: '#7A5900' },
    PLATINUM: { label: 'Platinum', color: '#5B6BD6', soft: '#E9ECFF', ink: '#2F3A91' },
};

export interface MissionStep {
    id: string;
    title: string;
    description: string;
    targetPath: string;
    targetSelector: string;
    arrowPosition?: 'top' | 'bottom' | 'left' | 'right';
    /**
     * Overrides `arrowPosition` on narrow (mobile web) viewports. The desktop
     * left sidebar and the mobile bottom nav / sticky header put the same
     * logical target in a completely different part of the screen (vertical
     * list vs. horizontal bar), so a single arrow direction can't serve both.
     */
    mobileArrowPosition?: 'top' | 'bottom' | 'left' | 'right';
    /** A lucide icon name for what this step does (Settings, UserPlus, Send...). */
    icon?: string;
    /**
     * The target is a form to fill in, not a button to press: the tour frames it without a pointer, keeps its card clear of
     * the fields, and moves on only when the person presses Next or the button matched by `finishSelector` (such as Save).
     */
    area?: boolean;
    finishSelector?: string;
}

/** A guided walk through one task: the same steps as a mission, with no badge attached. */
export interface GuidedTour {
    id: string;
    title: string;
    icon: string;
    steps: MissionStep[];
}

export interface OnboardingAchievement {
    id: string;
    title: string;
    description: string;
    category: 'FIRST_STEPS' | 'ONBOARDING' | 'EXPLORER' | 'POWER_USER';
    icon: string;
    badgeName: string;
    badgeColor: string;
    xp: number;
    steps: MissionStep[];
    /**
     * Easy badges: unlocked simply by opening one of these pages while signed in, no guided tour. A path matches itself and anything under
     * it ('/' matches only the home page). Someone can earn these by accident, which is the point: a first win that feels good.
     */
    autoVisit?: string[];
    /** Set when the badge comes from the server's catalogue: its tier and the points it gifted. */
    tier?: BadgeTier;
    giftPoints?: number;
    completed: boolean;
    completedAt?: string;
}

export const INITIAL_ACHIEVEMENTS: OnboardingAchievement[] = [
    {
        id: 'visit_home',
        title: 'Say Hello',
        description: 'You opened MoneyWise Pro. Welcome aboard!',
        category: 'FIRST_STEPS',
        icon: 'Sparkles',
        badgeName: 'Welcome Aboard',
        badgeColor: '#F5A623',
        xp: 10,
        completed: false,
        autoVisit: ['/', '/requisitions'],
        steps: [],
    },
    {
        id: 'visit_settings',
        title: 'Look Around Settings',
        description: 'Open Settings to see everything you can set up.',
        category: 'FIRST_STEPS',
        icon: 'Settings',
        badgeName: 'Settings Explorer',
        badgeColor: '#F5A623',
        xp: 10,
        completed: false,
        autoVisit: ['/settings'],
        steps: [],
    },
    {
        id: 'visit_bi',
        title: 'Peek at Your Numbers',
        description: 'Open Business Intelligence and see how your money is moving.',
        category: 'FIRST_STEPS',
        icon: 'BarChart3',
        badgeName: 'Curious Mind',
        badgeColor: '#F5A623',
        xp: 15,
        completed: false,
        autoVisit: ['/intelligence'],
        steps: [],
    },
    {
        id: 'visit_schedules',
        title: 'Open the Calendar',
        description: 'Open Schedules to see upcoming payments and reminders.',
        category: 'FIRST_STEPS',
        icon: 'Calendar',
        badgeName: 'Calendar Peeker',
        badgeColor: '#F5A623',
        xp: 10,
        completed: false,
        autoVisit: ['/schedules'],
        steps: [],
    },
    {
        id: 'visit_budgets',
        title: 'Visit Budgets',
        description: 'Open Budgets, where you plan what to spend.',
        category: 'FIRST_STEPS',
        icon: 'PieChart',
        badgeName: 'Budget Watcher',
        badgeColor: '#F5A623',
        xp: 15,
        completed: false,
        autoVisit: ['/budgets'],
        steps: [],
    },
    {
        id: 'visit_savings',
        title: 'Visit Savings',
        description: 'Open Savings and take a look at your goals.',
        category: 'FIRST_STEPS',
        icon: 'PiggyBank',
        badgeName: 'Piggy Bank',
        badgeColor: '#F5A623',
        xp: 15,
        completed: false,
        autoVisit: ['/savings'],
        steps: [],
    },
    {
        id: 'visit_marketplace',
        title: 'Go Window Shopping',
        description: 'Browse the Marketplace and see what is on offer.',
        category: 'FIRST_STEPS',
        icon: 'ShoppingBag',
        badgeName: 'Window Shopper',
        badgeColor: '#F5A623',
        xp: 15,
        completed: false,
        autoVisit: ['/marketplace'],
        steps: [],
    },
    {
        id: 'visit_new_sale',
        title: 'Start a Sale',
        description: 'Open New Sale. You do not have to finish it.',
        category: 'FIRST_STEPS',
        icon: 'Receipt',
        badgeName: 'Sale Starter',
        badgeColor: '#F5A623',
        xp: 15,
        completed: false,
        autoVisit: ['/sales/new'],
        steps: [],
    },
    {
        id: 'visit_send',
        title: 'Open Send',
        description: 'Open the Send screen, ready for when you need it.',
        category: 'FIRST_STEPS',
        icon: 'Send',
        badgeName: 'Ready to Send',
        badgeColor: '#F5A623',
        xp: 10,
        completed: false,
        autoVisit: ['/send'],
        steps: [],
    },
    {
        id: 'visit_approvals',
        title: 'Check Approvals',
        description: 'Open Approvals to see what is waiting for a decision.',
        category: 'FIRST_STEPS',
        icon: 'CheckCircle2',
        badgeName: 'Approver',
        badgeColor: '#F5A623',
        xp: 10,
        completed: false,
        autoVisit: ['/approvals'],
        steps: [],
    },
    {
        id: 'visit_rewards',
        title: 'Look at Rewards',
        description: 'Open Rewards and see how customers can earn.',
        category: 'FIRST_STEPS',
        icon: 'Gift',
        badgeName: 'Reward Curious',
        badgeColor: '#F5A623',
        xp: 15,
        completed: false,
        autoVisit: ['/rewards/manage'],
        steps: [],
    },
    {
        id: 'visit_invest',
        title: 'Peek at Investing',
        description: 'Open Invest and see the fund prices.',
        category: 'FIRST_STEPS',
        icon: 'TrendingUp',
        badgeName: 'Investor in Waiting',
        badgeColor: '#F5A623',
        xp: 15,
        completed: false,
        autoVisit: ['/invest/accounts', '/invest/prices'],
        steps: [],
    },
    {
        id: 'add_team_member',
        title: 'Build Your Team',
        description: 'Invite your team members to collaborate on requisitions and financial approvals.',
        category: 'ONBOARDING',
        icon: 'Users',
        badgeName: 'Team Builder',
        badgeColor: '#006AFF', // ONBOARDING tier
        xp: 100,
        completed: false,
        steps: [
            {
                id: 'step_nav_settings', icon: 'Settings',
                title: 'Open Settings',
                description: 'Your team, accounts and connections are all managed in Settings.',
                targetPath: '/requisitions',
                targetSelector: 'data-tour-target="nav-settings"',
                arrowPosition: 'right',
                mobileArrowPosition: 'top',
            },
            {
                id: 'step_click_team_tab', icon: 'Users',
                title: 'Open Team Members',
                description: 'Everyone who can use this business account is listed here.',
                targetPath: '/settings',
                targetSelector: 'data-tour-target="settings-team-tab"',
                arrowPosition: 'bottom',
            },
            {
                id: 'step_click_add_member', icon: 'UserPlus',
                title: 'Add a member',
                description: 'Invite someone by email. You choose what they can do, such as request, approve or pay.',
                targetPath: '/settings',
                targetSelector: 'data-tour-target="add-team-btn"',
                arrowPosition: 'bottom',
            },
            {
                id: 'step_submit_add_user', icon: 'Send',
                title: 'Send the invite',
                description: 'Fill in their details, then press Add User. They get an email to join.',
                targetPath: '/settings',
                targetSelector: 'data-tour-target="add-user-form"',
                area: true,
                finishSelector: 'data-tour-target="modal-submit-add-user"',
                arrowPosition: 'top',
            },
        ],
    },
    {
        id: 'create_first_requisition',
        title: 'Create Your First Request',
        description: 'Submit an outflow requisition request for team expenses or purchasing.',
        category: 'ONBOARDING',
        icon: 'FilePlus',
        badgeName: 'Request Starter',
        badgeColor: '#006AFF', // ONBOARDING tier
        xp: 150,
        completed: false,
        steps: [
            {
                id: 'step_click_new_request', icon: 'Plus',
                title: 'Press New',
                description: 'Everything you can record starts from the New button, on Home and on your Inbox.',
                targetPath: '/requisitions',
                targetSelector: 'data-tour-target="new-menu"',
                arrowPosition: 'bottom',
            },
            {
                id: 'step_pick_requisition', icon: 'Inbox',
                title: 'Choose Expense requisition',
                description: 'A requisition asks for money to be paid out, and goes to an approver first.',
                targetPath: '/requisitions',
                targetSelector: 'data-tour-target="new-expense-requisition"',
                arrowPosition: 'left',
            },
            {
                id: 'step_fill_description', icon: 'PencilLine',
                title: 'Say what it is for',
                description: 'Type the purpose, such as "Office supplies". Approvers see this first.',
                targetPath: '/requisitions',
                targetSelector: 'data-tour-target="req-input-description"',
                arrowPosition: 'bottom',
                area: true,
            },
            {
                id: 'step_submit_request', icon: 'Send',
                title: 'Add the items, then submit',
                description: 'Press Next through each part. On the last one, Submit sends it for approval.',
                targetPath: '/requisitions',
                targetSelector: 'data-tour-target="req-proceed"',
                arrowPosition: 'top',
            },
        ],
    },
    {
        id: 'explore_bi',
        title: 'Explore Business Intelligence',
        description: 'Discover real-time analytics, spending trends, and AI-powered financial forecasts.',
        category: 'EXPLORER',
        icon: 'Sparkles',
        badgeName: 'Data Voyager',
        badgeColor: '#03D47C', // EXPLORER tier
        xp: 120,
        completed: false,
        steps: [
            {
                id: 'step_nav_bi', icon: 'Sparkles',
                title: 'Open Business Intelligence',
                description: 'See how money is moving through the business, updated as it happens.',
                targetPath: '/requisitions',
                targetSelector: 'data-tour-target="nav-bi-tab"',
                arrowPosition: 'right',
                mobileArrowPosition: 'top',
            },
            {
                id: 'step_explore_insights', icon: 'BarChart3',
                title: 'Open Insights',
                description: 'Charts of your spending and income, with trends worth knowing about.',
                targetPath: '/intelligence',
                targetSelector: 'data-tour-target="bi-insight-card"',
                arrowPosition: 'bottom',
            },
        ],
    },
    {
        id: 'check_wallet_inflows',
        title: 'Inspect Cash & Inflows',
        description: 'Track incoming payments, sales deposits, and customer invoices in one place.',
        category: 'EXPLORER',
        icon: 'ArrowDownLeft',
        badgeName: 'Cash Commander',
        badgeColor: '#03D47C', // EXPLORER tier
        xp: 100,
        completed: false,
        steps: [
            {
                id: 'step_click_inflows_tab', icon: 'ArrowDownLeft',
                title: 'Open Inflows',
                description: 'Every payment that comes in lands here: sales, deposits and customer payments.',
                targetPath: '/requisitions',
                targetSelector: 'data-tour-target="inbox-mode-inflows"',
                arrowPosition: 'bottom',
            },
        ],
    },
    {
        id: 'schedule_payment',
        title: 'Check Schedules & Calendar',
        description: 'Set up automated recurring payments, deadlines, and notification alerts.',
        category: 'POWER_USER',
        icon: 'Calendar',
        badgeName: 'Automation Pro',
        badgeColor: '#002E3B', // POWER_USER tier
        xp: 200,
        completed: false,
        steps: [
            {
                id: 'step_click_schedules', icon: 'CalendarDays',
                title: 'Open Schedules',
                description: 'Bills and payments that repeat, with reminders before they are due.',
                targetPath: '/requisitions',
                targetSelector: 'data-tour-target="nav-schedules-tab"',
                arrowPosition: 'right',
                mobileArrowPosition: 'bottom',
            },
            {
                id: 'step_click_new_schedule', icon: 'CalendarPlus',
                title: 'Add to the schedule',
                description: 'Set up a payment that repeats, such as rent or a subscription.',
                targetPath: '/schedules',
                targetSelector: 'data-tour-target="new-schedule-btn"',
                arrowPosition: 'bottom',
                // Desktop's button sits in the page header (room below it); mobile's
                // is a FAB pinned to the bottom-right corner (only room above it).
                mobileArrowPosition: 'top',
            },
            {
                id: 'step_save_schedule', icon: 'Save',
                title: 'Save it',
                description: 'Enter the amount and how often it is due, then press Add to Schedule.',
                area: true,
                finishSelector: 'data-tour-target="save-schedule-btn"',
                targetPath: '/schedules',
                targetSelector: 'data-tour-target="schedule-form"',
                arrowPosition: 'top',
            },
        ],
    },
];

const STORAGE_KEY = 'moneywise_achievements_v1';

export function loadAchievementsState(): OnboardingAchievement[] {
    try {
        if (typeof localStorage === 'undefined') return INITIAL_ACHIEVEMENTS;
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return INITIAL_ACHIEVEMENTS;
        const saved: Record<string, { completed: boolean; completedAt?: string }> = JSON.parse(raw);
        return INITIAL_ACHIEVEMENTS.map((item) => ({
            ...item,
            completed: saved[item.id]?.completed ?? false,
            completedAt: saved[item.id]?.completedAt,
        }));
    } catch {
        return INITIAL_ACHIEVEMENTS;
    }
}

export function saveAchievementsState(achievements: OnboardingAchievement[]): void {
    try {
        if (typeof localStorage === 'undefined') return;
        const payload: Record<string, { completed: boolean; completedAt?: string }> = {};
        achievements.forEach((a) => {
            if (a.completed) {
                payload[a.id] = { completed: true, completedAt: a.completedAt };
            }
        });
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (e) {
        console.error('Failed to save achievements state:', e);
    }
}

/** The easy badges that open pages earn: which of these a visit to `pathname` unlocks (only the ones not already done). */
export function badgesUnlockedByVisit(achievements: OnboardingAchievement[], pathname: string): OnboardingAchievement[] {
    const p = (pathname.replace(/\/+$/, '') || '/');
    return achievements.filter((a) => !a.completed && (a.autoVisit ?? []).some((v) => (v === '/' ? p === '/' : p === v || p.startsWith(v + '/'))));
}

const step = (s: MissionStep): MissionStep => s;
const sel = (target: string) => `data-tour-target="${target}"`;
const NEW_BUTTON = step({ id: 'press_new', icon: 'Plus', title: 'Press New', description: 'Everything you can record starts from the New button.', targetPath: '/', targetSelector: sel('new-menu'), arrowPosition: 'bottom' });

/**
 * The guided version of each Getting Started task on the business Home page: shows where the task lives and how to
 * start it, on the screens the person really uses. A step on another page first points at its link in the sidebar.
 * Tasks done in a dialog on Home (sources, bills, team, store link) have no tour.
 */
export const GUIDED_TOURS: Record<string, GuidedTour> = {
    first_payment: {
        id: 'first_payment', title: 'Get paid with a link', icon: 'Link2',
        steps: [step({ id: 'paylink', icon: 'Link2', title: 'Press Pay Link', description: 'Make a link for any amount and share it on WhatsApp. The money lands in this wallet and is booked for you.', targetPath: '/cashbook', targetSelector: sel('wallet-paylink'), arrowPosition: 'bottom' })],
    },
    fund_wallet: {
        id: 'fund_wallet', title: 'Fund your wallet', icon: 'ArrowDownToLine',
        steps: [step({ id: 'deposit', icon: 'ArrowDownToLine', title: 'Press Deposit', description: 'Top up from mobile money or a bank, then pay suppliers and staff straight from MoneyWise.', targetPath: '/cashbook', targetSelector: sel('wallet-deposit'), arrowPosition: 'bottom' })],
    },
    pay_out: {
        id: 'pay_out', title: 'Pay a supplier', icon: 'Send',
        steps: [step({ id: 'send', icon: 'Send', title: 'Press Send Money', description: 'Pay a supplier, a staff member or a bill to mobile money or a bank. It is recorded and categorised for you.', targetPath: '/cashbook', targetSelector: sel('wallet-send'), arrowPosition: 'bottom' })],
    },
    reconcile: {
        id: 'reconcile', title: 'Reconcile your bank', icon: 'Landmark',
        steps: [
            step({ id: 'external', icon: 'Landmark', title: 'Open External Accounts', description: 'Your bank and mobile money accounts outside MoneyWise are kept here.', targetPath: '/cashbook', targetSelector: sel('wallet-external-tab'), arrowPosition: 'bottom' }),
            step({ id: 'start', icon: 'Upload', title: 'Upload its statement', description: 'Choose the account, then press Start Bank Reconciliation and upload its statement. We match each line to your books.', targetPath: '/cashbook', targetSelector: sel('wallet-reconcile'), arrowPosition: 'bottom' }),
        ],
    },
    send_invoice: {
        id: 'send_invoice', title: 'Send an invoice', icon: 'FileText',
        steps: [
            NEW_BUTTON,
            step({ id: 'credit', icon: 'FileText', title: 'Choose Credit sale', description: 'A credit sale invoices the customer now; when they pay, it is matched and booked.', targetPath: '/', targetSelector: sel('new-credit-sale'), arrowPosition: 'left' }),
            step({ id: 'items', icon: 'ShoppingCart', title: 'Add what you are invoicing', description: 'Add the items, choose the customer, then press Record Credit Sale.', targetPath: '/sales/new', targetSelector: sel('sale-catalog'), arrowPosition: 'right', area: true, finishSelector: sel('sale-finish') }),
        ],
    },
    cash_sale: {
        id: 'cash_sale', title: 'Record a sale', icon: 'ShoppingCart',
        steps: [
            NEW_BUTTON,
            step({ id: 'cash', icon: 'ShoppingCart', title: 'Choose Cash sale', description: 'For money you take on the spot: cash, mobile money or card.', targetPath: '/', targetSelector: sel('new-cash-sale'), arrowPosition: 'left' }),
            step({ id: 'items', icon: 'ShoppingCart', title: 'Add what you sold', description: 'Press Add on each item, then Continue to Payment to take the money.', targetPath: '/sales/new', targetSelector: sel('sale-catalog'), arrowPosition: 'right', area: true, finishSelector: sel('sale-finish') }),
        ],
    },
    cash_expense: {
        id: 'cash_expense', title: 'Record an expense', icon: 'Banknote',
        steps: [
            NEW_BUTTON,
            step({ id: 'expense', icon: 'Banknote', title: 'Choose Expense', description: 'For something already paid from an account outside MoneyWise, such as cash.', targetPath: '/', targetSelector: sel('new-expense'), arrowPosition: 'left' }),
            step({ id: 'save', icon: 'Save', title: 'Fill it in, then save', description: 'Enter the amount, what it was for and the account that paid, then press Save entry. We work out the category.', targetPath: '/manual-entry', targetSelector: sel('manual-form'), arrowPosition: 'left', area: true, finishSelector: sel('manual-save') }),
        ],
    },
    run_payroll: {
        id: 'run_payroll', title: 'Set up payroll', icon: 'Users',
        steps: [
            step({ id: 'app', icon: 'Users', title: 'Open Payroll', description: 'Payroll is one of your apps. Press Activate the first time, then Open App.', targetPath: '/apps', targetSelector: sel('app-payroll'), arrowPosition: 'bottom' }),
            step({ id: 'staff', icon: 'UserPlus', title: 'Add your staff', description: 'Add each person with their pay. PAYE, NAPSA and NHIMA are worked out for you when you run payroll.', targetPath: '/apps/payroll', targetSelector: sel('payroll-new-member'), arrowPosition: 'bottom' }),
        ],
    },
    campaign: {
        id: 'campaign', title: 'Email your customers', icon: 'Mail',
        steps: [
            step({ id: 'app', icon: 'UserCheck', title: 'Open Customers', description: 'Customers is one of your apps. Press Activate the first time, then Open App.', targetPath: '/apps', targetSelector: sel('app-crm'), arrowPosition: 'bottom' }),
            step({ id: 'email', icon: 'Mail', title: 'Press Email Customers', description: 'Write about an offer and send it to all your customers, or just one group.', targetPath: '/apps/crm', targetSelector: sel('crm-email'), arrowPosition: 'bottom' }),
        ],
    },
    phone_capture: {
        id: 'phone_capture', title: 'Capture from your phone', icon: 'Smartphone',
        steps: [
            step({ id: 'tab', icon: 'Share2', title: 'Open Integrations', description: 'Everything MoneyWise connects to is listed here.', targetPath: '/settings', targetSelector: sel('settings-integrations-tab'), arrowPosition: 'bottom' }),
            step({ id: 'momo', icon: 'Smartphone', title: 'Open Mobile Money & SMS', description: 'With the MoneyWise app on your phone, each mobile money SMS is recorded for you. See what it has captured here.', targetPath: '/settings', targetSelector: sel('integration-momo'), arrowPosition: 'bottom' }),
        ],
    },
};
