/**
 * MEW3 Apartments (Dec 2026 P&L corrections, approved by the owner). DRY RUN unless --apply. Safe to re-run.
 *  1. Link two multi-receipt wallet deposits to their sales (#206-208, #210-212), same legs as depositTransfer.service.
 *  2. Classify four guest deposits that have no sale to Accommodation Revenue (amount received; no sales receipt).
 *  3. Move the 3 Dec payroll (K1,520) from Wages and salaries control to Employee Wages and Costs.
 *   npx ts-node --transpile-only src/scripts/mew3_december_fixes.ts [--apply]
 */
import 'dotenv/config';
import { supabase } from '../lib/supabase';
import { cashbookService } from '../services/cashbook.service';
import { ledgerService } from '../services/ledger.service';
import { createManualJournal } from '../services/journalEntry.service';
import { cashOutReference, feeReference } from '../services/depositTransferRules';

const ORG = '73937936-5b95-4351-b5a8-174563362173';
const LINKS = [
    { deposit: 'CR-2026-0137', receipts: ['206', '207', '208'], date: '2026-12-06', gross: 3600, net: 3564 },
    { deposit: 'CR-2026-0140', receipts: ['210', '211', '212'], date: '2026-12-09', gross: 1200, net: 1188 },
];
const GUEST_DEPOSITS: Array<[string, number]> = [['CR-2026-0128', 302], ['CR-2026-0129', 8323], ['CR-2026-0130', 351.5], ['CR-2026-0133', 643.5]];

const acct = async (code: string) => {
    const { data, error } = await supabase.from('accounts').select('id').eq('organization_id', ORG).eq('code', code).single();
    if (error) throw error;
    return data.id as string;
};
const deposit = async (ref: string, amount: number) => {
    const { data, error } = await supabase.from('cashbook_entries').select('id, date, debit, account_id, external_reference, reference_number, entry_type, account_type, status')
        .eq('organization_id', ORG).eq('reference_number', ref).single();
    if (error) throw error;
    if (Number(data.debit) !== amount || data.entry_type !== 'INFLOW' || data.account_type !== 'MONEYWISE_WALLET' || data.status === 'PENDING') throw new Error(`${ref} is not the expected deposit`);
    return data;
};

async function main() {
    const apply = process.argv.includes('--apply');
    console.log(apply ? '*** APPLY ***' : 'DRY RUN');
    const fees = await acct('QB-28'), income = await acct('4000'), wages = await acct('6000'), control = await acct('QB-48');

    for (const l of LINKS) {
        const dep = await deposit(l.deposit, l.net);
        const refs = l.receipts.map(r => `kaizen:mew3:${l.date}:r${r}`);
        const { data: sales, error } = await supabase.from('api_sales').select('external_reference, amount, account_type, receipt_number').eq('organization_id', ORG).eq('status', 'COMPLETED').in('external_reference', refs);
        if (error) throw error;
        const gross = (sales ?? []).reduce((s, x) => s + Number(x.amount), 0), fee = Math.round((gross - l.net) * 100) / 100;
        if (sales?.length !== refs.length || gross !== l.gross || sales.some(s => s.account_type !== 'AIRTEL_MONEY')) throw new Error(`${l.deposit}: sales do not match`);
        const depRef = (dep.external_reference || dep.reference_number) as string;
        const { data: have } = await supabase.from('cashbook_entries').select('id').eq('organization_id', ORG).in('external_reference', [cashOutReference(depRef), feeReference(depRef)]);
        console.log(`${l.deposit} <-> receipts ${l.receipts.join(', ')}: gross ${gross} net ${l.net} fee ${fee}${have?.length ? ' (already booked)' : ''}`);
        if (!apply || have?.length) continue;
        const claim = await supabase.from('api_transfers').insert({ organization_id: ORG, deposit_entry_id: dep.id, sale_external_reference: refs[0], source_account_type: 'AIRTEL_MONEY', status: 'PENDING' }).select('id').single();
        if (claim.error) throw claim.error;
        const tag = `Receipts #${l.receipts.join(', #')} | Sales ${sales.map(s => s.receipt_number).join(' + ')} | Deposit ${l.deposit}`;
        const ids: string[] = [];
        for (const [kind, credit, ref] of [['ADJUSTMENT', l.net, cashOutReference(depRef)], ['EXPENSE', fee, feeReference(depRef)]] as const) {
            const e: any = await cashbookService.createEntry(ORG, {
                entry_type: kind, debit: 0, credit, date: dep.date, account_type: 'AIRTEL_MONEY', external_reference: ref,
                description: kind === 'ADJUSTMENT' ? `Transfer to MoneyWise: Mobile Money ➡️ MoneyWise Wallet (Outflow) | ${tag}` : `Collection fee — Mobile Money ➡️ MoneyWise Wallet | ${tag}`,
                account_id: kind === 'EXPENSE' ? fees : null, status: kind === 'EXPENSE' ? 'ACCOUNTED' : 'COMPLETED',
            } as any);
            ids.push(e.id);
        }
        await ledgerService.repostForCashbookEntry(dep.id);
        const done = await supabase.from('api_transfers').update({ status: 'COMPLETED', gross_amount: gross, net_amount: l.net, fee_amount: fee, transfer_date: dep.date, entry_ids: ids, completed_at: new Date().toISOString() }).eq('id', claim.data.id);
        if (done.error) throw done.error;
    }

    for (const [ref, amount] of GUEST_DEPOSITS) {
        const dep = await deposit(ref, amount);
        if (dep.account_id && dep.account_id !== income) throw new Error(`${ref} was classified elsewhere since the check`);
        console.log(`${ref} K${amount} -> Accommodation Revenue${dep.account_id ? ' (already)' : ''}`);
        if (!apply) continue;
        const u = await supabase.from('cashbook_entries').update({ account_id: income, status: 'ACCOUNTED' }).eq('id', dep.id).eq('organization_id', ORG);
        if (u.error) throw u.error;
        await ledgerService.repostForCashbookEntry(dep.id);
    }

    const { data: posted } = await supabase.from('journal_entries').select('id').eq('organization_id', ORG).eq('source_type', 'MANUAL').ilike('description', '%REQ-2026-0035%').limit(1);
    console.log(`Payroll K1520: control -> wages${posted?.length ? ' (already posted)' : ''}`);
    if (apply && !posted?.length) {
        await createManualJournal(ORG, null, {
            date: '2026-12-03', reference: 'MEW3-CORR-17', description: 'Payroll paid under REQ-2026-0035 was held in Wages and salaries control: Employee Wages and Costs',
            lines: [{ account_id: wages, debit: 1520 }, { account_id: control, credit: 1520 }],
        } as any);
    }
}
main().then(() => process.exit()).catch(e => { console.error('FAILED', e.message ?? e); process.exit(1); });
