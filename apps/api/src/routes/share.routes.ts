import { Router } from 'express';
import { SHARE_TOKEN, sharePage } from '../services/shareCard.service';

/** Public: the page a shared link opens. See shareCard.service.ts. */
const router = Router();
router.get('/:token', (req, res) => {
    const token = String(req.params.token);
    if (!SHARE_TOKEN.test(token)) return res.status(404).send('Not found');
    res.set('Content-Type', 'text/html; charset=utf-8').set('Cache-Control', 'public, max-age=300').send(sharePage(token));
});
export default router;
