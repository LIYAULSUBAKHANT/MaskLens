import crypto from 'node:crypto';
import { Request, Response } from 'express';
import {
  extractRequestAuditContext,
  recordBestEffortAuditEvent,
  recordCriticalAuditEvent,
} from '../audit/audit.service';
import {
  InvalidInputError,
  ResourceNotFoundError,
  ScanConflictError,
} from '../../services/schema-scanner.service';
import {
  ForbiddenError,
  getAuthenticatedUserProfile,
  loginUser,
  logoutUser,
  provisionUser,
  refreshAccessToken,
  TooManyRequestsError,
  UnauthorizedError,
} from './auth.service';
import { AccountStatus } from './auth.types';

function handleAuthError(err: unknown, res: Response): void {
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
  if (err instanceof TooManyRequestsError) {
    res.status(429).json({ success: false, message: err.message });
    return;
  }

  const safeMsg = err instanceof Error ? err.message : 'Unexpected authentication error';
  console.error(`[MaskLens] Auth endpoint error: ${safeMsg}`);

  res.status(500).json({
    success: false,
    message: 'Authentication request failed.',
  });
}

export async function loginHandler(req: Request, res: Response): Promise<void> {
  const ctx = extractRequestAuditContext(req);
  let identifierHash: string | null = null;
  try {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    const rawIdentifier =
      typeof body.username === 'string'
        ? body.username
        : typeof body.email === 'string'
          ? body.email
          : typeof body.identifier === 'string'
            ? body.identifier
            : '';

    if (rawIdentifier.trim()) {
      identifierHash = crypto
        .createHash('sha256')
        .update(rawIdentifier.trim().toLowerCase(), 'utf8')
        .digest('hex');
    }

    const rawPassword = typeof body.password === 'string' ? body.password : '';

    if (!rawIdentifier.trim() || !rawPassword) {
      throw new InvalidInputError('Username or email and password are required.');
    }

    const result = await loginUser({
      identifier: rawIdentifier,
      password: rawPassword,
    });

    recordBestEffortAuditEvent({
      actorUserId: result.user.id,
      eventType: 'AUTH',
      action: 'LOGIN_SUCCESS',
      resourceType: 'AUTH_SESSION',
      resourceId: String(result.user.id),
      outcome: 'SUCCESS',
      requestId: ctx.requestId,
      sourceIp: ctx.sourceIp,
      metadata: {
        roleCount: result.user.roles.length,
      },
    });

    res.status(200).json({
      success: true,
      message: 'Authentication successful',
      data: result,
    });
  } catch (err) {
    const failureCode =
      err instanceof TooManyRequestsError
        ? 'RATE_OR_LOCKOUT_REJECTED'
        : err instanceof UnauthorizedError
          ? 'INVALID_CREDENTIALS'
          : 'INVALID_LOGIN_INPUT';

    recordBestEffortAuditEvent({
      actorUserId: null,
      eventType: 'AUTH',
      action: 'LOGIN_FAILED',
      resourceType: 'AUTH_SESSION',
      resourceId: null,
      outcome: 'FAILURE',
      reasonCode: failureCode,
      requestId: ctx.requestId,
      sourceIp: ctx.sourceIp,
      metadata: identifierHash ? { identifierHash } : {},
    });

    handleAuthError(err, res);
  }
}

export async function refreshHandler(req: Request, res: Response): Promise<void> {
  const ctx = extractRequestAuditContext(req);
  try {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const refreshToken = typeof body.refreshToken === 'string' ? body.refreshToken : '';

    if (!refreshToken.trim()) {
      throw new InvalidInputError('refreshToken is required.');
    }

    const result = await refreshAccessToken(refreshToken);

    recordBestEffortAuditEvent({
      actorUserId: result.user.id,
      eventType: 'AUTH',
      action: 'TOKEN_REFRESHED',
      resourceType: 'AUTH_SESSION',
      resourceId: String(result.user.id),
      outcome: 'SUCCESS',
      requestId: ctx.requestId,
      sourceIp: ctx.sourceIp,
    });

    res.status(200).json({
      success: true,
      message: 'Token refreshed successfully',
      data: result,
    });
  } catch (err) {
    recordBestEffortAuditEvent({
      actorUserId: null,
      eventType: 'AUTH',
      action: 'TOKEN_REFRESH_FAILED',
      resourceType: 'AUTH_SESSION',
      resourceId: null,
      outcome: 'FAILURE',
      reasonCode: err instanceof UnauthorizedError ? 'INVALID_OR_REVOKED_REFRESH' : 'INVALID_INPUT',
      requestId: ctx.requestId,
      sourceIp: ctx.sourceIp,
    });
    handleAuthError(err, res);
  }
}

export function logoutHandler(req: Request, res: Response): void {
  const ctx = extractRequestAuditContext(req);
  try {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const refreshToken = typeof body.refreshToken === 'string' ? body.refreshToken : '';

    if (!refreshToken.trim()) {
      throw new InvalidInputError('refreshToken is required.');
    }

    logoutUser(refreshToken);

    recordBestEffortAuditEvent({
      actorUserId: req.authUser?.userId ?? null,
      eventType: 'AUTH',
      action: 'LOGOUT',
      resourceType: 'AUTH_SESSION',
      resourceId: null,
      outcome: 'SUCCESS',
      requestId: ctx.requestId,
      sourceIp: ctx.sourceIp,
    });

    res.status(200).json({
      success: true,
      message: 'Logged out and refresh token revoked.',
    });
  } catch (err) {
    handleAuthError(err, res);
  }
}

export function meHandler(req: Request, res: Response): void {
  try {
    if (!req.authUser) {
      throw new UnauthorizedError('Authentication required.');
    }
    const profile = getAuthenticatedUserProfile(req.authUser.userId);
    res.status(200).json({
      success: true,
      data: profile,
    });
  } catch (err) {
    handleAuthError(err, res);
  }
}

export async function createUserByAdminHandler(req: Request, res: Response): Promise<void> {
  try {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    if (
      typeof body.username !== 'string' ||
      typeof body.email !== 'string' ||
      typeof body.password !== 'string'
    ) {
      throw new InvalidInputError('username, email, and password are required.');
    }

    const isAdmin = body.isAdmin === true;
    const rawRoleNames = Array.isArray(body.roleNames)
      ? body.roleNames
      : Array.isArray(body.roles)
        ? body.roles
        : [];
    const roleNames = rawRoleNames.filter((r): r is string => typeof r === 'string');

    if ((isAdmin || roleNames.length > 0) && !req.authUser?.permissions?.includes('ROLE_MANAGE')) {
      throw new ForbiddenError('ROLE_MANAGE permission is required to assign roles during provisioning.');
    }

    const accountStatus: AccountStatus =
      body.accountStatus === 'DISABLED' || body.accountStatus === 'LOCKED'
        ? body.accountStatus
        : 'ACTIVE';

    const user = await provisionUser({
      username: body.username,
      email: body.email,
      password: body.password,
      isAdmin,
      roleNames,
      accountStatus,
    });

    const ctx = extractRequestAuditContext(req);
    recordCriticalAuditEvent({
      actorUserId: req.authUser?.userId ?? null,
      eventType: 'AUTH',
      action: 'USER_PROVISIONED',
      resourceType: 'USER',
      resourceId: String(user.id),
      outcome: 'SUCCESS',
      requestId: ctx.requestId,
      sourceIp: ctx.sourceIp,
      metadata: {
        assignedRoles: user.roles,
        accountStatus: user.accountStatus,
      },
    });

    res.status(201).json({
      success: true,
      message: 'User account provisioned',
      data: user,
    });
  } catch (err) {
    handleAuthError(err, res);
  }
}
