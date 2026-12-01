/**
 * Backfill (Dec 2026): "Transfer to MoneyWise" legs used to post against Suspense and left the wallet deposit with no
 * account (empty "Select Credit Account…"). Re-post every `-CASHOUT` leg and its wallet deposit that are still
 * unclassified so both take the "Transfers between accounts" clearing account (see ledger.service).
 * Deposits already classified to something else are listed, not touched.
 *   npx ts-node --transpile-only src/scripts/backfill_transfer_clearing.ts [--org <id>] [--apply]
 */
import 'dotenv/config';
import { supabase } from '../lib/supabase';
import { ledgerService } from '../services/ledger.service';

async function main() {
    const apply = process.argv.includes('--apply');
    const org = process.argv.includes('--org') ? process.argv[process.argv.indexOf('--org') + 1] : null;
    let q = supabase.from('cashbook_entries').select('id, organization_id, external_reference, account_id, credit, account_type, date').eq('entry_type', 'ADJUSTMENT').like('external_reference', '%-CASHOUT');
    if (org) q = q.eq('organization_id', org);
    const { data: legs, error } = await q;
    if (error) throw error;
    const { data: orgs } = await supabase.from('organizations').select('id, name');
    const N = Object.fromEntries((orgs || []).map(o => [o.id, o.name]));
    let fixLegs = 0, fixDeps = 0, missing = 0;
    const skipped: string[] = [];
    for (const leg of legs || []) {
        const ref = leg.external_reference.replace(/-CASHOUT$/, '');
        const { data: deps } = await supabase.from('cashbook_entries').select('id, account_id, reference_number, debit, accounts!account_id(code, name)')
            .eq('organization_id', leg.organization_id).eq('account_type', 'MONEYWISE_WALLET').eq('entry_type', 'INFLOW').neq('status', 'PENDING')
            .or(`external_reference.eq.${ref},reference_number.eq.${ref}`);
        const dep = (deps || [])[0];
        const todo = [] as string[];
        if (!leg.account_id) { todo.push(leg.id); fixLegs++; }
        if (!dep) missing++;
        else if (!dep.account_id) { todo.push(dep.id); fixDeps++; }
        else if ((dep as any).accounts?.code !== 'SYS-WALLET-TRANSFER') skipped.push(`${N[leg.organization_id]} ${dep.reference_number} K${dep.debit} already classified to ${(dep as any).accounts?.code} ${(dep as any).accounts?.name}`);
        if (apply) for (const id of todo) await ledgerService.repostForCashbookEntry(id);
    }
    console.log(`${apply ? 'APPLIED' : 'DRY RUN'}: ${legs?.length} transfer legs; ${fixLegs} legs + ${fixDeps} deposits to re-post; ${missing} legs with no deposit found`);
    const byOrg: Record<string, number> = {};
    for (const l of legs || []) byOrg[N[l.organization_id]] = (byOrg[N[l.organization_id]] || 0) + 1;
    console.log('legs by org:', byOrg);
    if (skipped.length) { console.log('Deposits classified to another account (NOT changed — check for double counting):'); skipped.forEach(s => console.log('  ', s)); }
}
main().then(() => process.exit()).catch(e => { console.error('FAILED', e); process.exit(1); });
