import crypto from 'crypto';
import axios from 'axios';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { relayOn, relayAdapter } from './fixedIpRelay';
import { supabase } from '../lib/supabase';

/**
 * Checks a person's NRC number against the national register through Smart Data (mysmartdata.tech), and compares the name and date of
 * birth it holds with their KYC profile.
 *
 * It stays switched off until SMARTDATA_API_KEY is set. The key only works from listed addresses, so the call goes through FIXIE_URL
 * when that is set. Every lookup is paid for, so the same details are never looked up twice and one person gets a few lookups a day.
 * Nothing here blocks a person: a difference sends the profile to a human to look at.
 *
 * What the register returns is not stored or shown to anyone: only whether it agreed, which parts differed, and Smart Data's reference.
 * Saved in kyc_document_checks under the slot "nrc_registry", so no new table is needed.
 */

const SLOT = 'nrc_registry';
export const DAILY_LOOKUPS = 5;
const apiKey = () => (process.env.SMARTDATA_API_KEY ?? '').trim();
const baseUrl = () => (process.env.SMARTDATA_URL || 'https://mysmartdata.tech').replace(/\/$/, '');

export const nrcRegistryEnabled = () => !!apiKey();

export type NrcState = 'OFF' | 'NOT_STARTED' | 'NOT_APPLICABLE' | 'VERIFIED' | 'REVIEW' | 'NOT_FOUND' | 'ERROR';
export interface NrcStatus { state: NrcState; message: string; checkedAt?: string; reference?: string; differences?: string[] }

const MESSAGE: Record<NrcState, string> = {
    OFF: 'The NRC register check isn’t switched on yet.',
    NOT_STARTED: 'Your NRC hasn’t been checked against the national register yet.',
    NOT_APPLICABLE: 'The register check needs an NRC number (123456/78/1) and your first and last name.',
    VERIFIED: 'Your details match the national register.',
    REVIEW: 'Some details differ from the national register, so a person will take a look.',
    NOT_FOUND: 'That NRC number wasn’t found in the national register. Check you typed it correctly.',
    ERROR: 'We couldn’t reach the national register. You can carry on; it can be checked later.',
};

const status = (state: NrcState, extra: Partial<NrcStatus> = {}): NrcStatus => ({ state, message: MESSAGE[state], ...extra });
/** Answers that are final for the same details: asking again would only be paid for twice. */
const FINAL: NrcState[] = ['VERIFIED', 'REVIEW', 'NOT_FOUND'];

const words = (s: unknown) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/['’]/g, '').replace(/[^a-z]/g, ' ').split(/\s+/).filter(Boolean);

interface Subject { nrc: string; first: string; last: string; dob: string; fingerprint: string }

/** The details to look up, or null when this profile has nothing the register can answer. */
function subject(userId: string, applicant: Record<string, any> | null | undefined, idType: string | null | undefined): Subject | null {
    if (!/^nrc$/i.test(String(idType ?? ''))) return null;
    const digits = String(applicant?.id_number ?? '').replace(/\s+/g, '');
    if (!/^(\d{6}\/\d{2}\/\d|\d{9})$/.test(digits)) return null;
    const plain = digits.replace(/\//g, '');
    const nrc = `${plain.slice(0, 6)}/${plain.slice(6, 8)}/${plain.slice(8)}`;
    const first = words(applicant?.first_name).join(' '), last = words(applicant?.last_name).join(' ');
    if (!first || !last) return null;
    const dob = String(applicant?.date_of_birth ?? '').slice(0, 10);
    const fingerprint = `registry:${crypto.createHash('sha256').update([userId, nrc, first, last, dob].join('|')).digest('hex')}`;
    return { nrc, first, last, dob, fingerprint };
}

async function stored(userId: string): Promise<{ path: string; details: any; checked_at: string } | null> {
    const { data, error } = await supabase.from('kyc_document_checks').select('path, details, checked_at').eq('user_id', userId).eq('slot', SLOT).maybeSingle();
    if (error) throw new Error(error.message);
    return data as any;
}

const fromRow = (row: { details: any; checked_at: string }): NrcStatus =>
    status(row.details?.state ?? 'ERROR', { checkedAt: row.checked_at, reference: row.details?.reference, differences: row.details?.differences });

/** One paid call to the register. Throws when no real answer came back. */
async function lookUp(nrc: string): Promise<{ found: boolean; reference?: string; data?: any }> {
    const fixie = (process.env.FIXIE_URL ?? '').trim();
    const agent = fixie ? new HttpsProxyAgent(fixie) : undefined;
    let refused = 0;
    agent?.on('proxyConnect', (c: { statusCode: number }) => { if (c.statusCode !== 200) refused = c.statusCode; });
    const res = await axios.post(`${baseUrl()}/api/v1/nrc/verify`, { nrc_number: nrc, country: 'ZM' }, {
        headers: { 'X-API-Key': apiKey(), accept: 'application/json' }, timeout: 12_000, validateStatus: () => true, maxRedirects: 0,
        // On Cloudflare there is no proxy to tunnel through: the Supabase relay makes the call from the fixed addresses.
        ...(relayOn() ? { adapter: relayAdapter } : agent ? { httpsAgent: agent, proxy: false as const } : {}),
    }).catch((e: any) => { throw new Error(refused ? `fixed-address service refused the connection (${refused})` : e?.code || e?.message || 'no answer'); });
    // The proxy's own refusal arrives looking like an answer: it must never be read as one.
    if (refused) throw new Error(`fixed-address service refused the connection (${refused})`);
    const body: any = res.data;
    if (res.status === 200 && body?.success === true && body.data?.full_name) return { found: true, reference: body.reference, data: body.data };
    if (body?.error?.code === 'SMARTDATA_NOT_FOUND') return { found: false, reference: body.reference };
    throw new Error(String(body?.error?.code || `unexpected answer ${res.status}`));
}

function compare(who: Subject, data: any): string[] {
    const differences: string[] = [];
    const theirs = new Set(words([data.full_name, data.first_name, data.middle_name, data.last_name].filter(Boolean).join(' ')));
    if (![...who.first.split(' '), ...who.last.split(' ')].every((w) => theirs.has(w))) differences.push('name');
    const dob = String(data.date_of_birth ?? '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(dob) && who.dob && dob !== who.dob) differences.push('date of birth');
    if (data.is_active === false) differences.push('card not active');
    return differences;
}

/** Looks the person up if these details haven't been answered yet. Never throws: a check that can't run must not stop a save. */
export async function checkNrc(userId: string, applicant: Record<string, any> | null | undefined, idType: string | null | undefined, now = Date.now()): Promise<NrcStatus> {
    try {
        if (!nrcRegistryEnabled()) return status('OFF');
        const who = subject(userId, applicant, idType);
        if (!who) return status('NOT_APPLICABLE');
        const row = await stored(userId);
        if (row && row.path === who.fingerprint && FINAL.includes(row.details?.state)) return fromRow(row);
        const attempts: string[] = (Array.isArray(row?.details?.attempts) ? row!.details.attempts : []).filter((t: string) => now - Date.parse(t) < 86_400_000);
        if (attempts.length >= DAILY_LOOKUPS) return status('ERROR', { message: 'You’ve reached today’s limit for register checks. Try again tomorrow.' });
        attempts.push(new Date(now).toISOString());

        const save = async (state: NrcState, details: Record<string, unknown>) => {
            const checkedAt = new Date(now).toISOString();
            const { error } = await supabase.from('kyc_document_checks').upsert({
                user_id: userId, slot: SLOT, path: who.fingerprint, score: state === 'VERIFIED' ? 100 : 0, level: state === 'VERIFIED' ? 'good' : 'poor',
                usable: state !== 'NOT_FOUND', issues: [], details: { state, attempts, ...details }, checked_at: checkedAt,
            }, { onConflict: 'user_id,slot' });
            if (error) throw new Error(error.message);
            return fromRow({ details: { state, ...details }, checked_at: checkedAt });
        };
        // The attempt is recorded before paying for it: if it can't be recorded, no lookup is made.
        await save('ERROR', {});

        let answer;
        try { answer = await lookUp(who.nrc); }
        catch (e: any) {
            console.error('[NrcRegistry] lookup failed:', e?.message ?? e);
            return await save('ERROR', { error: String(e?.message ?? e).slice(0, 120) });
        }
        if (!answer.found) return await save('NOT_FOUND', { reference: answer.reference });
        const differences = compare(who, answer.data);
        return await save(differences.length ? 'REVIEW' : 'VERIFIED', { reference: answer.reference, differences });
    } catch (e: any) {
        console.error('[NrcRegistry] check failed:', e?.message ?? e);
        return status('ERROR');
    }
}

/** What is already known about exactly these details. Never makes a lookup. */
export async function nrcStatus(userId: string, applicant: Record<string, any> | null | undefined, idType: string | null | undefined): Promise<NrcStatus> {
    try {
        if (!nrcRegistryEnabled()) return status('OFF');
        const who = subject(userId, applicant, idType);
        if (!who) return status('NOT_APPLICABLE');
        const row = await stored(userId);
        return row && row.path === who.fingerprint ? fromRow(row) : status('NOT_STARTED');
    } catch (e: any) {
        console.error('[NrcRegistry] status failed:', e?.message ?? e);
        return status('ERROR');
    }
}

/** The same two, for the person's saved profile. */
async function savedProfile(userId: string) {
    const { data, error } = await supabase.from('investor_kyc_profiles').select('applicant, id_type').eq('user_id', userId).maybeSingle();
    if (error) throw new Error(error.message);
    return { applicant: (data?.applicant ?? null) as Record<string, any> | null, idType: (data?.id_type ?? null) as string | null };
}
export const myNrcStatus = async (userId: string) => { const p = await savedProfile(userId); return nrcStatus(userId, p.applicant, p.idType); };
export const checkMyNrc = async (userId: string) => { const p = await savedProfile(userId); return checkNrc(userId, p.applicant, p.idType); };
