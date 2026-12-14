/**
 * MEW3 (1 Dec 2026): classify payout lines that had no account (booked to Suspense) via manual journals.
 *  CORR-14 #00c810f9 Electricity K500 (Apartments 350 + Main house 150) -> Utilities
 *  CORR-15 #0cf7880a Plumber K120 -> Maintenance and Repairs
 *  CORR-16 Gotv change K85 (CR-2026-0104) returned to wallet -> reduces Utilities
 *   npx ts-node --transpile-only src/scripts/mew3_classify_payouts.ts [--apply]
 */
import 'dotenv/config';
import { supabase } from '../lib/supabase';
import { createManualJournal } from '../services/journalEntry.service';

const ORG = '73937936-5b95-4351-b5a8-174563362173';
const code = async (c: string) => (await supabase.from('accounts').select('id').eq('organization_id', ORG).eq('code', c).single()).data!.id as string;
const posted = async (needle: string) => !!(await supabase.from('journal_entries').select('id').eq('organization_id', ORG).eq('source_type', 'MANUAL').ilike('description', `%${needle}%`).limit(1)).data?.length;

async function main() {
    const apply = process.argv.includes('--apply');
    const susp = await code('QB-SUSPENSE'), util = await code('6400'), maint = await code('6500');
    const J = [
        { key: '#00c810f9', date: '2026-11-25', reference: 'MEW3-CORR-14', description: 'Requisition #00c810f9 Electricity K500 (Apartments K350, Main house K150) had no account: Utilities', lines: [{ account_id: util, debit: 500 }, { account_id: susp, credit: 500 }] },
        { key: '#0cf7880a', date: '2026-11-26', reference: 'MEW3-CORR-15', description: 'Requisition #0cf7880a Plumber payment K120 had no account: Maintenance and Repairs', lines: [{ account_id: maint, debit: 120 }, { account_id: susp, credit: 120 }] },
        { key: 'CR-2026-0104', date: '2026-11-26', reference: 'MEW3-CORR-16', description: 'Gotv change returned to the wallet (CR-2026-0104, K85): reduces Utilities (requisition #5bd7acdf)', lines: [{ account_id: susp, debit: 85 }, { account_id: util, credit: 85 }] },
    ];
    for (const j of J) {
        const have = await posted(j.key);
        console.log(j.reference, have ? 'exists' : (apply ? 'posting' : 'would post'), j.description);
        if (apply && !have) { const { key, ...p } = j; const r: any = await createManualJournal(ORG, null, p as any); console.log('  ->', r?.reference_number ?? ''); }
    }
}
main().then(() => process.exit()).catch(e => { console.error('FAILED', e.message ?? e); process.exit(1); });
