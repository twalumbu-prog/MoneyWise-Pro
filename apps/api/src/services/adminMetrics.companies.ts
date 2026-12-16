/**
 * The "Every company" section of the admin Metrics page: one row per company, each with a profile scored on what it takes
 * to end up with usable financial statements and sales and customer records. Pure reads.
 */

import { pct, stepName, type JourneyContext } from './adminMetrics.journey';
import { BUSINESS_STEP_KEYS } from './businessOnboarding/steps';
import type { Cell, Profile, ProfileItem, Section, Tone } from './adminMetrics.service';

type Row = Record<string, any>;

export interface CompaniesContext extends JourneyContext {
    /** Companies in the order the table shows them. */
    ordered: string[];
    userDays: Map<string, Set<string>>;
    orgDays: Map<string, Set<string>>;
    orgFeat: Map<string, Map<string, number>>;
    reportLoads: Map<string, number>;
    featureName: (f: string) => string;
    health: (org: string) => Cell;
    momo: Row[];
    /** PostHog: [person, platform, last day] for everything sent by the phone app. */
    appRows: any[][];
    tcaps: Row[];
    txnTotal: Map<string, number>;
    suspenseIds: Map<string, Set<string>>;
    suspense: Map<string, { lines: number; balance: number }>;
    days14: string[];
}

const DAY = 86_400_000;
const lusakaDay = (iso: string | number) => new Date(new Date(iso).getTime() + 2 * 3600_000).toISOString().slice(0, 10);
const shortDay = (iso: string | null | undefined) =>
    iso ? new Date(`${lusakaDay(iso)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '—';
const daysAgo = (iso: string) => Math.max(0, Math.round((Date.parse(`${lusakaDay(Date.now())}T00:00:00Z`) - Date.parse(`${lusakaDay(iso)}T00:00:00Z`)) / DAY));
const ago = (iso: string | null | undefined) => { if (!iso) return 'never'; const n = daysAgo(iso); return n === 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`; };
const money = (v: number) => `K${v.toLocaleString('en-GB', { maximumFractionDigits: 0 })}`;
const item = (label: string, value: string | number, tone?: Tone): ProfileItem => ({ label, value: String(value), tone });
const yesNo = (label: string, ok: boolean, yes: string, no: string) => item(label, ok ? yes : no, ok ? 'good' : 'warn');
const newest = (list: (string | null | undefined)[]) => (list.filter(Boolean) as string[]).sort().pop() ?? null;
const group = <T extends Row>(list: T[], column = 'organization_id') => {
    const map = new Map<string, T[]>();
    for (const r of list) (map.get(r[column]) ?? map.set(r[column], []).get(r[column])!).push(r);
    return (key: string): T[] => map.get(key) ?? [];
};

export async function companiesSection(c: CompaniesContext): Promise<Section> {
    const ids = c.ordered;
    const from30 = new Date(Date.now() - 30 * DAY).toISOString();
    const own = (q: any) => q.in('organization_id', ids);
    const recent = (column: string) => (q: any) => q.in('organization_id', ids).gte(column, from30);
    const [orgs, profiles, progress, accounts, devices, gmails, socials, journals, openings, manualSales, storeSales, apiSales, invoices, invoicePayments,
        links, customers, products, requisitions, payrollRuns, budgets, bankLines, integrations, contacts] = await Promise.all([
            c.table('organizations', 'id, logo_url, tax_id, lenco_subaccount_id', ['id'], (q) => q.in('id', ids)),
            c.table('business_profiles', 'organization_id, phone, business_email, city', ['organization_id'], own),
            c.table('onboarding_progress', 'organization_id, flow, steps, status, updated_at', ['organization_id'], own),
            c.table('accounts', 'id, organization_id, type, name, code', ['id'], own),
            c.table('momo_capture_devices', 'organization_id, user_id, platform, last_seen_at, revoked_at', ['id'], own),
            c.table('email_connections', 'organization_id, status, last_synced_at', ['id'], own),
            c.table('messaging_connections', 'organization_id, platform, status, last_message_at', ['id'], own),
            c.table('journal_entries', 'id, organization_id, source_type, created_at', ['id'], recent('created_at')),
            c.table('journal_entries', 'organization_id, created_at', ['id'], (q) => q.in('organization_id', ids).eq('source_type', 'OPENING')),
            c.table('cashbook_entries', 'organization_id, debit, created_at', ['id'], (q) => q.in('organization_id', ids).like('external_reference', 'MSALE-%')),
            c.table('product_sales', 'organization_id, amount_paid, status, created_at', ['id'], recent('created_at')),
            c.table('api_sales', 'organization_id, amount, status, created_at', ['id'], recent('created_at')),
            c.table('customer_invoices', 'organization_id, total, created_at, last_sent_at, voided_at', ['id'], own),
            c.table('invoice_payments', 'organization_id, amount, created_at', ['id'], own),
            c.table('payment_links', 'organization_id, amount, status, paid_at, created_at', ['id'], own),
            c.table('customers', 'organization_id, created_at', ['id'], own),
            c.table('products', 'organization_id, is_active', ['id'], own),
            c.table('requisitions', 'id, organization_id, requestor_id, status, type, created_at', ['id'], own),
            c.table('payroll_runs', 'organization_id, status, period_label, employee_count, run_at, created_at', ['id'], own),
            c.table('budgets', 'organization_id', ['id'], own),
            c.table('bank_statement_lines', 'id, organization_id, external_wallet_id, line_date, created_at', ['id'], own),
            c.table('integrations', 'organization_id, provider', ['id'], own),
            c.table('users', 'id, phone'),
        ]);

    const [banks, recs, matches, pushTokens] = await Promise.all([
        c.table('external_wallets', 'id, organization_id, name', ['id'], (q) => own(q).in('provider_type', ['BANK', 'MOBILE_MONEY'])),
        c.table('bank_reconciliations', 'organization_id, external_wallet_id, statement_date, difference, matched, created_at', ['id'], own),
        c.table('ledger_entry_statement_lines', 'organization_id, statement_line_id', ['id'], own),
        c.table('push_tokens', 'user_id, platform, last_seen_at', ['id']),
    ]);
    // Who has the phone app: they have opened it signed in (app events, a notification token or a capturing phone).
    const apps = new Map<string, { on: Set<string>; last: string }>();
    const installed = (user: string, platform: unknown, when: unknown) => {
        const os = /ios|iphone|ipad/i.test(String(platform)) ? 'iPhone' : /android/i.test(String(platform)) ? 'Android' : null;
        if (!user || !os) return;
        const a = apps.get(user) ?? apps.set(user, { on: new Set<string>(), last: '' }).get(user)!;
        a.on.add(os);
        const day = when ? String(when).slice(0, 10) : '';
        if (day > a.last) a.last = day;
    };
    for (const [user, platform, last] of c.appRows) installed(user, platform, last);
    for (const t of pushTokens) installed(t.user_id, t.platform, t.last_seen_at);
    for (const d of devices) installed(d.user_id, d.platform, d.last_seen_at);
    // Accounts that sit in many companies are support staff; their phone says nothing about the company.
    const companiesPerUser = new Map<string, number>();
    for (const o of ids) for (const [u] of c.members.get(o) ?? []) companiesPerUser.set(u, (companiesPerUser.get(u) ?? 0) + 1);
    const isSupport = (user: string) => (companiesPerUser.get(user) ?? 0) > 5;
    // Waiting to be classified, by the app's own rule (classifyReward.service): no category, not accounted, or parked in
    // Suspense. Expenses paid through a requisition are judged by their lines instead.
    const holding = new Set(accounts.filter((a) => a.code === 'QB-SUSPENSE' || /suspense|uncategor|unclassif/i.test(a.name || '')).map((a) => a.id as string));
    const noCategory = ['status.eq.UNACCOUNTED', 'account_id.is.null', ...(holding.size ? [`account_id.in.(${[...holding].join(',')})`] : [])].join(',');
    const waitingEntries = await c.table('cashbook_entries', 'organization_id, debit, credit, date', ['id'], (q) =>
        q.in('organization_id', ids).in('entry_type', ['INFLOW', 'EXPENSE']).neq('status', 'PENDING').is('requisition_id', null).or(noCategory));
    const PAID = new Set(['DISBURSED', 'RECEIVED', 'CHANGE_SUBMITTED', 'COMPLETED']);
    const paid = requisitions.filter((r) => PAID.has(r.status) && r.type === 'EXPENSE').map((r) => r.id as string);
    const unfiled = new Set<string>();
    for (let i = 0; i < paid.length; i += 150) {
        for (const l of await c.table('line_items', 'requisition_id, account_id', ['id'], (q) => q.in('requisition_id', paid.slice(i, i + 150)))) {
            if (!l.account_id || holding.has(l.account_id)) unfiled.add(l.requisition_id);
        }
    }

    const by = {
        banks: group(banks), recs: group(recs), matches: group(matches), waiting: group(waitingEntries),
        org: new Map(orgs.map((o) => [o.id as string, o])), profile: new Map(profiles.map((p) => [p.organization_id as string, p])),
        onboarding: new Map(progress.map((p) => [p.organization_id as string, p])),
        accounts: group(accounts), devices: group(devices), gmail: group(gmails), social: group(socials), journals: group(journals), openings: group(openings),
        manual: group(manualSales), store: group(storeSales), api: group(apiSales), invoices: group(invoices), invoicePayments: group(invoicePayments),
        links: group(links), customers: group(customers), products: group(products), reqs: group(requisitions), payroll: group(payrollRuns),
        budgets: group(budgets), bank: group(bankLines), integrations: group(integrations), momo: group(c.momo), tcaps: group(c.tcaps),
    };
    const phoneOf = new Map(contacts.map((u) => [u.id as string, u.phone as string | null]));
    const since = (n: number) => lusakaDay(Date.now() - (n - 1) * DAY);
    const in30 = (l: Row[], column = 'created_at') => l.filter((x) => x[column] && lusakaDay(x[column]) >= since(30));

    const rows = ids.map((o) => {
        const org = by.org.get(o) ?? {};
        const info = by.profile.get(o);
        const members = [...(c.members.get(o) ?? [])];
        const lastSeenOf = (uid: string) => [...(c.userDays.get(`${o}|${uid}`) ?? [])].sort().pop() ?? null;
        const active7 = members.filter(([u]) => (lastSeenOf(u) ?? '') >= since(7)).length;
        const active30 = members.filter(([u]) => (lastSeenOf(u) ?? '') >= since(30)).length;

        const staff = members.filter(([u]) => !isSupport(u));
        const withApp = staff.filter(([u]) => apps.has(u));
        const platforms = [...new Set(withApp.flatMap(([u]) => [...apps.get(u)!.on]))].sort().join(' and ');

        // ── Setup ──
        const ob = by.onboarding.get(o);
        const onboarded = !ob || ob.status === 'COMPLETED';
        const nextStep = ob && ob.flow !== 'LEGACY' && !onboarded ? BUSINESS_STEP_KEYS.find((k) => !ob.steps?.[k]) : undefined;
        const openingAt = newest(by.openings(o).map((x) => x.created_at));
        const incomeExpense = by.accounts(o).filter((a) => a.type === 'INCOME' || a.type === 'EXPENSE').length;

        // ── Money coming in ──
        const captures = by.momo(o);
        const lastCapture = newest(captures.map((x) => x.created_at));
        const phones = by.devices(o).filter((d) => !d.revoked_at).length;
        const tracking = !!lastCapture && daysAgo(lastCapture) <= 7;
        const gmail = by.gmail(o), social = by.social(o);
        const gmailOn = gmail.some((x) => x.status === 'ACTIVE');
        const socialOn = social.filter((x) => x.status === 'ACTIVE').map((x) => x.platform[0] + x.platform.slice(1).toLowerCase());
        const broken = [...gmail, ...social].some((x) => x.status !== 'ACTIVE');
        const extracted = [...captures, ...by.tcaps(o).filter((x) => x.status !== 'MERGED' && x.intent !== 'NOT_TRANSACTION')];
        const extracted30 = in30(extracted);
        const waiting = extracted.filter((x) => ['NEW', 'NEEDS_REVIEW', 'PENDING'].includes(x.status)).length;
        const bank30 = in30(by.bank(o)).length;
        const wallet = !!org.lenco_subaccount_id;
        const fees30 = by.journals(o).filter((j) => j.source_type === 'MASTERFEES').length;
        const hasSource = wallet || tracking || gmailOn || socialOn.length > 0 || bank30 > 0 || fees30 > 0 || in30(by.api(o)).length > 0;

        // ── Sales and customers ──
        const invoices = by.invoices(o).filter((i) => !i.voided_at);
        const invoices30 = in30(invoices);
        const receipts30 = in30(by.manual(o));
        const store30 = in30(by.store(o)).filter((s) => !['PENDING', 'FAILED', 'CANCELLED'].includes(s.status));
        const api30 = in30(by.api(o)).filter((s) => s.status !== 'FAILED');
        const paidLinks30 = in30(by.links(o), 'paid_at');
        const sales = invoices30.length + receipts30.length + store30.length + api30.length + paidLinks30.length + fees30;
        const customers = by.customers(o).length;

        // ── Spending ──
        const reqs = by.reqs(o).filter((r) => r.type !== 'PAYROLL');
        const reqs30 = in30(reqs);
        const payroll = [...by.payroll(o)].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
        const lastPayroll = payroll[payroll.length - 1];
        const payrollRecent = !!lastPayroll && daysAgo(lastPayroll.created_at) <= 45;
        const awaiting = by.reqs(o).filter((r) => r.status === 'PENDING_APPROVAL').length;

        // ── Bank reconciliation ──
        const bankAccounts = by.banks(o);
        const lines = by.bank(o);
        const matched = new Set(by.matches(o).map((m) => m.statement_line_id));
        const matchedLines = lines.filter((l) => matched.has(l.id)).length;
        const latest = bankAccounts.map((w) => by.recs(o).filter((r) => r.external_wallet_id === w.id)
            .sort((a, b) => String(a.statement_date).localeCompare(String(b.statement_date)) || String(a.created_at).localeCompare(String(b.created_at))).pop());
        const current = latest.filter((r) => r?.matched && daysAgo(r.statement_date) <= 45).length;
        const out = latest.filter((r) => r && !r.matched);
        const recon: { text: string; tone: Tone } = !bankAccounts.length ? { text: 'No bank account', tone: 'warn' }
            : current === bankAccounts.length ? { text: 'Reconciled', tone: 'good' }
                : out.length ? { text: `Out by ${money(out.reduce((n, r) => n + Math.abs(Number(r!.difference || 0)), 0))}`, tone: 'bad' }
                    : current ? { text: `${current} of ${bankAccounts.length} reconciled`, tone: 'warn' }
                        : lines.length ? { text: 'Not confirmed', tone: 'warn' } : { text: 'Not done', tone: 'bad' };
        const reconciled = recon.text === 'Reconciled';

        // ── Unclassified and Suspense ──
        const waitingRows = by.waiting(o);
        const waitingValue = waitingRows.reduce((n, x) => n + Math.abs(Number(x.debit || 0)) + Math.abs(Number(x.credit || 0)), 0);
        const oldest = waitingRows.map((x) => String(x.date || '')).filter(Boolean).sort()[0];
        const unfiledReqs = by.reqs(o).filter((r) => unfiled.has(r.id)).length;
        const unclassified = waitingRows.length + unfiledReqs;
        const inSuspense = c.suspense.get(o);

        // ── Books ──
        const journals30 = by.journals(o);
        const stuckIds = c.suspenseIds.get(o) ?? new Set<string>();
        const stuck30 = journals30.filter((j) => stuckIds.has(j.id)).length;
        const lastRecord = newest(journals30.map((j) => j.created_at));
        const classifiedShare = journals30.length ? (journals30.length - stuck30) / journals30.length : 0;
        const total = c.txnTotal.get(o) ?? 0;
        const reports = c.reportLoads.get(o) ?? 0;

        const ready = journals30.length > 0 && classifiedShare >= 0.95 && !!openingAt && (!bankAccounts.length || reconciled);
        const statements: { text: string; tone: Tone } = ready ? { text: 'Ready', tone: 'good' }
            : journals30.length > 0 && classifiedShare >= 0.8 ? { text: 'Nearly', tone: 'warn' }
                : { text: 'Not ready', tone: 'bad' };

        const signals = [
            { label: 'Finished onboarding', ok: onboarded },
            { label: 'A money source connected', ok: hasSource },
            { label: 'Records in the last 7 days', ok: !!lastRecord && daysAgo(lastRecord) <= 7 },
            { label: '80%+ classified (30 days)', ok: journals30.length > 0 && classifiedShare >= 0.8 },
            { label: 'Sales recorded (30 days)', ok: sales > 0 },
            { label: 'Customer records kept', ok: customers > 0 },
            { label: 'Spending through requisitions (30 days)', ok: reqs30.length > 0 },
            { label: 'Team using it', ok: members.length > 1 ? active30 >= 2 : active7 >= 1 },
            { label: 'Opening balances recorded', ok: !!openingAt },
            { label: 'Looked at reports (30 days)', ok: reports > 0 },
            { label: 'Bank reconciled (last 45 days)', ok: reconciled },
            { label: 'Phone app downloaded', ok: withApp.length > 0 },
        ];
        const score = signals.filter((s) => s.ok).length;

        // ── What is holding them back, most urgent first ──
        const blockers: { short: string; action: string }[] = [];
        const block = (short: string, action: string) => blockers.push({ short, action });
        if (!onboarded) block('Onboarding not finished', `Send the admin back to ${nextStep ? `the “${stepName(nextStep)}” step` : 'finish setting up'}.`);
        if (!active30) block('Nobody has used it in 30 days', 'Call the admin and agree one first job to do together.');
        if (!hasSource) block('No money source connected', 'Help them connect the wallet, message capture, Gmail or a bank statement.');
        else if (!lastRecord || daysAgo(lastRecord) > 14) block('No records in 2 weeks', 'Check that money is still being captured or entered.');
        if (broken) block('A connected source stopped working', 'Ask them to reconnect it.');
        if (journals30.length && classifiedShare < 0.8) block(`${stuck30} recent transactions unclassified`, `Walk them through classifying ${stuck30} transactions.`);
        if (out.length) block('Bank balance does not agree', `Go through the bank reconciliation with them: ${recon.text.toLowerCase()}.`);
        else if (bankAccounts.length && !reconciled) block('Bank not reconciled', 'Import the latest bank statement with them and check the closing balance.');
        if (unclassified && classifiedShare >= 0.8) block(`${unclassified} waiting to be classified`, `Walk them through classifying ${unclassified} transactions.`);
        if (!sales) block('No sales recorded', 'Show them invoices, receipts and the store so sales land in the books.');
        if (!reqs30.length) block('Spending not going through requisitions', 'Set up one expense request and approval with them.');
        if (members.length > 1 && active30 < 2) block(`Only ${active30} of ${members.length} team members active`, 'Invite the rest of the team back and show them their part.');
        if (members.length <= 1) block('No team members added', 'Invite a cashier or accountant.');
        if (!customers) block('No customer records', 'Import or add their customers.');
        if (!openingAt) block('No opening balances', 'Record opening balances so the balance sheet is right.');
        if (waiting) block(`${waiting} extracted items waiting for review`, 'Show them where to approve captured transactions.');
        if (!reports) block('Never looks at reports', 'Send them their first profit and loss.');
        if (!bankAccounts.length) block('No bank account added', 'Add their bank account so it can be reconciled.');

        if (!withApp.length) block('Nobody has the phone app', 'Send the admin the app download link and help them sign in.');
        const admins = members.filter(([, role]) => role === 'ADMIN');
        const contactPeople = (admins.length ? admins : members).slice(0, 3).map(([u]) => {
            const user = c.users.get(u) ?? {};
            return [user.name, user.email, phoneOf.get(u)].filter(Boolean).join(', ');
        });

        const profile: Profile = {
            signals,
            blockers: blockers.map((b) => b.short),
            nudge: blockers[0]?.action ?? 'Nothing is blocking them. Ask for feedback or a referral.',
            contact: [...contactPeople, info?.phone ? `business phone ${info.phone}` : null].filter(Boolean).join(' · '),
            groups: [
                {
                    title: 'Setup',
                    items: [
                        yesNo('Onboarding', onboarded, ob ? 'finished' : 'joined before tracking', nextStep ? `stopped before ${stepName(nextStep)}` : 'not finished'),
                        yesNo('Logo', !!org.logo_url, 'added', 'missing'),
                        yesNo('TPIN', !!org.tax_id, 'added', 'missing'),
                        yesNo('Business phone or email', !!(info?.phone || info?.business_email), 'added', 'missing'),
                        item('Income and expense accounts', incomeExpense, incomeExpense ? undefined : 'bad'),
                        yesNo('Opening balances', !!openingAt, `recorded ${shortDay(openingAt)}`, 'none'),
                        item('Phone app', withApp.length ? `${withApp.length} of ${staff.length} people (${platforms})` : 'nobody has it', withApp.length ? 'good' : 'bad'),
                        item('QuickBooks', by.integrations(o).some((i) => /quickbooks/i.test(i.provider)) ? 'connected' : 'not connected'),
                    ],
                },
                {
                    title: 'Money coming in and extraction',
                    items: [
                        yesNo('MoneyWise wallet', wallet, 'activated', 'not activated'),
                        item('Auto capture', tracking ? 'tracking' : phones || captures.length ? `quiet, last ${ago(lastCapture)}` : 'never set up', tracking ? 'good' : phones || captures.length ? 'warn' : 'bad'),
                        item('Phones capturing', phones),
                        item('Gmail', gmailOn ? `linked, synced ${ago(newest(gmail.map((x) => x.last_synced_at)))}` : gmail.length ? 'stopped working' : 'not linked', gmailOn ? 'good' : 'warn'),
                        item('Social media', socialOn.length ? socialOn.join(', ') : social.length ? 'stopped working' : 'not linked', socialOn.length ? 'good' : 'warn'),
                        item('Extracted, last 30 days', extracted30.length, extracted30.length ? 'good' : 'warn'),
                        item('Extracted, all time', `${extracted.length} (${extracted.filter((x) => x.cashbook_entry_id).length} booked)`),
                        item('Waiting for review', waiting, waiting ? 'warn' : undefined),
                        item('Bank statement lines, 30 days', bank30),
                    ],
                },
                {
                    title: 'Sales and customers (30 days)',
                    items: [
                        item('E-invoices issued', `${invoices30.length} (${money(invoices30.reduce((n, i) => n + Number(i.total || 0), 0))})`, invoices30.length ? 'good' : undefined),
                        item('Invoices sent / paid', `${invoices30.filter((i) => i.last_sent_at).length} / ${in30(by.invoicePayments(o)).length} payments`),
                        item('Manual receipts', `${receipts30.length} (${money(receipts30.reduce((n, x) => n + Number(x.debit || 0), 0))})`, receipts30.length ? 'good' : undefined),
                        item('Store and POS sales', `${store30.length} (${money(store30.reduce((n, x) => n + Number(x.amount_paid || 0), 0))})`),
                        item('Payment links paid', paidLinks30.length),
                        item('Sales from their own system', api30.length),
                        item('School fee postings', fees30),
                        item('Customers on record', `${customers} (${in30(by.customers(o)).length} new)`, customers ? 'good' : 'warn'),
                        item('Products listed', by.products(o).filter((p) => p.is_active).length),
                    ],
                },
                {
                    title: 'Spending and payroll',
                    items: [
                        item('Requisitions, last 30 days', reqs30.length, reqs30.length ? 'good' : 'warn'),
                        item('Requisitions, all time', reqs.length),
                        item('People raising them, 30 days', new Set(reqs30.map((r) => r.requestor_id)).size),
                        item('Waiting for approval', awaiting, awaiting ? 'warn' : undefined),
                        item('Payroll runs', payroll.length),
                        item('Last payroll', lastPayroll ? `${lastPayroll.period_label || shortDay(lastPayroll.created_at)}, ${lastPayroll.employee_count} people` : 'never used', lastPayroll ? (payrollRecent ? 'good' : 'warn') : undefined),
                        item('Budgets', by.budgets(o).length),
                    ],
                },
                {
                    title: `Team (${active7} of ${members.length} active this week)`,
                    items: members.length
                        ? members.sort((a, b) => (lastSeenOf(b[0]) ?? '').localeCompare(lastSeenOf(a[0]) ?? '')).slice(0, 25).map(([u, role]) => {
                            const seen = lastSeenOf(u);
                            const app = apps.get(u);
                            return item(`${c.users.get(u)?.name || c.users.get(u)?.email || u.slice(0, 8)}${role ? ` (${role.toLowerCase()})` : ''}`,
                                `${seen ? ago(`${seen}T00:00:00Z`) : 'not in 30 days'} · ${isSupport(u) ? 'support account' : app ? `${[...app.on].sort().join(' and ')} app` : 'no app'}`, !seen ? 'bad' : seen >= since(7) ? 'good' : 'warn');
                        })
                        : [item('Members', 'none', 'bad')],
                },
                {
                    title: 'Bank reconciliation',
                    items: [
                        item('Status', recon.text, recon.tone),
                        item('Bank and mobile accounts', bankAccounts.length),
                        item('Statement lines imported', lines.length),
                        item('Last statement imported', lines.length ? ago(newest(lines.map((l) => l.created_at))) : 'never'),
                        item('Statements run up to', shortDay(newest(lines.map((l) => l.line_date)))),
                        item('Lines matched to the books', lines.length ? `${Math.round((matchedLines / lines.length) * 100)}% (${matchedLines} of ${lines.length})` : '—', lines.length ? (matchedLines / lines.length >= 0.95 ? 'good' : 'warn') : undefined),
                        ...bankAccounts.slice(0, 8).map((w, i) => {
                            const r = latest[i];
                            return item(w.name, !r ? 'no balance check' : `${r.matched ? 'agreed' : `out by ${money(Math.abs(Number(r.difference || 0)))}`} at ${shortDay(r.statement_date)}`, !r ? 'warn' : r.matched ? 'good' : 'bad');
                        }),
                    ],
                },
                {
                    title: 'Unclassified and Suspense',
                    items: [
                        item('Transactions to classify', waitingRows.length, waitingRows.length ? 'warn' : 'good'),
                        item('Their value', money(waitingValue)),
                        item('Oldest one', oldest ? shortDay(oldest) : '—'),
                        item('Paid expenses not classified', unfiledReqs, unfiledReqs ? 'warn' : 'good'),
                        item('Transactions in Suspense', stuckIds.size, stuckIds.size ? 'warn' : 'good'),
                        item('Lines in Suspense', inSuspense?.lines ?? 0),
                        item('Suspense balance', money(Math.abs(inSuspense?.balance ?? 0)), inSuspense?.balance ? 'warn' : 'good'),
                    ],
                },
                {
                    title: 'Books and statements',
                    items: [
                        item('Financial statements', statements.text, statements.tone),
                        item('Recorded, last 30 days', journals30.length),
                        item('Classified, last 30 days', journals30.length ? `${Math.round(classifiedShare * 100)}% (${journals30.length - stuck30} of ${journals30.length})` : '—', classifiedShare >= 0.8 ? 'good' : 'warn'),
                        item('Classified, all time', total ? `${Math.round(((total - stuckIds.size) / total) * 100)}% (${total - stuckIds.size} of ${total})` : '—'),
                        item('Last record', ago(lastRecord)),
                        item('Report loads, 30 days', reports, reports ? 'good' : 'warn'),
                    ],
                },
            ],
            features: [...(c.orgFeat.get(o) ?? [])].sort((a, b) => b[1] - a[1]).map(([f, n]) => ({ label: c.featureName(f), value: n })),
        };

        const lastAction = newest([...(c.orgDays.get(o) ?? [])]);
        const row: Cell[] = [
            { text: c.orgs.get(o)?.name || o.slice(0, 8), sub: `since ${shortDay(c.orgs.get(o)!.created_at)}` }, c.health(o), `${score} of ${signals.length}`, statements, recon, unclassified, stuckIds.size,
            blockers[0]?.short ?? '—', `${active7} of ${members.length}`, lastAction ? shortDay(`${lastAction}T00:00:00Z`) : '—',
            { strip: c.days14.map((d) => (c.orgDays.get(o)?.has(d) ? '#' : '.')).join('') }, [...(c.orgFeat.get(o)?.values() ?? [])].reduce((a, b) => a + b, 0),
        ];
        return {
            row, profile,
            flags: { onboarded, tracking, gmail: gmailOn, social: socialOn.length > 0, sales: sales > 0, invoices: invoices30.length + receipts30.length > 0, reqs: reqs30.length > 0, payroll: payrollRecent, team: signals[7].ok, ready, reconciled, app: withApp.length > 0, classified: !unclassified, clear: !stuckIds.size },
        };
    });

    const count = (label: string, flag: keyof (typeof rows)[number]['flags']) => pct(label, rows.filter((r) => r.flags[flag]).length, rows.length, 'companies');
    return {
        id: 'companies', title: 'Every company',
        note: 'Click a company to see its profile. Success is how many of twelve signals it meets. The phone app counts once someone has opened it signed in; accounts in more than five companies are treated as support and not counted. “Ready” statements need records in the last 30 days, 95%+ of them classified, opening balances and every bank account reconciled. Actions do not count report loads.',
        kpis: [
            count('finished onboarding', 'onboarded'), count('statements ready', 'ready'), count('phone app downloaded', 'app'), count('banks reconciled', 'reconciled'), count('nothing left to classify', 'classified'), count('nothing in Suspense', 'clear'), count('team using it', 'team'), count('recording sales', 'sales'),
            count('invoices or receipts', 'invoices'), count('requisitions in use', 'reqs'), count('payroll in last 45 days', 'payroll'), count('auto capture tracking', 'tracking'),
            count('Gmail linked', 'gmail'), count('social media linked', 'social'),
        ],
        columns: ['Company', 'Health', 'Success', 'Statements', 'Bank recon', 'Unclassified', 'Suspense', 'Main thing holding them back', 'Team active (7d)', 'Last action', 'Last 14 days', 'Actions (30d)'],
        rows: rows.map((r) => r.row),
        profiles: rows.map((r) => r.profile),
    };
}
