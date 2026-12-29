import { Router } from 'express';
import {
    getScheduledItems,
    getScheduledItemCounts,
    createScheduledItem,
    updateScheduledItem,
    deleteScheduledItem,
    getScheduledItemRuns,
    runScheduledItemNow,
} from '../controllers/schedule.controller';
import { getSuggestions, acceptSuggestion, dismissSuggestion, scanEmails, backfillEmails } from '../controllers/scheduleAuto.controller';
import { requireAuth } from '../middleware/auth';
import { earnsXp } from '../middleware/habitXp';

const router = Router();
router.use(requireAuth);

router.get('/counts', getScheduledItemCounts);
router.get('/suggestions', getSuggestions);
router.post('/suggestions/accept', earnsXp('PLAN'), acceptSuggestion);
router.post('/suggestions/dismiss', dismissSuggestion);
router.post('/scan-emails', scanEmails);
router.post('/backfill-emails', backfillEmails);
router.get('/', getScheduledItems);
router.post('/', earnsXp('PLAN'), createScheduledItem);
router.patch('/:id', earnsXp('PLAN'), updateScheduledItem);
router.delete('/:id', deleteScheduledItem);
router.get('/:id/runs', getScheduledItemRuns);
router.post('/:id/run-now', runScheduledItemNow);

export default router;
