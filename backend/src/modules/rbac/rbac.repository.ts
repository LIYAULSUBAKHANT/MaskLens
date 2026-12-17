import { getMetadataDatabase } from '../../config/database';
import { recordCriticalAuditEvent } from '../audit/audit.service';
import {
  RbacActorContext,
  RbacAuditEventRecord,
  RbacPermissionRecord,
  RbacRoleRecord,
  UserRbacSummary,
} from './rbac.types';

interface RbacRoleRow {
  id: number;
  name: string;
  description: string;
  is_system: number;
  created_at: string;
  updated_at: string;
}

interface RbacPermissionRow {
  id: number;
  code: string;
  description: string;
  category: string;
  created_at: string;
}

interface RbacAuditRow {
  id: number;
  event_type: string;
  actor_user_id: number | null;
  actor_username: string;
  target_type: string;
  target_id: number;
  target_name: string;
  details: string;
  created_at: string;
}

function mapRoleRow(row: RbacRoleRow, permissions: string[]): RbacRoleRecord {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    isSystem: row.is_system === 1,
    permissions,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPermissionRow(row: RbacPermissionRow): RbacPermissionRecord {
  return {
    id: row.id,
    code: row.code,
    description: row.description,
    category: row.category,
    createdAt: row.created_at,
  };
}

export function findAllPermissions(): RbacPermissionRecord[] {
  const db = getMetadataDatabase();
  const rows = db
    .prepare<[], RbacPermissionRow>('SELECT * FROM rbac_permissions ORDER BY category ASC, code ASC')
    .all();
  return rows.map(mapPermissionRow);
}

export function findPermissionsByCodes(codes: readonly string[]): RbacPermissionRecord[] {
  if (codes.length === 0) {
    return [];
  }
  const db = getMetadataDatabase();
  const placeholders = codes.map(() => '? COLLATE NOCASE').join(', ');
  const rows = db
    .prepare<string[], RbacPermissionRow>(
      `SELECT * FROM rbac_permissions WHERE code IN (${placeholders}) ORDER BY code ASC`
    )
    .all(...codes);
  return rows.map(mapPermissionRow);
}

export function findRolePermissions(roleId: number): string[] {
  const db = getMetadataDatabase();
  const rows = db
    .prepare<[number], { code: string }>(
      `SELECT p.code
       FROM rbac_permissions p
       INNER JOIN rbac_role_permissions rp ON rp.permission_id = p.id
       WHERE rp.role_id = ?
       ORDER BY p.code ASC`
    )
    .all(roleId);
  return rows.map((r) => r.code);
}

export function findAllRoles(): RbacRoleRecord[] {
  const db = getMetadataDatabase();
  const roleRows = db
    .prepare<[], RbacRoleRow>('SELECT * FROM rbac_roles ORDER BY is_system DESC, name ASC')
    .all();

  const permLinks = db
    .prepare<[], { role_id: number; code: string }>(
      `SELECT rp.role_id, p.code
       FROM rbac_role_permissions rp
       INNER JOIN rbac_permissions p ON p.id = rp.permission_id
       ORDER BY p.code ASC`
    )
    .all();

  const permMap = new Map<number, string[]>();
  for (const link of permLinks) {
    const existing = permMap.get(link.role_id) ?? [];
    existing.push(link.code);
    permMap.set(link.role_id, existing);
  }

  return roleRows.map((row) => mapRoleRow(row, permMap.get(row.id) ?? []));
}

export function findRoleById(roleId: number): RbacRoleRecord | null {
  const db = getMetadataDatabase();
  const row = db
    .prepare<[number], RbacRoleRow>('SELECT * FROM rbac_roles WHERE id = ? LIMIT 1')
    .get(roleId);
  if (!row) {
    return null;
  }
  return mapRoleRow(row, findRolePermissions(row.id));
}

export function findRoleByName(name: string): RbacRoleRecord | null {
  const db = getMetadataDatabase();
  const row = db
    .prepare<[string], RbacRoleRow>('SELECT * FROM rbac_roles WHERE name = ? COLLATE NOCASE LIMIT 1')
    .get(name.trim());
  if (!row) {
    return null;
  }
  return mapRoleRow(row, findRolePermissions(row.id));
}

export function findRolesByNames(names: readonly string[]): RbacRoleRecord[] {
  if (names.length === 0) {
    return [];
  }
  const db = getMetadataDatabase();
  const placeholders = names.map(() => '? COLLATE NOCASE').join(', ');
  const rows = db
    .prepare<string[], RbacRoleRow>(
      `SELECT * FROM rbac_roles WHERE name IN (${placeholders}) ORDER BY name ASC`
    )
    .all(...names);
  return rows.map((row) => mapRoleRow(row, findRolePermissions(row.id)));
}

export function getUserRolesAndPermissions(userId: number): {
  roles: string[];
  permissions: string[];
} {
  const db = getMetadataDatabase();
  const roleRows = db
    .prepare<[number], { name: string }>(
      `SELECT r.name
       FROM rbac_roles r
       INNER JOIN rbac_user_roles ur ON ur.role_id = r.id
       WHERE ur.user_id = ?
       ORDER BY r.name ASC`
    )
    .all(userId);

  const permRows = db
    .prepare<[number], { code: string }>(
      `SELECT DISTINCT p.code
       FROM rbac_permissions p
       INNER JOIN rbac_role_permissions rp ON rp.permission_id = p.id
       INNER JOIN rbac_user_roles ur ON ur.role_id = rp.role_id
       WHERE ur.user_id = ?
       ORDER BY p.code ASC`
    )
    .all(userId);

  return {
    roles: roleRows.map((r) => r.name),
    permissions: permRows.map((p) => p.code),
  };
}

export function findUserRbacSummary(userId: number): UserRbacSummary | null {
  const db = getMetadataDatabase();
  const userRow = db
    .prepare<[number], { id: number; username: string }>(
      'SELECT id, username FROM auth_users WHERE id = ? LIMIT 1'
    )
    .get(userId);

  if (!userRow) {
    return null;
  }

  const assignedRoles = db
    .prepare<
      [number],
      {
        id: number;
        name: string;
        is_system: number;
        assigned_by: string | null;
        assigned_at: string;
      }
    >(
      `SELECT r.id, r.name, r.is_system, ur.assigned_by, ur.assigned_at
       FROM rbac_roles r
       INNER JOIN rbac_user_roles ur ON ur.role_id = r.id
       WHERE ur.user_id = ?
       ORDER BY r.name ASC`
    )
    .all(userId);

  const { permissions } = getUserRolesAndPermissions(userId);

  return {
    userId: userRow.id,
    username: userRow.username,
    roles: assignedRoles.map((r) => ({
      id: r.id,
      name: r.name,
      isSystem: r.is_system === 1,
      assignedBy: r.assigned_by,
      assignedAt: r.assigned_at,
    })),
    permissions,
  };
}

export function countOtherActiveAdmins(excludedUserId: number): number {
  const db = getMetadataDatabase();
  const row = db
    .prepare<[number], { cnt: number }>(
      `SELECT COUNT(DISTINCT u.id) AS cnt
       FROM auth_users u
       INNER JOIN rbac_user_roles ur ON ur.user_id = u.id
       INNER JOIN rbac_roles r ON r.id = ur.role_id
       WHERE r.name = 'ADMIN' COLLATE NOCASE
         AND u.account_status = 'ACTIVE'
         AND u.id <> ?`
    )
    .get(excludedUserId);
  return row?.cnt ?? 0;
}

export function countOtherAdminsTotal(excludedUserId: number): number {
  const db = getMetadataDatabase();
  const row = db
    .prepare<[number], { cnt: number }>(
      `SELECT COUNT(DISTINCT u.id) AS cnt
       FROM auth_users u
       INNER JOIN rbac_user_roles ur ON ur.user_id = u.id
       INNER JOIN rbac_roles r ON r.id = ur.role_id
       WHERE r.name = 'ADMIN' COLLATE NOCASE
         AND u.id <> ?`
    )
    .get(excludedUserId);
  return row?.cnt ?? 0;
}

function insertRbacAuditEvent(params: {
  eventType: string;
  actor: RbacActorContext;
  targetType: 'ROLE' | 'USER';
  targetId: number;
  targetName: string;
  details: Record<string, unknown>;
}): void {
  const db = getMetadataDatabase();
  db.prepare<[string, number | null, string, string, number, string, string]>(
    `INSERT INTO rbac_audit_events (
      event_type,
      actor_user_id,
      actor_username,
      target_type,
      target_id,
      target_name,
      details
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.eventType,
    params.actor.userId > 0 ? params.actor.userId : null,
    params.actor.username,
    params.targetType,
    params.targetId,
    params.targetName,
    JSON.stringify(params.details)
  );

  recordCriticalAuditEvent({
    actorUserId: params.actor.userId > 0 ? params.actor.userId : null,
    eventType: 'RBAC',
    action: params.eventType,
    resourceType: params.targetType,
    resourceId: String(params.targetId),
    outcome: 'SUCCESS',
    metadata: {
      targetName: params.targetName,
      ...params.details,
    },
  });
}

export function createCustomRoleTransaction(params: {
  name: string;
  description: string;
  permissionIds: number[];
  permissionCodes: string[];
  actor: RbacActorContext;
}): RbacRoleRecord {
  const db = getMetadataDatabase();
  const tx = db.transaction((): number => {
    const insertRes = db
      .prepare<[string, string]>(
        `INSERT INTO rbac_roles (name, description, is_system) VALUES (?, ?, 0)`
      )
      .run(params.name, params.description);

    const roleId = Number(insertRes.lastInsertRowid);
    const linkStmt = db.prepare<[number, number, string]>(
      `INSERT OR IGNORE INTO rbac_role_permissions (role_id, permission_id, assigned_by)
       VALUES (?, ?, ?)`
    );
    for (const permId of params.permissionIds) {
      linkStmt.run(roleId, permId, params.actor.username);
    }

    insertRbacAuditEvent({
      eventType: 'ROLE_CREATED',
      actor: params.actor,
      targetType: 'ROLE',
      targetId: roleId,
      targetName: params.name,
      details: {
        description: params.description,
        permissions: params.permissionCodes,
      },
    });

    return roleId;
  });

  const newId = tx();
  const created = findRoleById(newId);
  if (!created) {
    throw new Error('Failed to retrieve newly created RBAC role.');
  }
  return created;
}

export function updateRoleTransaction(params: {
  roleId: number;
  name: string;
  description: string;
  previousName: string;
  previousDescription: string;
  actor: RbacActorContext;
}): RbacRoleRecord {
  const db = getMetadataDatabase();
  const tx = db.transaction(() => {
    db.prepare<[string, string, number]>(
      `UPDATE rbac_roles
       SET name = ?, description = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(params.name, params.description, params.roleId);

    insertRbacAuditEvent({
      eventType: 'ROLE_UPDATED',
      actor: params.actor,
      targetType: 'ROLE',
      targetId: params.roleId,
      targetName: params.name,
      details: {
        previousName: params.previousName,
        newName: params.name,
        previousDescription: params.previousDescription,
        newDescription: params.description,
      },
    });
  });

  tx();
  const updated = findRoleById(params.roleId);
  if (!updated) {
    throw new Error('Failed to reload updated RBAC role.');
  }
  return updated;
}

export function setRolePermissionsTransaction(params: {
  roleId: number;
  roleName: string;
  mode: 'REPLACE' | 'ADD';
  permissionIds: number[];
  permissionCodes: string[];
  previousPermissions: string[];
  actor: RbacActorContext;
}): RbacRoleRecord {
  const db = getMetadataDatabase();
  const tx = db.transaction(() => {
    if (params.mode === 'REPLACE') {
      db.prepare<[number]>('DELETE FROM rbac_role_permissions WHERE role_id = ?').run(params.roleId);
    }

    const linkStmt = db.prepare<[number, number, string]>(
      `INSERT OR IGNORE INTO rbac_role_permissions (role_id, permission_id, assigned_by)
       VALUES (?, ?, ?)`
    );
    for (const permId of params.permissionIds) {
      linkStmt.run(params.roleId, permId, params.actor.username);
    }

    db.prepare<[number]>(`UPDATE rbac_roles SET updated_at = datetime('now') WHERE id = ?`).run(
      params.roleId
    );

    const updatedPerms = findRolePermissions(params.roleId);
    insertRbacAuditEvent({
      eventType: 'ROLE_PERMISSIONS_UPDATED',
      actor: params.actor,
      targetType: 'ROLE',
      targetId: params.roleId,
      targetName: params.roleName,
      details: {
        mode: params.mode,
        previousPermissions: params.previousPermissions,
        updatedPermissions: updatedPerms,
      },
    });
  });

  tx();
  const updated = findRoleById(params.roleId);
  if (!updated) {
    throw new Error('Failed to reload RBAC role after permission update.');
  }
  return updated;
}

function syncUserIsAdminFlag(userId: number): void {
  const db = getMetadataDatabase();
  const hasAdminRole = db
    .prepare<[number], { cnt: number }>(
      `SELECT COUNT(*) AS cnt
       FROM rbac_user_roles ur
       INNER JOIN rbac_roles r ON r.id = ur.role_id
       WHERE ur.user_id = ? AND r.name = 'ADMIN' COLLATE NOCASE`
    )
    .get(userId);

  const isAdminInt = (hasAdminRole?.cnt ?? 0) > 0 ? 1 : 0;
  db.prepare<[number, number]>(
    `UPDATE auth_users SET is_admin = ?, updated_at = datetime('now') WHERE id = ?`
  ).run(isAdminInt, userId);
}

export function assignRoleToUserTransaction(params: {
  userId: number;
  username: string;
  roleId: number;
  roleName: string;
  actor: RbacActorContext;
}): UserRbacSummary {
  const db = getMetadataDatabase();
  const tx = db.transaction(() => {
    const res = db
      .prepare<[number, number, string]>(
        `INSERT OR IGNORE INTO rbac_user_roles (user_id, role_id, assigned_by)
         VALUES (?, ?, ?)`
      )
      .run(params.userId, params.roleId, params.actor.username);

    syncUserIsAdminFlag(params.userId);

    if (res.changes > 0) {
      insertRbacAuditEvent({
        eventType: 'USER_ROLE_ASSIGNED',
        actor: params.actor,
        targetType: 'USER',
        targetId: params.userId,
        targetName: params.username,
        details: {
          roleId: params.roleId,
          roleName: params.roleName,
        },
      });
    }
  });

  tx();
  const summary = findUserRbacSummary(params.userId);
  if (!summary) {
    throw new Error('Failed to load user RBAC summary after assignment.');
  }
  return summary;
}

export function removeRoleFromUserTransaction(params: {
  userId: number;
  username: string;
  roleId: number;
  roleName: string;
  actor: RbacActorContext;
}): UserRbacSummary {
  const db = getMetadataDatabase();
  const tx = db.transaction(() => {
    const res = db
      .prepare<[number, number]>(
        `DELETE FROM rbac_user_roles WHERE user_id = ? AND role_id = ?`
      )
      .run(params.userId, params.roleId);

    syncUserIsAdminFlag(params.userId);

    if (res.changes > 0) {
      insertRbacAuditEvent({
        eventType: 'USER_ROLE_REMOVED',
        actor: params.actor,
        targetType: 'USER',
        targetId: params.userId,
        targetName: params.username,
        details: {
          roleId: params.roleId,
          roleName: params.roleName,
        },
      });
    }
  });

  tx();
  const summary = findUserRbacSummary(params.userId);
  if (!summary) {
    throw new Error('Failed to load user RBAC summary after role removal.');
  }
  return summary;
}

export function listRbacAuditEventRecords(limit = 100): RbacAuditEventRecord[] {
  const db = getMetadataDatabase();
  const rows = db
    .prepare<[number], RbacAuditRow>('SELECT * FROM rbac_audit_events ORDER BY id DESC LIMIT ?')
    .all(limit);

  return rows.map((row) => {
    let parsedDetails: Record<string, unknown> = {};
    try {
      parsedDetails = JSON.parse(row.details) as Record<string, unknown>;
    } catch {
      parsedDetails = {};
    }
    return {
      id: row.id,
      eventType: row.event_type,
      actorUserId: row.actor_user_id,
      actorUsername: row.actor_username,
      targetType: row.target_type,
      targetId: row.target_id,
      targetName: row.target_name,
      details: parsedDetails,
      createdAt: row.created_at,
    };
  });
}
