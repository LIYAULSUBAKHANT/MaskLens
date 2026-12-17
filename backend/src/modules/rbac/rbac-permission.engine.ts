import { findAuthUserById } from '../auth/auth.repository';
import { getUserRolesAndPermissions } from './rbac.repository';
import { EvaluationMode, PermissionEvaluationResult } from './rbac.types';

/**
 * Centralized deny-by-default RBAC Permission Engine.
 *
 * Reads authoritative roles and permissions exclusively from the metadata database
 * for an active user account — never trusting client-supplied roles or claims.
 */
export function evaluateUserPermissions(
  userId: number,
  requiredPermissions: readonly string[],
  mode: EvaluationMode = 'ALL'
): PermissionEvaluationResult {
  const user = findAuthUserById(userId);
  if (!user || user.account_status !== 'ACTIVE') {
    return {
      allowed: false,
      reasonCode: 'UNAUTHENTICATED_OR_INACTIVE',
      roles: [],
      permissions: [],
    };
  }

  const { roles, permissions } = getUserRolesAndPermissions(user.id);

  if (requiredPermissions.length === 0) {
    return {
      allowed: false,
      reasonCode: 'EMPTY_REQUIREMENT_DENIED',
      roles,
      permissions,
    };
  }

  const grantedSet = new Set(permissions.map((p) => p.toUpperCase()));
  const normalizedReq = requiredPermissions.map((p) => p.trim().toUpperCase()).filter(Boolean);

  if (normalizedReq.length === 0) {
    return {
      allowed: false,
      reasonCode: 'EMPTY_REQUIREMENT_DENIED',
      roles,
      permissions,
    };
  }

  const allowed =
    mode === 'ANY'
      ? normalizedReq.some((reqPerm) => grantedSet.has(reqPerm))
      : normalizedReq.every((reqPerm) => grantedSet.has(reqPerm));

  return {
    allowed,
    reasonCode: allowed ? 'ALLOWED' : 'MISSING_REQUIRED_PERMISSION',
    roles,
    permissions,
  };
}

/**
 * Centralized deny-by-default RBAC Role evaluation.
 */
export function evaluateUserRoles(
  userId: number,
  requiredRoles: readonly string[],
  mode: EvaluationMode = 'ANY'
): PermissionEvaluationResult {
  const user = findAuthUserById(userId);
  if (!user || user.account_status !== 'ACTIVE') {
    return {
      allowed: false,
      reasonCode: 'UNAUTHENTICATED_OR_INACTIVE',
      roles: [],
      permissions: [],
    };
  }

  const { roles, permissions } = getUserRolesAndPermissions(user.id);

  if (requiredRoles.length === 0) {
    return {
      allowed: false,
      reasonCode: 'EMPTY_REQUIREMENT_DENIED',
      roles,
      permissions,
    };
  }

  const grantedRoles = new Set(roles.map((r) => r.toUpperCase()));
  const normalizedReq = requiredRoles.map((r) => r.trim().toUpperCase()).filter(Boolean);

  if (normalizedReq.length === 0) {
    return {
      allowed: false,
      reasonCode: 'EMPTY_REQUIREMENT_DENIED',
      roles,
      permissions,
    };
  }

  const allowed =
    mode === 'ALL'
      ? normalizedReq.every((reqRole) => grantedRoles.has(reqRole))
      : normalizedReq.some((reqRole) => grantedRoles.has(reqRole));

  return {
    allowed,
    reasonCode: allowed ? 'ALLOWED' : 'MISSING_REQUIRED_ROLE',
    roles,
    permissions,
  };
}
