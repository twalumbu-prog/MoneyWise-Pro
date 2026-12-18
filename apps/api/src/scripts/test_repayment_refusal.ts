/**
 * The rule that a repayment can't be more than what is still owed (debts.service repaymentRefusal). Pure logic, no database.
 * Run: npx tsx src/scripts/test_repayment_refusal.ts
 */
import { repaymentRefusal } from '../services/debts.service';

let failed = 0;
const check = (name: string, ok: boolean, extra = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`); if (!ok) failed++; };

const r = repaymentRefusal;
check('repayment made with no debt recorded is refused', /no debt to Mary/.test(r('REPAID', 0, 100, 'Mary') ?? ''), String(r('REPAID', 0, 100, 'Mary')));
check('repayment received with nothing owed is refused', /Kondwani doesn’t owe you/.test(r('REPAYMENT_RECEIVED', 0, 800, 'Kondwani') ?? ''));
check('reimbursement received with nothing owed is refused', r('REIMBURSEMENT_RECEIVED', 0, 50, 'Acme') !== null);
check('repayment above what is owed is refused, naming the amount owed', /K300\.00/.test(r('REPAID', 300, 301, 'Mary') ?? ''), String(r('REPAID', 300, 301, 'Mary')));
check('…and the amount tried', /K301\.00/.test(r('REPAID', 300, 301, 'Mary') ?? ''));
check('receiving more than is owed to you is refused', /Peter only owes you K50\.00/.test(r('REPAYMENT_RECEIVED', 50, 60, 'Peter') ?? ''));
check('repayment below what is owed is allowed', r('REPAID', 300, 200, 'Mary') === null);
check('repayment exactly equal to what is owed is allowed', r('REPAID', 300, 300, 'Mary') === null);
check('rounding: K0.001 over is still allowed', r('REPAID', 300, 300.001, 'Mary') === null);
check('a debt already below zero (old data) refuses any repayment', r('REPAID', -210, 5, 'Mary') !== null);
for (const t of ['LOAN_RECEIVED', 'ADVANCE_RECEIVED', 'LOAN_GIVEN', 'ADVANCE_GIVEN']) check(`${t} is never refused (it only makes a debt bigger)`, r(t, 0, 1_000, 'X') === null);
check('an unknown tag is left to the other checks', r('NOPE', 0, 10, 'X') === null);
check('a missing name still reads', /this person/.test(r('REPAID', 0, 10, '') ?? ''));

console.log(failed ? `\n${failed} FAILED` : '\nAll passed');
process.exit(failed ? 1 : 0);
