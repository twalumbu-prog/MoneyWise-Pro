import { supabase } from '../../lib/supabase';
import { loadAccounts } from '../accounting.service';
import type { OrgContext } from './types';

/**
 * What the organisation already has, for one normalise pass: its accounts, its wallets (with the date from which each is
 * fed automatically — Lenco sync or SMS capture), existing wallet entries around the file's dates, and what earlier smart
 * imports posted. Wallet keys: CASH | BANK | AIRTEL_MONEY | EXT:<external wallet id> | MW:<MoneyWise wallet id>.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The cashbook columns a wallet key writes to. */
export function walletTarget(key: string): { account_type: string; wallet_id: string | null } {
    if (key.startsWith('MW:')) return { account_type: 'MONEYWISE_WALLET', wallet_id: key.slice(3) };
    if (key.startsWith('EXT:')) return { account_type: key.slice(4), wallet_id: null };
    if (['CASH', 'BANK', 'AIRTEL_MONEY'].includes(key)) return { account_type: key, wallet_id: null };
    throw new Error(`Unknown wallet “${key}”.`);
}

export function walletKeyOf(row: { account_type: string; wallet_id?: string | null }, mainWallet: string | null): string {
    if (row.account_type === 'MONEYWISE_WALLET') return `MW:${row.wallet_id || mainWallet || ''}`;
    if (UUID.test(row.account_type)) return `EXT:${row.account_type}`;
    return row.account_type;
}

export async function loadWallets(orgId: string): Promise<OrgContext['wallets'] & { main?: boolean }[]> {
    const [{ data: ext }, { data: mw }, legacy] = await Promise.all([
        supabase.from('external_wallets').select('id, name, provider_type').eq('organization_id', orgId).order('name'),
        supabase.from('organization_wallets').select('id, name, is_main').eq('organization_id', orgId).order('is_main', { ascending: false }),
        Promise.all(['BANK', 'AIRTEL_MONEY'].map(async (t) => {
            const { count } = await supabase.from('cashbook_entries').select('id', { count: 'exact', head: true }).eq('organization_id', orgId).eq('account_type', t);
            return count ? t : null;
        })),
    ]);
    const wallets: (OrgContext['wallets'][number] & { main?: boolean })[] = [{ key: 'CASH', name: 'Cash', kind: 'cash', coveredFrom: null }];
    if (legacy[0]) wallets.push({ key: 'BANK', name: 'Bank', kind: 'bank', coveredFrom: null });
    if (legacy[1]) wallets.push({ key: 'AIRTEL_MONEY', name: 'Airtel Money (cash book)', kind: 'mobile', coveredFrom: null });
    for (const e of ext ?? []) wallets.push({ key: `EXT:${e.id}`, name: e.name, kind: e.provider_type === 'BANK' ? 'bank' : e.provider_type === 'MOBILE_MONEY' ? 'mobile' : 'other', coveredFrom: null });
    for (const w of mw ?? []) wallets.push({ key: `MW:${w.id}`, name: w.name, kind: 'moneywise', coveredFrom: null, main: !!w.is_main });

    // Lenco-synced MoneyWise wallets are fed from their first entry onwards.
    for (const w of wallets.filter((x) => x.kind === 'moneywise')) {
        const { data } = await supabase.from('cashbook_entries').select('date').eq('organization_id', orgId).eq('account_type', 'MONEYWISE_WALLET').eq('wallet_id', w.key.slice(3)).neq('status', 'PENDING').order('date').limit(1);
        w.coveredFrom = data?.[0]?.date ?? null;
    }
    // Wallets fed by SMS / app capture: from the first captured entry onwards.
    const { data: caps } = await supabase.from('momo_captures').select('cashbook_entry_id').eq('organization_id', orgId).not('cashbook_entry_id', 'is', null).limit(5000);
    const ids = (caps ?? []).map((c: any) => c.cashbook_entry_id);
    for (let i = 0; i < ids.length; i += 300) {
        const { data } = await supabase.from('cashbook_entries').select('account_type, wallet_id, date').in('id', ids.slice(i, i + 300));
        for (const e of data ?? []) {
            const key = walletKeyOf(e as any, null);
            const w = wallets.find((x) => x.key === key);
            if (w && w.kind !== 'moneywise' && (!w.coveredFrom || (e as any).date < w.coveredFrom)) w.coveredFrom = (e as any).date;
        }
    }
    return wallets;
}

export async function loadContext(orgId: string, range: { from: string | null; to: string | null }): Promise<OrgContext> {
    const [accts, wallets] = await Promise.all([loadAccounts(orgId), loadWallets(orgId)]);
    const main = (wallets as any[]).find((w) => w.main)?.key?.slice(3) ?? null;
    const existing: OrgContext['existing'] = [];
    if (range.from && range.to) {
        const from = new Date(Date.parse(range.from) - 4 * 86400000).toISOString().slice(0, 10);
        const to = new Date(Date.parse(range.to) + 4 * 86400000).toISOString().slice(0, 10);
        for (let off = 0; off < 30000; off += 1000) {
            const { data } = await supabase.from('cashbook_entries')
                .select('id, account_type, wallet_id, date, debit, credit, description, reference_number, external_reference')
                .eq('organization_id', orgId).gte('date', from).lte('date', to).neq('status', 'PENDING').order('date').range(off, off + 999);
            for (const e of (data ?? []) as any[]) {
                const amt = Number(e.debit || 0) - Number(e.credit || 0);
                if (Math.abs(amt) < 0.005) continue;
                existing.push({ id: e.id, wallet: walletKeyOf(e, main), date: e.date, amount: Math.abs(amt), direction: amt > 0 ? 'in' : 'out', description: String(e.description || ''), reference: e.reference_number || null });
            }
            if (!data || data.length < 1000) break;
        }
    }
    const { data: batches } = await supabase.from('import_batches').select('refs').eq('organization_id', orgId).is('undone_at', null).limit(500);
    const importedFingerprints = new Set<string>();
    for (const b of batches ?? []) for (const f of ((b as any).refs?.fingerprints ?? []) as string[]) importedFingerprints.add(f);
    // Entries an earlier smart import wrote are matched exactly, not as "maybe the same".
    return {
        accounts: [...accts.values()].map((a) => ({ id: a.id, code: a.code, name: a.name, type: a.type })),
        wallets: wallets.map(({ key, name, kind, coveredFrom }) => ({ key, name, kind, coveredFrom })),
        existing, importedFingerprints,
    };
}
