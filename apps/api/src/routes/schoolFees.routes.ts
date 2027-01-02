import { Router, Response } from 'express';
import { requireAuth } from '../middleware/auth';
import * as fees from '../services/schoolFees.service';

/** School fees (Master-Fees). Everything is matched to the phone number the signed-in person entered for school fees. */
const router = Router();
router.use(requireAuth);

const wrap = (what: string, fn: (req: any) => Promise<unknown>, status = 200) => async (req: any, res: Response) => {
    try { res.status(status).json(await fn(req)); }
    catch (e: any) {
        if (e instanceof fees.SchoolFeesError) return res.status(e.httpStatus).json({ error: e.message, code: e.code, ...e.extra });
        console.error(`[SchoolFees] ${what}:`, e?.message ?? e);
        res.status(500).json({ error: `Could not ${what}. Please try again.` });
    }
};

router.get('/status', wrap('check school fees', (req) => fees.status(String(req.user.id))));
router.put('/phone', wrap('save your number', (req) => fees.setPhone(String(req.user.id), req.body?.phone)));
router.get('/children', wrap('load your children', (req) => fees.children(String(req.user.id))));
router.get('/catalog/:studentId', wrap('load the services', (req) => fees.catalog(String(req.user.id), String(req.params.studentId))));

/** The cart as the app sends it, cleaned to the few fields that matter (the rest is ignored). */
function cartOf(body: any): fees.FeeCart {
    const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : undefined);
    return {
        lines: Array.isArray(body?.lines) ? body.lines.slice(0, 40).map((l: any) => ({ id: String(l?.id ?? ''), amount: Number(l?.amount) })) : undefined,
        extras: Array.isArray(body?.extras) ? body.extras.slice(0, 20).map((e: any) => ({ fee_item_id: String(e?.fee_item_id ?? ''), quantity: Number(e?.quantity) || 1 })) : undefined,
        discountIds: Array.isArray(body?.discountIds) ? body.discountIds.slice(0, 5).map(String) : undefined,
        term: num(body?.term), year: num(body?.year), amount: num(body?.amount),
    };
}

/** `students: [{ studentId, ...cart }]` for several children at one school, or the older single `studentId` + cart. */
function childCarts(body: any): fees.ChildCart[] | null {
    if (!Array.isArray(body?.students)) return null;
    return body.students.slice(0, 6).map((s: any) => ({ ...cartOf(s), studentId: String(s?.studentId ?? '') }));
}

router.post('/quote', wrap('work out the fees', (req) => {
    const many = childCarts(req.body);
    return many ? fees.quoteMany(String(req.user.id), many) : fees.quote(String(req.user.id), String(req.body?.studentId ?? ''), cartOf(req.body));
}));
router.post('/pay', wrap('start the payment', (req) => {
    const many = childCarts(req.body);
    const payerPhone = String(req.body?.payerPhone ?? ''), idempotencyKey = String(req.body?.idempotencyKey ?? '');
    return many
        ? fees.payMany(String(req.user.id), { students: many, payerPhone, idempotencyKey })
        : fees.pay(String(req.user.id), { studentId: String(req.body?.studentId ?? ''), cart: cartOf(req.body), payerPhone, idempotencyKey });
}, 201));
router.get('/status/:reference', wrap('check the payment', (req) => fees.paymentStatus(String(req.params.reference))));

export default router;
