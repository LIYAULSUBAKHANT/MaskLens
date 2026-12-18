import { Router } from 'express';
import { getDatabaseHealth } from '../controllers/database.controller';
import { authenticateToken, requirePermission } from '../middleware/auth.middleware';
import adapterRoutes from '../modules/database-adapters/database-adapter.routes';

const router = Router();

router.get(
  '/health',
  authenticateToken,
  requirePermission(
    ['DATASOURCE_MANAGE', 'POLICY_VIEW', 'AUDIT_VIEW', 'SCHEMA_SCAN', 'QUERY_EXECUTE'],
    { mode: 'ANY' }
  ),
  getDatabaseHealth
);
router.use('/adapters', adapterRoutes);

export default router;
