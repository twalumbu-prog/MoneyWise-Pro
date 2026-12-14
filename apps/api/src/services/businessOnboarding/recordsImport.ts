import { randomUUID } from 'crypto';
import { supabase } from '../../lib/supabase';
import { money } from '../accountingImport.service';
import { recordMilestone } from './activation';

/**
 * One import engine for a business's existing records: customers, products, suppliers and employees.
 *
 * The browser reads the file (Excel or CSV) into rows and sends them here. Every import runs first as a preview that
 * writes nothing: which column became which field (by usual names, then AI when names don't match), what would be
 * added, what is already here (duplicates) and what is wrong. A committed import is remembered as a batch, so it can be
 * undone. Bank statements and books from other accounting software use their own importers (Cash Ledger, Accounting).
 */

export type RecordKind = 'customers' | 'products' | 'suppliers' | 'employees';
export const RECORD_KINDS: RecordKind[] = ['customers', 'products', 'suppliers', 'employees'];

interface FieldDef { key: string; label: string; required?: boolean; aliases: string[] }

export const RECORD_FIELDS: Record<RecordKind, FieldDef[]> = {
    customers: [
        { key: 'name', label: 'Name', required: true, aliases: ['name', 'customer', 'customername', 'fullname', 'client', 'clientname', 'displayname', 'contact', 'student', 'studentname'] },
        { key: 'email', label: 'Email', aliases: ['email', 'emailaddress', 'mail', 'e-mail'] },
        { key: 'phone', label: 'Phone', aliases: ['phone', 'phonenumber', 'mobile', 'cell', 'telephone', 'tel', 'whatsapp', 'contactnumber'] },
        { key: 'notes', label: 'Notes', aliases: ['notes', 'note', 'comment', 'comments', 'address', 'details'] },
    ],
    products: [
        { key: 'name', label: 'Name', required: true, aliases: ['name', 'product', 'productname', 'item', 'itemname', 'service', 'title', 'description'] },
        { key: 'price', label: 'Price', aliases: ['price', 'sellingprice', 'unitprice', 'rate', 'amount', 'salesprice', 'cost', 'priceinclvat'] },
        { key: 'description', label: 'Description', aliases: ['details', 'longdescription', 'about', 'notes', 'salesdescription'] },
        { key: 'category', label: 'Category', aliases: ['category', 'type', 'group', 'productcategory', 'class'] },
    ],
    suppliers: [
        { key: 'name', label: 'Name', required: true, aliases: ['name', 'supplier', 'suppliername', 'vendor', 'vendorname', 'company', 'companyname'] },
        { key: 'contact_person', label: 'Contact person', aliases: ['contact', 'contactperson', 'contactname', 'attention'] },
        { key: 'phone', label: 'Phone', aliases: ['phone', 'phonenumber', 'mobile', 'telephone', 'tel'] },
        { key: 'email', label: 'Email', aliases: ['email', 'emailaddress', 'mail'] },
        { key: 'address', label: 'Address', aliases: ['address', 'physicaladdress', 'location', 'street', 'billingaddress'] },
        { key: 'tax_number', label: 'TPIN', aliases: ['tpin', 'taxnumber', 'taxid', 'vatnumber', 'vat'] },
    ],
    employees: [
        { key: 'full_name', label: 'Full name', aliases: ['name', 'fullname', 'employee', 'employeename', 'staff', 'staffname'] },
        { key: 'first_name', label: 'First name', aliases: ['firstname', 'givenname', 'forename'] },
        { key: 'last_name', label: 'Last name', aliases: ['lastname', 'surname', 'familyname'] },
        { key: 'phone', label: 'Phone', aliases: ['phone', 'phonenumber', 'mobile', 'cell'] },
        { key: 'email', label: 'Email', aliases: ['email', 'emailaddress'] },
        { key: 'position', label: 'Position', aliases: ['position', 'jobtitle', 'title', 'role', 'designation'] },
        { key: 'department', label: 'Department', aliases: ['department', 'dept', 'section', 'team'] },
        { key: 'basic_pay', label: 'Basic pay', aliases: ['basicpay', 'basic', 'basicsalary', 'salary', 'grosspay', 'pay', 'monthlysalary'] },
        { key: 'id_number', label: 'NRC / ID', aliases: ['nrc', 'nrcnumber', 'idnumber', 'nationalid', 'passport'] },
        { key: 'napsa_number', label: 'NAPSA', aliases: ['napsa', 'napsanumber', 'ssn'] },
        { key: 'zra_tpin', label: 'TPIN', aliases: ['tpin', 'zratpin', 'taxnumber'] },
    ],
};

const MAX_ROWS = 5000;
const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const cell = (v: unknown, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const phoneKey = (p: string | null) => (p ? p.replace(/\D/g, '').slice(-9) : '');

export class ImportError extends Error { constructor(m: string, public status = 400) { super(m); } }

export interface ImportPreview {
    ok: boolean;
    committed: boolean;
    batchId?: string;
    kind: RecordKind;
    headerRow: number;
    /** field key → column index (or -1 when not found). */
    mapping: Record<string, number>;
    columns: string[];
    mappedBy: 'names' | 'ai' | 'you';
    counts: { rows: number; add: number; duplicates: number; invalid: number };
    sample: Record<string, unknown>[];
    errors: string[];
    warnings: string[];
}

/** The header is the first row (of the first 12) with at least one recognisable column name; exports often start with a title. */
function findHeader(rows: string[][], fields: FieldDef[]): number {
    for (let i = 0; i < Math.min(rows.length, 12); i++) {
        const hits = rows[i].map(norm).filter((h) => fields.some((f) => f.aliases.includes(h))).length;
        if (hits >= 1) return i;
    }
    return 0;
}

function mapByNames(header: string[], fields: FieldDef[]): Record<string, number> {
    const idx = header.map(norm);
    const used = new Set<number>();
    const out: Record<string, number> = {};
    for (const f of fields) {
        let at = -1;
        for (const a of f.aliases) { const i = idx.findIndex((h, n) => h === a && !used.has(n)); if (i >= 0) { at = i; break; } }
        if (at >= 0) used.add(at);
        out[f.key] = at;
    }
    return out;
}

/** Asks the model which column holds which field, when the usual names didn't find the required ones. Best effort. */
async function mapByAi(kind: RecordKind, header: string[], sample: string[][], fields: FieldDef[]): Promise<Record<string, number> | null> {
    if (!process.env.OPENROUTER_API_KEY) return null;
    try {
        const { openRouterComplete } = await import('../ai/ai.provider');
        const prompt = [
            `A business is importing its ${kind} from a spreadsheet. Map each field to the column that holds it.`,
            `Columns (index: header): ${header.map((h, i) => `${i}: ${JSON.stringify(h)}`).join(', ')}`,
            `First rows: ${JSON.stringify(sample.slice(0, 3))}`,
            `Fields: ${fields.map((f) => `${f.key} (${f.label})`).join(', ')}`,
            'Reply with JSON only: {"<field key>": <column index or -1>}. Use -1 when no column fits. Never use one column twice.',
        ].join('\n');
        const text = await openRouterComplete(prompt, { jsonObject: true, timeoutMs: 20_000 });
        const parsed = JSON.parse(text.replace(/^```(json)?|```$/g, '').trim());
        const out: Record<string, number> = {};
        const used = new Set<number>();
        for (const f of fields) {
            const v = Number(parsed?.[f.key]);
            out[f.key] = Number.isInteger(v) && v >= 0 && v < header.length && !used.has(v) ? v : -1;
            if (out[f.key] >= 0) used.add(out[f.key]);
        }
        return out;
    } catch (e: any) {
        console.warn('[RecordsImport] AI mapping failed:', e?.message);
        return null;
    }
}

const requiredMissing = (kind: RecordKind, m: Record<string, number>) =>
    kind === 'employees'
        ? m.full_name < 0 && (m.first_name < 0 || m.last_name < 0)
        : RECORD_FIELDS[kind].some((f) => f.required && m[f.key] < 0);

/** One spreadsheet row → the record to save, or an error. */
function toRecord(kind: RecordKind, r: string[], m: Record<string, number>): { rec?: Record<string, any>; error?: string } {
    const get = (k: string, max?: number) => (m[k] >= 0 ? cell(r[m[k]], max) : null);
    const email = get('email', 160);
    const cleanEmail = email && EMAIL_RE.test(email) ? email.toLowerCase() : null;
    switch (kind) {
        case 'customers': {
            const name = get('name', 120);
            if (!name) return { error: 'no name' };
            return { rec: { name, email: cleanEmail, phone: get('phone', 40), notes: get('notes', 1000) } };
        }
        case 'products': {
            const name = get('name', 255);
            if (!name) return { error: 'no name' };
            const price = m.price >= 0 ? money(r[m.price]) : 0;
            if (price === null || price < 0) return { error: `price "${cell(r[m.price])}" is not a number` };
            return { rec: { name, price, description: get('description', 2000), category: get('category', 80) } };
        }
        case 'suppliers': {
            const name = get('name', 120);
            if (!name) return { error: 'no name' };
            return { rec: { name, contact_person: get('contact_person', 120), phone: get('phone', 40), email: cleanEmail, address: get('address', 300), tax_number: get('tax_number', 40) } };
        }
        case 'employees': {
            let first = get('first_name', 80), last = get('last_name', 80);
            if ((!first || !last) && get('full_name')) {
                const parts = get('full_name', 160)!.split(' ');
                first = first || parts[0];
                last = last || parts.slice(1).join(' ') || parts[0];
            }
            if (!first || !last) return { error: 'no name' };
            const pay = m.basic_pay >= 0 ? money(r[m.basic_pay]) : 0;
            return {
                rec: {
                    first_name: first, last_name: last, phone: get('phone', 40), email: cleanEmail, position: get('position', 80), department: get('department', 80),
                    basic_pay: pay && pay > 0 ? pay : 0, id_number: get('id_number', 40), napsa_number: get('napsa_number', 40), zra_tpin: get('zra_tpin', 40),
                },
            };
        }
    }
}

const TABLE: Record<RecordKind, string> = { customers: 'customers', products: 'products', suppliers: 'suppliers', employees: 'payroll_staff' };

/** What's already in MoneyWise, as keys a new row can collide with: lower-case name, email and the last 9 phone digits. */
async function existingKeys(orgId: string, kind: RecordKind): Promise<Set<string>> {
    const cols = kind === 'employees' ? 'first_name, last_name, email, phone' : kind === 'products' ? 'name' : 'name, email, phone';
    const { data } = await supabase.from(TABLE[kind]).select(cols).eq('organization_id', orgId).range(0, 19_999);
    const keys = new Set<string>();
    for (const r of (data || []) as any[]) for (const k of rowKeys(kind, r)) keys.add(k);
    return keys;
}

function rowKeys(kind: RecordKind, r: Record<string, any>): string[] {
    const keys: string[] = [];
    const name = kind === 'employees' ? `${r.first_name ?? ''} ${r.last_name ?? ''}` : r.name;
    if (name) keys.push(`n:${String(name).toLowerCase().replace(/\s+/g, ' ').trim()}`);
    if (kind !== 'products') {
        if (r.email) keys.push(`e:${String(r.email).toLowerCase()}`);
        const p = phoneKey(r.phone ?? null);
        if (p.length >= 7) keys.push(`p:${p}`);
    }
    return keys;
}

export interface ImportRequest { kind: RecordKind; rows: unknown; mapping?: Record<string, number>; commit?: boolean }

export async function importRecords(orgId: string, userId: string, req: ImportRequest): Promise<ImportPreview> {
    if (!RECORD_KINDS.includes(req.kind)) throw new ImportError('Choose what you are importing.');
    if (!Array.isArray(req.rows)) throw new ImportError('The file could not be read.');
    const rows = (req.rows as unknown[]).filter(Array.isArray).map((r) => (r as unknown[]).map((c) => String(c ?? ''))) as string[][];
    const fields = RECORD_FIELDS[req.kind];
    const out: ImportPreview = {
        ok: true, committed: false, kind: req.kind, headerRow: 0, mapping: {}, columns: [], mappedBy: 'names',
        counts: { rows: 0, add: 0, duplicates: 0, invalid: 0 }, sample: [], errors: [], warnings: [],
    };
    if (rows.length < 2) { out.ok = false; out.errors.push('The file is empty, or has only a header row.'); return out; }

    const h = findHeader(rows, fields);
    const header = rows[h];
    const body = rows.slice(h + 1).filter((r) => r.some((c) => c.trim()));
    if (body.length > MAX_ROWS) throw new ImportError(`That file has more than ${MAX_ROWS.toLocaleString()} rows. Split it and import each part.`);
    out.headerRow = h;
    out.columns = header;

    let mapping = mapByNames(header, fields);
    if (req.mapping && typeof req.mapping === 'object') {
        mapping = Object.fromEntries(fields.map((f) => { const v = Number((req.mapping as any)[f.key]); return [f.key, Number.isInteger(v) && v >= -1 && v < header.length ? v : -1]; }));
        out.mappedBy = 'you';
    } else if (requiredMissing(req.kind, mapping)) {
        const ai = await mapByAi(req.kind, header, body, fields);
        if (ai && !requiredMissing(req.kind, ai)) { mapping = ai; out.mappedBy = 'ai'; }
    }
    out.mapping = mapping;
    if (requiredMissing(req.kind, mapping)) {
        out.ok = false;
        out.errors.push(req.kind === 'employees' ? 'We couldn’t find a name column. Choose which column holds the names.' : 'We couldn’t find the name column. Choose which column holds it.');
        return out;
    }

    const existing = await existingKeys(orgId, req.kind);
    const toAdd: Record<string, any>[] = [];
    const problems: string[] = [];
    body.forEach((r, i) => {
        const { rec, error } = toRecord(req.kind, r, mapping);
        out.counts.rows++;
        if (!rec) { out.counts.invalid++; if (problems.length < 8) problems.push(`Row ${h + i + 2}: ${error}`); return; }
        const keys = rowKeys(req.kind, rec);
        if (keys.some((k) => existing.has(k))) { out.counts.duplicates++; return; }
        keys.forEach((k) => existing.add(k)); // a repeat inside the same file is a duplicate too
        toAdd.push(rec);
    });
    out.counts.add = toAdd.length;
    out.sample = toAdd.slice(0, 5);
    if (problems.length) out.warnings.push(...problems, ...(out.counts.invalid > problems.length ? [`…and ${out.counts.invalid - problems.length} more rows that can’t be read.`] : []));
    if (out.counts.duplicates) out.warnings.push(`${out.counts.duplicates} already in MoneyWise (same name, email or phone) — they’ll be left as they are.`);
    if (!req.commit || toAdd.length === 0) return out;

    // ── Commit ──
    const batchId = randomUUID();
    const now = new Date().toISOString();
    let records = toAdd.map((r) => ({ ...r, organization_id: orgId }));
    if (req.kind === 'customers') records = records.map((r) => ({ ...r, status: 'ACTIVE' }));
    if (req.kind === 'products') records = records.map((r) => ({ ...r, is_active: true, product_type: 'PRODUCT' }));
    if (req.kind === 'suppliers') records = records.map((r) => ({ ...r, is_active: true, payment_terms_days: 30, updated_at: now }));
    if (req.kind === 'employees') {
        const { count } = await supabase.from('payroll_staff').select('*', { count: 'exact', head: true }).eq('organization_id', orgId);
        records = records.map((r, i) => ({ ...r, employee_number: `EMP${String((count ?? 0) + i + 1).padStart(4, '0')}`, status: 'ACTIVE', allowances: [], deductions: [] }));
    }

    const ids: string[] = [];
    for (let i = 0; i < records.length; i += 500) {
        const { data, error } = await supabase.from(TABLE[req.kind]).insert(records.slice(i, i + 500)).select('id');
        if (error) {
            // Undo the part that went in, so a failed import leaves nothing half-done.
            if (ids.length) await supabase.from(TABLE[req.kind]).delete().eq('organization_id', orgId).in('id', ids);
            throw new ImportError(`Could not save the ${req.kind}: ${error.message}`, 500);
        }
        ids.push(...(data || []).map((d: any) => d.id));
    }
    await recordMilestone(orgId, `import:${batchId}`, { kind: req.kind, table: TABLE[req.kind], ids, by: userId, at: now });
    out.committed = true;
    out.batchId = batchId;
    return out;
}

/** Takes a committed import back out. Only rows the import created are removed. */
export async function undoImport(orgId: string, batchId: string): Promise<{ removed: number }> {
    if (!/^[0-9a-f-]{36}$/i.test(batchId)) throw new ImportError('Unknown import.', 404);
    const { data } = await supabase.from('onboarding_milestones').select('data').eq('organization_id', orgId).eq('key', `import:${batchId}`).maybeSingle();
    const d = (data?.data || null) as { table?: string; ids?: string[] } | null;
    if (!d?.table || !Array.isArray(d.ids) || !Object.values(TABLE).includes(d.table)) throw new ImportError('Unknown import.', 404);
    let removed = 0;
    for (let i = 0; i < d.ids.length; i += 500) {
        const { count } = await supabase.from(d.table).delete({ count: 'exact' }).eq('organization_id', orgId).in('id', d.ids.slice(i, i + 500));
        removed += count ?? 0;
    }
    await supabase.from('onboarding_milestones').delete().eq('organization_id', orgId).eq('key', `import:${batchId}`);
    return { removed };
}
