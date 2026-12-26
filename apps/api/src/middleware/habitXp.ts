import { engagementService, type ActivityKind } from '../services/engagement.service';

/**
 * Counts a successful request as a habit action (league XP, streak, badges): setting a budget, planning a bill, tracking a debt.
 * The reward is for looking after money, never for the amount; the daily cap in leagues.ts stops repeats from piling up.
 * It runs after the response is sent and never changes it.
 */
export const earnsXp = (kind: ActivityKind) => (req: any, res: any, next: any) => {
    res.on('finish', () => {
        if (res.statusCode >= 200 && res.statusCode < 300 && req.user?.id) {
            engagementService.recordActivity(req.user.id, req.user.organization_id ?? null, kind).catch((e: any) => console.error('[HabitXp]', e?.message));
        }
    });
    next();
};
