/** Running-balance chain checks. Run: npm run test:momo-chain */
import assert from 'assert';
import { planChain, chargeCap, type ChainAnchor, type ChainEntry } from '../services/momoCapture/chain';
import { messageTime } from '../services/momoCapture/parser';

let failed = 0;
const test = (name: string, fn: () => void) => { try { fn(); console.log('ok  ', name); } catch (e: any) { failed++; console.log('FAIL', name, '—', e.message); } };
const day = '2026-12-01';
const e = (at: number, delta: number): ChainEntry => ({ date: day, at, delta });
const a = (id: string, at: number, balance: number, direction: 'IN' | 'OUT' | 'NONE', amount: number): ChainAnchor => ({ id, date: day, at, balance, direction, amount });
const summary = (fixes: ReturnType<typeof planChain>) => fixes.map((f) => `${f.kind} ${f.anchorId} ${f.delta}`);

test('a payment that leaves a bit less than the sum is a transaction charge', () => {
    const f = planChain([e(1000, 1000), e(2000, -500), e(3000, -100)], [a('first', 2000, 500, 'OUT', 500), a('next', 3000, 395, 'OUT', 100)]);
    assert.deepStrictEqual(summary(f), ['CHARGE next -5']);
    assert.ok(f[0].at > 3000, 'the charge sits after its payment');
});
test('the real 3 December pair: K500 out leaves K10.80 unaccounted: a charge', () => {
    const f = planChain([e(1000, -10), e(2000, -500)], [a('airtime', 1000, 4814.66, 'OUT', 10), a('wallet', 2000, 4303.86, 'OUT', 500)]);
    assert.deepStrictEqual(summary(f).slice(1), ['CHARGE wallet -10.8']);
});
test('a big shortfall is not a charge: it is a missing transaction, shown before the message that revealed it', () => {
    const f = planChain([e(1000, -20), e(2000, -140)], [a('x', 1000, 4000, 'OUT', 20), a('y', 2000, 3683.3, 'OUT', 140)]);
    assert.deepStrictEqual(summary(f).slice(1), ['GAP y -176.7']);
    assert.ok(f[1].at < 2000);
});
test('having MORE than the sum, or a gap on money in, is never a charge', () => {
    assert.strictEqual(planChain([e(1, -10), e(100, -10)], [a('x', 1, 100, 'OUT', 10), a('y', 100, 95, 'OUT', 10)])[1].kind, 'GAP');
    assert.strictEqual(planChain([e(1, -10), e(100, 50)], [a('x', 1, 100, 'OUT', 10), a('y', 100, 147, 'IN', 50)])[1].kind, 'GAP');
});
test('before the first message the starting balance is a difference, not a charge', () => {
    const f = planChain([e(1000, -10)], [a('x', 1000, 90, 'OUT', 10)]);
    assert.strictEqual(f[0].kind, 'GAP'); assert.strictEqual(f[0].delta, 100); assert.strictEqual(f[0].first, true);
});
test('a stated fee booked beside its payment is counted, so it is not charged twice', () => {
    const f = planChain([e(1000, -10), e(2000, -100), e(2001, -2)], [a('x', 1000, 500, 'OUT', 10), a('y', 2000, 398, 'OUT', 100)]);
    assert.strictEqual(f.length, 1);
});
test('applying the plan makes every stated balance exact, and the missing message later replaces the difference', () => {
    const entries = [e(1000, -20), e(3000, -140)];
    const anchors = [a('x', 1000, 4000, 'OUT', 20), a('y', 3000, 3683.3, 'OUT', 140)];
    const run = (es: ChainEntry[]) => { const fx = planChain(es, anchors); const all = [...es, ...fx.map((f) => e(f.at, f.delta))].sort((p, q) => p.at - q.at); let r = 0; const at: Record<number, number> = {}; for (const v of all) { r = Math.round((r + v.delta) * 100) / 100; at[v.at] = r; } return { fx, at }; };
    const before = run(entries);
    assert.strictEqual(before.at[1000], 4000); assert.strictEqual(before.at[3000], 3683.3);
    const after = run([...entries, e(2000, -176.7)]);
    assert.deepStrictEqual(summary(after.fx), ['GAP x 4020']);
});
test('charge size is capped by the size of the payment', () => {
    assert.strictEqual(chargeCap(10), 5); assert.strictEqual(chargeCap(300), 18); assert.strictEqual(chargeCap(100000), 100);
});
test('the time money moved is read from the message', () => {
    assert.strictEqual(messageTime('You have withdrawn ZMW 140.00. TID: CO261127.1948.I28049.'), '2026-11-27T17:48:00.000Z');
    assert.strictEqual(messageTime('received ZMW 3.00 from X on 25-11-2026 14:51:14 under Txn ID: FLPFCKRP'), '2026-11-25T12:51:14.000Z');
    assert.strictEqual(messageTime('You have received ZMW 5 from John. Ref 12345678'), null);
});
if (failed) { console.log(`${failed} failing`); process.exit(1); }
console.log('all passed');
