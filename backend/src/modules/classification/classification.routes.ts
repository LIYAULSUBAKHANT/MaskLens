import { Router } from 'express';
import {
  authenticateToken,
  requirePermission,
} from '../../middleware/auth.middleware';
import {
  getClassificationDetailHandler,
  getClassificationHistoryHandler,
  getLatestClassificationHandler,
  listClassificationResultsHandler,
  listPendingReviewHandler,
  listQuarantinedHandler,
  reviewClassificationHandler,
  triggerClassificationRun,
} from './classification.controller';

const router = Router();

router.post('/run', authenticateToken, requirePermission('SCHEMA_SCAN'), triggerClassificationRun);
router.get('/latest', authenticateToken, requirePermission('POLICY_VIEW'), getLatestClassificationHandler);
router.get('/results', authenticateToken, requirePermission('POLICY_VIEW'), listClassificationResultsHandler);
router.get('/quarantined', authenticateToken, requirePermission('POLICY_VIEW'), listQuarantinedHandler);
router.get('/pending-review', authenticateToken, requirePermission('POLICY_VIEW'), listPendingReviewHandler);
router.get('/:id', authenticateToken, requirePermission('POLICY_VIEW'), getClassificationDetailHandler);
router.post(
  '/:id/review',
  authenticateToken,
  requirePermission('CLASSIFICATION_REVIEW'),
  reviewClassificationHandler
);
router.get('/:id/history', authenticateToken, requirePermission('AUDIT_VIEW'), getClassificationHistoryHandler);

export default router;
