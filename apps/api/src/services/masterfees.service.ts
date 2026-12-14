import axios from 'axios';
import { supabase } from '../lib/supabase';
import { isUnverified, isWalletAccountType, decideWalletMove, channelChanged, invoiceLinkChanged } from './ledgerCorrections/core';
import { hasManualMove, logCorrection } from './ledgerCorrections/ledgerCorrections.service';
import { collectPages } from './masterfees_paging';
import { ledgerService } from './ledger.service';
import { cashbookService } from './cashbook.service';
import { broadcastInvalidate } from '../lib/realtimeBroadcast';

/**
 * Master Fees integration.
 *
 * Master Fees is a sibling Blue Opus product for schools. It exposes a read-only
 * REST API of invoices, payments and balances. This service pulls that activity
 * into MoneyWise's double-entry GL on an ACCRUAL basis:
 *
 *   Invoice issued  →  Dr "Master Fees Receivables" (asset)   Cr school-fee income
 *                      (revenue recognised in P&L per fee category)
 *   Payment received → clears the receivable (Cr Master Fees Receivables).
 *
 * The subtlety is Lenco. MoneyWise's own periodic Lenco sync
 * (syncAllLencoTransactions) already ingests EVERY credit landing in an org's
 * linked `lenco_subaccount_id` as a generic cashbook inflow. So:
 *
 *   • SHARED Lenco account  — the fee payment is ALREADY in our books as an
 *     inflow. We must NOT post cash again; instead we RECLASSIFY that inflow's
 *     contra from Suspense → Master Fees Receivables (via ledgerService), which
 *     records the cash exactly once and clears the receivable.
 *   • SEPARATE Lenco account — MoneyWise never sees that cash, so we post it
 *     ourselves to a dedicated "Master Fees Collections (Lenco)" asset and clear
 *     the receivable.
 *
 * Every invoice/payment maps 1:1 to a GL journal (source_type='MASTERFEES') and
 * is tracked in `masterfees_records`, making re-sync idempotent and edits a
 * delete-and-rebuild — the same pattern as ledger.service.ts.
 */

const MF_ROOT = process.env.MASTERFEES_API_ROOT || 'https://dashboard.master-fees.com/api/v1';

/** Master Fees said "too many requests" (HTTP 429: 120 a minute per school). The sync stops cleanly and tries again after `retryAfterSeconds`. */
export class MasterFeesRateLimitError extends Error {
    constructor(public retryAfterSeconds: number, message?: string) {
        super(message || `Master Fees asked us to slow down. Trying again in ${retryAfterSeconds}s.`);
        this.name = 'MasterFeesRateLimitError';
    }
}
const SOURCE_TYPE = 'MASTERFEES';
const TOLERANCE = 0.005;

// System account codes for Master Fees postings (namespaced so they never clash
// with imported QuickBooks / onboarding accounts).
const CODE_RECEIVABLE = 'QB-MF-AR';
const CODE_COLLECTIONS = 'QB-MF-CASH';
const CODE_MANUAL_COLLECTIONS = 'QB-MF-MANUAL';
// Channel-specific manual collection accounts — see ledger.service.ts for the
// routing side. Master Fees' `payment_method` field carries real channel
// granularity (confirmed live: Blue Opus Academy has 'bank', 'mobile_money'
// AND 'manual' side by side), so we split manually-recorded payments by
// channel instead of dumping them all into one undifferentiated bucket.
const CODE_MANUAL_COLLECTIONS_BANK = 'QB-MF-MANUAL-BANK';
const CODE_MANUAL_COLLECTIONS_MOBILE = 'QB-MF-MANUAL-MOBILE';
const CODE_MANUAL_COLLECTIONS_OTHER = 'QB-MF-MANUAL-OTHER';
const CODE_GENERIC_INCOME = 'QB-MF-INC-GENERAL';

/**
 * Classify a manual Master Fees payment into an accounting channel, and — when
 * it's a bank payment with a specific bank identified — down to that exact
 * bank. Master Fees added `account_name` alongside `payment_method` after our
 * feature request; for 'bank'-channel payments it's populated ~98% of the time
 * with a real bank slug (confirmed live: 'zanaco', 'absa', 'stanchart',
 * 'natsave', 'atlas_mara', 'izb'). When known, we post to a dedicated GL
 * account for that specific bank (e.g. "Master Fees Manual — Zanaco") instead
 * of one generic "Bank" bucket — this is the double-entry the org actually
 * wants: Dr <specific bank> / Cr Master Fees Receivables.
 *
 * `key` is what gets persisted to cashbook_entries.mf_payment_channel and is
 * the exact string ledger.service.ts's resolveCashAccount() parses back out
 * to pick the GL account — keep the two in sync if this format changes.
 */
type ManualChannel = 'BANK' | 'MOBILE' | 'OTHER';
interface ManualChannelInfo {
    bucket: ManualChannel;
    bankSlug?: string;      // e.g. 'zanaco' — sanitized, used to build the account code
    bankDisplay?: string;   // e.g. 'Zanaco' — used in account name / label text
    key: string;            // persisted value: 'BANK:zanaco' | 'BANK' | 'MOBILE' | 'OTHER'
}
// A few observed slugs get a nicer display name; anything else falls back to a
// generic title-case of the slug so new banks need no code change.
const BANK_DISPLAY_OVERRIDES: Record<string, string> = {
    zanaco: 'Zanaco', absa: 'ABSA', stanchart: 'Standard Chartered', natsave: 'Natsave',
    atlas_mara: 'Atlas Mara', izb: 'Indo Zambia Bank', fnb: 'FNB', bancabc: 'BancABC',
};
function prettifyBankSlug(slug: string): string {
    if (BANK_DISPLAY_OVERRIDES[slug]) return BANK_DISPLAY_OVERRIDES[slug];
    return slug.split(/[_\s-]+/).filter(Boolean).map(w => w.length <= 3 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)).join(' ');
}
function classifyManualChannel(txn: { payment_method?: string; account_name?: string | null }): ManualChannelInfo {
    const pm = String(txn.payment_method || '').toLowerCase();
    if (pm.includes('bank')) {
        const raw = String(txn.account_name || '').trim().toLowerCase();
        // Guard against Master Fees' own data quirk (mobile-money slugs sometimes
        // land in account_name under payment_method='bank') — only treat it as a
        // real bank name if it doesn't look like a mobile money provider.
        const looksLikeMobile = /airtel|mtn|momo|mobile/.test(raw);
        if (raw && !looksLikeMobile) {
            const slug = raw.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
            if (slug) return { bucket: 'BANK', bankSlug: slug, bankDisplay: prettifyBankSlug(slug), key: `BANK:${slug}` };
        }
        return { bucket: 'BANK', key: 'BANK' }; // bank channel, but no specific bank named
    }
    if (pm.includes('mobile') || pm.includes('airtel') || pm.includes('mtn') || pm.includes('momo')) {
        return { bucket: 'MOBILE', key: 'MOBILE' };
    }
    return { bucket: 'OTHER', key: 'OTHER' }; // 'manual', 'cash', or anything unrecognised
}
const manualChannelLabel = (c: ManualChannelInfo) =>
    c.bankDisplay || (c.bucket === 'BANK' ? 'Bank' : c.bucket === 'MOBILE' ? 'Mobile Money' : 'Cash/Other');
/** Derive the GL account code for a specific bank slug — must match ledger.service.ts. */
const codeForBank = (slug: string) => `QB-MF-MANUAL-BANK-${slug.replace(/[^a-z0-9]/g, '').slice(0, 24).toUpperCase()}`;
const codeForCategory = (categoryId: string) =>
    `QB-MF-INC-${String(categoryId).replace(/[^a-zA-Z0-9]/g, '').slice(0, 24).toUpperCase()}`;

// ─────────────────────────────────────────────────────────────────────────────
// Per-bank external wallets (cashbook grouping) for manual payments.
//
// An org can create a dedicated `external_wallets` row for a specific bank
// (e.g. "Zanaco", "Natsave") so that bank's manual payments get their own
// wallet balance in the cashbook UI instead of landing in the single generic
// "Master Fees Manual" bucket. This is purely a cashbook_entries.account_type
// grouping concern — the GL journal already routes by mf_payment_channel
// (see ledger.service.ts's resolveCashAccount), so a wallet MUST have its
// `qb_account_id` pointed at the matching QB-MF-MANUAL-BANK-<slug> account for
// GL continuity to hold once account_type becomes that wallet's UUID.
// ─────────────────────────────────────────────────────────────────────────────
const normalizeBankName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const BANK_WALLET_CACHE_TTL_MS = 60_000;
const bankWalletCache = new Map<string, { map: Map<string, string>; fetchedAt: number }>();

async function getBankWalletMap(organizationId: string): Promise<Map<string, string>> {
    const cached = bankWalletCache.get(organizationId);
    if (cached && Date.now() - cached.fetchedAt < BANK_WALLET_CACHE_TTL_MS) return cached.map;

    const { data } = await supabase
        .from('external_wallets')
        .select('id, name, provider_name')
        .eq('organization_id', organizationId)
        .eq('provider_type', 'BANK');

    const map = new Map<string, string>();
    for (const w of data || []) {
        const key = normalizeBankName(w.provider_name || w.name);
        if (key) map.set(key, w.id);
    }
    bankWalletCache.set(organizationId, { map, fetchedAt: Date.now() });
    return map;
}

/**
 * Resolve the cashbook_entries.account_type a manual MF payment on this
 * channel should land in: a dedicated external wallet if the org has one for
 * this specific bank, otherwise the generic 'MASTERFEES_MANUAL' bucket.
 */
async function resolveManualAccountType(organizationId: string, channel: ManualChannelInfo): Promise<string> {
    if (channel.bucket !== 'BANK' || !channel.bankSlug) return 'MASTERFEES_MANUAL';
    const map = await getBankWalletMap(organizationId);
    return map.get(normalizeBankName(channel.bankDisplay || channel.bankSlug)) || 'MASTERFEES_MANUAL';
}

// ─────────────────────────────────────────────────────────────────────────────
// Types (defensive — the MF API varies field names slightly across resources).
// ─────────────────────────────────────────────────────────────────────────────
export interface MasterFeesConfig {
    schoolId: string;
    publicKey: string;
    baseUrl?: string;                // full `.../school/{id}/data` override
    lencoMode?: 'shared' | 'separate';
    lencoModeOverridden?: boolean;
    receivableAccountId?: string;
    collectionsAccountId?: string;
    categoryMap?: Record<string, { accountId: string; name: string }>;
    /** Income account for invoice lines/remainders with no fee category. When set (e.g. after merging the generic bucket into the org's own Tuition account) it is used instead of provisioning a separate "School Fees Income" account. */
    genericIncomeAccountId?: string;
    schoolName?: string;
    lastSyncedAt?: string;
    /** Timestamp of the most recent routine sync attempt (regardless of whether
     *  it found anything new) — drives the adaptive backoff below. */
    lastSyncAttemptAt?: string;
    /** Timestamp of the most recent sync that actually posted/reclassified a
     *  payment. Recency of this (not lastSyncAttemptAt) decides how eager the
     *  routine cron stays: an org with fresh activity gets checked every tick,
     *  a quiet org backs off, since Master Fees' API returns unsorted results
     *  and can't be paginated incrementally — every sync is a full walk. */
    lastSyncActivityAt?: string;
    /** Last time the incremental invoice pass completed (throttles it to INVOICE_DELTA_MIN_INTERVAL_MS). */
    lastInvoiceSyncAt?: string;
    lastStudentSyncAt?: string;
    /** Last time the cron TRIED the student mirror (success or not) — throttles retries so a failing org isn't hit every minute. */
    lastStudentSyncAttemptAt?: string;
    /** Automatic QuickBooks posting (masterfees_qb.service.ts). Absent/disabled = off. */
    qbAutoPost?: {
        enabled: boolean;
        /** Only items dated on/after this day are auto-posted (history is reconciled separately). YYYY-MM-DD */
        from: string;
        /** Optional. Invoices dated from this day up to `from` are LINKED to the QuickBooks invoice that already exists (never created, no payment is posted for
         *  them). Lets the Term 1 invoices that were imported from QuickBooks be tied to their QuickBooks invoices. YYYY-MM-DD */
        linkFrom?: string;
        /** Optional. Invoices dated on/after this day may be CREATED in QuickBooks when none exists (default: `from`). Term 3 onward is invoiced only in Master Fees /
         *  MoneyWise, so this is where creation should start; earlier invoices came from QuickBooks and are link-only. YYYY-MM-DD */
        createFrom?: string;
        /** Optional one-off list of owner-confirmed NEW students: the poster creates their QuickBooks customer (or maps to an existing one with exactly that name) and removes the entry. */
        createCustomers?: Array<{ student_id: string; name: string }>;
        /** Decide and log, but write nothing to QuickBooks or the database. */
        dryRun?: boolean;
        /** Max QuickBooks writes per cron tick. Default 8. */
        maxPerTick?: number;
        /** cashbook mf_payment_channel -> QuickBooks bank account id, e.g. {'BANK:zanaco':'63','LENCO':'1150040065'} */
        depositAccounts?: Record<string, string>;
    };
    lastSyncError?: string | null;
    /** Set when Master Fees answered 429: the routine sync stays quiet until this time (ISO). */
    rateLimitedUntil?: string | null;
    /** True when the most recent sync hit Master Fees' undocumented 1000-row
     *  API cap — see MF_ROW_CAP. Persisted so the "connected" status banner can
     *  keep showing the warning even outside the moment of the sync itself. */
    lastSyncTruncated?: boolean;
}

interface MFStudent {
    student_id?: string;
    gender?: string | null;
    date_of_enrollment?: string | null;
    full_name?: string;
    first_name?: string;
    last_name?: string;
    grade?: string;
    admission_number?: string;
}
// `category` is the tag MF actually returns per line item today (confirmed live,
// 2026-08-21) — a free-text string that is EITHER a real fee-category name
// ("Primary Phase", "Transport", ...) OR an older lowercase alias ("tuition",
// "transport", "canteen", "uniform", ...) OR the literal fallback "general"/
// "other" when MF itself has nothing better. It was never modeled here, so
// resolveItemCategory() below fell through to guessing from free-text
// descriptions for every item — the reason ~99.6% of Twalumbu's invoiced
// revenue (K2.22m of K2.23m) landed in one generic income account instead of
// split by category, even though MF had already fixed their side.
interface MFInvoiceItem { description?: string; amount?: number | string; fee_category_id?: string; category_id?: string; category?: string; }
interface MFInvoice {
    invoice_id: string;
    invoice_number?: string;
    status?: string;
    date_issued?: string;
    due_date?: string;
    total_amount?: number | string;
    paid_amount?: number | string;
    balance_due?: number | string;
    /** Academic term (1-3) and year this invoice belongs to. Returned by the
     *  API but previously unmodelled — it is the only reliable way to tell one
     *  term's tuition from another's when the amount and description repeat
     *  identically every term. */
    term?: number;
    year?: number;
    student?: MFStudent;
    items?: MFInvoiceItem[];
}
interface MFTransaction {
    transaction_id: string;
    reference?: string;
    amount?: number | string;
    payment_method?: string;
    // Added by Master Fees after our pagination/channel-detail support request:
    // the specific bank name behind a 'bank'-channel manual payment (e.g.
    // 'zanaco', 'absa', 'stanchart') — null for other channels or when the
    // school didn't record one.
    account_name?: string | null;
    source_payment_method?: string | null;
    status?: string;
    completed_at?: string;
    /** Not exposed by the MF API today (completed_at is the time the payment was keyed in, so back-dated manual payments land a day late). If MF adds any of these, they win over completed_at. */
    payment_date?: string;
    paid_at?: string;
    invoice_id?: string;
    /** Academic term/year this payment was recorded against — see MFInvoice. */
    term?: number;
    year?: number;
    student?: MFStudent;
}
interface MFFeeCategory { id?: string; category_id?: string; name?: string; amount?: number | string; price?: number | string; }

const num = (v: any): number => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
};
// Every org on this platform is Zambian (CAT, UTC+2, no DST) - see
// perf/architecture notes. Master Fees timestamps (`completed_at`,
// `date_issued`) come back as UTC ISO strings; slicing the first 10
// characters directly (the old implementation) reads off the UTC calendar
// date, which is WRONG for anything that happened 22:00-23:59:59 UTC -
// that's already past midnight in Zambia, so it must be dated the next day.
// Confirmed live: a payment completed at 2026-09-09T23:25:08Z (01:25 AM on
// the 10th in Zambia, matching the CSV wallet-history export and the
// mobile-money receipt's own embedded local timestamp) was being posted to
// cashbook_entries.date as 2026-09-09 - a full day off - by the old slice.
const ORG_TZ_OFFSET_MS = 2 * 60 * 60 * 1000;
const dateOnly = (v?: string): string => {
    const d = v ? new Date(v) : new Date();
    if (isNaN(d.getTime())) return String(v).slice(0, 10);
    return new Date(d.getTime() + ORG_TZ_OFFSET_MS).toISOString().slice(0, 10);
};
/** Real payment date when MF supplies one, else completed_at. */
const txnDate = (t: MFTransaction): string | undefined => t.payment_date || t.paid_at || t.completed_at;
const catId = (c: MFFeeCategory | MFInvoiceItem): string | undefined =>
    (c as any).id || (c as any).category_id || (c as any).fee_category_id;

// Older lowercase tags MF still emits on some items alongside the newer
// proper category names — confirmed live by sampling the full invoice corpus,
// 2026-08-21: every item.category value in the data is either one of the 7
// real category names, one of these legacy aliases, or the literal fallback
// "general"/"other". "discount" is deliberately excluded — it's a contra
// adjustment, not a fee category, and forcing it into one would misrepresent
// revenue by category.
const LEGACY_CATEGORY_ALIAS: Record<string, string> = {
    tuition: 'primary phase',
    transport: 'transport',
    canteen: 'canteen',
    uniform: 'uniforms',
    uniforms: 'uniforms',
    sports: 'sports activities',
    application: 'application forms',
};

// Description patterns that reliably identify a fee's category when MF gives
// us nothing better than the literal "general"/"other" fallback — each was
// validated against the live corpus by confirming every OTHER item sharing the
// same description pattern that DOES carry a real category tag agrees on this
// one (2026-08-21). "Educational Tour" is deliberately excluded: the corpus
// shows it mapped to three different real categories (School Tours, Application
// Forms, tuition) depending on context we can't see from the description alone,
// so guessing would risk misclassifying revenue rather than just leaving it
// generic.
const DESC_CATEGORY_HINTS: [RegExp, string][] = [
    [/tuition/i, 'primary phase'],
    [/\blunch\b|\bmeal\b/i, 'canteen'],
    [/application\s*form/i, 'application forms'],
    [/-\s*between\b/i, 'transport'], // bus-route naming: "CHS# - Between X & Y"
];

/**
 * Resolve an invoice line item to a real fee category, in priority order:
 * explicit fee_category_id/category_id -> MF's own item.category tag (direct
 * name match) -> description pattern (takes priority over legacy aliases so
 * that e.g. items tagged "tuition" but described "application form" resolve
 * correctly) -> legacy alias (last-resort for tag-only identification) ->
 * null (falls to the generic income bucket).
 */
function resolveItemCategory(item: MFInvoiceItem, categoriesByName: Map<string, MFFeeCategory>): MFFeeCategory | null {
    const explicitId = catId(item);
    if (explicitId) return { id: explicitId, name: undefined } as MFFeeCategory;

    const tag = String(item.category || '').trim().toLowerCase();

    // Tour and camp charges arrive tagged "tuition", "Application Forms" or "School Tours" for the same fee; book them all as tours.
    if (/educational\s*tour|camp\s*trip/i.test(String(item.description || ''))) {
        const tours = categoriesByName.get('school tours');
        if (tours) return tours;
    }

    // 1. Direct name match — if MF already gives us the exact category name, trust it.
    if (tag && tag !== 'general' && tag !== 'other') {
        const direct = categoriesByName.get(tag);
        if (direct) return direct;
    }

    // 2. Description patterns — checked BEFORE the legacy alias table so that items
    //    mistagged with a broad alias (e.g. "tuition") but whose description is more
    //    specific (e.g. "Application Form Fees") resolve to the right category.
    const desc = String(item.description || '').toLowerCase();
    for (const [pattern, categoryName] of DESC_CATEGORY_HINTS) {
        if (pattern.test(desc)) {
            const byDesc = categoriesByName.get(categoryName);
            if (byDesc) return byDesc;
        }
    }

    // 3. Legacy alias — last resort when the description gives no useful signal.
    if (tag && tag !== 'general' && tag !== 'other') {
        const aliased = LEGACY_CATEGORY_ALIAS[tag];
        if (aliased) {
            const byAlias = categoriesByName.get(aliased);
            if (byAlias) return byAlias;
        }
    }

    return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// REST client
// ─────────────────────────────────────────────────────────────────────────────
/** When the "pages overlap" notice was last logged, per list, so a standing API quirk does not repeat on every sync tick. */
const overlapWarnedAt = new Map<string, number>();

export class MasterFeesClient {
    private base: string;
    constructor(private config: MasterFeesConfig) {
        this.base = (config.baseUrl || `${MF_ROOT}/school/${config.schoolId}/data`).replace(/\/$/, '');
    }

    private async get<T = any>(path: string): Promise<T> {
        try {
            const resp = await axios.get(`${this.base}/${path}`, {
                headers: {
                    'X-MF-Public-Key': this.config.publicKey,
                    'Content-Type': 'application/json',
                },
                timeout: 20000,
            });
            return resp.data;
        } catch (err: any) {
            const status = err.response?.status;
            const body = err.response?.data;
            if (status === 429) {
                const wait = Number(err.response?.headers?.['retry-after']);
                throw new MasterFeesRateLimitError(Number.isFinite(wait) && wait > 0 ? Math.ceil(wait) : 60, body?.message);
            }
            if (status === 401) throw new Error('Master Fees rejected the public key (401). Check the key in the school API settings.');
            if (status === 403) throw new Error(body?.message || 'Master Fees API access is disabled. Enable the Endpoint Master Switch (and this resource) in the school API settings.');
            if (status === 404) throw new Error('Master Fees school not found (404). Check the School ID.');
            if (status === 405) throw new Error('Master Fees rejected the request method (405). Only GET is supported.');
            throw new Error(`Master Fees request failed${status ? ` (${status})` : ''}: ${body?.message || err.message}`);
        }
    }

    private list<T = any>(resp: any): T[] {
        const candidate = resp?.data ?? resp?.transactions ?? resp?.students ?? resp?.categories ?? resp;
        // A single-result response can arrive as a bare object rather than a one-item
        // array (observed on invoices' `items`); normalize the same way here.
        if (Array.isArray(candidate)) return candidate as T[];
        if (candidate && typeof candidate === 'object') return [candidate] as T[];
        return [];
    }

    /**
     * Walk `?page=1,2,3...` and return every distinct row. The page-walking rules (retry a failing page before treating it as the end,
     * de-duplicate overlapping pages, a short page ends the read, a failure on page 1 always propagates) live in masterfees_paging.ts, with
     * the reasons: Master Fees' pages overlap, and its "past the last page" answer (HTTP 500) looks exactly like a transient failure.
     *
     * Observed 2026-11-04 on Twalumbu: invoices = 1000+1000+1000+324 then a 500; transactions = 1000x4 + 362 then a 500 (4,362 rows, 4,267
     * distinct). maxPages (200) is a sanity ceiling, not an expected limit.
     */
    private async getPaginated<T extends Record<string, any> = any>(path: string, idKey: string | null = null): Promise<T[]> {
        // Retry-before-believing, de-duplication and overlap warnings live in masterfees_paging.ts (see its header for what Master Fees does).
        // Master Fees now answers each list with a `pagination` block (has_more, total): it says when a page is the last, so the read ends without
        // a request past the end, and a read that came up short of `total` is reported.
        let lastPagination: any = null;
        const result = await collectPages<T>(
            async (page) => { const resp = await this.get(`${path}?page=${page}`); lastPagination = resp?.pagination ?? null; return this.list<T>(resp); },
            idKey,
            {
                fatal: (e) => e instanceof MasterFeesRateLimitError,
                isLast: () => (typeof lastPagination?.has_more === 'boolean' ? lastPagination.has_more === false : undefined),
                onWarn: (m) => {
                    // The overlap is a standing quirk of their API (every call): say it once per half hour, not on every sync tick. Failures always log.
                    if (/repeated across overlapping pages/.test(m)) {
                        const last = overlapWarnedAt.get(path) ?? 0;
                        if (Date.now() - last < 30 * 60_000) return;
                        overlapWarnedAt.set(path, Date.now());
                    }
                    console.warn(`[MasterFees] ${path}: ${m}`);
                },
            },
        );
        const total = Number(lastPagination?.total);
        if (Number.isFinite(total) && !result.endedByError && result.rows.length < total) {
            console.warn(`[MasterFees] ${path}: received ${result.rows.length} distinct rows but Master Fees reports ${total}. The list may be incomplete this sync.`);
        }
        return result.rows;
    }

    /**
     * What MoneyWise itself wrote into Master Fees (the write API, docs/MASTERFEES_WRITE.md) comes back through the read feed: a payment's
     * reference is `MW<first 8 characters of the school id>-<our reference>` and an invoice is numbered `MW-<our reference>`. They are already
     * in MoneyWise's books, so the sync skips them instead of importing them a second time.
     */
    private isOurs(kind: 'reference' | 'invoice_number', value: unknown): boolean {
        const v = String(value ?? '');
        return kind === 'reference' ? v.toUpperCase().startsWith(`MW${this.config.schoolId.slice(0, 8)}-`.toUpperCase()) : v.startsWith('MW-');
    }

    async getSchoolMeta(): Promise<{ school_name?: string }> {
        const resp = await this.get('invoices').catch(() => this.get('students'));
        return { school_name: resp?.school_name };
    }
    async getStudents(): Promise<MFStudent[]> { return this.list(await this.get('students')); }
    async getInvoices(): Promise<MFInvoice[]> { return (await this.getPaginated<MFInvoice>('invoices', 'invoice_id')).filter((i) => !this.isOurs('invoice_number', i.invoice_number)); }
    async getTransactions(): Promise<MFTransaction[]> { return (await this.getPaginated<MFTransaction>('transactions', 'transaction_id')).filter((x) => !this.isOurs('reference', x.reference)); }
    /** The most recent records exactly as Master Fees lists them, for the "edit" list. One request, and not filtered: a payment or invoice MoneyWise wrote can be edited too. */
    async getRecent(resource: 'invoices' | 'transactions', limit = 50): Promise<any[]> { return this.list(await this.get(`${resource}?limit=${Math.min(Math.max(1, limit), 200)}&page=1`)); }
    async getFeeCategories(): Promise<MFFeeCategory[]> { return this.list(await this.get('fee-categories')); }
    async getBalances(): Promise<any[]> { return this.list(await this.get('summary/balances')); }
    async getPaymentsSummary(): Promise<any> { return this.get('summary/payments'); }
    async ping(): Promise<{ school_name?: string; categories: MFFeeCategory[] }> {
        // Cheapest validation that also warms the category map.
        const categories = await this.getFeeCategories().catch(() => [] as MFFeeCategory[]);
        const meta = await this.getSchoolMeta().catch(() => ({} as any));
        return { school_name: meta.school_name, categories };
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Integration config helpers
// ─────────────────────────────────────────────────────────────────────────────
async function getIntegrationRow(organizationId: string) {
    const { data } = await supabase
        .from('integrations')
        .select('id, config, updated_at, created_at')
        .eq('provider', SOURCE_TYPE)
        .eq('organization_id', organizationId)
        .maybeSingle();
    return data;
}

export async function getMasterFeesIntegration(organizationId: string): Promise<{ id: string; config: MasterFeesConfig } | null> {
    const row = await getIntegrationRow(organizationId);
    if (!row) return null;
    return { id: row.id, config: (row.config || {}) as MasterFeesConfig };
}

async function patchConfig(organizationId: string, patch: Partial<MasterFeesConfig>): Promise<MasterFeesConfig> {
    const row = await getIntegrationRow(organizationId);
    const merged = { ...((row?.config || {}) as MasterFeesConfig), ...patch };
    await supabase
        .from('integrations')
        .update({ config: merged, updated_at: new Date().toISOString() })
        .eq('provider', SOURCE_TYPE)
        .eq('organization_id', organizationId);
    return merged;
}

/**
 * Adaptive backoff for the routine per-minute sync cron. Master Fees' API
 * returns transactions in no chronological order and offers no "since"
 * filter, so every routine sync is a full walk regardless of how much is
 * actually new — there is no cheaper incremental fetch to do instead. The
 * lever we do have is *frequency*: an org that's actively collecting
 * payments gets checked every tick, one that's gone quiet backs off, so the
 * per-minute cron isn't burning a full API walk against every connected
 * school every minute forever regardless of whether anything changed.
 */
function getSyncIntervalMinutes(config: MasterFeesConfig): number {
    if (!config.lastSyncActivityAt) return 1; // never seen activity (or brand new) — stay eager
    const idleMin = (Date.now() - new Date(config.lastSyncActivityAt).getTime()) / 60_000;
    if (idleMin < 15) return 1;
    if (idleMin < 60) return 5;
    return 15;
}

/** Whether this org is due for another routine sync attempt, per the backoff above. */
export function isMasterFeesSyncDue(config: MasterFeesConfig): boolean {
    // Master Fees told us to slow down: stay quiet until the time it gave.
    if (config.rateLimitedUntil && Date.now() < new Date(config.rateLimitedUntil).getTime()) return false;
    if (!config.lastSyncAttemptAt) return true;
    const sinceAttemptMin = (Date.now() - new Date(config.lastSyncAttemptAt).getTime()) / 60_000;
    return sinceAttemptMin >= getSyncIntervalMinutes(config);
}

/** Records that a routine sync attempt happened, and whether it found real activity. */
export async function recordMasterFeesSyncAttempt(organizationId: string, foundActivity: boolean): Promise<void> {
    const now = new Date().toISOString();
    const patch: Partial<MasterFeesConfig> = { lastSyncAttemptAt: now };
    if (foundActivity) patch.lastSyncActivityAt = now;
    await patchConfig(organizationId, patch);
}

// ─────────────────────────────────────────────────────────────────────────────
// Sync lock — the cron fires a new sync-all invocation every minute regardless
// of whether the previous one finished. Once a sync actually does real work
// (posting many journals) instead of dying instantly to a timeout, two
// concurrent invocations for the same org race on postJournal's
// delete-then-insert pattern: one process's freshly-inserted journal header
// gets deleted out from under it by the other before its lines insert,
// producing duplicate-key/FK errors on every tick (confirmed live,
// 2026-08-18). Claim a lock via an atomic conditional UPDATE (single-row
// UPDATE...WHERE is atomic in Postgres, no session-scoped advisory lock
// needed) before starting; a concurrent tick that can't claim it backs off
// immediately rather than racing. 120s staleness auto-releases a lock left by
// a killed/crashed instance without needing manual intervention.
// ─────────────────────────────────────────────────────────────────────────────
const SYNC_LOCK_STALE_MS = 120_000;

async function acquireSyncLock(integrationId: string): Promise<boolean> {
    const staleBefore = new Date(Date.now() - SYNC_LOCK_STALE_MS).toISOString();
    const { data, error } = await supabase
        .from('integrations')
        .update({ sync_lock_at: new Date().toISOString() })
        .eq('id', integrationId)
        .or(`sync_lock_at.is.null,sync_lock_at.lt.${staleBefore}`)
        .select('id');
    if (error) {
        // PGRST204 / "column ... does not exist" means PostgREST's schema cache
        // hasn't picked up the sync_lock_at column yet (observed live, 2026-08-18:
        // NOTIFY pgrst + a follow-up DDL both failed to make it propagate within
        // 8+ minutes on this project). That's an infra-cache staleness condition,
        // not a real conflict signal — failing closed on it means NO sync ever
        // runs at all, which is strictly worse than the race it's meant to
        // prevent (that race is confirmed self-healing: no orphaned journals
        // resulted from it). Fail OPEN only for this specific, identifiable
        // cache-staleness error; any other unexpected error still fails closed.
        const staleCache = error.code === 'PGRST204' || /does not exist/i.test(error.message || '');
        if (staleCache) {
            console.warn('[MasterFees] Sync lock column not yet visible to PostgREST (schema cache staleness) — proceeding without the lock this tick.');
            return true;
        }
        console.error('[MasterFees] Failed to check/acquire sync lock:', error.message);
        return false; // fail safe: don't sync if we can't verify exclusivity
    }
    return !!(data && data.length > 0);
}

async function releaseSyncLock(integrationId: string): Promise<void> {
    await supabase.from('integrations').update({ sync_lock_at: null }).eq('id', integrationId);
}

/** Lock helpers for other Master Fees writers (QuickBooks auto-posting) so they never overlap a sync or each other. */
export const acquireMasterFeesLock = (integrationId: string) => acquireSyncLock(integrationId);
export const releaseMasterFeesLock = (integrationId: string) => releaseSyncLock(integrationId);
/** Heartbeat: long runs refresh the lock so it never goes stale (120s) mid-run. */
export async function touchMasterFeesLock(integrationId: string): Promise<void> {
    await supabase.from('integrations').update({ sync_lock_at: new Date().toISOString() }).eq('id', integrationId);
}

// ─────────────────────────────────────────────────────────────────────────────
// Account provisioning (idempotent upsert into `accounts` by (code, org))
// ─────────────────────────────────────────────────────────────────────────────
async function getOrCreateAccount(
    organizationId: string,
    spec: { code: string; name: string; type: string; subtype: string; description: string }
): Promise<string> {
    const { data: existing } = await supabase
        .from('accounts')
        .select('id')
        .eq('organization_id', organizationId)
        .eq('code', spec.code)
        .maybeSingle();
    if (existing) return existing.id;

    const { data, error } = await supabase
        .from('accounts')
        .insert({ ...spec, organization_id: organizationId, is_active: true })
        .select('id')
        .single();
    if (error || !data) {
        // A concurrent sync may have created it between our read and insert.
        const { data: retry } = await supabase
            .from('accounts')
            .select('id')
            .eq('organization_id', organizationId)
            .eq('code', spec.code)
            .maybeSingle();
        if (retry) return retry.id;
        throw new Error(`Failed to provision account ${spec.code}: ${error?.message}`);
    }
    return data.id;
}

async function getReceivableAccount(organizationId: string): Promise<string> {
    return getOrCreateAccount(organizationId, {
        code: CODE_RECEIVABLE,
        name: 'Master Fees Receivables',
        type: 'ASSET',
        subtype: 'Accounts Receivable',
        description: 'Outstanding school fees invoiced via Master Fees (invoiced less paid).',
    });
}

async function getCollectionsAccount(organizationId: string): Promise<string> {
    return getOrCreateAccount(organizationId, {
        code: CODE_COLLECTIONS,
        name: 'Master Fees Collections (Lenco)',
        type: 'ASSET',
        subtype: 'Bank',
        description: 'Fee collections received in a Lenco account separate from the MoneyWise wallet.',
    });
}

async function getManualCollectionsAccount(organizationId: string): Promise<string> {
    return getOrCreateAccount(organizationId, {
        code: CODE_MANUAL_COLLECTIONS,
        name: 'Master Fees Manual Collections',
        type: 'ASSET',
        subtype: 'Bank',
        description: 'School fee payments recorded manually in Master Fees (not processed through Lenco) — e.g. cash, bank or Airtel Money entered by staff. Legacy bucket for rows synced before per-channel accounts existed.',
    });
}

/**
 * Resolve (provisioning if needed) the GL account a manual payment's cash leg
 * should debit. When the specific bank is known (info.bankSlug set), that gets
 * its own dedicated account — e.g. "Master Fees Manual — Zanaco" — so the
 * balance sheet shows exactly which real-world bank account holds the cash,
 * not just a generic "Bank" bucket. Falls back to the channel-level bucket
 * when Master Fees didn't name a specific bank for this payment.
 */
async function getManualCollectionsAccountForChannel(organizationId: string, info: ManualChannelInfo): Promise<string> {
    if (info.bucket === 'BANK' && info.bankSlug) {
        return getOrCreateAccount(organizationId, {
            code: codeForBank(info.bankSlug),
            name: `Master Fees Manual — ${info.bankDisplay}`,
            type: 'ASSET',
            subtype: 'Bank',
            description: `School fee payments recorded manually in Master Fees via bank transfer/deposit into ${info.bankDisplay}.`,
        });
    }
    const spec = {
        BANK: { code: CODE_MANUAL_COLLECTIONS_BANK, name: 'Master Fees Manual Collections — Bank', description: 'School fee payments recorded manually in Master Fees via bank deposit/transfer (specific bank not identified by Master Fees).' },
        MOBILE: { code: CODE_MANUAL_COLLECTIONS_MOBILE, name: 'Master Fees Manual Collections — Mobile Money', description: 'School fee payments recorded manually in Master Fees via mobile money (Airtel/MTN).' },
        OTHER: { code: CODE_MANUAL_COLLECTIONS_OTHER, name: 'Master Fees Manual Collections — Cash/Other', description: 'School fee payments recorded manually in Master Fees with no specific bank/mobile channel given (cash, or unclassified).' },
    }[info.bucket];
    return getOrCreateAccount(organizationId, { ...spec, type: 'ASSET', subtype: 'Bank' });
}

/**
 * Resolve (creating if needed) the income account for a fee category and cache
 * the mapping in the integration config so the UI can show/edit it.
 */
async function getIncomeAccountForCategory(
    organizationId: string,
    config: MasterFeesConfig,
    category: { id?: string; name?: string } | null
): Promise<string> {
    const id = category ? catId(category as any) : undefined;
    const map = config.categoryMap || {};

    if (id && map[id]?.accountId) return map[id].accountId;
    if (!id && config.genericIncomeAccountId) return config.genericIncomeAccountId;

    const name = category?.name?.trim();
    const code = id ? codeForCategory(id) : CODE_GENERIC_INCOME;
    const accountId = await getOrCreateAccount(organizationId, {
        code,
        name: name ? `School Fees — ${name}` : 'School Fees Income',
        type: 'INCOME',
        subtype: 'Sales',
        description: 'School-fee revenue recognised from Master Fees invoices.',
    });

    if (id) {
        map[id] = { accountId, name: name || id };
        await patchConfig(organizationId, { categoryMap: map });
        config.categoryMap = map;
    }
    return accountId;
}

// ─────────────────────────────────────────────────────────────────────────────
// GL posting primitives (source_type = 'MASTERFEES')
// ─────────────────────────────────────────────────────────────────────────────
async function removeJournal(organizationId: string, sourceId: string): Promise<void> {
    await supabase
        .from('journal_entries')
        .delete()
        .eq('organization_id', organizationId)
        .eq('source_type', SOURCE_TYPE)
        .eq('source_id', sourceId);
}

/** Insert a balanced journal. Refuses to post if it does not balance. Returns journal id (or null when netted to nothing). */
async function postJournal(
    organizationId: string,
    opts: {
        sourceId: string;
        date: string;
        description: string;
        reference?: string;
        lines: { account_id: string; debit: number; credit: number }[];
    }
): Promise<string | null> {
    await removeJournal(organizationId, opts.sourceId);

    const lines = opts.lines
        .map(l => ({ account_id: l.account_id, debit: Number((l.debit || 0).toFixed(2)), credit: Number((l.credit || 0).toFixed(2)) }))
        .filter(l => l.debit > TOLERANCE || l.credit > TOLERANCE);

    const totalDebit = lines.reduce((s, l) => s + l.debit, 0);
    const totalCredit = lines.reduce((s, l) => s + l.credit, 0);
    if (lines.length < 2 || Math.abs(totalDebit - totalCredit) > TOLERANCE) {
        if (lines.length === 0) return null; // nothing to post (e.g. voided invoice)
        console.error(`[MasterFees] Refusing to post unbalanced journal for ${opts.sourceId} (Dr ${totalDebit} Cr ${totalCredit}).`);
        return null;
    }

    const { data: je, error: jeErr } = await supabase
        .from('journal_entries')
        .insert({
            organization_id: organizationId,
            entry_date: opts.date,
            description: opts.description,
            reference_number: opts.reference || null,
            source_type: SOURCE_TYPE,
            source_id: opts.sourceId,
        })
        .select('id')
        .single();
    if (jeErr || !je) {
        console.error(`[MasterFees] Failed to insert journal header for ${opts.sourceId}:`, jeErr?.message);
        return null;
    }

    const { error: lineErr } = await supabase
        .from('journal_lines')
        .insert(lines.map(l => ({ journal_entry_id: je.id, ...l })));
    if (lineErr) {
        console.error(`[MasterFees] Failed to insert journal lines for ${opts.sourceId}:`, lineErr.message);
        await supabase.from('journal_entries').delete().eq('id', je.id);
        return null;
    }
    return je.id;
}

async function upsertRecord(organizationId: string, integrationId: string, rec: {
    record_type: 'INVOICE' | 'PAYMENT';
    mf_id: string;
    mf_reference?: string | null;
    mf_invoice_id?: string | null;
    student_name?: string | null;
    grade?: string | null;
    fee_category_id?: string | null;
    amount: number;
    mf_status?: string | null;
    journal_entry_id?: string | null;
    cashbook_entry_id?: string | null;
    external_reference?: string | null;
    raw?: any;
}) {
    await supabase
        .from('masterfees_records')
        .upsert({
            organization_id: organizationId,
            integration_id: integrationId,
            ...rec,
            synced_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
        }, { onConflict: 'organization_id,record_type,mf_id' });
}

// ─────────────────────────────────────────────────────────────────────────────
// Posting: invoices (revenue recognition + receivable)
// ─────────────────────────────────────────────────────────────────────────────
const VOID_STATUSES = new Set(['void', 'voided', 'cancelled', 'canceled', 'deleted', 'draft']);

type PriorInvoiceRecord = { amount: number | string | null; mf_status: string | null; journal_entry_id: string | null; synced_at?: string | null };
type PriorPaymentRecord = { amount: number | string | null; mf_status: string | null; journal_entry_id: string | null; cashbook_entry_id: string | null; prior_account_name?: string | null; prior_payment_method?: string | null; prior_invoice_id?: string | null };
// Columns loaded for every already-synced payment. The two aliases are the channel Master Fees reported when we last synced it, so a later channel change is noticed.
const PRIOR_PAYMENT_COLUMNS = 'amount, mf_status, journal_entry_id, cashbook_entry_id, prior_account_name:raw->>account_name, prior_payment_method:raw->>payment_method, prior_invoice_id:mf_invoice_id';

/**
 * Batch-preload every already-synced record of a given type for an org into a
 * single lookup map. Used instead of a per-row `.maybeSingle()` idempotency
 * check — for an org with thousands of already-synced rows, checking each one
 * individually is thousands of sequential DB round trips per sync, which is
 * what blew every sync past Vercel's function timeout (confirmed live on
 * Twalumbu: ~2,600 rows/sync, stuck for over a week because every invocation
 * died mid-loop before completing a single pass). One bulk query + in-memory
 * lookup makes a no-op pass over already-synced data effectively free.
 */
async function loadPriorRecords<T>(organizationId: string, recordType: 'INVOICE' | 'PAYMENT', columns: string): Promise<Map<string, T>> {
    const map = new Map<string, T>();
    // PostgREST caps an unbounded select at 1,000 rows by default. Both invoices
    // (2,371+) and payments (1,638+) on Twalumbu already exceed that, so a single
    // unpaged call here silently drops everything past row #1,000 — those rows
    // then look "never synced" on every pass, and for payments (which are backed
    // by a real UNIQUE constraint on cashbook_entries.external_reference) that
    // means re-attempting an INSERT for an already-synced row, which fails with
    // "duplicate key value violates uniq_cashbook_inflow_per_reference" against
    // its own pre-existing entry. Confirmed live 2026-08-19: every retry hit the
    // identical set of transaction_ids past the 1,000 mark. Page through in full.
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
            .from('masterfees_records')
            .select(`mf_id, ${columns}`)
            .eq('organization_id', organizationId)
            .eq('record_type', recordType)
            // Deterministic order: offset paging over an unordered query can skip or
            // repeat rows when the cron upserts concurrently, making already-synced
            // payments look "never synced" (or hiding voids/edits from change detection).
            .order('mf_id', { ascending: true })
            .range(from, from + PAGE - 1);
        if (error) throw error;
        for (const row of data || []) map.set((row as any).mf_id, row as any);
        if (!data || data.length < PAGE) break;
    }
    return map;
}

async function postInvoice(
    organizationId: string,
    integrationId: string,
    config: MasterFeesConfig,
    invoice: MFInvoice,
    categoriesByName: Map<string, MFFeeCategory>,
    priorMap: Map<string, PriorInvoiceRecord>,
    force: boolean = false,
    /** When provided, status-only changes are collected here for a single
     *  batch update after the loop rather than issuing one DB call per invoice. */
    statusUpdateCollector?: Array<{ mf_id: string; status: string }>
): Promise<'posted' | 'skipped' | 'voided'> {
    const total = num(invoice.total_amount);
    const studentName = invoice.student?.full_name || [invoice.student?.first_name, invoice.student?.last_name].filter(Boolean).join(' ');
    const voided = VOID_STATUSES.has(String(invoice.status || '').toLowerCase());

    // Idempotency: skip when nothing material (amount / void-state) changed since
    // last sync. `mf_status` is deliberately EXCLUDED from this comparison — an
    // invoice's status moves pending → partial → complete purely as payments
    // arrive, with no effect on the journal (still Dr AR / Cr Income for the same
    // total). Treating a status change as "material" forced a full delete+rebuild
    // of every affected invoice's journal on every sync pass; with ~2,500 invoices
    // and payments constantly flipping their statuses, that alone consumed the
    // entire per-call time budget before the payments loop ever ran — the
    // confirmed cause of Twalumbu's payment sync stalling at ~50% coverage
    // (3,095 MF transactions vs. 1,546 synced) while invoices kept re-posting for
    // nothing. Status is still recorded — just via a cheap field update below,
    // not a journal rebuild.
    //
    // `force` bypasses this entirely — used by recategorizeMasterfeesInvoices()
    // to rebuild every invoice's journal against resolveItemCategory()'s new
    // category resolution without waiting for each invoice's amount/status to
    // change first. Never set true on the regular sync path.
    const prior = priorMap.get(invoice.invoice_id);
    if (!force && prior && Math.abs(num(prior.amount) - total) < TOLERANCE && !!prior.journal_entry_id === !voided) {
        if ((prior.mf_status || '') !== (invoice.status || '')) {
            if (statusUpdateCollector) {
                // Defer to caller for a single batch update — avoids one DB round
                // trip per invoice when hundreds of statuses change at once (e.g.
                // pending→complete as students pay), which was exhausting the time
                // budget before the payments loop could start.
                statusUpdateCollector.push({ mf_id: invoice.invoice_id, status: invoice.status || '' });
            } else {
                await supabase
                    .from('masterfees_records')
                    .update({ mf_status: invoice.status, synced_at: new Date().toISOString() })
                    .eq('organization_id', organizationId)
                    .eq('record_type', 'INVOICE')
                    .eq('mf_id', invoice.invoice_id);
            }
        }
        return 'skipped';
    }

    if (voided || total <= 0) {
        await removeJournal(organizationId, invoice.invoice_id);
        await upsertRecord(organizationId, integrationId, {
            record_type: 'INVOICE', mf_id: invoice.invoice_id, mf_reference: invoice.invoice_number,
            student_name: studentName, grade: invoice.student?.grade, amount: total, mf_status: invoice.status,
            journal_entry_id: null, raw: invoice,
        });
        return 'voided';
    }

    const receivableId = config.receivableAccountId || await getReceivableAccount(organizationId);

    // Credit income, split per fee category. Match each line item to a category by
    // explicit id, else by a case-insensitive substring of its description.
    // The API returns `items` as an array when an invoice has multiple line items,
    // but as a bare object (not array-wrapped) when it has exactly one — normalize
    // both shapes so a single-item invoice doesn't throw "not iterable".
    const rawItems = invoice.items;
    const items: MFInvoiceItem[] = Array.isArray(rawItems)
        ? rawItems
        : (rawItems && typeof rawItems === 'object' ? [rawItems as MFInvoiceItem] : []);
    const incomeByAccount = new Map<string, number>();
    let allocated = 0;
    for (const item of items) {
        const amt = num(item.amount);
        // Negative lines are discounts / prizes ("Three-Child Discount", "Wheel Prize: 15% off"). They MUST reduce income:
        // skipping them credited income at the gross figure while receivables were debited at the net total, so the journal
        // never balanced and the whole invoice was refused (21 invoices / 20 payments hit this, found 2026-10-13).
        if (Math.abs(amt) < TOLERANCE) continue;
        const category = resolveItemCategory(item, categoriesByName);
        const acct = await getIncomeAccountForCategory(organizationId, config, category);
        incomeByAccount.set(acct, (incomeByAccount.get(acct) || 0) + amt);
        allocated += amt;
    }
    // Any unallocated remainder (no items, or items that don't sum to the total)
    // goes to the generic school-fees income account so the journal balances.
    const remainder = Number((total - allocated).toFixed(2));
    if (remainder > TOLERANCE || incomeByAccount.size === 0) {
        const generic = await getIncomeAccountForCategory(organizationId, config, null);
        incomeByAccount.set(generic, (incomeByAccount.get(generic) || 0) + Math.max(remainder, incomeByAccount.size === 0 ? total : 0));
    }

    const lines = [
        { account_id: receivableId, debit: total, credit: 0 },
        // positive net = income credit; negative net (discounts) = income debit
        ...Array.from(incomeByAccount.entries()).map(([account_id, amt]) => (amt >= 0 ? { account_id, debit: 0, credit: amt } : { account_id, debit: -amt, credit: 0 })),
    ];

    const journalId = await postJournal(organizationId, {
        sourceId: invoice.invoice_id,
        date: dateOnly(invoice.date_issued),
        description: `Master Fees Invoice ${invoice.invoice_number || invoice.invoice_id.slice(0, 8)}${studentName ? ` — ${studentName}` : ''}`,
        reference: invoice.invoice_number,
        lines,
    });

    await upsertRecord(organizationId, integrationId, {
        record_type: 'INVOICE', mf_id: invoice.invoice_id, mf_reference: invoice.invoice_number,
        student_name: studentName, grade: invoice.student?.grade, amount: total, mf_status: invoice.status,
        journal_entry_id: journalId, raw: invoice,
    });
    return 'posted';
}

// ─────────────────────────────────────────────────────────────────────────────
// Posting: payments (clear the receivable — never double-count cash)
// ─────────────────────────────────────────────────────────────────────────────

/** Find a MoneyWise cashbook INFLOW that already represents this Master Fees payment. */
async function findExistingInflow(organizationId: string, reference?: string): Promise<any | null> {
    if (!reference) return null;
    const ref = reference.trim();
    const { data } = await supabase
        .from('cashbook_entries')
        .select('id, account_id, external_reference, description, wallet_id, status, debit')
        .eq('organization_id', organizationId)
        .eq('entry_type', 'INFLOW')
        .or(`external_reference.eq.${ref},description.ilike.%${ref}%`)
        .limit(1)
        .maybeSingle();
    return data || null;
}

// `payment_method` is NOT a reliable Lenco-vs-manual signal — verified against real
// data: transactions with an obviously staff-typed reference report payment_method
// as 'bank'/'mobile_money' just as often as 'manual' (it only describes which
// channel the parent supposedly used, not who recorded the payment). The reliable
// signal is the reference format itself. A genuine Lenco-processed collection gets
// an auto-generated "REF-<epoch-timestamp>-<n>" reference — pure numbers, nothing
// human-readable. Every other format seen is staff-constructed: "MAN-<timestamp>-
// <n>" and "SPLIT-<...>" from the manual "record payment" form, and "BNK-<name>-
// <n>" where <name> is literally the first 3 letters of the student's first name
// (e.g. "BNK-CHR-265252" for Chris Tembo) — a human typed that, a webhook wouldn't.
// Whitelist rather than blacklist: only the unambiguous REF- format counts as Lenco.
function isLencoProcessed(txn: MFTransaction): boolean {
    return String(txn.reference || '').toUpperCase().startsWith('REF-');
}

/**
 * Reverse a payment that Master Fees has since voided. Only entries MoneyWise
 * itself created are removed (account_type MASTERFEES/MASTERFEES_MANUAL, or a
 * per-bank wallet row tagged with mf_payment_channel). A row that is the real
 * Lenco wallet inflow (shared mode) or was matched to a bank statement is real
 * money — refuse and surface it for a human instead of deleting it.
 */
async function reversePostedPayment(
    organizationId: string,
    integrationId: string,
    txn: MFTransaction,
    prior: PriorPaymentRecord,
    studentName: string,
    amount: number
): Promise<void> {
    if (prior.cashbook_entry_id) {
        const { data: ce } = await supabase
            .from('cashbook_entries')
            .select('id, date, created_at, account_type, wallet_id, mf_payment_channel, bank_statement_reference')
            .eq('id', prior.cashbook_entry_id)
            .maybeSingle();
        if (ce) {
            const ours = ce.account_type === 'MASTERFEES' || ce.account_type === 'MASTERFEES_MANUAL' || !!ce.mf_payment_channel;
            if (!ours) throw new Error(`voided in Master Fees but cashbook row ${ce.id} is a real wallet inflow — needs manual review`);
            if (ce.bank_statement_reference) throw new Error(`voided in Master Fees but cashbook row ${ce.id} is bank-reconciled — needs manual review`);
            await ledgerService.removeForCashbookEntry(ce.id, organizationId);
            await supabase.from('cashbook_entries').delete().eq('id', ce.id).eq('organization_id', organizationId);
            await cashbookService.recalculateBalancesFrom(organizationId, ce.date, ce.created_at, ce.account_type, ce.wallet_id || undefined);
        } else {
            // The record points at a cashbook row that no longer exists, but its
            // derived journal can outlive it and keep counting in the books.
            await ledgerService.removeForCashbookEntry(prior.cashbook_entry_id, organizationId);
        }
    }
    // Payments posted by an earlier version wrote a journal directly (no cashbook row).
    await removeJournal(organizationId, txn.transaction_id);
    await upsertRecord(organizationId, integrationId, {
        record_type: 'PAYMENT', mf_id: txn.transaction_id, mf_reference: txn.reference, mf_invoice_id: txn.invoice_id,
        student_name: studentName, grade: txn.student?.grade, amount, mf_status: txn.status,
        journal_entry_id: null, cashbook_entry_id: null, external_reference: txn.reference, raw: txn,
    });
}

async function postPayment(
    organizationId: string,
    integrationId: string,
    config: MasterFeesConfig,
    txn: MFTransaction,
    priorMap: Map<string, PriorPaymentRecord>
): Promise<'posted' | 'reclassified' | 'deferred' | 'skipped' | 'reversed'> {
    const amount = num(txn.amount);
    if (amount <= 0) return 'skipped';
    const studentName = txn.student?.full_name || [txn.student?.first_name, txn.student?.last_name].filter(Boolean).join(' ');
    const status = String(txn.status || '').toLowerCase();
    const prior = priorMap.get(txn.transaction_id);

    // Voided in Master Fees AFTER we posted it: take the money back out of the
    // books. Without this the non-success early-return below left the entry (and
    // its revenue/AR effect) in place forever.
    if (VOID_STATUSES.has(status) && prior && (prior.cashbook_entry_id || prior.journal_entry_id) && !VOID_STATUSES.has(String(prior.mf_status || '').toLowerCase())) {
        await reversePostedPayment(organizationId, integrationId, txn, prior, studentName, amount);
        return 'reversed';
    }

    if (status && !['completed', 'complete', 'success', 'successful', 'paid'].includes(status)) return 'skipped';

    // The invoice link was changed at Master Fees after we synced this payment: keep MoneyWise's copy (mf_invoice_id + raw) in step. Record metadata only — the
    // cashbook entry and ledger are untouched, and anything already posted to QuickBooks stays as posted (the reconcile reports it if it now disagrees).
    if (prior && invoiceLinkChanged(prior, txn)) {
        await supabase.from('masterfees_records').update({ mf_invoice_id: txn.invoice_id ?? null, raw: txn, updated_at: new Date().toISOString() })
            .eq('organization_id', organizationId).eq('record_type', 'PAYMENT').eq('mf_id', txn.transaction_id);
        prior.prior_invoice_id = txn.invoice_id ?? null;
    }
    const unchanged = prior && Math.abs(num(prior.amount) - amount) < TOLERANCE;

    // Payment amount was edited in Master Fees — update the existing cashbook row in
    // place and re-derive its journal. Manual payments are always ours to edit. A
    // Lenco-processed payment is editable only when the row is one MoneyWise itself
    // created (separate mode, account_type 'MASTERFEES', not bank-reconciled); in
    // shared mode the row is the real wallet inflow from Lenco's own sync, which is
    // gateway-authoritative and must not be rewritten from Master Fees.
    const manualPayment = !isLencoProcessed(txn);
    let editable = false;
    if (!unchanged && prior?.cashbook_entry_id) {
        if (manualPayment) editable = true;
        else {
            const { data: own } = await supabase
                .from('cashbook_entries')
                .select('account_type, bank_statement_reference')
                .eq('id', prior.cashbook_entry_id)
                .maybeSingle();
            editable = own?.account_type === 'MASTERFEES' && !own.bank_statement_reference;
        }
    }
    if (editable && prior?.cashbook_entry_id) {
        // An entry parked as Unverified (no bank deposit behind it) is held at zero on purpose. An amount edit at Master Fees must not
        // resurrect it: just remember the new amount and leave the ledger alone. (If the column does not exist yet this reads as "not parked".)
        const { data: parked } = await supabase.from('cashbook_entries').select('verification_status').eq('id', prior.cashbook_entry_id).maybeSingle();
        if (isUnverified((parked as any) || {})) {
            await upsertRecord(organizationId, integrationId, {
                record_type: 'PAYMENT', mf_id: txn.transaction_id, mf_reference: txn.reference, mf_invoice_id: txn.invoice_id,
                student_name: studentName, grade: txn.student?.grade, amount, mf_status: txn.status,
                journal_entry_id: null, cashbook_entry_id: prior.cashbook_entry_id, external_reference: txn.reference, raw: txn,
            });
            return 'skipped';
        }
        const patch: Record<string, any> = { debit: amount };
        if (manualPayment) {
            const channel = classifyManualChannel(txn);
            await getManualCollectionsAccountForChannel(organizationId, channel);
            patch.mf_payment_channel = channel.key;
        }
        await supabase
            .from('cashbook_entries')
            .update(patch)
            .eq('id', prior.cashbook_entry_id);
        await ledgerService.repostForCashbookEntry(prior.cashbook_entry_id);
        const { data: ce } = await supabase
            .from('cashbook_entries')
            .select('date, created_at, account_type')
            .eq('id', prior.cashbook_entry_id)
            .maybeSingle();
        if (ce) {
            await cashbookService.recalculateBalancesFrom(organizationId, ce.date, ce.created_at, ce.account_type);
        }
        await upsertRecord(organizationId, integrationId, {
            record_type: 'PAYMENT', mf_id: txn.transaction_id, mf_reference: txn.reference, mf_invoice_id: txn.invoice_id,
            student_name: studentName, grade: txn.student?.grade, amount, mf_status: txn.status,
            journal_entry_id: null, cashbook_entry_id: prior.cashbook_entry_id, external_reference: txn.reference, raw: txn,
        });
        return 'posted';
    }

    // Already visible as a cashbook inflow (current posting path) and unchanged.
    if (unchanged && prior!.cashbook_entry_id) {
        // A payment synced before payment_method-based routing existed may be
        // parked in the wrong bucket (a 'manual' Master Fees payment posted to the
        // Lenco-separate MASTERFEES account instead of MASTERFEES_MANUAL). Fix the
        // account_type in place and let ledgerService re-derive the journal — never
        // touches a shared-mode reclassified real wallet row (account_type stays
        // whatever the wallet's own sync gave it, e.g. MONEYWISE_WALLET).
        const desiredType = isLencoProcessed(txn) ? 'MASTERFEES' : 'MASTERFEES_MANUAL';
        const { data: ce } = await supabase
            .from('cashbook_entries')
            .select('account_type, date, created_at, mf_payment_channel, bank_statement_reference')
            .eq('id', prior!.cashbook_entry_id)
            .maybeSingle();
        // A row carrying bank_statement_reference was classified by a real bank/
        // Lenco statement reconciliation, not guessed from the reference format —
        // that's authoritative and must not be silently reverted by this heuristic
        // on the next sync tick. Confirmed live: entries reclassified during a
        // statement reconciliation were flipped back to MASTERFEES_MANUAL within
        // a minute by exactly this branch, because their reference isn't in the
        // REF-<epoch> Lenco format the heuristic expects.
        if (ce && ce.bank_statement_reference) {
            return 'skipped';
        }
        if (ce && (ce.account_type === 'MASTERFEES' || ce.account_type === 'MASTERFEES_MANUAL') && ce.account_type !== desiredType) {
            const oldType = ce.account_type;
            if (desiredType === 'MASTERFEES_MANUAL') await getManualCollectionsAccount(organizationId);
            else await getCollectionsAccount(organizationId);
            await supabase.from('cashbook_entries').update({ account_type: desiredType }).eq('id', prior!.cashbook_entry_id);
            await ledgerService.repostForCashbookEntry(prior!.cashbook_entry_id);
            // Moving an entry between buckets leaves BOTH running-balance chains
            // stale from that point forward (the old one has a gap, the new one has
            // an unaccounted-for jump) — repostForCashbookEntry only fixes the GL
            // journal, not cashbook_entries.balance_after. Recompute both in full.
            await cashbookService.recalculateBalancesFrom(organizationId, ce.date, ce.created_at, oldType);
            await cashbookService.recalculateBalancesFrom(organizationId, ce.date, ce.created_at, desiredType);
        } else if (ce && ce.account_type === 'MASTERFEES_MANUAL' && !isLencoProcessed(txn)) {
            const channel = classifyManualChannel(txn);
            const resolvedAccountType = await resolveManualAccountType(organizationId, channel);

            if (resolvedAccountType !== 'MASTERFEES_MANUAL') {
                // The org has since created a dedicated wallet for this bank (e.g.
                // Zanaco, Natsave) — move this row off the generic bucket onto it,
                // same as the MASTERFEES<->MASTERFEES_MANUAL move above. The GL
                // journal is unaffected (still resolves via mf_payment_channel /
                // the wallet's qb_account_id to the same asset account), so no
                // repost is needed — only the two running-balance chains.
                await getManualCollectionsAccountForChannel(organizationId, channel);
                await supabase.from('cashbook_entries').update({
                    account_type: resolvedAccountType,
                    mf_payment_channel: channel.key,
                }).eq('id', prior!.cashbook_entry_id);
                await cashbookService.recalculateBalancesFrom(organizationId, ce.date, ce.created_at, 'MASTERFEES_MANUAL');
                await cashbookService.recalculateBalancesFrom(organizationId, ce.date, ce.created_at, resolvedAccountType);
            } else if (!ce.mf_payment_channel || ce.mf_payment_channel === 'BANK') {
                // Bucket already correct, but this row either predates per-channel
                // routing (null) or predates per-bank routing (generic 'BANK', from
                // before Master Fees started returning account_name) — tag/upgrade
                // and repost it in place so it moves onto its specific bank's account
                // (or the channel bucket, if still no specific bank is known).
                if (channel.key !== ce.mf_payment_channel) {
                    await getManualCollectionsAccountForChannel(organizationId, channel);
                    await supabase.from('cashbook_entries').update({ mf_payment_channel: channel.key }).eq('id', prior!.cashbook_entry_id);
                    await ledgerService.repostForCashbookEntry(prior!.cashbook_entry_id);
                }
            }
        } else if (ce && isWalletAccountType(ce.account_type) && !isLencoProcessed(txn)) {
            // Master Fees changed this payment's channel (e.g. Natsave → Zanaco bank). An entry already sitting on a per-bank wallet is not
            // covered by the bucket rules above, so it used to stay on the old bank forever. Move it — unless a person decided where it lives,
            // it was matched to a bank statement, or it is parked as Unverified (decideWalletMove).
            const channel = classifyManualChannel(txn);
            const resolved = await resolveManualAccountType(organizationId, channel);
            const { data: extra } = await supabase.from('cashbook_entries').select('status, verification_status').eq('id', prior!.cashbook_entry_id).maybeSingle();
            const decision = decideWalletMove({
                lencoProcessed: false, currentAccountType: ce.account_type, resolvedAccountType: resolved,
                hasBankStatementReference: !!ce.bank_statement_reference, unverified: isUnverified((extra as any) || {}),
                hasManualMove: await hasManualMove(prior!.cashbook_entry_id),
            });
            if (decision.move) {
                await getManualCollectionsAccountForChannel(organizationId, channel);
                const patch: Record<string, any> = { account_type: resolved, mf_payment_channel: channel.key };
                if ((extra as any)?.status === 'ACCOUNTED') patch.qb_resync_required = true;   // it is in QuickBooks under the old bank: flag, never edit QuickBooks here
                let { error: mvErr } = await supabase.from('cashbook_entries').update(patch).eq('id', prior!.cashbook_entry_id).eq('account_type', ce.account_type);
                if (mvErr && /qb_resync_required/.test(mvErr.message)) { delete patch.qb_resync_required; ({ error: mvErr } = await supabase.from('cashbook_entries').update(patch).eq('id', prior!.cashbook_entry_id).eq('account_type', ce.account_type)); }
                if (mvErr) throw new Error(`could not move ${txn.reference} to its new wallet: ${mvErr.message}`);
                await ledgerService.repostForCashbookEntry(prior!.cashbook_entry_id);          // the journal debits the new bank's asset account
                await cashbookService.recalculateBalancesFrom(organizationId, ce.date, ce.created_at, ce.account_type);
                await cashbookService.recalculateBalancesFrom(organizationId, ce.date, ce.created_at, resolved);
                // Remember the new channel so this payment stops being re-examined every tick.
                await upsertRecord(organizationId, integrationId, {
                    record_type: 'PAYMENT', mf_id: txn.transaction_id, mf_reference: txn.reference, mf_invoice_id: txn.invoice_id,
                    student_name: studentName, grade: txn.student?.grade, amount, mf_status: txn.status,
                    journal_entry_id: null, cashbook_entry_id: prior!.cashbook_entry_id, external_reference: txn.reference, raw: txn,
                });
                await logCorrection({ orgId: organizationId, entryId: prior!.cashbook_entry_id, field: 'account_type', oldValue: ce.account_type, newValue: resolved,
                    actionCode: 'SYNC_MOVE_WALLET', reason: 'Master Fees changed the payment channel', sourceRef: String(txn.reference || txn.transaction_id), actor: 'masterfees-sync' }).catch(() => undefined);
                return 'reclassified';
            }
            // Not moving (a person decided, it is statement-matched, parked, or already right): still remember the new channel, otherwise
            // the change detector would hand this payment back on every tick.
            await upsertRecord(organizationId, integrationId, {
                record_type: 'PAYMENT', mf_id: txn.transaction_id, mf_reference: txn.reference, mf_invoice_id: txn.invoice_id,
                student_name: studentName, grade: txn.student?.grade, amount, mf_status: txn.status,
                journal_entry_id: null, cashbook_entry_id: prior!.cashbook_entry_id, external_reference: txn.reference, raw: txn,
            });
        }
        return 'skipped';
    }
    // A payment posted by an EARLIER version of this integration that wrote a journal
    // directly (source_type='MASTERFEES') without a cashbook_entries row — invisible
    // in Inbox → Inflows. Clean up the orphaned journal so the code below can
    // re-post it the current way (as a real cashbook inflow); ledgerService will
    // derive an equivalent replacement journal from that new row.
    const needsBackfill = unchanged && prior!.journal_entry_id && !prior!.cashbook_entry_id;
    if (needsBackfill) {
        await removeJournal(organizationId, txn.transaction_id);
    }

    const receivableId = config.receivableAccountId || await getReceivableAccount(organizationId);
    const label = `Master Fees Payment ${txn.reference || txn.transaction_id.slice(0, 8)}${studentName ? ` — ${studentName}` : ''}`;

    // ── Not processed through Lenco (staff entered it manually in Master Fees) ──
    // There is no chance MoneyWise's own Lenco sync ever saw this cash, so it
    // always needs posting ourselves, regardless of the org's Lenco mode —
    // "shared vs separate" is a Lenco-account concept and doesn't apply here.
    if (!isLencoProcessed(txn)) {
        // Self-heal: a cashbook_entries row with this exact reference may already
        // exist but have no masterfees_records companion — an orphan left by an
        // earlier run that inserted the entry but was interrupted (crashed/killed)
        // before it could link the record. cashbook_entries.external_reference has
        // a real UNIQUE constraint for INFLOW rows (uniq_cashbook_inflow_per_
        // reference), so re-attempting the insert below would hard-fail forever —
        // confirmed live 2026-08-19: 8 Twalumbu payments from an Aug 10 run stuck
        // in exactly this state, failing on every sync since. If we find one, link
        // it instead of inserting a duplicate — no new cash, no new journal, just
        // the missing record.
        const orphan = await findExistingInflow(organizationId, txn.reference);
        if (orphan) {
            const alreadyLinked = await supabase
                .from('masterfees_records')
                .select('id')
                .eq('organization_id', organizationId)
                .eq('cashbook_entry_id', orphan.id)
                .maybeSingle();
            if (!alreadyLinked.data) {
                await upsertRecord(organizationId, integrationId, {
                    record_type: 'PAYMENT', mf_id: txn.transaction_id, mf_reference: txn.reference, mf_invoice_id: txn.invoice_id,
                    student_name: studentName, grade: txn.student?.grade, amount, mf_status: txn.status,
                    journal_entry_id: null, cashbook_entry_id: orphan.id, external_reference: txn.reference, raw: txn,
                });
                return 'posted';
            }
            // Reference is taken by a DIFFERENT, already-linked payment (a real
            // collision, not an orphan) — fall through and let the insert fail
            // loudly below rather than silently attaching to the wrong row.
        }

        const channel = classifyManualChannel(txn);
        await getManualCollectionsAccountForChannel(organizationId, channel); // ensure the contra-resolvable account exists
        const accountType = await resolveManualAccountType(organizationId, channel); // dedicated bank wallet if the org has one, else the generic bucket
        const manualLabel = `Master Fees Manual Payment (${manualChannelLabel(channel)}) ${txn.reference || txn.transaction_id.slice(0, 8)}${studentName ? ` — ${studentName}` : ''}`;
        const entry = await cashbookService.createEntry(organizationId, {
            date: dateOnly(txnDate(txn)),
            description: manualLabel,
            debit: amount,
            credit: 0,
            entry_type: 'INFLOW',
            status: 'COMPLETED',
            account_type: accountType,
            account_id: receivableId,
            external_reference: txn.reference || txn.transaction_id,
            mf_payment_channel: channel.key,
            skip_inflow_notification: needsBackfill,
            sender_name: studentName || null,
        } as any);
        await upsertRecord(organizationId, integrationId, {
            record_type: 'PAYMENT', mf_id: txn.transaction_id, mf_reference: txn.reference, mf_invoice_id: txn.invoice_id,
            student_name: studentName, grade: txn.student?.grade, amount, mf_status: txn.status,
            journal_entry_id: null, cashbook_entry_id: entry.id, external_reference: txn.reference, raw: txn,
        });
        return 'posted';
    }

    // ── Lenco-processed (bank / mobile money) — the shared-vs-separate account question applies ──
    const existingInflow = await findExistingInflow(organizationId, txn.reference);
    const shared = config.lencoMode === 'shared' || !!existingInflow;

    if (shared) {
        if (!existingInflow) {
            // Shared account but MoneyWise's Lenco sync hasn't ingested this credit
            // yet. Posting cash now would double-count once it arrives. Defer: record
            // the payment without a journal; the next sync cycle will reclassify the
            // inflow once it exists (both syncs run ~5 min).
            await upsertRecord(organizationId, integrationId, {
                record_type: 'PAYMENT', mf_id: txn.transaction_id, mf_reference: txn.reference, mf_invoice_id: txn.invoice_id,
                student_name: studentName, grade: txn.student?.grade, amount, mf_status: txn.status,
                journal_entry_id: null, cashbook_entry_id: null, external_reference: txn.reference, raw: txn,
            });
            return 'deferred';
        }
        // Reclassify the existing inflow's contra from Suspense → Receivable, and
        // relabel its description so it's identifiable as Master Fees revenue in
        // Inbox → Inflows (the account_type/wallet stays as-is — it's genuinely the
        // same MoneyWise wallet, not a separate cash bucket). Re-posting makes the
        // derived journal Dr Wallet / Cr Receivable, recording the cash once.
        if (existingInflow.account_id !== receivableId || existingInflow.description !== label) {
            await supabase
                .from('cashbook_entries')
                .update({ account_id: receivableId, status: 'ACCOUNTED', description: label })
                .eq('id', existingInflow.id);
            await ledgerService.repostForCashbookEntry(existingInflow.id);
        }
        await upsertRecord(organizationId, integrationId, {
            record_type: 'PAYMENT', mf_id: txn.transaction_id, mf_reference: txn.reference, mf_invoice_id: txn.invoice_id,
            student_name: studentName, grade: txn.student?.grade, amount, mf_status: txn.status,
            journal_entry_id: null, cashbook_entry_id: existingInflow.id, external_reference: txn.reference, raw: txn,
        });
        return 'reclassified';
    }

    // Separate Lenco account — MoneyWise's own Lenco sync never sees this cash, so
    // record it ourselves as a normal cashbook INFLOW (account_type='MASTERFEES',
    // labelled "Master Fees" in Inbox → Inflows) with the receivable as its contra
    // account. cashbookService.createEntry drives the existing ledgerService engine,
    // which derives the balanced journal (Dr Master Fees Collections / Cr
    // Receivable) automatically — same mechanism every other real cash movement uses.
    await getCollectionsAccount(organizationId); // ensure the contra-resolvable account exists
    const entry = await cashbookService.createEntry(organizationId, {
        date: dateOnly(txnDate(txn)),
        description: label,
        debit: amount,
        credit: 0,
        entry_type: 'INFLOW',
        status: 'COMPLETED',
        account_type: 'MASTERFEES',
        account_id: receivableId,
        external_reference: txn.reference || txn.transaction_id,
        // Backfilling a payment an earlier version already posted (directly to the
        // GL, invisibly) is not new money arriving — don't re-notify admins about
        // history. Genuinely new payments still get the normal "New Inflow" email.
        skip_inflow_notification: needsBackfill,
        sender_name: studentName || null,
    } as any);
    await upsertRecord(organizationId, integrationId, {
        record_type: 'PAYMENT', mf_id: txn.transaction_id, mf_reference: txn.reference, mf_invoice_id: txn.invoice_id,
        student_name: studentName, grade: txn.student?.grade, amount, mf_status: txn.status,
        journal_entry_id: null, cashbook_entry_id: entry.id, external_reference: txn.reference, raw: txn,
    });
    return 'posted';
}

// ─────────────────────────────────────────────────────────────────────────────
// Lenco-mode auto-detection
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Full wipe of everything Master Fees ever wrote for this org: the 65/72-row-scale
 * revenue-recognition journals, the cashbook inflows those payments posted (real
 * recorded cash — removing this changes the org's cash-in totals, not just its
 * integration config), and the sync-tracking rows. Used when an admin disconnects
 * with "remove data" instead of the default "keep it" — irreversible, so the
 * controller only calls this on an explicit opt-in.
 */
export async function purgeMasterFeesData(organizationId: string): Promise<{ cashbookEntries: number; journals: number; records: number }> {
    // 1. Cashbook inflows this integration created directly (account_type
    // MASTERFEES/MASTERFEES_MANUAL) — these carry real recorded cash, unlike the
    // MASTERFEES-source journals below which are pure revenue/receivable postings.
    const { data: entries } = await supabase
        .from('cashbook_entries')
        .select('id, date, created_at, account_type, wallet_id')
        .eq('organization_id', organizationId)
        .in('account_type', ['MASTERFEES', 'MASTERFEES_MANUAL']);

    const affectedChains = new Map<string, { date: string; created_at: string; account_type: string; wallet_id: string | null }>();
    for (const e of entries || []) {
        // Recalc must start from the EARLIEST row per (account_type, wallet_id)
        // chain, otherwise later balances are left stale after the delete.
        const key = `${e.account_type}:${e.wallet_id || ''}`;
        const cur = affectedChains.get(key);
        if (!cur || e.date < cur.date || (e.date === cur.date && e.created_at < cur.created_at)) {
            affectedChains.set(key, { date: e.date, created_at: e.created_at, account_type: e.account_type, wallet_id: e.wallet_id });
        }
    }

    for (const e of entries || []) {
        await ledgerService.removeForCashbookEntry(e.id, organizationId);
    }
    if (entries && entries.length > 0) {
        await supabase
            .from('cashbook_entries')
            .delete()
            .eq('organization_id', organizationId)
            .in('id', entries.map(e => e.id));
    }
    for (const chain of affectedChains.values()) {
        await cashbookService.recalculateBalancesFrom(organizationId, chain.date, chain.created_at, chain.account_type, chain.wallet_id || undefined);
    }

    // 2. Revenue-recognition / receivable journals posted directly (source_type
    // 'MASTERFEES') — no cashbook row, no cash impact, just GL entries.
    const { data: journals } = await supabase
        .from('journal_entries')
        .select('id')
        .eq('organization_id', organizationId)
        .eq('source_type', SOURCE_TYPE);
    if (journals && journals.length > 0) {
        await supabase.from('journal_lines').delete().in('journal_entry_id', journals.map(j => j.id));
        await supabase.from('journal_entries').delete().in('id', journals.map(j => j.id));
    }

    // 3. Sync-tracking rows.
    const { count: recordCount } = await supabase
        .from('masterfees_records')
        .select('id', { count: 'exact', head: true })
        .eq('organization_id', organizationId);
    await supabase.from('masterfees_records').delete().eq('organization_id', organizationId);

    void broadcastInvalidate(organizationId, [
        'cashbook-overview', 'cashbook-entries', 'cashbook-balance',
        'external-balances', 'cashbook-recent', 'inflows', 'wallets',
    ]);

    return { cashbookEntries: entries?.length || 0, journals: journals?.length || 0, records: recordCount || 0 };
}

export async function detectLencoMode(organizationId: string, client: MasterFeesClient): Promise<'shared' | 'separate'> {
    // No linked Lenco subaccount at all → MoneyWise can't be seeing MF's cash.
    const { data: org } = await supabase
        .from('organizations')
        .select('lenco_subaccount_id')
        .eq('id', organizationId)
        .maybeSingle();
    if (!org?.lenco_subaccount_id) return 'separate';

    // Heuristic: if any recent MF payment reference already matches an existing
    // MoneyWise inflow, the two products share the Lenco account.
    try {
        const txns = (await client.getTransactions()).filter(t => (t.payment_method || '').toLowerCase() === 'lenco');
        for (const t of txns.slice(0, 25)) {
            if (await findExistingInflow(organizationId, t.reference)) return 'shared';
        }
    } catch { /* fall through to default */ }
    return 'separate';
}

// ─────────────────────────────────────────────────────────────────────────────
// Sync orchestration
// ─────────────────────────────────────────────────────────────────────────────
// Master Fees originally capped invoices/transactions/ledger at exactly 1000
// rows per call with no pagination — fixed on their side 2026-08 (confirmed
// live: ?page=N now returns real, distinct pages; MasterFeesClient.getPaginated
// walks all of them). This constant now only guards the client's MAX_PAGES
// safety ceiling (200 pages = 200,000 rows) — hitting it would mean either a
// school with a genuinely enormous record count, or their pagination not
// terminating as expected; either way it's worth surfacing rather than
// silently truncating again.
const MF_ROW_CAP = 200_000;

export interface SyncSummary {
    invoices: { posted: number; skipped: number; voided: number };
    payments: { posted: number; reclassified: number; deferred: number; skipped: number; reversed?: number };
    errors: string[];
    /** True when invoices and/or transactions hit the pagination safety
     *  ceiling this sync — see MF_ROW_CAP. Should be rare/never in practice
     *  now that Master Fees' pagination works. */
    truncated: boolean;
}

/**
 * @param deadline  Wall-clock time (ms since epoch) past which this call should
 *   stop starting new work and return, leaving the rest for the next cron tick.
 *   Each already-posted record is committed immediately (not batched in one
 *   transaction), so stopping early is safe — nothing is left half-written, and
 *   the batch-preloaded priorMap makes the next tick's re-pass over already-done
 *   rows cheap. Defaults to 35s from now, leaving headroom under Vercel's
 *   45s function timeout for the fee-category + invoice/transaction fetches
 *   that happen before either loop starts.
 */
// ─────────────────────────────────────────────────────────────────────────────
// Students → CRM
// ─────────────────────────────────────────────────────────────────────────────
const STUDENT_SYNC_MIN_INTERVAL_MS = 6 * 60 * 60_000;

/**
 * Mirror Master Fees students into the org's CRM (`customers`), keyed on
 * (org, 'MASTERFEES', student_id) so re-runs update rather than duplicate.
 * MF exposes no guardian phone/email, so rows carry name + admission no. + grade
 * in notes. Existing CRM rows are never overwritten except ones this sync owns.
 */
export async function syncStudentsToCrm(organizationId: string): Promise<{ created: number; updated: number; unchanged: number }> {
    const integration = await getMasterFeesIntegration(organizationId);
    if (!integration) throw new Error('Master Fees is not connected for this organization.');
    const students = (await new MasterFeesClient(integration.config).getStudents()).filter(st => st.student_id && (st.full_name || st.first_name));

    const existing = new Map<string, { id: string; name: string; notes: string | null }>();
    for (let o = 0; ; o += 1000) {
        const { data, error } = await supabase.from('customers').select('id, external_id, name, notes')
            .eq('organization_id', organizationId).eq('external_source', 'MASTERFEES').order('id').range(o, o + 999);
        if (error) throw new Error(`CRM lookup failed (is migration 20261020120000 applied?): ${error.message}`);
        (data ?? []).forEach(r => existing.set(r.external_id, r));
        if ((data ?? []).length < 1000) break;
    }

    const out = { created: 0, updated: 0, unchanged: 0 };
    const inserts: any[] = [];
    for (const st of students) {
        const name = (st.full_name || `${st.first_name ?? ''} ${st.last_name ?? ''}`).replace(/\s+/g, ' ').trim();
        const notes = `Master Fees student${st.admission_number ? ` · Adm ${st.admission_number}` : ''}${st.grade ? ` · ${st.grade}` : ''}`;
        const prior = existing.get(st.student_id!);
        if (!prior) { inserts.push({ organization_id: organizationId, name, notes, status: 'ACTIVE', external_source: 'MASTERFEES', external_id: st.student_id }); continue; }
        if (prior.name === name && prior.notes === notes) { out.unchanged++; continue; }
        const { error } = await supabase.from('customers').update({ name, notes, updated_at: new Date().toISOString() }).eq('id', prior.id);
        if (error) throw new Error(error.message);
        out.updated++;
    }
    for (let i = 0; i < inserts.length; i += 200) {
        const { error } = await supabase.from('customers').insert(inserts.slice(i, i + 200));
        if (error) throw new Error(error.message);
        out.created += Math.min(200, inserts.length - i);
    }
    await patchConfig(organizationId, { lastStudentSyncAt: new Date().toISOString() });
    return out;
}

/** True when the automatic student mirror is due for this org (never attempted, or last attempt/success older than the throttle). */
export function isStudentSyncDue(config: MasterFeesConfig, now = Date.now()): boolean {
    const stamps = [config.lastStudentSyncAt, config.lastStudentSyncAttemptAt].filter(Boolean).map(t => new Date(t as string).getTime()).filter(n => !Number.isNaN(n));
    if (stamps.length === 0) return true;
    return now - Math.max(...stamps) > STUDENT_SYNC_MIN_INTERVAL_MS;
}

/**
 * Cron entry for the student→CRM mirror. The routine cron runs payments-only
 * (syncMasterfeesPayments), so without this the CRM only got students when someone
 * clicked "Sync Now". Stamps the attempt first so a failing org retries every 6h, not
 * every minute. Never throws — the money sync must not depend on it.
 */
export async function syncStudentsToCrmIfDue(organizationId: string, config: MasterFeesConfig): Promise<{ ran: boolean; created?: number; updated?: number; unchanged?: number; error?: string }> {
    if (!isStudentSyncDue(config)) return { ran: false };
    try {
        await patchConfig(organizationId, { lastStudentSyncAttemptAt: new Date().toISOString() });
        const r = await syncStudentsToCrm(organizationId);
        return { ran: true, ...r };
    } catch (e: any) {
        console.error(`[MasterFees] student CRM sync failed for ${organizationId}: ${e.message}`);
        return { ran: true, error: e.message };
    }
}

export async function syncMasterfees(organizationId: string, deadline: number = Date.now() + 35_000): Promise<SyncSummary> {
    const integration = await getMasterFeesIntegration(organizationId);
    if (!integration) throw new Error('Master Fees is not connected for this organization.');

    if (!(await acquireSyncLock(integration.id))) {
        return {
            invoices: { posted: 0, skipped: 0, voided: 0 },
            payments: { posted: 0, reclassified: 0, deferred: 0, skipped: 0 },
            errors: ['Skipped — a sync for this org is already in progress (concurrent cron tick).'],
            truncated: false,
        };
    }

    try {
        const summary = await runMasterfeesSync(organizationId, integration, deadline);
        // Student→CRM mirror is best-effort and throttled; it must never fail the money sync.
        const last = integration.config.lastStudentSyncAt;
        if (!last || Date.now() - new Date(last).getTime() > STUDENT_SYNC_MIN_INTERVAL_MS) {
            try { await syncStudentsToCrm(organizationId); } catch (e: any) { summary.errors.push(`Student CRM sync: ${e.message}`); }
        }
        return summary;
    } finally {
        await releaseSyncLock(integration.id);
    }
}

const INVOICE_DELTA_MIN_INTERVAL_MS = 5 * 60_000;

/**
 * Incremental invoice sync for the routine cron.
 *
 * Why this exists: on 2026-09-02 the cron was made payments-only because the FULL sync
 * re-walked every already-synced invoice from the top on each pass and starved the payments
 * loop of its time budget. The side effect was that invoices were then only ever synced
 * when someone pressed "Sync Now" — after the 2026-09-21 cutover nobody did, so 572 invoices
 * (K830k) never reached MoneyWise while their PAYMENTS kept arriving and clearing a
 * receivable that had never been debited.
 *
 * This keeps the cheap property (an in-memory diff against masterfees_records, one bulk
 * query, zero per-invoice DB work for unchanged invoices) and only posts what actually
 * needs posting: new invoices, amount changes, and void-state changes. Status-only changes
 * are flushed as grouped updates, exactly like the full sync.
 */
async function syncInvoicesDelta(
    organizationId: string,
    integrationId: string,
    config: MasterFeesConfig,
    client: MasterFeesClient,
    summary: SyncSummary,
    deadline: number,
    opts: { force?: boolean } = {}
): Promise<void> {
    if (!opts.force && config.lastInvoiceSyncAt && Date.now() - new Date(config.lastInvoiceSyncAt).getTime() < INVOICE_DELTA_MIN_INTERVAL_MS) return;
    try {
        const invoices = await client.getInvoices();
        if (invoices.length >= MF_ROW_CAP) { summary.truncated = true; summary.errors.push(`invoices: Hit the ${MF_ROW_CAP.toLocaleString()}-record pagination safety ceiling.`); }
        const priorMap = await loadPriorRecords<PriorInvoiceRecord>(organizationId, 'INVOICE', 'amount, mf_status, journal_entry_id');
        const needsWork = (inv: MFInvoice): boolean => {
            const p = priorMap.get(inv.invoice_id);
            if (!p) return true;
            const total = num(inv.total_amount);
            const voided = VOID_STATUSES.has(String(inv.status || '').toLowerCase());
            const expectJournal = !(voided || total <= 0);
            if (Math.abs(num(p.amount) - total) >= TOLERANCE || !!p.journal_entry_id !== expectJournal) return true;
            return (p.mf_status || '') !== (inv.status || '');
        };
        const queue = invoices.filter(needsWork);
        if (queue.length === 0) { await patchConfig(organizationId, { lastInvoiceSyncAt: new Date().toISOString() }); return; }

        const categoriesByName = new Map<string, MFFeeCategory>();
        try {
            for (const c of await client.getFeeCategories()) {
                if (c.name) categoriesByName.set(c.name.trim().toLowerCase(), c);
                await getIncomeAccountForCategory(organizationId, config, c);
            }
        } catch (err: any) { summary.errors.push(`fee-categories: ${err.message}`); }

        const statusUpdates: Array<{ mf_id: string; status: string }> = [];
        let handled = 0; let deferred = false;
        for (const inv of queue) {
            if (Date.now() > deadline) { deferred = true; break; }
            try {
                const r = await postInvoice(organizationId, integrationId, config, inv, categoriesByName, priorMap, false, statusUpdates);
                summary.invoices[r]++;
            } catch (err: any) { summary.errors.push(`invoice ${inv.invoice_id}: ${err.message}`); }
            handled++;
        }
        const byStatus = new Map<string, string[]>(); for (const u of statusUpdates) (byStatus.get(u.status) ?? byStatus.set(u.status, []).get(u.status)!).push(u.mf_id);
        const now = new Date().toISOString();
        for (const [status, ids] of byStatus) for (let i = 0; i < ids.length; i += 200)
            await supabase.from('masterfees_records').update({ mf_status: status, synced_at: now }).eq('organization_id', organizationId).eq('record_type', 'INVOICE').in('mf_id', ids.slice(i, i + 200));
        if (deferred) summary.errors.push(`invoices: time budget reached — ${queue.length - handled} invoices deferred to the next cycle.`);
        else await patchConfig(organizationId, { lastInvoiceSyncAt: new Date().toISOString() });
        if (summary.invoices.posted + summary.invoices.voided > 0) void broadcastInvalidate(organizationId, ['cashbook-overview', 'wallets']);
    } catch (err: any) {
        summary.errors.push(`invoices: ${err.message}`);
    }
}

/**
 * Invoices-only sync (ignores the 5-minute throttle). Same lock and same posting code as the
 * routine pass — use it to catch up after an outage without touching payments.
 */
export async function syncMasterfeesInvoices(organizationId: string, deadline: number = Date.now() + 35_000): Promise<SyncSummary> {
    const integration = await getMasterFeesIntegration(organizationId);
    if (!integration) throw new Error('Master Fees is not connected for this organization.');
    const summary: SyncSummary = {
        invoices: { posted: 0, skipped: 0, voided: 0 },
        payments: { posted: 0, reclassified: 0, deferred: 0, skipped: 0 },
        errors: [], truncated: false,
    };
    if (!(await acquireSyncLock(integration.id))) { summary.errors.push('Skipped — a sync for this org is already in progress (concurrent cron tick).'); return summary; }
    try {
        const config = integration.config;
        if (!config.receivableAccountId) { config.receivableAccountId = await getReceivableAccount(organizationId); await patchConfig(organizationId, { receivableAccountId: config.receivableAccountId }); }
        await syncInvoicesDelta(organizationId, integration.id, config, new MasterFeesClient(config), summary, deadline, { force: true });
    } finally { await releaseSyncLock(integration.id); }
    return summary;
}

/**
 * Payments-only sync, with an optional "just the gap" filter.
 *
 * The full sync walks invoices before payments (invoices create the receivable
 * payments clear, so that order matters on a cold start). But the MF feed comes
 * back in a stable order, so on a school with a large backlog every pass re-walks
 * the same already-synced invoices from the top and the time budget is gone
 * before the payments loop is reached — payments then never converge. Twalumbu
 * sat at 1,546 of 3,095 transactions this way while its invoices were 95% done.
 *
 * Once invoices are substantially posted, the receivables those payments need
 * already exist, so the invoice phase is pure overhead. This entry point skips it
 * and — with `onlyMissing` — diffs the MF feed against masterfees_records first,
 * so we only spend the budget on transactions we have never posted rather than
 * re-deciding "skip" for thousands we already have.
 *
 * `onlyMissing` deliberately matches on presence, not content: it will not pick
 * up an amount edit to an already-synced payment. That is what the full sync is
 * for. Use this to close a gap, not as a replacement for syncMasterfees.
 */
export async function syncMasterfeesPayments(
    organizationId: string,
    deadline: number = Date.now() + 35_000,
    opts: { onlyMissing?: boolean; onlyTransactionIds?: Set<string>; includeInvoices?: boolean } = {}
): Promise<SyncSummary> {
    const integration = await getMasterFeesIntegration(organizationId);
    if (!integration) throw new Error('Master Fees is not connected for this organization.');

    if (!(await acquireSyncLock(integration.id))) {
        return {
            invoices: { posted: 0, skipped: 0, voided: 0 },
            payments: { posted: 0, reclassified: 0, deferred: 0, skipped: 0 },
            errors: ['Skipped — a sync for this org is already in progress (concurrent cron tick).'],
            truncated: false,
        };
    }

    const summary: SyncSummary = {
        invoices: { posted: 0, skipped: 0, voided: 0 },
        payments: { posted: 0, reclassified: 0, deferred: 0, skipped: 0 },
        errors: [],
        truncated: false,
    };

    try {
        const config = integration.config;
        const client = new MasterFeesClient(config);

        if (!config.receivableAccountId) {
            config.receivableAccountId = await getReceivableAccount(organizationId);
            await patchConfig(organizationId, { receivableAccountId: config.receivableAccountId });
        }

        // Invoices FIRST, incrementally: only new / amount-changed / voided invoices are posted
        // (see syncInvoicesDelta), cheap enough for the routine tick, and the receivable exists
        // before payments clear it. Throttled by INVOICE_DELTA_MIN_INTERVAL_MS.
        if (opts.includeInvoices) {
            await syncInvoicesDelta(organizationId, integration.id, config, client, summary, deadline);
        }

        const transactions = await client.getTransactions();
        if (transactions.length >= MF_ROW_CAP) {
            summary.truncated = true;
            summary.errors.push(`transactions: Hit the ${MF_ROW_CAP.toLocaleString()}-record pagination safety ceiling — this school may have more transactions than we fetched this sync. Contact us if this persists.`);
        }

        const priorMap = await loadPriorRecords<PriorPaymentRecord>(
            organizationId, 'PAYMENT', PRIOR_PAYMENT_COLUMNS
        );

        // onlyMissing still has to notice changes to payments we already hold: a
        // void, a re-activation, or an edited amount at Master Fees. All three are
        // pure in-memory comparisons against the preloaded priorMap, so this stays cheap.
        const isVoidStatus = (v: any) => VOID_STATUSES.has(String(v || '').toLowerCase());
        const changedAtSource = (t: MFTransaction): boolean => {
            const p = priorMap.get(t.transaction_id);
            if (!p) return true;
            const liveVoid = isVoidStatus(t.status);
            const priorVoid = isVoidStatus(p.mf_status);
            if (liveVoid) return !priorVoid && !!(p.cashbook_entry_id || p.journal_entry_id);
            if (priorVoid) return true;
            if (channelChanged(p, t)) return true;   // e.g. Finance moved a payment from Natsave to Zanaco at Master Fees
            if (invoiceLinkChanged(p, t)) return true;   // Finance linked / re-linked / unlinked it to an invoice at Master Fees
            return num(t.amount) > 0 && Math.abs(num(p.amount) - num(t.amount)) >= TOLERANCE;
        };
        let queue = opts.onlyMissing
            ? transactions.filter(changedAtSource)
            : transactions;
        // Scope to an explicit, pre-identified set of transaction_ids — for a
        // targeted backfill (e.g. "just this recent gap") without touching the
        // rest of whatever else onlyMissing would otherwise pick up (a large
        // historical backlog can span many months and thousands of rows).
        if (opts.onlyTransactionIds) {
            queue = queue.filter(t => opts.onlyTransactionIds!.has(t.transaction_id));
        }

        let deferredByBudget = false;
        for (const txn of queue) {
            if (Date.now() > deadline) { deferredByBudget = true; break; }
            try {
                const r = await postPayment(organizationId, integration.id, config, txn, priorMap);
                summary.payments[r] = (summary.payments[r] ?? 0) + 1;
            } catch (err: any) {
                summary.errors.push(`payment ${txn.transaction_id}: ${err.message}`);
            }
        }

        if (deferredByBudget) {
            summary.errors.push('Time budget reached — remaining records deferred to the next sync cycle.');
        }

        void broadcastInvalidate(organizationId, [
            'cashbook-overview', 'cashbook-entries', 'cashbook-balance',
            'external-balances', 'inflows', 'wallets',
        ]);
    } catch (err: any) {
        summary.errors.push(`transactions: ${err.message}`);
    } finally {
        await releaseSyncLock(integration.id);
    }

    return summary;
}

/**
 * One-off ops entry point: rebuild every already-posted invoice's journal
 * using resolveItemCategory()'s new resolution (item.category tag + legacy
 * aliases + description hints), instead of leaving revenue that was posted
 * before this fix sitting in the one generic "School Fees Income" bucket.
 *
 * Confirmed live, 2026-08-21: before this fix, K2,219,907.67 of Twalumbu's
 * K2,227,708 in invoiced MASTERFEES revenue (99.6%) was posted to the generic
 * bucket because the old matching logic only ever guessed from free-text
 * descriptions and never read the `category` field MF actually returns.
 *
 * Uses postInvoice's `force` flag to bypass the normal skip-by-amount check —
 * these invoices' amounts haven't changed, only how we categorize them, so the
 * regular idempotency path would otherwise leave every one of them alone
 * forever. Safe to re-run: fully idempotent per invoice, and does not touch
 * payments.
 */
export async function recategorizeMasterfeesInvoices(
    organizationId: string,
    deadline: number = Date.now() + 35_000,
    opts: { sinceCutoff?: string } = {}
): Promise<SyncSummary> {
    const integration = await getMasterFeesIntegration(organizationId);
    if (!integration) throw new Error('Master Fees is not connected for this organization.');

    if (!(await acquireSyncLock(integration.id))) {
        return {
            invoices: { posted: 0, skipped: 0, voided: 0 },
            payments: { posted: 0, reclassified: 0, deferred: 0, skipped: 0 },
            errors: ['Skipped — a sync for this org is already in progress (concurrent cron tick).'],
            truncated: false,
        };
    }

    const summary: SyncSummary = {
        invoices: { posted: 0, skipped: 0, voided: 0 },
        payments: { posted: 0, reclassified: 0, deferred: 0, skipped: 0 },
        errors: [],
        truncated: false,
    };

    try {
        const config = integration.config;
        const client = new MasterFeesClient(config);

        if (!config.receivableAccountId) {
            config.receivableAccountId = await getReceivableAccount(organizationId);
            await patchConfig(organizationId, { receivableAccountId: config.receivableAccountId });
        }

        const categoriesByName = new Map<string, MFFeeCategory>();
        const categories = await client.getFeeCategories();
        for (const c of categories) {
            if (c.name) categoriesByName.set(c.name.trim().toLowerCase(), c);
            await getIncomeAccountForCategory(organizationId, config, c);
        }

        const invoices = await client.getInvoices();
        if (invoices.length >= MF_ROW_CAP) {
            summary.truncated = true;
            summary.errors.push(`invoices: Hit the ${MF_ROW_CAP.toLocaleString()}-record pagination safety ceiling.`);
        }

        const priorMap = await loadPriorRecords<PriorInvoiceRecord>(organizationId, 'INVOICE', 'amount, mf_status, journal_entry_id, synced_at');

        // force=true means every invoice always comes back 'posted', even a
        // no-op rebuild — so unlike syncMasterfeesPayments' onlyMissing, there
        // is no natural signal telling a later call "this one's already done".
        // Without a filter, client.getInvoices() returns the same feed in the
        // same order every call, so hitting the same time budget lands at
        // roughly the same array position every time — confirmed live,
        // 2026-08-21: 5 consecutive calls reprocessed the same ~300-invoice
        // prefix and the GL's category totals did not move at all between
        // them. Skip anything synced_at >= sinceCutoff (already redone by this
        // recategorization campaign, not a stale sync from before it), so each
        // call's budget goes toward genuinely-untouched invoices instead.
        const sinceCutoff = opts.sinceCutoff;
        let deferredByBudget = false;
        for (const inv of invoices) {
            if (Date.now() > deadline) { deferredByBudget = true; break; }
            if (sinceCutoff) {
                const prior = priorMap.get(inv.invoice_id);
                if (prior?.synced_at && prior.synced_at >= sinceCutoff) {
                    summary.invoices.skipped++;
                    continue;
                }
            }
            try {
                const r = await postInvoice(organizationId, integration.id, config, inv, categoriesByName, priorMap, /* force */ true);
                summary.invoices[r]++;
            } catch (err: any) {
                summary.errors.push(`invoice ${inv.invoice_id}: ${err.message}`);
            }
        }

        if (deferredByBudget) {
            summary.errors.push('Time budget reached — remaining invoices deferred to the next call.');
        }

        void broadcastInvalidate(organizationId, ['cashbook-overview']);
    } catch (err: any) {
        summary.errors.push(`invoices: ${err.message}`);
    } finally {
        await releaseSyncLock(integration.id);
    }

    return summary;
}

async function runMasterfeesSync(
    organizationId: string,
    integration: { id: string; config: MasterFeesConfig },
    deadline: number
): Promise<SyncSummary> {
    const config = integration.config;
    const client = new MasterFeesClient(config);

    const summary: SyncSummary = {
        invoices: { posted: 0, skipped: 0, voided: 0 },
        payments: { posted: 0, reclassified: 0, deferred: 0, skipped: 0 },
        errors: [],
        truncated: false,
    };
    // Set when Master Fees answers 429: the rest of this pass is skipped and the next one waits out Retry-After.
    let rateLimited: MasterFeesRateLimitError | null = null;

    // Ensure the receivable account is provisioned + cached in config.
    if (!config.receivableAccountId) {
        config.receivableAccountId = await getReceivableAccount(organizationId);
        await patchConfig(organizationId, { receivableAccountId: config.receivableAccountId });
    }

    // Refresh fee-category → income-account mapping and build a name lookup.
    const categoriesByName = new Map<string, MFFeeCategory>();
    try {
        const categories = await client.getFeeCategories();
        for (const c of categories) {
            if (c.name) categoriesByName.set(c.name.trim().toLowerCase(), c);
            await getIncomeAccountForCategory(organizationId, config, c); // ensure account exists
        }
    } catch (err: any) {
        if (err instanceof MasterFeesRateLimitError) rateLimited = err;
        summary.errors.push(`fee-categories: ${err.message}`);
    }

    let deferredByBudget = false;

    // Invoices FIRST (they create the receivable that payments clear).
    try {
        if (rateLimited) throw rateLimited;
        const invoices = await client.getInvoices();
        if (invoices.length >= MF_ROW_CAP) {
            summary.truncated = true;
            summary.errors.push(`invoices: Hit the ${MF_ROW_CAP.toLocaleString()}-record pagination safety ceiling — this school may have more invoices than we fetched this sync. Contact us if this persists.`);
        }
        // Batch-preload idempotency state for ALL invoices in one query instead of
        // one row-by-row round trip per invoice — see loadPriorRecords doc comment.
        const priorMap = await loadPriorRecords<PriorInvoiceRecord>(organizationId, 'INVOICE', 'amount, mf_status, journal_entry_id');

        // Collect status-only changes during the loop (pending→complete etc.) so
        // we can flush them in one grouped UPDATE instead of one call per invoice.
        // With ~640 invoices changing status at once this was the primary cause of
        // the payments loop being starved of its time budget.
        const statusUpdateCollector: Array<{ mf_id: string; status: string }> = [];

        for (const inv of invoices) {
            if (Date.now() > deadline) { deferredByBudget = true; break; }
            try {
                const r = await postInvoice(organizationId, integration.id, config, inv, categoriesByName, priorMap, false, statusUpdateCollector);
                summary.invoices[r]++;
            } catch (err: any) {
                summary.errors.push(`invoice ${inv.invoice_id}: ${err.message}`);
            }
        }

        // Flush all collected status updates in a small number of grouped DB calls
        // (one per distinct status value, chunked at 200 ids to stay within URL limits).
        // This replaces up to N individual UPDATE calls with at most a handful.
        if (statusUpdateCollector.length > 0) {
            const byStatus = new Map<string, string[]>();
            for (const u of statusUpdateCollector) {
                const arr = byStatus.get(u.status) ?? [];
                arr.push(u.mf_id);
                byStatus.set(u.status, arr);
            }
            const now = new Date().toISOString();
            const CHUNK = 200;
            for (const [status, mf_ids] of byStatus) {
                for (let i = 0; i < mf_ids.length; i += CHUNK) {
                    await supabase.from('masterfees_records')
                        .update({ mf_status: status, synced_at: now })
                        .eq('organization_id', organizationId)
                        .eq('record_type', 'INVOICE')
                        .in('mf_id', mf_ids.slice(i, i + CHUNK));
                }
            }
        }
    } catch (err: any) {
        if (err instanceof MasterFeesRateLimitError) rateLimited = err;
        summary.errors.push(`invoices: ${err.message}`);
    }

    // Payments SECOND.
    if (Date.now() <= deadline && !rateLimited) {
        try {
            const transactions = await client.getTransactions();
            if (transactions.length >= MF_ROW_CAP) {
                summary.truncated = true;
                summary.errors.push(`transactions: Hit the ${MF_ROW_CAP.toLocaleString()}-record pagination safety ceiling — this school may have more transactions than we fetched this sync. Contact us if this persists.`);
            }
            const priorMap = await loadPriorRecords<PriorPaymentRecord>(organizationId, 'PAYMENT', PRIOR_PAYMENT_COLUMNS);
            for (const txn of transactions) {
                if (Date.now() > deadline) { deferredByBudget = true; break; }
                try {
                    const r = await postPayment(organizationId, integration.id, config, txn, priorMap);
                    summary.payments[r] = (summary.payments[r] ?? 0) + 1;
                } catch (err: any) {
                    summary.errors.push(`payment ${txn.transaction_id}: ${err.message}`);
                }
            }
        } catch (err: any) {
            if (err instanceof MasterFeesRateLimitError) rateLimited = err;
            summary.errors.push(`transactions: ${err.message}`);
        }
    } else if (!rateLimited) {
        deferredByBudget = true;
    }

    if (deferredByBudget) {
        summary.errors.push('Time budget reached — remaining records deferred to the next sync cycle (runs every minute; large backlogs catch up over several cycles).');
    }

    await patchConfig(organizationId, {
        // Only mark fully caught-up when this pass wasn't cut short by the time
        // budget — a deferred pass still made real progress (each posted record
        // committed immediately) but hasn't reached the end of the feed yet.
        lastSyncedAt: deferredByBudget ? config.lastSyncedAt : new Date().toISOString(),
        lastSyncError: summary.errors.length ? summary.errors.slice(0, 3).join('; ') : null,
        lastSyncTruncated: summary.truncated,
        rateLimitedUntil: rateLimited ? new Date(Date.now() + (rateLimited as MasterFeesRateLimitError).retryAfterSeconds * 1000).toISOString() : null,
    });

    void broadcastInvalidate(organizationId, [
        'cashbook-overview', 'cashbook-entries', 'cashbook-balance',
        'external-balances', 'inflows', 'wallets',
    ]);

    return summary;
}

// ─────────────────────────────────────────────────────────────────────────────
// One-off ops: correct payment dates from a bank reconciliation
// ─────────────────────────────────────────────────────────────────────────────
export interface DateCorrection {
    cashbookEntryId: string;
    /** ISO date (YYYY-MM-DD) — the real bank transaction date. */
    date: string;
}

export interface DateCorrectionSummary {
    corrected: number;
    skippedUnchanged: number;
    skippedNotFound: number;
    errors: string[];
}

/**
 * Master Fees' completed_at is a known-unreliable bulk-import artifact (see
 * postPayment's `date` derivation) — every payment's cashbook_entries.date was
 * set from it, so it's wrong across the board. A bank reconciliation gives the
 * REAL transaction date for whatever subset it confirms; this applies that
 * correction properly: update the date, re-derive the journal (entry_date
 * flows straight from ce.date — see repostForCashbookEntry), and recompute
 * running balances forward from whichever is earlier of the old/new date per
 * affected (account_type, wallet) bucket — a date correction can reorder the
 * whole chain from that point on, not just the one row.
 */
export async function applyPaymentDateCorrections(
    organizationId: string,
    corrections: DateCorrection[],
    deadline: number = Date.now() + 35_000
): Promise<DateCorrectionSummary> {
    const summary: DateCorrectionSummary = { corrected: 0, skippedUnchanged: 0, skippedNotFound: 0, errors: [] };
    // key: `${account_type}::${wallet_id||''}` -> earliest affected date (YYYY-MM-DD)
    const recalcGroups = new Map<string, { date: string; accountType: string; walletId: string | null }>();

    for (const c of corrections) {
        if (Date.now() > deadline) {
            summary.errors.push(`Time budget reached — ${corrections.length - summary.corrected - summary.skippedUnchanged - summary.skippedNotFound - summary.errors.length} corrections deferred.`);
            break;
        }
        try {
            const { data: ce, error: fetchErr } = await supabase
                .from('cashbook_entries')
                .select('id, date, account_type, wallet_id, organization_id')
                .eq('id', c.cashbookEntryId)
                .maybeSingle();
            if (fetchErr) throw fetchErr;
            if (!ce || ce.organization_id !== organizationId) {
                summary.skippedNotFound++;
                continue;
            }
            if (ce.date === c.date) {
                summary.skippedUnchanged++;
                continue;
            }

            const oldDate = ce.date;
            const { error: updateErr } = await supabase
                .from('cashbook_entries')
                .update({ date: c.date })
                .eq('id', c.cashbookEntryId);
            if (updateErr) throw updateErr;

            await ledgerService.repostForCashbookEntry(c.cashbookEntryId);

            const key = `${ce.account_type}::${ce.wallet_id || ''}`;
            const earliest = oldDate < c.date ? oldDate : c.date;
            const existing = recalcGroups.get(key);
            if (!existing || earliest < existing.date) {
                recalcGroups.set(key, { date: earliest, accountType: ce.account_type, walletId: ce.wallet_id });
            }

            summary.corrected++;
        } catch (err: any) {
            summary.errors.push(`${c.cashbookEntryId}: ${err.message}`);
        }
    }

    // Recompute running balances once per affected bucket, from the earliest
    // point any correction touched — not once per row, which would redundantly
    // re-walk the same chain hundreds of times.
    for (const { date, accountType, walletId } of recalcGroups.values()) {
        // Midnight of the earliest affected date sorts at or before every real
        // row's created_at on that date, so this reliably includes everything
        // from that point forward regardless of which specific row anchors it.
        await cashbookService.recalculateBalancesFrom(
            organizationId, date, `${date}T00:00:00.000Z`, accountType, walletId || undefined
        );
    }

    void broadcastInvalidate(organizationId, [
        'cashbook-overview', 'cashbook-entries', 'cashbook-balance',
        'external-balances', 'inflows', 'wallets',
    ]);

    return summary;
}

// ─────────────────────────────────────────────────────────────────────────────
// Reconciliation — our posted receivable vs Master Fees' own outstanding total
// ─────────────────────────────────────────────────────────────────────────────
export async function reconcileMasterfees(organizationId: string): Promise<{
    moneywiseReceivable: number;
    masterfeesOutstanding: number;
    difference: number;
    studentsWithBalance: number;
}> {
    const integration = await getMasterFeesIntegration(organizationId);
    if (!integration) throw new Error('Master Fees is not connected for this organization.');
    const receivableId = integration.config.receivableAccountId || await getReceivableAccount(organizationId);

    // Our AR balance from the GL: sum(debit) - sum(credit) across the receivable account.
    let moneywiseReceivable = 0;
    const { data: lines } = await supabase
        .from('journal_lines')
        .select('debit, credit')
        .eq('account_id', receivableId);
    for (const l of lines || []) moneywiseReceivable += num(l.debit) - num(l.credit);

    // Master Fees' own view of what's outstanding.
    const client = new MasterFeesClient(integration.config);
    const balances = await client.getBalances();
    let masterfeesOutstanding = 0;
    let studentsWithBalance = 0;
    for (const b of balances) {
        const bal = num((b as any).net_outstanding ?? (b as any).balance_due ?? (b as any).net_balance ?? (b as any).balance);
        masterfeesOutstanding += bal;
        if (Math.abs(bal) > TOLERANCE) studentsWithBalance++;
    }

    return {
        moneywiseReceivable: Number(moneywiseReceivable.toFixed(2)),
        masterfeesOutstanding: Number(masterfeesOutstanding.toFixed(2)),
        difference: Number((moneywiseReceivable - masterfeesOutstanding).toFixed(2)),
        studentsWithBalance,
    };
}
