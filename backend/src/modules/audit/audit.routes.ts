import { Router } from 'express';
import {
  authenticateToken,
  requirePermission,
} from '../../middleware/auth.middleware';
import {
  getAuditEventByIdHandler,
  listAuditEventsHandler,
  verifyAuditChainHandler,
} from './audit.controller';

const router = Router();

router.get('/events', authenticateToken, requirePermission('AUDIT_VIEW'), listAuditEventsHandler);
router.get('/events/:id', authenticateToken, requirePermission('AUDIT_VIEW'), getAuditEventByIdHandler);
router.get('/verify', authenticateToken, requirePermission('AUDIT_VERIFY'), verifyAuditChainHandler);

export default router;
