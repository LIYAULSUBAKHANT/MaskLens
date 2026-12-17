import { Router } from 'express';
import {
  authenticateToken,
  requirePermission,
} from '../../middleware/auth.middleware';
import {
  getAdapterCapabilitiesHandler,
  getAdapterHealthByIdHandler,
  getAllAdaptersHealthHandler,
  listAdaptersHandler,
} from './database-adapter.controller';

const router = Router();

router.get('/', authenticateToken, requirePermission('DATASOURCE_MANAGE'), listAdaptersHandler);
router.get(
  '/health',
  authenticateToken,
  requirePermission('DATASOURCE_MANAGE'),
  getAllAdaptersHealthHandler
);
router.get(
  '/:connectionId/health',
  authenticateToken,
  requirePermission('DATASOURCE_MANAGE'),
  getAdapterHealthByIdHandler
);
router.get(
  '/:connectionId/capabilities',
  authenticateToken,
  requirePermission('DATASOURCE_MANAGE'),
  getAdapterCapabilitiesHandler
);

export default router;
