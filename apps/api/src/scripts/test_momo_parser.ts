/**
 * Parser checks for mobile money capture. Run: npm run test:momo
 *
 * Samples are representative of the shapes MTN / Airtel / Zamtel confirmations take; when a real message parses wrong,
 * add it here (with names/numbers changed) before adjusting the parser.
 */
import assert from 'assert';
import { parseMomoMessage, parseBalanceOnly, parseBalanceMessage, isPersonalNumber, isCashWithdrawal, describe } from '../services/momoCapture/parser';

type Expect = Partial<ReturnType<typeof parseMomoMessage> & {}> | null;
const cases: { text: string; sender?: string; expect: Expect }[] = [
    {
        // A card purchase: no "paid"/"sent" wording, a four-decimal amount.
        text: 'SUCCESS: ZMW 92.0200 incl. FX fee at SUPABASE card *2863 21-11-2026 17:19. Bal: ZMW 13.05 TID 598956',
        expect: { direction: 'OUT', amount: 92.02, balanceAfter: 13.05, reference: '598956' },
    },
    // Airtel Money through the iPhone shortcut: no sender, no "Airtel" in the text, only Airtel's own transaction ID.
    // These once landed in a made-up "Mobile Money" account.
    { text: 'You have withdrawn ZMW 48.00 from 123456 JOHN BANDA. Bal is ZMW 1114.90. TID: CO251130.1619.K58343.', expect: { provider: 'AIRTEL', direction: 'OUT', amount: 48 } },
    { text: 'You have sent Money to Mary Phiri on 0971234567.Amount K50. Txn. ID : MP251130.0346.Z50281.Your available balance is K11.20', expect: { provider: 'AIRTEL', direction: 'OUT', amount: 50 } },
    { text: 'You have received K745 from broadpay. Txn. ID: CI251129.1016.J18453. Reason: Disbursement', expect: { provider: 'AIRTEL', direction: 'IN', amount: 745 } },
    { text: 'PAID ZMW 105.00 to GLOBAL PAY COLLECTIONS Charge ZMW 0.00, TID XX251121.1119.A36863. Bal ZMW 14.62', expect: { provider: 'AIRTEL', direction: 'OUT', amount: 105 } },
    // A customer's proof of payment sent on WhatsApp: the name is the merchant, not "… Account NA of ZMW 2.00".
    {
        text: 'Txn. ID : MP261207.0933.H33840. Payment to AMMOBILE Account NA of ZMW 2.00 is successful. Your Airtel Money balance is ZMW 0.52',
        expect: { provider: 'AIRTEL', direction: 'OUT', amount: 2, balanceAfter: 0.52, counterparty: 'AMMOBILE', reference: 'MP261207.0933.H33840' },
    },
    {
        // Zamtel Kwacha: the transaction id is all letters.
        text: 'Dear Stephen Kapambwe, you have received ZMW 3.00 from CLIVE NGANDU - 770676303 on 25-11-2026 14:51:14 under Txn ID: FLPFCKRP. Your account balance is now ZMW 7.74. Manage your money smarter download the MyZamtel App today!',
        expect: { provider: 'ZAMTEL', direction: 'IN', amount: 3, balanceAfter: 7.74, reference: 'FLPFCKRP' },
    },
    // Bank transfers over NFS name no direction verb, only "ZMW <amount> to <account>": money out. Their reference is "Ref. No".
    { text: 'NFS TRANSACTION SUCCESSFUL ZMW5029.39 to 0971234567 made on Wed 02 Dec 10:43:21 2026 Ref. No: 120240799421', expect: { direction: 'OUT', amount: 5029.39, reference: '120240799421' } },
    { text: 'Zanaco ZMW9934.00 to *********0164 made on Fri 27 Nov 09:46:22 2026 Ref. No: 2633103035182000', expect: { direction: 'OUT', amount: 9934, reference: '2633103035182000' } },
    // Zamtel paying for a service: "your transaction of ZMW 5.00 for ZAMTEL USSD", with an empty fee.
    {
        text: 'Dear Stephen Kapambwe, your transaction of ZMW 5.00 for ZAMTEL USSD with Fee: ZMW .00 was processed successfully on 26-11-2026 at 16:38:26 under Txn ID: YZRLPNWN. Your account balance is now ZMW 2.74. \n#MakeLifeHappen with Zamtel',
        expect: { provider: 'ZAMTEL', direction: 'OUT', amount: 5, balanceAfter: 2.74, reference: 'YZRLPNWN' },
    },
    // A card receipt has no transaction id, only the shop and the amount: still money that left.
    { text: 'Payment ReceiptSALE APPROVED at CHOPPIES SUPERMARKETS LIMITED CHONGWEAmount: K1,168.70 at November 29, 2026 at 12:53 PM GMT 2https://tinyurl.com/yc2xx4bx', expect: { direction: 'OUT', amount: 1168.7, counterparty: 'CHOPPIES SUPERMARKETS LIMITED CHONGWE' } },
    {
        text: 'You have received ZMW 250.00 from JOHN BANDA (260971234567) on 27/10/2026 14:02. Financial Transaction Id: 12345678901. New balance: ZMW 1,320.50.',
        sender: 'MoMo',
        expect: { provider: 'MTN', direction: 'IN', amount: 250, balanceAfter: 1320.5, counterparty: 'JOHN BANDA', reference: '12345678901' },
    },
    {
        text: 'You have sent ZMW 1,000.00 to MARY PHIRI 260961112233. Fee ZMW 5.50. Txn ID MP261027.1402.A1B2C3. Your new balance is ZMW 315.00',
        sender: 'MoMo',
        expect: { provider: 'MTN', direction: 'OUT', amount: 1000, fee: 5.5, balanceAfter: 315, counterparty: 'MARY PHIRI 260961112233', reference: 'MP261027.1402.A1B2C3' },
    },
    {
        text: 'Money received. Amt: ZMW 75.00 from 0977000111 CHANDA MWALE. Bal: ZMW 900.00. TID: PP261027ABCD',
        sender: 'AirtelMoney',
        expect: { provider: 'AIRTEL', direction: 'IN', amount: 75, balanceAfter: 900, reference: 'PP261027ABCD' },
    },
    {
        text: 'Airtel Money: You have paid K120 to SHOPRITE CAIRO RD. Ref: CI261027.0912.X9. Charge K2.00. Avail bal K48.00',
        expect: { provider: 'AIRTEL', direction: 'OUT', amount: 120, fee: 2, balanceAfter: 48, counterparty: 'SHOPRITE CAIRO RD', reference: 'CI261027.0912.X9' },
    },
    {
        text: 'Cash Out of ZMW 500.00 at agent KABWE STORES successful. Zamtel Kwacha Ref 99887766. Balance ZMW 20.00',
        expect: { provider: 'ZAMTEL', direction: 'OUT', amount: 500, balanceAfter: 20, reference: '99887766' },
    },
    { text: 'BANDA JOHN has sent you ZMW 40.00. Ref ABC123456', sender: 'MoMo', expect: { direction: 'IN', amount: 40 } },
    // A promo or help line after a real confirmation must not hide it.
    {
        text: 'You have received ZMW 250.00 from JOHN BANDA 260971234567. Your new balance is ZMW 1,320.50. Transaction ID: 12345678901. Dial *115# to check your balance.',
        sender: 'MoMo',
        expect: { direction: 'IN', amount: 250, balanceAfter: 1320.5, reference: '12345678901' },
    },
    {
        text: 'Txn ID: CO261027.1402.B123. You have withdrawn ZMW 200.00 from agent 123456 KABWE STORES. Fee ZMW 5.00. Bal ZMW 10.00. Transact and win big!',
        sender: 'AirtelMoney',
        expect: { provider: 'AIRTEL', direction: 'OUT', amount: 200, fee: 5, balanceAfter: 10, reference: 'CO261027.1402.B123' },
    },
    {
        text: 'Txn. ID : PP261027.1402.A12345. You have received ZMW 50.00 from 971234567 JOHN BANDA. Your available balance is ZMW 60.00.',
        sender: 'AirtelMoney',
        expect: { direction: 'IN', amount: 50, balanceAfter: 60, reference: 'PP261027.1402.A12345' },
    },
    {
        text: 'You have deposited ZMW 500.00 into your account via agent LUSAKA KIOSK. New balance ZMW 512.00. Txn ID 11223344556',
        sender: 'MoMo',
        expect: { direction: 'IN', amount: 500, balanceAfter: 512, reference: '11223344556' },
    },
    // Real messages from a test phone (names changed).
    {
        text: 'Money sent to JANE PHIRI on 12/11/2026.Amount ZMW 10.00. Your bal is ZMW 4.44.TID: PP261112.1807.F61078.',
        sender: 'AirtelMoney',
        expect: { provider: 'AIRTEL', direction: 'OUT', amount: 10, balanceAfter: 4.44, reference: 'PP261112.1807.F61078' },
    },
    {
        text: 'Money received ZMW 40.00 from 100200300 NFS SETTLEMENT ACCOUNT. Dial *115# to check balance. Deposits are free. TID: CI261112.1720.H05308',
        sender: 'AirtelMoney',
        expect: { provider: 'AIRTEL', direction: 'IN', amount: 40, reference: 'CI261112.1720.H05308' },
    },
    // The help line runs straight on from the confirmation, with no space after the full stop.
    {
        text: 'You have received ZMW 5.00 from 970000001 JOHN BANDA.Dial *115# to check your new Bal. TID: PP261113.0858.J46616.',
        sender: 'AirtelMoney',
        expect: { provider: 'AIRTEL', direction: 'IN', amount: 5, balanceAfter: null, counterparty: '970000001 JOHN BANDA', reference: 'PP261113.0858.J46616' },
    },
    // MTN: currency after the number in the balance, and a sender note that quotes a bundle notice.
    {
        text: "Y'ello. Payment of ZMW 10.00 to Mobile Money successful at 2026-10-16 14:53:07.Message:- Y'ello! You have successfully purchased K10: 1GB - 30Days for 260960000001 valid until 2026-11-15. Your new balance: 0.36 ZMW.Financial Transaction ID: 24680135791.",
        sender: 'MoMo',
        expect: { provider: 'MTN', direction: 'OUT', amount: 10, balanceAfter: 0.36, reference: '24680135791' },
    },
    {
        text: 'Yello, Payment of ZMW 15.00 to Mobile Money Data Bundle successful at 2026-10-16 14:53:07. Message -: CBP. Your new balance:0.36 ZMW. Financial Transaction ID:13579246801. Thank you',
        sender: 'MoMo',
        expect: { direction: 'OUT', amount: 15, balanceAfter: 0.36, counterparty: 'Mobile Money Data Bundle', reference: '13579246801' },
    },
    // What the sender typed must not decide anything.
    {
        text: 'Yello.You have received ZMW 80.00 from JOHN BANDA on your mobile money account at 2026-10-15 11:42:05. Message from sender: refund for cancelled order, failed delivery. Financial Transaction ID: 11122233344.',
        sender: 'MoMo',
        expect: { direction: 'IN', amount: 80, counterparty: 'JOHN BANDA', reference: '11122233344' },
    },
    // Money in, worded with an "out" verb.
    { text: 'Payment of ZMW 20.00 received from MARY PHIRI. Txn ID 55566677788. New balance ZMW 25.00', sender: 'MoMo', expect: { direction: 'IN', amount: 20, balanceAfter: 25 } },
    { text: 'You have been paid ZMW 500.00 by ACME LTD. Ref 99911122233. Balance ZMW 512.00', sender: 'MoMo', expect: { direction: 'IN', amount: 500, balanceAfter: 512 } },
    { text: 'JOHN BANDA has transferred ZMW 50.00 to your account. TID: CI261113.1001.A11111', sender: 'AirtelMoney', expect: { direction: 'IN', amount: 50 } },
    // A note after "Ref" is not a transaction id, and without a real one this is read as not a transaction at all —
    // a genuine confirmation always carries one; a message that merely mentions an amount must not be trusted.
    { text: 'You have received ZMW 30.00 from JOHN BANDA. Ref: School fees. Balance of ZMW 45.00', sender: 'MoMo', expect: null },
    // Till payment and withdrawal name the other party differently.
    { text: 'Payment of ZMW 2.00 Till Number CORNER SHOP LUSAKA. Airtel Money bal is ZMW 0.44. TID : MP261113.0725.D88498.', sender: 'AirtelMoney', expect: { direction: 'OUT', amount: 2, balanceAfter: 0.44, counterparty: 'CORNER SHOP LUSAKA' } },
    { text: 'You have withdrawn ZMW 50.00 from 123456 JANE PHIRI. Bal is ZMW 83.81. TID: CO261017.1047.E96746.', sender: 'AirtelMoney', expect: { direction: 'OUT', amount: 50, balanceAfter: 83.81, counterparty: '123456 JANE PHIRI' } },
    // Real Airtel receipt (2026-11-21): "Dial *115#" is a footer here, and the sender is not named.
    {
        text: 'Money received ZMW 14.00 from 0245972 NFS SETTLEMENT ACCOUNT. Dial *115# to check balance. Deposits are free. TID: CI261121.0928.Z14917',
        expect: { provider: 'AIRTEL', direction: 'IN', amount: 14, counterparty: '0245972 NFS SETTLEMENT ACCOUNT', reference: 'CI261121.0928.Z14917' },
    },
    // Not transactions — must be ignored.
    { text: "Y'ello! You have received K10: 1GB - 30Days from 260960000001 valid until 2026-11-15 14:53:07.123.", sender: 'MTN-ZM', expect: null },
    { text: "Y'ello! You have successfully purchased K10: 1GB - 30Days for 260960000001 valid until 2026-11-15 14:53:07.123.", sender: 'MTN-ZM', expect: null },
    { text: 'Did you know you can get 50Mbps uncapped data at K1,000 for 30 days and a FREE 5G Router? Call 111 or visit https://home.mtn.zm/ to purchase today!', sender: 'MTNHome', expect: null },
    { text: 'Y\'ello! You have received a bonus offer. Dial *117# to buy bundles from K5.', sender: 'MoMo', expect: null },
    { text: 'Enter PIN to approve the payment of ZMW 50.00 to SHOP X.', sender: 'MoMo', expect: null },
    { text: 'Your MoMo OTP is 482911. Do not share it with anyone.', expect: null },
    { text: 'Transaction of ZMW 300.00 to MARY PHIRI failed due to insufficient funds.', expect: null },
    { text: 'JOHN BANDA has requested ZMW 200.00 from you. Dial *115# to approve.', expect: null },
    { text: 'Hi, are we still meeting at 5?', expect: null },
    // A bank's message: no transaction id (or a three-letter "Ref"), so it is read by sender, amount and direction. A bank
    // is never filed under a mobile money wallet, even when the payee is one (this FNB payment went to a Zamtel number).
    { text: 'FNB:-) ZK245.00 paid from Next Transact Acc..681243 @ Cellphone Banking. Ref.B2w; 0953110184. 9Dec 15:19', sender: 'FNB', expect: { provider: 'OTHER', institution: 'FNB', direction: 'OUT', amount: 245, reference: null, counterparty: null } },
    // "paid to <own account>" is money arriving (real messages, a salary among them); "paid from" above is money leaving.
    { text: 'FNB:-) ZK5577.50 paid to Next Transact Acc..681243 @ Rmt Osiris. Ref.:25-7238936:twalumb. 24Dec 14:39', expect: { institution: 'FNB', direction: 'IN', amount: 5577.5, counterparty: null } },
    { text: 'FNB:-) ZK60.00 paid to Next Transact Acc..671409 @ Smartapp. Ref.Netflix. 16Dec 22:13', sender: 'FNB', expect: { institution: 'FNB', direction: 'IN', amount: 60 } },
    { text: 'FNB:-) ZK50.00 paid to Next Transact Acc..671409 @ Cellphone Banking. Ref.Olrean. 11Dec 21:10', expect: { institution: 'FNB', direction: 'IN', amount: 50 } },
    { text: 'FNB:-) ZK200.00 paid from Next Transact Acc..671409 @ Smartapp. Avail ZK6959. Ref.Electricity 07076763. 18Dec 22:15', expect: { institution: 'FNB', direction: 'OUT', amount: 200 } },
    { text: 'FNB:-) ZK245.00 paid from Next Transact Acc..681243 @ Cellphone Banking. Ref.B2w; 0953110184. 9Dec 15:19', expect: { provider: 'OTHER', institution: 'FNB', direction: 'OUT', amount: 245 } },
    { text: 'FNB:-) ZK1,200.00 received into Next Transact Acc..681243 from JOHN BANDA. Ref.Rent. 9Dec 10:02', expect: { provider: 'OTHER', institution: 'FNB', direction: 'IN', amount: 1200, counterparty: 'JOHN BANDA' } },
    { text: 'FNB:-) ZK150.00 paid from Acc..681243 to ZAMTEL airtime. 9Dec 11:00', expect: { provider: 'OTHER', institution: 'FNB', direction: 'OUT', amount: 150 } },
    { text: 'Zanaco: ZMW 500.00 debited from A/C ****1234 on 09/12. Avail Bal ZMW 2,000.00', sender: 'Zanaco', expect: { provider: 'OTHER', institution: 'Zanaco', direction: 'OUT', amount: 500, balanceAfter: 2000 } },
    // Bank texts that name an amount without moving money stay ignored.
    { text: 'FNB:-) You are pre-approved for a loan of up to ZK50,000.00. Apply now on Cellphone Banking.', sender: 'FNB', expect: null },
    { text: 'FNB:-) Your statement is ready. Minimum payment ZK250.00 is due on 15 Dec.', sender: 'FNB', expect: null },
    { text: 'FNB:-) Your balance is ZK1,000.00.', sender: 'FNB', expect: null },
    // A mobile money message that merely names a bank stays on its own provider.
    { text: 'Airtel Money: You have paid K120 to ZANACO. Ref: CI261027.0912.X9. Avail bal K48.00', expect: { provider: 'AIRTEL', direction: 'OUT', amount: 120 } },
    // Mobile money still needs its id.
    { text: 'Zamtel Kwacha: You have paid K30.00 to ZESCO. Your balance is K12.00', sender: 'Zamtel', expect: null },
];

let failed = 0;
for (const c of cases) {
    const got = parseMomoMessage(c.text, c.sender);
    try {
        if (c.expect === null) assert.strictEqual(got, null);
        else {
            assert.ok(got, 'expected a parse');
            for (const [k, v] of Object.entries(c.expect)) assert.deepStrictEqual((got as any)[k], v, `${k}`);
        }
        console.log(`✓ ${c.text.slice(0, 60)}`);
    } catch (e: any) {
        failed++;
        console.log(`✗ ${c.text.slice(0, 60)}\n    ${e.message}\n    got: ${JSON.stringify(got)}`);
    }
}
const balanceCases: { text: string; sender?: string; expect: { provider: string; balance: number } | null }[] = [
    { text: 'Your Mobile Money balance is ZMW 14.28.', sender: 'MoMo', expect: { provider: 'MTN', balance: 14.28 } },
    { text: 'Your Airtel Money balance is ZMW 62.00. Dial *115# for more options.', sender: 'AirtelMoney', expect: { provider: 'AIRTEL', balance: 62 } },
    { text: 'Balance: ZMW 14.28', sender: 'MoMo', expect: { provider: 'MTN', balance: 14.28 } },
    // A real transaction must never be read as a plain balance check.
    { text: 'You have received ZMW 5.00 from JOHN BANDA. New balance ZMW 20.00. TID 12345678901', sender: 'MoMo', expect: null },
    { text: 'Your MoMo OTP is 482911. Do not share it with anyone.', expect: null },
];
balanceCases.push(
    // The real bug: a promo stating a "balance" figure, from a sender that names no mobile money provider at all,
    // once created a wallet with that figure as its balance. Neither name a provider, so neither may anchor one.
    { text: 'Your new K700 Wallet Balance is ready! Dial *123# to check and win more.', sender: 'Promo', expect: null },
    { text: 'Reward balance: K700. Redeem before it expires!', sender: '228', expect: null },
    // The other real bug: a generic carrier sender's airtime/call-cost notice once overrode a correct mobile money
    // balance with an unrelated airtime figure — same sender name as real mobile money texts, so it must be told
    // apart by what the message actually says, not who it came from.
    { text: 'Your last call cost was K2.00. Your Current Balance is K15.00.', sender: 'MTNZM', expect: null },
    { text: 'Your MTN Airtime Balance is K15.00.', sender: 'MTNZM', expect: null },
);
for (const c of balanceCases) {
    const got = parseBalanceOnly(c.text, c.sender);
    try {
        if (c.expect === null) assert.strictEqual(got, null);
        else assert.deepStrictEqual(got, c.expect);
        console.log(`✓ [balance-only] ${c.text.slice(0, 60)}`);
    } catch (e: any) {
        failed++;
        console.log(`✗ [balance-only] ${c.text.slice(0, 60)}\n    ${e.message}\n    got: ${JSON.stringify(got)}`);
    }
}

const balanceMessageCases: { text: string; sender?: string; expect: { provider: string; balance: number } | null }[] = [
    { text: 'Your MTN MoMo balance is ZMW 105.00. Dial *115# for more.', expect: { provider: 'MTN', balance: 105 } },
    { text: 'Airtel Money: Your available balance is K1,250.50', expect: { provider: 'AIRTEL', balance: 1250.5 } },
    { text: 'Zamtel Kwacha balance: ZMW 20.00', expect: { provider: 'ZAMTEL', balance: 20 } },
    { text: 'Your airtime balance is K5.00', expect: null },
    { text: 'Your data balance is 500MB. Bal ZMW 3.00', expect: null },
    { text: 'You have received ZMW 250.00 from JOHN BANDA. New balance: ZMW 1,320.50.', expect: null },
    { text: 'Your MoMo OTP is 482911. Balance ZMW 5.00', expect: null },
    { text: 'Hi, are we still meeting at 5?', expect: null },
];
for (const c of balanceMessageCases) {
    const got = parseBalanceMessage(c.text, c.sender);
    // a message the transaction parser takes must never also look like a balance check
    try {
        if (c.expect === null) assert.strictEqual(got, null);
        else { assert.ok(got); assert.strictEqual(got!.provider, c.expect.provider); assert.strictEqual(got!.balance, c.expect.balance); }
        console.log(`✓ balance: ${c.text.slice(0, 55)}`);
    } catch (e: any) { failed++; console.log(`✗ balance: ${c.text.slice(0, 55)}\n    ${e.message}\n    got: ${JSON.stringify(got)}`); }
}

// A scam: a real-looking MTN confirmation typed into an ordinary text from a personal number. The wording parses, so
// the sender is what rules it out (ingest rejects personal numbers before parsing).
const scam = 'MoMo Yello.You have received ZMW 1000.00 from Mambwe maggie on your mobile money account at 2026-02-1 20:02 Message from sender: 1111. Financial Transaction ID: 7537307803. Dial *115# to view balance. Thank you for using Momo from MTN.';
const senderCases: [string | null, boolean][] = [
    ['+260971234567', true], ['0971234567', true], ['+260 97 123 4567', true], ['097-123-4567', true],
    ['MoMo', false], ['AirtelMoney', false], ['MTNZM', false], ['115', false], ['8080', false], ['Zanaco', false], [null, false], ['', false],
];
for (const [sender, personal] of senderCases) {
    try { assert.strictEqual(isPersonalNumber(sender), personal); console.log(`✓ personal number? ${JSON.stringify(sender)} → ${personal}`); }
    catch (e: any) { failed++; console.log(`✗ personal number? ${JSON.stringify(sender)}\n    ${e.message}`); }
}
try { assert.ok(isPersonalNumber('+260977000111') && parseMomoMessage(scam, '+260977000111')); console.log('✓ scam from a personal number is caught by its sender, not its wording'); }
catch (e: any) { failed++; console.log(`✗ scam example\n    ${e.message}`); }

// Cash taken out at an agent or ATM: money moved into the person's own cash, so it is flagged and described as a withdrawal.
const withdrawalCases: { text: string; sender?: string; withdrawal: boolean; describes?: string }[] = [
    { text: 'You have withdrawn ZMW 50.00 from 123456 JANE PHIRI. Bal is ZMW 83.81. TID: CO261017.1047.E96746.', sender: 'AirtelMoney', withdrawal: true, describes: 'Airtel Money · Cash withdrawal from 123456 JANE PHIRI' },
    { text: 'Cash Out of ZMW 500.00 at agent KABWE STORES successful. Zamtel Kwacha Ref 99887766. Balance ZMW 20.00', withdrawal: true },
    { text: 'Txn ID: CO261027.1402.B123. You have withdrawn ZMW 200.00 from agent 123456 KABWE STORES. Fee ZMW 5.00. Bal ZMW 10.00.', sender: 'AirtelMoney', withdrawal: true },
    { text: 'You have sent Money to Mary Phiri on 0971234567.Amount K50. Txn. ID : MP251130.0346.Z50281.Your available balance is K11.20', withdrawal: false },
    { text: 'You have received K745 from broadpay. Txn. ID: CI251129.1016.J18453. Reason: Disbursement', withdrawal: false },
    // Wallet to bank is a transfer between accounts, not cash in hand.
    { text: 'You have withdrawn ZMW 300.00 to your bank account ZANACO 1234. Txn ID: 88776655443. Bal ZMW 12.00', sender: 'MoMo', withdrawal: false },
];
for (const c of withdrawalCases) {
    const got = parseMomoMessage(c.text, c.sender);
    try {
        assert.ok(got, 'should parse');
        assert.strictEqual(!!got!.withdrawal, c.withdrawal);
        assert.strictEqual(isCashWithdrawal(c.text, got!.direction), c.withdrawal);
        if (c.describes) assert.strictEqual(describe(got!), c.describes);
        if (!c.withdrawal) assert.ok(!/withdrawal/i.test(describe(got!)));
        // A stored row has only its message: describe() reads the withdrawal from it.
        assert.strictEqual(describe({ ...got!, withdrawal: undefined, raw_text: c.text }), describe(got!));
        console.log(`✓ withdrawal=${c.withdrawal}: ${c.text.slice(0, 55)}`);
    } catch (e: any) { failed++; console.log(`✗ withdrawal: ${c.text.slice(0, 55)}\n    ${e.message}\n    got: ${JSON.stringify(got)}`); }
}

console.log(failed ? `\n${failed} failing` : '\nall passed');
process.exit(failed ? 1 : 0);
