/**
 * Read-only replay of an organisation's wallet deposits through the sale-matching rules, compared with how each was
 * actually booked. Writes nothing.   npx ts-node --transpile-only src/scripts/backtest_sale_match.ts <orgId>
 */
import 'dotenv/config';
import { supabase } from '../lib/supabase';
import { matchDeposit, SaleCandidate } from '../services/saleMatchRules';

(async () => {
    const org = process.argv[2];
    if (!org) throw new Error('usage: backtest_sale_match.ts <orgId>');
    const [s, d, l] = await Promise.all([
        supabase.from('api_sales').select('external_reference, receipt_number, amount, sale_date').eq('organization_id', org).eq('status', 'COMPLETED').eq('account_type', 'AIRTEL_MONEY'),
        supabase.from('cashbook_entries').select('reference_number, date, debit, description, external_reference, created_at').eq('organization_id', org)
            .eq('account_type', 'MONEYWISE_WALLET').eq('entry_type', 'INFLOW').neq('status', 'PENDING').gt('debit', 0).order('created_at'),
        supabase.from('cashbook_entries').select('description, external_reference').eq('organization_id', org).like('external_reference', '%-CASHOUT'),
    ]);
    let open: SaleCandidate[] = (s.data ?? []).map((x: any) => ({ reference: x.external_reference, receiptNumber: x.receipt_number, amount: Number(x.amount), date: x.sale_date }));
    let agree = 0, differ = 0, extra = 0, missed = 0;
    for (const dep of d.data ?? []) {
        const actual: string[] = (l.data ?? []).filter((x: any) => x.external_reference === `${dep.external_reference}-CASHOUT` || x.external_reference === `${dep.reference_number}-CASHOUT`)
            .flatMap((x: any) => String(x.description).match(/REC-\d{4}-\d+/g) ?? []).sort();
        const m = matchDeposit({ amount: Number(dep.debit), date: dep.date, description: dep.description }, open);
        const got = (m?.sales.map(x => x.receiptNumber!) ?? []).sort();
        const label = `${dep.date} ${dep.reference_number} K${dep.debit} "${String(dep.description).split(' | Ref:')[0]}"`;
        if (actual.length && got.join() === actual.join()) agree++;
        else if (actual.length && got.length) { differ++; console.log('DIFFERS', label, 'rules', got.join('+'), 'actual', actual.join('+')); }
        else if (actual.length) { missed++; console.log('left alone (was linked by hand)', label, actual.join('+')); }
        else if (got.length) { extra++; console.log('WOULD LINK (not linked today)', label, got.join('+'), 'charge', m!.fee); }
        // Replay follows what really happened, so one disagreement does not cascade.
        const used = actual.length ? actual : got;
        open = open.filter(x => !used.includes(x.receiptNumber!));
    }
    console.log({ deposits: d.data?.length, agree, differ, leftAlone: missed, wouldAlsoLink: extra });
})().then(() => process.exit()).catch(e => { console.error(e.message); process.exit(1); });
