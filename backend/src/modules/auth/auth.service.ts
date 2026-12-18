import crypto from 'node:crypto';
import { getAuthConfig } from '../../config/auth.config';
import {
  ForbiddenError,
  InvalidInputError,
  ResourceNotFoundError,
  ScanConflictError,
  TooManyRequestsError,
  UnauthorizedError,
} from '../../utils/domain-errors';
import {
  countAdminUsers,
  findAuthUserById,
  findAuthUserByIdentifier,
  findRefreshTokenByHash,
  getRecentFailedAttempts,
  insertAuthUser,
  insertRefreshTokenRecord,
  recordLoginAttempt,
  revokeRefreshTokenById,
  revokeRefreshTokenFamily,
  rotateRefreshTokenTransaction,
  toSafeAuthUser,
  touchUserLastLogin,
} from './auth.repository';
import { AuthTokenResponse, CreateUserInput, LoginInput, SafeAuthUser } from './auth.types';
import { findRoleByName, findRolesByNames } from '../rbac/rbac.repository';
import { hashPassword, verifyPassword } from './password.service';
import { generateRawRefreshToken, hashRefreshToken, signAccessToken } from './token.service';

export { ForbiddenError, TooManyRequestsError, UnauthorizedError };

const USERNAME_REGEX = /^[A-Za-z0-9_.-]{3,64}$/;

function isValidEmail(email: string): boolean {
  if (!email || email.length > 254) {
    return false;
  }
  for (let i = 0; i < email.length; i += 1) {
    if (email.charCodeAt(i) <= 32) {
      return false;
    }
  }
  const atIdx = email.indexOf('@');
  if (atIdx <= 0 || atIdx !== email.lastIndexOf('@')) {
    return false;
  }
  const domain = email.slice(atIdx + 1);
  const lastDotIdx = domain.lastIndexOf('.');
  if (lastDotIdx <= 0 || domain.length - lastDotIdx - 1 < 2) {
    return false;
  }
  return !domain.split('.').some((label) => label.length === 0);
}

// Precomputed dummy Argon2id hash used to keep unknown-username timing close to real verification
let dummyHashPromise: Promise<string> | null = null;
function getDummyArgon2Hash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword('MaskLens!DummyTimingGuard#2026');
  }
  return dummyHashPromise;
}

export async function provisionUser(input: CreateUserInput): Promise<SafeAuthUser> {
  const username = input.username.trim();
  const email = input.email.trim().toLowerCase();
  const accountStatus = input.accountStatus ?? 'ACTIVE';

  if (!USERNAME_REGEX.test(username)) {
    throw new InvalidInputError(
      'Username must be 3–64 characters using letters, digits, underscores, dots, or hyphens.'
    );
  }

  if (!isValidEmail(email)) {
    throw new InvalidInputError('Valid email address is required.');
  }

  if (findAuthUserByIdentifier(username) || findAuthUserByIdentifier(email)) {
    throw new ScanConflictError('An account with that username or email already exists.');
  }

  const requestedRoleNames = Array.from(
    new Set((input.roleNames ?? []).map((r) => r.trim().toUpperCase()).filter((r) => r.length > 0))
  );

  if (input.isAdmin === true && !requestedRoleNames.includes('ADMIN')) {
    requestedRoleNames.push('ADMIN');
  }

  const resolvedRoles = findRolesByNames(requestedRoleNames);
  const resolvedSet = new Set(resolvedRoles.map((r) => r.name.toUpperCase()));
  const unknownRoles = requestedRoleNames.filter((name) => !resolvedSet.has(name));
  if (unknownRoles.length > 0) {
    throw new InvalidInputError(`Unknown RBAC role(s): ${unknownRoles.join(', ')}.`);
  }

  if (input.isAdmin === true && !resolvedSet.has('ADMIN')) {
    const adminRole = findRoleByName('ADMIN');
    if (adminRole) {
      resolvedRoles.push(adminRole);
      resolvedSet.add('ADMIN');
    }
  }

  const effectiveIsAdmin = resolvedSet.has('ADMIN') || input.isAdmin === true;

  const passwordHash = await hashPassword(input.password);

  return insertAuthUser({
    username,
    email,
    passwordHash,
    isAdmin: effectiveIsAdmin,
    accountStatus,
    roleIds: resolvedRoles.map((r) => r.id),
  });
}

/**
 * Optional one-time startup bootstrap using environment variables.
 * Never overwrites existing admin accounts and never logs credentials.
 */
export async function bootstrapInitialAdminFromEnv(): Promise<void> {
  const username = process.env.BOOTSTRAP_ADMIN_USERNAME?.trim();
  const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim();
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;

  if (!username || !email || !password) {
    return;
  }

  if (countAdminUsers() > 0) {
    return;
  }

  await provisionUser({
    username,
    email,
    password,
    isAdmin: true,
    accountStatus: 'ACTIVE',
  });

  console.log('[MaskLens] Initial administrative account provisioned from environment.');
}

function buildRefreshExpiryIso(ttlDays: number): string {
  const expiresMs = Date.now() + ttlDays * 24 * 60 * 60 * 1000;
  return new Date(expiresMs).toISOString();
}

export async function loginUser(input: LoginInput): Promise<AuthTokenResponse> {
  const identifier = input.identifier.trim();
  const password = input.password;

  if (!identifier || !password) {
    throw new InvalidInputError('Username/email and password are required.');
  }

  const normalizedIdentifier = identifier.toLowerCase();
  const cfg = getAuthConfig();

  // Check temporary lockout window across both known & unknown identifiers (prevents enumeration)
  const windowStart = new Date(Date.now() - cfg.lockoutWindowMinutes * 60 * 1000).toISOString();
  const recentFailures = getRecentFailedAttempts(normalizedIdentifier, windowStart);

  if (recentFailures.length >= cfg.lockoutThreshold) {
    const newestFailureMs = Date.parse(recentFailures[0].attempted_at);
    const lockoutExpiryMs = newestFailureMs + cfg.lockoutDurationMinutes * 60 * 1000;
    if (Date.now() < lockoutExpiryMs) {
      recordLoginAttempt({
        normalizedUsername: normalizedIdentifier,
        success: false,
        failureReasonCode: 'TEMPORARILY_LOCKED',
      });
      throw new TooManyRequestsError(
        'Too many failed sign-in attempts. Please wait before trying again.'
      );
    }
  }

  const userRow = findAuthUserByIdentifier(identifier);

  if (!userRow) {
    const dummyHash = await getDummyArgon2Hash();
    await verifyPassword(dummyHash, password);
    recordLoginAttempt({
      normalizedUsername: normalizedIdentifier,
      success: false,
      failureReasonCode: 'INVALID_CREDENTIALS',
    });
    throw new UnauthorizedError('Invalid username or password.');
  }

  if (userRow.account_status !== 'ACTIVE') {
    const dummyHash = await getDummyArgon2Hash();
    await verifyPassword(dummyHash, password);
    recordLoginAttempt({
      normalizedUsername: normalizedIdentifier,
      success: false,
      failureReasonCode: 'ACCOUNT_INACTIVE',
    });
    // Generic message prevents username/account-state enumeration
    throw new UnauthorizedError('Invalid username or password.');
  }

  const passwordValid = await verifyPassword(userRow.password_hash, password);
  if (!passwordValid) {
    recordLoginAttempt({
      normalizedUsername: normalizedIdentifier,
      success: false,
      failureReasonCode: 'INVALID_CREDENTIALS',
    });
    throw new UnauthorizedError('Invalid username or password.');
  }

  recordLoginAttempt({
    normalizedUsername: normalizedIdentifier,
    success: true,
    failureReasonCode: null,
  });
  touchUserLastLogin(userRow.id);

  const refreshedUser = findAuthUserById(userRow.id) ?? userRow;
  const { accessToken, expiresInSeconds } = signAccessToken({
    id: refreshedUser.id,
    username: refreshedUser.username,
  });

  const rawRefreshToken = generateRawRefreshToken();
  const tokenHash = hashRefreshToken(rawRefreshToken);
  const tokenFamilyId = crypto.randomUUID();
  const refreshExpiresAt = buildRefreshExpiryIso(cfg.refreshTokenTtlDays);

  insertRefreshTokenRecord({
    userId: refreshedUser.id,
    tokenFamilyId,
    tokenHash,
    expiresAt: refreshExpiresAt,
  });

  return {
    accessToken,
    refreshToken: rawRefreshToken,
    tokenType: 'Bearer',
    expiresInSeconds,
    user: toSafeAuthUser(refreshedUser),
  };
}

export async function refreshAccessToken(rawRefreshToken: string): Promise<AuthTokenResponse> {
  const token = rawRefreshToken.trim();
  if (!token) {
    throw new InvalidInputError('Refresh token is required.');
  }

  const tokenHash = hashRefreshToken(token);
  const existing = findRefreshTokenByHash(tokenHash);

  if (!existing) {
    throw new UnauthorizedError('Invalid refresh token.');
  }

  // Reuse detection: if token was already rotated or revoked, invalidate entire token family
  if (existing.revoked_at !== null) {
    revokeRefreshTokenFamily(existing.token_family_id);
    throw new UnauthorizedError('Refresh token reuse or revocation detected.');
  }

  if (Date.now() > Date.parse(existing.expires_at)) {
    revokeRefreshTokenById(existing.id);
    throw new UnauthorizedError('Refresh token has expired.');
  }

  const userRow = findAuthUserById(existing.user_id);
  if (!userRow || userRow.account_status !== 'ACTIVE') {
    revokeRefreshTokenFamily(existing.token_family_id);
    throw new UnauthorizedError('Account is inactive or unavailable.');
  }

  const cfg = getAuthConfig();
  const newRawRefreshToken = generateRawRefreshToken();
  const newTokenHash = hashRefreshToken(newRawRefreshToken);
  const newExpiresAt = buildRefreshExpiryIso(cfg.refreshTokenTtlDays);

  rotateRefreshTokenTransaction({
    oldTokenId: existing.id,
    userId: userRow.id,
    tokenFamilyId: existing.token_family_id,
    newTokenHash,
    newExpiresAt,
  });

  const { accessToken, expiresInSeconds } = signAccessToken({
    id: userRow.id,
    username: userRow.username,
  });

  return {
    accessToken,
    refreshToken: newRawRefreshToken,
    tokenType: 'Bearer',
    expiresInSeconds,
    user: toSafeAuthUser(userRow),
  };
}

export function logoutUser(rawRefreshToken: string): void {
  const token = rawRefreshToken.trim();
  if (!token) {
    throw new InvalidInputError('Refresh token is required for logout.');
  }

  const tokenHash = hashRefreshToken(token);
  const existing = findRefreshTokenByHash(tokenHash);
  if (existing) {
    revokeRefreshTokenFamily(existing.token_family_id);
  }
}

export function getAuthenticatedUserProfile(userId: number): SafeAuthUser {
  const row = findAuthUserById(userId);
  if (!row) {
    throw new ResourceNotFoundError('Authenticated user record was not found.');
  }
  return toSafeAuthUser(row);
}
