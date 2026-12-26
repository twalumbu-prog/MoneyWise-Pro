/** Rules for money moving between own accounts (npm run test:own-transfers). No database. */
import assert from 'assert';
import { transferFee, isOwnMoneyMovement, isLencoCollectionMessage, pickPartner, rankPartners, isBankWalletPair } from '../services/ownTransferRules';

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log(`ok - ${name}`); };
const at = (m: number) => Date.parse('2026-12-03T13:55:00Z') + m * 60_000;

t('the 1% collection charge is a fee, in both real tariffs seen', () => {
    assert.strictEqual(transferFee(3232, 3200, 'AUTO'), 32);
    assert.strictEqual(transferFee(3030, 3000, 'AUTO'), 30);
    assert.strictEqual(transferFee(20.2, 20, 'AUTO'), 0.2);
    assert.strictEqual(transferFee(131.3, 130, 'AUTO'), 1.3);
});
t('money in larger than money out is never the same transfer', () => assert.strictEqual(transferFee(3200, 3232, 'MANUAL'), null));
t('too big a difference is not paired automatically', () => assert.strictEqual(transferFee(3500, 3200, 'AUTO'), null));
t('the person may pair a bigger charge themselves, within limits', () => {
    assert.strictEqual(transferFee(3500, 3200, 'MANUAL'), 300);
    assert.strictEqual(transferFee(5000, 3200, 'MANUAL'), null);
});
t('a deposit made with the Deposit button is their own money whatever it says', () => {
    assert.ok(isOwnMoneyMovement('House for rent', 'DEP-1-abc-WDEP'));
    assert.ok(isOwnMoneyMovement('Transfer of funds from my Airtel | Ref: DEP-1796306150175-x-WDEP'));
    assert.ok(isOwnMoneyMovement('Top-up for savings'));
});
t('money from other people is still income', () => {
    for (const d of ['Salary November', 'Payment from John', 'MoneyWise Pay from Blue Opus Software', 'Money transfer from Mary for fees', 'Gift']) assert.ok(!isOwnMoneyMovement(d, 'DEP-1-abc-PUB'), d);
});
t('recognises the Airtel and MTN wording of a payment into Lenco', () => {
    assert.ok(isLencoCollectionMessage('Payment of ZMW 3232.00 Till Number BROADPAY BROADPAY ZAMBIA LIMITED.'));
    assert.ok(isLencoCollectionMessage('Payment of ZMW 3030.00 to BROADPAY APP successful. Message -: Payment to Lenco.'));
    assert.ok(!isLencoCollectionMessage('Money sent to constance mazonga on 979865314.'));
});
t('picks the matching payment, not a stranger of a similar size', () => {
    const dep = { id: 'dep', amount: 3200, at: at(0) };
    assert.strictEqual(pickPartner('IN', dep, [{ id: 'later', amount: 3200, at: at(90) }, { id: 'near', amount: 3232, at: at(1) }], 'AUTO')?.id, 'near');
    assert.strictEqual(pickPartner('IN', dep, [{ id: 'other', amount: 500, at: at(1) }], 'AUTO'), null);
});
t('with two candidates the smallest charge, then the nearest, wins', () => {
    const got = rankPartners('OUT', { id: 'o', amount: 3232, at: at(0) }, [{ id: 'a', amount: 3150, at: at(1) }, { id: 'b', amount: 3200, at: at(9) }, { id: 'c', amount: 3200, at: at(2) }], 'MANUAL');
    assert.deepStrictEqual(got.map((x) => x.id), ['c', 'b', 'a']);
});
const bankOut = { direction: 'OUT', amount: 5550, at: at(3), text: 'FNB:-) ZK5550.00 paid from Next Transact Acc..681243 @ Cellphone Banking. Ref.B2w; 0772530093. 24Dec 15:47' };
const airtelIn = { direction: 'IN', amount: 5550, at: at(0), text: 'You have received K5,550 from PERSONAL. Txn. ID: CI261224.1547.K73631. Reason: Transfer to my airtel.' };
t('a bank-to-wallet message and the money arriving on the phone are one transfer', () => {
    assert.ok(isBankWalletPair(bankOut, airtelIn));
    // Either message alone may be what says so.
    assert.ok(isBankWalletPair(bankOut, { ...airtelIn, text: 'You have received K5,550 from PERSONAL.' }));
    assert.ok(isBankWalletPair({ ...bankOut, text: 'FNB:-) ZK5550.00 paid from Acc..681243.' }, airtelIn));
});
t('an equal amount alone does not make a transfer', () => {
    assert.ok(!isBankWalletPair({ ...bankOut, text: 'FNB:-) ZK5550.00 paid from Acc..681243 @ Smartapp. Ref.Rent' }, { ...airtelIn, text: 'You have received K5,550 from JOHN BANDA.' }));
    assert.ok(!isBankWalletPair(bankOut, { ...airtelIn, amount: 5500 }));
    assert.ok(!isBankWalletPair(bankOut, { ...airtelIn, direction: 'OUT' }));
    assert.ok(!isBankWalletPair(bankOut, { ...airtelIn, at: at(90) }));
});
console.log(`\n${n} passed`);
