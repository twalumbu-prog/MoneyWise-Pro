/**
 * Public API v1 controllers.
 * Each handler is intentionally thin: resolve the org from req.user, query a
 * narrow column set, and return a stable JSON shape. List endpoints all return
 * { data, count } (transactions add next_cursor). Internal error text is
 * logged, never returned.
 */
import { randomBytes } from 'crypto';
import { supabase } from '../lib/supabase';
import { cashbookService } from '../services/cashbook.service';
import { validateLinkUrl, getOrCreateCallbackSecret } from '../services/paymentLinkCallback.service';
import { getFrontendUrl } from '../utils/frontendUrl';
import { isBlueOpus, ingestProjectGeniusUsers, ingestProjectGeniusPayments, listUnattributedProductReceipts } from '../services/blueOpusCrm.service';

import { CURRENCY, DATE_RE, UUID_RE, clampLimit, fail, loadExternalWallets } from './publicApiShared';

// ── Organisation ─────────────────────────────────────────────────────────────

export const getOrganization = async (req: any, res: any) => {
    const { data, error } = await supabase
        .from('organizations')
        .select('id, name, slug, logo_url, email, phone, website, created_at')
        .eq('id', req.user.organization_id)
        .maybeSingle();

    if (error) return fail(res, 500, 'Failed to fetch organization', error);
    if (!data) return fail(res, 404, 'Organization not found');

    res.json({ ...data, currency: CURRENCY });
};

// ── Wallets ───────────────────────────────────────────────────────────────────

const loadWalletsWithBalances = async (orgId: string) => {
    const { data: wallets, error } = await supabase
        .from('organization_wallets')
        .select('id, name, is_main, created_at')
        .eq('organization_id', orgId)
        .order('is_main', { ascending: false })
        .order('created_at', { ascending: true });

    if (error) throw error;

    // Balance = latest settled ledger row per wallet (same rule the app uses).
    return Promise.all(
        (wallets ?? []).map(async w => ({
            id: w.id,
            name: w.name,
            is_main: w.is_main,
            balance: await cashbookService.getCurrentBalance(orgId, 'MONEYWISE_WALLET', w.id),
            currency: CURRENCY,
            created_at: w.created_at,
        }))
    );
};

export const getWallets = async (req: any, res: any) => {
    try {
        const data = await loadWalletsWithBalances(req.user.organization_id);
        res.json({ data, count: data.length });
    } catch (err: any) {
        fail(res, 500, 'Failed to fetch wallets', err);
    }
};

export const getBalanceSummary = async (req: any, res: any) => {
    try {
        const orgId = req.user.organization_id;
        const [wallets, external] = await Promise.all([loadWalletsWithBalances(orgId), loadExternalWallets(orgId)]);
        const total = wallets.reduce((sum, w) => sum + w.balance, 0);
        res.json({
            // Internal MoneyWise wallets only (unchanged). External accounts are listed separately below
            // because their ledger_balance is what MoneyWise has recorded against the account, not the bank's balance.
            total_balance: Math.round(total * 100) / 100,
            currency: CURRENCY,
            wallets: wallets.map(w => ({ id: w.id, name: w.name, balance: w.balance })),
            external_wallets: external.map(w => ({
                id: w.id,
                name: w.name,
                ledger_balance: w.ledger_balance,
                statement_balance: w.statement.latest_balance,
                difference: w.statement.difference,
            })),
            external_ledger_total: Math.round(external.reduce((sum, w) => sum + w.ledger_balance, 0) * 100) / 100,
        });
    } catch (err: any) {
        fail(res, 500, 'Failed to fetch balance', err);
    }
};

// ── Transactions (cashbook entries) ──────────────────────────────────────────

const encodeCursor = (row: { date: string; created_at: string; id: string }) =>
    Buffer.from(`${row.date}|${row.created_at}|${row.id}`).toString('base64url');

const decodeCursor = (cursor: string) => {
    const [date, created_at, id] = Buffer.from(cursor, 'base64url').toString().split('|');
    if (!date || !created_at || !id || !DATE_RE.test(date) || !UUID_RE.test(id)) return null;
    if (Number.isNaN(Date.parse(created_at))) return null;
    return { date, created_at, id };
};

export const getTransactions = async (req: any, res: any) => {
    const orgId = req.user.organization_id;
    const { start_date, end_date, type, wallet_id, account_id, status, cursor, external_wallet_id } = req.query as Record<string, string>;
    let accountType = (req.query.ledger as string) || 'MONEYWISE_WALLET';
    const limit = clampLimit(req.query.limit);

    if (start_date && !DATE_RE.test(start_date)) return fail(res, 400, '`start_date` must be YYYY-MM-DD');
    if (end_date && !DATE_RE.test(end_date)) return fail(res, 400, '`end_date` must be YYYY-MM-DD');
    if (wallet_id && !UUID_RE.test(wallet_id)) return fail(res, 400, '`wallet_id` must be a UUID');
    if (account_id && !UUID_RE.test(account_id)) return fail(res, 400, '`account_id` must be a UUID');

    // An external account's entries are its own ledger; naming the account is friendlier than passing its id as `ledger`.
    if (external_wallet_id) {
        if (!UUID_RE.test(external_wallet_id)) return fail(res, 400, '`external_wallet_id` must be a UUID');
        const { data: ext } = await supabase.from('external_wallets').select('id').eq('id', external_wallet_id).eq('organization_id', orgId).maybeSingle();
        if (!ext) return fail(res, 404, 'External wallet not found');
        accountType = ext.id;
    }

    let query = supabase
        .from('cashbook_entries')
        .select('id, date, created_at, description, debit, credit, balance_after, entry_type, status, account_type, wallet_id, requisition_id, reference_number, external_reference, sender_name, mf_payment_channel, accounts!account_id(id, code, name)')
        .eq('organization_id', orgId)
        .eq('account_type', accountType)
        .order('date', { ascending: false })
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(limit + 1);

    if (start_date) query = query.gte('date', start_date);
    if (end_date) query = query.lte('date', end_date);
    if (type) query = query.eq('entry_type', type);
    if (status) query = query.eq('status', status.toUpperCase());
    if (wallet_id) query = query.eq('wallet_id', wallet_id);
    if (account_id) query = query.eq('account_id', account_id);

    if (cursor) {
        const c = decodeCursor(cursor);
        if (!c) return fail(res, 400, 'Invalid `cursor`');
        query = query.or(
            `date.lt.${c.date},and(date.eq.${c.date},created_at.lt.${c.created_at}),and(date.eq.${c.date},created_at.eq.${c.created_at},id.lt.${c.id})`
        );
    }

    const { data, error } = await query;
    if (error) return fail(res, 500, 'Failed to fetch transactions', error);

    const rows = (data ?? []) as any[];
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;

    const shaped = page.map(e => ({
        id: e.id,
        date: e.date,
        description: (e.description as string | null)?.split(' | Ref:')[0] ?? null,
        debit: Number(e.debit ?? 0),
        credit: Number(e.credit ?? 0),
        balance_after: Number(e.balance_after ?? 0),
        type: e.entry_type,
        status: e.status,
        ledger: e.account_type,
        account: e.accounts ? { id: e.accounts.id, code: e.accounts.code, name: e.accounts.name } : null,
        wallet_id: e.wallet_id ?? null,
        reference: e.reference_number ?? e.external_reference ?? null,
        external_reference: e.external_reference ?? null,
        payer_name: e.sender_name ?? null,
        payment_channel: e.mf_payment_channel ?? null,
        requisition_id: e.requisition_id ?? null,
        created_at: e.created_at,
    }));

    res.json({
        data: shaped,
        count: shaped.length,
        next_cursor: hasMore ? encodeCursor(page[page.length - 1]) : null,
    });
};

// ── Accounts (Chart of Accounts) ─────────────────────────────────────────────

export const getAccounts = async (req: any, res: any) => {
    const { type } = req.query as Record<string, string>;

    let query = supabase
        .from('accounts')
        .select('id, code, name, type, is_active, created_at')
        .eq('organization_id', req.user.organization_id)
        .order('code', { ascending: true });

    if (type) query = query.eq('type', type.toUpperCase());

    const { data, error } = await query;
    if (error) return fail(res, 500, 'Failed to fetch accounts', error);

    res.json({ data: data ?? [], count: (data ?? []).length });
};

// ── Requisitions ──────────────────────────────────────────────────────────────

export const getRequisitions = async (req: any, res: any) => {
    const { status, start_date, end_date } = req.query as Record<string, string>;
    const limit = clampLimit(req.query.limit);

    if (start_date && !DATE_RE.test(start_date)) return fail(res, 400, '`start_date` must be YYYY-MM-DD');
    if (end_date && !DATE_RE.test(end_date)) return fail(res, 400, '`end_date` must be YYYY-MM-DD');

    let query = supabase
        .from('requisitions')
        .select('id, reference_number, description, type, status, actual_total, estimated_total, department, created_at, updated_at')
        .eq('organization_id', req.user.organization_id)
        .order('created_at', { ascending: false })
        .limit(limit);

    if (status) query = query.eq('status', status.toUpperCase());
    if (start_date) query = query.gte('created_at', start_date);
    if (end_date) query = query.lte('created_at', end_date);

    const { data, error } = await query;
    if (error) return fail(res, 500, 'Failed to fetch requisitions', error);

    res.json({ data: data ?? [], count: (data ?? []).length });
};

export const getRequisitionById = async (req: any, res: any) => {
    const { id } = req.params;
    if (!UUID_RE.test(id)) return fail(res, 400, 'Invalid requisition id');

    const { data, error } = await supabase
        .from('requisitions')
        .select('id, reference_number, description, type, status, actual_total, estimated_total, department, payment_method, created_at, updated_at, line_items(id, description, quantity, unit_price, estimated_amount, actual_amount)')
        .eq('id', id)
        .eq('organization_id', req.user.organization_id)
        .maybeSingle();

    if (error) return fail(res, 500, 'Failed to fetch requisition', error);
    if (!data) return fail(res, 404, 'Requisition not found');

    res.json(data);
};

// ── Products ──────────────────────────────────────────────────────────────────

// Simple sellable types only: digital delivery and bookings need uploads/calendars the API doesn't carry.
const API_PRODUCT_TYPES = ['PRODUCT', 'SERVICE_FIXED', 'SERVICE_VARIABLE', 'DONATION'];
const PRODUCT_COLUMNS = 'id, name, description, price, product_type, category, image_url, wallet_id, income_account_id, is_active, created_at';

const shapeProduct = ({ product_type, ...p }: any) => ({ ...p, price: Number(p.price), type: product_type, currency: CURRENCY });

// A wallet / income account the caller names must belong to the caller's own organisation.
const checkOwnedRef = async (table: 'organization_wallets' | 'accounts', id: unknown, orgId: string): Promise<string | null> => {
    if (id === undefined || id === null || id === '') return null;
    if (typeof id !== 'string' || !UUID_RE.test(id)) return `${table === 'accounts' ? 'income_account_id' : 'wallet_id'} must be a UUID`;
    const { data } = await supabase.from(table).select('organization_id').eq('id', id).maybeSingle();
    if (!data || data.organization_id !== orgId) return `${table === 'accounts' ? 'income_account_id' : 'wallet_id'} not found in your organization`;
    return null;
};

export const getProducts = async (req: any, res: any) => {
    const { type } = req.query as Record<string, string>;
    const limit = clampLimit(req.query.limit);

    let query = supabase
        .from('products')
        .select(PRODUCT_COLUMNS)
        .eq('organization_id', req.user.organization_id)
        .eq('is_active', true)
        .order('created_at', { ascending: false })
        .limit(limit);

    if (type) query = query.eq('product_type', type.toUpperCase());

    const { data, error } = await query;
    if (error) return fail(res, 500, 'Failed to fetch products', error);

    const shaped = (data ?? []).map(shapeProduct);
    res.json({ data: shaped, count: shaped.length });
};

export const getProductById = async (req: any, res: any) => {
    if (!UUID_RE.test(req.params.id)) return fail(res, 400, 'Invalid product id');
    const { data, error } = await supabase
        .from('products')
        .select(PRODUCT_COLUMNS)
        .eq('id', req.params.id)
        .eq('organization_id', req.user.organization_id)
        .maybeSingle();
    if (error) return fail(res, 500, 'Failed to fetch product', error);
    if (!data) return fail(res, 404, 'Product not found');
    res.json(shapeProduct(data));
};

export const createProduct = async (req: any, res: any) => {
    const orgId = req.user.organization_id;
    const b = req.body ?? {};

    const name = typeof b.name === 'string' ? b.name.trim() : '';
    if (name.length < 1 || name.length > 120) return fail(res, 400, '`name` (1–120 characters) is required');

    const type = b.type === undefined ? 'PRODUCT' : String(b.type).toUpperCase();
    if (!API_PRODUCT_TYPES.includes(type)) return fail(res, 400, `\`type\` must be one of: ${API_PRODUCT_TYPES.join(', ')}`);

    let price = 0;
    if (type !== 'DONATION') {
        price = Number(b.price);
        if (b.price === undefined || !Number.isFinite(price) || price < 0) return fail(res, 400, '`price` must be a non-negative number');
    }
    if (b.description !== undefined && b.description !== null && (typeof b.description !== 'string' || b.description.length > 1000)) {
        return fail(res, 400, '`description` must be a string of at most 1000 characters');
    }
    if (b.category !== undefined && b.category !== null && (typeof b.category !== 'string' || b.category.length > 60)) {
        return fail(res, 400, '`category` must be a string of at most 60 characters');
    }

    const walletErr = await checkOwnedRef('organization_wallets', b.wallet_id, orgId);
    if (walletErr) return fail(res, 400, walletErr);
    const accountErr = await checkOwnedRef('accounts', b.income_account_id, orgId);
    if (accountErr) return fail(res, 400, accountErr);

    const { data, error } = await supabase
        .from('products')
        .insert({
            organization_id: orgId,
            name,
            description: b.description || null,
            price,
            product_type: type,
            category: (typeof b.category === 'string' && b.category.trim()) || null,
            wallet_id: b.wallet_id || null,
            income_account_id: b.income_account_id || null,
            is_active: true,
        })
        .select(PRODUCT_COLUMNS)
        .single();
    if (error) return fail(res, 500, 'Failed to create product', error);

    res.status(201).json(shapeProduct(data));
};

export const updateProduct = async (req: any, res: any) => {
    const orgId = req.user.organization_id;
    const id = req.params.id;
    if (!UUID_RE.test(id)) return fail(res, 400, 'Invalid product id');
    const b = req.body ?? {};

    const { data: existing, error: loadErr } = await supabase
        .from('products')
        .select('id, product_type')
        .eq('id', id)
        .eq('organization_id', orgId)
        .maybeSingle();
    if (loadErr) return fail(res, 500, 'Failed to update product', loadErr);
    if (!existing) return fail(res, 404, 'Product not found');
    if (!API_PRODUCT_TYPES.includes(existing.product_type)) {
        return fail(res, 400, 'This product type can only be edited in the MoneyWise app');
    }

    const patch: Record<string, any> = {};
    if (b.name !== undefined) {
        const name = typeof b.name === 'string' ? b.name.trim() : '';
        if (name.length < 1 || name.length > 120) return fail(res, 400, '`name` must be 1–120 characters');
        patch.name = name;
    }
    if (b.description !== undefined) {
        if (b.description !== null && (typeof b.description !== 'string' || b.description.length > 1000)) return fail(res, 400, '`description` must be a string of at most 1000 characters');
        patch.description = b.description || null;
    }
    if (b.category !== undefined) {
        if (b.category !== null && (typeof b.category !== 'string' || b.category.length > 60)) return fail(res, 400, '`category` must be a string of at most 60 characters');
        patch.category = (typeof b.category === 'string' && b.category.trim()) || null;
    }
    if (b.price !== undefined) {
        const price = Number(b.price);
        if (existing.product_type === 'DONATION' || !Number.isFinite(price) || price < 0) return fail(res, 400, '`price` must be a non-negative number (donations have no fixed price)');
        patch.price = price;
    }
    if (b.is_active !== undefined) {
        if (typeof b.is_active !== 'boolean') return fail(res, 400, '`is_active` must be true or false');
        patch.is_active = b.is_active;
    }
    if (b.wallet_id !== undefined) {
        const err = await checkOwnedRef('organization_wallets', b.wallet_id, orgId);
        if (err) return fail(res, 400, err);
        patch.wallet_id = b.wallet_id || null;
    }
    if (b.income_account_id !== undefined) {
        const err = await checkOwnedRef('accounts', b.income_account_id, orgId);
        if (err) return fail(res, 400, err);
        patch.income_account_id = b.income_account_id || null;
    }
    if (Object.keys(patch).length === 0) return fail(res, 400, 'Nothing to update');

    const { data, error } = await supabase
        .from('products')
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('organization_id', orgId)
        .select(PRODUCT_COLUMNS)
        .single();
    if (error) return fail(res, 500, 'Failed to update product', error);

    res.json(shapeProduct(data));
};

// ── Payment Links ─────────────────────────────────────────────────────────────

const LINK_COLUMNS = 'id, token, product_id, customer_name, customer_phone, customer_email, amount, status, reference, created_at, paid_at, redirect_url, callback_url';

const shapeLink = (l: any, baseUrl: string) => ({
    ...l,
    amount: Number(l.amount),
    currency: CURRENCY,
    url: `${baseUrl}/pl/${l.token}`,
});

export const getPaymentLinks = async (req: any, res: any) => {
    const { status, product_id } = req.query as Record<string, string>;
    const limit = clampLimit(req.query.limit);

    if (product_id && !UUID_RE.test(product_id)) return fail(res, 400, '`product_id` must be a UUID');
    if (status && !['ACTIVE', 'PAID', 'CANCELLED'].includes(status.toUpperCase())) {
        return fail(res, 400, '`status` must be one of ACTIVE, PAID, CANCELLED');
    }

    let query = supabase
        .from('payment_links')
        .select(LINK_COLUMNS)
        .eq('organization_id', req.user.organization_id)
        .eq('is_archived', false)
        .order('created_at', { ascending: false })
        .limit(limit);

    if (status) query = query.eq('status', status.toUpperCase());
    if (product_id) query = query.eq('product_id', product_id);

    const { data, error } = await query;
    if (error) return fail(res, 500, 'Failed to fetch payment links', error);

    const base = getFrontendUrl();
    const shaped = (data ?? []).map(l => shapeLink(l, base));
    res.json({ data: shaped, count: shaped.length });
};

export const getPaymentLinkById = async (req: any, res: any) => {
    if (!UUID_RE.test(req.params.id)) return fail(res, 400, 'Invalid payment link id');
    const { data, error } = await supabase
        .from('payment_links')
        .select(LINK_COLUMNS)
        .eq('id', req.params.id)
        .eq('organization_id', req.user.organization_id)
        .maybeSingle();
    if (error) return fail(res, 500, 'Failed to fetch payment link', error);
    if (!data) return fail(res, 404, 'Payment link not found');
    res.json(shapeLink(data, getFrontendUrl()));
};

export const createPaymentLink = async (req: any, res: any) => {
    const orgId = req.user.organization_id;
    const { product_id, customer_name, customer_phone, customer_email, amount, redirect_url, callback_url } = req.body ?? {};

    if (!product_id || !UUID_RE.test(String(product_id))) return fail(res, 400, '`product_id` (UUID) is required');
    if (typeof customer_name !== 'string' || !customer_name.trim()) return fail(res, 400, '`customer_name` is required');
    if (typeof customer_phone !== 'string' || !customer_phone.trim()) return fail(res, 400, '`customer_phone` is required');
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
        return fail(res, 400, '`amount` must be a positive number');
    }
    if (customer_email !== undefined && (typeof customer_email !== 'string' || !/^\S+@\S+\.\S+$/.test(customer_email))) {
        return fail(res, 400, '`customer_email` must be a valid email address');
    }

    // Optional return/callback URLs: only checked (and the allowlist only read) when supplied.
    const urls: { redirect_url?: string; callback_url?: string } = {};
    if (redirect_url !== undefined || callback_url !== undefined) {
        const { data: orgRow, error: orgErr } = await supabase.from('organizations').select('link_allowed_origins').eq('id', orgId).maybeSingle();
        if (orgErr) return fail(res, 500, 'Failed to create payment link', orgErr);
        const allowed = (orgRow as any)?.link_allowed_origins as string[] | undefined;
        for (const [field, raw] of [['redirect_url', redirect_url], ['callback_url', callback_url]] as const) {
            if (raw === undefined) continue;
            const v = validateLinkUrl(raw, field, allowed);
            if (!v.ok) return fail(res, 400, v.error);
            urls[field] = v.value;
        }
        // Make sure the integrator can fetch a signing secret before the first callback is ever sent.
        if (urls.callback_url) await getOrCreateCallbackSecret(orgId);
    }

    const { data: product, error: productError } = await supabase
        .from('products')
        .select('organization_id, wallet_id, is_active')
        .eq('id', product_id)
        .maybeSingle();

    if (productError) return fail(res, 500, 'Failed to create payment link', productError);
    if (!product || product.organization_id !== orgId) return fail(res, 404, 'Product not found');
    if (!product.is_active) return fail(res, 400, 'Product is not active');

    // Same routing as the app: product's mapped wallet, else the org's main wallet.
    let walletId: string | null = product.wallet_id || null;
    if (!walletId) {
        const { data: mainWallet } = await supabase
            .from('organization_wallets')
            .select('id')
            .eq('organization_id', orgId)
            .eq('is_main', true)
            .maybeSingle();
        walletId = mainWallet?.id ?? null;
    }

    const token = randomBytes(24).toString('base64url');

    const { data, error } = await supabase
        .from('payment_links')
        .insert({
            organization_id: orgId,
            product_id,
            token,
            customer_name: customer_name.trim(),
            customer_phone: customer_phone.trim(),
            customer_email: customer_email?.trim() ?? null,
            amount,
            wallet_id: walletId,
            status: 'ACTIVE',
            created_by: null,
            ...urls,
        })
        .select(LINK_COLUMNS)
        .single();

    if (error) return fail(res, 500, 'Failed to create payment link', error);

    res.status(201).json(shapeLink(data, getFrontendUrl()));
};

// ── CRM: Project Genius users (Blue Opus only) ───────────────────────────────

const MAX_PG_USERS_PER_REQUEST = 1000;

/**
 * POST /v1/crm/project-genius/users — body { users: [{ id, name, email?, phone?, role?, school?, status?, created_at?,
 * payment_references?: ["PG-SUB-…"] }] }. Idempotent upsert keyed on the Project Genius user id; safe to re-send the full list.
 */
export const importProjectGeniusUsers = async (req: any, res: any) => {
    const orgId = req.user.organization_id;
    // Project Genius belongs to Blue Opus; any other organization's key must not be able to write product customers.
    if (!isBlueOpus(orgId)) return fail(res, 403, 'Only the Blue Opus organization can import Project Genius users');
    const users = req.body?.users;
    if (!Array.isArray(users) || users.length === 0) return fail(res, 400, '`users` must be a non-empty array');
    if (users.length > MAX_PG_USERS_PER_REQUEST) return fail(res, 400, `At most ${MAX_PG_USERS_PER_REQUEST} users per request`);
    try {
        res.json(await ingestProjectGeniusUsers(users));
    } catch (error: any) {
        return fail(res, 500, 'Failed to import users', error);
    }
};

/**
 * POST /v1/crm/project-genius/payments — call when a payment is initiated AND again when it is confirmed (same reference = update).
 * Body { payments: [{ reference: "PG-SUB-…", customer: { type: "school"|"teacher"|"student", id, name?, email?, phone? },
 * amount, status: "pending"|"paid"|"failed", plan?, period_start?, period_end?, paid_at?, payer_phone? }] }.
 * Idempotent on `reference`; also the backfill path (replay history). Creates the paying customer if new.
 */
export const importProjectGeniusPayments = async (req: any, res: any) => {
    if (!isBlueOpus(req.user.organization_id)) return fail(res, 403, 'Only the Blue Opus organization can import Project Genius payments');
    const payments = req.body?.payments;
    if (!Array.isArray(payments) || payments.length === 0) return fail(res, 400, '`payments` must be a non-empty array');
    if (payments.length > MAX_PG_USERS_PER_REQUEST) return fail(res, 400, `At most ${MAX_PG_USERS_PER_REQUEST} payments per request`);
    try {
        res.json(await ingestProjectGeniusPayments(payments));
    } catch (error: any) {
        return fail(res, 500, 'Failed to import payments', error);
    }
};

/** GET /v1/crm/project-genius/unattributed-receipts — Blue Opus PG- receipts with no payer yet (the backfill checklist). */
export const getUnattributedReceipts = async (req: any, res: any) => {
    if (!isBlueOpus(req.user.organization_id)) return fail(res, 403, 'Only the Blue Opus organization can list these receipts');
    try {
        const data = await listUnattributedProductReceipts();
        res.json({ data, count: data.length });
    } catch (error: any) {
        return fail(res, 500, 'Failed to list receipts', error);
    }
};
