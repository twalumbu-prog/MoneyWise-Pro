import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { savedRecipientsService, RecipientError } from '../services/savedRecipients.service';

/** Favourite and recent recipients for Send money. See savedRecipients.service.ts. */
const router = Router();
router.use(requireAuth);

const guard = (fn: (userId: string, orgId: string, req: any) => Promise<any>) => async (req: any, res: any) => {
    try {
        const orgId = req.user?.organization_id;
        if (!orgId) return res.status(400).json({ error: 'Organization context missing' });
        res.json(await fn(req.user.id, orgId, req));
    } catch (e: any) {
        if (e instanceof RecipientError) return res.status(e.httpStatus).json({ error: e.message });
        console.error('[Recipients]', e?.message);
        res.status(500).json({ error: 'Something went wrong with your saved recipients' });
    }
};

router.get('/', guard((userId, orgId) => savedRecipientsService.list(userId, orgId)));
// A payment went out to them: remember them as a recent.
router.post('/used', guard((userId, orgId, req) => savedRecipientsService.recordUse(userId, orgId, req.body ?? {})));
// Star or unstar. Body: the recipient, plus favorite: true | false.
router.put('/favorite', guard(async (userId, orgId, req) => ({ recipient: await savedRecipientsService.setFavorite(userId, orgId, req.body ?? {}, req.body?.favorite === true) })));
router.delete('/:id', guard(async (userId, orgId, req) => { await savedRecipientsService.remove(userId, orgId, req.params.id); return { ok: true }; }));

export default router;
