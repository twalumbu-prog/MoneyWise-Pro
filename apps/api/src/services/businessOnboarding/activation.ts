import { supabase } from '../../lib/supabase';
import { decryptToken } from '../../lib/tokenCrypto';
import { lookRecords, type LookProfile } from './firstLook';
import { fetchPageProfile, type PageProfile } from '../meta.service';
import { findingsFromEmails, providerByCode, type EmailRow } from '../personalOnboarding/money';
import { suggestions as scheduleSuggestions } from '../scheduleAuto.service';
import { captureEvent } from '../../utils/analytics';

/**
 * Business onboarding v2, phases 2–4, server side:
 *   - milestones written once per business (store shared, campaign sent, activation reached, lifecycle messages sent);
 *   - the automation score (share of money movement recorded without typing);
 *   - "here's what we found" after a source connects;
 *   - the Facebook Page profile that pre-fills onboarding.
 * Everything here tolerates the 20261207120000 migration not being applied yet: reads come back empty and writes are skipped.
 */

const DAY = 86_400_000;

// ── Milestones ───────────────────────────────────────────────────────────────

/** Records a milestone the first time it happens. Returns true only when this call wrote it (so callers act exactly once). */
export async function recordMilestone(orgId: string, key: string, data?: Record<string, unknown>): Promise<boolean> {
    const { data: row, error } = await supabase.from('onboarding_milestones')
        .upsert({ organization_id: orgId, key, data: data ?? null }, { onConflict: 'organization_id,key', ignoreDuplicates: true })
        .select('key').maybeSingle();
    if (error) { if (!/onboarding_milestones/.test(error.message)) console.warn('[Activation] milestone', key, error.message); return false; }
    return !!row;
}

export async function milestones(orgId: string): Promise<Map<string, string>> {
    const { data, error } = await supabase.from('onboarding_milestones').select('key, created_at').eq('organization_id', orgId).limit(500);
    if (error) return new Map();
    return new Map((data || []).map((r: any) => [r.key as string, r.created_at as string]));
}

// ── Automation score ─────────────────────────────────────────────────────────

/** Entries someone typed: manual entries get a MANUAL- reference (manualEntry.service), older ones have none. */
const isTyped = (ref: string | null | undefined) => !ref || ref.startsWith('MANUAL-');

export interface AutomationScore { score: number | null; captured: number; typed: number; total: number; windowDays: number }

/** Of the last 30 days' money movements, the share recorded without anyone typing them. Null when there are none yet. */
export async function automationScore(orgId: string, windowDays = 30): Promise<AutomationScore> {
    const since = new Date(Date.now() - windowDays * DAY).toISOString().slice(0, 10);
    const { data } = await supabase.from('cashbook_entries').select('external_reference, entry_type')
        .eq('organization_id', orgId).gte('date', since).neq('status', 'PENDING')
        .not('entry_type', 'in', '(OPENING_BALANCE,CLOSING_BALANCE)').range(0, 19_999);
    const rows = (data || []) as { external_reference: string | null }[];
    const typed = rows.filter((r) => isTyped(r.external_reference)).length;
    const total = rows.length;
    return { score: total ? Math.round(((total - typed) / total) * 100) : null, captured: total - typed, typed, total, windowDays };
}

// ── Getting Started facts ────────────────────────────────────────────────────

const PAYOUT_STATUSES = ['DISBURSED', 'PROCESSING', 'RECEIVED', 'EXPENSED', 'CHANGE_SUBMITTED', 'CATEGORIZING', 'CATEGORIZED', 'COMPLETED', 'ACCOUNTED'];

/**
 * What the business has really done, one fact per Getting Started item (packages/core businessPacks.ts ChecklistKey).
 * Cheap head counts in one round trip; a failing count reads as "not yet".
 */
export async function checklistFacts(orgId: string): Promise<Record<string, boolean>> {
    const count = async (q: any) => { const { count: c, error } = await q; return error ? 0 : (c ?? 0); };
    const head = (t: string) => supabase.from(t).select('*', { count: 'exact', head: true });
    const [
        emails, chats, momoCapture, customerInflows, invoices, links, deposits, payouts, statements, schedules, payroll,
        typedOut, typedIn, members, ms,
    ] = await Promise.all([
        count(head('email_connections').eq('organization_id', orgId).neq('status', 'DISCONNECTED')),
        count(head('messaging_connections').eq('organization_id', orgId).eq('status', 'ACTIVE')),
        count(head('momo_capture_settings').eq('organization_id', orgId).not('last_capture_at', 'is', null)),
        count(head('payment_links').eq('organization_id', orgId).eq('status', 'PAID')),
        count(head('customer_invoices').eq('organization_id', orgId).is('voided_at', null)),
        count(head('payment_links').eq('organization_id', orgId)),
        count(head('cashbook_entries').eq('organization_id', orgId).eq('entry_type', 'INFLOW').neq('status', 'PENDING').gt('debit', 0)
            .not('description', 'ilike', 'Opening%').not('external_reference', 'like', 'CHG-%')),
        count(head('requisitions').eq('organization_id', orgId).in('status', PAYOUT_STATUSES)),
        count(head('cashbook_entries').eq('organization_id', orgId).like('external_reference', 'BANKCSV-%')),
        count(head('scheduled_items').eq('organization_id', orgId)),
        count(head('payroll_runs').eq('organization_id', orgId).not('status', 'in', '(DRAFT,PENDING_APPROVAL,REJECTED)')),
        count(head('cashbook_entries').eq('organization_id', orgId).like('external_reference', 'MANUAL-%').gt('credit', 0)),
        count(head('cashbook_entries').eq('organization_id', orgId).like('external_reference', 'MANUAL-%').gt('debit', 0)),
        count(head('user_organizations').eq('organization_id', orgId)),
        milestones(orgId),
    ]);
    return {
        connect_source: emails + chats + momoCapture > 0,
        first_payment: customerInflows > 0 || deposits > 0,
        send_invoice: invoices > 0,
        share_link: ms.has('store_shared') || links > 0,
        fund_wallet: deposits > 0,
        pay_out: payouts > 0,
        reconcile: statements > 0,
        regular_bills: schedules > 0,
        run_payroll: payroll > 0,
        cash_expense: typedOut > 0,
        cash_sale: typedIn > 0,
        phone_capture: momoCapture > 0,
        invite_team: members > 1,
        campaign: ms.has('campaign_sent'),
    };
}

/**
 * Activation (the plan's north star): within 7 days of sign-up, at least one live source and 5 transactions recorded.
 * Checked when the dashboard loads the checklist; the first time it's true, it's recorded and sent to PostHog once.
 */
export async function checkActivation(orgId: string, facts: Record<string, boolean>, createdAt: string | null): Promise<boolean> {
    if (!facts.connect_source && !facts.fund_wallet) return false;
    const since = createdAt ? new Date(createdAt).toISOString().slice(0, 10) : new Date(Date.now() - 7 * DAY).toISOString().slice(0, 10);
    const { count } = await supabase.from('cashbook_entries').select('id', { count: 'exact', head: true })
        .eq('organization_id', orgId).gte('date', since).neq('status', 'PENDING').not('entry_type', 'in', '(OPENING_BALANCE,CLOSING_BALANCE)');
    if ((count ?? 0) < 5) return false;
    const days = createdAt ? Math.floor((Date.now() - new Date(createdAt).getTime()) / DAY) : null;
    if (await recordMilestone(orgId, 'activation_reached', { days })) {
        captureEvent('activation_reached', { feature: 'onboarding', workflow_id: orgId, organization_id: orgId, days_since_signup: days, within_7_days: days !== null && days <= 7 });
    }
    return true;
}

// ── "Here's what we found" ───────────────────────────────────────────────────

export interface Findings {
    transactions: { id: string; date: string; description: string; amount: number; direction: 'in' | 'out'; bookedTo: string | null; accountId: string | null }[];
    totalRecorded: number;
    providers: { code: string; name: string }[];
    bills: { key: string; title: string; amount: number; cadence: string }[];
    statementFound: boolean;
    /** Money the AI read in emails and chats (payments, invoices, orders), newest first. */
    captured: { id: string; source: string; date: string; summary: string; amount: number | null; direction: 'in' | 'out' | null; counterparty: string | null }[];
    /** People and businesses seen: customers from chats, customers and suppliers from mail. */
    contacts: { name: string; role: 'customer' | 'supplier' | 'contact'; source: string }[];
    /** Each connected source and how far its sync has got. */
    sources: { id: string; kind: string; label: string; state: 'looking' | 'syncing' | 'live' | 'error'; items: number; read: number; error?: string | null }[];
    /** A logo and details read from a connected Page or WhatsApp Business profile. */
    profile: LookProfile | null;
}

/** What the connected sources have brought in so far: recent recorded transactions, the banks/networks seen in the mailbox, and repeating payments. */
export async function businessFindings(orgId: string): Promise<Findings> {
    const since = new Date(Date.now() - 90 * DAY).toISOString().slice(0, 10);
    const [entries, total, emails, bills] = await Promise.all([
        supabase.from('cashbook_entries').select('id, date, description, debit, credit, external_reference, account_id, accounts(name)')
            .eq('organization_id', orgId).gte('date', since).neq('status', 'PENDING').not('entry_type', 'in', '(OPENING_BALANCE,CLOSING_BALANCE)')
            .not('external_reference', 'is', null).not('external_reference', 'like', 'MANUAL-%')
            .order('date', { ascending: false }).limit(12),
        supabase.from('cashbook_entries').select('id', { count: 'exact', head: true })
            .eq('organization_id', orgId).gte('date', since).neq('status', 'PENDING').not('external_reference', 'is', null).not('external_reference', 'like', 'MANUAL-%'),
        supabase.from('inbound_emails').select('id, from_address, subject, received_at, has_attachments, attachments, intent_amount')
            .eq('organization_id', orgId).gte('received_at', new Date(Date.now() - 90 * DAY).toISOString()).order('received_at', { ascending: false }).limit(1000),
        scheduleSuggestions(orgId).catch(() => []),
    ]);
    const f = findingsFromEmails((emails.data || []) as EmailRow[]);
    const extra = await capturedAndSources(orgId);
    return {
        ...extra,
        transactions: ((entries.data || []) as any[]).map((e) => ({
            id: e.id, date: e.date, description: e.description,
            amount: Number(e.debit) > 0 ? Number(e.debit) : Number(e.credit), direction: Number(e.debit) > 0 ? 'in' : 'out',
            bookedTo: e.accounts?.name ?? null,
            accountId: e.account_id ?? null,
        })),
        totalRecorded: total.count ?? 0,
        providers: f.providers.map((c) => ({ code: c, name: providerByCode(c)?.name ?? c })),
        bills: bills.slice(0, 6).map((b) => ({ key: b.key, title: b.title, amount: b.amount, cadence: b.cadence })),
        statementFound: !!f.statement,
    };
}

// ── Facebook Page profile ────────────────────────────────────────────────────

/** The connected Facebook Page's public details, for pre-filling the profile step. Null when no Page is connected. */
export async function connectedPageProfile(orgId: string): Promise<PageProfile | null> {
    const { data: conn } = await supabase.from('messaging_connections').select('external_id, access_token_enc, display_name')
        .eq('organization_id', orgId).eq('platform', 'FACEBOOK').eq('status', 'ACTIVE').order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (!conn) return null;
    // Connected through Composio (Quick connect): no Page token is kept here, so only the Page name is known.
    if (!conn.access_token_enc) {
        return { name: conn.display_name ?? null, pictureUrl: null, category: null, phone: null, website: null, email: null, about: null, city: null, country: null, street: null };
    }
    try {
        return await fetchPageProfile(String(conn.external_id), decryptToken(conn.access_token_enc));
    } catch (e: any) {
        console.warn('[Activation] page profile:', e?.message);
        return { name: conn.display_name ?? null, pictureUrl: null, category: null, phone: null, website: null, email: null, about: null, city: null, country: null, street: null };
    }
}

// ── First look: what the AI read, who was seen, how far each source has got ──

const PLATFORM_LABEL: Record<string, string> = { FACEBOOK: 'Facebook', INSTAGRAM: 'Instagram', WHATSAPP: 'WhatsApp' };
const nameOnly = (from: string | null) => String(from || '').replace(/<[^>]*>/g, '').replace(/"/g, '').trim();

async function capturedAndSources(orgId: string): Promise<Pick<Findings, 'captured' | 'contacts' | 'sources' | 'profile'>> {
    const since = new Date(Date.now() - 30 * DAY).toISOString();
    const [emails, msgs, econns, mconns, looks] = await Promise.all([
        supabase.from('inbound_emails').select('id, received_at, intent, intent_summary, intent_amount, direction, counterparty, from_address')
            .eq('organization_id', orgId).gte('received_at', since).not('classified_at', 'is', null).neq('intent', 'OTHER')
            .order('received_at', { ascending: false }).limit(40),
        supabase.from('messaging_messages').select('id, platform, sent_at, intent, intent_summary, intent_amount, contact_name, contact_id')
            .eq('organization_id', orgId).eq('direction', 'IN').gte('sent_at', since).order('sent_at', { ascending: false }).limit(200),
        supabase.from('email_connections').select('id, email_address, auth_mode, last_synced_at, last_history_id, last_error, status')
            .eq('organization_id', orgId).in('status', ['ACTIVE', 'EXPIRED']),
        supabase.from('messaging_connections').select('id, platform, display_name, auth_mode, last_synced_at, last_error, status')
            .eq('organization_id', orgId).in('status', ['ACTIVE', 'EXPIRED']),
        lookRecords(orgId),
    ]);

    const emailRows = (emails.data ?? []) as any[];
    const msgRows = (msgs.data ?? []) as any[];
    const captured: Findings['captured'] = [
        ...emailRows.filter((e) => e.intent_amount || e.intent_summary).map((e) => ({
            id: e.id, source: 'Gmail', date: e.received_at, summary: e.intent_summary || 'Email', amount: e.intent_amount ? Number(e.intent_amount) : null,
            direction: e.direction === 'IN' ? 'in' as const : e.direction === 'OUT' ? 'out' as const : null, counterparty: e.counterparty ?? null,
        })),
        ...msgRows.filter((m) => m.intent && m.intent !== 'OTHER').map((m) => ({
            id: m.id, source: PLATFORM_LABEL[m.platform] ?? m.platform, date: m.sent_at, summary: m.intent_summary || 'Message',
            amount: m.intent_amount ? Number(m.intent_amount) : null, direction: 'in' as const, counterparty: m.contact_name ?? null,
        })),
    ].sort((a, b) => Date.parse(b.date) - Date.parse(a.date)).slice(0, 8);

    const seen = new Set<string>();
    const contacts: Findings['contacts'] = [];
    const add = (name: string | null, role: 'customer' | 'supplier' | 'contact', source: string) => {
        const n = String(name || '').trim();
        if (!n || n.length > 80 || seen.has(n.toLowerCase())) return;
        seen.add(n.toLowerCase());
        contacts.push({ name: n, role, source });
    };
    for (const m of msgRows) add(m.contact_name, 'customer', PLATFORM_LABEL[m.platform] ?? m.platform);
    for (const e of emailRows) add(e.counterparty || nameOnly(e.from_address), e.direction === 'IN' ? 'customer' : e.direction === 'OUT' ? 'supplier' : 'contact', 'Gmail');

    const count = async (table: string, conn: string) => {
        const { count: c } = await supabase.from(table).select('id', { count: 'exact', head: true }).eq('connection_id', conn);
        return c ?? 0;
    };
    const sources: Findings['sources'] = await Promise.all([
        ...((econns.data ?? []) as any[]).map(async (c) => {
            const look = looks.get(c.id);
            const done = c.auth_mode === 'COMPOSIO' ? !!c.last_synced_at && !String(c.last_history_id ?? '').startsWith('PT:') : !!c.last_history_id;
            return {
                id: c.id, kind: 'gmail', label: c.email_address,
                state: (c.status === 'EXPIRED' || c.last_error ? 'error' : !look || look.state === 'running' ? 'looking' : done ? 'live' : 'syncing') as Findings['sources'][number]['state'],
                items: await count('inbound_emails', c.id), read: look?.read ?? 0, error: c.status === 'EXPIRED' ? 'Reconnect this mailbox' : c.last_error,
            };
        }),
        ...((mconns.data ?? []) as any[]).map(async (c) => {
            const look = looks.get(c.id);
            // Direct Pages and WhatsApp numbers are live from the start (webhook); a Quick-connect Page syncs on a timer.
            const done = c.auth_mode !== 'COMPOSIO' || !!c.last_synced_at;
            return {
                id: c.id, kind: String(c.platform).toLowerCase(), label: c.display_name || PLATFORM_LABEL[c.platform] || c.platform,
                state: (c.status === 'EXPIRED' || c.last_error ? 'error' : !look || look.state === 'running' ? 'looking' : done ? 'live' : 'syncing') as Findings['sources'][number]['state'],
                items: await count('messaging_messages', c.id), read: look?.read ?? 0, error: c.status === 'EXPIRED' ? 'Reconnect this account' : c.last_error,
            };
        }),
    ]);

    const profile = [...looks.values()].map((l) => l.profile).find((p) => p?.pictureUrl) ?? [...looks.values()].map((l) => l.profile).find(Boolean) ?? null;
    return { captured, contacts: contacts.slice(0, 12), sources, profile };
}
