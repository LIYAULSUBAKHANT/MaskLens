import Database from 'better-sqlite3';
import {
  InvalidInputError,
  ResourceNotFoundError,
  ScanConflictError,
} from '../../services/schema-scanner.service';
import { findAuthUserById } from '../auth/auth.repository';
import { resolveAllowlistedAdapter } from '../database-adapters/database-adapter.registry';
import { ForbiddenError, UnauthorizedError } from '../auth/auth.service';
import { AuthenticatedPrincipal } from '../auth/auth.types';
import { evaluateUserPermissions } from '../rbac/rbac-permission.engine';
import {
  approveAccessRequestAtomic,
  createAccessRequestTransaction,
  DiscoveredColumnEligibilityRow,
  findAccessRequestDetailById,
  findAccessRequests,
  findActiveTemporaryGrantForUserColumn,
  findColumnEligibility,
  findColumnEligibilityById,
  rejectAccessRequestAtomic,
  revokeAccessRequestAtomic,
  syncExpiredGrantsTransaction,
} from './access-requests.repository';
import {
  ACCESS_REQUEST_LIMITS,
  AccessRequestActor,
  AccessRequestDetail,
  AccessRequestRecord,
  AccessRequestStatus,
  RequestedAccessLevel,
} from './access-requests.types';

const VALID_ACCESS_LEVELS = new Set<RequestedAccessLevel>(['ALLOW', 'MASK']);
const VALID_STATUSES = new Set<AccessRequestStatus>([
  'PENDING',
  'APPROVED',
  'REJECTED',
  'EXPIRED',
  'REVOKED',
]);

function assertColumnApprovedAndNotQuarantined(
  col: DiscoveredColumnEligibilityRow | null
): void {
  if (!col) {
    throw new ResourceNotFoundError('Requested database table/column was not found.');
  }
  if (col.isQuarantined || col.currentClassification === 'QUARANTINED') {
    throw new ScanConflictError(
      `Cannot approve temporary access while ${col.tableName}.${col.columnName} is QUARANTINED.`
    );
  }
  if (col.reviewStatus !== 'APPROVED' && col.reviewStatus !== 'CHANGED') {
    throw new ScanConflictError(
      `Cannot approve temporary access for unapproved column ${col.tableName}.${col.columnName} (${col.reviewStatus}).`
    );
  }
}

function assertActiveRequester(userId: number, db?: Database.Database): void {
  const user = db
    ? (db.prepare<[number], { account_status: string }>('SELECT account_status FROM auth_users WHERE id = ? LIMIT 1').get(userId) ?? null)
    : findAuthUserById(userId);
  if (!user || user.account_status !== 'ACTIVE') {
    throw new UnauthorizedError('Authenticated user account is missing or inactive.');
  }
}

function assertApproverAuthorized(userId: number, db?: Database.Database): void {
  if (db) {
    const row = db
      .prepare<[number], { account_status: string }>(
        'SELECT account_status FROM auth_users WHERE id = ? LIMIT 1'
      )
      .get(userId);
    if (!row || row.account_status !== 'ACTIVE') {
      throw new UnauthorizedError('Approver account is missing or inactive.');
    }
    const hasPerm = db
      .prepare<[number], { cnt: number }>(
        `SELECT COUNT(*) AS cnt
         FROM rbac_user_roles ur
         INNER JOIN rbac_role_permissions rp ON rp.role_id = ur.role_id
         INNER JOIN rbac_permissions p ON p.id = rp.permission_id
         WHERE ur.user_id = ? AND p.code = 'POLICY_MANAGE' COLLATE NOCASE`
      )
      .get(userId);
    if (!hasPerm || hasPerm.cnt === 0) {
      throw new ForbiddenError('POLICY_MANAGE permission is required to decide access requests.');
    }
    return;
  }

  const evalRes = evaluateUserPermissions(userId, ['POLICY_MANAGE']);
  if (!evalRes.allowed) {
    if (evalRes.reasonCode === 'UNAUTHENTICATED_OR_INACTIVE') {
      throw new UnauthorizedError('Approver account is missing or inactive.');
    }
    throw new ForbiddenError('POLICY_MANAGE permission is required to decide access requests.');
  }
}

export function submitAccessRequest(
  input: {
    actor: AccessRequestActor;
    connectionId?: string;
    sourceId?: string;
    schemaName?: string;
    tableName: string;
    columnName: string;
    requestedAccessLevel: RequestedAccessLevel;
    justification: string;
    supportingContext?: string;
    requestedDurationMinutes: number;
  },
  dbOverride?: Database.Database
): AccessRequestRecord {
  assertActiveRequester(input.actor.userId, dbOverride);

  if (
    input.connectionId !== undefined &&
    input.sourceId !== undefined &&
    input.connectionId.trim().toLowerCase() !== input.sourceId.trim().toLowerCase()
  ) {
    throw new InvalidInputError('Conflicting connectionId and sourceId values.');
  }

  const rawConnectionId = (input.connectionId ?? input.sourceId ?? '').trim();
  if (!rawConnectionId) {
    throw new InvalidInputError(
      'connectionId is required and must match an allowlisted datasource.'
    );
  }
  const adapter = resolveAllowlistedAdapter(rawConnectionId);
  const sourceId = adapter.getConnectionId();
  const schemaName = (input.schemaName ?? adapter.getDefaultSchema()).trim() || adapter.getDefaultSchema();
  const tableName = input.tableName.trim();
  const columnName = input.columnName.trim();

  if (!tableName || !columnName) {
    throw new InvalidInputError('tableName and columnName are required.');
  }

  if (!VALID_ACCESS_LEVELS.has(input.requestedAccessLevel)) {
    throw new InvalidInputError('requestedAccessLevel must be ALLOW or MASK.');
  }

  const justification = input.justification.trim();
  if (
    justification.length < ACCESS_REQUEST_LIMITS.MIN_JUSTIFICATION_LEN ||
    justification.length > ACCESS_REQUEST_LIMITS.MAX_JUSTIFICATION_LEN
  ) {
    throw new InvalidInputError(
      `justification must be between ${ACCESS_REQUEST_LIMITS.MIN_JUSTIFICATION_LEN} and ${ACCESS_REQUEST_LIMITS.MAX_JUSTIFICATION_LEN} characters.`
    );
  }

  let supportingContext: string | null = null;
  if (input.supportingContext !== undefined) {
    const trimmed = input.supportingContext.trim();
    if (trimmed.length > ACCESS_REQUEST_LIMITS.MAX_REASON_LEN) {
      throw new InvalidInputError(
        `supportingContext cannot exceed ${ACCESS_REQUEST_LIMITS.MAX_REASON_LEN} characters.`
      );
    }
    supportingContext = trimmed.length > 0 ? trimmed : null;
  }

  const duration = input.requestedDurationMinutes;
  if (
    !Number.isInteger(duration) ||
    duration < ACCESS_REQUEST_LIMITS.MIN_DURATION_MINUTES ||
    duration > ACCESS_REQUEST_LIMITS.MAX_DURATION_MINUTES
  ) {
    throw new InvalidInputError(
      `requestedDurationMinutes must be an integer between ${ACCESS_REQUEST_LIMITS.MIN_DURATION_MINUTES} and ${ACCESS_REQUEST_LIMITS.MAX_DURATION_MINUTES}.`
    );
  }

  const col = findColumnEligibility(
    sourceId,
    schemaName,
    tableName,
    columnName,
    dbOverride
  );
  if (!col) {
    throw new ResourceNotFoundError(
      `Resource column ${tableName}.${columnName} was not found in discovered schema/classification metadata.`
    );
  }

  try {
    return createAccessRequestTransaction(
      {
        requesterUserId: input.actor.userId,
        sourceId: col.sourceId,
        schemaName: col.schemaName,
        tableName: col.tableName,
        columnName: col.columnName,
        columnClassificationId: col.classificationId,
        requestedAccessLevel: input.requestedAccessLevel,
        justification,
        supportingContext,
        requestedDurationMinutes: duration,
        actor: input.actor,
      },
      dbOverride
    );
  } catch (err) {
    if (err instanceof Error && err.message.includes('UNIQUE constraint failed')) {
      throw new ScanConflictError(
        `A PENDING access request already exists for ${col.tableName}.${col.columnName}.`
      );
    }
    throw err;
  }
}

function hasScopeToViewAllRequests(principal: AuthenticatedPrincipal): boolean {
  const perms = new Set((principal.permissions ?? []).map((p) => p.toUpperCase()));
  return perms.has('POLICY_MANAGE') || perms.has('AUDIT_VIEW');
}

export function listAccessRequestsForUser(
  principal: AuthenticatedPrincipal,
  rawFilter: {
    status?: string;
    requesterUserId?: number;
  },
  dbOverride?: Database.Database
): AccessRequestRecord[] {
  syncExpiredGrantsTransaction(new Date().toISOString(), dbOverride);

  let status: AccessRequestStatus | undefined;
  if (rawFilter.status !== undefined && rawFilter.status.trim() !== '') {
    const candidate = rawFilter.status.trim().toUpperCase() as AccessRequestStatus;
    if (!VALID_STATUSES.has(candidate)) {
      throw new InvalidInputError('Invalid status filter.');
    }
    status = candidate;
  }

  const canViewAll = hasScopeToViewAllRequests(principal);
  if (!canViewAll) {
    if (
      rawFilter.requesterUserId !== undefined &&
      rawFilter.requesterUserId !== principal.userId
    ) {
      throw new ForbiddenError('You may only view your own access requests.');
    }
    return findAccessRequests(
      {
        status,
        requesterUserId: principal.userId,
      },
      dbOverride
    );
  }

  return findAccessRequests(
    {
      status,
      requesterUserId: rawFilter.requesterUserId,
    },
    dbOverride
  );
}

export function getAccessRequestByIdForUser(
  principal: AuthenticatedPrincipal,
  id: number,
  dbOverride?: Database.Database
): AccessRequestDetail {
  if (!Number.isInteger(id) || id <= 0) {
    throw new InvalidInputError('Invalid access request id. Expected a positive integer.');
  }

  syncExpiredGrantsTransaction(new Date().toISOString(), dbOverride);

  const detail = findAccessRequestDetailById(id, dbOverride);
  if (!detail) {
    throw new ResourceNotFoundError(`Access request ${id} was not found.`);
  }

  if (
    detail.request.requesterUserId !== principal.userId &&
    !hasScopeToViewAllRequests(principal)
  ) {
    throw new ForbiddenError('Access denied: you are not authorized to view this access request.');
  }

  return detail;
}

export function approveAccessRequest(
  input: {
    accessRequestId: number;
    approver: AccessRequestActor;
    approvalReason: string;
    approvedAccessLevel: RequestedAccessLevel;
    approvedDurationMinutes: number;
    approvedScope?: {
      tableName?: string;
      columnName?: string;
    };
  },
  dbOverride?: Database.Database
): AccessRequestDetail {
  if (!Number.isInteger(input.accessRequestId) || input.accessRequestId <= 0) {
    throw new InvalidInputError('Invalid access request id. Expected a positive integer.');
  }

  assertApproverAuthorized(input.approver.userId, dbOverride);

  const reason = input.approvalReason.trim();
  if (
    reason.length < ACCESS_REQUEST_LIMITS.MIN_REASON_LEN ||
    reason.length > ACCESS_REQUEST_LIMITS.MAX_REASON_LEN
  ) {
    throw new InvalidInputError(
      `approvalReason must be between ${ACCESS_REQUEST_LIMITS.MIN_REASON_LEN} and ${ACCESS_REQUEST_LIMITS.MAX_REASON_LEN} characters.`
    );
  }

  if (!VALID_ACCESS_LEVELS.has(input.approvedAccessLevel)) {
    throw new InvalidInputError('approvedAccessLevel must be ALLOW or MASK.');
  }

  const duration = input.approvedDurationMinutes;
  if (
    !Number.isInteger(duration) ||
    duration < ACCESS_REQUEST_LIMITS.MIN_DURATION_MINUTES ||
    duration > ACCESS_REQUEST_LIMITS.MAX_DURATION_MINUTES
  ) {
    throw new InvalidInputError(
      `approvedDurationMinutes must be between ${ACCESS_REQUEST_LIMITS.MIN_DURATION_MINUTES} and ${ACCESS_REQUEST_LIMITS.MAX_DURATION_MINUTES}.`
    );
  }

  const nowMs = Date.now();
  const startsAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + duration * 60_000).toISOString();

  try {
    return approveAccessRequestAtomic(
      {
        accessRequestId: input.accessRequestId,
        approver: input.approver,
        approvedAccessLevel: input.approvedAccessLevel,
        approvalReason: reason,
        approvedScope: {
          resourceType: 'COLUMN',
          tableName: input.approvedScope?.tableName,
          columnName: input.approvedScope?.columnName,
          durationMinutes: duration,
        },
        startsAt,
        expiresAt,
        checkEligibilityBeforeCommit: (req, db) => {
          if (req.requesterUserId === input.approver.userId) {
            throw new ForbiddenError('Requesters cannot approve their own access request.');
          }
          if (
            input.approvedScope?.tableName &&
            input.approvedScope.tableName.toLowerCase() !== req.tableName.toLowerCase()
          ) {
            throw new InvalidInputError('approvedScope tableName must match requested table.');
          }
          if (
            input.approvedScope?.columnName &&
            input.approvedScope.columnName.toLowerCase() !== req.columnName.toLowerCase()
          ) {
            throw new InvalidInputError('approvedScope columnName must match requested column.');
          }
          const col = findColumnEligibilityById(req.columnClassificationId, db);
          assertColumnApprovedAndNotQuarantined(col);

          const existingGrant = findActiveTemporaryGrantForUserColumn(
            req.requesterUserId,
            req.columnClassificationId,
            startsAt,
            db
          );
          if (existingGrant) {
            throw new ScanConflictError(
              `User already holds an ACTIVE temporary grant for ${req.tableName}.${req.columnName}.`
            );
          }
        },
      },
      dbOverride
    );
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'ACCESS_REQUEST_NOT_FOUND') {
        throw new ResourceNotFoundError(`Access request ${input.accessRequestId} was not found.`);
      }
      if (err.message.startsWith('ACCESS_REQUEST_ALREADY_DECIDED:')) {
        const status = err.message.split(':')[1] ?? 'FINAL';
        throw new ScanConflictError(
          `Access request ${input.accessRequestId} cannot be approved because its status is ${status}.`
        );
      }
      if (err.message.includes('UNIQUE constraint failed')) {
        throw new ScanConflictError('Concurrent approval or duplicate active grant conflict detected.');
      }
    }
    throw err;
  }
}

export function rejectAccessRequest(
  input: {
    accessRequestId: number;
    approver: AccessRequestActor;
    reason: string;
  },
  dbOverride?: Database.Database
): AccessRequestDetail {
  if (!Number.isInteger(input.accessRequestId) || input.accessRequestId <= 0) {
    throw new InvalidInputError('Invalid access request id. Expected a positive integer.');
  }

  assertApproverAuthorized(input.approver.userId, dbOverride);

  const reason = input.reason.trim();
  if (
    reason.length < ACCESS_REQUEST_LIMITS.MIN_REASON_LEN ||
    reason.length > ACCESS_REQUEST_LIMITS.MAX_REASON_LEN
  ) {
    throw new InvalidInputError(
      `reason must be between ${ACCESS_REQUEST_LIMITS.MIN_REASON_LEN} and ${ACCESS_REQUEST_LIMITS.MAX_REASON_LEN} characters.`
    );
  }

  try {
    return rejectAccessRequestAtomic(
      {
        accessRequestId: input.accessRequestId,
        approver: input.approver,
        reason,
        checkPreconditions: (req) => {
          if (req.requesterUserId === input.approver.userId) {
            throw new ForbiddenError('Requesters cannot reject their own access request.');
          }
        },
      },
      dbOverride
    );
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'ACCESS_REQUEST_NOT_FOUND') {
        throw new ResourceNotFoundError(`Access request ${input.accessRequestId} was not found.`);
      }
      if (err.message.startsWith('ACCESS_REQUEST_ALREADY_DECIDED:')) {
        const status = err.message.split(':')[1] ?? 'FINAL';
        throw new ScanConflictError(
          `Access request ${input.accessRequestId} cannot be rejected because its status is ${status}.`
        );
      }
    }
    throw err;
  }
}

export function revokeAccessRequest(
  input: {
    accessRequestId: number;
    actor: AccessRequestActor;
    reason: string;
  },
  dbOverride?: Database.Database
): AccessRequestDetail {
  if (!Number.isInteger(input.accessRequestId) || input.accessRequestId <= 0) {
    throw new InvalidInputError('Invalid access request id. Expected a positive integer.');
  }

  assertApproverAuthorized(input.actor.userId, dbOverride);

  const reason = input.reason.trim();
  if (
    reason.length < ACCESS_REQUEST_LIMITS.MIN_REASON_LEN ||
    reason.length > ACCESS_REQUEST_LIMITS.MAX_REASON_LEN
  ) {
    throw new InvalidInputError(
      `reason must be between ${ACCESS_REQUEST_LIMITS.MIN_REASON_LEN} and ${ACCESS_REQUEST_LIMITS.MAX_REASON_LEN} characters.`
    );
  }

  try {
    return revokeAccessRequestAtomic(
      {
        accessRequestId: input.accessRequestId,
        actor: input.actor,
        reason,
      },
      dbOverride
    );
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'ACCESS_REQUEST_NOT_FOUND') {
        throw new ResourceNotFoundError(`Access request ${input.accessRequestId} was not found.`);
      }
      if (
        err.message.startsWith('ACCESS_REQUEST_CANNOT_REVOKE:') ||
        err.message === 'ACCESS_REQUEST_NO_ACTIVE_GRANT'
      ) {
        throw new ScanConflictError(
          `Access request ${input.accessRequestId} does not have an active grant eligible for revocation.`
        );
      }
    }
    throw err;
  }
}
