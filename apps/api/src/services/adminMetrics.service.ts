/**
 * Live product-usage metrics for the super-admin dashboard, for business companies (MoneyWise Pro) or personal accounts.
 * Read-only: counts from PostHog and our own database. Message and email contents are never read.
 *
 * Every section comes back as a plain table so the dashboard renders both scopes with one component.
 */
import { supabase } from '../lib/supabase';
import { FEATURE_LABELS } from '../lib/usageTracking';
import { posthogRows } from './posthogQuery.service';
import { growthSection, investingSection, onboardingSections, pct, savingsSection, type JourneyContext } from './adminMetrics.journey';

export type MetricsScope = 'business' | 'personal';

export type Tone = 'good' | 'info' | 'warn' | 'bad' | 'muted';
export type Cell = string | number | null | { text: string; tone: Tone } | { strip: string } | { text: string; sub: string };
/** A headline ratio shown at the top of a section. */
export interface Kpi { label: string; value: string | number; detail?: string; tone?: Tone }
export interface Chart { title: string; type: 'line' | 'bar'; labels: string[]; values: number[] }
export interface Section {
    kpis?: Kpi[];
    charts?: Chart[];
    id: string;
    title: string;
    note?: string;
    columns: string[];
    rows: Cell[][];
    /** Shade numeric cells by size (day-by-day and company-by-area grids). */
    heat?: boolean;
    empty?: string;
}
export interface Metrics {
    scope: MetricsScope;
    generatedAt: string;
    warnings: string[];
    kpis: { label: string; value: string | number; tone?: Tone }[];
    sections: Section[];
}

const DAY = 86_400_000;
const LUSAKA = 2 * 3_600_000;
const lusakaDay = (t: string | number | Date): string => new Date(new Date(t).getTime() + LUSAKA).toISOString().slice(0, 10);
const shortDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });

/** Features that were first tracked on 10 December 2026, so a zero says little about them for a while. */
const NEW_ON_10_DEC = new Set(`external_statement_imported transaction_classified transaction_narrated categorising_rule_created statement_uploaded
bank_account_added cash_counted balance_difference_fixed vat_return_filed period_locked books_imported quote_created credit_note_created
invoice_reminder_sent invoice_reminders_set_up supplier_added purchase_order_created bill_recorded bill_paid stock_updated voucher_created schedule_added
schedule_run automation_changed staff_added rewards_set_up reward_redeemed store_link_shared store_customised ad_created marketplace_order_placed
price_request_posted booking_completed loan_applied capture_uploaded capture_approved phone_capture_set_up integration_connected integration_synced
team_member_added department_created team_message_sent assistant_asked assistant_action_approved`.split(/\s+/));
const featureName = (f: string) => (FEATURE_LABELS[f] ?? f) + (NEW_ON_10_DEC.has(f) ? ' *' : '');

const AREAS: [string, string][] = [
    ['money_in', 'Money in'], ['money_out', 'Money out'], ['expenses', 'Expenses'], ['sales', 'Sales'], ['invoicing', 'Invoicing'], ['payroll', 'Payroll'],
    ['purchasing', 'Purchasing'], ['classification', 'Classifying'], ['reconciliation', 'Reconciling'], ['reporting', 'Reporting'],
    ['external_tracking', 'Capture'], ['customers', 'Customers'], ['products', 'Products'], ['schedules', 'Schedules'], ['team', 'Team'],
    ['assistant', 'Assistant'], ['integrations', 'Integrations'], ['marketplace', 'Marketplace'], ['savings', 'Savings'], ['investing', 'Investing'], ['budgets', 'Budgets'],
];

const HEALTH: Record<string, { label: string; tone: Tone }> = {
    healthy: { label: 'Healthy', tone: 'good' }, building: { label: 'Building', tone: 'info' }, at_risk: { label: 'At risk', tone: 'warn' },
    new: { label: 'New', tone: 'muted' }, dormant: { label: 'Dormant', tone: 'bad' },
};
const HEALTH_ORDER = ['healthy', 'building', 'at_risk', 'new', 'dormant'];

type Row = Record<string, any>;

class Counter<K = string> extends Map<K, number> {
    add(k: K, n = 1) { this.set(k, (this.get(k) ?? 0) + n); }
    n(k: K) { return this.get(k) ?? 0; }
    total() { let t = 0; for (const v of this.values()) t += v; return t; }
    top(n: number) { return [...this.entries()].sort((a, b) => b[1] - a[1]).slice(0, n); }
}
const num = (label: string, value: number, detail?: string): Kpi => ({ label, value: value.toLocaleString('en-GB', { maximumFractionDigits: 1 }), detail });
const chunked = <T>(list: T[], size = 100): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

const into = <K, V>(m: Map<K, V>, k: K, make: () => V): V => { let v = m.get(k); if (v === undefined) { v = make(); m.set(k, v); } return v; };

export async function getMetrics(scope: MetricsScope): Promise<Metrics> {
    const warnings: string[] = [];
    const isBusiness = scope === 'business';

    // Every page of a table; a failed read becomes a warning, not a failed dashboard.
    const table = async (name: string, columns: string, order: string[] = ['id'], refine?: (q: any) => any): Promise<Row[]> => {
        const out: Row[] = [];
        for (let from = 0; ; from += 1000) {
            let q: any = supabase.from(name).select(columns).range(from, from + 999);
            for (const o of order) q = q.order(o);
            if (refine) q = refine(q);
            const { data, error } = await q;
            if (error) { warnings.push(`Could not read ${name}: ${error.message}`); return out; }
            out.push(...((data || []) as Row[]));
            if (!data || data.length < 1000) return out;
        }
    };
    const ph = async (sql: string): Promise<any[][]> => {
        try {
            const rows = await posthogRows(sql);
            if (rows === null) { warnings.push('PostHog is not configured (no personal API key).'); return []; }
            if (rows.length >= 50000) warnings.push('A PostHog query hit its row limit; some counts may be low.');
            return rows;
        } catch (e: any) {
            warnings.push(`PostHog query failed: ${String(e?.message || e).slice(0, 160)}`);
            return [];
        }
    };

    const today = lusakaDay(Date.now());
    const days14 = Array.from({ length: 14 }, (_, i) => lusakaDay(Date.now() - (13 - i) * DAY));
    const days30 = new Set(Array.from({ length: 30 }, (_, i) => lusakaDay(Date.now() - i * DAY)));
    const days7 = new Set(days14.slice(-7));
    const recent = (r: Row) => days30.has(lusakaDay(r.created_at));

    const [orgRows, userRows, memberRows, act, snapRows, flowRows, pageRows, mconn, econn, msgs, gmail, fwdMail, tcaps, momo] = await Promise.all([
        table('organizations', 'id, name, created_at, is_personal'),
        table('users', 'id, name, email, status, organization_id, created_at'),
        table('user_organizations', 'user_id, organization_id, role', ['user_id', 'organization_id']),
        ph(`SELECT toString(properties.organization_id), distinct_id, toString(toDate(toTimeZone(timestamp,'Africa/Lusaka'))),
                ifNull(toString(properties.platform), if(properties.$lib='web','web','n/a')), event, ifNull(toString(properties.feature),''),
                ifNull(toString(properties.feature_group),''), count()
            FROM events WHERE timestamp > now() - INTERVAL 31 DAY AND properties.organization_id IS NOT NULL
              AND event IN ('feature_used','app_opened','$pageview','screen_viewed') AND ifNull(toString(properties.$host),'') NOT LIKE '%localhost%'
            GROUP BY 1,2,3,4,5,6,7 LIMIT 50000`),
        isBusiness ? ph(`SELECT toString(properties.organization_id), argMax(toString(properties.health_status), timestamp), argMax(toString(properties.classified_pct), timestamp),
                argMax(toString(properties.transactions_30), timestamp), argMax(toString(properties.jobs_used_30), timestamp), argMax(toString(properties.days_since_record), timestamp)
            FROM events WHERE event='business_health_snapshot' AND timestamp > now() - INTERVAL 4 DAY GROUP BY toString(properties.organization_id) LIMIT 2000`) : Promise.resolve([] as any[][]),
        ph(`SELECT toString(properties.organization_id), toString(toDate(toTimeZone(timestamp,'Africa/Lusaka'))), ifNull(toString(properties.flow),'n/a'), event,
                ifNull(toString(properties.failure_type),''), ifNull(toString(properties.platform),''), count()
            FROM events WHERE event LIKE 'money_flow_%' AND timestamp > now() - INTERVAL 31 DAY GROUP BY 1,2,3,4,5,6 LIMIT 50000`),
        ph(`SELECT toString(properties.organization_id), if(event='$pageview','web',ifNull(toString(properties.platform),'app')),
                if(event='$pageview', replaceRegexpAll(toString(properties.$pathname), '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|/[0-9]+', '/:id'), toString(properties.screen)),
                distinct_id, count()
            FROM events WHERE event IN ('$pageview','screen_viewed') AND timestamp > now() - INTERVAL 14 DAY AND properties.organization_id IS NOT NULL
              AND ifNull(toString(properties.$host),'') NOT LIKE '%localhost%' GROUP BY 1,2,3,4 LIMIT 50000`),
        table('messaging_connections', 'organization_id, platform, status'),
        table('email_connections', 'organization_id, status'),
        table('messaging_messages', 'organization_id, platform, intent, created_at', ['id'], (q) => q.eq('direction', 'IN')),
        table('inbound_emails', 'organization_id, intent, intent_amount, scheduled_item_id, created_at'),
        table('capture_inbound_emails', 'organization_id, created_at'),
        table('transaction_captures', 'organization_id, source, status, intent, created_at, cashbook_entry_id'),
        table('momo_captures', 'organization_id, user_id, source, status, created_at, cashbook_entry_id'),
    ]);

    // ── Who is in scope ────────────────────────────────────────────────────────────────
    const ofType = orgRows.filter((o) => Boolean(o.is_personal) === !isBusiness);
    const excluded = ofType.filter((o) => /\b(demo|test|tester|app review)\b/i.test(o.name || ''));
    const excludedIds = new Set(excluded.map((o) => o.id));
    const orgs = new Map(ofType.filter((o) => !excludedIds.has(o.id)).map((o) => [o.id as string, o]));
    const users = new Map(userRows.map((u) => [u.id as string, u]));
    const members = new Map<string, Map<string, string>>();
    for (const m of memberRows) if (orgs.has(m.organization_id) && users.has(m.user_id)) into(members, m.organization_id, () => new Map()).set(m.user_id, m.role || '');
    for (const u of userRows) if (orgs.has(u.organization_id)) { const m = into(members, u.organization_id, () => new Map<string, string>()); if (!m.has(u.id)) m.set(u.id, ''); }
    const nameOfOrg = (o: string) => orgs.get(o)?.name || o.slice(0, 8);
    const userName = (id: string) => users.get(id)?.name || users.get(id)?.email || id.slice(0, 8);

    // ── Activity ───────────────────────────────────────────────────────────────────────
    // An action is a feature_used that is not a report load (reports load by themselves).
    const orgDays = new Map<string, Set<string>>(), orgSeen = new Set<string>(), orgLast = new Map<string, string>();
    const orgFeat = new Map<string, Counter>(), orgArea = new Map<string, Counter>(), orgPlat = new Map<string, Set<string>>(), reports = new Counter();
    const userDays = new Map<string, Set<string>>(), userFeat = new Map<string, Counter>(), userPlat = new Map<string, Set<string>>();
    const dayPeople = new Map<string, Set<string>>(), platDay = new Map<string, Set<string>>();
    const featN = new Counter(), featOrgs = new Map<string, Set<string>>(), featUsers = new Map<string, Set<string>>(), featDay = new Map<string, Counter>();

    for (const [org, uid, d, platform, event, feature, group, count] of act) {
        if (!orgs.has(org) || !days30.has(d)) continue;
        const n = Number(count) || 0;
        const isReport = event === 'feature_used' && feature === 'report_viewed';
        if (event === 'feature_used') {
            featN.add(feature, n);
            into(featOrgs, feature, () => new Set<string>()).add(org);
            into(featUsers, feature, () => new Set<string>()).add(uid);
        }
        if (isReport) { reports.add(org, n); continue; }
        orgSeen.add(org);
        into(orgPlat, org, () => new Set<string>()).add(platform);
        const key = `${org}|${uid}`;
        into(userDays, key, () => new Set<string>()).add(d);
        into(userPlat, key, () => new Set<string>()).add(platform);
        into(dayPeople, d, () => new Set<string>()).add(uid);
        into(platDay, `${d}|${platform}`, () => new Set<string>()).add(uid);
        if (event !== 'feature_used') continue;
        into(orgDays, org, () => new Set<string>()).add(d);
        into(orgFeat, org, () => new Counter()).add(feature, n);
        into(orgArea, org, () => new Counter()).add(group, n);
        into(userFeat, key, () => new Counter()).add(feature, n);
        into(featDay, feature, () => new Counter()).add(d, n);
        if (!orgLast.has(org) || orgLast.get(org)! < d) orgLast.set(org, d);
    }

    const peopleIn = (ds: Iterable<string>) => { const s = new Set<string>(); for (const d of ds) for (const u of dayPeople.get(d) ?? []) s.add(u); return s.size; };
    const strip = (ds?: Set<string>): Cell => ({ strip: days14.map((d) => (ds?.has(d) ? '#' : '.')).join('') });
    const topText = (c: Counter | undefined, n = 3) => (c?.top(n).map(([f, v]) => `${FEATURE_LABELS[f] ?? f} ×${v}`).join(', ') || '—');
    const platText = (s?: Set<string>) => [...(s ?? [])].filter((p) => p !== 'n/a' && p !== 'api').sort().join(', ') || '—';
    const acted = (o: string) => orgFeat.get(o)?.total() ?? 0;
    const lastText = (o: string) => (orgLast.has(o) ? shortDay(orgLast.get(o)!) : '—');
    const dayColumns = days14.map((d) => (d === today ? 'Today' : shortDay(d)));
    const dayCells = (get: (d: string) => number): Cell[] => { const v = days14.map(get); return [...v, v.reduce((a, b) => a + b, 0)]; };

    const snap = new Map(snapRows.map((r) => [r[0] as string, { status: r[1], classified: r[2], txns: r[3], jobs: r[4], daysSinceRecord: r[5] }]));
    const val = (v: any): string => (v === undefined || v === null || v === '' || v === 'None' || v === 'null' ? '—' : String(v));
    const health = (o: string): Cell => { const h = HEALTH[snap.get(o)?.status]; return h ? { text: h.label, tone: h.tone } : '—'; };
    const rank = (o: string) => { const i = HEALTH_ORDER.indexOf(snap.get(o)?.status); return i < 0 ? HEALTH_ORDER.length : i; };

    // ── Suspense ───────────────────────────────────────────────────────────────────────
    const accounts = (await table('accounts', 'id, organization_id', ['id'], (q) => q.ilike('name', '%suspense%'))).filter((a) => orgs.has(a.organization_id));
    const accountOrg = new Map(accounts.map((a) => [a.id as string, a.organization_id as string]));
    const suspense = new Map<string, { lines: number; balance: number }>();
    const accountIds = [...accountOrg.keys()];
    const chunks: string[][] = [];
    for (let i = 0; i < accountIds.length; i += 100) chunks.push(accountIds.slice(i, i + 100));
    const lineSets = await Promise.all(chunks.map((ids) => table('journal_lines', 'account_id, debit, credit, journal_entry_id', ['id'], (q) => q.in('account_id', ids))));
    for (const l of lineSets.flat()) {
        const s = into(suspense, accountOrg.get(l.account_id)!, () => ({ lines: 0, balance: 0 }));
        s.lines += 1;
        s.balance += Number(l.debit || 0) - Number(l.credit || 0);
    }
    // Transactions = journal entries. One with a line posted to Suspense has not been classified yet.
    const suspenseIds = new Map<string, Set<string>>();
    for (const l of lineSets.flat()) into(suspenseIds, accountOrg.get(l.account_id)!, () => new Set<string>()).add(l.journal_entry_id);
    const txnTotal = new Map<string, number>(), lineTotal = new Map<string, number>();
    for (const batch of chunked([...orgs.keys()], 10)) {
        await Promise.all(batch.map(async (o) => {
            const { count, error } = await supabase.from('journal_entries').select('id', { count: 'exact', head: true }).eq('organization_id', o);
            if (error) warnings.push(`Could not count transactions: ${error.message}`);
            txnTotal.set(o, count ?? 0);
            const lines = await supabase.from('journal_lines').select('id, journal_entries!inner(organization_id)', { count: 'exact', head: true }).eq('journal_entries.organization_id', o);
            if (lines.error) warnings.push(`Could not count transaction lines: ${lines.error.message}`);
            lineTotal.set(o, lines.count ?? 0);
        }));
    }
    const allTxns = [...txnTotal.values()].reduce((a, b) => a + b, 0);
    const allLines = [...lineTotal.values()].reduce((a, b) => a + b, 0);
    const suspenseLines = [...suspense.values()].reduce((a, s) => a + s.lines, 0);
    const suspenseTxns = [...suspenseIds.values()].reduce((a, s) => a + s.size, 0);

    const sections: Section[] = [];
    const orgList = [...orgs.keys()];
    const active7 = orgList.filter((o) => [...(orgDays.get(o) ?? [])].some((d) => days7.has(d)));
    const active30 = orgList.filter((o) => orgDays.has(o));

    // ── 1. Coming back ─────────────────────────────────────────────────────────────────
    sections.push({
        id: 'returning', title: 'Are people coming back?', columns: ['People', ...dayColumns, '14d'], heat: true,
        rows: [
            ['Active people', ...dayCells((d) => dayPeople.get(d)?.size ?? 0)],
            ...['web', 'ios', 'android'].map((p) => [`…on ${p}`, ...dayCells((d) => platDay.get(`${d}|${p}`)?.size ?? 0)]),
        ],
    });

    // ── 2. Companies / people ──────────────────────────────────────────────────────────
    const ordered = [...orgList].sort((a, b) => (isBusiness ? rank(a) - rank(b) : 0) || acted(b) - acted(a) || nameOfOrg(a).localeCompare(nameOfOrg(b)));
    if (isBusiness) {
        sections.push({
            id: 'companies', title: 'Every company',
            note: 'Actions are things people did, not counting report loads. Health, jobs, transactions and classified come from the daily health check.',
            columns: ['Company', 'Health', 'Team', 'People (7d)', 'Last action', 'Last 14 days', 'Platforms', 'Actions (30d)', 'Report loads', 'Jobs (of 5)', 'Txns (30d)', 'Classified %', 'Suspense lines'],
            rows: ordered.map((o) => {
                const week = new Set<string>();
                for (const [uid] of members.get(o) ?? []) if ([...(userDays.get(`${o}|${uid}`) ?? [])].some((d) => days7.has(d))) week.add(uid);
                return [
                    { text: nameOfOrg(o), sub: `since ${shortDay(lusakaDay(orgs.get(o)!.created_at))}` }, health(o), members.get(o)?.size ?? 0, week.size, lastText(o),
                    strip(orgDays.get(o)), platText(orgPlat.get(o)), acted(o), reports.n(o), val(snap.get(o)?.jobs), val(snap.get(o)?.txns), val(snap.get(o)?.classified), suspense.get(o)?.lines ?? 0,
                ];
            }),
        });
        const areas = AREAS.filter(([a]) => orgList.some((o) => orgArea.get(o)?.n(a)));
        sections.push({
            id: 'areas', title: 'What each company uses (actions, 30 days)', heat: true, empty: 'No actions in the last 30 days.',
            columns: ['Company', ...areas.map(([, l]) => l)],
            rows: ordered.filter((o) => acted(o)).sort((a, b) => acted(b) - acted(a)).map((o) => [nameOfOrg(o), ...areas.map(([a]) => orgArea.get(o)!.n(a))]),
        });
        sections.push({
            id: 'people', title: 'People at companies seen in the last 30 days', empty: 'Nobody seen in the last 30 days.',
            columns: ['Company', 'Person', 'Role', 'Last seen', 'Last 14 days', 'Platforms', 'Top actions (30d)'],
            rows: ordered.filter((o) => orgSeen.has(o)).sort((a, b) => acted(b) - acted(a)).flatMap((o) =>
                [...(members.get(o) ?? [])]
                    .sort(([a], [b]) => (userDays.get(`${o}|${b}`)?.size ?? 0) - (userDays.get(`${o}|${a}`)?.size ?? 0) || userName(a).localeCompare(userName(b)))
                    .map(([uid, role]): Cell[] => {
                        const key = `${o}|${uid}`;
                        const last = [...(userDays.get(key) ?? [])].sort().pop();
                        return [nameOfOrg(o), { text: userName(uid), sub: users.get(uid)?.email || '' }, role || '—', last ? shortDay(last) : '—',
                            strip(userDays.get(key)), platText(userPlat.get(key)), topText(userFeat.get(key))];
                    })),
        });
        sections.push({
            id: 'quiet', title: 'Companies with nothing in 30 days', empty: 'Every company was seen.',
            columns: ['Company', 'Health', 'Team', 'Created', 'Days since money was recorded', 'Who to contact'],
            rows: ordered.filter((o) => !orgSeen.has(o)).map((o) => [
                nameOfOrg(o), health(o), members.get(o)?.size ?? 0, shortDay(lusakaDay(orgs.get(o)!.created_at)), val(snap.get(o)?.daysSinceRecord),
                [...(members.get(o) ?? [])].slice(0, 2).map(([u]) => `${userName(u)} (${users.get(u)?.email || '—'})`).join(', ') || '—',
            ]),
        });
    } else {
        const roster = ordered.flatMap((o) => [...(members.get(o) ?? [])].map(([uid]) => ({ o, uid, key: `${o}|${uid}`, last: [...(userDays.get(`${o}|${uid}`) ?? [])].sort().pop() })));
        const segment = (r: { uid: string; last?: string }): Cell => {
            const status = users.get(r.uid)?.status;
            if (status && status !== 'ACTIVE') return { text: status[0] + status.slice(1).toLowerCase(), tone: 'muted' };
            if (r.last && days7.has(r.last)) return { text: 'Active', tone: 'good' };
            if (r.last) return { text: 'At risk', tone: 'warn' };
            return { text: 'Dormant', tone: 'bad' };
        };
        sections.push({
            id: 'people', title: 'People',
            columns: ['Person', 'Status', 'Last seen', 'Last 14 days', 'Platforms', 'Actions (30d)', 'Top actions (30d)'],
            rows: roster.sort((a, b) => (b.last || '').localeCompare(a.last || '') || userName(a.uid).localeCompare(userName(b.uid))).map((r) => [
                { text: userName(r.uid), sub: users.get(r.uid)?.email || '' }, segment(r), r.last ? shortDay(r.last) : '—', strip(userDays.get(r.key)),
                platText(userPlat.get(r.key)), userFeat.get(r.key)?.total() ?? 0, topText(userFeat.get(r.key)),
            ]),
        });
    }

    // ── 3. Data pulled in from outside ─────────────────────────────────────────────────
    const MONEY_INTENTS = new Set(['SALE_INTENT', 'PAYMENT_CLAIM', 'ORDER_QUERY', 'RECEIPT', 'INVOICE', 'PAYMENT_CONFIRMATION', 'ORDER']);
    const realCapture = (r: Row) => r.intent !== 'NOT_TRANSACTION' && r.status !== 'MERGED';
    const reviewed = { booked: ['APPROVED', 'AUTO_POSTED'], waiting: ['NEW', 'NEEDS_REVIEW', 'POSTING'] };
    const connected = (rows: Row[]) => new Set(rows.filter((c) => c.status === 'ACTIVE').map((c) => c.organization_id));
    const emails = [...gmail, ...fwdMail];
    const phone = (key: string) => momo.filter((r) => r.source === key);
    const sources: { label: string; connected: Set<string> | null; raw: Row[]; extracted: Row[]; booked: string[]; waiting: string[]; reads: boolean }[] = [
        ...[['WHATSAPP', 'WhatsApp'], ['FACEBOOK', 'Facebook'], ['INSTAGRAM', 'Instagram']].map(([key, label]) => ({
            label, connected: connected(mconn.filter((c) => c.platform === key)), raw: msgs.filter((r) => r.platform === key),
            extracted: tcaps.filter((r) => r.source === key && realCapture(r)), ...reviewed, reads: true,
        })),
        { label: 'Gmail / email', connected: connected(econn), raw: emails, extracted: tcaps.filter((r) => r.source === 'EMAIL' && realCapture(r)), ...reviewed, reads: true },
        ...[['ANDROID_SMS', 'SMS capture (Android)'], ['ANDROID_NOTIFICATION', 'Notification capture (Android)'], ['IOS_SHORTCUT', 'SMS capture (iPhone)'], ['PASTE', 'Pasted phone money messages']].map(([key, label]) => ({
            label, connected: null, raw: phone(key), extracted: phone(key), booked: ['POSTED', 'MATCHED'], waiting: ['PENDING'], reads: false,
        })),
        {
            label: 'Uploaded receipts', connected: null, raw: tcaps.filter((r) => r.source === 'RECEIPT_UPLOAD' && realCapture(r)),
            extracted: tcaps.filter((r) => r.source === 'RECEIPT_UPLOAD' && realCapture(r)), ...reviewed, reads: false,
        },
    ];
    const inScope = (r: Row) => orgs.has(r.organization_id);
    // A captured transaction is classified once its journal no longer touches Suspense.
    const entryIds = [...new Set([...momo, ...tcaps].filter((r) => inScope(r) && r.cashbook_entry_id).map((r) => r.cashbook_entry_id as string))];
    const classifiedEntries = new Set<string>();
    for (const batch of chunked(chunked(entryIds), 8)) {
        await Promise.all(batch.map(async (ids) => {
            const rows = await table('journal_entries', 'id, source_id, journal_lines(account_id)', ['id'], (q) => q.in('source_id', ids));
            for (const j of rows) if ((j.journal_lines || []).length && !(j.journal_lines as Row[]).some((l) => accountOrg.has(l.account_id))) classifiedEntries.add(j.source_id);
        }));
    }
    const isClassified = (r: Row) => Boolean(r.cashbook_entry_id && classifiedEntries.has(r.cashbook_entry_id));
    let extractedAll = 0, bookedAll = 0, classifiedAll = 0, waitingAll = 0, dismissedAll = 0;
    const extractedByOrg = new Map<string, Counter>(), readByOrg = new Map<string, Counter>();
    const sourceRows: Cell[][] = [], sourceDays: Cell[][] = [];
    for (const s of sources) {
        const all = s.extracted.filter(inScope);
        const month = all.filter(recent);
        const raw = s.raw.filter((r) => inScope(r) && recent(r));
        const read = raw.filter((r) => MONEY_INTENTS.has(r.intent));
        for (const r of month) into(extractedByOrg, r.organization_id, () => new Counter()).add(s.label);
        for (const r of read) into(readByOrg, r.organization_id, () => new Counter()).add(s.label);
        sourceRows.push([
            s.label, s.connected ? [...s.connected].filter((o) => orgs.has(o)).length : new Set(raw.map((r) => r.organization_id)).size,
            raw.length, s.reads ? read.length : '—', month.length,
            month.filter((r) => s.booked.includes(r.status)).length, month.filter((r) => s.waiting.includes(r.status)).length,
            month.filter((r) => r.status === 'DISMISSED').length, all.length, all.filter(isClassified).length,
        ]);
        // Uploaded receipts and captures share tables with phone capture, so each row is counted under one source only.
        extractedAll += all.length;
        bookedAll += all.filter((r) => s.booked.includes(r.status)).length;
        classifiedAll += all.filter(isClassified).length;
        waitingAll += all.filter((r) => s.waiting.includes(r.status)).length;
        dismissedAll += all.filter((r) => r.status === 'DISMISSED').length;
        const byDay = new Counter();
        for (const r of all) byDay.add(lusakaDay(r.created_at));
        sourceDays.push([s.label, ...dayCells((d) => byDay.n(d))]);
    }
    const moneyMail = gmail.filter((r) => inScope(r) && recent(r) && MONEY_INTENTS.has(r.intent));
    sections.push({
        id: 'sources', title: 'Data extracted from outside sources (30 days)',
        note: `Gmail: ${moneyMail.length} money-related emails, an amount read from ${moneyMail.filter((r) => r.intent_amount !== null).length}, ${moneyMail.filter((r) => r.scheduled_item_id).length} linked to a scheduled bill.`,
        columns: ['Source', isBusiness ? 'Companies' : 'Accounts', 'Messages / emails received', 'Read as money-related', 'Transactions extracted', 'Booked', 'Waiting', 'Dismissed', 'Extracted, all time', 'Classified, all time'],
        rows: sourceRows,
    });
    const pulled = [...new Set([...extractedByOrg.keys(), ...readByOrg.keys()])];
    const usedSources = sources.map((s) => s.label).filter((l) => pulled.some((o) => extractedByOrg.get(o)?.n(l) || readByOrg.get(o)?.n(l)));
    const pulledTotal = (o: string) => (extractedByOrg.get(o)?.total() ?? 0) + (readByOrg.get(o)?.total() ?? 0);
    sections.push({
        id: 'sources-by-org', title: isBusiness ? 'Which company it came from (30 days)' : 'Which account it came from (30 days)',
        note: '“Extracted” became a transaction to review; “read” was recognised as being about money.', empty: 'Nothing was pulled in during the last 30 days.',
        columns: [isBusiness ? 'Company' : 'Account', ...usedSources],
        rows: pulled.sort((a, b) => pulledTotal(b) - pulledTotal(a)).map((o) => [nameOfOrg(o), ...usedSources.map((l) => {
            const x = extractedByOrg.get(o)?.n(l) ?? 0, r = readByOrg.get(o)?.n(l) ?? 0;
            return [x ? `${x} extracted` : '', r ? `${r} read` : ''].filter(Boolean).join(' / ');
        })]),
    });
    sections.push({ id: 'sources-daily', title: 'Extracted per day', columns: ['Source', ...dayColumns, '14d'], rows: sourceDays, heat: true });

    // ── 4. Features ────────────────────────────────────────────────────────────────────
    const used = Object.keys(FEATURE_LABELS).filter((f) => f !== 'report_viewed' && featN.n(f)).sort((a, b) => featN.n(b) - featN.n(a));
    const unused = Object.keys(FEATURE_LABELS).filter((f) => !featN.n(f)).sort((a, b) => FEATURE_LABELS[a].localeCompare(FEATURE_LABELS[b]));
    const star = '* Tracked only since 10 December 2026.';
    sections.push({
        id: 'features', title: 'Features used (30 days)', note: star, empty: 'No features used.',
        columns: ['Feature', 'Times used', isBusiness ? 'Companies' : 'Accounts', 'People'],
        rows: used.map((f) => [featureName(f), featN.n(f), featOrgs.get(f)?.size ?? 0, featUsers.get(f)?.size ?? 0]),
    });
    sections.push({
        id: 'features-daily', title: 'Features day by day', heat: true, empty: 'No features used.', columns: ['Feature', ...dayColumns, '14d'],
        rows: used.map((f) => [featureName(f), ...dayCells((d) => featDay.get(f)?.n(d) ?? 0)]),
    });
    sections.push({ id: 'unused', title: `Features nobody used in 30 days (${unused.length})`, note: star, columns: ['Feature'], rows: unused.map((f) => [featureName(f)]) });

    // ── 5. Money flows, pages, suspense ────────────────────────────────────────────────
    const flows = new Map<string, Counter>(), fails = new Counter();
    for (const [org, d, flow, event, failure, platform, count] of flowRows) {
        if (!orgs.has(org) || !days30.has(d)) continue;
        const kind = String(event).replace('money_flow_', '');
        into(flows, `${org}|${flow}`, () => new Counter()).add(kind, Number(count) || 0);
        if (kind === 'failed') fails.add(`${org}|${flow}|${failure || 'unknown'}|${platform || 'unknown'}`, Number(count) || 0);
    }
    sections.push({
        id: 'flows', title: 'Money flows (30 days)', empty: 'No money-flow events.',
        columns: [isBusiness ? 'Company' : 'Account', 'Flow', 'Started', 'Completed', 'Failed', 'Completion'],
        rows: [...flows.entries()].sort((a, b) => b[1].n('started') - a[1].n('started')).map(([key, c]) => {
            const [org, flow] = key.split('|');
            const started = c.n('started'), done = c.n('completed');
            return [nameOfOrg(org), flow, started, done, c.n('failed'), started && done <= started ? `${Math.round((done / started) * 100)}%` : '—'];
        }),
    });
    sections.push({
        id: 'failures', title: 'Payment failures (30 days)', empty: 'No failures logged.',
        columns: [isBusiness ? 'Company' : 'Account', 'Flow', 'Failure', 'Platform', 'Count'],
        rows: fails.top(25).map(([key, n]) => { const [org, ...rest] = key.split('|'); return [nameOfOrg(org), ...rest, n]; }),
    });
    const pages = new Counter(), pagePeople = new Map<string, Set<string>>();
    for (const [org, platform, path, uid, count] of pageRows) {
        if (!orgs.has(org)) continue;
        const key = `${platform}|${path}`;
        pages.add(key, Number(count) || 0);
        into(pagePeople, key, () => new Set<string>()).add(uid);
    }
    sections.push({
        id: 'pages', title: 'Page and screen visits (14 days)', empty: 'No page-view data yet.', columns: ['Platform', 'Page / screen', 'Visits', 'People'],
        rows: pages.top(25).map(([key, n]) => { const [platform, path] = key.split('|'); return [platform, path, n, pagePeople.get(key)!.size]; }),
    });
    sections.push({
        id: 'suspense', title: 'Transactions stuck in Suspense', empty: 'No Suspense postings.',
        columns: [isBusiness ? 'Company' : 'Account', 'Lines in Suspense', 'All lines', 'Share of lines', 'Transactions in Suspense', 'All transactions', 'Share of transactions', 'Net balance (K)'],
        rows: [...suspense.entries()].sort((a, b) => b[1].lines - a[1].lines).map(([o, s]) => {
            const lines = lineTotal.get(o) ?? 0, txns = txnTotal.get(o) ?? 0, stuck = suspenseIds.get(o)?.size ?? 0;
            return [nameOfOrg(o), s.lines, lines, lines ? `${Math.round((s.lines / lines) * 100)}%` : '—', stuck, txns, txns ? `${Math.round((stuck / txns) * 100)}%` : '—',
                s.balance.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })];
        }),
    });

    // ── Growth, onboarding, savings, investing ─────────────────────────────────────────
    const everyone = new Set<string>();
    for (const m of members.values()) for (const u of m.keys()) everyone.add(u);
    const journey: JourneyContext = { isBusiness, orgs, users, members, table, ph };
    const [onboarding, savings, investing] = await Promise.all([onboardingSections(journey), savingsSection(journey), investingSection(journey)]);
    sections.unshift(growthSection(journey), ...onboarding);
    sections.splice(sections.findIndex((x) => x.id === 'features'), 0, savings, investing);

    // ── Ratios at the top of each section ──────────────────────────────────────────────
    const noun = isBusiness ? 'companies' : 'accounts';
    const seenPeople = new Set<string>();
    for (const d of days30) for (const u of dayPeople.get(d) ?? []) if (everyone.has(u)) seenPeople.add(u);
    const weekPeople = new Set<string>();
    for (const d of days7) for (const u of dayPeople.get(d) ?? []) if (everyone.has(u)) weekPeople.add(u);
    const dailyAverage = [...days7].reduce((a, d) => a + (dayPeople.get(d)?.size ?? 0), 0) / 7;
    const inOrgs = (list: Iterable<string>) => [...new Set(list)].filter((o) => orgs.has(o)).length;
    const activeUsers = [pct('users active (7d)', weekPeople.size, everyone.size, 'registered'), pct('users active (30d)', seenPeople.size, everyone.size, 'registered')];
    const started = [...flows.values()].reduce((a, f) => a + f.n('started'), 0);
    const completed = [...flows.values()].reduce((a, f) => a + f.n('completed'), 0);
    const failed = [...flows.values()].reduce((a, f) => a + f.n('failed'), 0);
    const tracked = Object.keys(FEATURE_LABELS).length - 1;
    const withSource = inOrgs([...connected(mconn), ...connected(econn), ...momo.map((r) => r.organization_id as string), ...tcaps.map((r) => r.organization_id as string)]);
    const classifiedKpi = pct('extracted that are classified', classifiedAll, extractedAll, 'extracted');
    const suspenseKpis = [
        pct('lines in Suspense', suspenseLines, allLines, 'lines'),
        pct('transactions unclassified', suspenseTxns, allTxns, 'transactions'),
        pct(`${noun} with anything in Suspense`, suspense.size, orgs.size),
    ];
    const flowKpis = [pct('money flows completed', completed, started, 'started'), pct('money flows failed', failed, started, 'started')];
    const withHealth = orgList.filter((o) => snap.has(o)).length;
    const ratios: Record<string, Kpi[]> = {
        returning: [...activeUsers, pct('typical daily / monthly users', Math.round(dailyAverage * 10) / 10, seenPeople.size, 'monthly')],
        companies: [
            pct('companies active (7d)', active7.length, orgs.size), pct('companies active (30d)', active30.length, orgs.size),
            pct('healthy or building', orgList.filter((o) => ['HEALTHY', 'BUILDING'].includes(snap.get(o)?.status)).length, withHealth, 'checked'),
            num('people per company', orgs.size ? everyone.size / orgs.size : 0),
        ],
        areas: [
            pct('companies using 3+ areas', orgList.filter((o) => AREAS.filter(([a]) => orgArea.get(o)?.n(a)).length >= 3).length, orgs.size),
            num('actions per active company', active30.length ? orgList.reduce((a, o) => a + acted(o), 0) / active30.length : 0),
        ],
        people: activeUsers,
        quiet: [pct('companies with nothing (30d)', orgs.size - inOrgs(orgSeen), orgs.size)],
        sources: [
            classifiedKpi, pct('extracted that are booked', bookedAll, extractedAll, 'extracted'), pct('waiting for review', waitingAll, extractedAll, 'extracted'),
            pct('dismissed', dismissedAll, extractedAll, 'extracted'), pct(`${noun} with a source`, withSource, orgs.size),
        ],
        'sources-by-org': [pct(`${noun} with data pulled in (30d)`, pulled.length, orgs.size)],
        'sources-daily': [classifiedKpi, num('extracted per day (14d)', days14.reduce((a, d) => a + sourceDays.reduce((n, row) => n + Number(row[days14.indexOf(d) + 1]), 0), 0) / days14.length)],
        features: [pct('features in use', used.length, tracked, 'tracked'), num(`features per active ${isBusiness ? 'company' : 'account'}`, active30.length ? active30.reduce((a, o) => a + (orgFeat.get(o)?.size ?? 0), 0) / active30.length : 0)],
        'features-daily': [pct('features in use', used.length, tracked, 'tracked')],
        unused: [pct('features nobody used', unused.length, tracked, 'tracked')],
        flows: flowKpis,
        failures: flowKpis,
        pages: [num('visits per person (14d)', (() => { const who = new Set<string>(); for (const set of pagePeople.values()) for (const u of set) who.add(u); return who.size ? pages.total() / who.size : 0; })())],
        suspense: suspenseKpis,
    };
    for (const section of sections) if (ratios[section.id]) section.kpis = ratios[section.id];

    // ── Headline numbers ───────────────────────────────────────────────────────────────
    const kpis: Metrics['kpis'] = [
        { label: isBusiness ? 'companies' : 'personal accounts', value: orgs.size },
        { label: 'registered people', value: everyone.size },
        { label: 'did something (7d)', value: active7.length },
        { label: 'did something (30d)', value: active30.length },
        { label: 'people today', value: dayPeople.get(today)?.size ?? 0 },
        { label: 'people (7d)', value: peopleIn(days7) },
        { label: 'people (30d)', value: peopleIn(days30) },
        { label: 'suspense lines', value: suspenseLines },
        { label: 'users active (30d)', value: String(activeUsers[1].value) },
        { label: 'extracted classified', value: String(classifiedKpi.value) },
        { label: 'lines in suspense', value: String(suspenseKpis[0].value) },
    ];
    if (isBusiness) for (const k of HEALTH_ORDER) kpis.push({ label: HEALTH[k].label.toLowerCase(), value: orgList.filter((o) => snap.get(o)?.status === k).length, tone: HEALTH[k].tone });
    if (excluded.length) sections.push({ id: 'excluded', title: 'Left out (demo and test accounts)', columns: ['Name'], rows: excluded.map((o) => [o.name || o.id]) });

    return { scope, generatedAt: new Date().toISOString(), warnings, kpis, sections };
}

// One computation per scope per minute, however many tabs are watching.
const CACHE_MS = 60_000;
const cache = new Map<MetricsScope, { at: number; value: Promise<Metrics> }>();
export function getMetricsCached(scope: MetricsScope, fresh = false): Promise<Metrics> {
    const hit = cache.get(scope);
    if (hit && !fresh && Date.now() - hit.at < CACHE_MS) return hit.value;
    const value = getMetrics(scope);
    cache.set(scope, { at: Date.now(), value });
    value.catch(() => cache.delete(scope));
    return value;
}
