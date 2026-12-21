import { supabase } from '../lib/supabase';
import { CODE_PASS_THROUGH } from './walletAccount.service';

/**
 * Who money has been held for. There is no column for it: the app writes "Held for Mary (school fees)" into the
 * transaction's wording, and this reads it back from the entries on the pass-through account.
 */
export interface HeldPerson { name: string; purpose: string | null; held: number; lastAt: string }

const HELD = /Held for ([^·(|]+?)\s*(?:\(([^)]*)\))?\s*(?=·|\||$)/;

export async function listHeldMoney(orgId: string): Promise<HeldPerson[]> {
    const { data: account } = await supabase.from('accounts').select('id').eq('organization_id', orgId).eq('code', CODE_PASS_THROUGH).maybeSingle();
    if (!account) return [];
    const { data, error } = await supabase.from('cashbook_entries').select('description, debit, credit, date, status')
        .eq('organization_id', orgId).eq('account_id', account.id).order('date', { ascending: false }).limit(1000);
    if (error) throw error;
    const people = new Map<string, HeldPerson>();
    for (const e of data ?? []) {
        if (['PENDING', 'FAILED', 'VOIDED', 'REVERSED'].includes(String(e.status))) continue;
        const match = HELD.exec(String(e.description ?? ''));
        if (!match) continue;
        const name = match[1].trim();
        const key = name.toLowerCase();
        const person = people.get(key) ?? { name, purpose: null, held: 0, lastAt: String(e.date) };
        person.purpose ??= match[2]?.trim() || null;
        // Money in adds to what is held for them; money handed on takes from it.
        person.held = Math.round((person.held + Number(e.debit || 0) - Number(e.credit || 0)) * 100) / 100;
        people.set(key, person);
    }
    return [...people.values()].slice(0, 100);
}
