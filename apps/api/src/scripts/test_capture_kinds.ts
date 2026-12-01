/**
 * The plain choices a capture is confirmed with. Run: npx tsx src/scripts/test_capture_kinds.ts
 */
import assert from 'assert';
import { KIND, CAPTURE_KINDS, ownAccountFor, kindForAccount, isCaptureKind } from '../services/momoCapture/captureKinds';

let failed = 0;
const check = (label: string, fn: () => void) => {
    try { fn(); console.log(`✓ ${label}`); } catch (e: any) { failed++; console.log(`✗ ${label}\n    ${e.message}`); }
};
const a = (id: string, name: string, type: string, is_active = true) => ({ id, name, type, is_active });
const chart = [
    a('gift', 'Gifts & Allowances', 'INCOME'), a('sal', 'Salary & Wages', 'INCOME'), a('food', 'Dining & Entertainment', 'EXPENSE'),
    a('sav', 'Savings & Investments', 'EXPENSE'), a('goal', "Sombo's birthday (Savings)", 'ASSET'),
];

check('five choices for money in, five for money out', () => {
    assert.strictEqual(CAPTURE_KINDS.filter((k) => KIND[k].direction === 'IN').length, 5);
    assert.strictEqual(CAPTURE_KINDS.filter((k) => KIND[k].direction === 'OUT').length, 5);
});
check('every choice says where it books', () => CAPTURE_KINDS.forEach((k) => assert.ok(KIND[k].debtTag || KIND[k].own || KIND[k].category, k)));
check('Salary finds "Salary & Wages"', () => assert.strictEqual(ownAccountFor('SALARY', chart)?.id, 'sal'));
check('Gift finds "Gifts & Allowances"', () => assert.strictEqual(ownAccountFor('GIFT', chart)?.id, 'gift'));
check('Savings finds the savings category, not a savings goal', () => assert.strictEqual(ownAccountFor('SAVINGS', chart)?.id, 'sav'));
check('Investment finds "Savings & Investments"', () => assert.strictEqual(ownAccountFor('INVESTMENT', chart)?.id, 'sav'));
check('no salary account: none (one is set up)', () => assert.strictEqual(ownAccountFor('SALARY', [chart[0]]), undefined));
check('a switched-off account is not used', () => assert.strictEqual(ownAccountFor('SALARY', [a('x', 'Salary', 'INCOME', false)]), undefined));
check('loans book to debts', () => {
    assert.strictEqual(KIND.LOAN_RECEIVED.debtTag, 'LOAN_RECEIVED');
    assert.strictEqual(KIND.REPAYMENT_RECEIVED.debtTag, 'REPAYMENT_RECEIVED');
    assert.strictEqual(KIND.LOAN_REPAID.debtTag, 'REPAID');
    assert.strictEqual(KIND.LOAN_GIVEN.debtTag, 'LOAN_GIVEN');
});
check('a suggested "Dining" shows as Expense', () => assert.strictEqual(kindForAccount(chart[2], 'OUT'), 'EXPENSE'));
check('a suggested "Salary & Wages" shows as Salary', () => assert.strictEqual(kindForAccount(chart[1], 'IN'), 'SALARY'));
check('a suggested "Savings & Investments" shows as Savings', () => assert.strictEqual(kindForAccount(chart[3], 'OUT'), 'SAVINGS'));
check('an income account for money out is no suggestion', () => assert.strictEqual(kindForAccount(chart[0], 'OUT'), null));
check('Expense with nothing more specific known: an existing "General Expenses"', () =>
    assert.strictEqual(ownAccountFor('EXPENSE', [...chart, a('gen', 'General Expenses', 'EXPENSE')])?.id, 'gen'));
check('Other income: an existing "Other Income"', () => assert.strictEqual(ownAccountFor('OTHER_INCOME', [...chart, a('oth', 'Other Income', 'INCOME')])?.id, 'oth'));
check('no general account yet: none (one is set up)', () => assert.strictEqual(ownAccountFor('EXPENSE', chart), undefined));
check('Expense and Other income always end up somewhere', () => { assert.ok(KIND.EXPENSE.general); assert.ok(KIND.OTHER_INCOME.general); });
check('only known choices are accepted', () => { assert.ok(isCaptureKind('GIFT')); assert.ok(!isCaptureKind('gift')); assert.ok(!isCaptureKind(null)); });

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed');
