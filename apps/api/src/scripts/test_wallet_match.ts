/**
 * Which account a capture books into. Run: npx tsx src/scripts/test_wallet_match.ts
 * Whatever the person called their account, a capture must find it rather than make another.
 */
import assert from 'assert';
import { walletProvider, pickProviderWallet, madeByMistake, findDoubles, isBalanceAdjustment } from '../services/momoCapture/walletMatch';

const w = (name: string, provider_type = 'MOBILE_MONEY', provider_name: string | null = null) => ({ name, provider_type, provider_name });
let failed = 0;
const check = (label: string, fn: () => void) => {
    try { fn(); console.log(`✓ ${label}`); } catch (e: any) { failed++; console.log(`✗ ${label}\n    ${e.message}`); }
};

check('"Airtel" is Airtel', () => assert.strictEqual(walletProvider(w('Airtel')), 'AIRTEL'));
check('"airtel money" is Airtel', () => assert.strictEqual(walletProvider(w('airtel money')), 'AIRTEL'));
check('"MoMo" is MTN', () => assert.strictEqual(walletProvider(w('MoMo')), 'MTN'));
check('"Mtn" is MTN', () => assert.strictEqual(walletProvider(w('Mtn')), 'MTN'));
check('"Zamtel" is Zamtel', () => assert.strictEqual(walletProvider(w('Zamtel')), 'ZAMTEL'));
check('a nickname with the provider chosen at sign-up', () => assert.strictEqual(walletProvider(w('Work line', 'MOBILE_MONEY', 'MTN Mobile Money')), 'MTN'));
check('the chosen provider beats the name', () => assert.strictEqual(walletProvider(w('Airtel', 'MOBILE_MONEY', 'MTN Mobile Money')), 'MTN'));
check('a bank is never mobile money', () => assert.strictEqual(walletProvider(w('Momo Bank', 'BANK', 'Momo Bank')), 'OTHER'));

check('an Airtel capture finds "Airtel" (no new "Airtel Money")', () =>
    assert.strictEqual(pickProviderWallet([w('FNB', 'BANK', 'FNB'), w('Airtel')], 'AIRTEL')?.name, 'Airtel'));
check('an MTN capture finds "momo"', () => assert.strictEqual(pickProviderWallet([w('momo')], 'MTN')?.name, 'momo'));
check('an MTN capture finds "Personal account" set to MTN', () =>
    assert.strictEqual(pickProviderWallet([w('Personal account', 'MOBILE_MONEY', 'MTN Mobile Money')], 'MTN')?.name, 'Personal account'));
check('the person\'s own account beats one a capture made', () =>
    assert.strictEqual(pickProviderWallet([w('MTN MoMo', 'MOBILE_MONEY', 'MTN MoMo'), w('Personal account', 'MOBILE_MONEY', 'MTN Mobile Money')], 'MTN')?.name, 'Personal account'));
check('no account for the provider: none (one is made)', () => assert.strictEqual(pickProviderWallet([w('Airtel')], 'MTN'), undefined));
check('an unknown provider never matches', () => assert.strictEqual(pickProviderWallet([w('Mobile Money', 'MOBILE_MONEY', 'Mobile Money')], 'OTHER'), undefined));

check('"Mobile Money" made by a capture is a mistake', () =>
    assert.deepStrictEqual(madeByMistake([w('Mobile Money', 'MOBILE_MONEY', 'Mobile Money'), w('Airtel Money', 'MOBILE_MONEY', 'Airtel Money')]).map((x) => x.name), ['Mobile Money']));
check('"MTN MoMo" made beside the person\'s own MTN account is a mistake', () =>
    assert.deepStrictEqual(madeByMistake([w('Personal account', 'MOBILE_MONEY', 'MTN Mobile Money'), w('MTN MoMo', 'MOBILE_MONEY', 'MTN MoMo')]).map((x) => x.name), ['MTN MoMo']));
check('"MTN MoMo" on its own is fine', () => assert.deepStrictEqual(madeByMistake([w('MTN MoMo', 'MOBILE_MONEY', 'MTN MoMo')]), []));
check('two accounts the person made are both kept', () =>
    assert.deepStrictEqual(madeByMistake([w('Work line', 'MOBILE_MONEY', 'MTN Mobile Money'), w('Home line', 'MOBILE_MONEY', 'MTN Mobile Money')]), []));

// The same transaction in two accounts (typed in by hand, and also captured) is set aside, never counted twice.
const e = (id: string, date: string, debit: number, credit: number, description = 'Paid') => ({ id, date, debit, credit, description });
check('same payment, same day: a double', () =>
    assert.deepStrictEqual(findDoubles([e('a', '2026-11-28', 0, 50)], [e('x', '2026-11-28', 0, 50)]), [{ entryId: 'a', twinId: 'x' }]));
check('a day apart still counts (a late-night message)', () =>
    assert.strictEqual(findDoubles([e('a', '2026-11-28', 0, 50)], [e('x', '2026-11-29', 0, 50)]).length, 1));
check('two days apart: not a double', () =>
    assert.strictEqual(findDoubles([e('a', '2026-11-28', 0, 50)], [e('x', '2026-11-30', 0, 50)]).length, 0));
check('money in vs money out: not a double', () =>
    assert.strictEqual(findDoubles([e('a', '2026-11-28', 50, 0)], [e('x', '2026-11-28', 0, 50)]).length, 0));
check('different amount: not a double', () =>
    assert.strictEqual(findDoubles([e('a', '2026-11-28', 0, 50)], [e('x', '2026-11-28', 0, 50.5)]).length, 0));
check('two real K50 payments vs one recorded: only one is a double', () =>
    assert.strictEqual(findDoubles([e('a', '2026-11-28', 0, 50), e('b', '2026-11-28', 0, 50)], [e('x', '2026-11-28', 0, 50)]).length, 1));
check('a "Balance set" correction is never a double', () =>
    assert.strictEqual(findDoubles([e('a', '2026-11-28', 10, 0, 'MTN MoMo · Balance set to K19.72 from the 14 Nov message')], [e('x', '2026-11-28', 10, 0)]).length, 0));
check('a "Balance set" correction is recognised', () => assert.ok(isBalanceAdjustment(e('a', '2026-11-28', 10, 0, 'Airtel Money · Balance set to K299.20 from the 27 Nov, 13:03 message'))));

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed');
