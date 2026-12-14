/**
 * Auto-categorise proposals. Run: npx tsx src/scripts/test_auto_categorize.ts
 */
import assert from 'assert';
import { planAutoCategorize, needsLookup, isBusinessPayment, AI_MIN_CONFIDENCE } from '../services/momoCapture/autoCategorize';

let failed = 0;
const check = (label: string, fn: () => void) => {
    try { fn(); console.log(`✓ ${label}`); } catch (e: any) { failed++; console.log(`✗ ${label}\n    ${e.message}`); }
};
const chart = [
    { id: 'food', name: 'Dining & Entertainment', type: 'EXPENSE' }, { id: 'sal', name: 'Salary & Wages', type: 'INCOME' },
    { id: 'gift', name: 'Gifts & Allowances', type: 'INCOME' }, { id: 'old', name: 'Old stuff', type: 'EXPENSE', is_active: false },
];
const c = (id: string, direction: 'IN' | 'OUT', contactKey: string | null, status = 'PENDING') => ({ id, direction, counterparty: null, amount: 10, status, contactKey });

check('the person\'s own past choice with a contact is used first', () => {
    const p = planAutoCategorize([c('a', 'OUT', 'OUT|tel:1')], new Map([['OUT|tel:1', 'food']]), new Map(), chart);
    assert.deepStrictEqual(p.proposals.map((x) => [x.captureId, x.accountId, x.kind, x.source]), [['a', 'food', 'EXPENSE', 'HISTORY']]);
});
check('a sure AI pick is proposed', () => {
    const p = planAutoCategorize([c('a', 'IN', 'IN|tel:2')], new Map(), new Map([['IN|tel:2', { accountId: 'sal', confidence: 0.9 }]]), chart);
    assert.strictEqual(p.proposals[0]?.kind, 'SALARY');
});
check('an unsure AI pick is left for the person', () => {
    const p = planAutoCategorize([c('a', 'IN', 'IN|tel:2')], new Map(), new Map([['IN|tel:2', { accountId: 'sal', confidence: AI_MIN_CONFIDENCE - 0.01 }]]), chart);
    assert.deepStrictEqual([p.proposals.length, p.left[0]?.reason], [0, 'UNSURE']);
});
check('a contact not looked up is left, marked not checked', () => {
    const p = planAutoCategorize([c('a', 'OUT', 'OUT|tel:3')], new Map(), new Map(), chart);
    assert.strictEqual(p.left[0]?.reason, 'NOT_CHECKED');
});
check('one that may already be in the books is never proposed', () => {
    const p = planAutoCategorize([c('a', 'OUT', 'OUT|tel:1', 'MATCHED')], new Map([['OUT|tel:1', 'food']]), new Map(), chart);
    assert.deepStrictEqual([p.proposals.length, p.left[0]?.reason, p.total], [0, 'MAYBE_RECORDED', 1]);
});
check('a switched-off category is never proposed', () => {
    const p = planAutoCategorize([c('a', 'OUT', 'OUT|tel:1')], new Map([['OUT|tel:1', 'old']]), new Map(), chart);
    assert.strictEqual(p.proposals.length, 0);
});
check('an income category for money out is never proposed', () => {
    const p = planAutoCategorize([c('a', 'OUT', 'OUT|tel:1')], new Map([['OUT|tel:1', 'gift']]), new Map(), chart);
    assert.strictEqual(p.proposals.length, 0);
});
check('the AI is asked once per contact, busiest contact first', () => {
    const list = [c('a', 'OUT', 'OUT|tel:5'), c('b', 'OUT', 'OUT|tel:6'), c('c', 'OUT', 'OUT|tel:6'), c('d', 'OUT', 'OUT|tel:1')];
    assert.deepStrictEqual(needsLookup(list, new Map([['OUT|tel:1', 'food']]), chart).map((x) => x.id), ['b', 'a']);
});
check('one AI answer covers every message with that contact', () => {
    const list = [c('b', 'OUT', 'OUT|tel:6'), c('c', 'OUT', 'OUT|tel:6')];
    const p = planAutoCategorize(list, new Map(), new Map([['OUT|tel:6', { accountId: 'food', confidence: 0.95 }]]), chart);
    assert.strictEqual(p.proposals.length, 2);
});
check('no contact at all: looked up on its own', () => {
    const p = planAutoCategorize([c('z', 'OUT', null)], new Map(), new Map([['capture:z', { accountId: 'food', confidence: 0.9 }]]), chart);
    assert.strictEqual(p.proposals.length, 1);
});

const pay = (id: string, counterparty: string, raw: string, direction: 'IN' | 'OUT' = 'OUT') => ({ id, direction, counterparty, amount: 10, status: 'PENDING', contactKey: `${direction}|name:${counterparty.toLowerCase()}`, raw_text: raw });
check('a merchant payment ("Payment of ...") is an Expense', () => assert.ok(isBusinessPayment(pay('a', 'BUYAIRTEL ZESCO ZESCO', 'Payment of ZMW 200.00 to BUYAIRTEL ZESCO ZESCO.'))));
check('MTN bundles ("Paid to Mobile Money Data Bundle") is an Expense', () => assert.ok(isBusinessPayment(pay('a', 'Mobile Money Data Bundle', 'You have paid ZMW 10.00 to Mobile Money Data Bundle'))));
check('a company name is a business', () => assert.ok(isBusinessPayment(pay('a', 'FINCLUDEZA FINCLUDE ZAMBIA LIMITED', 'Money sent'))));
check('money sent to a person is not', () => assert.ok(!isBusinessPayment(pay('a', '972386641 LINDA SIMUTINTA', 'You have sent ZMW 50.00 to 972386641 LINDA SIMUTINTA'))));
check('money received is never a business payment', () => assert.ok(!isBusinessPayment(pay('a', 'BROADPAY ZAMBIA LIMITED', 'Payment of ZMW 5', 'IN'))));
check('a business payment with no sure category: Expense, filed by the server', () => {
    const p = planAutoCategorize([pay('a', 'ZESCO', 'Payment of ZMW 200.00 to ZESCO')], new Map(), new Map(), chart);
    assert.deepStrictEqual([p.proposals[0]?.kind, p.proposals[0]?.source, p.proposals[0]?.accountId], ['EXPENSE', 'BUSINESS', null]);
});
check('a business payment takes a 70%+ category guess', () => {
    const p = planAutoCategorize([pay('a', 'HUNGRY LION', 'Payment of ZMW 80')], new Map(), new Map([['OUT|name:hungry lion', { accountId: 'food', confidence: 0.75 }]]), chart);
    assert.strictEqual(p.proposals[0]?.accountId, 'food');
});
check('a person is still left for the person to decide', () => {
    const p = planAutoCategorize([pay('a', '972386641 LINDA SIMUTINTA', 'You have sent ZMW 50.00')], new Map(), new Map(), chart);
    assert.strictEqual(p.proposals.length, 0);
});

check('a cash withdrawal is never filed as spending, even with history for that agent', () => {
    const w = { ...c('w', 'OUT', 'OUT|tel:9'), raw_text: 'You have withdrawn ZMW 50.00 from 123456 JANE PHIRI. Bal is ZMW 83.81. TID: CO261017.1047.E96746.' };
    const p = planAutoCategorize([w], new Map([['OUT|tel:9', 'food']]), new Map(), chart);
    assert.strictEqual(p.proposals.length, 0);
    assert.deepStrictEqual(p.left, [{ captureId: 'w', reason: 'UNSURE' }]);
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed');
