import { Router, Response } from 'express';
import { requireAuth } from '../middleware/auth';
import * as bills from '../services/lencoBills.service';

/**
 * The Buy tab's own routes, for people working in a workspace. Only workspaces listed in LENCO_BILLS_ORGS get any of it, and only their admins can spend.
 * Pilot workspaces (LENCO_BILLS_ORGS) are paid for from the bills account configured on the API; every other workspace pays from its own wallet, charged after Lenco confirms the bill.
 */
const router = Router();
router.use(requireAuth);

const guard = (needAdmin: boolean) => async (req: any, res: Response, next: any) => {
    if (!bills.billsEnabled() || !(await bills.orgAllowed(req.user?.organization_id).catch(() => false))) return res.status(404).json({ error: 'Bill payments aren’t available for this workspace yet.', code: 'NOT_AVAILABLE' });
    if (needAdmin && req.user?.role !== 'ADMIN') return res.status(403).json({ error: 'Only a workspace admin can buy bills.', code: 'FORBIDDEN' });
    next();
};
const wrap = (what: string, fn: (req: any) => Promise<unknown>, status = 200) => async (req: any, res: Response) => {
    try { res.status(status).json(await fn(req)); }
    catch (e: any) {
        if (e instanceof bills.BillError) return res.status(e.httpStatus).json({ error: e.message, code: e.code });
        console.error(`[Bills] ${what}:`, e?.message ?? e);
        res.status(500).json({ error: `Could not ${what}. Please try again.` });
    }
};

// Cheap check the app uses to decide whether to show the form or "coming soon". Never errors for an ordinary workspace.
router.get('/status', async (req: any, res) => {
    const org = req.user?.organization_id;
    const available = bills.billsEnabled() && bills.setup().ready && (await bills.orgAllowed(org).catch(() => false));
    // Workspaces that pay from their own wallet are shown what the wallet can cover; the pilot workspaces pay from the bills account.
    const fromWallet = available && !bills.orgSelfFunded(org);
    const walletAvailable = fromWallet ? await bills.walletFunding(org).then((f) => f.available).catch(() => null) : null;
    if (fromWallet) bills.collectDue(org).catch(() => undefined);
    const needsWallet = !available && bills.billsEnabled() && bills.setup().ready && (await bills.needsWallet(org).catch(() => false));
    res.json({ available, needsWallet, canBuy: req.user?.role === 'ADMIN', maxAmount: bills.setup().maxAmount, fromWallet, walletAvailable });
});
router.get('/products', guard(false), wrap('load the products', async (req) => {
    const c = String(req.query.category || 'airtime');
    return { products: await bills.listProducts(['airtime', 'data', 'water', 'tv', 'electricity'].includes(c) ? c : 'airtime') };
}));
router.post('/lookup', guard(false), wrap('look up the account', async (req) => ({ account: await bills.lookup({ productId: String(req.body?.productId ?? ''), accountNumber: req.body?.accountNumber, amount: Number(req.body?.amount) || undefined }) })));
router.get('/history', guard(false), wrap('load the history', async (req) => ({ payments: await bills.list(30, req.user.organization_id) })));
router.post('/pay', guard(true), wrap('make the payment', async (req) => ({
    payment: await bills.buy({ adminId: String(req.user.id), organizationId: req.user.organization_id, productId: String(req.body?.productId ?? ''), phone: req.body?.phone, accountNumber: req.body?.accountNumber, amount: req.body?.amount === undefined ? undefined : Number(req.body.amount), idempotencyKey: req.body?.idempotencyKey }),
}), 201));

export default router;
