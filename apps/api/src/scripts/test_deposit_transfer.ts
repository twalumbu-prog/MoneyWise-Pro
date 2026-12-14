/** Rules for linking a sale to its wallet deposit (no database). Run: npm run test:transfers */
import assert from 'assert';
import { planDepositTransfer, receiptNumberOf, resolveFeeAccount, cashOutReference, feeReference } from '../services/depositTransferRules';
import { receiptsInNarration, matchDeposit } from '../services/saleMatchRules';

let passed = 0;
const test = (name: string, fn: () => void) => { try { fn(); passed++; console.log('PASS ', name); } catch (e: any) { console.log('FAIL ', name, '—', e.message); process.exitCode = 1; } };

test('the real MEW3 pairs split into net + fee that sum to the sale', () => {
    for (const [sale, dep, fee] of [[1840, 1816.6, 23.4], [405, 397, 8], [405, 400.95, 4.05], [453, 448.47, 4.53], [550, 540, 10], [587, 576, 11]] as const) {
        const r = planDepositTransfer(sale, dep);
        assert.ok(r.ok, `${sale}/${dep}`);
        if (r.ok) { assert.strictEqual(r.plan.fee, fee); assert.strictEqual(Math.round((r.plan.net + r.plan.fee) * 100) / 100, sale); }
    }
});
test('a deposit equal to the sale has no fee; a larger deposit or a big shortfall is a mismatch', () => {
    const same = planDepositTransfer(500, 500); assert.ok(same.ok && same.plan.fee === 0);
    const more = planDepositTransfer(500, 501); assert.ok(!more.ok);
    const lots = planDepositTransfer(500, 400); assert.ok(!lots.ok);
    assert.ok(!planDepositTransfer(0, 0).ok);
});
test('receipt numbers are read from narrations', () => {
    assert.strictEqual(receiptNumberOf('173'), '173');
    assert.strictEqual(receiptNumberOf(' #173 '), '173');
    assert.strictEqual(receiptNumberOf('r173'), '173');
    assert.strictEqual(receiptNumberOf('Receipt 173'), '173');
    assert.strictEqual(receiptNumberOf('Owners equity'), null);
    assert.strictEqual(receiptNumberOf('Musonda machiko extension'), null);
    assert.strictEqual(receiptNumberOf(undefined), null);
});
test('receipts named in a deposit narration are found; room and night numbers are not', () => {
    assert.deepStrictEqual(receiptsInNarration('Receipt No 206, 207 & 208 | Ref: DEP-1796629098508'), ['206', '207', '208']);
    assert.deepStrictEqual(receiptsInNarration('Room 2 - Rcpt No. 204 | Ref: DEP-1'), ['204']);
    assert.deepStrictEqual(receiptsInNarration('Room 4 - Rec 205'), ['205']);
    assert.deepStrictEqual(receiptsInNarration('194 and 195'), ['194', '195']);
    assert.deepStrictEqual(receiptsInNarration('Receipt 213'), ['213']);
    assert.deepStrictEqual(receiptsInNarration('Room 4 - 22 Nights | Ref: DEP-1'), []);
    assert.deepStrictEqual(receiptsInNarration('Capital contribution'), []);
});
const sale = (n: number, amount: number, date = '2026-12-06') => ({ reference: `kaizen:mew3:${date}:r${n}`, receiptNumber: `REC-2026-0${n}`, amount, date });
test('several named receipts are matched together, with the charge', () => {
    const m = matchDeposit({ amount: 3564, date: '2026-12-07', description: 'Receipt No 206, 207 & 208' }, [sale(206, 1200), sale(207, 1200), sale(208, 1200), sale(209, 650)]);
    assert.ok(m && m.sales.length === 3 && m.gross === 3600 && m.fee === 36);
});
test('a missing named receipt, a wrong amount or two possible sales are left alone', () => {
    assert.strictEqual(matchDeposit({ amount: 643.5, date: '2026-12-06', description: 'Rec 205' }, [sale(209, 650)]), null);
    assert.strictEqual(matchDeposit({ amount: 900, date: '2026-12-07', description: 'Receipt 206' }, [sale(206, 1200)]), null);
    assert.strictEqual(matchDeposit({ amount: 1188, date: '2026-12-07', description: 'Room 1' }, [sale(206, 1200), sale(207, 1200)]), null);
    assert.strictEqual(matchDeposit({ amount: 8323, date: '2026-12-05', description: 'Room 4 - 22 Nights' }, [sale(206, 1200)]), null);
});
test('with no receipt named, a single sale whose amount less the charge fits is matched', () => {
    const m = matchDeposit({ amount: 440.5, date: '2026-12-07', description: 'Room 1 payment' }, [sale(206, 450), sale(207, 1200)]);
    assert.ok(m && m.how === 'AMOUNT' && m.fee === 9.5);
    assert.strictEqual(matchDeposit({ amount: 451, date: '2026-12-07', description: '' }, [sale(206, 450)]), null);
});
test('the fee account defaults to a charges account, or the one named', () => {
    const accts = [{ id: 'a', code: '6600', name: 'Professional Fees' }, { id: 'b', code: 'QB-28', name: 'Transaction Charges' }];
    assert.strictEqual(resolveFeeAccount(accts, null)?.id, 'b');
    assert.strictEqual(resolveFeeAccount(accts, '6600')?.id, 'a');
    assert.strictEqual(resolveFeeAccount([accts[0]], null)?.id, 'a'); // "Professional Fees" matches the generic fee pattern — callers can name another
});
test('idempotency keys follow the app\'s transfer-to-wallet convention', () => {
    assert.strictEqual(cashOutReference('DEP-1-PUB'), 'DEP-1-PUB-CASHOUT');
    assert.strictEqual(feeReference('DEP-1-PUB'), 'DEP-1-PUB-FEE');
});
console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
