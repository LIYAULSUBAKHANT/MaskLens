import { Request, Response } from 'express';
import { InvalidInputError } from '../../services/schema-scanner.service';
import { sendHttpError } from '../../middleware/error.middleware';
import { extractRequestAuditContext } from '../audit/audit.service';
import { UnauthorizedError } from '../auth/auth.service';
import { resolveOptionalAllowlistedConnectionId } from '../database-adapters/database-adapter.registry';
import {
  approveAccessRequest,
  getAccessRequestByIdForUser,
  listAccessRequestsForUser,
  rejectAccessRequest,
  revokeAccessRequest,
  submitAccessRequest,
} from './access-requests.service';
import { AccessRequestActor, RequestedAccessLevel } from './access-requests.types';

const ACCESS_REQUEST_ERROR_OPTIONS = {
  contextLabel: 'Access request controller',
  fallbackMessage: 'Access request operation failed.',
} as const;

function buildActorFromRequest(req: Request): AccessRequestActor {
  if (!req.authUser) {
    throw new UnauthorizedError('Authentication required.');
  }
  const ctx = extractRequestAuditContext(req);
  return {
    userId: req.authUser.userId,
    username: req.authUser.username,
    requestId: ctx.requestId,
    sourceIp: ctx.sourceIp,
  };
}

export function createAccessRequestHandler(req: Request, res: Response): void {
  try {
    const actor = buildActorFromRequest(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    if (typeof body.tableName !== 'string' || typeof body.columnName !== 'string') {
      throw new InvalidInputError('tableName and columnName are required.');
    }
    if (typeof body.justification !== 'string') {
      throw new InvalidInputError('justification is required.');
    }

    const rawLevel =
      typeof body.requestedAccessLevel === 'string'
        ? body.requestedAccessLevel.trim().toUpperCase()
        : 'ALLOW';

    const rawDuration =
      typeof body.requestedDurationMinutes === 'number'
        ? body.requestedDurationMinutes
        : Number(body.requestedDurationMinutes);

    if (body.connectionId !== undefined && typeof body.connectionId !== 'string') {
      throw new InvalidInputError('connectionId must be a string.');
    }
    if (body.sourceId !== undefined && typeof body.sourceId !== 'string') {
      throw new InvalidInputError('sourceId must be a string.');
    }

    const bodyConnectionId = typeof body.connectionId === 'string' ? body.connectionId : undefined;
    const bodySourceId = typeof body.sourceId === 'string' ? body.sourceId : undefined;
    if (
      bodyConnectionId !== undefined &&
      bodySourceId !== undefined &&
      bodyConnectionId.trim().toLowerCase() !== bodySourceId.trim().toLowerCase()
    ) {
      throw new InvalidInputError('Conflicting connectionId and sourceId values.');
    }

    const rawDatasource = bodyConnectionId ?? bodySourceId;
    if (rawDatasource === undefined || rawDatasource.trim() === '') {
      throw new InvalidInputError(
        'connectionId is required and must match an allowlisted datasource.'
      );
    }
    const resolvedConnectionId = resolveOptionalAllowlistedConnectionId(rawDatasource);

    const record = submitAccessRequest({
      actor,
      connectionId: resolvedConnectionId,
      schemaName: typeof body.schemaName === 'string' ? body.schemaName : undefined,
      tableName: body.tableName,
      columnName: body.columnName,
      requestedAccessLevel: rawLevel as RequestedAccessLevel,
      justification: body.justification,
      supportingContext:
        typeof body.supportingContext === 'string' ? body.supportingContext : undefined,
      requestedDurationMinutes: rawDuration,
    });

    res.status(201).json({
      success: true,
      message: 'Access request submitted',
      data: record,
    });
  } catch (err) {
    sendHttpError(res, err, ACCESS_REQUEST_ERROR_OPTIONS);
  }
}

export function listAccessRequestsHandler(req: Request, res: Response): void {
  try {
    if (!req.authUser) {
      throw new UnauthorizedError('Authentication required.');
    }

    const requesterUserId =
      req.query.requesterUserId !== undefined && String(req.query.requesterUserId).trim() !== ''
        ? Number(req.query.requesterUserId)
        : undefined;

    if (
      requesterUserId !== undefined &&
      (!Number.isInteger(requesterUserId) || requesterUserId <= 0)
    ) {
      throw new InvalidInputError('requesterUserId filter must be a positive integer.');
    }

    const items = listAccessRequestsForUser(req.authUser, {
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      requesterUserId,
    });

    res.status(200).json({
      success: true,
      count: items.length,
      data: items,
    });
  } catch (err) {
    sendHttpError(res, err, ACCESS_REQUEST_ERROR_OPTIONS);
  }
}

export function getAccessRequestByIdHandler(req: Request, res: Response): void {
  try {
    if (!req.authUser) {
      throw new UnauthorizedError('Authentication required.');
    }
    const id = Number(req.params.id);
    const detail = getAccessRequestByIdForUser(req.authUser, id);
    res.status(200).json({
      success: true,
      data: detail,
    });
  } catch (err) {
    sendHttpError(res, err, ACCESS_REQUEST_ERROR_OPTIONS);
  }
}

export function approveAccessRequestHandler(req: Request, res: Response): void {
  try {
    const actor = buildActorFromRequest(req);
    const id = Number(req.params.id);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    if (typeof body.approvalReason !== 'string') {
      throw new InvalidInputError('approvalReason is required.');
    }

    const rawLevel =
      typeof body.approvedAccessLevel === 'string'
        ? body.approvedAccessLevel.trim().toUpperCase()
        : '';

    const rawDuration =
      typeof body.approvedDurationMinutes === 'number'
        ? body.approvedDurationMinutes
        : Number(body.approvedDurationMinutes);

    const scope =
      body.approvedScope &&
      typeof body.approvedScope === 'object' &&
      !Array.isArray(body.approvedScope)
        ? (body.approvedScope as Record<string, unknown>)
        : undefined;

    if (!scope || typeof scope.tableName !== 'string' || typeof scope.columnName !== 'string') {
      throw new InvalidInputError('approvedScope with tableName and columnName is required.');
    }

    const detail = approveAccessRequest({
      accessRequestId: id,
      approver: actor,
      approvalReason: body.approvalReason,
      approvedAccessLevel: rawLevel as RequestedAccessLevel,
      approvedDurationMinutes: rawDuration,
      approvedScope: {
        tableName: scope.tableName,
        columnName: scope.columnName,
      },
    });

    res.status(200).json({
      success: true,
      message: 'Access request approved',
      data: detail,
    });
  } catch (err) {
    sendHttpError(res, err, ACCESS_REQUEST_ERROR_OPTIONS);
  }
}

export function rejectAccessRequestHandler(req: Request, res: Response): void {
  try {
    const actor = buildActorFromRequest(req);
    const id = Number(req.params.id);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    if (typeof body.reason !== 'string') {
      throw new InvalidInputError('Rejection reason is required.');
    }

    const detail = rejectAccessRequest({
      accessRequestId: id,
      approver: actor,
      reason: body.reason,
    });

    res.status(200).json({
      success: true,
      message: 'Access request rejected',
      data: detail,
    });
  } catch (err) {
    sendHttpError(res, err, ACCESS_REQUEST_ERROR_OPTIONS);
  }
}

export function revokeAccessRequestHandler(req: Request, res: Response): void {
  try {
    const actor = buildActorFromRequest(req);
    const id = Number(req.params.id);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    if (typeof body.reason !== 'string') {
      throw new InvalidInputError('Revocation reason is required.');
    }

    const detail = revokeAccessRequest({
      accessRequestId: id,
      actor,
      reason: body.reason,
    });

    res.status(200).json({
      success: true,
      message: 'Temporary access grant revoked',
      data: detail,
    });
  } catch (err) {
    sendHttpError(res, err, ACCESS_REQUEST_ERROR_OPTIONS);
  }
}
