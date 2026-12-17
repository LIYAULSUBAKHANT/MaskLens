import { Request, Response } from 'express';
import {
  extractRequestAuditContext,
  recordBestEffortAuditEvent,
} from '../audit/audit.service';
import { UnauthorizedError } from '../auth/auth.service';
import {
  executeQueryThroughGatewayAsync,
  validateQueryThroughGateway,
} from './query-gateway.service';
import { QueryGatewayError } from './query-gateway.types';

const ALLOWED_REQUEST_KEYS = new Set(['sql', 'parameters', 'connectionId']);

function parseGatewayRequestBody(req: Request): {
  userId: number;
  sql: string;
  parameters: unknown[] | undefined;
  connectionId: string | undefined;
} {
  if (!req.authUser) {
    throw new UnauthorizedError('Authentication required.');
  }

  const body = (req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? req.body
    : null) as Record<string, unknown> | null;

  if (!body) {
    throw new QueryGatewayError(
      'INVALID_PARAMETERS',
      'Request body must be a JSON object containing sql and optional parameters.',
      400
    );
  }

  for (const key of Object.keys(body)) {
    if (!ALLOWED_REQUEST_KEYS.has(key)) {
      throw new QueryGatewayError(
        'INVALID_PARAMETERS',
        `Unexpected request field "${key}": only "sql", "parameters", and "connectionId" are permitted.`,
        400
      );
    }
  }

  if (typeof body.sql !== 'string') {
    throw new QueryGatewayError('INVALID_SQL', 'sql must be a string.', 400);
  }

  if (body.connectionId !== undefined && typeof body.connectionId !== 'string') {
    throw new QueryGatewayError('UNKNOWN_CONNECTION', 'connectionId must be a string.', 400);
  }

  return {
    userId: req.authUser.userId,
    sql: body.sql,
    parameters: body.parameters as unknown[] | undefined,
    connectionId: body.connectionId as string | undefined,
  };
}

function safeSqlLengthFromRequest(req: Request): number {
  return req.body &&
    typeof req.body === 'object' &&
    typeof (req.body as Record<string, unknown>).sql === 'string'
    ? ((req.body as Record<string, unknown>).sql as string).length
    : 0;
}

function handleGatewayError(
  err: unknown,
  res: Response,
  validationEnvelope = false
): void {
  if (err instanceof UnauthorizedError) {
    res.status(401).json({
      success: false,
      code: 'UNAUTHORIZED',
      message: err.message,
    });
    return;
  }

  if (err instanceof QueryGatewayError) {
    if (validationEnvelope) {
      res.status(err.statusCode).json({
        success: false,
        valid: false,
        status: 'REJECTED',
        dryRun: true,
        executedAgainstDatabase: false,
        code: err.code,
        message: err.message,
        rejection: {
          errorCode: err.code,
          reason: err.message,
          clause: err.details?.clause ?? null,
          decisionReasonCode: err.details?.reasonCode ?? err.code,
        },
      });
      return;
    }

    res.status(err.statusCode).json({
      success: false,
      code: err.code,
      message: err.message,
    });
    return;
  }

  const safeMsg = err instanceof Error ? err.message : 'Unexpected query gateway error';
  console.error(`[MaskLens] Query gateway error: ${safeMsg}`);
  if (validationEnvelope) {
    res.status(500).json({
      success: false,
      valid: false,
      status: 'REJECTED',
      dryRun: true,
      executedAgainstDatabase: false,
      code: 'QUERY_EXECUTION_FAILED',
      message: 'Query validation failed.',
    });
    return;
  }
  res.status(500).json({
    success: false,
    code: 'QUERY_EXECUTION_FAILED',
    message: 'Query gateway execution failed.',
  });
}

export function validateQueryHandler(req: Request, res: Response): void {
  const ctx = extractRequestAuditContext(req);
  try {
    const parsedInput = parseGatewayRequestBody(req);
    const validation = validateQueryThroughGateway({
      authenticatedUserId: parsedInput.userId,
      sql: parsedInput.sql,
      parameters: parsedInput.parameters,
      connectionId: parsedInput.connectionId,
      auditContext: ctx,
    });

    res.status(200).json({
      success: true,
      ...validation,
    });
  } catch (err) {
    if (
      err instanceof QueryGatewayError &&
      err.code !== 'INFERENCE_PROTECTION_REJECTED'
    ) {
      recordBestEffortAuditEvent({
        actorUserId: req.authUser?.userId ?? null,
        eventType: 'QUERY',
        action: 'QUERY_VALIDATION_REJECTED',
        resourceType: 'SQL_QUERY',
        resourceId: null,
        outcome: 'REJECTED',
        reasonCode: err.code,
        requestId: ctx.requestId,
        sourceIp: ctx.sourceIp,
        metadata: {
          clause: err.details?.clause ?? null,
          sqlLength: safeSqlLengthFromRequest(req),
        },
      });
    }
    handleGatewayError(err, res, true);
  }
}

export async function executeQueryHandler(req: Request, res: Response): Promise<void> {
  const ctx = extractRequestAuditContext(req);
  try {
    const parsedInput = parseGatewayRequestBody(req);
    const result = await executeQueryThroughGatewayAsync({
      authenticatedUserId: parsedInput.userId,
      sql: parsedInput.sql,
      parameters: parsedInput.parameters,
      connectionId: parsedInput.connectionId,
      auditContext: ctx,
    });

    res.status(200).json({
      success: true,
      queryMetadata: result.queryMetadata,
      summary: result.summary,
      rows: result.rows,
      explainMyMask: result.explainMyMask,
    });
  } catch (err) {
    if (
      err instanceof QueryGatewayError &&
      err.code !== 'INFERENCE_PROTECTION_REJECTED'
    ) {
      recordBestEffortAuditEvent({
        actorUserId: req.authUser?.userId ?? null,
        eventType: 'QUERY',
        action: 'QUERY_REJECTED',
        resourceType: 'SQL_QUERY',
        resourceId: null,
        outcome: 'REJECTED',
        reasonCode: err.code,
        requestId: ctx.requestId,
        sourceIp: ctx.sourceIp,
        metadata: {
          sqlLength: safeSqlLengthFromRequest(req),
        },
      });
    }
    handleGatewayError(err, res, false);
  }
}
