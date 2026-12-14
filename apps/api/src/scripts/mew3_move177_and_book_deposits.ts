/**
 * MEW3 Apartments (1 Dec 2026):
 *  1. sale #177 (REC-2026-0083, K900) was posted by Kaizen as Airtel Money but was actually cash -> move to Cash on Hand;
 *  2. book three wallet deposits that had no Kaizen receipt as sales and link each to its deposit with the collection fee.
 * Gross amounts are ESTIMATED from the observed Lenco fee pattern (K5 + 1%): Beverly 1,970 -> 1,945.30; Musonda 450 -> 440.50.
 * UNZA staff 4,445 has no clean fit, so gross is taken as K4,500 (fee K55).
 *   npx ts-node --transpile-only src/scripts/mew3_move177_and_book_deposits.ts [--apply]
 */
import 'dotenv/config';
import { supabase } from '../lib/supabase';
import { recordManualSale } from '../services/manualSale.service';
import { linkDepositTransfer } from '../services/depositTransfer.service';

const ORG = '73937936-5b95-4351-b5a8-174563362173';
const SALE177 = 'fb6e8277-a642-4bf1-9b74-44c91edd1ffd';
const SALES = [
    { ref: 'manual:mew3:2026-11-24:beverly-chanda-ext', date: '2026-11-24', gross: 1970, deposit: 'CR-2026-0098', name: 'Beverly Chanda', item: 'Accommodation – Beverly Chanda (extension)' },
    { ref: 'manual:mew3:2026-11-27:musonda-ext-3', date: '2026-11-27', gross: 450, deposit: 'CR-2026-0106', name: 'Mr Musonda Machiko', item: 'Accommodation – Musonda Machiko (extension)' },
    { ref: 'manual:mew3:2026-11-28:unza-staff', date: '2026-11-28', gross: 4500, deposit: 'CR-2026-0115', name: 'UNZA staff', item: 'Accommodation for UNZA staff' },
];

async function main() {
    const apply = process.argv.includes('--apply');
    console.log(apply ? 'APPLY' : 'DRY RUN');
    const { data: cash } = await supabase.from('accounts').select('id').eq('organization_id', ORG).eq('code', 'CASH-ON-HAND').single();
    const { data: income } = await supabase.from('accounts').select('id').eq('organization_id', ORG).eq('code', '4000').single();

    // 1. #177 -> Cash
    const { data: ce } = await supabase.from('cashbook_entries').select('id, account_type, description').eq('id', SALE177).single();
    console.log(`#177 currently ${ce?.account_type}`);
    if (apply && ce?.account_type !== 'CASH') {
        const { data: je } = await supabase.from('journal_entries').select('id').eq('source_id', SALE177);
        const jl = await supabase.from('journal_lines').update({ account_id: cash!.id }).in('journal_entry_id', (je ?? []).map(j => j.id)).eq('debit', 900).select('id');
        if (jl.error) throw jl.error;
        const u = await supabase.from('cashbook_entries').update({ account_type: 'CASH', description: ce!.description.replace('| Airtel Money', '| Cash') }).eq('id', SALE177);
        if (u.error) throw u.error;
        await supabase.from('api_sales').update({ account_type: 'CASH' }).eq('organization_id', ORG).eq('external_reference', 'kaizen:mew3:2026-11-20:r177');
        console.log(`  moved ${jl.data?.length} journal line(s) to Cash on Hand`);
    }

    // 2. three sales + links
    for (const s of SALES) {
        console.log(`${s.ref}: gross K${s.gross} date ${s.date} -> ${s.deposit}`);
        if (!apply) continue;
        const { data: have } = await supabase.from('api_sales').select('id, status').eq('organization_id', ORG).eq('external_reference', s.ref).maybeSingle();
        if (!have) {
            const claim = await supabase.from('api_sales').insert({ organization_id: ORG, external_reference: s.ref, status: 'PENDING' }).select('id').single();
            if (claim.error) throw claim.error;
            const r = await recordManualSale({
                organizationId: ORG, userId: null,
                items: [{ custom: true, name: s.item, income_account_id: income!.id, quantity: 1, price: s.gross }],
                amount: s.gross, paymentDate: s.date, accountType: 'AIRTEL_MONEY', methodLabel: 'Mobile Money',
                customerName: s.name, reference: s.ref,
            });
            await supabase.from('api_sales').update({ status: 'COMPLETED', receipt_number: r.referenceNumber, amount: r.amount, sale_date: r.date, account_type: r.accountType, entry_ids: r.entryIds, completed_at: new Date().toISOString() }).eq('id', claim.data.id);
            console.log(`  sale ${r.referenceNumber} K${r.amount}`);
        } else console.log('  sale exists', have.status);
        const l = await linkDepositTransfer({ organizationId: ORG, saleExternalReference: s.ref, depositReference: s.deposit, dryRun: false });
        console.log(`  linked: gross K${l.transfer.gross_amount} net K${l.transfer.net_amount} fee K${l.transfer.fee_amount} [${l.created ? 'CREATED' : 'already'}]`);
    }
}
main().then(() => process.exit()).catch(e => { console.error('FAILED', e); process.exit(1); });
