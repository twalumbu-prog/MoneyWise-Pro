import assert from 'node:assert';
import { billAccount } from '../utils/billCategory';

const chart = (...names: string[]) => names.map((name, i) => ({ id: String(i), name }));
const pick = (kind: string | null, ...names: string[]) => billAccount(kind, chart(...names))?.name ?? null;

// A new personal account's own list: everything lands in Utilities, TV in entertainment.
const personal = ['🏠 Rent & Housing', '🛒 Groceries & Household', '💡 Utilities', '🚌 Transport & Fuel', '🍽️ Dining & Entertainment'];
assert.equal(pick('airtime', ...personal), '💡 Utilities');
assert.equal(pick('data', ...personal), '💡 Utilities');
assert.equal(pick('electricity', ...personal), '💡 Utilities');
assert.equal(pick('water', ...personal), '💡 Utilities');
assert.equal(pick('tv', ...personal), '🍽️ Dining & Entertainment');

// Something more exact wins, wherever it is in the list.
assert.equal(pick('airtime', 'Utilities', 'Internet & Airtime'), 'Internet & Airtime');
assert.equal(pick('data', 'Utilities', 'Airtime', 'Data Bundles'), 'Data Bundles');
assert.equal(pick('electricity', 'Utilities', 'ZESCO'), 'ZESCO');
assert.equal(pick('tv', 'Entertainment', 'Subscriptions'), 'Subscriptions');

// Nothing fits, or an unknown kind: left for the person.
assert.equal(pick('water', 'Rent', 'Food'), null);
assert.equal(pick('loan', ...personal), null);
assert.equal(pick(null, ...personal), null);
assert.equal(pick('AIRTIME', 'Airtime'), 'Airtime');
console.log('bill category tests passed');
