import { Router } from 'express';
import {
  authenticateToken,
  requirePermission,
} from '../../middleware/auth.middleware';
import { executeMaskingHandler } from './masking-execution.controller';

const router = Router();

router.post(
  '/execute',
  authenticateToken,
  requirePermission('QUERY_EXECUTE'),
  executeMaskingHandler
);

export default router;
