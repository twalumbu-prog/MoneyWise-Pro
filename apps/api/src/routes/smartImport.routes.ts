import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import * as svc from '../services/smartImport/session.service';

/**
 * Smart Import. Anyone with access to the organisation may import (no approver), on every plan: there is deliberately no
 * role or Enterprise gate here. Everything is scoped to req.user.organization_id.
 */
const router = Router();
router.use(requireAuth);

const handle = (fn: (req: any) => Promise<any>) => async (req: any, res: any) => {
    try {
        const orgId = req.user?.organization_id;
        if (!orgId) return res.status(400).json({ error: 'Choose a workspace first.' });
        res.json(await fn(req));
    } catch (e: any) {
        const status = e instanceof svc.SmartImportError ? e.status : 500;
        if (status === 500) console.error('[SmartImport]', e);
        res.status(status).json({ error: status === 500 ? 'Something went wrong with the import. Your draft is saved; try again.' : e.message });
    }
};
const org = (req: any) => req.user.organization_id as string;

router.get('/', handle((req) => svc.listSessions(org(req))));
router.post('/', handle((req) => svc.createSession(org(req), req.user.id, req.body ?? {})));
router.get('/figures/summary', handle((req) => svc.figuresSummary(org(req))));
router.get('/figures', handle((req) => svc.listFigures(org(req), { from: req.query.from || null, to: req.query.to || null })));
router.delete('/batches/:batchId', handle((req) => svc.undoImport(org(req), req.user.id, req.params.batchId)));
router.get('/:id', handle((req) => svc.getSession(org(req), req.params.id)));
router.post('/:id/changes', handle((req) => svc.applyChanges(org(req), req.params.id, req.body?.ops, { label: req.body?.label ?? null, by: req.body?.chatId ? 'assistant' : 'you', chatId: req.body?.chatId ?? null })));
router.post('/:id/undo', handle((req) => svc.undoChange(org(req), req.params.id, String(req.body?.logId || ''))));
router.post('/:id/chat', handle((req) => svc.chat(org(req), req.params.id, String(req.body?.message || ''))));
router.post('/:id/chat/:chatId/dismiss', handle((req) => svc.dismissProposal(org(req), req.params.id, req.params.chatId)));
router.post('/:id/suggestions', handle((req) => svc.refreshSuggestions(org(req), req.params.id)));
router.post('/:id/commit', handle((req) => svc.commit(org(req), req.user.id, req.params.id, { mode: req.body?.mode === 'all' ? 'all' : 'ready', batchId: req.body?.batchId ?? null })));
router.delete('/:id', handle((req) => svc.discard(org(req), req.params.id)));

export default router;
