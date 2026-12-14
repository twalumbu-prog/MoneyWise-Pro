/**
 * One-off (MEW3, 30 Nov 2026): wallet deposit CR-2026-0118 (K886, "194 and 195") paid two Kaizen sales at once
 * (receipts #194 and #195, K450 each). depositTransfer.service links one sale to one deposit, so this books the same two
 * legs for the pair: Airtel credit K886 (offsets the deposit in Suspense) + collection fee K14 -> Transaction Charges.
 *   npx ts-node --transpile-only src/scripts/mew3_combined_transfer.ts --apply
 */
import 'dotenv/config';
import { supabase } from '../lib/supabase';
import { cashbookService } from '../services/cashbook.service';
import { cashOutReference, feeReference } from '../services/depositTransferRules';
const ORG = '73937936-5b95-4351-b5a8-174563362173';
const SALES = ['kaizen:mew3:2026-11-29:r194', 'kaizen:mew3:2026-11-29:r195'];
(async () => {
    if (!process.argv.includes('--apply')) { console.log('Add --apply'); return; }
    const { data: dep } = await supabase.from('cashbook_entries').select('id, date, debit, external_reference, reference_number').eq('organization_id', ORG).eq('reference_number', 'CR-2026-0118').single();
    const { data: sales } = await supabase.from('api_sales').select('external_reference, amount, account_type, receipt_number').eq('organization_id', ORG).in('external_reference', SALES);
    const gross = (sales ?? []).reduce((s, x) => s + Number(x.amount), 0), net = Number(dep!.debit), fee = Math.round((gross - net) * 100) / 100;
    console.log(`sales K${gross} deposit K${net} fee K${fee}`);
    if (gross !== 900 || net !== 886 || (sales ?? []).some(s => s.account_type !== 'AIRTEL_MONEY')) throw new Error('unexpected amounts');
    const depRef = dep!.external_reference as string;
    const { data: have } = await supabase.from('cashbook_entries').select('id').eq('organization_id', ORG).in('external_reference', [cashOutReference(depRef), feeReference(depRef)]);
    if (have?.length) { console.log('legs already booked'); return; }
    const { data: acct } = await supabase.from('accounts').select('id').eq('organization_id', ORG).eq('code', 'QB-28').single();
    const claim = await supabase.from('api_transfers').insert({ organization_id: ORG, deposit_entry_id: dep!.id, sale_external_reference: SALES[0], source_account_type: 'AIRTEL_MONEY', status: 'PENDING' }).select('id').single();
    if (claim.error) throw claim.error;
    const tag = `Receipts #194 and #195 | Sales ${(sales ?? []).map(s => s.receipt_number).join(' + ')} | Deposit ${dep!.reference_number}`;
    const ids: string[] = [];
    for (const [kind, credit, ref] of [['ADJUSTMENT', net, cashOutReference(depRef)], ['EXPENSE', fee, feeReference(depRef)]] as const) {
        const e: any = await cashbookService.createEntry(ORG, {
            entry_type: kind, debit: 0, credit, date: dep!.date, account_type: 'AIRTEL_MONEY', external_reference: ref,
            description: kind === 'ADJUSTMENT' ? `Transfer to MoneyWise: Mobile Money ➡️ MoneyWise Wallet (Outflow) | ${tag}` : `Collection fee — Mobile Money ➡️ MoneyWise Wallet | ${tag}`,
            account_id: kind === 'EXPENSE' ? acct!.id : null, status: kind === 'EXPENSE' ? 'ACCOUNTED' : 'COMPLETED',
        } as any);
        ids.push(e.id);
    }
    await supabase.from('api_transfers').update({ status: 'COMPLETED', gross_amount: gross, net_amount: net, fee_amount: fee, transfer_date: dep!.date, entry_ids: ids, completed_at: new Date().toISOString() }).eq('id', claim.data.id);
    console.log('booked', ids.join(', '));
})().then(() => process.exit()).catch(e => { console.error('FAILED', e.message ?? e); process.exit(1); });
