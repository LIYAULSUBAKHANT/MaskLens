import { getMetadataDatabase } from '../../config/database';
import { getUserRolesAndPermissions } from '../rbac/rbac.repository';
import { AccountStatus, SafeAuthUser } from './auth.types';

export interface AuthUserRow {
  id: number;
  username: string;
  email: string;
  password_hash: string;
  account_status: AccountStatus;
  is_admin: number;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

export interface RefreshTokenRow {
  id: number;
  user_id: number;
  token_family_id: string;
  token_hash: string;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
  replaced_by_token_id: number | null;
}

export function toSafeAuthUser(row: AuthUserRow): SafeAuthUser {
  const rbac = getUserRolesAndPermissions(row.id);
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    accountStatus: row.account_status,
    isAdmin: row.is_admin === 1 || rbac.roles.includes('ADMIN'),
    roles: rbac.roles,
    permissions: rbac.permissions,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastLoginAt: row.last_login_at,
  };
}

export function findAuthUserByIdentifier(identifier: string): AuthUserRow | null {
  const metadataDb = getMetadataDatabase();
  const row = metadataDb
    .prepare<[string, string], AuthUserRow>(
      `SELECT * FROM auth_users
       WHERE username = ? COLLATE NOCASE OR email = ? COLLATE NOCASE
       LIMIT 1`
    )
    .get(identifier, identifier);
  return row ?? null;
}

export function findAuthUserById(id: number): AuthUserRow | null {
  const metadataDb = getMetadataDatabase();
  const row = metadataDb
    .prepare<[number], AuthUserRow>('SELECT * FROM auth_users WHERE id = ? LIMIT 1')
    .get(id);
  return row ?? null;
}

export function countAdminUsers(): number {
  const metadataDb = getMetadataDatabase();
  const row = metadataDb
    .prepare<[], { cnt: number }>('SELECT COUNT(*) AS cnt FROM auth_users WHERE is_admin = 1')
    .get();
  return row?.cnt ?? 0;
}

export function insertAuthUser(params: {
  username: string;
  email: string;
  passwordHash: string;
  isAdmin: boolean;
  accountStatus: AccountStatus;
  roleIds?: readonly number[];
}): SafeAuthUser {
  const metadataDb = getMetadataDatabase();
  const tx = metadataDb.transaction((): number => {
    const res = metadataDb
      .prepare<[string, string, string, string, number]>(
        `INSERT INTO auth_users (
          username,
          email,
          password_hash,
          account_status,
          is_admin
        ) VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        params.username,
        params.email,
        params.passwordHash,
        params.accountStatus,
        params.isAdmin ? 1 : 0
      );

    const userId = Number(res.lastInsertRowid);
    if (params.roleIds && params.roleIds.length > 0) {
      const assignStmt = metadataDb.prepare<[number, number, string]>(
        `INSERT OR IGNORE INTO rbac_user_roles (user_id, role_id, assigned_by)
         VALUES (?, ?, ?)`
      );
      for (const roleId of params.roleIds) {
        assignStmt.run(userId, roleId, 'USER_PROVISIONING');
      }
    }
    return userId;
  });

  const userId = tx();
  const created = findAuthUserById(userId);
  if (!created) {
    throw new Error('Failed to load newly provisioned user.');
  }
  return toSafeAuthUser(created);
}

export function touchUserLastLogin(userId: number): void {
  const metadataDb = getMetadataDatabase();
  metadataDb
    .prepare<[string, number]>(
      `UPDATE auth_users SET last_login_at = ?, updated_at = datetime('now') WHERE id = ?`
    )
    .run(new Date().toISOString(), userId);
}

export function recordLoginAttempt(params: {
  normalizedUsername: string;
  success: boolean;
  failureReasonCode: string | null;
}): void {
  const metadataDb = getMetadataDatabase();
  metadataDb
    .prepare<[string, string, number, string | null]>(
      `INSERT INTO auth_login_attempts (
        normalized_username,
        attempted_at,
        success,
        failure_reason_code
      ) VALUES (?, ?, ?, ?)`
    )
    .run(
      params.normalizedUsername,
      new Date().toISOString(),
      params.success ? 1 : 0,
      params.failureReasonCode
    );
}

export function getRecentFailedAttempts(
  normalizedUsername: string,
  windowStartIso: string
): Array<{ attempted_at: string }> {
  const metadataDb = getMetadataDatabase();
  return metadataDb
    .prepare<[string, string], { attempted_at: string }>(
      `SELECT attempted_at
       FROM auth_login_attempts
       WHERE normalized_username = ?
         AND success = 0
         AND attempted_at >= ?
       ORDER BY attempted_at DESC`
    )
    .all(normalizedUsername, windowStartIso);
}

export function insertRefreshTokenRecord(params: {
  userId: number;
  tokenFamilyId: string;
  tokenHash: string;
  expiresAt: string;
}): number {
  const metadataDb = getMetadataDatabase();
  const res = metadataDb
    .prepare<[number, string, string, string]>(
      `INSERT INTO auth_refresh_tokens (
        user_id,
        token_family_id,
        token_hash,
        expires_at
      ) VALUES (?, ?, ?, ?)`
    )
    .run(params.userId, params.tokenFamilyId, params.tokenHash, params.expiresAt);
  return Number(res.lastInsertRowid);
}

export function findRefreshTokenByHash(tokenHash: string): RefreshTokenRow | null {
  const metadataDb = getMetadataDatabase();
  const row = metadataDb
    .prepare<[string], RefreshTokenRow>(
      'SELECT * FROM auth_refresh_tokens WHERE token_hash = ? LIMIT 1'
    )
    .get(tokenHash);
  return row ?? null;
}

export function rotateRefreshTokenTransaction(params: {
  oldTokenId: number;
  userId: number;
  tokenFamilyId: string;
  newTokenHash: string;
  newExpiresAt: string;
}): number {
  const metadataDb = getMetadataDatabase();
  const tx = metadataDb.transaction((): number => {
    const newId = insertRefreshTokenRecord({
      userId: params.userId,
      tokenFamilyId: params.tokenFamilyId,
      tokenHash: params.newTokenHash,
      expiresAt: params.newExpiresAt,
    });

    metadataDb
      .prepare<[string, number, number]>(
        `UPDATE auth_refresh_tokens
         SET revoked_at = ?, replaced_by_token_id = ?
         WHERE id = ?`
      )
      .run(new Date().toISOString(), newId, params.oldTokenId);

    return newId;
  });

  return tx();
}

export function revokeRefreshTokenById(tokenId: number): void {
  const metadataDb = getMetadataDatabase();
  metadataDb
    .prepare<[string, number]>(
      `UPDATE auth_refresh_tokens
       SET revoked_at = COALESCE(revoked_at, ?)
       WHERE id = ?`
    )
    .run(new Date().toISOString(), tokenId);
}

export function revokeRefreshTokenFamily(tokenFamilyId: string): void {
  const metadataDb = getMetadataDatabase();
  metadataDb
    .prepare<[string, string]>(
      `UPDATE auth_refresh_tokens
       SET revoked_at = COALESCE(revoked_at, ?)
       WHERE token_family_id = ?`
    )
    .run(new Date().toISOString(), tokenFamilyId);
}
