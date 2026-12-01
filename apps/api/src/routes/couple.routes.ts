import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { coupleService, CoupleError } from '../services/couple.service';

/** Accountability partners (a Couple, and friends): connected, not merged. See couple.service.ts. */
const router = Router();

const fail = (res: any, error: any) => {
    if (error instanceof CoupleError) return res.status(error.httpStatus).json({ error: error.message, code: error.code });
    console.error('[Couple]', error);
    return res.status(500).json({ error: 'Something went wrong with this connection' });
};

// Public: the invite landing page shows who invited you before sign-in. First name only.
router.get('/preview/:code', async (req: any, res: any) => { try { res.json(await coupleService.preview(req.params.code)); } catch (e) { fail(res, e); } });

router.use(requireAuth);
const guard = (req: any, res: any) => { if (!req.user?.organization_id) { res.status(400).json({ error: 'User organization context missing' }); return false; } return true; };

router.get('/', async (req: any, res: any) => { try { res.json(await coupleService.list(req.user.id)); } catch (e) { fail(res, e); } });
router.post('/', async (req: any, res: any) => { try { if (guard(req, res)) res.status(201).json(await coupleService.create(req.user.id, req.user.organization_id, req.body?.kind)); } catch (e) { fail(res, e); } });
router.post('/join', async (req: any, res: any) => { try { if (guard(req, res)) res.json(await coupleService.join(req.user.id, req.user.organization_id, req.body?.code)); } catch (e) { fail(res, e); } });
router.get('/approvals/pending', async (req: any, res: any) => { try { res.json(await coupleService.pending(req.user.id)); } catch (e) { fail(res, e); } });
router.post('/approvals', async (req: any, res: any) => { try { res.status(201).json(await coupleService.requestApproval(req.user.id, req.body ?? {})); } catch (e) { fail(res, e); } });
router.get('/approvals/:approvalId', async (req: any, res: any) => { try { res.json(await coupleService.approvalDetail(req.user.id, req.params.approvalId)); } catch (e) { fail(res, e); } });
router.post('/approvals/:approvalId/decision', async (req: any, res: any) => { try { res.json(await coupleService.decide(req.user.id, req.params.approvalId, req.body?.decision)); } catch (e) { fail(res, e); } });
router.get('/:id', async (req: any, res: any) => { try { res.json(await coupleService.get(req.user.id, req.params.id)); } catch (e) { fail(res, e); } });
router.put('/:id/share', async (req: any, res: any) => { try { res.json(await coupleService.setShare(req.user.id, req.params.id, { spend: req.body?.spend, income: req.body?.income, grow: req.body?.grow, streak: req.body?.streak })); } catch (e) { fail(res, e); } });
router.get('/:id/grow', async (req: any, res: any) => { try { res.json(await coupleService.partnerGrow(req.user.id, req.params.id)); } catch (e) { fail(res, e); } });
router.get('/:id/grow/actuals', async (req: any, res: any) => { try { res.json(await coupleService.partnerGrowActuals(req.user.id, req.params.id, String(req.query.months || '').split(',').map((m) => m.trim()))); } catch (e) { fail(res, e); } });
router.put('/:id/item-share', async (req: any, res: any) => { try { res.json(await coupleService.setItemShare(req.user.id, req.params.id, req.body?.key, req.body?.level)); } catch (e) { fail(res, e); } });
router.put('/:id/checkin', async (req: any, res: any) => { try { res.json(await coupleService.setCheckin(req.user.id, req.params.id, req.body?.response, req.body?.action)); } catch (e) { fail(res, e); } });
router.put('/:id/protect', async (req: any, res: any) => { try { res.json(await coupleService.setProtection(req.user.id, req.params.id, req.body?.goalId, req.body?.on, req.body?.approvalId)); } catch (e) { fail(res, e); } });
router.delete('/:id', async (req: any, res: any) => { try { res.json(await coupleService.leave(req.user.id, req.params.id, req.query?.approvalId)); } catch (e) { fail(res, e); } });

export default router;
