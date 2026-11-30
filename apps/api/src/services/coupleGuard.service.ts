import { supabase } from '../lib/supabase';

/**
 * The part of partner approvals that the money paths need (savings withdrawals, leaving a Couple): is this goal protected, and
 * does the caller hold an approval from their partner for exactly this action. Kept free of other service imports so savings and
 * couple can both use it without a cycle.
 */
export const APPROVAL_MINUTES = 15;
const WINDOW_MS = APPROVAL_MINUTES * 60_000;

export interface Guard { coupleId: string; ownerId: string; partnerId: string }

/** The guard on a savings goal, if there is a live one: an active connection with its other person still in it. */
export async function protectionFor(goalId: string): Promise<Guard | null> {
    const { data: p } = await supabase.from('couple_protections').select('couple_id, user_id').eq('goal_id', goalId).maybeSingle();
    if (!p) return null;
    const { data: couple } = await supabase.from('couples').select('status').eq('id', p.couple_id).maybeSingle();
    if (!couple || couple.status !== 'ACTIVE') return null;
    const { data: members } = await supabase.from('couple_members').select('user_id').eq('couple_id', p.couple_id);
    const other = (members ?? []).find((m: any) => m.user_id !== p.user_id);
    if (!other) return null; // the partner is gone: nobody left to ask
    return { coupleId: p.couple_id as string, ownerId: p.user_id as string, partnerId: other.user_id as string };
}

export interface Expected { userId: string; kind: 'WITHDRAW' | 'UNPROTECT' | 'LEAVE'; goalId?: string | null; coupleId?: string | null; amount?: number | null; destinationWalletId?: string | null }

/**
 * Uses up an approval: it must be the caller's, for exactly this action (same goal, amount and destination), approved by the partner,
 * and decided within the last 15 minutes. It is marked USED in one conditional update, so one approval can only ever be spent once.
 * Returns false when there is nothing valid to spend.
 */
export async function consumeApproval(approvalId: unknown, want: Expected): Promise<boolean> {
    if (typeof approvalId !== 'string' || !/^[0-9a-f-]{36}$/i.test(approvalId)) return false;
    const { data: a } = await supabase.from('couple_approvals').select('*').eq('id', approvalId).maybeSingle();
    if (!a || a.status !== 'APPROVED' || a.requester_id !== want.userId || a.kind !== want.kind) return false;
    if (!a.decided_at || Date.now() - new Date(a.decided_at).getTime() > WINDOW_MS) return false;
    if (want.goalId !== undefined && want.goalId !== null && a.goal_id !== want.goalId) return false;
    if (want.coupleId && a.couple_id !== want.coupleId) return false;
    if (want.amount != null && Math.abs(Number(a.amount) - want.amount) > 0.004) return false;
    if (want.destinationWalletId && a.destination_wallet_id !== want.destinationWalletId) return false;
    const { data: spent } = await supabase.from('couple_approvals').update({ status: 'USED' }).eq('id', approvalId).eq('status', 'APPROVED').select('id').maybeSingle();
    return !!spent;
}

/** Gives an approval back when the action it was spent on failed, so the person is not made to ask again. Only while it is still fresh. */
export async function refundApproval(approvalId: unknown): Promise<void> {
    if (typeof approvalId !== 'string') return;
    const { data: a } = await supabase.from('couple_approvals').select('decided_at, status').eq('id', approvalId).maybeSingle();
    if (a?.status === 'USED' && a.decided_at && Date.now() - new Date(a.decided_at).getTime() <= WINDOW_MS) {
        await supabase.from('couple_approvals').update({ status: 'APPROVED' }).eq('id', approvalId).eq('status', 'USED');
    }
}
