import { NextFunction, Request, Response } from 'express';
import { DatabaseAdapterError } from '../modules/database-adapters/database-adapter.types';
import { QueryGatewayError } from '../modules/query-gateway/query-gateway.types';
import { AppError } from '../utils/app-error';

export interface ErrorResponsePayload {
  success: false;
  code?: string;
  message: string;
}

export interface ValidationErrorEnvelopePayload {
  success: false;
  valid: false;
  status: 'REJECTED';
  dryRun: true;
  executedAgainstDatabase: false;
  code: string;
  message: string;
  rejection?: {
    errorCode: string;
    reason: string;
    clause: string | null;
    decisionReasonCode: string;
  };
}

export interface HttpErrorOptions {
  contextLabel?: string;
  fallbackMessage?: string;
  fallbackCode?: string;
  unauthorizedCode?: string;
  validationEnvelope?: boolean;
}

export interface NormalizedHttpError {
  statusCode: number;
  code?: string;
  message: string;
  isOperational: boolean;
  validationDetails?: {
    clause: string | null;
    reasonCode: string;
  };
}

function sanitizeLogMessage(raw: string): string {
  return raw
    .replace(/[\r\n]+/g, ' ')
    .replace(/:\/\/[^:@\s/]+:[^@\s/]+@/g, '://[REDACTED]@')
    .replace(/(password|secret|token|authorization)\s{0,8}[:=]\s{0,8}\S+/gi, '$1=[REDACTED]')
    .slice(0, 300);
}

/**
 * Maps known operational/domain errors and Express parser/CORS errors into a
 * safe HTTP error descriptor without exposing internal SQL, credentials, or stack traces.
 */
export function normalizeHttpError(
  err: unknown,
  options: HttpErrorOptions = {}
): NormalizedHttpError {
  if (err instanceof AppError) {
    const resolvedCode =
      err.statusCode === 401 && !err.code && options.unauthorizedCode
        ? options.unauthorizedCode
        : err.code;
    return {
      statusCode: err.statusCode,
      ...(resolvedCode !== undefined ? { code: resolvedCode } : {}),
      message: err.message,
      isOperational: err.isOperational,
    };
  }

  if (err instanceof DatabaseAdapterError) {
    return {
      statusCode: err.statusCode,
      code: err.code,
      message: err.message,
      isOperational: true,
    };
  }

  if (err instanceof QueryGatewayError) {
    return {
      statusCode: err.statusCode,
      code: err.code,
      message: err.message,
      isOperational: true,
      validationDetails: {
        clause: err.details?.clause ?? null,
        reasonCode: err.details?.reasonCode ?? err.code,
      },
    };
  }

  if (err instanceof SyntaxError && 'body' in err) {
    return {
      statusCode: 400,
      message: 'Invalid JSON request payload',
      isOperational: true,
    };
  }

  if (err instanceof Error && err.message.includes('CORS policy')) {
    return {
      statusCode: 403,
      message: 'Origin not permitted by CORS policy',
      isOperational: true,
    };
  }

  // Fallback mapping by domain error class name preserves backwards compatibility
  // even when subclasses were thrown across module boundaries.
  if (err instanceof Error) {
    switch (err.name) {
      case 'InvalidInputError':
      case 'MaskingExecutionError':
        return {
          statusCode: 400,
          message: err.message,
          isOperational: true,
        };
      case 'UnauthorizedError':
        return {
          statusCode: 401,
          code: options.unauthorizedCode,
          message: err.message,
          isOperational: true,
        };
      case 'ForbiddenError':
        return {
          statusCode: 403,
          message: err.message,
          isOperational: true,
        };
      case 'ResourceNotFoundError':
        return {
          statusCode: 404,
          message: err.message,
          isOperational: true,
        };
      case 'ScanConflictError':
        return {
          statusCode: 409,
          message: err.message,
          isOperational: true,
        };
      case 'TooManyRequestsError':
        return {
          statusCode: 429,
          message: err.message,
          isOperational: true,
        };
      default:
        break;
    }
  }

  return {
    statusCode: 500,
    code: options.fallbackCode,
    message: options.fallbackMessage ?? 'Internal server error',
    isOperational: false,
  };
}

/**
 * Formats and writes a consistent JSON error response from a controller or Express middleware,
 * logging unexpected errors safely on the server without revealing internal details to clients.
 */
export function sendHttpError(res: Response, err: unknown, options: HttpErrorOptions = {}): void {
  const normalized = normalizeHttpError(err, options);

  if (!normalized.isOperational || normalized.statusCode >= 500) {
    const label = options.contextLabel ? `${options.contextLabel} ` : '';
    const safeMsg =
      err instanceof Error ? sanitizeLogMessage(err.message) : 'Unexpected server error';
    console.error(`[MaskLens] ${label}error (${normalized.statusCode}): ${safeMsg}`);
  }

  if (options.validationEnvelope && normalized.statusCode !== 401) {
    const effectiveCode = normalized.code ?? options.fallbackCode ?? 'QUERY_EXECUTION_FAILED';
    const payload: ValidationErrorEnvelopePayload = {
      success: false,
      valid: false,
      status: 'REJECTED',
      dryRun: true,
      executedAgainstDatabase: false,
      code: effectiveCode,
      message:
        normalized.statusCode === 500 && !normalized.isOperational
          ? (options.fallbackMessage ?? 'Query validation failed.')
          : normalized.message,
    };

    if (normalized.validationDetails) {
      payload.rejection = {
        errorCode: effectiveCode,
        reason: normalized.message,
        clause: normalized.validationDetails.clause,
        decisionReasonCode: normalized.validationDetails.reasonCode,
      };
    }

    res.status(normalized.statusCode).json(payload);
    return;
  }

  const body: ErrorResponsePayload = {
    success: false,
    ...(normalized.code ? { code: normalized.code } : {}),
    message: normalized.message,
  };

  res.status(normalized.statusCode).json(body);
}

/**
 * Central Express 404 Not Found middleware.
 */
export function notFoundMiddleware(_req: Request, res: Response<ErrorResponsePayload>): void {
  res.status(404).json({
    success: false,
    message: 'Route not found',
  });
}

/**
 * Central Express error-handling middleware mounted after all routes.
 */
export function errorHandlerMiddleware(
  err: unknown,
  _req: Request,
  res: Response,
  next: NextFunction
): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  sendHttpError(res, err, {
    contextLabel: 'Request',
    fallbackMessage: 'Internal server error',
  });
}
