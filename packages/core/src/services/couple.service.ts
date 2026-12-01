import { apiJson } from '../api/apiFetch';
import { sanitizeGrowPlan, type GrowPlan, type GrowLedgerRow } from '../grow';

/**
 * Accountability partners: connected, not merged. A Couple (one) and friends (any number), each one-to-one, each with its own
 * choices about what to show. Everything is hidden until you choose.
 */
export type PartnerKind = 'COUPLE' | 'FRIEND';
export type CoupleShareLevel = 'HIDDEN' | 'TOTALS';
export type CoupleAccountLevel = 'HIDDEN' | 'TOTALS' | 'FULL';

export interface PartnerSummary {
    id: string;
    kind: PartnerKind;
    /** Null until the other person has joined. */
    partnerName: string | null;
    waitingForPartner: boolean;
    /** The code to give them, while you are the only one in. */
    inviteCode: string | null;
}

/** One of your own wallets, accounts or savings goals and what this partner can see of it. */
export interface CoupleMyItem { key: string; name: string; kind: 'WALLET' | 'EXTERNAL' | 'SAVINGS'; level: CoupleAccountLevel; /** Savings goals only: every withdrawal needs the partner's approval. */ protected?: boolean; /** Savings goals only: a goal you own, so it can be protected. */ canProtect?: boolean }

export type ApprovalKind = 'WITHDRAW' | 'UNPROTECT' | 'LEAVE';
export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'DECLINED' | 'USED' | 'EXPIRED';

/** A request the partner approves or declines. Open 15 minutes to answer; once approved, 15 minutes to use. */
export interface PartnerApproval {
    id: string; kind: ApprovalKind; status: ApprovalStatus;
    goalName: string | null; amount: number | null;
    requesterName: string; approverName: string; isApprover: boolean; expiresAt: string;
}

/** One of your partner's wallets or accounts, as far as they have shared it. Transactions are set only at FULL. */
export interface CouplePartnerAccount {
    key: string; name: string; level: Exclude<CoupleAccountLevel, 'HIDDEN'>;
    balance: number; moneyIn: number; moneyOut: number;
    transactions: null | { date: string; description: string; amount: number; direction: 'IN' | 'OUT' }[];
}

export interface CouplePartnerSavings { key: string; name: string; kind: string; balance: number; targetAmount: number | null; progress: number | null }

export interface CheckinAnswer { response: 'AGREE' | 'DISCUSS'; action: string | null }

export interface PartnerDetail {
    id: string;
    kind: PartnerKind;
    monthStart: string;
    monthKey: string;
    inviteCode: string | null;
    waitingForPartner: boolean;
    partnerName: string | null;
    /** Your own totals this month, and what you show this partner. */
    me: { streakShared: boolean; growShared: boolean; spendLevel: CoupleShareLevel; incomeLevel: CoupleShareLevel; spent: number | null; income: number | null };
    /** Your partner's totals this month, null where they have not shared them. */
    partner: null | { streakShared: boolean; growShared: boolean; spent: number | null; income: number | null; spendShared: boolean; incomeShared: boolean };
    myItems: CoupleMyItem[];
    partnerAccounts: CouplePartnerAccount[];
    partnerSavings: CouplePartnerSavings[];
    checkin: { mine: CheckinAnswer | null; partner: CheckinAnswer | null };
    /** Both people's streaks. The partner's is there only if they chose to show it. */
    streaks: null | { mine: { current: number; doneToday: boolean } | null; partner: { current: number; doneToday: boolean; longest: number } | null };
    /** Requests from your partner waiting for your answer. */
    pendingForMe: PartnerApproval[];
}

export const coupleService = {
    list(): Promise<{ partners: PartnerSummary[] }> {
        return apiJson('/couple');
    },
    get(id: string): Promise<PartnerDetail> {
        return apiJson(`/couple/${id}`);
    },
    create(kind: PartnerKind = 'COUPLE'): Promise<{ id: string; kind: PartnerKind; inviteCode: string }> {
        return apiJson('/couple', { method: 'POST', body: JSON.stringify({ kind }) });
    },
    join(code: string): Promise<{ id: string; kind: PartnerKind }> {
        return apiJson('/couple/join', { method: 'POST', body: JSON.stringify({ code }) });
    },
    setShare(id: string, patch: { spend?: CoupleShareLevel; income?: CoupleShareLevel; grow?: boolean; streak?: boolean }): Promise<{ ok: true }> {
        return apiJson(`/couple/${id}/share`, { method: 'PUT', body: JSON.stringify(patch) });
    },
    /** The partner's Grow plan, when they have shared it (shared: false otherwise). */
    async partnerGrow(id: string): Promise<{ shared: boolean; plan: GrowPlan | null }> {
        const res = await apiJson<{ shared: boolean; plan: unknown }>(`/couple/${id}/grow`);
        return { shared: !!res?.shared, plan: sanitizeGrowPlan(res?.plan) };
    },
    /** The partner's month-by-month report rows for their Grow ({ 'YYYY-MM': rows }). */
    async partnerGrowActuals(id: string, months: string[]): Promise<Record<string, GrowLedgerRow[]>> {
        const res = await apiJson<{ months: Record<string, GrowLedgerRow[]> }>(`/couple/${id}/grow/actuals?months=${encodeURIComponent(months.join(','))}`);
        return res?.months ?? {};
    },
    setItemShare(id: string, key: string, level: CoupleAccountLevel): Promise<{ key: string; level: CoupleAccountLevel }> {
        return apiJson(`/couple/${id}/item-share`, { method: 'PUT', body: JSON.stringify({ key, level }) });
    },
    setCheckin(id: string, response: 'AGREE' | 'DISCUSS', action?: string): Promise<{ ok: true }> {
        return apiJson(`/couple/${id}/checkin`, { method: 'PUT', body: JSON.stringify({ response, action }) });
    },
    leave(id: string, approvalId?: string): Promise<{ ok: true }> {
        return apiJson(`/couple/${id}${approvalId ? `?approvalId=${approvalId}` : ''}`, { method: 'DELETE' });
    },
    /** Protect a savings goal, or (with the partner's approval id) take the protection off. */
    setProtection(id: string, goalId: string, on: boolean, approvalId?: string): Promise<{ protected: boolean }> {
        return apiJson(`/couple/${id}/protect`, { method: 'PUT', body: JSON.stringify({ goalId, on, approvalId }) });
    },
    /** Ask the partner to approve a withdrawal, unprotecting, or leaving. Sends them a push and an email. */
    requestApproval(body: { kind: ApprovalKind; goalId?: string; coupleId?: string; amount?: number; destinationWalletId?: string }): Promise<{ id: string; status: ApprovalStatus; expiresAt: string; partnerName: string; repeated: boolean }> {
        return apiJson('/couple/approvals', { method: 'POST', body: JSON.stringify(body) });
    },
    approval(approvalId: string): Promise<PartnerApproval> {
        return apiJson(`/couple/approvals/${approvalId}`);
    },
    pendingApprovals(): Promise<{ requests: PartnerApproval[] }> {
        return apiJson('/couple/approvals/pending');
    },
    decide(approvalId: string, decision: 'APPROVE' | 'DECLINE'): Promise<PartnerApproval> {
        return apiJson(`/couple/approvals/${approvalId}/decision`, { method: 'POST', body: JSON.stringify({ decision }) });
    },
};
