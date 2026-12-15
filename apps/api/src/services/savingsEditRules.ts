/**
 * Pure rules for editing a wishlist item, savings goal or group (npm run test:savings-edit). No I/O.
 * Only the fields sent are changed; an empty value clears an optional one.
 */
export type SavingsKind = 'WISHLIST' | 'GOAL' | 'GROUP';

export interface SavingsEditInput {
    name?: unknown; targetAmount?: unknown; imageUrl?: unknown;
    description?: unknown; targetDate?: unknown; frequency?: unknown; productUrl?: unknown;
}

export interface CurrentSavings { kind: SavingsKind; target_date?: string | null }

const blank = (v: unknown) => v === null || v === '';
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** The columns to write, or `error`: what to tell the person. */
export function savingsPatch(goal: CurrentSavings, input: SavingsEditInput, today: string): { patch: Record<string, unknown> } | { error: string } {
    const patch: Record<string, unknown> = {};

    if (input.name !== undefined) {
        const name = text(input.name, 60);
        if (name.length < 2) return { error: 'Give it a name' };
        patch.name = name;
    }
    if (input.targetAmount !== undefined) {
        if (blank(input.targetAmount)) {
            if (goal.kind !== 'GOAL') return { error: 'Enter how much you need' };
            patch.target_amount = null;
        } else {
            const target = Math.round(Number(input.targetAmount) * 100) / 100;
            if (!Number.isFinite(target) || target <= 0) return { error: 'The target must be more than zero' };
            patch.target_amount = target;
        }
    }
    // A group has a name, a target, a date and how often to add; no description.
    if (goal.kind !== 'GROUP' && input.description !== undefined) patch.description = text(input.description, 500) || null;

    if (input.targetDate !== undefined) {
        const date = blank(input.targetDate) ? null : String(input.targetDate);
        // A date that has since passed may stay as it is; a new one must be ahead.
        if (date !== (goal.target_date ?? null)) {
            if (date !== null) {
                if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return { error: 'Enter a valid goal date' };
                if (date <= today) return { error: 'The goal date must be in the future' };
            }
            patch.target_date = date;
        }
    }
    if (input.frequency !== undefined) {
        if (!blank(input.frequency) && !['DAILY', 'WEEKLY', 'MONTHLY'].includes(String(input.frequency))) return { error: 'Choose daily, weekly or monthly' };
        patch.frequency = blank(input.frequency) ? null : input.frequency;
    }
    if (goal.kind !== 'WISHLIST') return { patch };

    if (input.imageUrl !== undefined) {
        patch.image_url = typeof input.imageUrl === 'string' && /^https:\/\//.test(input.imageUrl) ? input.imageUrl.slice(0, 500) : null;
    }
    if (input.productUrl !== undefined) {
        let url = typeof input.productUrl === 'string' ? input.productUrl.trim() : '';
        if (url) {
            if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
            try { const u = new URL(url); if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) throw new Error('bad'); }
            catch { return { error: 'Enter a valid product link' }; }
        }
        patch.product_url = url ? url.slice(0, 500) : null;
    }
    return { patch };
}
