import { Router } from 'express';
import { getBudgets, setBudget } from '../controllers/budget.controller';
import { requireAuth, requireRole } from '../middleware/auth';
import { earnsXp } from '../middleware/habitXp';

const router = Router();

router.use(requireAuth);

router.get('/', requireRole(['AUTHORISER', 'ACCOUNTANT', 'ADMIN']), getBudgets);
router.post('/', requireRole(['ACCOUNTANT', 'ADMIN']), earnsXp('BUDGET'), setBudget);

export default router;
