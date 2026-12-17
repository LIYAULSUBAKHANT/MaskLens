import {
  InvalidInputError,
  ResourceNotFoundError,
  ScanConflictError,
} from '../../services/schema-scanner.service';
import { findAuthUserById } from '../auth/auth.repository';
import { ForbiddenError } from '../auth/auth.service';
import { evaluateUserPermissions } from './rbac-permission.engine';
import {
  assignRoleToUserTransaction,
  countOtherActiveAdmins,
  createCustomRoleTransaction,
  findAllPermissions,
  findAllRoles,
  findPermissionsByCodes,
  findRoleById,
  findRoleByName,
  findUserRbacSummary,
  listRbacAuditEventRecords,
  removeRoleFromUserTransaction,
  setRolePermissionsTransaction,
  updateRoleTransaction,
} from './rbac.repository';
import {
  RbacActorContext,
  RbacAuditEventRecord,
  RbacPermissionRecord,
  RbacRoleRecord,
  UserRbacSummary,
} from './rbac.types';

const ROLE_NAME_REGEX = /^[A-Z0-9_]{2,50}$/;
const PROTECTED_ADMIN_PERMISSIONS = ['USER_MANAGE', 'ROLE_MANAGE'] as const;

function assertActorHasRoleManagePermission(actor: RbacActorContext): void {
  const decision = evaluateUserPermissions(actor.userId, ['ROLE_MANAGE']);
  if (!decision.allowed) {
    throw new ForbiddenError('ROLE_MANAGE permission is required for RBAC administration.');
  }
}

function normalizeAndResolvePermissions(rawCodes: readonly string[]): RbacPermissionRecord[] {
  const normalizedCodes = Array.from(
    new Set(
      rawCodes
        .map((c) => (typeof c === 'string' ? c.trim().toUpperCase() : ''))
        .filter((c) => c.length > 0)
    )
  );

  if (normalizedCodes.length === 0) {
    return [];
  }

  const found = findPermissionsByCodes(normalizedCodes);
  const foundSet = new Set(found.map((p) => p.code.toUpperCase()));
  const unknownCodes = normalizedCodes.filter((code) => !foundSet.has(code));

  if (unknownCodes.length > 0) {
    throw new InvalidInputError(
      `Unknown RBAC permission code(s): ${unknownCodes.join(', ')}.`
    );
  }

  return found;
}

export function listRoles(): RbacRoleRecord[] {
  return findAllRoles();
}

export function getRoleById(roleId: number): RbacRoleRecord {
  if (!Number.isInteger(roleId) || roleId <= 0) {
    throw new InvalidInputError('Invalid role id. Expected a positive integer.');
  }
  const role = findRoleById(roleId);
  if (!role) {
    throw new ResourceNotFoundError(`RBAC role ${roleId} was not found.`);
  }
  return role;
}

export function listPermissions(): RbacPermissionRecord[] {
  return findAllPermissions();
}

export function createCustomRole(input: {
  name: string;
  description?: string;
  permissionCodes?: readonly string[];
  actor: RbacActorContext;
}): RbacRoleRecord {
  assertActorHasRoleManagePermission(input.actor);

  const normalizedName = input.name.trim().toUpperCase();
  if (!ROLE_NAME_REGEX.test(normalizedName)) {
    throw new InvalidInputError(
      'Role name must be 2–50 uppercase characters using A–Z, 0–9, or underscores.'
    );
  }

  if (findRoleByName(normalizedName)) {
    throw new ScanConflictError(`Role "${normalizedName}" already exists.`);
  }

  const description = (input.description ?? '').trim();
  if (description.length > 300) {
    throw new InvalidInputError('Role description must not exceed 300 characters.');
  }

  const resolvedPerms = normalizeAndResolvePermissions(input.permissionCodes ?? []);

  return createCustomRoleTransaction({
    name: normalizedName,
    description,
    permissionIds: resolvedPerms.map((p) => p.id),
    permissionCodes: resolvedPerms.map((p) => p.code),
    actor: input.actor,
  });
}

export function updateRole(input: {
  roleId: number;
  name?: string;
  description?: string;
  actor: RbacActorContext;
}): RbacRoleRecord {
  assertActorHasRoleManagePermission(input.actor);

  const existing = getRoleById(input.roleId);
  let nextName = existing.name;

  if (typeof input.name === 'string' && input.name.trim().length > 0) {
    const candidateName = input.name.trim().toUpperCase();
    if (!ROLE_NAME_REGEX.test(candidateName)) {
      throw new InvalidInputError(
        'Role name must be 2–50 uppercase characters using A–Z, 0–9, or underscores.'
      );
    }
    if (existing.isSystem && candidateName !== existing.name.toUpperCase()) {
      throw new ScanConflictError(`System role "${existing.name}" cannot be renamed.`);
    }
    if (candidateName !== existing.name.toUpperCase()) {
      const conflict = findRoleByName(candidateName);
      if (conflict && conflict.id !== existing.id) {
        throw new ScanConflictError(`Role "${candidateName}" already exists.`);
      }
    }
    nextName = candidateName;
  }

  const nextDescription =
    typeof input.description === 'string' ? input.description.trim() : existing.description;
  if (nextDescription.length > 300) {
    throw new InvalidInputError('Role description must not exceed 300 characters.');
  }

  return updateRoleTransaction({
    roleId: existing.id,
    name: nextName,
    description: nextDescription,
    previousName: existing.name,
    previousDescription: existing.description,
    actor: input.actor,
  });
}

export function assignPermissionsToRole(input: {
  roleId: number;
  permissionCodes: readonly string[];
  mode: 'REPLACE' | 'ADD';
  actor: RbacActorContext;
}): RbacRoleRecord {
  assertActorHasRoleManagePermission(input.actor);

  const existing = getRoleById(input.roleId);
  const resolvedPerms = normalizeAndResolvePermissions(input.permissionCodes);

  if (input.mode === 'ADD' && resolvedPerms.length === 0) {
    throw new InvalidInputError('At least one valid permission code is required.');
  }

  if (existing.name.toUpperCase() === 'ADMIN' && input.mode === 'REPLACE') {
    const nextCodeSet = new Set(resolvedPerms.map((p) => p.code.toUpperCase()));
    for (const critical of PROTECTED_ADMIN_PERMISSIONS) {
      if (!nextCodeSet.has(critical)) {
        throw new ScanConflictError(
          `System ADMIN role must retain critical administrative permission "${critical}".`
        );
      }
    }
  }

  return setRolePermissionsTransaction({
    roleId: existing.id,
    roleName: existing.name,
    mode: input.mode,
    permissionIds: resolvedPerms.map((p) => p.id),
    permissionCodes: resolvedPerms.map((p) => p.code),
    previousPermissions: existing.permissions,
    actor: input.actor,
  });
}

export function getUserRbacDetails(userId: number): UserRbacSummary {
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new InvalidInputError('Invalid user id. Expected a positive integer.');
  }
  const summary = findUserRbacSummary(userId);
  if (!summary) {
    throw new ResourceNotFoundError(`User ${userId} was not found.`);
  }
  return summary;
}

export function assignRoleToUser(input: {
  userId: number;
  roleId?: number;
  roleName?: string;
  actor: RbacActorContext;
}): UserRbacSummary {
  assertActorHasRoleManagePermission(input.actor);

  if (!Number.isInteger(input.userId) || input.userId <= 0) {
    throw new InvalidInputError('Invalid user id. Expected a positive integer.');
  }

  const targetUser = findAuthUserById(input.userId);
  if (!targetUser) {
    throw new ResourceNotFoundError(`User ${input.userId} was not found.`);
  }

  let role: RbacRoleRecord | null = null;
  if (input.roleId !== undefined) {
    if (!Number.isInteger(input.roleId) || input.roleId <= 0) {
      throw new InvalidInputError('Invalid roleId. Expected a positive integer.');
    }
    role = findRoleById(input.roleId);
  } else if (typeof input.roleName === 'string' && input.roleName.trim().length > 0) {
    role = findRoleByName(input.roleName);
  } else {
    throw new InvalidInputError('Either roleId or roleName is required.');
  }

  if (!role) {
    throw new ResourceNotFoundError('Requested RBAC role was not found.');
  }

  return assignRoleToUserTransaction({
    userId: targetUser.id,
    username: targetUser.username,
    roleId: role.id,
    roleName: role.name,
    actor: input.actor,
  });
}

export function removeRoleFromUser(input: {
  userId: number;
  roleId: number;
  actor: RbacActorContext;
}): UserRbacSummary {
  assertActorHasRoleManagePermission(input.actor);

  if (!Number.isInteger(input.userId) || input.userId <= 0) {
    throw new InvalidInputError('Invalid user id. Expected a positive integer.');
  }
  if (!Number.isInteger(input.roleId) || input.roleId <= 0) {
    throw new InvalidInputError('Invalid role id. Expected a positive integer.');
  }

  const targetUser = findAuthUserById(input.userId);
  if (!targetUser) {
    throw new ResourceNotFoundError(`User ${input.userId} was not found.`);
  }

  const role = findRoleById(input.roleId);
  if (!role) {
    throw new ResourceNotFoundError(`RBAC role ${input.roleId} was not found.`);
  }

  // Last-admin protection: never allow removing ADMIN from the last active administrator
  if (role.name.toUpperCase() === 'ADMIN') {
    const otherActiveAdmins = countOtherActiveAdmins(targetUser.id);
    if (otherActiveAdmins === 0) {
      throw new ScanConflictError(
        'Cannot remove the ADMIN role from the last active administrator.'
      );
    }
  }

  return removeRoleFromUserTransaction({
    userId: targetUser.id,
    username: targetUser.username,
    roleId: role.id,
    roleName: role.name,
    actor: input.actor,
  });
}

export function listRbacAuditEvents(rawLimit?: number): RbacAuditEventRecord[] {
  const limit =
    rawLimit !== undefined && Number.isInteger(rawLimit) && rawLimit > 0 && rawLimit <= 500
      ? rawLimit
      : 100;
  return listRbacAuditEventRecords(limit);
}
