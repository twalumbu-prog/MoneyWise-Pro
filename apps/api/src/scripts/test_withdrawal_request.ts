import assert from 'assert';
import { pickArrival, readAmount, registeredBank, requestRows, rowsTable, type Arrival } from '../utils/withdrawalRequest';
import { redeemUnits } from '../utils/redeemUnits';

assert.equal((readAmount({ amount: '250.555' }, 1000) as any).amount, 250.56);
assert.equal((readAmount({ everything: true, amount: 5 }, 1000.004) as any).amount, 1000);
for (const bad of [{ amount: 0 }, { amount: 1001 }, { amount: 'x' }, {}]) assert.ok('error' in readAmount(bad, 1000), JSON.stringify(bad));

const bank = registeredBank({ bank_name: 'Zanaco', bank_account_number: '0100', bank_account_name: 'T Zulu' });
assert.equal(bank.accountNumber, '0100');
assert.deepEqual(registeredBank({ bank_name: 'Zanaco' }), {});
const row = (p: any) => rowsTable(requestRows({ investorName: '<b>x</b>', email: 'a@b.c', accountNumber: '71', fund: 'F', amount: 1500, everything: true, payout: p }));
assert.ok(!row(bank).includes('<b>x</b>') && row(bank).includes('Everything in the fund (about K1,500.00 today)') && row(bank).includes('0100'));
assert.ok(row({}).includes('The bank account registered on this account'));

const w = { amount: 500, askedOn: '2026-01-10', company: 'Longhorn Investment Associates', rejected: [] as string[] };
const a = (ref: string, date: string, amount: number, text = 'transfer', via: Arrival['via'] = 'TRANSACTION'): Arrival => ({ ref, via, date, amount, text, account: 'Zanaco' });
assert.equal(pickArrival(w, [a('early', '2026-01-09', 500)]), null);
assert.equal(pickArrival(w, [a('late', '2026-05-01', 500)]), null);
assert.equal(pickArrival(w, [a('n', '2026-01-12', 475, 'LONGHORN ASSOC PAYMENT')])?.ref, 'n');
assert.equal(pickArrival(w, [a('salary', '2026-01-12', 475)]), null);
assert.equal(pickArrival(w, [a('e', '2026-01-12', 500)])?.ref, 'e');
assert.equal(pickArrival(w, [a('e1', '2026-01-12', 500), a('e2', '2026-01-20', 500)]), null, 'two equal arrivals: ask, don’t guess');
assert.equal(pickArrival(w, [a('line', '2026-01-12', 500, '', 'STATEMENT'), a('tx', '2026-01-12', 500)])?.ref, 'tx');
assert.equal(pickArrival({ ...w, rejected: ['e'] }, [a('e', '2026-01-12', 500)]), null);

const pos: any = { fundId: 'f', targetId: 't', units: 300, invested: 600, latestNav: 3, value: 900, purchases: [{ date: '2026-01-01', amount: 200, units: 100 }, { date: '2026-02-01', amount: 400, units: 200 }] };
const out = redeemUnits([pos], [{ fundId: 'f', units: 150 }]);
assert.equal(out.positions[0].units, 150); assert.equal(out.positions[0].invested, 300); assert.equal(out.positions[0].value, 450);
assert.equal(out.removed.get('t'), 300); assert.equal(out.positions[0].purchases!.length, 1);
assert.equal(redeemUnits([pos], [{ fundId: 'f', units: 300 }]).positions.length, 0);
console.log('withdrawal tests passed');
