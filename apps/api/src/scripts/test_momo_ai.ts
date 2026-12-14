/**
 * Checks for the AI second opinion (what a model reading may and may not become), the rejection reasons, and bank-account
 * matching. No network: the model's reply is faked. Run: npm run test:momo-ai
 */
import assert from 'assert';
import { diagnoseMessage, describe } from '../services/momoCapture/parser';
import { paymentLikeness, AI_TRIGGER_SCORE, eligibleForAi, redactForAi, parseAiReading, judgeAiReading, withinAiBudget } from '../services/momoCapture/aiFallback';
import { pickBankWallet } from '../services/momoCapture/walletMatch';

let failed = 0;
const check = (name: string, fn: () => void) => { try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n    ${e.message}`); } };
const reading = (o: object) => parseAiReading(JSON.stringify({ is_transaction: true, direction: 'OUT', amount: 245, provider: 'BANK', bank: 'FNB', counterparty: null, reference: null, fee: null, balance_after: null, confidence: 0.93, reason: 'paid from account', ...o }));

const FNB = 'FNB:-) ZK245.00 paid from Next Transact Acc..681243 @ Cellphone Banking. Ref.B2w; 0953110184. 9Dec 15:19';
const UNKNOWN_BANK_WORDING = 'Dear customer your account ending 4421 has been charged K80.00 for goods at SHOPRITE on 09Dec. Thank you for banking with Zanaco.';

check('the honest reason for a bank-less, id-less mobile money message is the missing id', () => {
    const d = diagnoseMessage('You have paid K30.00 to ZESCO. Your balance is K12.00', 'Zamtel');
    assert.ok(d.kind === 'IGNORED' && /no transaction id/i.test(d.reason), JSON.stringify(d));
});
check('no direction word is still reported as that', () => {
    const d = diagnoseMessage('Zamtel: K30.00 ZESCO 12345678 thanks', 'Zamtel');
    assert.ok(d.kind === 'IGNORED' && /no "received" or "sent\/paid" wording/i.test(d.reason), JSON.stringify(d));
});
check('a bank offer is reported as an offer, not as missing wording', () => {
    const d = diagnoseMessage('FNB:-) You are pre-approved for a cash advance of up to ZK50,000.00 paid out today. Apply now.', 'FNB');
    assert.ok(d.kind === 'IGNORED' && /offer, limit or statement/i.test(d.reason), JSON.stringify(d));
});
check('the FNB message is now a transaction', () => assert.strictEqual(diagnoseMessage(FNB, 'FNB').kind, 'TRANSACTION'));
check('a bank payment is described by the bank', () => assert.strictEqual(describe({ ...(diagnoseMessage(FNB, 'FNB') as any).parsed, counterparty: 'Mary' }), 'FNB · Paid to Mary'));

check('only plausible payment messages are sent to AI', () => {
    assert.ok(eligibleForAi(UNKNOWN_BANK_WORDING, 'Zanaco'));
    assert.ok(!eligibleForAi('Your MoMo OTP is 482911. Balance ZMW 5.00', 'MoMo'));
    assert.ok(!eligibleForAi('Hi, can you send K500 to my mum?', '+260971234567'));
    assert.ok(!eligibleForAi('Hello there', 'FNB'));
    assert.ok(!eligibleForAi('Transaction of ZMW 300.00 to MARY PHIRI failed due to insufficient funds.', 'MoMo'));
});
check('payment-likeness: a bank payment in unfamiliar wording clears the bar, promos and chatter do not', () => {
    const hi = paymentLikeness(UNKNOWN_BANK_WORDING, 'Zanaco');
    assert.ok(hi.score >= AI_TRIGGER_SCORE, JSON.stringify(hi));
    for (const [t, snd] of [['FNB:-) Win ZK5,000 this festive season! Apply now at https://fnb.co.zm', 'FNB'], ['Your MTN data bundle expires soon, K10 to renew, visit our shop', 'MTN-ZM'], ['Hello there, lunch at K50?', null], ['Your MoMo OTP is 482911. Balance ZMW 5.00', 'MoMo']] as [string, string | null][]) {
        const lo = paymentLikeness(t, snd);
        assert.ok(lo.score < AI_TRIGGER_SCORE, `${t} -> ${JSON.stringify(lo)}`);
    }
});
check('data bundle notices are never read by AI, whatever the model says', () => {
    for (const m of ["Y'ello! You have successfully purchased K10: 7GB 24hrs for 260961883412 valid until 2026-12-10 13:30:25.846.", "Y'ello! You have received K5: 11Min + 12MB + 100SMS from 260966283117 valid until 2027-01-07."]) {
        assert.strictEqual(paymentLikeness(m, 'MTN-ZM').score, 0);
        assert.ok(!judgeAiReading(reading({ provider: 'MTN', bank: null, amount: Number(/K(\d+)/.exec(m)![1]) }), m, 'MTN-ZM').accepted);
    }
});
check('a card load with no id is worth a look', () => assert.ok(paymentLikeness('SUCCESS! TID . Your card ****2863 has been loaded with ZMW500.00  on 07-12-2026 13:48. New card bal: 500.05.').score >= AI_TRIGGER_SCORE));
check('payment-likeness: personal numbers and failures are always zero', () => {
    assert.strictEqual(paymentLikeness('You have received ZMW 1000 from Mary', '+260971234567').score, 0);
    assert.strictEqual(paymentLikeness('Payment of ZMW 300 failed', 'MoMo').score, 0);
});
check('phone and account numbers are masked before sending', () => {
    const r = redactForAi('paid K50 to 0971234567 acc 12345678901 ref B2w');
    assert.ok(!/0971234567|12345678901/.test(r) && /\*+567/.test(r) && r.includes('K50'), r);
});

check('a confident, verifiable bank reading is accepted', () => {
    const v = judgeAiReading(reading({}), UNKNOWN_BANK_WORDING.replace('K80.00', 'K245.00'), 'Zanaco');
    assert.ok(v.accepted && v.parsed.institution === 'Zanaco' && v.parsed.provider === 'OTHER' && v.parsed.amount === 245, JSON.stringify(v));
});
check('an amount the message does not contain is refused', () => assert.ok(!judgeAiReading(reading({ amount: 900 }), UNKNOWN_BANK_WORDING, 'Zanaco').accepted));
check('low confidence is refused', () => assert.ok(!judgeAiReading(reading({ confidence: 0.6, amount: 80 }), UNKNOWN_BANK_WORDING, 'Zanaco').accepted));
check('"not a transaction" is refused and its reason kept', () => {
    const v = judgeAiReading(reading({ is_transaction: false, reason: 'an offer' }), UNKNOWN_BANK_WORDING, 'Zanaco');
    assert.ok(!v.accepted && /an offer/.test(v.reason));
});
check('no clear direction is refused', () => assert.ok(!judgeAiReading(reading({ direction: null, amount: 80 }), UNKNOWN_BANK_WORDING, 'Zanaco').accepted));
check('a code or failure is refused whatever the model says', () => assert.ok(!judgeAiReading(reading({ amount: 50 }), 'Your OTP is 123456 for K50.00 payment', 'MoMo').accepted));
check('garbage from the model is refused', () => { assert.strictEqual(parseAiReading('nope'), null); assert.ok(!judgeAiReading(null, UNKNOWN_BANK_WORDING).accepted); });
check('a made-up reference is dropped, a printed one kept', () => {
    const text = 'Absa: Your a/c was credited with ZMW 3,000.00 from ACME LTD. Ref SALARY2612 on 09Dec.';
    const bad = judgeAiReading(reading({ direction: 'IN', amount: 3000, bank: 'Absa', reference: 'XYZ999' }), text, 'Absa');
    const good = judgeAiReading(reading({ direction: 'IN', amount: 3000, bank: 'Absa', reference: 'SALARY2612' }), text, 'Absa');
    assert.ok(bad.accepted && bad.parsed.reference === null && good.accepted && good.parsed.reference === 'SALARY2612');
});
check('the model cannot move a mobile money message to another provider', () => {
    const text = 'Zamtel Kwacha: You have paid K30.00 to ZESCO. Your balance is K12.00';
    assert.ok(!judgeAiReading(reading({ provider: 'AIRTEL', bank: null, amount: 30 }), text, 'Zamtel').accepted);
    const ok = judgeAiReading(reading({ provider: 'ZAMTEL', bank: null, amount: 30, balance_after: 12 }), text, 'Zamtel');
    assert.ok(ok.accepted && ok.parsed.provider === 'ZAMTEL' && ok.parsed.balanceAfter === 12);
});
check('a model-only provider claim with nothing in the text is refused', () => assert.ok(!judgeAiReading(reading({ provider: 'BANK', bank: null, amount: 30 }), 'You have paid K30.00 to ZESCO today', 'Info').accepted));
check('spend is capped per user per hour', () => {
    let n = 0; for (let i = 0; i < 40; i++) if (withinAiBudget('u1', 1_000_000)) n++;
    assert.strictEqual(n, 30); assert.ok(withinAiBudget('u1', 1_000_000 + 3_700_000));
});

const w = (name: string, provider_type: string | null, provider_name: string | null = null) => ({ name, provider_type, provider_name });
check('a bank message finds the one account named for that bank', () => {
    assert.strictEqual(pickBankWallet([w('MTN MoMo', 'MOBILE_MONEY', 'MTN MoMo'), w('FNB', 'BANK'), w('Zanaco', 'BANK')], 'FNB')?.name, 'FNB');
    assert.strictEqual(pickBankWallet([w('FNB Savings', 'BANK')], 'FNB')?.name, 'FNB Savings');
});
check('no account, two equal accounts, or a mobile money line named like the bank: left for the person', () => {
    assert.strictEqual(pickBankWallet([w('Zanaco', 'BANK')], 'FNB'), undefined);
    assert.strictEqual(pickBankWallet([w('FNB Current', 'BANK'), w('FNB Savings', 'BANK')], 'FNB'), undefined);
    assert.strictEqual(pickBankWallet([w('FNB', 'MOBILE_MONEY', 'MTN MoMo')], 'FNB'), undefined);
    assert.strictEqual(pickBankWallet([w('FNB', 'BANK')], null), undefined);
});

console.log(failed ? `\n${failed} failing` : '\nall passed');
process.exit(failed ? 1 : 0);
