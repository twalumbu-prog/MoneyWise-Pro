import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { ACTIVITY_KINDS, CHALLENGES, engagementService, type ActivityKind, type ChallengeKind } from '../services/engagement.service';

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

export default router;
