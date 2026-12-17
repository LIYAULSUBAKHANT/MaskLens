import { Router } from 'express';
import {
  authenticateToken,
  requirePermission,
} from '../../middleware/auth.middleware';
import {
  activatePolicyHandler,
  createPolicyHandler,
  createStrategyHandler,
  deactivatePolicyHandler,
  evaluatePolicyHandler,
  getPolicyByIdHandler,
  getPolicyVersionsHandler,
  getStrategyByIdHandler,
  listPoliciesHandler,
  listPolicyAuditEventsHandler,
  listStrategiesHandler,
  updatePolicyHandler,
  updateStrategyHandler,
} from './policy.controller';

const router = Router();

// Strategy management routes (registered before /:id to avoid path capture)
router.get('/strategies', authenticateToken, requirePermission('POLICY_VIEW'), listStrategiesHandler);
router.get(
  '/strategies/:id',
  authenticateToken,
  requirePermission('POLICY_VIEW'),
  getStrategyByIdHandler
);
router.post(
  '/strategies',
  authenticateToken,
  requirePermission('POLICY_MANAGE'),
  createStrategyHandler
);
router.patch(
  '/strategies/:id',
  authenticateToken,
  requirePermission('POLICY_MANAGE'),
  updateStrategyHandler
);

// Audit & Evaluation routes (registered before /:id)
router.get(
  '/audit-events',
  authenticateToken,
  requirePermission('AUDIT_VIEW'),
  listPolicyAuditEventsHandler
);
router.post(
  '/evaluate',
  authenticateToken,
  requirePermission('POLICY_VIEW'),
  evaluatePolicyHandler
);

// Policy CRUD, activation, and immutable version history
router.get('/', authenticateToken, requirePermission('POLICY_VIEW'), listPoliciesHandler);
router.get('/:id', authenticateToken, requirePermission('POLICY_VIEW'), getPolicyByIdHandler);
router.get(
  '/:id/versions',
  authenticateToken,
  requirePermission('POLICY_VIEW'),
  getPolicyVersionsHandler
);
router.post('/', authenticateToken, requirePermission('POLICY_MANAGE'), createPolicyHandler);
router.patch('/:id', authenticateToken, requirePermission('POLICY_MANAGE'), updatePolicyHandler);
router.post(
  '/:id/activate',
  authenticateToken,
  requirePermission('POLICY_MANAGE'),
  activatePolicyHandler
);
router.post(
  '/:id/deactivate',
  authenticateToken,
  requirePermission('POLICY_MANAGE'),
  deactivatePolicyHandler
);

export default router;
