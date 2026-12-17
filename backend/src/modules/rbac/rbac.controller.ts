import { Request, Response } from 'express';
import {
  InvalidInputError,
  ResourceNotFoundError,
  ScanConflictError,
} from '../../services/schema-scanner.service';
import { ForbiddenError, UnauthorizedError } from '../auth/auth.service';
import {
  assignPermissionsToRole,
  assignRoleToUser,
  createCustomRole,
  getRoleById,
  getUserRbacDetails,
  listPermissions,
  listRbacAuditEvents,
  listRoles,
  removeRoleFromUser,
  updateRole,
} from './rbac.service';
import { RbacActorContext } from './rbac.types';

function handleRbacError(err: unknown, res: Response): void {
  if (err instanceof InvalidInputError) {
    res.status(400).json({ success: false, message: err.message });
    return;
  }
  if (err instanceof UnauthorizedError) {
    res.status(401).json({ success: false, message: err.message });
    return;
  }
  if (err instanceof ForbiddenError) {
    res.status(403).json({ success: false, message: err.message });
    return;
  }
  if (err instanceof ResourceNotFoundError) {
    res.status(404).json({ success: false, message: err.message });
    return;
  }
  if (err instanceof ScanConflictError) {
    res.status(409).json({ success: false, message: err.message });
    return;
  }

  const safeMsg = err instanceof Error ? err.message : 'Unexpected RBAC error';
  console.error(`[MaskLens] RBAC controller error: ${safeMsg}`);
  res.status(500).json({ success: false, message: 'RBAC operation failed.' });
}

function requireTrustedActor(req: Request): RbacActorContext {
  if (!req.authUser) {
    throw new UnauthorizedError('Authentication required.');
  }
  return {
    userId: req.authUser.userId,
    username: req.authUser.username,
  };
}

export function listRolesHandler(_req: Request, res: Response): void {
  try {
    const roles = listRoles();
    res.status(200).json({
      success: true,
      count: roles.length,
      data: roles,
    });
  } catch (err) {
    handleRbacError(err, res);
  }
}

export function getRoleByIdHandler(req: Request, res: Response): void {
  try {
    const roleId = Number(req.params.roleId);
    const role = getRoleById(roleId);
    res.status(200).json({
      success: true,
      data: role,
    });
  } catch (err) {
    handleRbacError(err, res);
  }
}

export function createCustomRoleHandler(req: Request, res: Response): void {
  try {
    const actor = requireTrustedActor(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    if (typeof body.name !== 'string' || !body.name.trim()) {
      throw new InvalidInputError('Role name is required.');
    }

    const permissionCodes = Array.isArray(body.permissionCodes)
      ? body.permissionCodes.filter((item): item is string => typeof item === 'string')
      : [];

    const role = createCustomRole({
      name: body.name,
      description: typeof body.description === 'string' ? body.description : '',
      permissionCodes,
      actor,
    });

    res.status(201).json({
      success: true,
      message: 'Custom RBAC role created',
      data: role,
    });
  } catch (err) {
    handleRbacError(err, res);
  }
}

export function updateRoleHandler(req: Request, res: Response): void {
  try {
    const actor = requireTrustedActor(req);
    const roleId = Number(req.params.roleId);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    const role = updateRole({
      roleId,
      name: typeof body.name === 'string' ? body.name : undefined,
      description: typeof body.description === 'string' ? body.description : undefined,
      actor,
    });

    res.status(200).json({
      success: true,
      message: 'RBAC role updated',
      data: role,
    });
  } catch (err) {
    handleRbacError(err, res);
  }
}

export function listPermissionsHandler(_req: Request, res: Response): void {
  try {
    const permissions = listPermissions();
    res.status(200).json({
      success: true,
      count: permissions.length,
      data: permissions,
    });
  } catch (err) {
    handleRbacError(err, res);
  }
}

export function assignRolePermissionsHandler(mode: 'REPLACE' | 'ADD') {
  return (req: Request, res: Response): void => {
    try {
      const actor = requireTrustedActor(req);
      const roleId = Number(req.params.roleId);
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;

      if (!Array.isArray(body.permissionCodes)) {
        throw new InvalidInputError('permissionCodes must be an array of permission strings.');
      }

      const permissionCodes = body.permissionCodes.filter(
        (item): item is string => typeof item === 'string'
      );

      const updated = assignPermissionsToRole({
        roleId,
        permissionCodes,
        mode,
        actor,
      });

      res.status(200).json({
        success: true,
        message: 'Role permissions updated',
        data: updated,
      });
    } catch (err) {
      handleRbacError(err, res);
    }
  };
}

export function getUserRolesHandler(req: Request, res: Response): void {
  try {
    const userId = Number(req.params.userId);
    const summary = getUserRbacDetails(userId);
    res.status(200).json({
      success: true,
      data: summary,
    });
  } catch (err) {
    handleRbacError(err, res);
  }
}

export function assignRoleToUserHandler(req: Request, res: Response): void {
  try {
    const actor = requireTrustedActor(req);
    const userId = Number(req.params.userId);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    const roleId =
      typeof body.roleId === 'number'
        ? body.roleId
        : typeof body.roleId === 'string' && body.roleId.trim() !== ''
          ? Number(body.roleId)
          : undefined;

    const roleName = typeof body.roleName === 'string' ? body.roleName : undefined;

    const summary = assignRoleToUser({
      userId,
      roleId,
      roleName,
      actor,
    });

    res.status(200).json({
      success: true,
      message: 'Role assigned to user',
      data: summary,
    });
  } catch (err) {
    handleRbacError(err, res);
  }
}

export function removeRoleFromUserHandler(req: Request, res: Response): void {
  try {
    const actor = requireTrustedActor(req);
    const userId = Number(req.params.userId);
    const roleId = Number(req.params.roleId);

    const summary = removeRoleFromUser({
      userId,
      roleId,
      actor,
    });

    res.status(200).json({
      success: true,
      message: 'Role removed from user',
      data: summary,
    });
  } catch (err) {
    handleRbacError(err, res);
  }
}

export function listRbacAuditEventsHandler(req: Request, res: Response): void {
  try {
    const rawLimit = req.query.limit ? Number(req.query.limit) : undefined;
    const events = listRbacAuditEvents(rawLimit);
    res.status(200).json({
      success: true,
      count: events.length,
      data: events,
    });
  } catch (err) {
    handleRbacError(err, res);
  }
}
