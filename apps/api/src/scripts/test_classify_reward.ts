/** Rules behind the "All done" screen after classifying. npm run test:classify-reward */
import assert from 'node:assert/strict';
import { addedByAccount, categoryChanges, reminderMessage, type ChartAccount } from '../services/classifyRewardRules';

const chart: ChartAccount[] = [
    { id: 'food', name: 'Food', code: 'E1', type: 'EXPENSE' },
    { id: 'pay', name: 'Salary', code: 'I1', type: 'INCOME' },
    { id: 'sus', name: 'Suspense', code: 'QB-SUSPENSE', type: 'EXPENSE' },
    { id: 'xfer', name: 'Transfers', code: 'SYS-WALLET-TRANSFER', type: 'EXPENSE' },
    { id: 'loan', name: 'Loans', code: 'L1', type: 'LIABILITY' },
];
let passed = 0;
const test = (name: string, fn: () => void) => { fn(); passed++; console.log('PASS ', name); };

test('spending and income are signed the way the reports count them; refunds come off', () => {
    const added = addedByAccount([
        { account_id: 'food', debit: 0, credit: 100 }, { account_id: 'food', debit: 20, credit: 0 },
        { account_id: 'pay', debit: '500', credit: null },
    ], chart);
    assert.deepEqual([...added], [['food', 80], ['pay', 500]]);
});
test('Suspense, own transfers, loans and uncategorised rows are not categories', () => {
    const added = addedByAccount(['sus', 'xfer', 'loan', null, 'unknown'].map((id) => ({ account_id: id, debit: 0, credit: 10 })), chart);
    assert.equal(added.size, 0);
});
test('before is the report total less what was added; biggest first', () => {
    const rows = categoryChanges(new Map([['food', 80], ['pay', 500]]), chart, new Map([['food', 280], ['pay', 500]]));
    assert.deepEqual(rows.map((r) => [r.accountId, r.before, r.added, r.after]), [['pay', 0, 500, 500], ['food', 200, 80, 280]]);
});
test('a report that lags never shows a total smaller than the addition', () => {
    assert.deepEqual(categoryChanges(new Map([['food', 80]]), chart, new Map()).map((r) => [r.before, r.after]), [[0, 80]]);
    assert.equal(categoryChanges(new Map([['food', -5]]), chart, new Map()).length, 0);
});
test('the reminder only claims the sender classified when they did today', () => {
    assert.match(reminderMessage('Mary', { classifiedToday: true, xpToday: 20 }).body, /earned 20 discipline points/);
    const plain = reminderMessage('Mary', { classifiedToday: false, xpToday: 12 });
    assert.equal(plain.title, 'Mary sent you a reminder 👋');
    assert.doesNotMatch(plain.body, /earned \d/);
});
console.log(`\n${passed} passed`);
