import assert from 'assert';
import { settledTxnIds } from '../services/syncBooked.service';

const txns = [
    { txnId: 't1', ref: '' },        // booked under the bank id
    { txnId: 't2', ref: 'DEP-2' },   // booked under the merchant reference
    { txnId: 't3', ref: 'DEP-3' },   // pending intent: must be finalized
    { txnId: 't4', ref: 'DEP-4' },   // unknown: new money
    { txnId: 't5', ref: '' },        // paired with an on-us transfer
    { txnId: 't6', ref: 'DEP-6' },   // booked, but a stale pending twin needs removing
];
const rows = [
    { external_reference: 't1', status: 'COMPLETED' },
    { external_reference: 'DEP-2', status: 'ACCOUNTED' },
    { external_reference: 'DEP-3', status: 'PENDING' },
    { external_reference: 't6', status: 'COMPLETED' },
    { external_reference: 'DEP-6', status: 'PENDING' },
    { external_reference: null, status: 'COMPLETED' },
];
assert.deepStrictEqual([...settledTxnIds(txns, rows, new Set(['t5']))].sort(), ['t1', 't2', 't5']);
assert.strictEqual(settledTxnIds(txns, [], new Set()).size, 0);
console.log('sync booked-check: all passed');
