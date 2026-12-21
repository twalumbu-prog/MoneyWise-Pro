import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import * as receipts from '../services/transactionReceipt.service';

/** A receipt attached to one of the person's transactions. The workspace always comes from the session. */
const router = Router();
router.use(requireAuth);

const handle = (label: string, fn: (actor: receipts.Actor, req: any) => Promise<any>) => async (req: any, res: any) => {
    try {
        if (!req.user?.organization_id) return res.status(400).json({ error: 'User organization context missing' });
        res.json(await fn({ id: req.user.id, orgId: req.user.organization_id, role: req.user.role }, req));
    } catch (error: any) {
        if (error instanceof receipts.ReceiptError) return res.status(error.httpStatus).json({ error: error.message });
        console.error(`[Receipt] ${label}`, error);
        res.status(500).json({ error: 'Something went wrong with the receipt' });
    }
};

router.get('/:targetId', handle('get', (actor, req) => receipts.get(actor, req.params.targetId)));
router.post('/:targetId', handle('attach', (actor, req) => receipts.attach(actor, { ...req.body, targetId: req.params.targetId })));
router.post('/:targetId/read', handle('read', (actor, req) => receipts.reread(actor, req.params.targetId)));
router.delete('/:targetId', handle('remove', (actor, req) => receipts.remove(actor, req.params.targetId)));

export default router;
