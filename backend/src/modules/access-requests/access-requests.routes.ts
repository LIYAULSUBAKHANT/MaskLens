import { Router } from 'express';
import {
  authenticateToken,
  requirePermission,
} from '../../middleware/auth.middleware';
import {
  approveAccessRequestHandler,
  createAccessRequestHandler,
  getAccessRequestByIdHandler,
  listAccessRequestsHandler,
  rejectAccessRequestHandler,
  revokeAccessRequestHandler,
} from './access-requests.controller';

const router = Router();

router.post('/', authenticateToken, createAccessRequestHandler);
router.get('/', authenticateToken, listAccessRequestsHandler);
router.get('/:id', authenticateToken, getAccessRequestByIdHandler);
router.post(
  '/:id/approve',
  authenticateToken,
  requirePermission('POLICY_MANAGE'),
  approveAccessRequestHandler
);
router.post(
  '/:id/reject',
  authenticateToken,
  requirePermission('POLICY_MANAGE'),
  rejectAccessRequestHandler
);
router.post(
  '/:id/revoke',
  authenticateToken,
  requirePermission('POLICY_MANAGE'),
  revokeAccessRequestHandler
);

export default router;
