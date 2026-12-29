import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { leaderboardService, LeaderboardError } from '../services/leaderboard.service';
import { linkedAccountsService, LinkError } from '../services/linkedAccounts.service';
import { personalRecords } from '../services/records.service';
import { friendsService } from '../services/friends.service';
import { createShareLink, ShareError } from '../services/shareCard.service';
import { disciplineView } from '../services/discipline.service';
import { pathService } from '../services/path.service';
import { classifyRewardService } from '../services/classifyReward.service';
import { pointsNow } from '../services/disciplinePoints.service';
import { ACTIVITY_KINDS, CHALLENGES, engagementService, lusakaDay, type ActivityKind, type ChallengeKind } from '../services/engagement.service';

/** Daily check-in streaks. See engagement.service.ts. */
const router = Router();
router.use(requireAuth);

router.get('/streak', async (req: any, res: any) => {
    try { res.json(await engagementService.getStreak(req.user.id)); }
    catch (e: any) { console.error('[Engagement]', e?.message); res.status(500).json({ error: 'Could not load your streak' }); }
});

// One call per action that counts. Safe to repeat: only the first of the day moves the streak.
router.post('/activity', async (req: any, res: any) => {
    try {
        const kind = String(req.body?.kind ?? '').toUpperCase() as ActivityKind;
        if (!ACTIVITY_KINDS.includes(kind)) return res.status(400).json({ error: 'Unknown activity' });
        res.json(await engagementService.recordActivity(req.user.id, req.user.organization_id ?? null, kind));
    } catch (e: any) { console.error('[Engagement]', e?.message); res.status(500).json({ error: 'Could not record that' }); }
});

// Points so far today and this week. For actions the server counts by itself (a budget set, a bill planned), so the app can say what they earned.
router.get('/points', async (req: any, res: any) => {
    try { res.json(await pointsNow(req.user.id, lusakaDay())); }
    catch (e: any) { console.error('[Engagement]', e?.message); res.status(500).json({ error: 'Could not load your points' }); }
});

// The existing progress picture (level, XP, points, credit, badges) plus this week's recap and the challenge: everything on the Progress screen. Reading it does not count as using the app.
router.get('/progress', async (req: any, res: any) => {
    try { res.json(await engagementService.getProgress(req.user.id, req.user.organization_id ?? null)); }
    catch (e: any) { console.error('[Engagement]', e?.message); res.status(500).json({ error: 'Could not load your progress' }); }
});

router.post('/challenge', async (req: any, res: any) => {
    try {
        const kind = String(req.body?.kind ?? 'TINY_SAVE_7') as ChallengeKind;
        if (!(kind in CHALLENGES)) return res.status(400).json({ error: 'Unknown challenge' });
        res.json(await engagementService.startChallenge(req.user.id, kind));
    } catch (e: any) { console.error('[Engagement]', e?.message); res.status(500).json({ error: 'Could not start that' }); }
});

// The streak leaderboard: everyone, or just partners and friends.
const board = (fn: (req: any) => Promise<unknown>) => async (req: any, res: any) => {
    try { res.json(await fn(req)); }
    catch (e: any) {
        if (e instanceof LeaderboardError) return res.status(e.httpStatus).json({ error: e.message });
        console.error('[Leaderboard]', e?.message);
        res.status(500).json({ error: 'Something went wrong with the leaderboard' });
    }
};
router.get('/leaderboard', board((req) => leaderboardService.board(req.user.id, req.query.scope === 'friends' ? 'friends' : 'everyone', req.query.league === undefined ? undefined : Number(req.query.league))));
router.get('/friends/search', board((req) => friendsService.search(req.user.id, req.query.q)));
router.put('/leaderboard/visibility', board((req) => leaderboardService.setVisibility(req.user.id, req.body?.visibility)));
router.post('/leaderboard/nudge', board((req) => leaderboardService.nudge(req.user.id, req.body?.userId)));

// After classifying: what it changed, which friends still have transactions waiting, and a reminder to one of them.
router.post('/classify-impact', board((req) => classifyRewardService.impact(req.user.id, req.user.organization_id, req.body ?? {})));
router.get('/leaderboard/waiting', board((req) => classifyRewardService.waitingFriends(req.user.id)));
router.post('/leaderboard/remind', board((req) => classifyRewardService.remind(req.user.id, req.body?.userId)));

router.get('/records', board((req) => personalRecords(req.user.id)));

// Another person's profile, and friend requests sent from the leaderboard.
router.get('/people/:id', board((req) => friendsService.profile(req.user.id, req.params.id)));
router.get('/friends', board((req) => friendsService.list(req.user.id)));
router.get('/friends/requests', board((req) => friendsService.incoming(req.user.id)));
router.post('/friends/requests', board((req) => friendsService.request(req.user.id, req.user.organization_id, req.body?.userId)));
router.post('/friends/requests/:id', board((req) => friendsService.answer(req.user.id, req.user.organization_id, req.params.id, req.body?.accept)));

// Linking a second sign-in of the same person: make a code on one account, enter it on the other.
const link = (fn: (req: any) => Promise<unknown>) => async (req: any, res: any) => {
    try { res.json(await fn(req)); }
    catch (e: any) {
        if (e instanceof LinkError) return res.status(e.httpStatus).json({ error: e.message });
        console.error('[Linked]', e?.message);
        res.status(500).json({ error: 'Something went wrong with linking' });
    }
};
router.get('/links', link((req) => linkedAccountsService.list(req.user.id)));
router.post('/links/code', link((req) => linkedAccountsService.createCode(req.user.id)));
router.post('/links', link((req) => linkedAccountsService.redeem(req.user.id, req.body?.code)));
router.delete('/links', link((req) => linkedAccountsService.unlink(req.user.id)));

router.delete('/friends/requests/:id', board((req) => friendsService.cancel(req.user.id, req.params.id)));

// A link that shows the person's own card as its preview.
router.post('/share-card', async (req: any, res: any) => {
    try { res.json(await createShareLink(req.user.id, req.body?.imageBase64)); }
    catch (e: any) {
        if (e instanceof ShareError) return res.status(e.httpStatus).json({ error: e.message });
        console.error('[Share]', e?.message);
        res.status(500).json({ error: 'Could not make a link' });
    }
});

// Money discipline: this month so far, and what last month earned.
router.get('/discipline', board((req) => disciplineView(req.user.id)));

// The challenge path.
router.get('/path', board((req) => pathService.get(req.user.id)));
router.post('/path/seen', board((req) => pathService.seen(req.user.id, req.body?.steps)));

export default router;
