/**
 * One account's backlog, brought in line with "every captured message is in its account the moment it arrives".
 *
 *   1. Messages the parser used to throw away (the ignored list) that it now reads are captured properly.
 *   2. Captures still waiting (PENDING) are booked into their provider's account, with no category: the ledger parks
 *      the other side in Suspense until the person classifies them. Same code path as a message arriving today.
 *
 * Dry run unless APPLY=1.   ORG=<organization id> USER=<user id> [APPLY=1] npx tsx src/scripts/momo_backfill_book_on_arrival.ts
 * Messages whose account can't be told (a bank, no provider named) are listed and left waiting for the person to choose.
 */
import 'dotenv/config';
import { supabase } from '../lib/supabase';
import { parseMomoMessage } from '../services/momoCapture/parser';
import { ingest, post } from '../services/momoCapture/momoCapture.service';
import { cashbookService } from '../services/cashbook.service';
import { listExternalWallets } from '../services/manualEntry.service';

const ORG = process.env.ORG!, USER = process.env.USER_ID!;
const APPLY = process.env.APPLY === '1';
const k = (n: unknown) => `K${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;

(async () => {
    if (!ORG || !USER) throw new Error('Set ORG and USER_ID');
    console.log(APPLY ? '== APPLYING ==' : '== DRY RUN (set APPLY=1 to write) ==');

    // 1. Ignored messages that now parse.
    const { data: ignored } = await supabase.from('momo_ignored_messages').select('*')
        .eq('organization_id', ORG).eq('user_id', USER).order('created_at', { ascending: true }).limit(1000);
    // Only the recent gap: older ignored messages were already looked at in the earlier clean-up.
    const recover = (ignored ?? []).filter((m: any) => m.created_at >= (process.env.SINCE ?? '2026-11-25') && parseMomoMessage(m.raw_text, m.sender));
    console.log(`\nIgnored messages now readable: ${recover.length} of ${(ignored ?? []).length}`);
    for (const m of recover as any[]) {
        const p = parseMomoMessage(m.raw_text, m.sender)!;
        console.log(`  ${m.created_at.slice(0, 16)}  ${p.direction} ${k(p.amount)}  ${p.provider}  ${p.counterparty ?? ''}`);
        if (!APPLY) continue;
        try {
            const r: any = await ingest({ userId: USER, orgId: ORG, source: m.source, text: m.raw_text, sender: m.sender, occurredAt: m.created_at, deviceId: m.device_id });
            if (r.accepted) await supabase.from('momo_ignored_messages').delete().eq('id', m.id);
            console.log(`    → ${r.accepted ? (r.capture?.status ?? 'captured') : `not accepted (${r.reason})`}`);
        } catch (e: any) { console.log(`    → FAILED: ${e.message}`); }
    }

    // 2. Waiting captures, oldest first so the running balance ends on the newest message's figure.
    const { data: waiting } = await supabase.from('momo_captures').select('id, provider, direction, amount, fee, counterparty, occurred_at, balance_after')
        .eq('organization_id', ORG).eq('user_id', USER).eq('status', 'PENDING').order('occurred_at', { ascending: true }).limit(1000);
    const wallets = await listExternalWallets(ORG);
    console.log(`\nWallets: ${wallets.map((w: any) => w.name).join(', ')}`);
    console.log(`Waiting captures: ${(waiting ?? []).length}`);
    const left: any[] = [];
    for (const c of (waiting ?? []) as any[]) {
        if (c.provider === 'OTHER') { left.push(c); console.log(`  LEFT  ${c.occurred_at.slice(0, 16)}  ${c.direction} ${k(c.amount)}  (account unknown)  ${c.counterparty ?? ''}`); continue; }
        console.log(`  BOOK  ${c.occurred_at.slice(0, 16)}  ${c.direction} ${k(c.amount)}  ${c.provider}  ${c.counterparty ?? ''}`);
        if (!APPLY) continue;
        try { await post(USER, ORG, c.id, { suspense: true }, { autoPosted: true }); }
        catch (e: any) { console.log(`    → FAILED: ${e.message}`); }
    }

    if (APPLY) {
        console.log('\nBalances now:');
        for (const w of wallets as any[]) console.log(`  ${w.name}: ${k(await cashbookService.getCurrentBalance(ORG, w.id))}`);
        const after = await listExternalWallets(ORG);
        for (const w of after as any[]) if (!wallets.some((x: any) => x.id === w.id)) console.log(`  ${w.name} (new): ${k(await cashbookService.getCurrentBalance(ORG, w.id))}`);
    }
    console.log(`\nLeft waiting for the person to choose an account: ${left.length}`);
})().catch((e) => { console.error(e); process.exit(1); });
