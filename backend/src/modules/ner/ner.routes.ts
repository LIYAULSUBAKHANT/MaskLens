import { Router } from 'express';
import { authenticateToken, requirePermission } from '../../middleware/auth.middleware';
import { getNerHealthHandler, postNerRedactHandler } from './ner.controller';

const router = Router();

router.get('/health', authenticateToken, requirePermission('POLICY_VIEW'), getNerHealthHandler);
router.post('/redact', authenticateToken, requirePermission('QUERY_EXECUTE'), postNerRedactHandler);

export default router;
