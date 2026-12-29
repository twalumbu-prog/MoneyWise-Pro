import { apiJson } from '../api/apiFetch';

export type ActivityKind = 'LOG' | 'CONFIRM' | 'SAVE' | 'CHECKIN' | 'BUDGET' | 'PLAN' | 'DEBT';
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

/** Discipline points today and this week. */
export interface PointsNow { today: number; week: number }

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
    /** A challenge path step this action finished. */
    quest?: StepWin | null;
    /** Discipline points: what this action earned (0 once the day's limit is reached), and the totals now. */
    points?: PointsNow & { earned: number };
}

export interface StepWin { step: number; title: string; xp: number; chest: boolean; quarter: number; quarterName: string; quarterDone: boolean; freeze: boolean }
export type PathMetric = 'LOG' | 'SAVE' | 'DAYS' | 'ACTIONS' | 'STREAK';
export interface PathStep { step: number; title: string; metric: PathMetric; need: number; have: number; xp: number; chest: boolean; status: 'DONE' | 'CURRENT' | 'LOCKED' }
export interface ChallengePath {
    quarters: { quarter: number; name: string; done: boolean; steps: PathStep[] }[];
    current: number; finished: boolean; bonusXp: number;
    /** Wins the app hasn't shown yet. */
    unseen: StepWin[];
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
    rates: { xpPerPoint: number; pointsPerKwacha: number; giftPoints: Record<ProgressTier, number>; /** What each kind of action earns, for the first one in a day. */ actions?: Record<ActivityKind, number>; showUp?: number; dayLimit?: number };
    badges: BadgeProgress[];
    week: { day: string; done: boolean }[];
    recap: { daysActive: number; actions: number; points?: number | null; pointsToday?: number | null };
    challenge: ChallengeView | null;
}

export type LeaderboardVisibility = 'EVERYONE' | 'FRIENDS' | 'PRIVATE';
export type LeaderboardScope = 'everyone' | 'friends';

export interface LeaderboardEntry {
    userId: string; name: string; avatarUrl: string | null; level: number;
    streak: number; best: number; doneToday: boolean;
    me: boolean; friend: boolean; canNudge: boolean; nudgedToday: boolean;
    rank: number;
    /** Weekly XP: what the ranking is by. */
    xp: number;
    /** Places gained (+) or lost (-) today. */
    moved: number;
    zone: 'UP' | 'DOWN' | 'STAY';
}

export interface LeagueInfo {
    index: number; name: string; all: string[]; size: number; endsAt: string;
    /** The league being looked at (yours unless you opened another), and the weekly XP that moves people up (null at the top) or down (null at the bottom) from it. */
    viewing: number; viewingName: string; promoteXp: number | null; stayXp: number | null;
}
export interface PersonResult { userId: string; name: string; avatarUrl: string | null; level: number; league: string; friend: boolean; request: 'SENT' | 'RECEIVED' | null }

/** The most a person has ever done. */
export interface PersonalRecords {
    longestStreak: number; activeDays: number; awards: number;
    bestDay: { day: string; actions: number } | null;
    bestWeek: { week: string; xp: number } | null;
    bestLeague: { index: number; name: string };
}

export interface PublicAward { id: string; name: string; description: string; tier: ProgressTier; family: string }

/** Another person as you may see them: habit figures only, never money. */
export interface PersonProfile {
    userId: string; name: string; avatarUrl: string | null; me: boolean; friend: boolean;
    /** The Friend or Couple page you share with them, if this sign-in is in it. */
    connectionId: string | null;
    request: 'SENT' | 'RECEIVED' | null; requestId: string | null; canRequest: boolean;
    /** Your own unanswered request to them, so you can take it back. */
    sentRequestId: string | null;
    canNudge: boolean; nudgedToday: boolean;
    /** They keep their figures private. */
    limited: boolean;
    stats: { level: number; streak: number; best: number; doneToday: boolean; xp: number; league: { index: number; name: string } } | null;
    records: PersonalRecords | null;
    /** How often, never how much. */
    highlights: { days30: number; daysBefore: number; actions30: number; actionsBefore: number; tracked: number; saves: number; week: boolean[]; month: boolean[] } | null;
    awards: PublicAward[];
}

export interface FriendRequest { id: string; userId: string; name: string; avatarUrl: string | null; level: number }

/** One person you're connected with. Level and streak are null when they keep them private. */
export interface Friend {
    userId: string; connectionId: string | null; kind: 'COUPLE' | 'FRIEND';
    name: string; avatarUrl: string | null; level: number | null; streak: number | null; doneToday: boolean;
    canNudge: boolean; nudgedToday: boolean;
}
export interface FriendList { friends: Friend[]; invites: { connectionId: string; kind: 'COUPLE' | 'FRIEND'; inviteCode: string }[] }

export interface DisciplinePart { xp: number; max: number; note: string; setUp?: 'budgets' | 'grow' }
export interface DisciplineScore { month: string; total: number; budget: DisciplinePart; grow: DisciplinePart; habits: DisciplinePart; bonus?: DisciplinePart }
export interface DisciplineView {
    max: number;
    /** This month to date; it pays out on `paysOn`. Null without a personal workspace. */
    soFar: DisciplineScore | null;
    /** The last finished month, once scored. */
    last: DisciplineScore | null;
    paysOn: string;
    gifts: { good: number; great: number; goodPoints: number; greatPoints: number };
}

/** One income or expense category before and after what was just classified. */
export interface CategoryChange { accountId: string; name: string; type: 'EXPENSE' | 'INCOME'; before: number; added: number; after: number }
export interface ClassifyImpact {
    /** The period the figures cover. */
    from: string; to: string;
    categories: CategoryChange[];
    /** Transactions of yours still with no category. */
    stillWaiting: number;
}
/** A friend with transactions still to classify (never what or how much). */
export interface WaitingFriend { userId: string; name: string; reminded: boolean }

export interface LinkedAccounts { linked: { userId: string; email: string; name: string }[] }

export interface Leaderboard {
    scope: LeaderboardScope;
    /** Who can see you. */
    visibility: LeaderboardVisibility;
    /** You have picked (or accepted) it. */
    chosen: boolean;
    friendCount: number;
    entries: LeaderboardEntry[];
    /** You, with your rank: null when you're hidden from this list. */
    me: Omit<LeaderboardEntry, 'rank'> & { rank: number | null };
    league: LeagueInfo;
}

/** Daily check-in streaks and progress. A day counts when the person logs, confirms, saves, or taps Check in. */
export const engagementService = {
    streak(): Promise<StreakView> {
        return apiJson('/engagement/streak');
    },
    activity(kind: ActivityKind): Promise<ActivityResult> {
        return apiJson('/engagement/activity', { method: 'POST', body: JSON.stringify({ kind }) });
    },
    points(): Promise<PointsNow> {
        return apiJson('/engagement/points');
    },
    progress(): Promise<ProgressView> {
        return apiJson('/engagement/progress');
    },
    leaderboard(scope: LeaderboardScope, league?: number): Promise<Leaderboard> {
        return apiJson(`/engagement/leaderboard?scope=${scope}${league === undefined ? '' : `&league=${league}`}`);
    },
    /** Find people by name to send a friend request. Only people who chose to be seen by everyone appear. */
    searchPeople(q: string): Promise<{ people: PersonResult[] }> {
        return apiJson(`/engagement/friends/search?q=${encodeURIComponent(q)}`);
    },
    setLeaderboardVisibility(visibility: LeaderboardVisibility): Promise<{ visibility: LeaderboardVisibility }> {
        return apiJson('/engagement/leaderboard/visibility', { method: 'PUT', body: JSON.stringify({ visibility }) });
    },
    nudge(userId: string): Promise<{ sent: boolean; delivered: 'push' | 'email' | 'none' }> {
        return apiJson('/engagement/leaderboard/nudge', { method: 'POST', body: JSON.stringify({ userId }) });
    },
    classifyImpact(done: { captureIds?: string[]; entryIds?: string[] }): Promise<ClassifyImpact> {
        return apiJson('/engagement/classify-impact', { method: 'POST', body: JSON.stringify(done) });
    },
    waitingFriends(): Promise<{ friends: WaitingFriend[] }> {
        return apiJson('/engagement/leaderboard/waiting');
    },
    remind(userId: string): Promise<{ sent: boolean; delivered: 'push' | 'email' | 'none' }> {
        return apiJson('/engagement/leaderboard/remind', { method: 'POST', body: JSON.stringify({ userId }) });
    },
    path(): Promise<ChallengePath> {
        return apiJson('/engagement/path');
    },
    pathSeen(steps: number[]): Promise<{ ok: boolean }> {
        return apiJson('/engagement/path/seen', { method: 'POST', body: JSON.stringify({ steps }) });
    },
    person(userId: string): Promise<PersonProfile> {
        return apiJson(`/engagement/people/${encodeURIComponent(userId)}`);
    },
    discipline(): Promise<DisciplineView> {
        return apiJson('/engagement/discipline');
    },
    friends(): Promise<FriendList> {
        return apiJson('/engagement/friends');
    },
    friendRequests(): Promise<{ incoming: FriendRequest[]; outgoing: FriendRequest[] }> {
        return apiJson('/engagement/friends/requests');
    },
    cancelFriendRequest(id: string): Promise<{ cancelled: boolean }> {
        return apiJson(`/engagement/friends/requests/${id}`, { method: 'DELETE' });
    },
    /** Send the card the app drew; get back a link that previews as that picture. */
    createShareLink(imageBase64: string): Promise<{ url: string }> {
        return apiJson('/engagement/share-card', { method: 'POST', body: JSON.stringify({ imageBase64 }) });
    },
    addFriend(userId: string): Promise<{ sent: boolean; friends: boolean }> {
        return apiJson('/engagement/friends/requests', { method: 'POST', body: JSON.stringify({ userId }) });
    },
    answerFriendRequest(id: string, accept: boolean): Promise<{ friends: boolean }> {
        return apiJson(`/engagement/friends/requests/${id}`, { method: 'POST', body: JSON.stringify({ accept }) });
    },
    records(): Promise<PersonalRecords> {
        return apiJson('/engagement/records');
    },
    linkedAccounts(): Promise<LinkedAccounts> {
        return apiJson('/engagement/links');
    },
    createLinkCode(): Promise<{ code: string; expiresAt: string }> {
        return apiJson('/engagement/links/code', { method: 'POST', body: JSON.stringify({}) });
    },
    redeemLinkCode(code: string): Promise<LinkedAccounts> {
        return apiJson('/engagement/links', { method: 'POST', body: JSON.stringify({ code }) });
    },
    unlinkAccount(): Promise<LinkedAccounts> {
        return apiJson('/engagement/links', { method: 'DELETE' });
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
