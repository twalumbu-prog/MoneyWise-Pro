import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { acceptSweepSuggestion, dismissSweepSuggestion, revertSweepMove, sweepReview } from '../services/categorizationSweep.service';

/** What the nightly categorization sweep did or suggests for the active workspace, and the person's answers to it. */
const router = Router();
router.use(requireAuth);

const org = (req: any): string | null => req.user?.organization_id ?? null;
const guard = (fn: (organizationId: string, req: any) => Promise<any>) => async (req: any, res: any) => {
    try {
        const organizationId = org(req);
        if (!organizationId) return res.status(400).json({ error: 'Organization context missing' });
        res.json(await fn(organizationId, req));
    } catch (e: any) {
        console.error('[CategorizationSweep]', e?.message);
        res.status(500).json({ error: 'Something went wrong' });
    }
};

router.get('/review', guard((organizationId) => sweepReview(organizationId).then((items) => ({ items }))));
router.post('/:id/undo', guard((organizationId, req) => revertSweepMove(organizationId, req.params.id)));
router.post('/:id/accept', guard((organizationId, req) => acceptSweepSuggestion(organizationId, req.params.id)));
router.post('/:id/dismiss', guard((organizationId, req) => dismissSweepSuggestion(organizationId, req.params.id)));

export default router;
