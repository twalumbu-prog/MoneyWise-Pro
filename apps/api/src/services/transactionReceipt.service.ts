/**
 * A receipt a person attaches to one of their own transactions (a waiting mobile money message or a booked cashbook
 * entry). Unlike a receipt upload in transaction capture, it proposes no new transaction: the file is stored, read by
 * the receipt AI, and a category is suggested for the transaction it is attached to. Nothing is booked here.
 *
 * Stored in capture_attachments (private bucket) as source_table 'UPLOAD' with source_id = the transaction. No capture
 * job is queued, so the worker never drafts a second transaction from it.
 */
import crypto from 'crypto';
import { supabase } from '../lib/supabase';
import { ocrService, type ReceiptOcrData } from './ai/ocr.service';
import { suggestCategory } from './manualEntry.service';
import { reserveAiCall, CAPTURE_BUCKET } from './capture/capture.service';

export class ReceiptError extends Error {
    constructor(message: string, public httpStatus = 400) { super(message); }
}

const MIME_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const MAX_BYTES = 3 * 1024 * 1024; // the request body limit on the host is 4.5 MB, and base64 adds a third
const DAILY_AI_BUDGET = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ENTRY_ROLES = ['OWNER', 'ADMIN', 'ACCOUNTANT', 'CASHIER'];

export interface Actor { id: string; orgId: string; role: string }
interface Target { id: string; direction: 'IN' | 'OUT'; amount: number; linkedIds: string[] }

/** The transaction being attached to: the person's own waiting message, or an entry in this workspace's books. */
async function resolveTarget(actor: Actor, id: unknown): Promise<Target> {
    if (typeof id !== 'string' || !UUID.test(id)) throw new ReceiptError('Which transaction is this receipt for?');
    const { data: momo } = await supabase.from('momo_captures').select('id, direction, amount, user_id').eq('id', id).eq('organization_id', actor.orgId).maybeSingle();
    if (momo) {
        if (momo.user_id !== actor.id) throw new ReceiptError('Transaction not found', 404);
        return { id, direction: momo.direction === 'IN' ? 'IN' : 'OUT', amount: Number(momo.amount) || 0, linkedIds: [id] };
    }
    const { data: entry } = await supabase.from('cashbook_entries').select('id, debit, credit').eq('id', id).eq('organization_id', actor.orgId).maybeSingle();
    if (!entry || !ENTRY_ROLES.includes(String(actor.role).toUpperCase())) throw new ReceiptError('Transaction not found', 404);
    // A receipt attached while it was still a waiting message follows it into the books.
    const { data: from } = await supabase.from('momo_captures').select('id').eq('organization_id', actor.orgId).eq('cashbook_entry_id', id);
    const out = Number(entry.credit) > 0;
    return { id, direction: out ? 'OUT' : 'IN', amount: Number(out ? entry.credit : entry.debit) || 0, linkedIds: [id, ...(from || []).map((m: any) => m.id)] };
}

async function view(att: any) {
    const { data } = await supabase.storage.from(CAPTURE_BUCKET).createSignedUrl(att.storage_path, 600);
    const ocr = (att.ocr_json ?? null) as (ReceiptOcrData & { suggested_account_id?: string | null }) | null;
    const { suggested_account_id, raw_text: _raw, ...fields } = ocr ?? {} as any;
    return { id: att.id as string, mime: att.mime as string, url: data?.signedUrl ?? null, data: ocr ? fields : null, suggestedAccountId: suggested_account_id ?? null };
}

/** Reads the receipt and suggests where it belongs. A failure leaves the file attached, to be read again later. */
async function read(actor: Actor, att: any, target: Target, file: Buffer) {
    if (!(await reserveAiCall(actor.orgId, DAILY_AI_BUDGET))) return att;
    const ocr = await ocrService.analyzeReceipt(undefined, file);
    if (!ocr || ocr.error) return att;
    const description = [ocr.vendor, ...(ocr.line_items || []).slice(0, 12).map((l) => l.description)].filter(Boolean).join(', ').slice(0, 300);
    const suggestion = description ? await suggestCategory(actor.orgId, target.direction, description, target.amount, 0) : null;
    const ocr_json = { ...ocr, suggested_account_id: suggestion?.account?.id ?? null };
    await supabase.from('capture_attachments').update({ ocr_json, ocr_at: new Date().toISOString() }).eq('id', att.id);
    return { ...att, ocr_json };
}

async function latest(actor: Actor, target: Target) {
    const { data, error } = await supabase.from('capture_attachments').select('*').eq('organization_id', actor.orgId).eq('source_table', 'UPLOAD')
        .in('source_id', target.linkedIds).order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (error) throw new ReceiptError(error.message, 500);
    return data;
}

export async function get(actor: Actor, targetId: unknown) {
    const att = await latest(actor, await resolveTarget(actor, targetId));
    return { receipt: att ? await view(att) : null };
}

export async function attach(actor: Actor, body: { targetId?: unknown; fileBase64?: unknown; mime?: unknown }) {
    const target = await resolveTarget(actor, body.targetId);
    const mime = typeof body.mime === 'string' ? body.mime.toLowerCase() : '';
    if (!MIME_EXT[mime]) throw new ReceiptError('Attach a photo (JPG, PNG, WebP) or a PDF');
    const buf = Buffer.from(typeof body.fileBase64 === 'string' ? body.fileBase64 : '', 'base64');
    if (!buf.length) throw new ReceiptError('The file is empty');
    if (buf.length > MAX_BYTES) throw new ReceiptError('The file is larger than 3 MB. Try a photo of the receipt instead.', 413);

    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const { data: same } = await supabase.from('capture_attachments').select('*').eq('organization_id', actor.orgId).eq('sha256', sha256).maybeSingle();
    let att = same;
    if (same) {
        if (same.source_id && same.source_table === 'UPLOAD' && !target.linkedIds.includes(same.source_id)) throw new ReceiptError('This receipt is already attached to another transaction', 409);
        if (same.source_table !== 'UPLOAD') throw new ReceiptError('This file is already in your captured messages', 409);
        const { error } = await supabase.from('capture_attachments').update({ source_id: target.id }).eq('id', same.id);
        if (error) throw new ReceiptError(`Could not attach the file: ${error.message}`, 500);
    } else {
        const path = `${actor.orgId}/receipts/${sha256}.${MIME_EXT[mime]}`;
        const { error: upErr } = await supabase.storage.from(CAPTURE_BUCKET).upload(path, buf, { contentType: mime, upsert: false });
        if (upErr && !/exists/i.test(upErr.message)) throw new ReceiptError(`Could not store the file: ${upErr.message}`, 500);
        const { data, error } = await supabase.from('capture_attachments').insert({
            organization_id: actor.orgId, uploaded_by: actor.id, source_table: 'UPLOAD', source_id: target.id, storage_path: path, mime, size_bytes: buf.length, sha256,
        }).select('*').single();
        if (error || !data) throw new ReceiptError(`Could not save the file: ${error?.message}`, 500);
        att = data;
    }
    if (!att.ocr_json) att = await read(actor, att, target, buf);
    return { receipt: await view(att) };
}

/** Reads it again (the first attempt failed, or the AI was unavailable). */
export async function reread(actor: Actor, targetId: unknown) {
    const target = await resolveTarget(actor, targetId);
    let att = await latest(actor, target);
    if (!att) throw new ReceiptError('No receipt is attached', 404);
    const { data: file, error } = await supabase.storage.from(CAPTURE_BUCKET).download(att.storage_path);
    if (error || !file) throw new ReceiptError('Could not open the stored file', 500);
    att = await read(actor, att, target, Buffer.from(await file.arrayBuffer()));
    return { receipt: await view(att) };
}

export async function remove(actor: Actor, targetId: unknown) {
    const att = await latest(actor, await resolveTarget(actor, targetId));
    if (!att) return { ok: true };
    // A file that transaction capture also drafted something from is only unlinked, never deleted.
    const { data: used } = await supabase.from('transaction_captures').select('id').eq('organization_id', actor.orgId).contains('source_ids', [att.id]).limit(1).maybeSingle();
    if (used) await supabase.from('capture_attachments').update({ source_id: null }).eq('id', att.id);
    else {
        const { error } = await supabase.from('capture_attachments').delete().eq('id', att.id).eq('organization_id', actor.orgId);
        if (error) throw new ReceiptError(`Could not remove it: ${error.message}`, 500);
        await supabase.storage.from(CAPTURE_BUCKET).remove([att.storage_path]);
    }
    return { ok: true };
}
