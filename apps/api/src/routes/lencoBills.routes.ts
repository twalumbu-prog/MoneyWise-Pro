import { Router, Response } from 'express';
import { requireAuth } from '../middleware/auth';
import { requireSuperAdmin } from '../middleware/superAdmin';
import * as bills from '../services/lencoBills.service';

const router = Router();
router.use(requireAuth, requireSuperAdmin);

const wrap = (what: string, fn: (req: any) => Promise<unknown>, status = 200) => async (req: any, res: Response) => {
    try { res.status(status).json(await fn(req)); }
    catch (e: any) {
        if (e instanceof bills.BillError) return res.status(e.httpStatus).json({ error: e.message, code: e.code });
        console.error(`[Lenco bills] ${what}:`, e?.message ?? e);
        res.status(500).json({ error: `Could not ${what}. Please try again.` });
    }
};

router.get('/setup', wrap('check the setup', async () => bills.setup()));
router.get('/products', wrap('load the products', async (req) => ({ products: await bills.listProducts(req.query.category ? String(req.query.category) : undefined) })));
router.post('/lookup', wrap('look up the account', async (req) => ({ account: await bills.lookup({ productId: String(req.body?.productId ?? ''), accountNumber: req.body?.accountNumber }) })));
router.get('/payments', wrap('load the payments', async () => ({ payments: await bills.list() })));
router.post('/payments', wrap('buy the airtime', async (req) => ({
    payment: await bills.buy({ billsAccount: true, adminId: String(req.user?.id), organizationId: req.body?.organizationId, productId: String(req.body?.productId ?? ''), phone: req.body?.phone, accountNumber: req.body?.accountNumber, amount: req.body?.amount === undefined ? undefined : Number(req.body.amount), idempotencyKey: req.body?.idempotencyKey }),
}), 201));
router.post('/payments/:id/refresh', wrap('check the payment', async (req) => ({ payment: await bills.refresh(req.params.id) })));

export default router;
