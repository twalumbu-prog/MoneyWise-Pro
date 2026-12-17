/**
 * Where a payout stands, for the "Funds Disbursed" card in a requisition's chat (web and mobile).
 *
 * The card's "Status:" line is written when the payout is sent and never rewritten. The chat fetches new messages more often than the
 * requisition itself, so a fresh card can sit beside a requisition that still reads AUTHORISED. That is stale data, not a failure:
 * a payout has only failed once the server says so with a TRANSFER_FAILED message.
 */
export type PayoutState = 'waiting' | 'failed' | 'success';

type ChatMessage = { content?: string | null; created_at?: string | null; metadata?: any };

/** Statuses a requisition has before (or while) its payout is confirmed. */
const NOT_CONFIRMED = ['', 'DRAFT', 'PENDING', 'PENDING_APPROVAL', 'SUBMITTED', 'AUTHORISED', 'DISBURSING', 'PROCESSING'];

export const isPayoutCard = (m: ChatMessage): boolean => !!m.content?.startsWith('Funds Disbursed:');

export function payoutStateFor(card: ChatMessage, messages: ChatMessage[], requisitionStatus?: string | null): PayoutState {
    const sentAs = card.content?.split('\n').find(l => l.startsWith('Status:'))?.split(':')[1]?.trim();
    if (sentAs !== 'PROCESSING') return 'success';
    const sentAt = Date.parse(card.created_at || '');
    const failed = messages.some(m => m.metadata?.stage === 'TRANSFER_FAILED' && Date.parse(m.created_at || '') >= sentAt);
    if (failed) return 'failed';
    return NOT_CONFIRMED.includes(String(requisitionStatus || '')) ? 'waiting' : 'success';
}

/** The latest payout in the thread, or null when nothing has been paid out. */
export function latestPayoutState(messages: ChatMessage[], requisitionStatus?: string | null): PayoutState | null {
    const card = [...messages].reverse().find(isPayoutCard);
    return card ? payoutStateFor(card, messages, requisitionStatus) : null;
}

/** "How did you spend it?" is only asked once the money has really gone. */
export function waitsForPayout(m: ChatMessage, latest: PayoutState | null): boolean {
    return m.metadata?.stage === 'EXPENSE_TRACKING' && (latest === 'waiting' || latest === 'failed');
}
