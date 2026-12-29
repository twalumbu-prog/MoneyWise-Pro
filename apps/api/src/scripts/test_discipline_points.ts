/** Discipline points: what actions earn, and the reward for beating a plan. npm run test:discipline-points */
import assert from 'node:assert/strict';
import { ACTION_POINTS, DAY_LIMIT, dayTotal, earnedBy, tallyPoints } from '../services/disciplinePoints';
import { dayXp } from '../services/leagues';
import { scoreBonus, scoreGrow, BONUS_MAX } from '../services/disciplineRules';
import { recordsFrom } from '../services/records.service';

let passed = 0;
const test = (name: string, fn: () => void) => { fn(); passed++; console.log('PASS ', name); };

test('the first categorised transaction is worth what a day used to start at', () => {
    assert.equal(tallyPoints({ CONFIRM: 1 }), 13);
    assert.equal(tallyPoints({ CONFIRM: 1 }), dayXp(1));
});
test('repeats count half, then nothing', () => {
    assert.deepEqual([1, 2, 3, 4, 5, 50].map((n) => tallyPoints({ CONFIRM: n })), [13, 17, 21, 25, 25, 25]);
});
test('several kinds beat repeating one, and a day has a limit', () => {
    assert.ok(tallyPoints({ CONFIRM: 1, LOG: 1, CHECKIN: 1 }) > tallyPoints({ CONFIRM: 4 }));
    assert.equal(tallyPoints({ BUDGET: 9, SAVE: 9, PLAN: 9 }), DAY_LIMIT);
    assert.equal(tallyPoints({}), 0);
    assert.equal(tallyPoints({ NONSENSE: 5 }), 0);
});
test('more is never worth less', () => {
    for (const a of Object.keys(ACTION_POINTS)) for (const b of Object.keys(ACTION_POINTS)) for (let n = 0; n < 6; n++) {
        const t = { [a]: 2, [b]: n };
        assert.ok(tallyPoints({ ...t, [b]: n + 1 }) >= tallyPoints(t));
    }
});
test('what each action earned adds up to the day, also when two land together', () => {
    const order = ['CONFIRM', 'CONFIRM', 'LOG', 'BUDGET', 'CONFIRM'];
    const tally: Record<string, number> = {};
    let sum = 0;
    for (const k of order) { tally[k] = (tally[k] ?? 0) + 1; sum += earnedBy({ ...tally }, k, 0).earned; } // stored figure never caught up
    assert.equal(sum, tallyPoints(tally));
});
test('a day that began under the old rules never drops', () => {
    assert.deepEqual(earnedBy({ CONFIRM: 1 }, 'CONFIRM', 28), { today: 28, earned: 0 });
    assert.deepEqual(earnedBy({ CONFIRM: 1, BUDGET: 1 }, 'BUDGET', 28), { today: 33, earned: 5 });
});
test('old days keep their old worth; linked sign-ins share one limit', () => {
    assert.equal(dayTotal([{ actions: 3 }]), dayXp(3));
    assert.equal(dayTotal([{ actions: 2 }, { actions: 1 }]), dayXp(3));
    assert.equal(dayTotal([{ actions: 9, points: 35 }, { actions: 2, points: 13 }]), DAY_LIMIT);
    assert.equal(dayTotal([]), 0);
    assert.equal(dayTotal([{ actions: 1, kinds: [] }]), 5);
    assert.deepEqual(earnedBy({ LOG: 1 }, 'LOG', 5), { today: 13, earned: 8 });
    assert.equal(dayTotal([{ actions: 1, kinds: [] }, { actions: 1, points: 13, kinds: ['LOG'] }]), 13);
});
test('the best week adds days up the same way', () => {
    const r = recordsFrom([{ day: '2026-12-28', actions: 5, points: 25 }, { day: '2026-12-29', actions: 1 }], [], 0);
    assert.equal(r.bestWeek?.xp, 25 + dayXp(1));
    assert.equal(r.bestDay?.actions, 5);
});

const target = (amount: number) => ({ amount, frequency: 'MONTHLY' as const });
const plan = { startMonth: '2026-01', goalMonth: '2027-12', goalAmount: null, income: target(10_000), expense: target(6_000), savings: target(2_000), investment: target(1_000), createdAt: '2026-01-02T08:00:00Z' };
const MONTH = '2026-12';
const actual = (income: number, expense: number, savings: number, investment: number) => ({ income, expense, savings, investment });
const onPlan = actual(10_000, 6_000, 2_000, 1_000);

test('exactly on plan earns the whole Grow part and no extra', () => {
    assert.equal(scoreGrow(plan, onPlan, MONTH, true).xp, 500);
    assert.equal(scoreBonus(plan, onPlan, MONTH, true).xp, 0);
});
test('the further off target, the less it earns', () => {
    const at = (saved: number) => scoreGrow(plan, { ...onPlan, savings: saved }, MONTH, true).xp;
    assert.ok(at(2_000) > at(1_500) && at(1_500) > at(500) && at(500) > at(0));
    const spent = (n: number) => scoreGrow(plan, { ...onPlan, expense: n }, MONTH, true).xp;
    assert.ok(spent(6_000) > spent(6_300) && spent(6_300) > spent(7_000));
});
test('slightly better than planned earns more, and then it stops', () => {
    const inc = (n: number) => scoreBonus(plan, { ...onPlan, income: n }, MONTH, true).xp;
    assert.deepEqual([inc(10_000), inc(10_500), inc(11_000), inc(90_000)], [0, 5, 10, 10]);
    assert.equal(scoreBonus(plan, actual(20_000, 5_000, 5_000, 5_000), MONTH, true).xp, BONUS_MAX);
});
test('spending under target counts only when the month is over, and not when the target was loose', () => {
    const under = { ...onPlan, expense: 5_400 };
    assert.equal(scoreBonus(plan, under, MONTH, true).xp, 10);
    assert.equal(scoreBonus(plan, under, MONTH, false).xp, 0);
    assert.equal(scoreBonus(plan, { ...onPlan, expense: 1_000 }, MONTH, true).xp, 0);
});
test('ten times the money on ten times the plan scores the same', () => {
    const big = { ...plan, income: target(100_000), expense: target(60_000), savings: target(20_000), investment: target(10_000) };
    const a = scoreBonus(plan, actual(10_700, 5_800, 2_200, 1_000), MONTH, true), b = scoreBonus(big, actual(107_000, 58_000, 22_000, 10_000), MONTH, true);
    assert.equal(a.xp, b.xp);
});
test('no plan, no extra; a plan set late counts half', () => {
    assert.equal(scoreBonus(null, onPlan, MONTH, true).xp, 0);
    assert.equal(scoreBonus({ ...plan, createdAt: '2026-12-20T08:00:00Z' }, { ...onPlan, income: 11_000 }, MONTH, true).xp, 5);
});
console.log(`\n${passed} passed`);
