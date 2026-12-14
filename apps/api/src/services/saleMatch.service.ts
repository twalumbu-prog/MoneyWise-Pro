/**
 * saleMatch.service.ts — finds which recorded mobile money sales a wallet deposit paid for, and links them (the
 * collection charge booked as an expense) through depositTransfer.service. Used by the LINK_SALES automation.
 */
import { supabase } from '../lib/supabase';
import { cashbookService } from './cashbook.service';
import { matchDeposit, DepositToMatch, SaleCandidate, SaleMatch } from './saleMatchRules';
import { linkDepositTransfer } from './depositTransfer.service';

/** Sales whose money is still sitting in the external account. */
export async function openSales(orgId: string, sourceType: string): Promise<SaleCandidate[]> {
    const since = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
    const [sales, transfers, legs] = await Promise.all([
        supabase.from('api_sales').select('external_reference, receipt_number, amount, sale_date').eq('organization_id', orgId)
            .eq('status', 'COMPLETED').eq('account_type', sourceType).gte('sale_date', since).limit(1000),
        supabase.from('api_transfers').select('sale_external_reference').eq('organization_id', orgId).limit(5000),
        supabase.from('cashbook_entries').select('description').eq('organization_id', orgId).eq('account_type', sourceType)
            .like('external_reference', '%-CASHOUT').gte('date', since).limit(1000),
    ]);
    const error = sales.error ?? transfers.error ?? legs.error;
    if (error) throw new Error(`Could not read sales: ${error.message}`);

    // A link covering several sales claims only the first in api_transfers; the leg's description names them all.
    const moved = new Set((transfers.data ?? []).map((t: any) => t.sale_external_reference as string));
    const receipts = new Set((legs.data ?? []).flatMap((l: any) => String(l.description ?? '').match(/REC-\d{4}-\d+/g) ?? []));

    return (sales.data ?? [])
        .filter((s: any) => !moved.has(s.external_reference) && !receipts.has(s.receipt_number))
        .map((s: any) => ({ reference: s.external_reference, receiptNumber: s.receipt_number, amount: Number(s.amount), date: s.sale_date }));
}

/** The match for one deposit, provided the external account still holds that much. */
export async function findSaleMatch(orgId: string, sourceType: string, deposit: DepositToMatch, open: SaleCandidate[]): Promise<SaleMatch | null> {
    const match = matchDeposit(deposit, open);
    if (!match) return null;
    // Money moved by hand, without naming a sale, leaves that sale looking open. The balance says whether it is.
    const balance = await cashbookService.getCurrentBalance(orgId, sourceType);
    return balance + 0.005 >= match.gross ? match : null;
}

export async function linkSaleMatch(orgId: string, depositId: string, match: SaleMatch) {
    const [first, ...rest] = match.sales.map(s => s.reference);
    return linkDepositTransfer({ organizationId: orgId, depositId, saleExternalReference: first, additionalSaleReferences: rest });
}
