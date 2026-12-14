/** Business onboarding: Classify with AI and the first look. npm run test:onboarding-look */
import assert from 'node:assert/strict';
import { resolveItems, tidyItems, MAX_ITEMS, type PreviewItem } from '../services/businessOnboarding/classifyPreviewCore';
import { needsLook, RUNNING_FOR_MS } from '../services/businessOnboarding/lookRules';

const chart = [
    { id: 'sales', name: 'Sales', code: 'I1', type: 'INCOME' },
    { id: 'rent', name: 'Rent', code: 'E1', type: 'EXPENSE' },
    { id: 'owner', name: 'Owner capital', code: 'Q1', type: 'EQUITY' },
];
const item = (id: string, direction: PreviewItem['direction'] = 'in'): PreviewItem => ({ id, description: `payment ${id}`, amount: 100, direction });
let passed = 0;
const test = (name: string, fn: () => Promise<void> | void) => Promise.resolve(fn()).then(() => { passed++; console.log('PASS ', name); });

(async () => {
    await test('all three payments come back classified', async () => {
        const r = await resolveItems([item('a'), item('b'), item('c')], chart, async () => ({ account_code: 'I1', confidence: 0.9 }));
        assert.deepEqual(r.map((x) => x.accountId), ['sales', 'sales', 'sales']);
    });
    await test('results keep the order of the items', async () => {
        const r = await resolveItems([item('a'), item('b'), item('c')], chart, async (_p, it) => {
            await new Promise((ok) => setTimeout(ok, it.id === 'a' ? 20 : 1));
            return { account_code: it.id === 'a' ? 'E1' : 'I1' };
        });
        assert.deepEqual(r.map((x) => x.id), ['a', 'b', 'c']);
        assert.equal(r[0].accountId, 'rent');
    });
    await test('never more than two classifier calls at once', async () => {
        let live = 0, peak = 0;
        await resolveItems(['a', 'b', 'c', 'd', 'e'].map((i) => item(i)), chart, async () => {
            live++; peak = Math.max(peak, live);
            await new Promise((ok) => setTimeout(ok, 5)); live--;
            return { account_code: 'I1' };
        });
        assert.ok(peak <= 2, `peak was ${peak}`);
    });
    await test('an empty or failed first answer is retried once', async () => {
        const calls = new Map<string, number>();
        const r = await resolveItems([item('a'), item('b')], chart, async (_p, it) => {
            const n = (calls.get(it.id) ?? 0) + 1; calls.set(it.id, n);
            if (n === 1) { if (it.id === 'a') throw new Error('rate limited'); return { account_code: null }; }
            return { account_code: 'I1' };
        });
        assert.deepEqual(r.map((x) => x.accountId), ['sales', 'sales']);
        assert.equal(calls.get('a'), 2);
    });
    await test('the retry searches the whole chart when the money side held nothing suitable', async () => {
        const incomeOnlyEquity = [{ id: 'owner', name: 'Owner capital', code: 'Q1', type: 'EQUITY' }, { id: 'rent', name: 'Rent', code: 'E1', type: 'EXPENSE' }];
        const pools: number[] = [];
        const r = await resolveItems([item('a', 'in')], incomeOnlyEquity, async (pool) => { pools.push(pool.length); return pool.length === 2 ? { account_code: 'E1' } : { account_code: null }; });
        assert.deepEqual(pools, [1, 2]);
        assert.equal(r[0].accountId, 'rent');
    });
    await test('an item that cannot be decided says why instead of staying blank', async () => {
        const failed = await resolveItems([item('a')], chart, async () => { throw new Error('timeout'); });
        assert.equal(failed[0].accountId, null);
        assert.match(failed[0].reasoning ?? '', /did not answer/);
        const unknown = await resolveItems([item('a')], chart, async () => ({ account_code: 'ZZZ' }));
        assert.match(unknown[0].reasoning ?? '', /not in this chart/);
        const unsure = await resolveItems([item('a')], chart, async () => ({ account_code: null }));
        assert.match(unsure[0].reasoning ?? '', /no confident match/);
    });
    await test('one failing item does not stop the others', async () => {
        const r = await resolveItems([item('a'), item('b'), item('c')], chart, async (_p, it) => { if (it.id === 'b') throw new Error('boom'); return { account_code: 'I1' }; });
        assert.deepEqual(r.map((x) => !!x.accountId), [true, false, true]);
    });
    await test('items are tidied: capped, blank descriptions dropped, direction checked', () => {
        const raw = Array.from({ length: 30 }, (_, i) => ({ id: `x${i}`, description: 'a payment', amount: '5', direction: 'sideways' }));
        const t = tidyItems(raw);
        assert.equal(t.length, MAX_ITEMS);
        assert.equal(t[0].direction, null);
        assert.equal(tidyItems([{ id: '1', description: '   ' }, { description: 'no id' }]).length, 0);
        assert.deepEqual(tidyItems('nope'), []);
    });

    const now = Date.parse('2026-12-09T10:00:00Z');
    const ago = (ms: number) => new Date(now - ms).toISOString();
    await test('first look: a new connection is looked at, a finished one is not', () => {
        assert.equal(needsLook(undefined, now), true);
        assert.equal(needsLook({ state: 'done', at: ago(1000) }, now), false);
    });
    await test('first look: a look still running is left alone until it is assumed dead', () => {
        assert.equal(needsLook({ state: 'running', at: ago(RUNNING_FOR_MS - 1000) }, now), false);
        assert.equal(needsLook({ state: 'running', at: ago(RUNNING_FOR_MS + 1000) }, now), true);
    });
    await test('first look: Try again redoes only looks that ended in an error', () => {
        assert.equal(needsLook({ state: 'done', at: ago(1000), error: 'token expired' }, now, false), false);
        assert.equal(needsLook({ state: 'done', at: ago(1000), error: 'token expired' }, now, true), true);
        assert.equal(needsLook({ state: 'done', at: ago(1000) }, now, true), false);
    });
    console.log(`\n${passed} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
