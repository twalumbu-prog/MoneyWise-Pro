import { Response } from 'express';
import { supabase } from '../lib/supabase';
import { captureEvent } from '../utils/analytics';
import { parseBusinessSteps } from '../services/businessOnboarding/steps';
import {
    automationScore, businessFindings, checkActivation, checklistFacts, connectedPageProfile, recordMilestone,
} from '../services/businessOnboarding/activation';
import { importRecords, undoImport, ImportError } from '../services/businessOnboarding/recordsImport';
import { firstLook } from '../services/businessOnboarding/firstLook';
import { ensureChartOfAccounts } from '../services/businessOnboarding/ensureChart';
import { classifyPreview, confirmCategories } from '../services/businessOnboarding/classifyPreview';

/**
 * Business onboarding v2 — the parts after the questions: Facebook pre-fill, "here's what we found", record imports,
 * the approval rule, the finish summary and the dashboard's Getting Started card.
 */

const orgOf = (req: any, res: Response, adminOnly = true): string | null => {
    const orgId = req.user?.organization_id;
    if (!orgId) { res.status(400).json({ error: 'Organization context missing' }); return null; }
    if (adminOnly && req.user.role !== 'ADMIN') { res.status(403).json({ error: 'Only administrators can do this' }); return null; }
    return orgId;
};

const fail = (res: Response, e: any, what: string) => {
    if (e instanceof ImportError) return res.status(e.status).json({ error: e.message });
    console.error(`[BusinessActivation] ${what}:`, e?.message ?? e);
    return res.status(500).json({ error: `Could not ${what}. Please try again.` });
};

/** GET /onboarding/business/page-profile — the connected Facebook Page's details, to pre-fill the profile step. */
export const getPageProfile = async (req: any, res: Response) => {
    const orgId = orgOf(req, res); if (!orgId) return;
    try { res.json({ profile: await connectedPageProfile(orgId) }); } catch (e) { fail(res, e, 'read your Facebook page'); }
};

/**
 * POST /onboarding/business/page-profile/use-picture — makes the connected Page's picture the business logo.
 * The picture is fetched again from Meta here (never from a URL the browser sends) and copied into our storage,
 * because Facebook's image links expire.
 */
export const usePagePicture = async (req: any, res: Response) => {
    const orgId = orgOf(req, res); if (!orgId) return;
    try {
        const profile = await connectedPageProfile(orgId);
        if (!profile?.pictureUrl) return res.status(404).json({ error: 'Your Facebook page has no picture we can use.' });
        const url = new URL(profile.pictureUrl);
        if (!/(^|\.)(fbcdn\.net|facebook\.com)$/.test(url.hostname)) return res.status(400).json({ error: 'That picture can’t be used.' });
        const img = await fetch(url);
        const type = img.headers.get('content-type') || '';
        if (!img.ok || !/^image\/(jpeg|png|gif|webp)$/.test(type)) return res.status(400).json({ error: 'That picture can’t be used.' });
        const buf = Buffer.from(await img.arrayBuffer());
        if (buf.length > 5 * 1024 * 1024) return res.status(400).json({ error: 'That picture is too large.' });
        const ext = type.split('/')[1].replace('jpeg', 'jpg');
        const path = `${orgId}/logo-facebook-${Date.now()}.${ext}`;
        const up = await supabase.storage.from('organization-logos').upload(path, buf, { contentType: type, upsert: true });
        if (up.error) throw up.error;
        const logoUrl = supabase.storage.from('organization-logos').getPublicUrl(path).data.publicUrl;
        const { error } = await supabase.from('organizations').update({ logo_url: logoUrl }).eq('id', orgId);
        if (error) throw error;
        res.json({ logoUrl });
    } catch (e) { fail(res, e, 'use your Facebook picture'); }
};

/** GET /onboarding/business/findings — what the connected sources have recorded so far. */
export const getFindings = async (req: any, res: Response) => {
    const orgId = orgOf(req, res); if (!orgId) return;
    try { res.json(await businessFindings(orgId)); } catch (e) { fail(res, e, 'load what we found'); }
};

/**
 * POST /onboarding/business/first-look — a quick sample from every newly connected source (seconds, not the full sync),
 * read by the AI, then the findings. The full sync carries on in the background.
 */
export const postFirstLook = async (req: any, res: Response) => {
    const orgId = orgOf(req, res); if (!orgId) return;
    try {
        // The chart of accounts is built alongside, so the findings have categories to choose from.
        const [look] = await Promise.all([firstLook(orgId, { retryErrors: req.body?.retry === true }), ensureChartOfAccounts(orgId)]);
        res.json({ ...(await businessFindings(orgId)), look });
    } catch (e) { fail(res, e, 'take a first look at your sources'); }
};

/** POST /onboarding/business/classify-preview { items } — the AI's category for each found payment; nothing is saved. */
export const postClassifyPreview = async (req: any, res: Response) => {
    const orgId = orgOf(req, res); if (!orgId) return;
    try { res.json({ results: await classifyPreview(orgId, req.body?.items) }); } catch (e) { fail(res, e, 'classify those payments'); }
};

/** POST /onboarding/business/classify-confirm { items: [{ description, accountId }] } — remember the chosen categories. */
export const postClassifyConfirm = async (req: any, res: Response) => {
    const orgId = orgOf(req, res); if (!orgId) return;
    try { res.json({ learned: await confirmCategories(orgId, req.body?.items) }); } catch (e) { fail(res, e, 'save those categories'); }
};

/** POST /onboarding/business/imports { kind, rows, mapping?, commit? } — preview (default) or commit an import. */
export const postImport = async (req: any, res: Response) => {
    const orgId = orgOf(req, res); if (!orgId) return;
    try {
        const result = await importRecords(orgId, req.user.id, req.body ?? {});
        if (result.committed) {
            captureEvent('import_completed', {
                feature: 'onboarding', workflow_id: orgId, organization_id: orgId, user_id: req.user.id,
                import_type: result.kind, rows_added: result.counts.add, duplicates: result.counts.duplicates, mapped_by: result.mappedBy,
            });
        }
        res.json(result);
    } catch (e) { fail(res, e, 'read that file'); }
};

/** DELETE /onboarding/business/imports/:batch — undo a committed import. */
export const deleteImport = async (req: any, res: Response) => {
    const orgId = orgOf(req, res); if (!orgId) return;
    try { res.json(await undoImport(orgId, String(req.params.batch))); } catch (e) { fail(res, e, 'undo that import'); }
};

/** PUT /onboarding/business/approval-rule { amount: number | null } — spending above this needs the owner (an admin). */
export const putApprovalRule = async (req: any, res: Response) => {
    const orgId = orgOf(req, res); if (!orgId) return;
    const raw = req.body?.amount;
    const amount = raw === null || raw === '' || raw === undefined ? null : Number(raw);
    if (amount !== null && (!Number.isFinite(amount) || amount <= 0 || amount > 1e12)) return res.status(400).json({ error: 'Enter an amount above zero, or turn the rule off.' });
    const { error } = await supabase.from('organizations').update({ owner_approval_above: amount }).eq('id', orgId);
    if (error) {
        if (/owner_approval_above/.test(error.message)) return res.status(503).json({ error: 'Approval rules aren’t switched on yet. Please try again later.' });
        return fail(res, error, 'save the approval rule');
    }
    res.json({ amount });
};

/** POST /onboarding/business/milestones/store-shared { channel } — the store link was copied or shared. */
export const postStoreShared = async (req: any, res: Response) => {
    const orgId = orgOf(req, res, false); if (!orgId) return;
    const channel = String(req.body?.channel ?? 'copy').slice(0, 30);
    await recordMilestone(orgId, 'store_shared', { channel, by: req.user.id });
    res.json({ ok: true });
};

/** GET /onboarding/business/summary — for the finish screen: what's connected and how much is already recorded. */
export const getSummary = async (req: any, res: Response) => {
    const orgId = orgOf(req, res, false); if (!orgId) return;
    try {
        const [{ data: progress }, findings, facts] = await Promise.all([
            supabase.from('onboarding_progress').select('steps').eq('organization_id', orgId).maybeSingle(),
            businessFindings(orgId),
            checklistFacts(orgId),
        ]);
        const steps = parseBusinessSteps((progress as any)?.steps);
        const d = (steps.sources?.data || {}) as Record<string, unknown>;
        res.json({
            connected: Array.isArray(d.connected) ? d.connected : [],
            planned: Array.isArray(d.planned) ? d.planned : [],
            transactionsRecorded: findings.totalRecorded,
            facts,
        });
    } catch (e) { fail(res, e, 'load your summary'); }
};

/**
 * GET /onboarding/business/getting-started — the dashboard card: the onboarding answers (to order the list),
 * the industries, what has really been done, and the automation score. Also records activation the first time it's reached.
 */
export const getGettingStarted = async (req: any, res: Response) => {
    const orgId = orgOf(req, res, false); if (!orgId) return;
    try {
        const [{ data: progress }, { data: profile }, { data: org }, facts, score, apps] = await Promise.all([
            supabase.from('onboarding_progress').select('flow, steps, status').eq('organization_id', orgId).maybeSingle(),
            supabase.from('business_profiles').select('industries').eq('organization_id', orgId).maybeSingle(),
            supabase.from('organizations').select('created_at, is_personal').eq('id', orgId).maybeSingle(),
            checklistFacts(orgId),
            automationScore(orgId),
            // The phone app registers for notifications when someone signs in, so a token means they have it.
            req.user?.id ? supabase.from('push_tokens').select('user_id', { count: 'exact', head: true }).eq('user_id', req.user.id) : Promise.resolve({ count: 0 }),
        ]);
        if ((org as any)?.is_personal) return res.json({ show: false });
        const activated = await checkActivation(orgId, facts, (org as any)?.created_at ?? null);
        res.json({
            show: true,
            flow: (progress as any)?.flow ?? null,
            steps: parseBusinessSteps((progress as any)?.steps),
            industries: (profile as any)?.industries || [],
            facts,
            automation: score,
            activated,
            hasPhoneApp: ((apps as any)?.count ?? 0) > 0,
        });
    } catch (e) { fail(res, e, 'load your Getting Started list'); }
};
