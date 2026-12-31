/**
 * Withdrawals. The investment companies have no system we can call (Longhorn publishes no form or online process), so a request is an
 * email to the company, which pays the investor's registered bank account itself. It stays PENDING until that money shows up in the
 * investor's bank records (payment messages, imported or uploaded statements) or they say it has. MoneyWise moves no money.
 */
import { supabase } from '../lib/supabase';
import { emailService } from './email.service';
import { getPortfolio } from './investmentPortfolio.service';
import { ledgerService } from './ledger.service';
import { escapeHtml, kwacha, pickArrival, readAmount, registeredBank, requestRows, rowsTable, type Arrival, type Payout } from '../utils/withdrawalRequest';

export class WithdrawalError extends Error { constructor(message: string, public httpStatus = 400) { super(message); } }

const COLS = 'id, investor_organization_id, investment_target_id, fund_id, amount, everything, payout, status, created_at, units_redeemed, received_amount, received_on, received_via, received_ref, received_account, previous_account_id, rejected_refs, account_number, sent_to';
const shape = (r: any, justConfirmed = false) => ({
    id: r.id, targetId: r.investment_target_id, fundId: r.fund_id, amount: Number(r.amount), everything: r.everything, payout: r.payout, status: r.status, createdAt: r.created_at,
    receivedAmount: r.received_amount != null ? Number(r.received_amount) : null, receivedOn: r.received_on, receivedVia: r.received_via, receivedAccount: r.received_account, justConfirmed,
});
const notReady = (e: any) => e?.code === '42P01' || e?.code === 'PGRST205' || e?.code === 'PGRST204' || e?.code === '42703';
const suspense = (a: any) => !a || a.code === 'SYS-WALLET-TRANSFER' || /suspense/i.test(`${a.code} ${a.name}`);
const dayOf = (iso: string) => new Date(Date.parse(iso) + 2 * 3_600_000).toISOString().slice(0, 10);

async function company(targetId: string) {
    const { data } = await supabase.from('investment_targets').select('display_name, organization:organizations(email)').eq('id', targetId).maybeSingle();
    const org: any = Array.isArray((data as any)?.organization) ? (data as any).organization[0] : (data as any)?.organization;
    return { name: String((data as any)?.display_name ?? 'the company'), email: String(org?.email ?? '').trim() };
}

async function person(userId: string, fallbackEmail: string) {
    const { data } = await supabase.from('users').select('name, email').eq('id', userId).maybeSingle();
    const email = String((data as any)?.email || fallbackEmail || '').trim();
    return { email, name: String((data as any)?.name || email) };
}

/** The investor's account with the company, and the bank account registered for it. */
async function registration(orgId: string, userId: string, targetId: string): Promise<{ accountNumber: string; bank: Payout }> {
    const { data: account } = await supabase.from('investor_accounts').select('account_number, applicant')
        .eq('investor_organization_id', orgId).eq('investment_target_id', targetId).eq('status', 'ACTIVE').maybeSingle();
    let bank = registeredBank((account as any)?.applicant);
    if (!bank.accountNumber) {
        // An account connected by number has no application, so use the details the person saved about themselves.
        const { data } = await supabase.from('investor_kyc_profiles').select('applicant').eq('user_id', userId).maybeSingle();
        bank = registeredBank((data as any)?.applicant);
    }
    return { accountNumber: String((account as any)?.account_number ?? '').trim(), bank };
}

/** Money that has come into the organisation's bank accounts since a date, from both places it can be recorded. */
async function arrivalsSince(orgId: string, since: string): Promise<(Arrival & { accountId: string | null })[]> {
    const { data: banks } = await supabase.from('external_wallets').select('id, name').eq('organization_id', orgId).eq('provider_type', 'BANK');
    if (!banks?.length) return [];
    const ids = banks.map((b: any) => b.id as string), name = new Map(banks.map((b: any) => [b.id, b.name as string]));
    const [{ data: entries }, { data: lines }] = await Promise.all([
        supabase.from('cashbook_entries').select('id, date, debit, description, account_type, account_id').eq('organization_id', orgId)
            .in('account_type', ids).eq('entry_type', 'INFLOW').gt('debit', 0).gte('date', since).order('date').limit(500),
        supabase.from('bank_statement_lines').select('id, line_date, money_in, description, reference, external_wallet_id').eq('organization_id', orgId)
            .in('external_wallet_id', ids).gt('money_in', 0).gte('line_date', since).order('line_date').limit(500),
    ]);
    // Money moved between the person's own accounts is not a payment from the company.
    const moved = new Set<string>();
    const keys = (entries ?? []).map((x: any) => `xfer:${x.id}`);
    for (let i = 0; i < keys.length; i += 200) {
        const { data } = await supabase.from('app_settings').select('key').in('key', keys.slice(i, i + 200));
        for (const r of data ?? []) moved.add((r as any).key.slice(5));
    }
    return [
        ...(entries ?? []).filter((x: any) => !moved.has(x.id)).map((x: any) => ({ ref: x.id, via: 'TRANSACTION' as const, date: String(x.date).slice(0, 10), amount: Number(x.debit), text: String(x.description ?? ''), account: name.get(x.account_type) ?? '', accountId: x.account_id ?? null })),
        ...(lines ?? []).map((x: any) => ({ ref: x.id, via: 'STATEMENT' as const, date: String(x.line_date).slice(0, 10), amount: Number(x.money_in), text: `${x.description ?? ''} ${x.reference ?? ''}`, account: name.get(x.external_wallet_id) ?? '', accountId: null })),
    ];
}

async function unitsFor(orgId: string, fundId: string, amount: number, everything: boolean, askedOn: string): Promise<number> {
    const p = (await getPortfolio(orgId)).positions.find((x) => x.fundId === fundId);
    if (!p || !(p.latestNav > 0)) return 0;
    // "Everything" means what was there when they asked, not money put in since.
    if (everything) return (p.purchases ?? []).filter((b) => b.date.slice(0, 10) <= askedOn).reduce((sum, b) => sum + b.units, 0);
    return Math.min(p.units, amount / p.latestNav);
}

/**
 * The money coming back is the investment being cashed in, not income. A transaction nobody has sorted (or that was taken for income)
 * moves to the company's investment account; anything the person sorted otherwise is left alone.
 */
async function bookArrival(orgId: string, targetId: string, entryId: string, current: string | null): Promise<string | null> {
    const [{ data: inv }, { data: now }] = await Promise.all([
        supabase.from('accounts').select('id').eq('organization_id', orgId).eq('code', `INV-${targetId.slice(0, 8).toUpperCase()}`).maybeSingle(),
        current ? supabase.from('accounts').select('code, name, type').eq('organization_id', orgId).eq('id', current).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    const a = now as any;
    if (!inv || (a && a.type !== 'INCOME' && !suspense(a))) return null;
    const { error } = await supabase.from('cashbook_entries').update({ account_id: (inv as any).id }).eq('id', entryId).eq('organization_id', orgId);
    if (error) return null;
    await ledgerService.repostForCashbookEntry(entryId).catch((e: any) => console.error('[Withdraw] repost failed', entryId, e?.message));
    return current;
}

/** Looks for each pending withdrawal's money and confirms the ones that have arrived. */
async function confirmArrived(orgId: string, rows: any[]) {
    const pending = rows.filter((r) => r.status === 'PENDING');
    const done = new Set<string>();
    if (!pending.length) return done;
    const arrivals = await arrivalsSince(orgId, pending.map((r) => dayOf(r.created_at)).sort()[0]);
    const taken = new Set(rows.map((r) => r.received_ref).filter(Boolean));
    for (const r of pending) {
        const hit = pickArrival(
            { amount: Number(r.amount), askedOn: dayOf(r.created_at), company: (await company(r.investment_target_id)).name, rejected: r.rejected_refs ?? [] },
            arrivals.filter((a) => !taken.has(a.ref)),
        ) as (Arrival & { accountId: string | null }) | null;
        if (!hit) continue;
        const patch: any = {
            status: 'CONFIRMED', units_redeemed: await unitsFor(orgId, r.fund_id, Number(r.amount), r.everything, dayOf(r.created_at)),
            received_amount: hit.amount, received_on: hit.date, received_via: hit.via, received_ref: hit.ref, received_account: hit.account, updated_at: new Date().toISOString(),
        };
        const { data } = await supabase.from('investment_withdrawals').update(patch).eq('id', r.id).eq('status', 'PENDING').select('id').maybeSingle();
        if (!data) continue;
        taken.add(hit.ref); done.add(r.id); Object.assign(r, patch);
        if (hit.via === 'TRANSACTION') {
            const previous = await bookArrival(orgId, r.investment_target_id, hit.ref, hit.accountId);
            if (previous) await supabase.from('investment_withdrawals').update({ previous_account_id: previous }).eq('id', r.id);
        }
    }
    return done;
}

async function list(orgId: string) {
    const { data, error } = await supabase.from('investment_withdrawals').select(COLS).eq('investor_organization_id', orgId).order('created_at', { ascending: false }).limit(100);
    if (error) { if (notReady(error)) return []; throw new Error(error.message); }
    const rows = data ?? [];
    const done = await confirmArrived(orgId, rows).catch((e) => { console.error('[Withdraw] could not check arrivals:', e?.message ?? e); return new Set<string>(); });
    return rows.map((r: any) => shape(r, done.has(r.id)));
}

async function payoutFor(orgId: string, userId: string, targetId: string) {
    return (await registration(orgId, userId, targetId)).bank;
}

async function request(p: { orgId: string; userId: string; userEmail: string; body: any }) {
    const fundId = String(p.body?.fundId ?? '');
    const position = (await getPortfolio(p.orgId)).positions.find((x) => x.fundId === fundId);
    if (!position) throw new WithdrawalError('You have nothing invested in this fund.', 404);
    const read = readAmount(p.body, position.value);
    if ('error' in read) throw new WithdrawalError(read.error);
    const { accountNumber, bank } = await registration(p.orgId, p.userId, position.targetId);
    const to = await company(position.targetId);
    if (!accountNumber) throw new WithdrawalError(`Connect your ${to.name} account number first.`, 409);
    if (!to.email) throw new WithdrawalError(`${to.name} has no email address in MoneyWise yet, so a request can’t be sent.`, 409);
    const who = await person(p.userId, p.userEmail);

    // Saved first: the one-pending-request index stops a second tap from emailing the company twice.
    const { data: row, error } = await supabase.from('investment_withdrawals').insert({
        investor_organization_id: p.orgId, investment_target_id: position.targetId, fund_id: fundId, user_id: p.userId,
        account_number: accountNumber, amount: read.amount, everything: read.everything, payout: bank, sent_to: to.email,
    }).select(COLS).single();
    if (error) {
        if (error.code === '23505') throw new WithdrawalError('You already have a withdrawal pending for this fund.', 409);
        if (notReady(error)) throw new WithdrawalError('Withdrawals are opening soon.', 409);
        throw new Error(error.message);
    }

    const table = rowsTable(requestRows({ investorName: who.name, email: who.email, accountNumber, fund: position.name, amount: read.amount, everything: read.everything, payout: bank }));
    let sent: unknown = false;
    try {
        sent = await emailService.sendEmail({
            to: to.email, replyTo: who.email || undefined,
            subject: `Withdrawal request – account ${accountNumber} – ${position.name}`,
            html: `<p>Dear ${escapeHtml(to.name)},</p><p>Please process the following withdrawal from my unit trust account.</p>${table}
                <p>Please confirm receipt, and tell me the processing time, any fees and anything else you need from me.</p>
                <p>Kind regards,<br>${escapeHtml(who.name)}</p>
                <p style="color:#64748b;font-size:12px;margin-top:20px">Sent from MoneyWise at the investor’s request. Reply to this email to reach them directly. Please verify the request with the investor before paying.</p>`,
        });
    } catch (e: any) { console.error('[Withdraw] email failed:', e?.message ?? e); }
    if (sent === false) {
        await supabase.from('investment_withdrawals').delete().eq('id', (row as any).id);
        throw new WithdrawalError('We couldn’t send the email, so nothing was requested. Please try again.', 502);
    }
    if (who.email) {
        emailService.sendEmail({
            to: who.email, replyTo: to.email, subject: `Your withdrawal request to ${to.name}`,
            html: `<p>We sent this request to ${escapeHtml(to.name)} (${escapeHtml(to.email)}). They pay you directly.</p>${table}<p>If you didn’t ask for this, reply to this email to tell them straight away.</p>`,
        }).catch(() => undefined);
    }
    return shape(row);
}

/**
 * What the investor can say about a request: the money arrived (CONFIRM), call it off (CANCEL, the company is told), or the arrival we
 * matched was something else (REOPEN, which puts it back to pending and restores how that transaction was sorted).
 */
async function close(p: { orgId: string; userId: string; userEmail: string; id: string; action: 'CONFIRM' | 'CANCEL' | 'REOPEN' }) {
    const { data } = await supabase.from('investment_withdrawals').select(COLS).eq('id', p.id).eq('investor_organization_id', p.orgId).maybeSingle();
    const row = data as any;
    const from = p.action === 'REOPEN' ? 'CONFIRMED' : 'PENDING';
    if (!row || row.status !== from) throw new WithdrawalError('That request has changed. Pull down to refresh.', 409);
    const patch: any = { updated_at: new Date().toISOString() };
    if (p.action === 'CANCEL') patch.status = 'CANCELLED';
    if (p.action === 'CONFIRM') Object.assign(patch, { status: 'CONFIRMED', received_via: 'MANUAL', received_amount: row.amount, received_on: dayOf(new Date().toISOString()), units_redeemed: await unitsFor(p.orgId, row.fund_id, Number(row.amount), row.everything, dayOf(row.created_at)) });
    if (p.action === 'REOPEN') Object.assign(patch, { status: 'PENDING', units_redeemed: null, received_via: null, received_amount: null, received_on: null, received_ref: null, received_account: null, previous_account_id: null, rejected_refs: [...(row.rejected_refs ?? []), ...(row.received_ref ? [row.received_ref] : [])] });
    const { data: after, error } = await supabase.from('investment_withdrawals').update(patch).eq('id', p.id).eq('status', from).select(COLS).maybeSingle();
    if (error?.code === '23505') throw new WithdrawalError('You already have a withdrawal pending for this fund.', 409);
    if (error) throw new Error(error.message);
    if (!after) throw new WithdrawalError('That request has changed. Pull down to refresh.', 409);
    if (p.action === 'REOPEN' && row.previous_account_id && row.received_ref) {
        await supabase.from('cashbook_entries').update({ account_id: row.previous_account_id }).eq('id', row.received_ref).eq('organization_id', p.orgId);
        await ledgerService.repostForCashbookEntry(row.received_ref).catch((e: any) => console.error('[Withdraw] repost failed', row.received_ref, e?.message));
    }
    if (p.action === 'CANCEL' && row.sent_to) {
        const who = await person(p.userId, p.userEmail);
        await emailService.sendEmail({
            to: row.sent_to, replyTo: who.email || undefined, subject: `Cancel withdrawal request – account ${row.account_number}`,
            html: `<p>Please cancel my withdrawal request of ${kwacha(Number(row.amount))} from account ${escapeHtml(row.account_number)}. Please confirm.</p><p>Kind regards,<br>${escapeHtml(who.name)}</p>`,
        }).catch((e) => console.error('[Withdraw] cancel email failed:', e?.message ?? e));
    }
    return shape(after);
}

export const investmentWithdrawalService = { list, payoutFor, request, close };
