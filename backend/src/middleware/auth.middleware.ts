import { NextFunction, Request, Response } from 'express';
import { getAuthConfig } from '../config/auth.config';
import { findAuthUserById } from '../modules/auth/auth.repository';
import { verifyAccessToken } from '../modules/auth/token.service';
import {
  evaluateUserPermissions,
  evaluateUserRoles,
} from '../modules/rbac/rbac-permission.engine';
import { EvaluationMode } from '../modules/rbac/rbac.types';

interface RateBucket {
  count: number;
  resetAtMs: number;
}

/**
 * Verifies the Bearer JWT access token, validates issuer/audience/expiration,
 * reloads current account status from auth_users, and attaches req.authUser.
 */
export function authenticateToken(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      success: false,
      message: 'Authentication required. Provide a valid Bearer access token.',
    });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({
      success: false,
      message: 'Authentication required. Provide a valid Bearer access token.',
    });
    return;
  }

  try {
    const claims = verifyAccessToken(token);
    const userId = Number(claims.sub);
    if (!Number.isInteger(userId) || userId <= 0) {
      res.status(401).json({
        success: false,
        message: 'Invalid authentication token.',
      });
      return;
    }

    const user = findAuthUserById(userId);
    if (!user || user.account_status !== 'ACTIVE') {
      res.status(401).json({
        success: false,
        message: 'Authentication failed or account is inactive.',
      });
      return;
    }

    const decision = evaluateUserRoles(user.id, []);
    req.authUser = {
      userId: user.id,
      username: user.username,
      email: user.email,
      accountStatus: user.account_status,
      isAdmin: decision.roles.includes('ADMIN'),
      roles: decision.roles,
      permissions: decision.permissions,
      tokenId: claims.jti,
    };

    next();
  } catch {
    res.status(401).json({
      success: false,
      message: 'Invalid or expired access token.',
    });
  }
}

/**
 * Stage 7 RBAC middleware requiring one or more permissions from the metadata DB.
 * Denies by default; returns 401 when unauthenticated/inactive and 403 when unauthorized.
 */
export function requirePermission(
  required: string | readonly string[],
  options: { mode?: EvaluationMode } = {}
): (req: Request, res: Response, next: NextFunction) => void {
  const requiredPermissions = Array.isArray(required) ? required : [required];
  const mode = options.mode ?? 'ALL';

  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({
        success: false,
        message: 'Authentication required.',
      });
      return;
    }

    const decision = evaluateUserPermissions(req.authUser.userId, requiredPermissions, mode);
    req.authUser.roles = decision.roles;
    req.authUser.permissions = decision.permissions;
    req.authUser.isAdmin = decision.roles.includes('ADMIN');

    if (!decision.allowed) {
      if (decision.reasonCode === 'UNAUTHENTICATED_OR_INACTIVE') {
        res.status(401).json({
          success: false,
          message: 'Authentication failed or account is inactive.',
        });
        return;
      }
      res.status(403).json({
        success: false,
        message: 'Access denied: insufficient RBAC permissions.',
      });
      return;
    }

    next();
  };
}

/**
 * Stage 7 RBAC middleware requiring one or more roles from the metadata DB.
 * Denies by default; returns 401 when unauthenticated/inactive and 403 when unauthorized.
 */
export function requireRole(
  required: string | readonly string[],
  options: { mode?: EvaluationMode } = {}
): (req: Request, res: Response, next: NextFunction) => void {
  const requiredRoles = Array.isArray(required) ? required : [required];
  const mode = options.mode ?? 'ANY';

  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({
        success: false,
        message: 'Authentication required.',
      });
      return;
    }

    const decision = evaluateUserRoles(req.authUser.userId, requiredRoles, mode);
    req.authUser.roles = decision.roles;
    req.authUser.permissions = decision.permissions;
    req.authUser.isAdmin = decision.roles.includes('ADMIN');

    if (!decision.allowed) {
      if (decision.reasonCode === 'UNAUTHENTICATED_OR_INACTIVE') {
        res.status(401).json({
          success: false,
          message: 'Authentication failed or account is inactive.',
        });
        return;
      }
      res.status(403).json({
        success: false,
        message: 'Access denied: required RBAC role is not assigned.',
      });
      return;
    }

    next();
  };
}

/**
 * Delegates administrative gate to DB-backed RBAC ADMIN role evaluation.
 */
export const requireAdminIdentity = requireRole('ADMIN');

/**
 * In-memory fixed-window rate limiter with bounded map pruning.
 */
function buildRateLimiter(
  resolveLimits: () => { windowMs: number; maxRequests: number },
  errorMessage: string
): (req: Request, res: Response, next: NextFunction) => void {
  const buckets = new Map<string, RateBucket>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const { windowMs, maxRequests } = resolveLimits();
    const now = Date.now();

    if (buckets.size > 5000) {
      for (const [entryKey, entry] of buckets.entries()) {
        if (now >= entry.resetAtMs) {
          buckets.delete(entryKey);
        }
      }
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${clientIp}::${req.baseUrl}${req.path}`;

    let bucket = buckets.get(key);
    if (!bucket || now >= bucket.resetAtMs) {
      bucket = { count: 0, resetAtMs: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, maxRequests - bucket.count);

    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (bucket.count > maxRequests) {
      res.status(429).json({
        success: false,
        message: errorMessage,
      });
      return;
    }

    next();
  };
}

export function createAuthRateLimiter(): (req: Request, res: Response, next: NextFunction) => void {
  return buildRateLimiter(() => {
    const cfg = getAuthConfig();
    return { windowMs: cfg.rateLimitWindowMs, maxRequests: cfg.rateLimitMaxRequests };
  }, 'Too many authentication requests. Please retry shortly.');
}

export function createApiRateLimiter(
  windowMs: number,
  maxRequests: number
): (req: Request, res: Response, next: NextFunction) => void {
  return buildRateLimiter(
    () => ({ windowMs, maxRequests }),
    'API rate limit exceeded. Please retry shortly.'
  );
}
