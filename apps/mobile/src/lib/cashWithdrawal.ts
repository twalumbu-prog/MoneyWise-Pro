/**
 * Cash taken out at an agent or ATM. It is not spending: the money moved from the mobile money (or bank) account into the
 * person's Cash account. When they confirm it they also say what the cash was used for, and each of those is booked as a
 * cash expense through the ordinary manual entry, so cash spending is tracked like everything else.
 */
import { cashbookService, momoCaptureService } from 'core';
import type { MomoCapture } from 'core';
import type { CashUse, MomoReviewChoice } from '../components/momo/MomoReviewForm';

// The server marks captured messages (is_withdrawal). A booked entry has only its description, which the server writes
// as "… · Cash withdrawal from …" for these.
const WITHDRAWAL_WORDS = /\b(withdr[ae]wn?|withdrawal|cash[- ]?out)\b/i;

export function isCashWithdrawal(c: Pick<MomoCapture, 'direction' | 'raw_text'> & { is_withdrawal?: boolean }): boolean {
    if (c.direction !== 'OUT') return false;
    return typeof c.is_withdrawal === 'boolean' ? c.is_withdrawal : WITHDRAWAL_WORDS.test(c.raw_text || '');
}

type WalletRow = { id: string; name: string; provider_type?: string | null };

async function externalWallets(): Promise<WalletRow[]> {
    const r: any = await cashbookService.getExternalWallets();
    return Array.isArray(r) ? r : (r?.data ?? []);
}

const pickCash = (ws: WalletRow[]) =>
    ws.find((w) => /^cash$/i.test(String(w.name).trim()))
    ?? ws.find((w) => /\bcash\b/i.test(String(w.name)) && w.provider_type !== 'BANK');

/** The person's Cash account, set up the first time it is needed (the same "Cash" the server uses for cash entries). */
export async function cashWalletId(): Promise<string> {
    const found = pickCash(await externalWallets());
    if (found) return String(found.id);
    const made: any = await cashbookService.createExternalWallet({ name: 'Cash', providerType: 'CUSTOM' });
    const id = made?.id ?? made?.data?.id;
    if (id) return String(id);
    const again = pickCash(await externalWallets()); // made at the same moment by another booking
    if (again) return String(again.id);
    throw new Error(made?.error || 'Could not set up your Cash account');
}

/** The day the money moved, in Zambian time (UTC+2), as the entry date. */
const lusakaDay = (iso: string) => new Date(new Date(iso).getTime() + 2 * 3600_000).toISOString().slice(0, 10);

/**
 * Books what the cash was used for: one cash expense per line, dated the day of the withdrawal. Each line carries an id
 * made from the withdrawal's, so a retry books it once. What is left over simply stays in Cash.
 */
export async function bookCashUses(sourceId: string, uses: CashUse[] | undefined, occurredAt: string, cashId?: string): Promise<void> {
    // A line with no category (the person has none yet) is categorised by the server from its note, as a manual entry is.
    const lines = (uses ?? []).filter((u) => u.amount > 0);
    if (!lines.length) return;
    const walletId = cashId ?? await cashWalletId();
    const date = lusakaDay(occurredAt);
    for (const [i, u] of lines.entries()) {
        const note = (u.note ?? '').trim();
        const r: any = await cashbookService.recordManualEntry({
            direction: 'OUT', amount: Math.round(u.amount * 100) / 100, date, externalWalletId: walletId, accountId: u.accountId ?? undefined,
            description: note.length >= 2 ? note : `Cash spent: ${u.label ?? 'from a withdrawal'}`,
            clientId: `${sourceId}-cash-${i}`.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64),
        });
        if (!r?.entryId) throw new Error(r?.error || 'The withdrawal was saved, but what the cash was for was not. Add it as a cash expense.');
    }
}

/**
 * Books a captured message with the choice made in the review. A cash withdrawal goes to the Cash account as a transfer,
 * then what the cash was used for is booked from Cash.
 */
export async function bookCapture(c: Pick<MomoCapture, 'id' | 'occurred_at'>, choice: MomoReviewChoice): Promise<void> {
    const cashId = choice.cashWithdrawal ? await cashWalletId() : undefined;
    await momoCaptureService.post(c.id, {
        accountId: choice.accountId ?? undefined, description: choice.description ?? undefined, walletId: choice.walletId ?? undefined,
        kind: choice.kind ?? undefined, counterpartyName: choice.counterpartyName ?? undefined,
        transferWalletId: cashId ?? choice.transferWalletId ?? undefined, ...(choice.passThrough ? { passThrough: true } : {}),
    });
    if (cashId) await bookCashUses(c.id, choice.cashUses, c.occurred_at, cashId);
}

/** The same for a transaction already booked with no category: mark it as moved to Cash, then book the uses. */
export async function bookEntryAsCash(entryId: string, occurredAt: string, choice: MomoReviewChoice): Promise<void> {
    const cashId = await cashWalletId();
    await cashbookService.markTransfer(entryId, cashId);
    await bookCashUses(entryId, choice.cashUses, occurredAt, cashId);
}
