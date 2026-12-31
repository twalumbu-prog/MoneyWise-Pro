/** Takes confirmed withdrawals off what someone holds, oldest deposit first. */
import type { Position } from '../services/fundPrices.service';

const r2 = (n: number) => Math.round(n * 100) / 100;

export function redeemUnits(positions: Position[], redeemed: { fundId: string; units: number }[]) {
    const removed = new Map<string, number>();
    const left: Position[] = [];
    for (const p of positions) {
        let take = redeemed.filter((r) => r.fundId === p.fundId).reduce((s, r) => s + r.units, 0);
        if (!(take > 0)) { left.push(p); continue; }
        const purchases = [...(p.purchases ?? [])].sort((a, b) => a.date.localeCompare(b.date)).map((b) => {
            const units = Math.min(take, b.units);
            take -= units;
            const cost = b.units ? r2(b.amount * (units / b.units)) : 0;
            return { ...b, units: b.units - units, amount: r2(b.amount - cost), takenOut: cost };
        });
        const units = purchases.reduce((s, b) => s + b.units, 0);
        const invested = r2(purchases.reduce((s, b) => s + b.amount, 0));
        removed.set(p.targetId, r2((removed.get(p.targetId) ?? 0) + p.invested - invested));
        // Less than a ngwee left means it was all taken out.
        if (units * p.latestNav < 0.01) continue;
        const value = r2(units * p.latestNav), gain = r2(value - invested);
        left.push({ ...p, units, invested, value, gain, gainPct: invested > 0 ? r2((gain / invested) * 100) : 0, averagePrice: units ? invested / units : 0, purchases: purchases.filter((b) => b.units * p.latestNav >= 0.01) });
    }
    return { positions: left, removed };
}
