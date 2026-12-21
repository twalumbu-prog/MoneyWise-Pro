import { supabase } from '../lib/supabase';
import { emailService } from '../services/email.service';
import { refreshStale } from '../services/imports.service';
import { pullLonghorn } from '../services/fundFeeds.service';
import { feeHealDue } from '../services/lencoBlock';
import { healMissingPlatformFeesWithinBudget, runDailyBalanceCheck, checkUnlinkedLencoAccounts, RECON_TOLERANCE } from '../services/reconciliation.service';
import { trackingHealth, assessTrackingHealth } from '../services/posthogQuery.service';
import { autoCompleteRequisition, sendAutoCategorizationReminder } from './requisition.controller';
import { drainCaptureJobs } from '../services/capture/capture.worker';
import { sendCaptureDigests } from '../services/capture/capture.digest';
import { sendMomoConfirmDigests } from '../services/momoCapture/confirmDigest';
import { sendWeeklyProgress, sendDailyProgress } from '../services/progressPush.service';
import { runNudgeEmails } from '../services/nudgeEmail.service';
import { sendInflowDigests } from '../services/inflowDigest.service';
import { runPartnerSavingsNudges } from '../services/couple.service';
import { runCategorizationSweep } from '../services/categorizationSweep.service';
import { runStreakReminders } from '../services/engagement.service';
import { runFriendStreakUpdates, runLeagueRollover } from '../services/leaderboard.service';
import { checkMetaTokens, purgeOldEvidence } from '../services/capture/capture.maintenance';

/**
 * Handlers for the internal scheduler (public.internal_cron_call -> these routes). All secret-gated with
 * LENCO_SYNC_SECRET like the other cron entry points. Heartbeats are recorded by middleware/cronHeartbeat.
 */

const isCronCall = (req: any): boolean => {
    const secret = process.env.LENCO_SYNC_SECRET;
    return !!secret && req.headers['authorization'] === `Bearer ${secret}`;
};

/** Run an Express-style handler in-process and capture what it would have replied. */
async function invokeHandler(handler: (req: any, res: any) => any, req: any): Promise<{ status: number; body: any }> {
    const out = { status: 200, body: undefined as any };
    const res: any = {
        status(code: number) { out.status = code; return res; },
        json(body: any) { out.body = body; return res; },
    };
    await handler(req, res);
    return out;
}

/** Renews an organisation's QuickBooks access token if it has lapsed, so maintenance scripts that hold no
 *  production QuickBooks keys can use it. Replies with the expiry only, never a token. */
export const qbTokenRenew = async (req: any, res: any) => {
    if (!isCronCall(req)) return res.status(401).json({ error: 'Unauthorized' });
    const organizationId = req.body?.organizationId;
    if (typeof organizationId !== 'string' || !organizationId) return res.status(400).json({ error: 'organizationId is required' });
    try {
        const { QuickBooksService } = await import('../services/quickbooks.service');
        await QuickBooksService.getValidToken(organizationId);
        const { data } = await supabase.from('integrations').select('token_expires_at').eq('provider', 'QUICKBOOKS').eq('organization_id', organizationId).single();
        res.json({ ok: true, expiresAt: data?.token_expires_at ?? null });
    } catch (e: any) { console.error('[Cron] qb token renew failed:', e); res.status(500).json({ error: e?.message ?? 'qb token renew failed' }); }
};

/** Reads the MTN callbacks the Supabase function stored and re-checks open MoMo payouts with MTN. Called every minute. */
export const mtnPayoutsCron = async (req: any, res: any) => {
    if (!isCronCall(req)) return res.status(401).json({ error: 'Unauthorized' });
    try {
        const { processCallbacks, refreshOpenPayouts } = await import('../services/mtnPayout.service');
        res.json({ ok: true, ...(await processCallbacks()), ...(await refreshOpenPayouts()) });
    } catch (e: any) { console.error('[Cron] mtn payouts failed:', e); res.status(500).json({ error: e?.message ?? 'mtn payouts failed' }); }
};

/** Reads the fund prices Longhorn publishes. Called a few times a day; the API also does it itself while it is running. */
export const fundFeeds = async (req: any, res: any) => {
    if (!isCronCall(req)) return res.status(401).json({ error: 'Unauthorized' });
    try { res.json({ ok: true, ...(await pullLonghorn()) }); }
    catch (e: any) { console.error('[Cron] fund feeds failed:', e); res.status(500).json({ error: e?.message ?? 'fund feeds failed' }); }
};

/** Keeps imported products current: re-checks stale items and runs the saved keyword feeds. Called every 30 minutes. */
export const importRefresh = async (req: any, res: any) => {
    if (!isCronCall(req)) return res.status(401).json({ error: 'Unauthorized' });
    try { res.json({ ok: true, ...(await refreshStale({ budgetMs: 33_000, hydrate: 14, refresh: 3, searches: 2 })) }); }
    catch (e: any) { console.error('[Cron] import refresh failed:', e); res.status(500).json({ error: e?.message ?? 'import refresh failed' }); }
};

// Hourly reminder (12h) + auto-categorise (24h) sweep. Port of the retired auto-complete-requisitions edge
// function. After an outage the 24h set can be large and each completion runs an AI review, so we cap how
// many are completed per run and stop at a time budget; the rest roll into the next hourly run.
const AUTO_COMPLETE_PER_RUN = 5;
const SWEEP_BUDGET_MS = 38_000;

export const autoCompleteSweep = async (req: any, res: any) => {
    if (!isCronCall(req)) return res.status(401).json({ error: 'Unauthorized' });

    const deadline = Date.now() + SWEEP_BUDGET_MS;
    const secretHeader = { authorization: req.headers['authorization'] };
    const now = new Date();
    const h12ago = new Date(now.getTime() - 12 * 3600_000).toISOString();
    const h24ago = new Date(now.getTime() - 24 * 3600_000).toISOString();
    const results = { reminders_sent: 0, auto_completed: 0, deferred: 0, errors: [] as string[] };

    try {
        // 1. 12h+: one reminder email per org, then mark so it isn't re-sent next hour.
        const { data: reminderCandidates, error: remErr } = await supabase
            .from('requisitions')
            .select('id, organization_id')
            .in('status', ['DISBURSED', 'RECEIVED'])
            .eq('is_auto_categorized', false)
            .is('auto_reminder_sent_at', null)
            .lt('updated_at', h12ago);
        if (remErr) throw new Error(`reminder query: ${remErr.message}`);

        const byOrg = new Map<string, string[]>();
        for (const r of reminderCandidates || []) {
            byOrg.set(r.organization_id, [...(byOrg.get(r.organization_id) || []), r.id]);
        }
        for (const [orgId, ids] of byOrg) {
            if (Date.now() > deadline) break;
            try {
                const r = await invokeHandler(sendAutoCategorizationReminder, {
                    headers: secretHeader, body: { organization_id: orgId, requisition_ids: ids },
                });
                if (r.status >= 400) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)}`);
                await supabase.from('requisitions').update({ auto_reminder_sent_at: now.toISOString() }).in('id', ids);
                results.reminders_sent += ids.length;
            } catch (e: any) {
                results.errors.push(`reminder org ${orgId}: ${e.message}`);
            }
        }

        // 2. 24h+: auto-complete, oldest first, capped.
        const { data: completeCandidates, error: compErr } = await supabase
            .from('requisitions')
            .select('id')
            .in('status', ['DISBURSED', 'RECEIVED'])
            .eq('is_auto_categorized', false)
            .lt('updated_at', h24ago)
            .order('updated_at', { ascending: true });
        if (compErr) throw new Error(`complete query: ${compErr.message}`);

        for (const c of completeCandidates || []) {
            if (results.auto_completed >= AUTO_COMPLETE_PER_RUN || Date.now() > deadline) { results.deferred++; continue; }
            try {
                const r = await invokeHandler(autoCompleteRequisition, { headers: secretHeader, params: { id: c.id }, body: {} });
                if (r.status >= 400) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)}`);
                results.auto_completed++;
            } catch (e: any) {
                results.errors.push(`auto-complete ${c.id}: ${e.message}`);
            }
        }

        return res.json({ success: true, ...results });
    } catch (e: any) {
        console.error('[Cron] auto-sweep failed:', e.message);
        return res.status(500).json({ error: e.message, ...results });
    }
};

// Platform-fee healing across all orgs (the old edge function sent the service-role key to a session-only
// admin route, so this never actually ran).
export const healFeesCron = async (req: any, res: any) => {
    if (!isCronCall(req)) return res.status(401).json({ error: 'Unauthorized' });
    try {
        if (!(await feeHealDue())) return res.json({ skipped: true, orgsChecked: 0 });
        const { results, orgsChecked, orgsTotal } = await healMissingPlatformFeesWithinBudget(35_000);
        const totalPosted = results.reduce((s, r) => s + r.totalPosted, 0);
        return res.json({ orgsChecked, orgsTotal, orgsWithHealing: results.length, totalPosted: Math.round(totalPosted * 100) / 100 });
    } catch (e: any) {
        console.error('[Cron] heal-fees failed:', e.message);
        return res.status(500).json({ error: e.message });
    }
};

export const fetchCronHealth = async () => {
    const { data, error } = await supabase.rpc('cron_health');
    if (error) throw new Error(error.message);
    return data || [];
};

// Emails super-admins when a job newly goes stale. The alerted set is kept in app_settings so a job that
// stays down alerts once, and alerts again if it recovers and fails later.
export const cronWatchdog = async (req: any, res: any) => {
    if (!isCronCall(req)) return res.status(401).json({ error: 'Unauthorized' });
    try {
        const health: any[] = await fetchCronHealth();
        const stale = health.filter(h => h.stale).map(h => h.job as string);

        const { data: prev } = await supabase.from('app_settings').select('value').eq('key', 'cron_watchdog_alerted').maybeSingle();
        const alerted: string[] = Array.isArray(prev?.value?.jobs) ? prev!.value.jobs : [];
        const fresh = stale.filter(j => !alerted.includes(j));

        if (fresh.length > 0) {
            const to = String(process.env.SUPER_ADMIN_EMAILS || '').split(',').map(s => s.trim()).filter(Boolean);
            if (to.length > 0) {
                const rows = health.filter(h => fresh.includes(h.job)).map(h =>
                    `<tr><td>${h.job}</td><td>${h.last_success_at || 'never'}</td><td>${h.last_status ?? '-'}</td></tr>`).join('');
                await emailService.sendEmail({
                    to,
                    subject: `MoneyWise scheduler: ${fresh.length} job(s) not running`,
                    html: `<p>These scheduled jobs have not succeeded within their expected interval:</p>
                           <table border="1" cellpadding="6" style="border-collapse:collapse"><tr><th>Job</th><th>Last success</th><th>Last HTTP</th></tr>${rows}</table>
                           <p>See the cron health view in the admin dashboard (GET /admin/cron-health).</p>`,
                }).catch((e: any) => console.error('[Cron] watchdog email failed:', e?.message));
            }
        }

        if (stale.slice().sort().join() !== alerted.slice().sort().join()) {
            await supabase.from('app_settings').upsert(
                { key: 'cron_watchdog_alerted', value: { jobs: stale, at: new Date().toISOString() }, description: 'Scheduler jobs the watchdog has already alerted on', updated_at: new Date().toISOString() },
                { onConflict: 'key' }
            );
        }
        return res.json({ stale, newlyAlerted: fresh });
    } catch (e: any) {
        console.error('[Cron] watchdog failed:', e.message);
        return res.status(500).json({ error: e.message });
    }
};

// GET /admin/cron-health (super-admin session)
export const getCronHealth = async (_req: any, res: any) => {
    try {
        return res.json({ jobs: await fetchCronHealth() });
    } catch (e: any) {
        return res.status(500).json({ error: 'Failed to load scheduler health', details: e.message });
    }
};

// Transaction capture worker (Meta messages, uploaded receipts, re-matching). Logic lives in capture.worker.
const CAPTURE_WORKER_BUDGET_MS = 15_000;

export const captureWorker = async (req: any, res: any) => {
    if (!isCronCall(req)) return res.status(401).json({ error: 'Unauthorized' });
    try {
        const r = await drainCaptureJobs(CAPTURE_WORKER_BUDGET_MS);
        return res.json({ success: true, budget_ms: CAPTURE_WORKER_BUDGET_MS, ...r });
    } catch (e: any) {
        console.error('[CaptureWorker] Worker execution failed:', e?.message);
        return res.status(500).json({ success: false, error: e?.message });
    }
};

export const captureDigest = async (req: any, res: any) => {
    if (!isCronCall(req)) return res.status(401).json({ error: 'Unauthorized' });
    try {
        return res.json({ success: true, ...(await sendCaptureDigests(45_000)) });
    } catch (e: any) {
        console.error('[CaptureDigest] failed:', e?.message);
        return res.status(500).json({ success: false, error: e?.message });
    }
};

const cronTask = (label: string, run: () => Promise<Record<string, any>>) => async (req: any, res: any) => {
    if (!isCronCall(req)) return res.status(401).json({ error: 'Unauthorized' });
    try {
        return res.json({ success: true, ...(await run()) });
    } catch (e: any) {
        console.error(`[${label}] failed:`, e?.message);
        return res.status(500).json({ success: false, error: e?.message });
    }
};

export const metaTokenHealth = cronTask('MetaTokenHealth', checkMetaTokens);
export const captureRetention = cronTask('CaptureRetention', () => purgeOldEvidence(45_000));
// POST /cron/momo-confirm-digest — evening "N transactions to confirm" push for captured mobile money transactions.
export const momoConfirmDigest = cronTask('MomoConfirmDigest', () => sendMomoConfirmDigests(45_000));
export const progressWeekly = cronTask('ProgressWeekly', () => sendWeeklyProgress(45_000));
export const progressDaily = cronTask('ProgressDaily', () => sendDailyProgress(45_000));
// POST /cron/inflow-digest — 19:00 Lusaka: one email summarising the day's deposits for people who were over the daily email cap.
export const inflowDigest = cronTask('InflowDigest', async () => { const r = await sendInflowDigests({ budgetMs: 45_000 }); return { orgs: r.orgs, sent: r.sent, skipped: r.skipped, errors: r.errors }; });
// POST /cron/categorization-sweep — nightly: re-checks catch-all and uncategorised entries in personal workspaces and moves the confident ones.
export const categorizationSweep = cronTask('CategorizationSweep', async () => { const r = await runCategorizationSweep({ budgetMs: 45_000 }); return { orgs: r.orgs, looked: r.looked, moved: r.moved, suggested: r.suggested, errors: r.errors }; });
// POST /cron/streak-reminder — 18:00 Lusaka: a gentle nudge to keep a streak of 2+ days going.
export const streakReminder = cronTask('StreakReminder', async () => { const r = await runStreakReminders(45_000); return { checked: r.checked, sent: r.sent, errors: r.errors }; });
// POST /cron/friend-streaks — 12:00 Lusaka: at most one update a week about a person's friends' streaks.
export const friendStreaks = cronTask('FriendStreaks', async () => { const r = await runFriendStreakUpdates(45_000); return { checked: r.checked, sent: r.sent, errors: r.errors }; });
// POST /cron/league-rollover — Monday 00:05 Lusaka: last week's places move people up or down a league.
export const leagueRollover = cronTask('LeagueRollover', async () => { const r = await runLeagueRollover(45_000); return { checked: r.checked, up: r.up, down: r.down, errors: r.errors }; });
export const partnerNudges = cronTask('PartnerNudges', async () => { const r = await runPartnerSavingsNudges(45_000); return { checked: r.checked, sent: r.sent, errors: r.errors }; });
// POST /cron/nudge-emails — 07:00 Lusaka: personal nudge emails (bills due, setup steps, Sunday progress, Friday team recap).
export const nudgeEmails = cronTask('NudgeEmails', async () => {
    const r = await runNudgeEmails({ budgetMs: 45_000 });
    return { people: r.people, sent: r.sent, skipped: r.skipped, errors: r.errors };
});

// POST /cron/daily-recon — every morning: MoneyWise wallet totals vs live Lenco balance for every linked org.
// Stores the snapshot (app_settings.daily_recon_last, with the previous run kept for trend) and emails super-admins
// a single digest: all-clear, or exactly which organisations differ and by how much.
const kw = (v: number | null) => v === null ? '—' : `K${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const dailyReconCron = async (req: any, res: any) => {
    if (!isCronCall(req)) return res.status(401).json({ error: 'Unauthorized' });
    try {
        const { rows, checked, skipped } = await runDailyBalanceCheck();
        const diffs = rows.filter(r => r.flag === 'DIFFERENCE');
        const errors = rows.filter(r => r.flag === 'ERROR');
        const orphans = await checkUnlinkedLencoAccounts().catch(() => [] as any[]);
        const ranAt = new Date().toISOString();

        const { data: prev } = await supabase.from('app_settings').select('value').eq('key', 'daily_recon_last').maybeSingle();
        const prevDiff: Record<string, number> = {};
        for (const r of (prev?.value?.rows || [])) if (r.flag === 'DIFFERENCE' && r.difference !== null) prevDiff[r.orgId] = r.difference;

        await supabase.from('app_settings').upsert({
            key: 'daily_recon_last',
            value: { ranAt, checked, skipped, differences: diffs.length, errors: errors.length, rows: rows.filter(r => r.flag !== 'BALANCED') , balanced: rows.filter(r => r.flag === 'BALANCED').length, previous: prev?.value ? { ranAt: prev.value.ranAt, differences: prev.value.differences } : null },
            description: 'Latest daily MoneyWise-vs-Lenco balance reconciliation',
            updated_at: ranAt,
        }, { onConflict: 'key' });

        const to = String(process.env.SUPER_ADMIN_EMAILS || '').split(',').map(s => s.trim()).filter(Boolean);
        const clean = diffs.length === 0 && errors.length === 0 && orphans.length === 0;
        if (to.length > 0) {
            const trend = (r: any) => {
                const p = prevDiff[r.orgId];
                if (p === undefined) return '<b>NEW</b>';
                const d = Math.abs(r.difference) - Math.abs(p);
                return Math.abs(d) < 0.01 ? 'unchanged' : d > 0 ? `worse (+${kw(d)})` : `better (${kw(d)})`;
            };
            const diffRows = diffs.map(r => `<tr><td>${r.name}</td><td align="right">${kw(r.moneywise)}</td><td align="right">${kw(r.lenco)}</td><td align="right"><b>${kw(r.difference)}</b></td><td align="right">${kw(r.lencoHold)}</td><td align="right">${kw(r.unexplained)}</td><td>${trend(r)}</td><td>${r.note || ''}</td></tr>`).join('');
            const errRows = errors.map(r => `<li>${r.name}: ${r.note}</li>`).join('');
            await emailService.sendEmail({
                to,
                subject: clean
                    ? `✅ MoneyWise vs Lenco: all ${checked} wallets balanced`
                    : `⚠️ MoneyWise vs Lenco: ${diffs.length} difference(s)${orphans.length ? `, ${orphans.length} orphan account(s)` : ''}${errors.length ? `, ${errors.length} check error(s)` : ''}`,
                html: `<p>Daily reconciliation of MoneyWise wallet totals against live Lenco balances (${checked} organisations checked${skipped ? `, ${skipped} not reached in time` : ''}). Tolerance K${RECON_TOLERANCE.toFixed(2)}.</p>`
                    + (clean ? '<p><b>No differences.</b></p>' : '')
                    + (diffs.length ? `<table border="1" cellpadding="6" style="border-collapse:collapse"><tr><th>Organisation</th><th>MoneyWise</th><th>Lenco</th><th>Difference</th><th>Lenco hold</th><th>After hold</th><th>vs yesterday</th><th>Note</th></tr>${diffRows}</table>` : '')
                    + (orphans.length ? `<p><b>Money in Lenco accounts no organisation owns:</b></p><ul>${orphans.map((o: any) => `<li>${o.name} (till ${o.till}) holds ${kw(o.balance)}</li>`).join('')}</ul>` : '')
                    + (errors.length ? `<p>Could not check:</p><ul>${errRows}</ul>` : '')
                    + '<p>Investigate in the admin dashboard → Reconciliation.</p>',
            }).catch((e: any) => console.error('[Cron] daily-recon email failed:', e?.message));
        }
        return res.json({ checked, skipped, differences: diffs.map(d => ({ name: d.name, difference: d.difference, unexplained: d.unexplained })), errors: errors.length, emailed: to.length > 0 });
    } catch (e: any) {
        console.error('[Cron] daily-recon failed:', e.message);
        return res.status(500).json({ error: e.message });
    }
};

/**
 * Daily check that the usage / session / money-flow analytics are still arriving in PostHog (iOS, Android, web, API).
 * Emails super-admins only when something is wrong; the snapshot always lands in app_settings.tracking_health_last.
 */
export const trackingHealthCron = async (req: any, res: any) => {
    if (!isCronCall(req)) return res.status(401).json({ error: 'Unauthorized' });
    try {
        const health = await trackingHealth();
        const problems = assessTrackingHealth(health);
        const ranAt = new Date().toISOString();
        await supabase.from('app_settings').upsert({
            key: 'tracking_health_last',
            value: { ranAt, problems, rows: health.rows },
            description: 'Latest daily PostHog tracking-health check',
            updated_at: ranAt,
        }, { onConflict: 'key' });

        const to = String(process.env.SUPER_ADMIN_EMAILS || '').split(',').map(s => s.trim()).filter(Boolean);
        const broken = problems.filter(p => p.severity === 'broken');
        if (to.length > 0 && problems.length > 0) {
            await emailService.sendEmail({
                to,
                subject: `${broken.length ? '⚠️' : 'ℹ️'} Tracking check: ${broken.length} broken, ${problems.length - broken.length} to watch`,
                html: `<p>Daily check of the PostHog analytics (iOS, Android, web, API).</p><ul>${problems.map(p => `<li><b>${p.severity === 'broken' ? 'BROKEN' : 'Watch'}</b>: ${p.message}</li>`).join('')}</ul>`,
            }).catch((e: any) => console.error('[Cron] tracking-health email failed:', e?.message));
        }
        return res.json({ ok: true, problems, emailed: to.length > 0 && problems.length > 0 });
    } catch (e: any) {
        console.error('[Cron] tracking-health failed:', e.message);
        return res.status(500).json({ error: e.message });
    }
};

/** Daily customer-success snapshot of every business workspace, sent to PostHog. Safe to call repeatedly: each is sent once a day. */
export const businessHealthCron = async (req: any, res: any) => {
    if (!isCronCall(req)) return res.status(401).json({ error: 'Unauthorized' });
    try {
        const { runBusinessHealth } = await import('../services/businessHealth.service');
        return res.json(await runBusinessHealth());
    } catch (e: any) {
        console.error('[Cron] business-health failed:', e.message);
        return res.status(500).json({ error: e.message });
    }
};
