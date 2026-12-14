/**
 * Business customer-success tracking: which requests count as which feature, how a statement's closing balance is read,
 * and how a business's health status is decided. No database, no network.
 *   npm run test:business-metrics
 */
import assert from 'assert';
import { FEATURE_CATALOGUE, FEATURE_LABELS, matchFeature } from '../lib/usageTracking';
import { statementClosing, balancesAgree } from '../services/reconciliationRecord.service';
import { booksAreCurrent, healthStatus, isExcludedOrg, jobsFromGroups, withRetry, type HealthInputs } from '../services/businessHealth.service';

let passed = 0;
const test = (name: string, fn: () => void) => { fn(); passed++; console.log(`  ok  ${name}`); };

const ID = '11111111-1111-1111-1111-111111111111';
const feature = (method: string, path: string, body?: any) => matchFeature({ method, path, body })?.feature ?? null;

test('requests count as the right feature', () => {
    const cases: [string, string, string][] = [
        ['POST', `/cashbook/${ID}/classify`, 'transaction_classified'],
        ['PATCH', `/cashbook/${ID}/account`, 'transaction_classified'],
        ['POST', '/cashbook/classify-bulk', 'transaction_classified'],
        ['PATCH', `/requisitions/items/${ID}/account`, 'transaction_classified'],
        ['POST', `/cashbook/external-wallets/${ID}/import-preview`, 'statement_uploaded'],
        ['POST', `/cashbook/external-wallets/${ID}/import-statement`, 'external_statement_imported'],
        ['POST', `/invoices/${ID}/remind`, 'invoice_reminder_sent'],
        ['POST', '/organizations/payment-links/invoice', 'payment_link_created'],
        ['POST', '/schedules', 'schedule_added'],
        ['POST', `/captures/${ID}/approve`, 'capture_approved'],
        ['POST', '/captures/bulk-approve', 'capture_approved'],
        ['POST', '/integrations/composio/gmail/complete', 'integration_connected'],
        ['POST', '/integrations/sage/sync', 'integration_synced'],
        ['POST', '/rewards/vouchers/use', 'reward_redeemed'],
        ['POST', '/users', 'team_member_added'],
        ['POST', '/payroll/runs', 'payroll_run_created'],
        ['GET', '/reports/profit-loss', 'report_viewed'],
    ];
    for (const [m, p, want] of cases) assert.strictEqual(feature(m, p), want, `${m} ${p}`);
});

test('reading data is not feature use, and only an approval counts as approving', () => {
    assert.strictEqual(feature('GET', '/cashbook'), null);
    assert.strictEqual(feature('GET', '/schedules'), null);
    assert.strictEqual(feature('PATCH', `/requisitions/${ID}/status`, { status: 'REJECTED' }), null);
    assert.strictEqual(feature('PATCH', `/requisitions/${ID}/status`, { status: 'AUTHORISED' }), 'expense_approved');
});

test('every tracked feature has a plain name and appears once', () => {
    for (const f of FEATURE_CATALOGUE) assert.ok(FEATURE_LABELS[f.feature], `no label for ${f.feature}`);
    assert.strictEqual(new Set(FEATURE_CATALOGUE.map((f) => f.feature)).size, FEATURE_CATALOGUE.length);
    for (const key of Object.keys(FEATURE_LABELS)) assert.ok(FEATURE_CATALOGUE.some((f) => f.feature === key), `label without a rule: ${key}`);
});

const row = (date: string, balance: number) => ({ row: { date, balance } });

test('closing balance, oldest first and newest first', () => {
    assert.deepStrictEqual(statementClosing([row('2026-11-01', 100), row('2026-11-30', 250), row('2026-11-30', 300)]), { date: '2026-11-30', balance: 300 });
    assert.deepStrictEqual(statementClosing([row('2026-11-30', 300), row('2026-11-30', 250), row('2026-11-01', 100)]), { date: '2026-11-30', balance: 300 });
    assert.strictEqual(statementClosing([row('2026-11-01', 0), row('2026-11-02', 0)]), null);
    assert.strictEqual(statementClosing([]), null);
    assert.ok(balancesAgree(10.001, 10));
    assert.ok(!balancesAgree(10.5, 10));
});

const base: HealthInputs = { ageDays: 60, daysSinceAction: 1, daysSinceRecord: 1, activeWeeks: 4, classifiedPct: 95, jobsUsed: 3 };

test('health status', () => {
    assert.strictEqual(healthStatus(base), 'healthy');
    assert.strictEqual(healthStatus({ ...base, ageDays: 3, daysSinceAction: null }), 'new');
    assert.strictEqual(healthStatus({ ...base, daysSinceAction: 14 }), 'at_risk');
    assert.strictEqual(healthStatus({ ...base, classifiedPct: 59 }), 'at_risk');
    assert.strictEqual(healthStatus({ ...base, daysSinceAction: 30 }), 'dormant');
    assert.strictEqual(healthStatus({ ...base, daysSinceAction: null }), 'dormant');
    assert.strictEqual(healthStatus({ ...base, jobsUsed: 1 }), 'building');
    // PostHog unreadable: judged on the books alone, never "healthy" on missing evidence.
    assert.strictEqual(healthStatus({ ...base, daysSinceAction: null, activeWeeks: null, jobsUsed: null }), 'building');
});

test('books are current only with recent records and 90% classified', () => {
    assert.ok(booksAreCurrent(base));
    assert.ok(!booksAreCurrent({ ...base, daysSinceRecord: 8 }));
    assert.ok(!booksAreCurrent({ ...base, classifiedPct: null }));
});

test('jobs and excluded workspaces', () => {
    assert.deepStrictEqual(jobsFromGroups(['invoicing', 'money_in', 'classification']), ['get_paid', 'record']);
    assert.ok(isExcludedOrg({ id: 'a', name: 'Demo Shop' }, ''));
    assert.ok(isExcludedOrg({ id: 'a', name: "App Review's Workspace" }, ''));
    assert.ok(isExcludedOrg({ id: 'a', name: 'Real Ltd' }, 'b, a'));
    assert.ok(!isExcludedOrg({ id: 'a', name: 'Contest Traders' }, ''));
});

(async () => {
    let calls = 0;
    assert.strictEqual(await withRetry(async () => { if (++calls < 3) throw new Error('busy'); return 'ok'; }, [0, 0]), 'ok');
    assert.strictEqual(calls, 3);
    calls = 0;
    await assert.rejects(withRetry(async () => { calls++; throw new Error('down'); }, [0, 0]), /down/);
    assert.strictEqual(calls, 3);
    passed++;
    console.log('  ok  a failed read is tried again, then given up on');
    console.log(`\n${passed} passed`);
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
