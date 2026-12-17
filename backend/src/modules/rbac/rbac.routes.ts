import { Router } from 'express';
import { authenticateToken, requirePermission } from '../../middleware/auth.middleware';
import {
  assignRolePermissionsHandler,
  assignRoleToUserHandler,
  createCustomRoleHandler,
  getRoleByIdHandler,
  getUserRolesHandler,
  listPermissionsHandler,
  listRbacAuditEventsHandler,
  listRolesHandler,
  removeRoleFromUserHandler,
  updateRoleHandler,
} from './rbac.controller';

const router = Router();

router.get('/roles', authenticateToken, requirePermission('ROLE_MANAGE'), listRolesHandler);
router.get('/roles/:roleId', authenticateToken, requirePermission('ROLE_MANAGE'), getRoleByIdHandler);
router.post('/roles', authenticateToken, requirePermission('ROLE_MANAGE'), createCustomRoleHandler);
router.patch('/roles/:roleId', authenticateToken, requirePermission('ROLE_MANAGE'), updateRoleHandler);

router.put(
  '/roles/:roleId/permissions',
  authenticateToken,
  requirePermission('ROLE_MANAGE'),
  assignRolePermissionsHandler('REPLACE')
);
router.post(
  '/roles/:roleId/permissions',
  authenticateToken,
  requirePermission('ROLE_MANAGE'),
  assignRolePermissionsHandler('ADD')
);

router.get(
  '/permissions',
  authenticateToken,
  requirePermission('ROLE_MANAGE'),
  listPermissionsHandler
);

router.get(
  '/users/:userId/roles',
  authenticateToken,
  requirePermission('ROLE_MANAGE'),
  getUserRolesHandler
);
router.post(
  '/users/:userId/roles',
  authenticateToken,
  requirePermission('ROLE_MANAGE'),
  assignRoleToUserHandler
);
router.delete(
  '/users/:userId/roles/:roleId',
  authenticateToken,
  requirePermission('ROLE_MANAGE'),
  removeRoleFromUserHandler
);

router.get(
  '/audit-events',
  authenticateToken,
  requirePermission('AUDIT_VIEW'),
  listRbacAuditEventsHandler
);

export default router;
