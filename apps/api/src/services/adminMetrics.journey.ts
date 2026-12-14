/**
 * The growth, onboarding, savings and investing sections of the admin Metrics page.
 * Pure reads; the scope (which accounts and people count) is decided by adminMetrics.service.
 */

import { cashbookService } from './cashbook.service';
import { PERSONAL_STEP_KEYS } from './personalOnboarding/steps';
import { BUSINESS_STEP_KEYS } from './businessOnboarding/steps';
import type { Cell, Kpi, Section } from './adminMetrics.service';

type Row = Record<string, any>;

export interface JourneyContext {
    isBusiness: boolean;
    orgs: Map<string, Row>;
    users: Map<string, Row>;
    members: Map<string, Map<string, string>>;
    table: (name: string, columns: string, order?: string[], refine?: (q: any) => any) => Promise<Row[]>;
    ph: (sql: string) => Promise<any[][]>;
}

const DAY = 86_400_000;
const lusakaDay = (iso: string | number) => new Date(new Date(iso).getTime() + 2 * 3600_000).toISOString().slice(0, 10);
const shortDay = (iso: string | null | undefined) =>
    iso ? new Date(`${lusakaDay(iso)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '—';
const money = (v: number) => `K${v.toLocaleString('en-GB', { maximumFractionDigits: 0 })}`;
export const pct = (label: string, n: number, d: number, of = ''): Kpi =>
    ({ label, value: d ? `${Math.round((n / d) * 100)}%` : '—', detail: `${n.toLocaleString('en-GB')} of ${d.toLocaleString('en-GB')}${of ? ` ${of}` : ''}` });
const sentence = (k: string) => (k.charAt(0).toUpperCase() + k.slice(1)).replace(/_/g, ' ');
const STEP_NAMES: Record<string, string> = { dob: 'Date of birth', kyc: 'Identity check (KYC)', gmail: 'Gmail' };
export const stepName = (k: string) => STEP_NAMES[k] ?? sentence(k);
const tone = (text: string, t: 'good' | 'info' | 'warn' | 'bad' | 'muted'): Cell => ({ text, tone: t });
const median = (list: number[]) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const duration = (ms: number | null) => (ms === null ? '—' : ms < 3600_000 ? `${Math.max(1, Math.round(ms / 60_000))} min` : ms < DAY ? `${Math.round(ms / 3600_000)} h` : `${Math.round(ms / DAY)} days`);

function helpers(c: JourneyContext) {
    const nameOfOrg = (o: string) => c.orgs.get(o)?.name || o.slice(0, 8);
    const noun = c.isBusiness ? 'companies' : 'accounts';
    const people = new Set<string>();
    for (const m of c.members.values()) for (const u of m.keys()) people.add(u);
    return { nameOfOrg, noun, people, Noun: c.isBusiness ? 'Company' : 'Account' };
}

// ── Growth ───────────────────────────────────────────────────────────────────────────
export function growthSection(c: JourneyContext): Section {
    const { noun, people } = helpers(c);
    const orgJoined = [...c.orgs.values()].map((o) => lusakaDay(o.created_at)).sort();
    const peopleJoined = [...people].map((u) => c.users.get(u)?.created_at).filter(Boolean).map((d) => lusakaDay(d)).sort();
    const since = (list: string[], days: number, skip = 0) => {
        const from = lusakaDay(Date.now() - (days + skip) * DAY), to = lusakaDay(Date.now() - skip * DAY);
        return list.filter((d) => d > from && d <= to).length;
    };
    // Weeks start on Monday; every week from the first sign-up to this one, including empty ones.
    const monday = (day: string) => { const t = new Date(`${day}T00:00:00Z`); return t.getTime() - ((t.getUTCDay() + 6) % 7) * DAY; };
    const weeks: number[] = [];
    const first = orgJoined[0] ?? peopleJoined[0];
    if (first) for (let w = monday(first); w <= monday(lusakaDay(Date.now())); w += 7 * DAY) weeks.push(w);
    const labels = weeks.map((w) => new Date(w).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' }));
    const perWeek = (list: string[]) => weeks.map((w) => list.filter((d) => monday(d) === w).length);
    const running = (list: number[]) => list.reduce<number[]>((acc, v) => [...acc, (acc[acc.length - 1] ?? 0) + v], []);
    const orgWeeks = perWeek(orgJoined), peopleWeeks = perWeek(peopleJoined);
    const before30 = orgJoined.length - since(orgJoined, 30);
    return {
        id: 'growth', title: 'Customer and user growth', note: 'Weekly, weeks start on Monday. Demo and test accounts are left out; deleted accounts no longer appear.',
        kpis: [
            { label: `new ${noun} (7d)`, value: since(orgJoined, 7), detail: `${since(orgJoined, 7, 7)} the week before` },
            { label: `new ${noun} (30d)`, value: since(orgJoined, 30), detail: `${since(orgJoined, 30, 30)} the 30 days before` },
            { label: `${noun} growth (30d)`, value: before30 ? `${Math.round((since(orgJoined, 30) / before30) * 100)}%` : '—', detail: `${before30} → ${orgJoined.length}` },
            { label: 'new people (30d)', value: since(peopleJoined, 30), detail: `${since(peopleJoined, 30, 30)} the 30 days before` },
        ],
        charts: [
            { title: `Total ${noun}`, type: 'line', labels, values: running(orgWeeks) },
            { title: 'Total registered people', type: 'line', labels, values: running(peopleWeeks) },
            { title: `New ${noun} per week`, type: 'bar', labels, values: orgWeeks },
            { title: 'New people per week', type: 'bar', labels, values: peopleWeeks },
        ],
        columns: ['Week of', `New ${noun}`, `Total ${noun}`, 'New people', 'Total people'],
        rows: labels.map((l, i) => [l, orgWeeks[i], running(orgWeeks)[i], peopleWeeks[i], running(peopleWeeks)[i]]).reverse(),
    };
}

// ── Onboarding ───────────────────────────────────────────────────────────────────────
export async function onboardingSections(c: JourneyContext): Promise<Section[]> {
    const { nameOfOrg, noun, Noun } = helpers(c);
    const [progress, milestones, events] = await Promise.all([
        c.table('onboarding_progress', 'organization_id, flow, steps, status, current_step, completed_steps, created_at, updated_at, completed_at', ['organization_id']),
        c.table('onboarding_milestones', 'organization_id, key, created_at', ['organization_id', 'key']),
        c.ph(`SELECT properties.organization_id, properties.step_key, event FROM events
              WHERE event IN ('onboarding_step_viewed','onboarding_step_error') AND timestamp > now() - INTERVAL 90 DAY
                AND properties.organization_id IS NOT NULL AND properties.step_key IS NOT NULL
                AND ifNull(toString(properties.$host),'') NOT LIKE '%localhost%' LIMIT 50000`),
    ]);
    const rows = progress.filter((r) => c.orgs.has(r.organization_id));
    const v2Name = c.isBusiness ? 'BUSINESS_V2' : 'PERSONAL_V2';
    const v2 = rows.filter((r) => r.flow === v2Name);
    const done = (list: Row[]) => list.filter((r) => r.status === 'COMPLETED');
    const stuck = rows.filter((r) => r.status !== 'COMPLETED' && Date.now() - new Date(r.updated_at).getTime() > 2 * DAY);
    const took = done(v2).filter((r) => r.completed_at).map((r) => new Date(r.completed_at).getTime() - new Date(r.created_at).getTime());
    const activated = new Set(milestones.filter((m) => m.key === 'activation_reached' && c.orgs.has(m.organization_id)).map((m) => m.organization_id));

    const kpis: Kpi[] = [
        pct('finished onboarding', done(rows).length, rows.length, 'who started'),
        pct('finished the new flow', done(v2).length, v2.length, 'on the new flow'),
        { label: 'typical time to finish', value: duration(median(took)), detail: `new flow, ${took.length} finished` },
        pct('stopped part way', stuck.length, rows.length, 'quiet 2+ days'),
    ];
    if (c.isBusiness) kpis.push(pct('new sign-ups activated', v2.filter((r) => activated.has(r.organization_id)).length, v2.length));

    const seen = new Map<string, Set<string>>(), errors = new Map<string, number>();
    for (const [org, step, event] of events) {
        if (!c.orgs.has(org)) continue;
        if (event === 'onboarding_step_error') errors.set(step, (errors.get(step) ?? 0) + 1);
        else (seen.get(step) ?? seen.set(step, new Set()).get(step)!).add(org);
    }
    const keys: readonly string[] = c.isBusiness ? BUSINESS_STEP_KEYS : PERSONAL_STEP_KEYS;
    const steps: Cell[][] = keys.map((key): Cell[] => {
        const answered = v2.filter((r) => r.steps?.[key]);
        const finished = answered.filter((r) => r.steps[key].state === 'done').length;
        const skipped = answered.length - finished;
        const reached = new Set([...(seen.get(key) ?? []), ...answered.map((r) => r.organization_id)]);
        return [stepName(key), reached.size, finished, skipped, v2.length ? `${Math.round((finished / v2.length) * 100)}%` : '—',
            reached.size ? `${Math.round(((reached.size - answered.length) / reached.size) * 100)}%` : '—', errors.get(key) ?? 0];
    }).filter((r) => r[1] !== 0 || r[6] !== 0);

    const flowLabel: Record<string, string> = { LEGACY: 'Old setup wizard', PERSONAL_V2: 'New personal flow', BUSINESS_V2: 'New business flow' };
    const flows = [...new Set(rows.map((r) => r.flow as string))].sort();
    return [
        {
            id: 'onboarding', title: 'Onboarding', kpis, columns: ['Flow', `${sentence(noun)} started`, 'Finished', 'Not finished', 'Completion'],
            note: c.orgs.size > rows.length ? `${c.orgs.size - rows.length} ${noun} have no onboarding record (they joined before it was tracked).` : undefined,
            rows: flows.map((f) => { const list = rows.filter((r) => r.flow === f); return [flowLabel[f] ?? f, list.length, done(list).length, list.length - done(list).length, `${Math.round((done(list).length / list.length) * 100)}%`]; }),
        },
        {
            id: 'onboarding-steps', title: 'Onboarding step by step (new flow)', empty: 'Nobody has started the new flow yet.',
            note: 'Done % is of everyone on the new flow. “Left here” saw the step and neither finished nor skipped it (screen views and errors: last 90 days).',
            kpis: [
                pct('of steps completed', v2.reduce((n, r) => n + Object.values(r.steps ?? {}).filter((s: any) => s?.state === 'done').length, 0), v2.length * keys.length, 'possible steps'),
                pct('of answers skipped', v2.reduce((n, r) => n + Object.values(r.steps ?? {}).filter((s: any) => s?.state === 'skipped').length, 0), v2.reduce((n, r) => n + Object.keys(r.steps ?? {}).length, 0), 'answers'),
            ],
            columns: ['Step', sentence(noun), 'Done', 'Skipped', 'Done %', 'Left here', 'Errors'], rows: steps,
        },
        {
            id: 'onboarding-people', title: 'Who is where in onboarding', empty: 'No onboarding records.',
            columns: [Noun, 'Flow', 'Status', 'Steps answered', 'Last step', 'Started', 'Last activity'],
            rows: [...rows].sort((a, b) => Number(a.status === 'COMPLETED') - Number(b.status === 'COMPLETED') || b.created_at.localeCompare(a.created_at)).map((r) => {
                const answered = Object.entries(r.steps ?? {}) as [string, any][];
                const last = answered.sort((a, b) => String(b[1]?.at).localeCompare(String(a[1]?.at)))[0]?.[0];
                return [nameOfOrg(r.organization_id), flowLabel[r.flow] ?? r.flow,
                    r.status === 'COMPLETED' ? tone('Finished', 'good') : stuck.includes(r) ? tone('Stopped', 'bad') : tone('In progress', 'info'),
                    r.flow === 'LEGACY' ? (r.completed_steps?.length ?? 0) : answered.length, last ? stepName(last) : '—', shortDay(r.created_at), shortDay(r.updated_at)];
            }),
        },
    ];
}

// ── Savings ──────────────────────────────────────────────────────────────────────────
export async function savingsSection(c: JourneyContext): Promise<Section> {
    const { nameOfOrg, noun, Noun } = helpers(c);
    const [goals, contributions, groupMembers, wallets] = await Promise.all([
        c.table('savings_goals', 'id, organization_id, wallet_id, kind, name, target_amount, status, created_at'),
        c.table('savings_contributions', 'goal_id, user_id, amount, status, created_at'),
        c.table('savings_group_members', 'goal_id, user_id, organization_id'),
        c.table('organization_wallets', 'id, organization_id, name, created_at', ['id'], (q) => q.ilike('name', '%saving%')),
    ]);
    const goalWallets = new Set(goals.map((g) => g.wallet_id));
    // A savings account is a goal / wishlist / group pot, or a wallet the owner named as savings.
    const pots = [
        ...goals.filter((g) => g.status === 'ACTIVE' && c.orgs.has(g.organization_id)).map((g) => ({ ...g, kind: sentence(String(g.kind).toLowerCase()) })),
        ...wallets.filter((w) => !goalWallets.has(w.id) && c.orgs.has(w.organization_id)).map((w) => ({ id: w.id, organization_id: w.organization_id, wallet_id: w.id, kind: 'Wallet', name: w.name, target_amount: null, created_at: w.created_at })),
    ] as Row[];
    const balances = new Map<string, number>();
    await Promise.all(pots.map(async (p) => balances.set(p.id, await cashbookService.getCurrentBalance(p.organization_id, 'MONEYWISE_WALLET', p.wallet_id))));
    const joined = groupMembers.filter((m) => c.orgs.has(m.organization_id));
    const goalIds = new Set(goals.map((g) => g.id));
    const has = new Set<string>([...pots.map((p) => p.organization_id), ...joined.filter((m) => goalIds.has(m.goal_id)).map((m) => m.organization_id)]);
    // Money saved: a pot of their own with a balance, or a confirmed contribution to a group pot.
    const funded = new Set<string>(pots.filter((p) => (balances.get(p.id) ?? 0) > 0.005).map((p) => p.organization_id));
    const orgOfUser = new Map(joined.map((m) => [`${m.goal_id}|${m.user_id}`, m.organization_id]));
    // A group member counts while the pot they paid into still holds money.
    for (const x of contributions) { const o = orgOfUser.get(`${x.goal_id}|${x.user_id}`); if (o && x.status === 'CONFIRMED' && (balances.get(x.goal_id) ?? 0) > 0.005) funded.add(o); }
    const potOrg = new Map(goals.map((g) => [g.id, g.organization_id]));
    const orgOfContribution = (x: Row) => orgOfUser.get(`${x.goal_id}|${x.user_id}`) ?? potOrg.get(x.goal_id);
    const mine = contributions.filter((x) => c.orgs.has(orgOfContribution(x)));
    const triedOnly = [...has].filter((o) => !funded.has(o));
    const total = [...balances.values()].reduce((a, b) => a + Math.max(0, b), 0);

    // People with money saved first, then those who tried, then those who only set something up.
    const stage = (o: string) => (funded.has(o) ? 0 : mine.some((x) => orgOfContribution(x) === o) ? 1 : 2);
    const rows: Cell[][] = [...has].sort((a, b) => stage(a) - stage(b) || nameOfOrg(a).localeCompare(nameOfOrg(b))).map((o): Cell[] => {
        const own = pots.filter((p) => p.organization_id === o);
        const tries = mine.filter((x) => orgOfContribution(x) === o);
        const failed = tries.filter((x) => x.status === 'FAILED').length;
        const balance = own.reduce((a, p) => a + (balances.get(p.id) ?? 0), 0);
        return [nameOfOrg(o),
            funded.has(o) ? tone('Money saved', 'good') : tries.some((x) => x.status === 'CONFIRMED') ? tone('Saved before, now empty', 'warn') : tries.length ? tone('Tried, nothing saved', 'bad') : tone('Set up, never funded', 'warn'),
            own.map((p) => `${p.name} (${p.kind})`).join(', ') || 'Member of a group pot', money(balance),
            tries.filter((x) => x.status === 'CONFIRMED').length, failed, shortDay(own.map((p) => p.created_at).sort()[0])];
    });

    return {
        id: 'savings', title: 'Savings', empty: `No ${noun} have a savings account yet.`,
        note: 'Savings goals, wishlists, group pots and wallets named as savings. Balances are what the ledger shows now; a group pot’s balance shows under its owner.',
        kpis: [
            pct(`${noun} with a savings account`, has.size, c.orgs.size),
            pct(`${noun} with money saved`, funded.size, c.orgs.size),
            pct('savers who have money in', funded.size, has.size, 'with savings'),
            pct('savings accounts holding nothing', triedOnly.length, has.size, 'with savings'),
            pct('deposits that succeeded', mine.filter((x) => x.status === 'CONFIRMED').length, mine.length, 'attempts'),
            { label: 'saved right now', value: money(total), detail: `across ${pots.length} savings accounts` },
        ],
        columns: [Noun, 'Where they are', 'Savings accounts', 'Balance', 'Deposits', 'Failed deposits', 'Since'], rows,
    };
}

// ── Investing ────────────────────────────────────────────────────────────────────────
export async function investingSection(c: JourneyContext): Promise<Section> {
    const { nameOfOrg, noun, Noun, people } = helpers(c);
    const [investments, accounts, kyc, targets] = await Promise.all([
        c.table('investments', 'investor_organization_id, investment_target_id, amount_paid, amount_received, status, created_at'),
        c.table('investor_accounts', 'investor_organization_id, investment_target_id, user_id, status, source, created_at'),
        c.table('investor_kyc_profiles', 'user_id, created_at', ['user_id']),
        c.table('investment_targets', 'id, display_name'),
    ]);
    const inv = investments.filter((i) => c.orgs.has(i.investor_organization_id));
    const acc = accounts.filter((a) => c.orgs.has(a.investor_organization_id));
    const orgOfUser = new Map<string, string>();
    for (const [o, m] of c.members) for (const u of m.keys()) if (!orgOfUser.has(u)) orgOfUser.set(u, o);
    const profiles = kyc.filter((k) => people.has(k.user_id));
    const profileOrgs = new Set(profiles.map((k) => orgOfUser.get(k.user_id)!));

    const invested = new Map<string, number>();
    for (const i of inv) if (i.status === 'CONFIRMED') invested.set(i.investor_organization_id, (invested.get(i.investor_organization_id) ?? 0) + Number(i.amount_received ?? i.amount_paid ?? 0));
    const withAccount = new Set<string>([...acc.filter((a) => a.status === 'ACTIVE').map((a) => a.investor_organization_id), ...invested.keys()]);
    const tried = new Set<string>([...inv.map((i) => i.investor_organization_id), ...acc.map((a) => a.investor_organization_id), ...profileOrgs]);
    const unfinished = [...tried].filter((o) => !invested.has(o));
    const names = new Map(targets.map((t) => [t.id, t.display_name]));

    const rows: Cell[][] = [...tried].sort((a, b) => (invested.get(b) ?? -1) - (invested.get(a) ?? -1)).map((o): Cell[] => {
        const mine = inv.filter((i) => i.investor_organization_id === o);
        const applications = acc.filter((a) => a.investor_organization_id === o);
        const failed = mine.filter((i) => i.status === 'FAILED').length;
        const where: Cell = invested.has(o) ? tone('Money invested', 'good')
            : failed ? tone('Payment failed', 'bad')
                : mine.length ? tone('Payment not confirmed', 'warn')
                    : applications.some((a) => a.status === 'ACTIVE') ? tone('Account open, nothing invested', 'warn')
                        : applications.length ? tone(`Application ${String(applications[0].status).toLowerCase().replace(/_/g, ' ')}`, 'warn')
                            : tone('Filled ID details only', 'muted');
        const firms = [...new Set([...mine, ...applications].map((x) => names.get(x.investment_target_id)).filter(Boolean))];
        return [nameOfOrg(o), where, firms.join(', ') || '—', money(invested.get(o) ?? 0), mine.filter((i) => i.status === 'CONFIRMED').length, failed,
            shortDay([...mine, ...applications].map((x) => x.created_at).sort()[0])];
    });

    return {
        id: 'investing', title: 'Investing', empty: `No ${noun} have tried investing yet.`,
        note: 'Invested is money confirmed as paid in through MoneyWise, not its current market value.',
        kpis: [
            pct(`${noun} with an investor account`, withAccount.size, c.orgs.size),
            pct(`${noun} with money invested`, invested.size, c.orgs.size),
            pct('tried but not completed', unfinished.length, tried.size, 'who tried'),
            pct('investment payments that succeeded', inv.filter((i) => i.status === 'CONFIRMED').length, inv.length, 'attempts'),
            pct('applications approved', acc.filter((a) => a.status === 'ACTIVE').length, acc.length, 'applications'),
            { label: 'invested in total', value: money([...invested.values()].reduce((a, b) => a + b, 0)), detail: `by ${invested.size} ${noun}` },
        ],
        columns: [Noun, 'Where they are', 'Investment company', 'Invested', 'Payments', 'Failed payments', 'First tried'], rows,
    };
}
