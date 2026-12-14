/**
 * Daily feature-usage tracking.
 *
 * Every authenticated client (web, iOS, Android) calls this same API, so recording usage here covers all three
 * with one implementation and cannot be forgotten on a new screen. After a successful authenticated request that
 * matches a known feature, one `feature_used` event is sent to PostHog:
 *
 *   distinct id  = the user's id (same id the web/mobile SDKs identify with, so sessions and usage join up)
 *   group        = organization (so PostHog can answer "how many days did THIS business use sales features?")
 *   properties   = feature, feature_group, account_type ('business' | 'personal'), organization_id, platform, role
 *
 * Counting events by `feature` per day, broken down by `account_type`, gives usage frequency; counting distinct
 * `organization_id` per day gives daily-active organisations.
 *
 * Never throws and never delays the response: it runs on the `finish` event and is fire-and-forget.
 */
import { posthogClient } from './posthog';
import { supabase } from './supabase';

export type FeatureGroup =
    | 'money_in'
    | 'money_out'
    | 'sales'
    | 'invoicing'
    | 'expenses'
    | 'reporting'
    | 'payroll'
    | 'savings'
    | 'investing'
    | 'external_tracking'
    | 'customers'
    | 'products'
    | 'classification'
    | 'reconciliation'
    | 'purchasing'
    | 'schedules'
    | 'integrations'
    | 'team'
    | 'assistant'
    | 'marketplace';

interface FeatureRule {
    method: 'GET' | 'POST' | 'PUT' | 'PATCH';
    /** Matched against the request path with the query string removed. */
    path: RegExp;
    feature: string;
    group: FeatureGroup;
    /** Extra condition on the request (e.g. only an approval, not every status change). */
    when?: (req: any) => boolean;
    /** Extra properties worth keeping on the event. Keep these small and non-sensitive (no amounts, names or phone numbers). */
    props?: (req: any) => Record<string, unknown>;
}

const ID = '[^/]+';

/**
 * Add a line here to track a new feature. Order only matters for overlapping patterns (first match wins).
 * Both account types share most money features; `account_type` on the event separates them.
 */
const RULES: FeatureRule[] = [
    // ── Money in ──────────────────────────────────────────────────────────────────────────
    { method: 'POST', path: /^\/cashbook\/wallet-deposit-intent$/, feature: 'deposit_started', group: 'money_in' },
    { method: 'POST', path: /^\/lenco\/wallet-deposit-intent$/, feature: 'deposit_started', group: 'money_in' },
    { method: 'POST', path: /^\/cashbook\/inflow$/, feature: 'cash_inflow_logged', group: 'money_in' },
    { method: 'POST', path: /^\/tap\/requests$/, feature: 'payment_requested', group: 'money_in' },
    { method: 'POST', path: /^\/pay-links\/store-link$/, feature: 'payment_link_created', group: 'money_in' },
    { method: 'POST', path: /^\/organizations\/payment-links$/, feature: 'payment_link_created', group: 'money_in' },

    // ── Money out ─────────────────────────────────────────────────────────────────────────
    { method: 'POST', path: new RegExp(`^/requisitions/${ID}/(disburse|auto-disburse|disburse-excess)$`), feature: 'money_sent', group: 'money_out' },
    { method: 'POST', path: new RegExp(`^/requisitions/${ID}/disburse-payroll$`), feature: 'payroll_paid', group: 'payroll' },
    { method: 'POST', path: /^\/pay-links\/pay$/, feature: 'money_sent', group: 'money_out', props: () => ({ channel: 'wallet_to_wallet' }) },
    { method: 'POST', path: /^\/cashbook\/(wallets\/transfer|transfer-to-wallet)$/, feature: 'wallet_transfer', group: 'money_out' },

    // ── Expenses ──────────────────────────────────────────────────────────────────────────
    {
        method: 'POST', path: /^\/requisitions$/, feature: 'expense_requested', group: 'expenses',
        props: (req) => ({ requisition_type: typeof req.body?.type === 'string' ? req.body.type : undefined }),
    },
    {
        method: 'PATCH', path: new RegExp(`^/requisitions/${ID}/status$`), feature: 'expense_approved', group: 'expenses',
        when: (req) => req.body?.status === 'AUTHORISED',
    },
    { method: 'POST', path: /^\/cashbook\/manual-entry$/, feature: 'manual_entry_logged', group: 'expenses', props: (req) => ({ direction: typeof req.body?.direction === 'string' ? req.body.direction : undefined }) },
    { method: 'POST', path: new RegExp(`^/requisitions/${ID}/scan-receipts$`), feature: 'receipt_scanned', group: 'expenses' },
    { method: 'POST', path: /^\/requisitions\/scan-invoice$/, feature: 'receipt_scanned', group: 'expenses' },

    // ── Sales & invoicing ─────────────────────────────────────────────────────────────────
    { method: 'POST', path: /^\/cashbook\/manual-sale$/, feature: 'sale_recorded', group: 'sales', props: () => ({ channel: 'manual' }) },
    { method: 'POST', path: /^\/invoices$/, feature: 'invoice_created', group: 'invoicing' },
    { method: 'POST', path: new RegExp(`^/invoices/${ID}/send$`), feature: 'invoice_sent', group: 'invoicing' },
    { method: 'POST', path: new RegExp(`^/invoices/${ID}/pay-link$`), feature: 'invoice_pay_link_created', group: 'invoicing' },
    { method: 'POST', path: /^\/invoices\/allocate$/, feature: 'invoice_payment_recorded', group: 'invoicing' },
    { method: 'POST', path: /^\/organizations\/products$/, feature: 'product_created', group: 'products' },
    { method: 'POST', path: /^\/crm\/customers$/, feature: 'customer_added', group: 'customers' },
    { method: 'POST', path: /^\/crm\/campaigns\/send$/, feature: 'campaign_sent', group: 'customers' },

    // ── Payroll ───────────────────────────────────────────────────────────────────────────
    { method: 'POST', path: /^\/payroll\/runs(\/import)?$/, feature: 'payroll_run_created', group: 'payroll' },
    { method: 'POST', path: new RegExp(`^/payroll/runs/${ID}/approve$`), feature: 'payroll_run_approved', group: 'payroll' },

    // ── Financial information (the books) ─────────────────────────────────────────────────
    { method: 'POST', path: /^\/journal-entries$/, feature: 'journal_entry_posted', group: 'reporting' },
    { method: 'POST', path: /^\/accounts$/, feature: 'account_created', group: 'reporting' },
    { method: 'POST', path: /^\/budgets$/, feature: 'budget_set', group: 'reporting' },
    {
        method: 'GET', path: /^\/reports\/([a-z-]+)$/, feature: 'report_viewed', group: 'reporting',
        props: (req) => ({ report: String(req.path || '').split('/')[2] }),
    },

    // ── Savings & investing (mostly personal) ─────────────────────────────────────────────
    { method: 'POST', path: /^\/savings$/, feature: 'savings_goal_created', group: 'savings' },
    { method: 'POST', path: new RegExp(`^/savings/${ID}/(deposit|member-deposit)$`), feature: 'savings_deposit', group: 'savings' },
    { method: 'POST', path: new RegExp(`^/savings/${ID}/contributions$`), feature: 'savings_deposit', group: 'savings', props: () => ({ channel: 'group_contribution' }) },
    { method: 'POST', path: new RegExp(`^/savings/${ID}/withdraw$`), feature: 'savings_withdrawal', group: 'savings' },
    { method: 'POST', path: /^\/investments\/(intents|wallet-transfer)$/, feature: 'investment_made', group: 'investing' },
    { method: 'POST', path: /^\/investments\/accounts\/(connect|apply|apply-with-kyc)$/, feature: 'investor_account_linked', group: 'investing' },

    // ── External transactions (money that moved outside MoneyWise) ────────────────────────
    { method: 'POST', path: /^\/momo-capture\/paste$/, feature: 'external_transaction_captured', group: 'external_tracking' },
    { method: 'POST', path: new RegExp(`^/momo-capture/${ID}/post$`), feature: 'external_transaction_posted', group: 'external_tracking' },
    { method: 'POST', path: new RegExp(`^/cashbook/external-wallets/${ID}/import-statement$`), feature: 'external_statement_imported', group: 'reconciliation' },

    // ── Classifying transactions (what keeps the books current) ───────────────────────────
    { method: 'POST', path: new RegExp(`^/cashbook/${ID}/classify$`), feature: 'transaction_classified', group: 'classification', props: () => ({ via: 'single' }) },
    { method: 'PATCH', path: new RegExp(`^/cashbook/${ID}/account$`), feature: 'transaction_classified', group: 'classification', props: () => ({ via: 'account_change' }) },
    { method: 'POST', path: /^\/cashbook\/classify-bulk$/, feature: 'transaction_classified', group: 'classification', props: () => ({ via: 'bulk' }) },
    { method: 'PATCH', path: new RegExp(`^/requisitions/items/${ID}/account$`), feature: 'transaction_classified', group: 'classification', props: () => ({ via: 'expense_item' }) },
    { method: 'POST', path: new RegExp(`^/requisitions/${ID}/approve-categorization$`), feature: 'transaction_classified', group: 'classification', props: () => ({ via: 'approved_suggestion' }) },
    { method: 'POST', path: new RegExp(`^/categorization/${ID}/accept$`), feature: 'transaction_classified', group: 'classification', props: () => ({ via: 'accepted_suggestion' }) },
    { method: 'POST', path: /^\/onboarding\/business\/classify-confirm$/, feature: 'transaction_classified', group: 'classification', props: () => ({ via: 'onboarding' }) },
    { method: 'PATCH', path: new RegExp(`^/cashbook/${ID}/narrate$`), feature: 'transaction_narrated', group: 'classification' },
    { method: 'POST', path: /^\/ai\/rules$/, feature: 'categorising_rule_created', group: 'classification' },

    // ── Reconciling ───────────────────────────────────────────────────────────────────────
    { method: 'POST', path: new RegExp(`^/cashbook/external-wallets/${ID}/import-preview$`), feature: 'statement_uploaded', group: 'reconciliation' },
    { method: 'POST', path: /^\/cashbook\/external-wallets$/, feature: 'bank_account_added', group: 'reconciliation' },
    { method: 'POST', path: /^\/cashbook\/reconcile$/, feature: 'cash_counted', group: 'reconciliation' },
    { method: 'POST', path: new RegExp(`^/momo-capture/balance-checks/${ID}/adjust$`), feature: 'balance_difference_fixed', group: 'reconciliation' },

    // ── More books ────────────────────────────────────────────────────────────────────────
    { method: 'POST', path: /^\/accounting\/vat\/return\/file$/, feature: 'vat_return_filed', group: 'reporting' },
    { method: 'PUT', path: /^\/accounting\/lock$/, feature: 'period_locked', group: 'reporting' },
    { method: 'POST', path: /^\/accounting\/import$/, feature: 'books_imported', group: 'reporting' },
    { method: 'POST', path: /^\/accounting\/quotes$/, feature: 'quote_created', group: 'invoicing' },
    { method: 'POST', path: /^\/accounting\/credit-notes\/(customer|supplier)$/, feature: 'credit_note_created', group: 'invoicing' },

    // ── Invoice follow-up ─────────────────────────────────────────────────────────────────
    { method: 'POST', path: new RegExp(`^/invoices/${ID}/remind$`), feature: 'invoice_reminder_sent', group: 'invoicing' },
    { method: 'PUT', path: /^\/invoices\/reminder-settings$/, feature: 'invoice_reminders_set_up', group: 'invoicing' },
    { method: 'POST', path: /^\/organizations\/payment-links\/invoice$/, feature: 'payment_link_created', group: 'money_in', props: () => ({ channel: 'invoice' }) },

    // ── Suppliers, bills and stock ────────────────────────────────────────────────────────
    { method: 'POST', path: /^\/purchasing\/suppliers$/, feature: 'supplier_added', group: 'purchasing' },
    { method: 'POST', path: /^\/purchasing\/orders$/, feature: 'purchase_order_created', group: 'purchasing' },
    { method: 'POST', path: /^\/purchasing\/bills$/, feature: 'bill_recorded', group: 'purchasing' },
    { method: 'POST', path: new RegExp(`^/purchasing/bills/${ID}/(pay|wallet-pay)$`), feature: 'bill_paid', group: 'purchasing' },
    { method: 'POST', path: /^\/(purchasing\/stock\/adjust|stock\/(use|restock|loss))$/, feature: 'stock_updated', group: 'purchasing' },
    { method: 'POST', path: /^\/vouchers$/, feature: 'voucher_created', group: 'money_out' },

    // ── Schedules and automations ─────────────────────────────────────────────────────────
    { method: 'POST', path: /^\/schedules(\/suggestions\/accept)?$/, feature: 'schedule_added', group: 'schedules' },
    { method: 'POST', path: new RegExp(`^/schedules/${ID}/run-now$`), feature: 'schedule_run', group: 'schedules' },
    { method: 'PATCH', path: new RegExp(`^/automations/${ID}$`), feature: 'automation_changed', group: 'schedules' },

    // ── Payroll set-up ────────────────────────────────────────────────────────────────────
    { method: 'POST', path: /^\/payroll\/staff$/, feature: 'staff_added', group: 'payroll' },

    // ── Customers, rewards and the online store ───────────────────────────────────────────
    { method: 'PUT', path: /^\/rewards\/program$/, feature: 'rewards_set_up', group: 'customers' },
    { method: 'POST', path: /^\/rewards\/vouchers\/use$/, feature: 'reward_redeemed', group: 'customers' },
    { method: 'POST', path: /^\/onboarding\/business\/milestones\/store-shared$/, feature: 'store_link_shared', group: 'marketplace' },
    { method: 'PUT', path: /^\/marketplace\/my-store-theme$/, feature: 'store_customised', group: 'marketplace' },
    { method: 'POST', path: /^\/marketplace\/ads$/, feature: 'ad_created', group: 'marketplace' },
    { method: 'POST', path: /^\/marketplace\/orders$/, feature: 'marketplace_order_placed', group: 'marketplace' },
    { method: 'POST', path: /^\/marketplace\/rfq$/, feature: 'price_request_posted', group: 'marketplace' },
    { method: 'POST', path: new RegExp(`^/salon/bookings/${ID}/complete$`), feature: 'booking_completed', group: 'sales' },
    { method: 'POST', path: /^\/loans\/applications$/, feature: 'loan_applied', group: 'money_in' },

    // ── Capturing and connecting sources ──────────────────────────────────────────────────
    { method: 'POST', path: /^\/captures\/upload$/, feature: 'capture_uploaded', group: 'external_tracking' },
    { method: 'POST', path: new RegExp(`^/captures/(${ID}/approve|bulk-approve)$`), feature: 'capture_approved', group: 'external_tracking' },
    { method: 'POST', path: new RegExp(`^/momo-capture/ingest/${ID}/post$`), feature: 'external_transaction_posted', group: 'external_tracking' },
    { method: 'POST', path: /^\/momo-capture\/(token|settings\/capture-here)$/, feature: 'phone_capture_set_up', group: 'integrations' },
    { method: 'POST', path: /^\/integrations\/(masterfees|sage)\/connect$/, feature: 'integration_connected', group: 'integrations', props: (req) => ({ integration: String(req.path || '').split('/')[2] }) },
    { method: 'POST', path: /^\/integrations\/composio\/[a-z0-9_-]+\/complete$/, feature: 'integration_connected', group: 'integrations', props: (req) => ({ integration: String(req.path || '').split('/')[3] }) },
    { method: 'POST', path: /^\/integrations\/(masterfees\/sync|sage\/sync|gmail\/sync|quickbooks\/sync\/[^/]+)$/, feature: 'integration_synced', group: 'integrations', props: (req) => ({ integration: String(req.path || '').split('/')[2] }) },

    // ── Team and assistant ────────────────────────────────────────────────────────────────
    { method: 'POST', path: /^\/users$/, feature: 'team_member_added', group: 'team' },
    { method: 'POST', path: /^\/departments$/, feature: 'department_created', group: 'team' },
    { method: 'POST', path: new RegExp(`^/requisitions/${ID}/messages$`), feature: 'team_message_sent', group: 'team' },
    { method: 'POST', path: /^\/ai\/(agent\/chat|assistant)$/, feature: 'assistant_asked', group: 'assistant' },
    { method: 'POST', path: /^\/ai\/agent\/approve$/, feature: 'assistant_action_approved', group: 'assistant' },
];

/** Plain names for every tracked feature. The list of all of them is what lets a report show the ones nobody uses. */
export const FEATURE_LABELS: Record<string, string> = {
    deposit_started: 'Depositing money', cash_inflow_logged: 'Logging cash received', payment_requested: 'Requesting a payment', payment_link_created: 'Payment links',
    money_sent: 'Sending money', wallet_transfer: 'Moving money between wallets', voucher_created: 'Vouchers', loan_applied: 'Loan applications',
    expense_requested: 'Expense requests', expense_approved: 'Approving expenses', manual_entry_logged: 'Manual entries', receipt_scanned: 'Scanning receipts',
    sale_recorded: 'Recording sales', booking_completed: 'Bookings',
    invoice_created: 'Creating invoices', invoice_sent: 'Sending invoices', invoice_pay_link_created: 'Invoice pay links', invoice_payment_recorded: 'Recording invoice payments',
    invoice_reminder_sent: 'Invoice reminders', invoice_reminders_set_up: 'Automatic invoice reminders', quote_created: 'Quotes', credit_note_created: 'Credit notes',
    product_created: 'Adding products', customer_added: 'Adding customers', campaign_sent: 'Customer messages (CRM)', rewards_set_up: 'Rewards set-up', reward_redeemed: 'Rewards redeemed',
    transaction_classified: 'Classifying transactions', transaction_narrated: 'Describing transactions', categorising_rule_created: 'Categorising rules',
    statement_uploaded: 'Uploading bank statements', external_statement_imported: 'Importing bank statements', bank_account_added: 'Adding bank accounts',
    cash_counted: 'Cash counts', balance_difference_fixed: 'Fixing balance differences',
    report_viewed: 'Report loads (includes automatic ones)', journal_entry_posted: 'Journal entries', account_created: 'Chart of accounts', budget_set: 'Budgets', vat_return_filed: 'VAT returns',
    period_locked: 'Locking periods', books_imported: 'Importing books',
    payroll_run_created: 'Creating payroll', payroll_run_approved: 'Approving payroll', payroll_paid: 'Paying payroll', staff_added: 'Adding staff',
    supplier_added: 'Adding suppliers', purchase_order_created: 'Purchase orders', bill_recorded: 'Recording bills', bill_paid: 'Paying bills', stock_updated: 'Stock updates',
    schedule_added: 'Adding schedules', schedule_run: 'Running schedules', automation_changed: 'Automations',
    savings_goal_created: 'Savings goals', savings_deposit: 'Saving money', savings_withdrawal: 'Savings withdrawals', investment_made: 'Investing', investor_account_linked: 'Investor accounts',
    external_transaction_captured: 'Pasting phone money messages', external_transaction_posted: 'Posting phone money messages', capture_uploaded: 'Uploading captures', capture_approved: 'Approving captures',
    phone_capture_set_up: 'Phone capture set-up', integration_connected: 'Connecting integrations', integration_synced: 'Syncing integrations',
    team_member_added: 'Adding team members', department_created: 'Departments', team_message_sent: 'Team messages', assistant_asked: 'Asking the assistant', assistant_action_approved: 'Approving assistant actions',
    store_link_shared: 'Sharing the store link', store_customised: 'Customising the store', ad_created: 'Ads', marketplace_order_placed: 'Marketplace orders', price_request_posted: 'Price requests',
};

/** Every tracked feature once, with the area it belongs to. */
export const FEATURE_CATALOGUE: { feature: string; group: FeatureGroup; label: string }[] = [...new Map(RULES.map((r) => [r.feature, r.group])).entries()]
    .map(([feature, group]) => ({ feature, group, label: FEATURE_LABELS[feature] ?? feature }));

// ── Account type lookup (cached; an organisation's type almost never changes) ──────────────
export type OrgInfo = { accountType: 'business' | 'personal'; name: string | null };
const ORG_TTL_MS = 10 * 60 * 1000;
const orgCache = new Map<string, { at: number; info: OrgInfo }>();
const orgInflight = new Map<string, Promise<OrgInfo | null>>();

export async function loadOrg(organizationId: string): Promise<OrgInfo | null> {
    const hit = orgCache.get(organizationId);
    if (hit && Date.now() - hit.at < ORG_TTL_MS) return hit.info;
    const running = orgInflight.get(organizationId);
    if (running) return running;

    const p = (async () => {
        const { data, error } = await supabase
            .from('organizations')
            .select('name, is_personal')
            .eq('id', organizationId)
            .maybeSingle();
        if (error || !data) return null;
        const info: OrgInfo = { accountType: data.is_personal ? 'personal' : 'business', name: data.name ?? null };
        orgCache.set(organizationId, { at: Date.now(), info });
        if (orgCache.size > 2000) orgCache.clear();
        // Describe the organisation once per cache window so PostHog's group profile carries its type.
        try {
            posthogClient?.groupIdentify({
                groupType: 'organization',
                groupKey: organizationId,
                properties: { name: info.name, account_type: info.accountType },
            });
        } catch { /* analytics must never affect the request */ }
        return info;
    })().finally(() => { orgInflight.delete(organizationId); });
    orgInflight.set(organizationId, p);
    return p;
}

const ENVIRONMENT = process.env.NODE_ENV === 'production' ? 'prod' : 'dev';

/** Which client made the request. The mobile app and web both send their own User-Agent; fall back to the optional header. */
export function platformOf(req: any): 'ios' | 'android' | 'web' | 'api' {
    const declared = String(req.headers['x-client-platform'] || '').toLowerCase();
    if (declared === 'ios' || declared === 'android' || declared === 'web') return declared;
    const ua = String(req.headers['user-agent'] || '');
    if (/okhttp|android/i.test(ua) && !/Mozilla/i.test(ua)) return 'android';
    if (/CFNetwork|Darwin/i.test(ua) && !/Mozilla/i.test(ua)) return 'ios';
    if (/Mozilla/i.test(ua)) return 'web';
    return 'api';
}

/** Which tracked feature a request counts as, if any. */
export function matchFeature(req: { method: string; path: string; body?: any }): { feature: string; group: FeatureGroup } | null {
    const path = req.path.split('?')[0].replace(/\/+$/, '') || '/';
    const rule = RULES.find((r) => r.method === req.method && r.path.test(path) && (!r.when || r.when(req)));
    return rule ? { feature: rule.feature, group: rule.group } : null;
}

/** Express middleware. Mount once, near `broadcastAfterWrite`. */
export function trackFeatureUsage(req: any, res: any, next: any): void {
    if (posthogClient && (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH' || req.method === 'GET')) {
        res.on('finish', () => {
            try {
                if (res.statusCode >= 400) return;
                const user = req.user;
                if (!user?.id || !user.organization_id) return;

                const path = String(req.originalUrl || req.url || '').split('?')[0].replace(/\/+$/, '') || '/';
                const rule = RULES.find((r) => r.method === req.method && r.path.test(path) && (!r.when || r.when(req)));
                if (!rule) return;

                const extra = rule.props ? rule.props({ ...req, path }) : {};
                void loadOrg(user.organization_id)
                    .then((org) => {
                        posthogClient!.capture({
                            distinctId: String(user.id),
                            event: 'feature_used',
                            properties: {
                                feature: rule.feature,
                                feature_group: rule.group,
                                account_type: org?.accountType ?? 'unknown',
                                organization_id: user.organization_id,
                                role: user.role,
                                platform: platformOf(req),
                                environment: ENVIRONMENT,
                                $groups: { organization: user.organization_id },
                                ...extra,
                            },
                        });
                    })
                    .catch(() => { /* never surface analytics errors */ });
            } catch { /* never surface analytics errors */ }
        });
    }
    next();
}
