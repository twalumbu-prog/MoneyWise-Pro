/**
 * Bank messages: how they are read, which ones an Android phone lets through, and that they wait for the person.
 * Run: npx tsx src/scripts/test_bank_capture.ts (no database: PostgREST is stubbed). The wordings marked "made up" are
 * ours, not a bank's: replace them with real, anonymised ones as they come in.
 */
import fs from 'fs';
import path from 'path';
import { describe, parseMomoMessage } from '../services/momoCapture/parser';

let failed = 0;
const check = (name: string, ok: boolean, extra = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !extra ? '' : ` — ${extra}`}`); if (!ok) failed++; };

// ── Reading (all made up unless noted) ──
type Want = { institution?: string; direction?: string; amount?: number; balanceAfter?: number | null; counterparty?: string | null } | null;
const cases: [string, string | null, string, Want][] = [
    ['credit', 'FNB', 'Your account has been credited with ZMW 2,500.00. Available balance: ZMW 8,450.00. Account: ******1234', { institution: 'FNB', direction: 'IN', amount: 2500, balanceAfter: 8450 }],
    ['debit', 'ZANACO', 'Transaction alert: Your account has been debited ZMW 150.00. Available balance: ZMW 1,850.00. Account: ******5678', { institution: 'Zanaco', direction: 'OUT', amount: 150, balanceAfter: 1850 }],
    ['card payment, shop named', 'Absa', 'Card transaction: ZMW 350.00 at SHOPRITE. Your available balance is ZMW 4,650.00. Card: ******9012', { institution: 'Absa', direction: 'OUT', amount: 350, balanceAfter: 4650, counterparty: 'SHOPRITE' }],
    ['POS purchase, shop then date', 'StanbicBank', 'POS purchase of ZMW 89.50 at PICK N PAY MANDA HILL on 12 Dec 2026. Avail bal ZMW 900.00', { institution: 'Stanbic', direction: 'OUT', amount: 89.5, counterparty: 'PICK N PAY MANDA HILL' }],
    ['card payment, a time is not a shop', 'Absa', 'Card payment of ZMW 40.00 at 10:32 on 12 Dec.', { direction: 'OUT', amount: 40, counterparty: null }],
    ['ATM withdrawal', 'Stanbic', 'ATM withdrawal of ZMW 500.00 from account ****1234 at Manda Hill. Available balance ZMW 900.00', { direction: 'OUT', amount: 500, balanceAfter: 900 }],
    ['monthly fee', 'Absa', 'Monthly service fee of ZMW 25.00 charged to account ****1234. Available balance ZMW 900.00', { direction: 'OUT', amount: 25, balanceAfter: 900 }],
    ['reversal', 'ZANACO', 'Reversal of ZMW 150.00 to your account ****5678. Available balance ZMW 2,000.00', { direction: 'IN', amount: 150 }],
    ['card payment reversed', 'Absa', 'Card transaction of ZMW 350.00 at SHOPRITE has been reversed.', { direction: 'IN', amount: 350 }],
    ['Credit: label', 'ECOBANK', 'Credit: ZMW 700.00 on A/C ***12. Bal ZMW 1,000.00', { institution: 'Ecobank', direction: 'IN', amount: 700, balanceAfter: 1000 }],
    ['Debit: label', 'UBA', 'Debit: ZMW 70.00 on A/C ***12. Bal ZMW 1,000.00', { institution: 'UBA', direction: 'OUT', amount: 70 }],
    ['ZICB', 'ZICB', 'Your account has been debited ZMW 150.00. Available balance: ZMW 1,850.00.', { institution: 'ZICB', direction: 'OUT', amount: 150 }],
    ['AB Bank', 'AB BANK', 'Your account has been credited ZMW 150.00.', { institution: 'AB Bank', direction: 'IN', amount: 150 }],
    ['First Alliance', 'FirstAlliance', 'Your account has been credited ZMW 150.00.', { institution: 'First Alliance Bank', direction: 'IN' }],
    ['Bank of China', 'Bank of China', 'Your account has been credited ZMW 150.00.', { institution: 'Bank of China', direction: 'IN' }],
    ['FNB, a real message', 'FNB', 'FNB:-) ZK245.00 paid from Next Transact Acc..681243 @ Cellphone Banking. Ref.B2w; 0953110184. 9Dec 15:19', { institution: 'FNB', direction: 'OUT', amount: 245, counterparty: null }],
    // Not money that moved.
    ['declined card', 'Absa', 'Card transaction of ZMW 350.00 at SHOPRITE was declined.', null],
    ['fee announcement', 'Zanaco', 'From 1 January a fee of ZMW 5.00 applies to each transfer.', null],
    ['future debit', 'FNB', 'ZMW 300.00 will be debited from your account on 1 January.', null],
    ['credit card offer', 'Absa', 'Get a credit card with ZMW 5,000.00 today!', null],
    ['balance only', 'Stanbic', 'Your available balance is ZMW 900.00.', null],
    ['dollar payment with a Kwacha fee', 'Stanbic', 'Your account has been debited USD 40.00. Fee: ZMW 12.00. Available balance: USD 100.00.', null],
    ['no bank named', 'BANK ALERT', 'Card transaction: ZMW 350.00 at SHOPRITE. Your available balance is ZMW 4,650.00.', null],
    // The bank-only words must not loosen mobile money.
    ['mobile money without an id', 'MoMo', 'You were charged ZMW 5.00. Credit: ZMW 10.00.', null],
];
for (const [name, sender, text, want] of cases) {
    const got = parseMomoMessage(text, sender) as any;
    const ok = want === null ? got === null : !!got && Object.entries(want).every(([k, v]) => got[k] === v);
    check(`read: ${name}`, ok, JSON.stringify(got));
}
const label = (sender: string, raw_text: string) => describe({ ...parseMomoMessage(raw_text, sender)!, raw_text, sender });
check('a fee is called a bank charge', label('Absa', cases[6][2]) === 'Absa · Bank charge', label('Absa', cases[6][2]));
check('a card payment names the shop', label('Absa', cases[2][2]) === 'Absa · Paid to SHOPRITE');

// ── The Android filter: the app's real patterns, under MomoCapture.looksLikeMomo's rule ──
const app = fs.readFileSync(path.resolve(__dirname, '../../../mobile/src/lib/momoCapture.ts'), 'utf8');
const pattern = (name: string) => {
    const body = new RegExp(`const ${name} = ([^;]+);`).exec(app)![1];
    return new RegExp([...body.matchAll(/'([^']*)'/g)].map((m) => m[1].replace(/\\\\/g, '\\')).join(''), 'i');
};
const MONEY = /(\b(ZMW|ZK)\s?[0-9]|(?<![A-Za-z0-9])K\s?[0-9]|\b(amount|amt)\b|[0-9]\s?(ZMW|ZK)\b)/i;
const TXN = /\b(tid|txn|trans(action)?\.? ?id|ref(erence)?( no)?)\b/i;
const passes = (re: RegExp, sender: string, text: string, sms = true) => MONEY.test(text) && !/^[+0-9 ().-]{7,}$/.test(sender) && (re.test(sender) || (re.test(text) && sms && TXN.test(text)));
const off = pattern('SENDER_PATTERN'), on = pattern('SENDER_PATTERN_WITH_BANKS');
const debit = 'Your account has been debited ZMW 150.00.';
const BANKS = ['FNB', 'FNBZambia', 'ZANACO', 'StanbicBank', 'Absa', 'IZB', 'Indo Zambia', 'AccessBank', 'ECOBANK', 'UBA', 'First Capital', 'StanChart', 'Citibank', 'NATSAVE', 'ZICB', 'AB Bank', 'Bank of China', 'FirstAlliance'];
check('switch off: no bank text is let through', BANKS.every((b) => !passes(off, b, debit)));
for (const b of BANKS) check(`switch on: ${b} is let through, and the server knows it`, passes(on, b, debit) && !!parseMomoMessage(debit, b)?.institution);
check('mobile money passes either way', [off, on].every((re) => passes(re, 'AirtelMoney', 'You have received ZMW 10')));
for (const person of ['Zuba', 'Absalom', 'Izbel', 'Grace Banda', 'Felicity', 'Mum']) check(`switch on: a chat from ${person} stays on the phone`, !passes(on, person, 'Please send me K50 for lunch', false));
check('switch on: a bank name from a personal number stays on the phone', !passes(on, '+260971234567', `FNB: ${debit} Ref 123`));

// ── Waiting, not booked ──
// Dummy values: every request goes to the stub below.
process.env.SUPABASE_URL = 'http://localhost:1'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'x'; process.env.RESEND_API_KEY = 're_test';
const writes: string[] = [];
let saved: any = null;
let personal = false;
globalThis.fetch = (async (input: any, init: any) => {
    const req = input instanceof Request ? input : null;
    const url = new URL(String(req?.url ?? input)), method = (init?.method ?? req?.method ?? 'GET').toUpperCase();
    const table = url.pathname.split('/').pop()!;
    if (method !== 'GET' && method !== 'HEAD') writes.push(`${method} ${table} ${String(init?.body ?? '')}`);
    const single = String(new Headers(init?.headers ?? req?.headers).get('accept')).includes('vnd.pgrst.object');
    let out: any = [];
    if (table === 'momo_captures' && method === 'POST') out = saved = { id: 'cap', ...JSON.parse(init.body) };
    else if (table === 'momo_capture_settings' && method === 'GET') out = [{ user_id: 'u', organization_id: 'o', auto_post: true, destination: 'PROVIDER', default_provider: 'AIRTEL' }];
    else if (table === 'organizations' && method === 'GET') out = [{ id: 'o', name: personal ? 'Grace Workspace' : 'Grace Traders', is_personal: personal }];
    if (single && Array.isArray(out)) out = out[0] ?? null;
    return new Response(JSON.stringify(out), { status: single && out === null ? 406 : 200, headers: { 'content-type': 'application/json' } });
}) as any;
(async () => {
    const { ingest } = await import('../services/momoCapture/momoCapture.service');
    const send = async (sender: string, text: string) => {
        writes.length = 0; saved = null;
        const quiet = console.error; console.error = () => undefined;
        try { await ingest({ userId: 'u', orgId: 'o', source: 'ANDROID_SMS', text, sender }); } finally { console.error = quiet; }
        return { status: saved?.status, provider: saved?.provider, triedToBook: writes.some((w) => w.startsWith('PATCH momo_captures') && w.includes('POSTED')) || writes.some((w) => w.includes('cashbook_entries')) };
    };
    const bank = await send('FNB', cases[0][2]);
    check('a bank message is saved as waiting and never booked on arrival, even with automatic booking on', bank.status === 'PENDING' && !bank.triedToBook, JSON.stringify(bank));
    check('…and is not filed under the phone’s mobile money line', bank.provider === 'OTHER', String(bank.provider));
    personal = true;
    const own = await send('ZANACO', cases[1][2]);
    check('a personal account gets its bank messages too, waiting in the same way', own.status === 'PENDING' && own.provider === 'OTHER' && !own.triedToBook, JSON.stringify(own));
    personal = false;
    const airtel = await send('AirtelMoney', 'You have received ZMW 5.00 from 970000001 JOHN BANDA. TID: PP261113.0858.J46616.');
    check('mobile money still goes to booking on arrival', airtel.triedToBook, JSON.stringify(airtel));
    console.log(failed ? `${failed} FAILED` : 'All passed');
    process.exit(failed ? 1 : 0);
})();
