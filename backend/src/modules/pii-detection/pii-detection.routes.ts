import { Router } from 'express';
import {
  authenticateToken,
  requirePermission,
} from '../../middleware/auth.middleware';
import {
  getLatestPiiDetectionHandler,
  getPiiDetectionRunByIdHandler,
  getPiiDetectionSummaryHandler,
  listPiiDetectionResultsHandler,
  listPiiDetectionRunsHandler,
  triggerPiiDetectionScan,
} from './pii-detection.controller';

const router = Router();

router.use(authenticateToken, requirePermission('SCHEMA_SCAN'));

router.post('/scan', triggerPiiDetectionScan);
router.get('/latest', getLatestPiiDetectionHandler);
router.get('/runs', listPiiDetectionRunsHandler);
router.get('/runs/:runId', getPiiDetectionRunByIdHandler);
router.get('/results', listPiiDetectionResultsHandler);
router.get('/summary', getPiiDetectionSummaryHandler);

export default router;
