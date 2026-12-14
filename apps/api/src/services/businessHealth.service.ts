/**
 * Customer success for business workspaces: once a day, work out for each business whether it is getting value, and send
 * one `business_health_snapshot` event to PostHog (also copied onto the organization group, so lists can be filtered by it).
 *
 * "What the books say" comes from our database; "who did something" comes from the `feature_used` events in PostHog.
 * Anything that cannot be read is left out (null), never guessed.
 */
import { supabase } from '../lib/supabase';
import { posthogClient } from '../lib/posthog';
import { automationScore, checklistFacts } from './businessOnboarding/activation';
import { posthogRows } from './posthogQuery.service';

const DAY = 86_400_000;
const SUSPENSE_CODE = 'QB-SUSPENSE';
/** A reconciliation counts for a monthly statement cycle plus a few days' grace. */
const RECONCILED_FOR_DAYS = 35;

export type HealthStatus = 'new' | 'healthy' | 'building' | 'at_risk' | 'dormant';

/** The five jobs a business uses MoneyWise for, by the feature areas on `feature_used`. */
export const JOBS: Record<string, string[]> = {
    get_paid: ['money_in', 'sales', 'invoicing'],
    pay_out: ['money_out', 'expenses', 'payroll', 'purchasing'],
    record: ['classification', 'external_tracking'],
    close_books: ['reconciliation', 'reporting'],
    customers_and_team: ['customers', 'marketplace', 'team'],
};

export const jobsFromGroups = (groups: string[]): string[] =>
    Object.entries(JOBS).filter(([, g]) => g.some((x) => groups.includes(x))).map(([job]) => job);

export interface HealthInputs {
    ageDays: number;
    /** Days since someone last did something (opening a report does not count). Null: nothing on record. */
    daysSinceAction: number | null;
    /** Days since money was last recorded in the books, by anyone or automatically. */
    daysSinceRecord: number | null;
    /** How many of the last four weeks had an action. Null when PostHog could not be read. */
    activeWeeks: number | null;
    /** Share of the last 30 days' transactions that are classified. Null when there are none. */
    classifiedPct: number | null;
    jobsUsed: number | null;
}

export const booksAreCurrent = (i: Pick<HealthInputs, 'daysSinceRecord' | 'classifiedPct'>): boolean =>
    i.daysSinceRecord !== null && i.daysSinceRecord <= 7 && (i.classifiedPct ?? 0) >= 90;

/** Pure. Order matters: a new business is "new" before anything else; silence beats a low score. */
export function healthStatus(i: HealthInputs): HealthStatus {
    if (i.ageDays < 7) return 'new';
    // Without PostHog, the books themselves are the only evidence of life.
    const quiet = i.activeWeeks === null ? i.daysSinceRecord : i.daysSinceAction;
    if (quiet === null || quiet >= 30) return 'dormant';
    if (quiet >= 14 || (i.classifiedPct !== null && i.classifiedPct < 60)) return 'at_risk';
    if ((i.activeWeeks ?? 0) >= 3 && (i.classifiedPct ?? 0) >= 90 && (i.jobsUsed ?? 0) >= 2) return 'healthy';
    return 'building';
}

export interface ActivityRow {
    activeDays7: number;
    activeMembers7: number;
    daysSinceAction: number | null;
    activeWeeks: number;
    groups: string[];
    failedPayments30: number;
    customerPayments30: number;
}

const NO_ACTIVITY: ActivityRow = { activeDays7: 0, activeMembers7: 0, daysSinceAction: null, activeWeeks: 0, groups: [], failedPayments30: 0, customerPayments30: 0 };

/** One PostHog query for every business. Null when PostHog cannot be read. */
async function loadActivity(): Promise<Map<string, ActivityRow> | null> {
    const acted = `event = 'feature_used' AND properties.feature != 'report_viewed'`;
    const rows = await posthogRows(`
        SELECT toString(properties.organization_id) AS org,
               uniqIf(toDate(timestamp), ${acted} AND timestamp > now() - INTERVAL 7 DAY),
               uniqIf(person_id, ${acted} AND timestamp > now() - INTERVAL 7 DAY),
               if(countIf(${acted}) = 0, -1, dateDiff('day', maxIf(timestamp, ${acted}), now())),
               uniqIf(intDiv(dateDiff('day', timestamp, now()), 7), ${acted} AND timestamp > now() - INTERVAL 28 DAY),
               groupUniqArrayIf(toString(properties.feature_group), event = 'feature_used' AND timestamp > now() - INTERVAL 30 DAY),
               countIf(event = 'money_flow_failed' AND timestamp > now() - INTERVAL 30 DAY),
               countIf(event = 'money_flow_completed' AND properties.flow IN ('pos_sale', 'store_link', 'quick_pay', 'payment_link') AND timestamp > now() - INTERVAL 30 DAY)
        FROM events
        WHERE event IN ('feature_used', 'money_flow_failed', 'money_flow_completed')
          AND properties.environment = 'prod' AND timestamp > now() - INTERVAL 60 DAY
        GROUP BY org
        LIMIT 10000`);
    if (!rows) return null;
    return new Map(rows.map((r: any[]) => [String(r[0]), {
        activeDays7: Number(r[1]) || 0,
        activeMembers7: Number(r[2]) || 0,
        daysSinceAction: Number(r[3]) < 0 ? null : Number(r[3]),
        activeWeeks: Math.min(4, Number(r[4]) || 0),
        groups: Array.isArray(r[5]) ? r[5].map(String) : [],
        failedPayments30: Number(r[6]) || 0,
        customerPayments30: Number(r[7]) || 0,
    }]));
}

/** PostHog now and then fails a query for a moment, so try again after a short pause before giving up. */
export async function withRetry<T>(read: () => Promise<T>, pausesMs: number[] = [1000, 3000]): Promise<T> {
    for (let attempt = 0; ; attempt++) {
        try { return await read(); }
        catch (e) {
            if (attempt >= pausesMs.length) throw e;
            await new Promise((r) => setTimeout(r, pausesMs[attempt]));
        }
    }
}

const count = async (q: any): Promise<number | null> => { const { count: c, error } = await q; return error ? null : (c ?? 0); };
const head = (t: string) => supabase.from(t).select('*', { count: 'exact', head: true });
const daysBetween = (iso: string, now = Date.now()) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / DAY));

/** Of the last 30 days' ledger postings, the share that did not land in Uncategorised / Suspense. */
async function classifiedShare(orgId: string, since: string): Promise<{ pct: number | null; total: number }> {
    const total = await count(head('journal_entries').eq('organization_id', orgId).eq('source_type', 'CASHBOOK').gte('entry_date', since));
    if (!total) return { pct: null, total: 0 };
    const { data: suspense } = await supabase.from('accounts').select('id').eq('organization_id', orgId).eq('code', SUSPENSE_CODE).limit(1);
    const suspenseId = (suspense as any)?.[0]?.id;
    if (!suspenseId) return { pct: 100, total };
    const unclassified = await count(supabase.from('journal_lines').select('journal_entries!inner(id)', { count: 'exact', head: true })
        .eq('account_id', suspenseId).eq('journal_entries.organization_id', orgId)
        .eq('journal_entries.source_type', 'CASHBOOK').gte('journal_entries.entry_date', since));
    if (unclassified === null) return { pct: null, total };
    return { pct: Math.round((Math.max(0, total - unclassified) / total) * 100), total };
}

async function reconciliationState(orgId: string) {
    const accounts = await count(head('external_wallets').eq('organization_id', orgId));
    const { data, error } = await supabase.from('bank_reconciliations')
        .select('external_wallet_id, matched, created_at').eq('organization_id', orgId)
        .gte('created_at', new Date(Date.now() - RECONCILED_FOR_DAYS * DAY).toISOString())
        .order('created_at', { ascending: false }).limit(500);
    if (error) return { accounts, reconciled: null, mismatched: null };
    const latest = new Map<string, boolean>();
    for (const r of (data || []) as any[]) if (!latest.has(r.external_wallet_id)) latest.set(r.external_wallet_id, !!r.matched);
    return { accounts, reconciled: [...latest.values()].filter(Boolean).length, mismatched: [...latest.values()].filter((m) => !m).length };
}

export interface BusinessOrg { id: string; name: string | null; created_at: string }

export async function businessSnapshot(org: BusinessOrg, activity: Map<string, ActivityRow> | null) {
    const orgId = org.id;
    const since30 = new Date(Date.now() - 30 * DAY).toISOString().slice(0, 10);
    const monthStart = new Date().toISOString().slice(0, 8) + '01';
    const [facts, auto, classified, recon, wallets, members, fifth, lastEntry, staff, payrollThisMonth, invoices30, integrations] = await Promise.all([
        checklistFacts(orgId),
        automationScore(orgId),
        classifiedShare(orgId, since30),
        reconciliationState(orgId),
        count(head('organization_wallets').eq('organization_id', orgId)),
        count(head('user_organizations').eq('organization_id', orgId)),
        supabase.from('cashbook_entries').select('created_at').eq('organization_id', orgId).neq('status', 'PENDING').order('created_at').range(4, 4),
        supabase.from('cashbook_entries').select('created_at').eq('organization_id', orgId).neq('status', 'PENDING').order('created_at', { ascending: false }).limit(1),
        count(head('payroll_staff').eq('organization_id', orgId)),
        count(head('payroll_runs').eq('organization_id', orgId).gte('created_at', monthStart).not('status', 'in', '(DRAFT,PENDING_APPROVAL,REJECTED)')),
        count(head('customer_invoices').eq('organization_id', orgId).is('voided_at', null).gte('created_at', since30)),
        count(head('integrations').eq('organization_id', orgId)),
    ]);

    const act = activity ? activity.get(orgId) ?? NO_ACTIVITY : null;
    const jobs = act ? jobsFromGroups(act.groups) : null;
    const fifthAt = (fifth.data as any)?.[0]?.created_at as string | undefined;
    const lastAt = (lastEntry.data as any)?.[0]?.created_at as string | undefined;
    const inputs: HealthInputs = {
        ageDays: daysBetween(org.created_at),
        daysSinceAction: act ? act.daysSinceAction : null,
        daysSinceRecord: lastAt ? daysBetween(lastAt) : null,
        activeWeeks: act ? act.activeWeeks : null,
        classifiedPct: classified.pct,
        jobsUsed: jobs ? jobs.length : null,
    };

    return {
        organization_id: orgId,
        account_type: 'business',
        health_status: healthStatus(inputs),
        books_current: booksAreCurrent(inputs),
        age_days: inputs.ageDays,
        // Setup
        wallet_verified: wallets === null ? null : wallets > 0,
        source_connected: facts.connect_source || (integrations ?? 0) > 0,
        days_to_first_value: fifthAt ? daysBetween(org.created_at, new Date(fifthAt).getTime()) : null,
        // Habit
        active_days_7: act?.activeDays7 ?? null,
        active_weeks_of_4: act?.activeWeeks ?? null,
        active_members_7: act?.activeMembers7 ?? null,
        team_members: members,
        days_since_action: inputs.daysSinceAction,
        days_since_record: inputs.daysSinceRecord,
        jobs_used_30: jobs?.length ?? null,
        jobs: jobs,
        // Outcomes
        transactions_30: classified.total,
        classified_pct: classified.pct,
        automatic_pct: auto.score,
        bank_accounts: recon.accounts,
        bank_accounts_reconciled: recon.reconciled,
        bank_accounts_mismatched: recon.mismatched,
        customer_payments_30: act?.customerPayments30 ?? null,
        invoices_issued_30: invoices30,
        has_staff: staff === null ? null : staff > 0,
        payroll_run_this_month: payrollThisMonth === null ? null : payrollThisMonth > 0,
        // Warning sign
        failed_payments_30: act?.failedPayments30 ?? null,
        // Which of the things a business can do it has ever done
        ...Object.fromEntries(Object.entries(facts).map(([k, v]) => [`done_${k}`, v])),
    };
}

/** Workspaces that are ours or demos: set BUSINESS_HEALTH_EXCLUDE_ORG_IDS to a comma-separated list. Demo-named ones are skipped too. */
export function isExcludedOrg(org: Pick<BusinessOrg, 'id' | 'name'>, excluded = process.env.BUSINESS_HEALTH_EXCLUDE_ORG_IDS || ''): boolean {
    return excluded.split(',').map((s) => s.trim()).includes(org.id) || /\b(demo|test|tester|app review)\b/i.test(org.name || '');
}

const STATE_KEY = 'business_health_last';

/**
 * Snapshot every business not yet done today, stopping at the time budget (the API function has 45s).
 * The cron runs several times each morning, so later runs pick up the rest.
 */
export async function runBusinessHealth(budgetMs = 38_000) {
    if (!posthogClient) return { ok: false, reason: 'POSTHOG_KEY not set', sent: 0, remaining: 0 };
    const deadline = Date.now() + budgetMs;
    const today = new Date().toISOString().slice(0, 10);

    const { data: state } = await supabase.from('app_settings').select('value').eq('key', STATE_KEY).maybeSingle();
    const done = new Set<string>((state as any)?.value?.date === today ? (state as any).value.done : []);

    const { data, error } = await supabase.from('organizations').select('id, name, created_at')
        .or('is_personal.is.null,is_personal.eq.false').order('created_at').limit(2000);
    if (error) throw error;
    const todo = ((data || []) as BusinessOrg[]).filter((o) => !done.has(o.id) && !isExcludedOrg(o));

    let activity: Map<string, ActivityRow> | null = null;
    let activityFailed = false;
    try { activity = todo.length ? await withRetry(loadActivity) : null; }
    catch (e: any) {
        activityFailed = true;
        console.warn('[BusinessHealth] PostHog activity unavailable:', e?.message ?? e);
    }

    let sent = 0, failed = 0;
    const queue = [...todo];
    const worker = async () => {
        for (let org = queue.shift(); org && Date.now() < deadline; org = queue.shift()) {
            try {
                const snapshot = await businessSnapshot(org, activity);
                const groupProps = { name: org.name, ...snapshot, snapshot_date: today };
                posthogClient!.groupIdentify({ groupType: 'organization', groupKey: org.id, properties: groupProps });
                posthogClient!.capture({
                    distinctId: `organization:${org.id}`,
                    event: 'business_health_snapshot',
                    properties: {
                        ...snapshot,
                        organization_name: org.name,
                        environment: process.env.NODE_ENV === 'production' ? 'prod' : 'dev',
                        $groups: { organization: org.id },
                        $process_person_profile: false,
                    },
                });
                // Sent without activity after a failed read: leave it open so a later run this morning sends it again, complete.
                if (!activityFailed) done.add(org.id);
                sent++;
            } catch (e: any) {
                failed++;
                console.warn('[BusinessHealth]', org.id, e?.message ?? e);
            }
        }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    await posthogClient.flush().catch(() => { /* a lost snapshot is replaced tomorrow */ });

    const remaining = todo.length - sent - failed;
    await supabase.from('app_settings').upsert({
        key: STATE_KEY,
        value: { date: today, done: [...done], ranAt: new Date().toISOString(), failed, remaining, activityRead: !!activity },
        description: 'Daily business health snapshot: which businesses have been sent today',
        updated_at: new Date().toISOString(),
    }, { onConflict: 'key' });
    return { ok: true, sent, failed, remaining, activityRead: !!activity };
}
