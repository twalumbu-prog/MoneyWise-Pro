/**
 * The People section of the admin Metrics page: one row per person, each with a profile showing what is and isn't
 * working for them, so reactivation can be written for that person. Pure reads; scope is decided by adminMetrics.service.
 */

import { cashbookService } from './cashbook.service';
import { PERSONAL_STEP_KEYS } from './personalOnboarding/steps';
import { BUSINESS_STEP_KEYS } from './businessOnboarding/steps';
import { pct, stepName, type JourneyContext } from './adminMetrics.journey';
import type { Cell, Profile, ProfileItem, Section, Tone } from './adminMetrics.service';

type Row = Record<string, any>;

export interface PeopleContext extends JourneyContext {
    userDays: Map<string, Set<string>>;
    userFeat: Map<string, Map<string, number>>;
    userPlat: Map<string, Set<string>>;
    featureName: (f: string) => string;
    /** [distinct_id, org, day, flow, event, failure_type, platform, count] */
    flowRows: any[][];
    momo: Row[];
    tcaps: Row[];
    /** org → journal entries, and the ids of those still posted to Suspense */
    txnTotal: Map<string, number>;
    suspenseIds: Map<string, Set<string>>;
    days14: string[];
}

const DAY = 86_400_000;
const lusakaDay = (iso: string | number) => new Date(new Date(iso).getTime() + 2 * 3600_000).toISOString().slice(0, 10);
const shortDay = (iso: string | null | undefined) =>
    iso ? new Date(`${lusakaDay(iso)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '—';
const daysAgo = (iso: string) => Math.max(0, Math.round((Date.parse(`${lusakaDay(Date.now())}T00:00:00Z`) - Date.parse(`${lusakaDay(iso)}T00:00:00Z`)) / DAY));
const ago = (iso: string | null | undefined) => { if (!iso) return 'never'; const n = daysAgo(iso); return n === 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`; };
const money = (v: number) => `K${v.toLocaleString('en-GB', { maximumFractionDigits: 0 })}`;
const share = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}% (${n.toLocaleString('en-GB')} of ${d.toLocaleString('en-GB')})` : '—');
const item = (label: string, value: string | number, tone?: Tone): ProfileItem => ({ label, value: String(value), tone });
const newest = (list: (string | null | undefined)[]) => (list.filter(Boolean) as string[]).sort().pop() ?? null;
const chunked = <T>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

export async function peopleSection(c: PeopleContext): Promise<Section> {
    const orgIds = [...c.orgs.keys()];
    const [devices, settings, checks, push, gmails, socials, entries, progress, goals, contributions, groups, investments, investorAccounts, kyc, scheduled, budgets, contacts, history] =
        await Promise.all([
            c.table('momo_capture_devices', 'id, user_id, organization_id, platform, label, created_at, last_seen_at, revoked_at'),
            c.table('momo_capture_settings', 'user_id, organization_id, auto_post, last_capture_at, token_created_at', ['user_id', 'organization_id']),
            c.table('momo_balance_checks', 'organization_id, user_id, provider, difference, observed_at'),
            c.table('push_tokens', 'user_id, platform, last_seen_at'),
            c.table('email_connections', 'organization_id, connected_by, status, last_synced_at'),
            c.table('messaging_connections', 'organization_id, connected_by, platform, status, last_message_at'),
            Promise.all(chunked(orgIds, 5).map((ids) => c.table('cashbook_entries', 'id, organization_id, created_by, created_at', ['id'], (q) => q.in('organization_id', ids)))).then((l) => l.flat()),
            c.table('onboarding_progress', 'organization_id, flow, steps, status, completed_steps, created_at, updated_at, completed_at', ['organization_id']),
            c.table('savings_goals', 'id, organization_id, wallet_id, name, status, created_by, created_at'),
            c.table('savings_contributions', 'goal_id, user_id, amount, status, created_at'),
            c.table('savings_group_members', 'goal_id, user_id, organization_id'),
            c.table('investments', 'investor_organization_id, created_by, amount_paid, amount_received, status, created_at'),
            c.table('investor_accounts', 'investor_organization_id, user_id, status, created_at'),
            c.table('investor_kyc_profiles', 'user_id, created_at', ['user_id']),
            c.table('scheduled_items', 'organization_id, created_by, status'),
            c.table('budgets', 'organization_id, created_by'),
            c.table('users', 'id, phone'),
            c.ph(`SELECT distinct_id, toString(properties.organization_id), toString(toDate(toTimeZone(timestamp,'Africa/Lusaka'))) AS d,
                    countIf(event='app_opened') FROM events
                  WHERE timestamp > now() - INTERVAL 90 DAY AND properties.organization_id IS NOT NULL
                    AND event IN ('feature_used','app_opened','$pageview','screen_viewed') AND ifNull(toString(properties.$host),'') NOT LIKE '%localhost%'
                  GROUP BY 1,2,3 LIMIT 50000`),
        ]);

    // Friends (Personal only): the other people in an active link with any of this person's accounts, as in the app.
    const friendCount = new Map<string, number>();
    if (!c.isBusiness) {
        const [couples, linked] = await Promise.all([
            c.table('couple_members', 'couple_id, user_id, couples!inner(status)', ['couple_id', 'user_id'], (q) => q.eq('couples.status', 'ACTIVE')),
            c.table('linked_accounts', 'user_id, person_id', ['user_id']),
        ]);
        const links = new Map(linked.map((l) => [l.user_id as string, l.person_id as string]));
        const personOf = (id: string) => links.get(id) ?? id;
        const members = new Map<string, string[]>();
        for (const m of couples) (members.get(m.couple_id) ?? members.set(m.couple_id, []).get(m.couple_id)!).push(personOf(m.user_id));
        const friends = new Map<string, Set<string>>();
        for (const list of members.values()) for (const a of list) for (const b of list) if (a !== b) (friends.get(a) ?? friends.set(a, new Set()).get(a)!).add(b);
        for (const uid of c.users.keys()) friendCount.set(uid, friends.get(personOf(uid))?.size ?? 0);
    }

    // Which cashbook entries are still in Suspense.
    const suspenseEntries = new Set<string>();
    for (const batch of chunked(chunked([...c.suspenseIds.values()].flatMap((s) => [...s]), 100), 8)) {
        await Promise.all(batch.map(async (ids) => {
            for (const j of await c.table('journal_entries', 'id, source_id', ['id'], (q) => q.in('id', ids))) if (j.source_id) suspenseEntries.add(j.source_id);
        }));
    }

    // Balances of savings pots, by the person who made them.
    const balances = new Map<string, number>();
    await Promise.all(goals.filter((g) => c.orgs.has(g.organization_id) && g.status === 'ACTIVE')
        .map(async (g) => balances.set(g.id, await cashbookService.getCurrentBalance(g.organization_id, 'MONEYWISE_WALLET', g.wallet_id))));

    const phoneOf = new Map(contacts.map((u) => [u.id as string, u.phone as string | null]));
    const onboarding = new Map(progress.map((p) => [p.organization_id as string, p]));
    const allDays = new Map<string, Map<string, number>>();
    for (const [uid, org, d, opens] of history) {
        const key = `${org}|${uid}`;
        (allDays.get(key) ?? allDays.set(key, new Map()).get(key)!).set(d, Number(opens) || 0);
    }
    const byOrg = new Map<string, Row[]>();
    for (const e of entries) (byOrg.get(e.organization_id) ?? byOrg.set(e.organization_id, []).get(e.organization_id)!).push(e);

    const stepKeys: readonly string[] = c.isBusiness ? BUSINESS_STEP_KEYS : PERSONAL_STEP_KEYS;
    const since = (n: number) => lusakaDay(Date.now() - (n - 1) * DAY);

    const people = [...c.members].flatMap(([org, m]) => [...m].map(([uid, role]) => ({ org, uid, role, key: `${org}|${uid}` })));
    const rows: { sort: string; row: Cell[]; profile: Profile; flags: Record<string, boolean> }[] = people.map(({ org, uid, role, key }) => {
        const user = c.users.get(uid) ?? {};
        const name = user.name || user.email || uid.slice(0, 8);
        const orgName = c.orgs.get(org)?.name || org.slice(0, 8);
        // A personal workspace has one owner, so everything in it is theirs; in a company it is what they did.
        const mine = (x: Row, field: string) => !c.isBusiness || x[field] === uid;

        // ── Coming back ──
        const days = allDays.get(key) ?? new Map<string, number>();
        const list = [...days.keys()].sort();
        const first = list[0] ?? null, last = list[list.length - 1] ?? null;
        const in7 = list.filter((d) => d >= since(7)).length, in30 = list.filter((d) => d >= since(30)).length;
        const weeks = [0, 1, 2, 3].map((w) => list.some((d) => d >= since(7 * (w + 1)) && d <= lusakaDay(Date.now() - 7 * w * DAY)));
        const opens = list.filter((d) => d >= since(30)).reduce((n, d) => n + days.get(d)!, 0);
        const inactiveAccount = user.status && user.status !== 'ACTIVE';
        const status: { text: string; tone: Tone } = inactiveAccount ? { text: user.status[0] + user.status.slice(1).toLowerCase(), tone: 'muted' }
            : last && last >= since(7) ? { text: 'Active', tone: 'good' }
                : last && last >= since(30) ? { text: 'At risk', tone: 'warn' }
                    : { text: 'Dormant', tone: 'bad' };
        const devicesMine = devices.filter((d) => d.user_id === uid && d.organization_id === org);
        const live = devicesMine.filter((d) => !d.revoked_at);

        // ── Auto capture ──
        const captures = c.momo.filter((x) => x.organization_id === org && mine(x, 'user_id'));
        const setting = settings.find((s) => s.user_id === uid && s.organization_id === org);
        const lastCapture = newest([setting?.last_capture_at, ...captures.map((x) => x.created_at)]);
        const captureSetUp = live.length > 0 || !!setting?.token_created_at || captures.length > 0;
        const tracking = !!lastCapture && daysAgo(lastCapture) <= 7;
        const captureState = tracking ? item('Auto capture', 'Tracking', 'good')
            : captureSetUp ? item('Auto capture', lastCapture ? 'Set up, gone quiet' : 'Set up, nothing captured yet', 'warn')
                : item('Auto capture', 'Never set up', 'bad');
        const check = new Map<string, Row>();
        for (const b of checks.filter((x) => x.organization_id === org && mine(x, 'user_id')).sort((a, b) => String(a.observed_at).localeCompare(String(b.observed_at)))) check.set(b.provider, b);

        // ── Transactions ──
        const orgEntries = byOrg.get(org) ?? [];
        const own = c.isBusiness ? orgEntries.filter((e) => e.created_by === uid) : orgEntries;
        const recent = own.filter((e) => lusakaDay(e.created_at) >= since(30));
        const classified = (l: Row[]) => l.filter((e) => !suspenseEntries.has(e.id)).length;
        const txns = c.txnTotal.get(org) ?? 0, stuck = c.suspenseIds.get(org)?.size ?? 0;
        const extracted = [...captures, ...c.tcaps.filter((x) => x.organization_id === org && mine(x, 'created_by') && x.status !== 'MERGED' && x.intent !== 'NOT_TRANSACTION')];
        const booked = extracted.filter((x) => x.cashbook_entry_id);
        const stuckMine = own.length - classified(own);

        // ── Sources ──
        const gmail = gmails.filter((x) => x.organization_id === org && mine(x, 'connected_by'));
        const social = socials.filter((x) => x.organization_id === org && mine(x, 'connected_by'));
        const sources = [
            ...[...new Set(live.map((d) => `${d.label || d.platform || 'Phone'} capture`))],
            ...gmail.map((x) => `Gmail${x.status === 'ACTIVE' ? '' : ' (broken)'}`),
            ...social.map((x) => `${x.platform[0]}${x.platform.slice(1).toLowerCase()}${x.status === 'ACTIVE' ? '' : ' (broken)'}`),
        ];
        const brokenSource = [...gmail, ...social].some((x) => x.status !== 'ACTIVE');
        const notifications = push.filter((p) => p.user_id === uid);

        // ── Onboarding ──
        const ob = onboarding.get(org);
        const answered = Object.entries(ob?.steps ?? {}) as [string, any][];
        const skipped = answered.filter(([, s]) => s?.state === 'skipped').map(([k]) => stepName(k));
        const lastStep = [...answered].sort((a, b) => String(b[1]?.at).localeCompare(String(a[1]?.at)))[0]?.[0];
        const onboarded = !ob || ob.status === 'COMPLETED';
        const nextStep = ob && ob.flow !== 'LEGACY' ? stepKeys.find((k) => !ob.steps?.[k]) : undefined;

        // ── Savings & investing ──
        const pots = goals.filter((g) => g.organization_id === org && g.status === 'ACTIVE' && mine(g, 'created_by'));
        const memberships = groups.filter((g) => g.user_id === uid);
        const deposits = contributions.filter((x) => x.user_id === uid);
        const saved = pots.reduce((n, g) => n + Math.max(0, balances.get(g.id) ?? 0), 0);
        const hasSavings = pots.length > 0 || memberships.length > 0;
        const failedDeposits = deposits.filter((x) => x.status === 'FAILED').length;
        const inv = investments.filter((i) => i.investor_organization_id === org && mine(i, 'created_by'));
        const apps = investorAccounts.filter((a) => a.investor_organization_id === org && mine(a, 'user_id'));
        const invested = inv.filter((i) => i.status === 'CONFIRMED').reduce((n, i) => n + Number(i.amount_received ?? i.amount_paid ?? 0), 0);
        const triedInvesting = inv.length > 0 || apps.length > 0 || kyc.some((k) => k.user_id === uid);
        const bills = scheduled.filter((x) => x.organization_id === org && mine(x, 'created_by') && x.status !== 'CANCELLED').length;
        const budgetCount = budgets.filter((x) => x.organization_id === org && mine(x, 'created_by')).length;

        // ── Features & money flows ──
        const feats = [...(c.userFeat.get(key) ?? [])].sort((a, b) => b[1] - a[1]);
        const flows = new Map<string, { started: number; completed: number; failed: number }>();
        const failures = new Map<string, number>();
        for (const [who, o, d, flow, event, failure, , count] of c.flowRows) {
            if (who !== uid || o !== org || d < since(30)) continue;
            const f = flows.get(flow) ?? flows.set(flow, { started: 0, completed: 0, failed: 0 }).get(flow)!;
            const kind = String(event).replace('money_flow_', '') as 'started' | 'completed' | 'failed';
            if (kind in f) f[kind] += Number(count) || 0;
            if (kind === 'failed') failures.set(`${flow}: ${failure || 'unknown'}`, (failures.get(`${flow}: ${failure || 'unknown'}`) ?? 0) + (Number(count) || 0));
        }
        const failedFlows = [...flows.values()].reduce((n, f) => n + f.failed, 0);

        // ── What is holding them back, most urgent first, each with what to say ──
        const blockers: { short: string; action: string }[] = [];
        const block = (short: string, action: string) => blockers.push({ short, action });
        if (!onboarded) block('Onboarding not finished', `Send them back to ${nextStep ? `the “${stepName(nextStep)}” step` : 'finish setting up'}.`);
        if (failedFlows) block(`${failedFlows} failed payment${failedFlows > 1 ? 's' : ''}`, 'Contact them about the failed payment and help them retry.');
        if (brokenSource) block('A connected source stopped working', 'Ask them to reconnect it.');
        if (status.tone === 'bad' && !inactiveAccount) block(last ? `Not seen for ${daysAgo(last)} days` : 'Never seen in the app', 'Send a personal message with one thing to come back for.');
        else if (status.tone === 'warn') block(`Not seen for ${daysAgo(last!)} days`, 'Remind them of what is waiting for them.');
        if (captureSetUp && !tracking) block(lastCapture ? `Capture quiet for ${daysAgo(lastCapture)} days` : 'Capture has caught nothing yet', 'Ask them to open the app and check capture permissions.');
        if (stuckMine > 0 && classified(own) < own.length * 0.8) block(`${stuckMine} transactions unclassified`, `Ask them to classify their ${stuckMine} waiting transactions.`);
        if (!captureSetUp) block('Auto capture never set up', 'Invite them to turn on message capture, with the setup guide.');
        if (failedDeposits && !saved) block('Savings deposit failed', 'Help them complete a first savings deposit.');
        else if (hasSavings && !saved && !deposits.some((x) => x.status === 'CONFIRMED')) block('Savings set up, never funded', 'Suggest a small first deposit towards their goal.');
        if (triedInvesting && !invested) block('Investment started, not completed', 'Follow up on their unfinished investment.');
        const friendsHeld = friendCount.get(uid) ?? 0;
        if (!c.isBusiness && !friendsHeld) block('No friends connected', 'Ask them to invite a friend, so they can see each other on the leaderboard.');
        if (!notifications.length) block('No notifications', 'Reach them by email or WhatsApp; push will not arrive.');

        const signals = [
            { label: 'Finished onboarding', ok: onboarded },
            { label: 'Used the app this week', ok: in7 > 0 },
            { label: 'Came back 3 of the last 4 weeks', ok: weeks.filter(Boolean).length >= 3 },
            { label: 'Auto capture tracking', ok: tracking },
            { label: '80%+ classified', ok: own.length > 0 && classified(own) >= own.length * 0.8 },
            { label: 'Saving, investing, budgeting or bills', ok: saved > 0 || invested > 0 || bills > 0 || budgetCount > 0 },
            ...(c.isBusiness ? [] : [{ label: 'Friends connected', ok: friendsHeld > 0 }]),
        ];
        const score = signals.filter((s) => s.ok).length;

        const profile: Profile = {
            signals,
            blockers: blockers.map((b) => b.short),
            nudge: blockers[0]?.action ?? 'Nothing is blocking them. Thank them, or ask for feedback.',
            contact: [user.email, phoneOf.get(uid), c.isBusiness ? `${role || 'member'} at ${orgName}` : null].filter(Boolean).join(' · '),
            groups: [
                {
                    title: 'Auto capture',
                    items: [
                        captureState,
                        item('Last message received', ago(lastCapture)),
                        item('Transactions captured (all time)', captures.length),
                        item('Captured in the last 7 days', captures.filter((x) => daysAgo(x.created_at) < 7).length),
                        item('Phones connected', live.map((d) => d.last_seen_at ? `${d.label || d.platform}, seen ${ago(d.last_seen_at)}` : `${d.label || d.platform}`).join('; ') || (devicesMine.length ? 'disconnected' : 'none')),
                        ...[...check.values()].map((b) => Math.abs(Number(b.difference ?? 0)) < 1
                            ? item(`${b.provider} balance`, `matches the books (${shortDay(b.observed_at)})`, 'good')
                            : item(`${b.provider} balance`, `${money(Math.abs(Number(b.difference)))} out from the books (${shortDay(b.observed_at)})`, 'warn')),
                    ],
                },
                {
                    title: c.isBusiness ? 'Transactions they recorded' : 'Transactions tracked',
                    items: [
                        item('Recorded', own.length),
                        item('Recorded in the last 30 days', recent.length),
                        item('Classified', share(classified(own), own.length), own.length ? (classified(own) >= own.length * 0.8 ? 'good' : 'warn') : undefined),
                        item('Classified, last 30 days', share(classified(recent), recent.length)),
                        item('Stuck in Suspense', stuckMine, stuckMine ? 'warn' : 'good'),
                        item('Came from automatic extraction', share(booked.length, own.length)),
                        item('Extracted, waiting for review', extracted.filter((x) => ['NEW', 'NEEDS_REVIEW', 'PENDING'].includes(x.status)).length),
                        ...(c.isBusiness ? [item('Whole company: classified', share(txns - stuck, txns))] : []),
                    ],
                },
                {
                    title: 'Coming back',
                    items: [
                        item('Joined', `${shortDay(user.created_at)} (${ago(user.created_at)})`),
                        item('First seen', shortDay(first)),
                        item('Last seen', ago(last), status.tone),
                        item('Days used, last 7', `${in7} of 7`),
                        item('Days used, last 30', `${in30} of 30`),
                        item('Weeks used, last 4', `${weeks.filter(Boolean).length} of 4`),
                        item('App opens, last 30 days', opens),
                        item('Uses', [...(c.userPlat.get(key) ?? [])].filter((p) => p !== 'n/a' && p !== 'api').sort().join(', ') || '—'),
                        ...(c.isBusiness ? [] : [item('Friends connected', friendsHeld, friendsHeld ? 'good' : 'warn')]),
                        item('Notifications', notifications.length ? `on (${[...new Set(notifications.map((p) => p.platform))].join(', ')})` : 'off', notifications.length ? 'good' : 'warn'),
                    ],
                },
                {
                    title: c.isBusiness ? 'Company onboarding' : 'Onboarding',
                    items: !ob ? [item('Record', 'joined before it was tracked')] : ob.flow === 'LEGACY'
                        ? [item('Flow', 'Old setup wizard'), item('Status', onboarded ? 'Finished' : 'Not finished', onboarded ? 'good' : 'bad'), item('Started', shortDay(ob.created_at))]
                        : [
                            item('Status', onboarded ? 'Finished' : 'Not finished', onboarded ? 'good' : 'bad'),
                            item('Steps done', `${answered.length - skipped.length} of ${stepKeys.length}`),
                            item('Skipped', skipped.join(', ') || 'none'),
                            item('Last step', lastStep ? stepName(lastStep) : '—'),
                            item('Next step', onboarded || !nextStep ? '—' : stepName(nextStep)),
                            item('Started', shortDay(ob.created_at)),
                            item('Last activity', ago(ob.updated_at)),
                        ],
                },
                {
                    title: 'Data sources',
                    items: [
                        item('Connected', sources.join(', ') || 'none', sources.length ? (brokenSource ? 'warn' : 'good') : 'bad'),
                        ...gmail.map((x) => item('Gmail last synced', ago(x.last_synced_at))),
                        ...social.map((x) => item(`Last ${String(x.platform).toLowerCase()} message`, ago(x.last_message_at))),
                    ],
                },
                {
                    title: 'Savings, investing and planning',
                    items: [
                        item('Savings', !hasSavings ? 'no savings account' : saved > 0 ? `${money(saved)} saved` : 'set up, nothing in it', !hasSavings ? 'muted' : saved > 0 ? 'good' : 'warn'),
                        item('Savings goals', pots.map((g) => `${g.name} (${money(balances.get(g.id) ?? 0)})`).join(', ') || '—'),
                        item('Deposits', `${deposits.filter((x) => x.status === 'CONFIRMED').length} succeeded, ${failedDeposits} failed`),
                        item('Investing', invested > 0 ? `${money(invested)} invested` : apps.length ? `application ${String(apps[0].status).toLowerCase().replace(/_/g, ' ')}` : triedInvesting ? 'started, not completed' : 'not tried', invested > 0 ? 'good' : triedInvesting ? 'warn' : 'muted'),
                        item('Failed investment payments', inv.filter((i) => i.status === 'FAILED').length),
                        item('Scheduled bills', bills),
                        item('Budgets', budgetCount),
                    ],
                },
                {
                    title: 'Money flows (30 days)',
                    items: flows.size
                        ? [
                            ...[...flows].map(([f, v]) => item(f.replace(/_/g, ' '), `${v.started} started, ${v.completed} completed, ${v.failed} failed`, v.failed ? 'warn' : undefined)),
                            ...[...failures].map(([f, n]) => item('Failure', `${f.replace(/_/g, ' ')} ×${n}`, 'bad')),
                        ]
                        : [item('Activity', 'none')],
                },
            ],
            features: feats.map(([f, n]) => ({ label: c.featureName(f), value: n })),
        };

        return {
            sort: last ?? '',
            flags: { tracking, captureSetUp, onboarded, classified: signals[4].ok, friends: friendsHeld > 0 },
            profile,
            row: [
                { text: name, sub: c.isBusiness ? orgName : user.email || '' }, status, `${score} of ${signals.length}`, blockers[0]?.short ?? '—', last ? shortDay(last) : '—',
                { strip: c.days14.map((d) => (c.userDays.get(key)?.has(d) ? '#' : '.')).join('') }, feats.reduce((n, [, v]) => n + v, 0),
            ],
        };
    });

    rows.sort((a, b) => b.sort.localeCompare(a.sort) || String((a.row[0] as any).text).localeCompare(String((b.row[0] as any).text)));
    const count = (flag: string) => rows.filter((r) => r.flags[flag]).length;
    return {
        id: 'people', title: 'People', empty: 'Nobody registered yet.',
        note: `Click a person to see their profile. Success is how many of ${c.isBusiness ? 'six' : 'seven'} signals they meet. App activity is tracked from mid-November 2026, over the last 90 days.${c.isBusiness ? ' Someone in two companies appears once for each.' : ''}`,
        kpis: [
            pct('auto capture tracking', count('tracking'), rows.length, 'people'),
            pct('capture never set up', rows.length - count('captureSetUp'), rows.length, 'people'),
            pct('finished onboarding', count('onboarded'), rows.length, 'people'),
            pct('80%+ classified', count('classified'), rows.length, 'people'),
            ...(c.isBusiness ? [] : [pct('have a friend connected', count('friends'), rows.length, 'people')]),
        ],
        columns: ['Person', 'Status', 'Success', 'Main thing holding them back', 'Last seen', 'Last 14 days', 'Actions (30d)'],
        rows: rows.map((r) => r.row),
        profiles: rows.map((r) => r.profile),
    };
}
