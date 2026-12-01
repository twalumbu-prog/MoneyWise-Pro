import { apiJson } from '../api/apiFetch';

export type ActivityKind = 'LOG' | 'CONFIRM' | 'SAVE' | 'CHECKIN';
export type ProgressTier = 'BRONZE' | 'SILVER' | 'GOLD' | 'PLATINUM';

export interface StreakView {
    current: number;
    longest: number;
    totalDays: number;
    freezes: number;
    /** Done something today. */
    doneToday: boolean;
    /** A streak that breaks tonight unless something is done (a freeze may still cover it). */
    atRisk: boolean;
    /** The last seven days, oldest first. */
    week: { day: string; done: boolean }[];
}

export interface ChallengeView {
    kind: 'TINY_SAVE_7';
    title: string;
    daysDone: number;
    goalDays: number;
    status: 'ACTIVE' | 'DONE';
    doneToday: boolean;
}

export interface NewBadge { id: string; name: string; tier: ProgressTier; xp: number; gift: number }

export interface ActivityResult extends StreakView {
    /** The first thing today, so the streak grew. */
    extended: boolean;
    freezeUsed: boolean;
    freezeEarned: boolean;
    /** The streak had run out; this is day one of a new one. */
    restarted: boolean;
    /** A long streak length that gets a card of its own (14, 50, 200, 365). */
    milestone: number | null;
    xp: number;
    level: number;
    levelUp: boolean;
    /** Badges earned by this action. */
    newlyEarned: NewBadge[];
    challenge: ChallengeView | null;
    challengeCompleted: boolean;
}

export interface BadgeProgress {
    id: string; name: string; description: string; tier: ProgressTier; xp: number; family: string;
    earned: boolean; earnedAt: string | null; gift: number;
    /** How close, for badges counted in numbers (streak days, entries, saves, kwacha). */
    progress: { have: number; need: number } | null;
}

/** The progress system's picture of a person (level, XP, points, fee credit, badges), plus this week and the Tiny Start challenge. */
export interface ProgressView {
    level: { level: number; xp: number; nextAt: number | null; toNext: number; thisAt: number };
    xp: number;
    convertibleXp: number;
    convertedThisMonth: boolean;
    nextConvertOn: string | null;
    points: number;
    /** Fee credit, in kwacha. */
    credit: number;
    streak: { current: number; best: number; activeDays: number; freezes: number; doneToday: boolean; atRisk: boolean };
    rates: { xpPerPoint: number; pointsPerKwacha: number; giftPoints: Record<ProgressTier, number> };
    badges: BadgeProgress[];
    week: { day: string; done: boolean }[];
    recap: { daysActive: number; actions: number };
    challenge: ChallengeView | null;
}

/** Daily check-in streaks and progress. A day counts when the person logs, confirms, saves, or taps Check in. */
export const engagementService = {
    streak(): Promise<StreakView> {
        return apiJson('/engagement/streak');
    },
    activity(kind: ActivityKind): Promise<ActivityResult> {
        return apiJson('/engagement/activity', { method: 'POST', body: JSON.stringify({ kind }) });
    },
    progress(): Promise<ProgressView> {
        return apiJson('/engagement/progress');
    },
    startChallenge(): Promise<ChallengeView> {
        return apiJson('/engagement/challenge', { method: 'POST', body: JSON.stringify({ kind: 'TINY_SAVE_7' }) });
    },
    /** Turn XP into points (a multiple of the XP-per-point rate, once a calendar month). */
    convertXp(xp: number): Promise<{ converted: number; points: number }> {
        return apiJson('/progress/convert', { method: 'POST', body: JSON.stringify({ xp }) });
    },
    /** Turn points into fee credit (a multiple of the points-per-kwacha rate). */
    redeemPoints(points: number): Promise<{ redeemed: number; credit: number }> {
        return apiJson('/progress/redeem', { method: 'POST', body: JSON.stringify({ points }) });
    },
};
