/**
 * userPreferences.service.ts — a person's own settings (Settings → Preferences in the personal app).
 *
 * Stored as JSONB on `users.preferences`; every value is validated against an allowlist so a client can never
 * point the AI or the payroll router at something arbitrary.
 *
 *   notifications.channel     BOTH | APP | EMAIL — where notifications about their PERSONAL account are delivered
 *   ai.assistant_model        default model for the Assistant (one of ASSISTANT_MODELS)
 *   ai.categorization_model   model used to categorise their personal transactions (one of CATEGORIZATION_MODELS)
 *   payroll.destination       PERSONAL_WALLET | BANK | MOBILE_MONEY (+ account_id) — where a salary from an employer's payroll is paid
 */
import { accountsOf, getAllPaymentInfo } from './paymentInfo.service';
import { supabase } from '../lib/supabase';
import { ASSISTANT_MODELS, currentModelId } from './agent/models';
import { PROVIDER_CATALOG } from './ai/ai.settings.service';

export const NOTIFY_CHANNELS = ['BOTH', 'APP', 'EMAIL'] as const;
export type NotifyChannel = typeof NOTIFY_CHANNELS[number];
export const SALARY_DESTINATIONS = ['PERSONAL_WALLET', 'BANK', 'MOBILE_MONEY'] as const;
export type SalaryDestination = typeof SALARY_DESTINATIONS[number];

/**
 * The kinds of push a person can switch off one by one. Each is also its own Android notification channel (same id,
 * created by the app in src/lib/notificationSetup.ts), so it can be muted from the phone's own settings too.
 *   insights    progress on spending, saving and growth
 *   reminders   money owed to or by the person
 *   to_confirm  transactions waiting to be categorised
 */
export const PUSH_TOPICS = ['insights', 'reminders', 'to_confirm'] as const;
export type PushTopic = typeof PUSH_TOPICS[number];
export type PushTopicSettings = Record<PushTopic, boolean>;
const DEFAULT_TOPICS: PushTopicSettings = { insights: true, reminders: true, to_confirm: true };

export interface UserPreferences {
    /** nudge_emails: progress tips and reminders by email; off once someone unsubscribes. */
    notifications: { channel: NotifyChannel; topics: PushTopicSettings; nudge_emails: boolean };
    ai: { assistant_model: string | null; categorization_model: string | null };
    /** account_id: which saved bank / mobile-money account (from the profile) when the destination is one of those. */
    payroll: { destination: SalaryDestination; account_id: string | null };
}

export const DEFAULT_PREFERENCES: UserPreferences = {
    notifications: { channel: 'BOTH', topics: { ...DEFAULT_TOPICS }, nudge_emails: true },
    ai: { assistant_model: null, categorization_model: null },
    payroll: { destination: 'BANK', account_id: null },
};

/** Same test the client and the rest of the API use: personal workspaces are recognised by name. */
export const isPersonalOrgName = (name?: string | null): boolean => {
    const n = (name ?? '').toLowerCase();
    return n.includes('workspace') || n.includes('personal') || n.includes('individual') || n.includes('private');
};

const CATEGORIZATION_LABELS: Record<string, string> = {
    'deepseek/deepseek-r1-distill-llama-70b': 'DeepSeek R1 Distill 70B',
    'meta-llama/llama-3.3-70b-instruct': 'Llama 3.3 70B',
    'qwen/qwen-2.5-72b-instruct': 'Qwen 2.5 72B',
    'anthropic/claude-3-5-haiku': 'Claude Haiku 3.5',
    'anthropic/claude-sonnet-4-5': 'Claude Sonnet 4.5',
};
export const CATEGORIZATION_MODELS: { id: string; label: string }[] =
    PROVIDER_CATALOG.openrouter.models.categorization.map((id: string) => ({ id, label: CATEGORIZATION_LABELS[id] ?? id }));

/** Every topic is on unless the person explicitly switched it off. */
function normalizeTopics(raw: any): PushTopicSettings {
    const out = { ...DEFAULT_TOPICS };
    if (raw && typeof raw === 'object') for (const t of PUSH_TOPICS) if (raw[t] === false) out[t] = false;
    return out;
}

/** Merges stored JSON over the defaults, dropping anything that is no longer valid. */
export function normalizePreferences(raw: any): UserPreferences {
    const src = raw && typeof raw === 'object' ? raw : {};
    const channel = NOTIFY_CHANNELS.includes(src.notifications?.channel) ? src.notifications.channel : DEFAULT_PREFERENCES.notifications.channel;
    const savedModel = typeof src.ai?.assistant_model === 'string' ? currentModelId(src.ai.assistant_model) : null;
    const assistant = ASSISTANT_MODELS.some((m) => m.id === savedModel) ? savedModel : null;
    const cat = CATEGORIZATION_MODELS.some((m) => m.id === src.ai?.categorization_model) ? src.ai.categorization_model : null;
    const dest = SALARY_DESTINATIONS.includes(src.payroll?.destination) ? src.payroll.destination : DEFAULT_PREFERENCES.payroll.destination;
    const accountId = typeof src.payroll?.account_id === 'string' && dest !== 'PERSONAL_WALLET' ? src.payroll.account_id : null;
    return { notifications: { channel, topics: normalizeTopics(src.notifications?.topics), nudge_emails: src.notifications?.nudge_emails !== false }, ai: { assistant_model: assistant, categorization_model: cat }, payroll: { destination: dest, account_id: accountId } };
}

export async function getPreferences(userId: string): Promise<UserPreferences> {
    const { data } = await supabase.from('users').select('preferences').eq('id', userId).maybeSingle();
    return normalizePreferences((data as any)?.preferences);
}

/** Partial update: only the keys supplied change; invalid values are rejected rather than silently ignored. */
export async function updatePreferences(userId: string, patch: any): Promise<UserPreferences> {
    const current = await getPreferences(userId);
    const next: UserPreferences = JSON.parse(JSON.stringify(current));
    // Keys stored alongside the settings but not part of them (Grow plans) must survive a settings save.
    const extras = await readExtraPreferenceKeys(userId);
    const bad = (m: string) => { throw Object.assign(new Error(m), { httpStatus: 400 }); };

    if (patch?.notifications?.channel !== undefined) {
        if (!NOTIFY_CHANNELS.includes(patch.notifications.channel)) bad('Choose app, email or both for notifications.');
        next.notifications.channel = patch.notifications.channel;
    }
    if (patch?.notifications?.nudge_emails !== undefined) {
        if (typeof patch.notifications.nudge_emails !== 'boolean') bad('Choose whether to get progress tips by email.');
        next.notifications.nudge_emails = patch.notifications.nudge_emails;
    }
    if (patch?.notifications?.topics !== undefined) {
        const t = patch.notifications.topics;
        if (!t || typeof t !== 'object') bad('Send which notifications to turn on or off.');
        for (const [k, v] of Object.entries(t)) {
            if (!(PUSH_TOPICS as readonly string[]).includes(k) || typeof v !== 'boolean') bad('That kind of notification does not exist.');
            next.notifications.topics[k as PushTopic] = v as boolean;
        }
    }
    if (patch?.ai?.assistant_model !== undefined) {
        const v = typeof patch.ai.assistant_model === 'string' ? currentModelId(patch.ai.assistant_model) : patch.ai.assistant_model;
        if (v !== null && !ASSISTANT_MODELS.some((m) => m.id === v)) bad('That Assistant model is not available.');
        next.ai.assistant_model = v;
    }
    if (patch?.ai?.categorization_model !== undefined) {
        const v = patch.ai.categorization_model;
        if (v !== null && !CATEGORIZATION_MODELS.some((m) => m.id === v)) bad('That categorisation model is not available.');
        next.ai.categorization_model = v;
    }
    if (patch?.payroll?.destination !== undefined) {
        const dest = patch.payroll.destination;
        if (!SALARY_DESTINATIONS.includes(dest)) bad('Choose your personal MoneyWise account, a bank account or a mobile-money account.');
        if (dest === 'PERSONAL_WALLET') {
            if (!(await getPersonalOrgForUser(userId))) bad('You need a MoneyWise personal account to receive your salary there.');
            next.payroll = { destination: dest, account_id: null };
        } else {
            // A bank / mobile-money choice must name one of the person's own saved accounts.
            const { banks, momos } = accountsOf(await getAllPaymentInfo(userId));
            const list: { id: string }[] = dest === 'BANK' ? banks : momos;
            const id = patch.payroll.account_id;
            if (id === null || id === undefined) {
                // No specific account: payroll uses the payment details its own staff record holds.
                next.payroll = { destination: 'BANK', account_id: null };
                const { error: e0 } = await supabase.from('users').update({ preferences: { ...extras, ...next } }).eq('id', userId);
                if (e0) throw new Error(`Could not save your preferences: ${e0.message}`);
                return next;
            }
            if (list.length === 0) bad(`Add a ${dest === 'BANK' ? 'bank' : 'mobile-money'} account in My Profile first.`);
            if (!list.some((a) => a.id === id)) bad('That account is not on your profile.');
            next.payroll = { destination: dest, account_id: id };
        }
    }

    const { error } = await supabase.from('users').update({ preferences: { ...extras, ...next } }).eq('id', userId);
    if (error) throw new Error(`Could not save your preferences: ${error.message}`);
    return next;
}

async function readRawPreferences(userId: string): Promise<Record<string, any>> {
    const { data, error } = await supabase.from('users').select('preferences').eq('id', userId).maybeSingle();
    if (error) throw new Error(`Could not read your preferences: ${error.message}`);
    const raw = (data as any)?.preferences;
    return raw && typeof raw === 'object' ? raw : {};
}

async function readExtraPreferenceKeys(userId: string): Promise<Record<string, any>> {
    const raw = await readRawPreferences(userId);
    return raw.grow && typeof raw.grow === 'object' ? { grow: raw.grow } : {};
}

// ── Grow (net-worth plan) ─────────────────────────────────────────────────────
// One plan per person per organisation, kept at users.preferences.grow[organizationId]. The app owns the
// maths (packages/core/src/grow); the server only checks the shape so nothing arbitrary is stored.

const GROW_FREQUENCIES = ['DAILY', 'WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'QUARTERLY', 'YEARLY'];
const GROW_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function cleanGrowPlan(raw: any): Record<string, any> {
    const bad = (m: string) => { throw Object.assign(new Error(m), { httpStatus: 400 }); };
    if (!raw || typeof raw !== 'object') bad('Send a Grow plan.');
    if (!GROW_MONTH.test(raw.startMonth) || !GROW_MONTH.test(raw.goalMonth)) bad('Choose a start month and a goal date.');
    if (raw.goalMonth < raw.startMonth) bad('Your goal date must be after the month you start.');
    const money = (v: any) => { const n = Number(v); return Number.isFinite(n) ? Math.min(Math.max(0, Math.round(n * 100) / 100), 1e12) : 0; };
    const target = (t: any) => ({ amount: money(t?.amount), frequency: GROW_FREQUENCIES.includes(t?.frequency) ? t.frequency : 'MONTHLY' });
    const goal = raw.goalAmount == null ? null : money(raw.goalAmount);
    const start = Number(raw.startNetWorth);
    return {
        version: 1,
        startMonth: raw.startMonth,
        startNetWorth: Number.isFinite(start) ? Math.round(start * 100) / 100 : 0,
        income: target(raw.income),
        expense: target(raw.expense),
        savings: target(raw.savings),
        investment: target(raw.investment),
        annualReturnPct: Math.min(Math.max(0, Number(raw.annualReturnPct) || 0), 100),
        goalMonth: raw.goalMonth,
        goalAmount: goal && goal > 0 ? goal : null,
        createdAt: typeof raw.createdAt === 'string' ? raw.createdAt.slice(0, 40) : new Date().toISOString(),
        updatedAt: new Date().toISOString(),
    };
}

export async function getGrowPlan(userId: string, organizationId: string): Promise<Record<string, any> | null> {
    const raw = await readRawPreferences(userId);
    return raw.grow?.[organizationId] ?? null;
}

/** Saves (or, with plan = null, removes) the person's Grow plan for one organisation. */
export async function saveGrowPlan(userId: string, organizationId: string, plan: any | null): Promise<Record<string, any> | null> {
    const cleaned = plan === null ? null : cleanGrowPlan(plan);
    const raw = await readRawPreferences(userId);
    const grow = { ...(raw.grow && typeof raw.grow === 'object' ? raw.grow : {}) };
    if (cleaned) grow[organizationId] = cleaned; else delete grow[organizationId];
    const { error } = await supabase.from('users').update({ preferences: { ...raw, grow } }).eq('id', userId);
    if (error) throw new Error(`Could not save your Grow plan: ${error.message}`);
    return cleaned;
}

/** The person's own personal workspace (the one their salary can land in), or null. */
export async function getPersonalOrgForUser(userId: string): Promise<{ id: string; name: string } | null> {
    const { data } = await supabase
        .from('user_organizations')
        .select('organization:organizations(id, name)')
        .eq('user_id', userId)
        .eq('status', 'ACTIVE');
    const orgs = (data ?? []).map((r: any) => r.organization).filter(Boolean);
    return orgs.find((o: any) => isPersonalOrgName(o.name)) ?? null;
}

/** True when the person is on an employer's payroll (a payroll_staff row linked to their user). */
export async function isStaffWithPayroll(userId: string): Promise<boolean> {
    const { count } = await supabase.from('payroll_staff').select('id', { count: 'exact', head: true }).eq('user_id', userId);
    return (count ?? 0) > 0;
}

// ── Notification channel gating ───────────────────────────────────────────────
// The preference is only offered in the personal app, so it only governs notifications about a personal
// workspace. Business notifications are never filtered by it.

const orgIsPersonalCache = new Map<string, { at: number; v: boolean }>();
export async function orgIsPersonal(orgId: string): Promise<boolean> {
    const hit = orgIsPersonalCache.get(orgId);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.v;
    // is_personal is the authoritative flag (set only when a personal workspace is created); the name test is only a fallback
    // for rows that predate it.
    const { data } = await supabase.from('organizations').select('name, is_personal').eq('id', orgId).maybeSingle();
    const flag = (data as any)?.is_personal;
    const v = flag === true || flag === false ? flag : isPersonalOrgName((data as any)?.name);
    orgIsPersonalCache.set(orgId, { at: Date.now(), v });
    return v;
}

/** Drops user ids who asked for email-only notifications, for events in a personal workspace. */
export async function filterUserIdsForPush(userIds: string[], orgId?: string | null): Promise<string[]> {
    if (!orgId || userIds.length === 0 || !(await orgIsPersonal(orgId))) return userIds;
    const { data } = await supabase.from('users').select('id, preferences').in('id', userIds);
    const emailOnly = new Set((data ?? []).filter((u: any) => u.preferences?.notifications?.channel === 'EMAIL').map((u: any) => u.id));
    return userIds.filter((id) => !emailOnly.has(id));
}

/** Drops user ids who switched this kind of push off (Settings → Preferences). Applies to every workspace. */
export async function filterUserIdsForTopic(userIds: string[], topic: PushTopic): Promise<string[]> {
    if (userIds.length === 0) return userIds;
    const { data } = await supabase.from('users').select('id, preferences').in('id', userIds);
    const off = new Set((data ?? []).filter((u: any) => u.preferences?.notifications?.topics?.[topic] === false).map((u: any) => u.id));
    return userIds.filter((id) => !off.has(id));
}

/** Drops addresses of people who asked for app-only notifications, for events in a personal workspace. */
export async function filterEmailsForOrg(emails: string[], orgId?: string | null): Promise<string[]> {
    if (!orgId || emails.length === 0 || !(await orgIsPersonal(orgId))) return emails;
    const { data } = await supabase.from('users').select('email, preferences').in('email', emails);
    const appOnly = new Set((data ?? []).filter((u: any) => u.preferences?.notifications?.channel === 'APP').map((u: any) => String(u.email).toLowerCase()));
    return emails.filter((e) => !appOnly.has(e.toLowerCase()));
}

/**
 * Personal workspaces get one notification for a payment — that it was sent — not one for every internal step
 * (submitted, approved, completed…). Those steps exist for organisations, where several people act on a request.
 */
export const PERSONAL_SUPPRESSED_EVENTS = new Set(['NEW_REQUISITION', 'REQUISITION_APPROVED', 'CHANGE_SUBMITTED', 'REQUISITION_COMPLETED']);

export interface Employer { id: string; name: string; logo_url: string | null; employee_id: string | null; role: string }

/**
 * The organizations a person WORKS for (as opposed to owns or administers): active memberships in a company where they are on its
 * payroll (a staff record linked to their account) or hold a non-admin role. Owners/administrators with no staff record are not
 * listed — they have no employer to ask for a salary advance. This is the one definition used both to offer employers in the app and
 * to authorise a loan / advance request filed with one.
 */
export async function getEmployersForUser(userId: string): Promise<Employer[]> {
    const [{ data: memberships }, { data: staff }] = await Promise.all([
        supabase.from('user_organizations')
            .select('role, employee_id, organization:organizations(id, name, logo_url, is_personal)')
            .eq('user_id', userId).eq('status', 'ACTIVE'),
        supabase.from('payroll_staff').select('organization_id').eq('user_id', userId),
    ]);
    const onPayroll = new Set((staff ?? []).map((s: any) => s.organization_id as string));
    const out: Employer[] = [];
    for (const m of (memberships ?? []) as any[]) {
        const org = m.organization;
        if (!org || org.is_personal === true) continue;
        if (org.is_personal == null && isPersonalOrgName(org.name)) continue;
        if (onPayroll.has(org.id) || m.role !== 'ADMIN') {
            out.push({ id: org.id, name: org.name, logo_url: org.logo_url ?? null, employee_id: m.employee_id ?? null, role: m.role });
        }
    }
    return out;
}
