import { Router } from 'express';
import {
  authenticateToken,
  requirePermission,
} from '../../middleware/auth.middleware';
import {
  executeQueryHandler,
  validateQueryHandler,
} from './query-gateway.controller';

const router = Router();

router.post(
  '/validate',
  authenticateToken,
  requirePermission('QUERY_EXECUTE'),
  validateQueryHandler
);

router.post(
  '/execute',
  authenticateToken,
  requirePermission('QUERY_EXECUTE'),
  executeQueryHandler
);

export default router;
