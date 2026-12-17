import { Router } from 'express';
import {
  authenticateToken,
  requirePermission,
} from '../middleware/auth.middleware';
import {
  getLatestScanSummary,
  listDiscoveredTables,
  listIndexes,
  listRelationships,
  listTableColumns,
  triggerSchemaScan,
} from '../controllers/schema.controller';

const router = Router();

router.use(authenticateToken, requirePermission('SCHEMA_SCAN'));

router.post('/scan', triggerSchemaScan);
router.get('/latest', getLatestScanSummary);
router.get('/tables', listDiscoveredTables);
router.get('/tables/:tableName/columns', listTableColumns);
router.get('/relationships', listRelationships);
router.get('/indexes', listIndexes);

export default router;
