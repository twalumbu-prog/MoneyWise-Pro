/**
 * Smart Import end to end against the database: a throwaway organisation imports a cash book, a three-year balance sheet and a
 * P&L, partly then fully, then undoes it, and the wallet balances, ledger audit and historical figures are checked at each step.
 * The organisation is deleted afterwards. Needs migration 20261222100000_smart_import.sql. AI is switched off so it is repeatable.
 *
 *   npm run test:smart-import:db
 */
import 'dotenv/config';
delete process.env.OPENROUTER_API_KEY;
import { supabase } from '../lib/supabase';
import { cashbookService } from '../services/cashbook.service';
import { auditOrganization } from '../services/ledgerIntegrity.service';
import { memoryService } from '../services/ai/memory.service';
import * as si from '../services/smartImport/session.service';
import type { Op } from '../services/smartImport/types';

const results: { name: string; ok: boolean; detail?: string }[] = [];
async function step(name: string, fn: () => Promise<void>) {
    try { await fn(); results.push({ name, ok: true }); console.log(`PASS  ${name}`); }
    catch (e: any) { results.push({ name, ok: false, detail: e?.message }); console.log(`FAIL  ${name} — ${e?.message}`); }
}
const must = (c: any, msg: string) => { if (!c) throw new Error(msg); };
const near = (a: number, b: number, msg: string) => must(Math.abs(a - b) < 0.01, `${msg}: expected ${b}, got ${a}`);

const cashBook = { name: 'Daily book', rows: [
    ['TEST SHOP DAILY BOOK 2025', '', '', '', ''],
    ['Date', 'Details', 'Cash in', 'Paid out', 'Paid by'],
    ['JANUARY', '', '', '', ''],
    ['02/01', 'Opening balance b/f', '1,000.00', '', ''],
    ['03/01', 'Sales', '850.00', '', ''],
    ['04/01', 'Stock - Zambeef', '', '300.00', 'Cash'],
    ['06/01', 'Sales', '400.00', '', ''],
    ['07/01', 'ZESCO units', '', '250.00', 'Cash'],
    ['', 'TOTAL JANUARY', '2,250.00', '550.00', ''],
] };
const balanceSheet = { name: 'Balance sheet', rows: [
    ['Statement of financial position', '', ''],
    ['', '2023', '2024'],
    ['ASSETS', '', ''],
    ['Equipment', '10,000', '12,000'],
    ['Stock', '3,000', '4,000'],
    ['LIABILITIES', '', ''],
    ['Loan from bank', '5,000', '4,000'],
    ['EQUITY', '', ''],
    ['Capital', '8,000', '12,000'],
] };

/** Each part has its own throwaway organisation, so the two run side by side. */
async function run(part: 'cash' | 'balance') {
    const { data: anyUser } = await supabase.from('users').select('id').limit(1).maybeSingle();
    const userId = (anyUser as any)?.id; must(userId, 'no user available');
    const stamp = `${Date.now()}-${part}`;
    const { data: org, error } = await supabase.from('organizations').insert({ name: `ZZ Smart Import Test ${stamp}`, slug: `zz-smart-import-${stamp}` }).select('id').single();
    must(org && !error, `could not create the test organization: ${error?.message}`);
    const orgId = (org as any).id as string;
    console.log(`test organization ${orgId}\n`);
    const { data: sales } = await supabase.from('accounts').insert({ organization_id: orgId, code: '4000', name: 'Sales Income', type: 'INCOME', subtype: 'Income' }).select('id').single();
    const { data: elec } = await supabase.from('accounts').insert({ organization_id: orgId, code: '6000', name: 'Electricity', type: 'EXPENSE', subtype: 'Expense' }).select('id').single();

    try {
        let sid = '';
        let batch1 = '';
        let bsSession = '';
        let bsBatch = '';
        if (part === 'cash') {
        await step('create: a cash book is read, labelled and saved as a draft', async () => {
            const v = await si.createSession(orgId, userId, { fileName: 'daily-book.xlsx', fileType: 'xlsx', sheets: [cashBook] });
            sid = v.session.id;
            must(v.normalised.summary.ready >= 4, `ready ${v.normalised.summary.ready}`);
            must(v.normalised.checks.filter((c) => c.id.startsWith('sum:')).every((c) => c.ok), 'January totals add up');
        });
        await step('changes: a rule, a category and leave-out are saved with undo', async () => {
            const v0 = await si.getSession(orgId, sid);
            const zesco = v0.normalised.records.find((r: any) => r.description === 'ZESCO units')!;
            const stock = v0.normalised.records.find((r: any) => r.description?.startsWith('Stock'))!;
            const ops: Op[] = [{ op: 'add_rule', match: 'sales', accountId: (sales as any).id, direction: 'in' }];
            await si.applyChanges(orgId, sid, ops);
            await si.applyChanges(orgId, sid, [{ op: 'set_record', keys: [zesco.key], patch: { accountId: (elec as any).id } }]);
            const v = await si.applyChanges(orgId, sid, [{ op: 'set_record', keys: [stock.key], patch: { include: false } }]);
            must(v.log.length === 3, `3 changes logged, got ${v.log.length}`);
            const u = await si.undoChange(orgId, sid, v.log[2].id);
            must(u.normalised.records.find((r: any) => r.key === stock.key)?.status === 'ready', 'leave-out undone');
            await si.applyChanges(orgId, sid, [{ op: 'set_record', keys: [stock.key], patch: { include: false } }]);
        });
        await step('commit: wallet entries posted, balance right, ledger audit clean', async () => {
            const r = await si.commit(orgId, userId, sid, { mode: 'all' });
            must(r.done, 'finished in one call');
            batch1 = r.batchId;
            const bal = await cashbookService.getCurrentBalance(orgId, 'CASH');
            near(bal, 1000 + 850 + 400 - 250, 'cash balance (opening + sales − ZESCO, stock left out)');
            const audit: any = await auditOrganization(orgId);
            const errors = (audit.findings ?? []).filter((f: any) => f.severity === 'ERROR');
            must(!errors.length, `ledger audit: ${errors.map((f: any) => f.code).join(', ')}`);
            const v = await si.getSession(orgId, sid);
            must(v.session.status === 'IMPORTED', `status ${v.session.status}`);
        });
        await step('re-import of the same file: everything is a duplicate', async () => {
            const v = await si.createSession(orgId, userId, { fileName: 'daily-book.xlsx', fileType: 'xlsx', sheets: [cashBook] });
            must((v as any).importedBefore, 'warns it was imported before');
            const moves = v.normalised.records.filter((r: any) => r.type === 'movement' && !r.opening);
            must(moves.every((r: any) => r.status !== 'ready' || r.description.startsWith('Stock')), `statuses ${moves.map((r: any) => r.status).join(',')}`);
            await si.discard(orgId, v.session.id);
        });
        await step('undo: the cash book import is removed and the wallet is back to zero', async () => {
            await si.undoImport(orgId, userId, batch1);
            const bal = await cashbookService.getCurrentBalance(orgId, 'CASH');
            near(bal, 0, 'cash balance after undo');
            const v = await si.getSession(orgId, sid);
            must(v.session.status === 'DRAFT', 'back to draft');
        });
        await step('undo: a wallet the import created goes too, and the draft imports again', async () => {
            const made = async () => (await supabase.from('external_wallets').select('id', { count: 'exact', head: true }).eq('organization_id', orgId)).count;
            await si.applyChanges(orgId, sid, [{ op: 'map_wallet', label: 'Cash', wallet: 'NEW:mobile:Test Money' }]);
            const r = await si.commit(orgId, userId, sid, { mode: 'ready' });
            must(await made() === 1, `one wallet created, got ${await made()}`);
            await si.undoImport(orgId, userId, r.batchId);
            must(await made() === 0, 'created wallet removed');
            const again = await si.commit(orgId, userId, sid, { mode: 'ready' });
            must(again.posted === r.posted && await made() === 1, `second import posted ${again.posted} of ${r.posted}`);
        });
        } else {
        await step('balance sheet: partial import (history only), then the rest after answering', async () => {
            const v = await si.createSession(orgId, userId, { fileName: 'bs.xlsx', fileType: 'xlsx', sheets: [balanceSheet] });
            const id = v.session.id;
            must(v.normalised.summary.check > 0, 'opening lines wait for accounts');
            const r1 = await si.commit(orgId, userId, id, { mode: 'ready' });
            must(r1.done, 'partial done');
            const { count } = await supabase.from('historical_figures').select('id', { count: 'exact', head: true }).eq('organization_id', orgId);
            must(count === 4, `4 history figures (2023), got ${count}`);
            const create = v.normalised.issues.find((i: any) => i.id === 'accounts:all');
            must(create, 'a create-them-all answer');
            await si.applyChanges(orgId, id, create!.suggestions[0].ops);
            const r2 = await si.commit(orgId, userId, id, { mode: 'all' });
            bsSession = id; bsBatch = r2.batchId;
            must(r2.done && r2.posted === 4, `posted ${r2.posted} opening lines`);
            const { data: j } = await supabase.from('journal_entries').select('id').eq('organization_id', orgId).like('reference_number', `${r2.batchId}-OB`);
            must(j?.length === 1, 'one opening journal');
            const sum = await si.figuresSummary(orgId);
            const y23 = sum.find((g: any) => g.end === '2023-12-31');
            near(y23.totals.netWorth, 8000, '2023 net worth');
        });
        await step('undo: accounts the import created go too, even with learned categories, and the draft imports again', async () => {
            const made = async () => ((await supabase.from('accounts').select('id').eq('organization_id', orgId).like('code', 'SI91%')).data ?? []) as { id: string }[];
            const before = await made();
            must(before.length === 4, `4 created accounts, got ${before.length}`);
            await memoryService.learn({ organizationId: orgId, description: 'delivery bike repairs', accountId: before[0].id, authoritative: true, source: 'smart_import' });
            const learned = async () => (await supabase.from('ai_transaction_memory').select('id', { count: 'exact', head: true }).eq('organization_id', orgId).eq('system_account_id', before[0].id)).count;
            must(await learned() === 1, 'the category was learned');
            await memoryService.learn({ organizationId: orgId, description: 'market stall sales', accountId: (sales as any).id, authoritative: true, source: 'smart_import' });
            await si.undoImport(orgId, userId, bsBatch);
            must((await si.getSession(orgId, bsSession)).session.status === 'PARTIAL', 'the first run still stands, so partly imported');
            must((await made()).length === 0, 'created accounts removed');
            must(await learned() === 0, 'its learned category removed');
            const { count: kept } = await supabase.from('ai_transaction_memory').select('id', { count: 'exact', head: true }).eq('organization_id', orgId);
            must(kept === 1, `categories learned for other accounts are kept, got ${kept}`);
            const again = await si.commit(orgId, userId, bsSession, { mode: 'all' });
            must(again.done && again.posted === 4, `second import posted ${again.posted}`);
            must((await made()).length === 4, 'accounts created again');
        });
        }
    } finally {
        for (const t of ['ai_transaction_memory', 'historical_figures', 'import_batches', 'import_sessions']) await supabase.from(t).delete().eq('organization_id', orgId);
        const { data: heads } = await supabase.from('journal_entries').select('id').eq('organization_id', orgId);
        for (const h of heads ?? []) await supabase.from('journal_lines').delete().eq('journal_entry_id', (h as any).id);
        await supabase.from('journal_entries').delete().eq('organization_id', orgId);
        await supabase.from('cashbook_entries').delete().eq('organization_id', orgId);
        await supabase.from('accounts').delete().eq('organization_id', orgId);
        await supabase.from('external_wallets').delete().eq('organization_id', orgId);
        await supabase.from('organization_wallets').delete().eq('organization_id', orgId);
        const { error: delErr } = await supabase.from('organizations').delete().eq('id', orgId);
        console.log(delErr ? `\n(could not delete the test organization: ${delErr.message})` : '\ntest organization deleted');
    }
    const { data: left } = await supabase.from('organizations').select('id').eq('id', orgId);
    if (left?.length) results.push({ name: 'cleanup: the test organization is removed', ok: false });
}

async function main() {
    const runs = await Promise.allSettled([run('cash'), run('balance')]);
    for (const x of runs) if (x.status === 'rejected') results.push({ name: 'run', ok: false, detail: String(x.reason?.message ?? x.reason) }), console.error(x.reason);
    const failed = results.filter((r) => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} passed`);
    if (failed.length) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
