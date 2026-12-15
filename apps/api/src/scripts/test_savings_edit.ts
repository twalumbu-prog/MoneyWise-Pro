/** npm run test:savings-edit — the pure rules for editing savings. No database. */
import assert from 'node:assert/strict';
import { savingsPatch } from '../services/savingsEditRules';

const today = '2026-12-05';
const ok = (r: ReturnType<typeof savingsPatch>) => { assert.ok('patch' in r, JSON.stringify(r)); return r.patch; };
const bad = (r: ReturnType<typeof savingsPatch>) => assert.ok('error' in r, JSON.stringify(r));

// Only what is sent changes.
assert.deepEqual(ok(savingsPatch({ kind: 'GOAL' }, { name: '  School   fees ' }, today)), { name: 'School fees' });
assert.deepEqual(ok(savingsPatch({ kind: 'GOAL' }, {}, today)), {});
bad(savingsPatch({ kind: 'GOAL' }, { name: 'a' }, today));

// A target can be removed from a goal only.
assert.deepEqual(ok(savingsPatch({ kind: 'GOAL' }, { targetAmount: null }, today)), { target_amount: null });
bad(savingsPatch({ kind: 'WISHLIST' }, { targetAmount: '' }, today));
bad(savingsPatch({ kind: 'GROUP' }, { targetAmount: null }, today));
bad(savingsPatch({ kind: 'GOAL' }, { targetAmount: -5 }, today));
assert.deepEqual(ok(savingsPatch({ kind: 'GROUP' }, { targetAmount: '1500.555' }, today)), { target_amount: 1500.56 });

// A group ignores the description and product link, but keeps a date and how often to add.
assert.deepEqual(ok(savingsPatch({ kind: 'GROUP' }, { description: 'x', frequency: 'DAILY', productUrl: 'a.com' }, today)), { frequency: 'DAILY' });

// A passed date may be kept, but not newly chosen.
assert.deepEqual(ok(savingsPatch({ kind: 'GOAL', target_date: '2026-01-01' }, { targetDate: '2026-01-01' }, today)), {});
bad(savingsPatch({ kind: 'GOAL' }, { targetDate: '2026-01-01' }, today));
assert.deepEqual(ok(savingsPatch({ kind: 'GOAL', target_date: '2027-01-01' }, { targetDate: null }, today)), { target_date: null });

// Optional details clear; a goal has no picture or product link.
assert.deepEqual(ok(savingsPatch({ kind: 'GOAL' }, { description: '', frequency: null, imageUrl: 'https://x.test/a.jpg' }, today)), { description: null, frequency: null });
assert.deepEqual(ok(savingsPatch({ kind: 'WISHLIST' }, { imageUrl: null, productUrl: 'shop.test/item' }, today)), { image_url: null, product_url: 'https://shop.test/item' });
bad(savingsPatch({ kind: 'WISHLIST' }, { productUrl: 'nonsense' }, today));
bad(savingsPatch({ kind: 'GOAL' }, { frequency: 'YEARLY' }, today));

console.log('savings edit rules: all passed');
