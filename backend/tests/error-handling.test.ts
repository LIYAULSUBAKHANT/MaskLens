import test from 'node:test';
import assert from 'node:assert/strict';
import express, { Request, Response } from 'express';
import http from 'node:http';
import {
  errorHandlerMiddleware,
  normalizeHttpError,
  notFoundMiddleware,
  sendHttpError,
} from '../src/middleware/error.middleware';
import {
  ForbiddenError,
  TooManyRequestsError,
  UnauthorizedError,
} from '../src/modules/auth/auth.service';
import { DatabaseAdapterError } from '../src/modules/database-adapters/database-adapter.types';
import { MaskingExecutionError } from '../src/modules/masking/masking-execution.types';
import { QueryGatewayError } from '../src/modules/query-gateway/query-gateway.types';
import {
  InvalidInputError,
  ResourceNotFoundError,
  ScanConflictError,
} from '../src/services/schema-scanner.service';
import { AppError } from '../src/utils/app-error';

async function requestJson(
  app: express.Express,
  method: string,
  path: string,
  body?: string,
  headers: Record<string, string> = {}
): Promise<{ status: number; json: Record<string, unknown> }> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  try {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers,
      body,
    });
    const json = (await res.json()) as Record<string, unknown>;
    return { status: res.status, json };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('Centralized error normalization maps all MaskLens domain errors and AppError accurately', () => {
  assert.deepEqual(normalizeHttpError(new InvalidInputError('Bad param')), {
    statusCode: 400,
    message: 'Bad param',
    isOperational: true,
  });

  assert.deepEqual(normalizeHttpError(new MaskingExecutionError('Invalid fixture')), {
    statusCode: 400,
    message: 'Invalid fixture',
    isOperational: true,
  });

  assert.deepEqual(
    normalizeHttpError(new UnauthorizedError('Auth needed'), { unauthorizedCode: 'UNAUTHORIZED' }),
    {
      statusCode: 401,
      code: 'UNAUTHORIZED',
      message: 'Auth needed',
      isOperational: true,
    }
  );

  assert.deepEqual(normalizeHttpError(new ForbiddenError('Denied')), {
    statusCode: 403,
    message: 'Denied',
    isOperational: true,
  });

  assert.deepEqual(normalizeHttpError(new ResourceNotFoundError('Missing row')), {
    statusCode: 404,
    message: 'Missing row',
    isOperational: true,
  });

  assert.deepEqual(normalizeHttpError(new ScanConflictError('Conflict')), {
    statusCode: 409,
    message: 'Conflict',
    isOperational: true,
  });

  assert.deepEqual(normalizeHttpError(new TooManyRequestsError('Slow down')), {
    statusCode: 429,
    message: 'Slow down',
    isOperational: true,
  });

  assert.deepEqual(
    normalizeHttpError(new DatabaseAdapterError('ADAPTER_NOT_FOUND', 'Unknown conn', 404)),
    {
      statusCode: 404,
      code: 'ADAPTER_NOT_FOUND',
      message: 'Unknown conn',
      isOperational: true,
    }
  );

  assert.deepEqual(
    normalizeHttpError(new AppError('Custom operational error', 422, 'UNPROCESSABLE_ENTITY')),
    {
      statusCode: 422,
      code: 'UNPROCESSABLE_ENTITY',
      message: 'Custom operational error',
      isOperational: true,
    }
  );

  assert.deepEqual(
    normalizeHttpError(new Error('SQLITE_ERROR: secret internal failure'), {
      fallbackMessage: 'Safe fallback',
      fallbackCode: 'INTERNAL_CODE',
    }),
    {
      statusCode: 500,
      code: 'INTERNAL_CODE',
      message: 'Safe fallback',
      isOperational: false,
    }
  );
});

test('Centralized Express error middleware handles AppError, JSON parse errors, unknown 500s without leaks, and 404s', async () => {
  const app = express();
  app.use(express.json());

  app.get('/app-error', () => {
    throw new AppError('Validation rejected', 400, 'BAD_INPUT');
  });

  app.get('/internal-crash', () => {
    throw new Error('pg password leaked postgres://admin:secret@host/db');
  });

  app.post('/json-target', (req: Request, res: Response) => {
    res.json({ ok: true, received: req.body });
  });

  app.get('/validation-envelope', (_req: Request, res: Response) => {
    sendHttpError(
      res,
      new QueryGatewayError('INFERENCE_BLOCKED', 'Inference rule violated', 403, {
        clause: 'WHERE',
        reasonCode: 'INF_WHERE_SENSITIVE',
      }),
      { validationEnvelope: true, unauthorizedCode: 'UNAUTHORIZED' }
    );
  });

  app.use(notFoundMiddleware);
  app.use(errorHandlerMiddleware);

  const appErrRes = await requestJson(app, 'GET', '/app-error');
  assert.equal(appErrRes.status, 400);
  assert.deepEqual(appErrRes.json, {
    success: false,
    code: 'BAD_INPUT',
    message: 'Validation rejected',
  });

  const crashRes = await requestJson(app, 'GET', '/internal-crash');
  assert.equal(crashRes.status, 500);
  assert.deepEqual(crashRes.json, {
    success: false,
    message: 'Internal server error',
  });
  assert.equal(JSON.stringify(crashRes.json).includes('secret'), false);

  const badJsonRes = await requestJson(app, 'POST', '/json-target', '{invalid-json', {
    'Content-Type': 'application/json',
  });
  assert.equal(badJsonRes.status, 400);
  assert.deepEqual(badJsonRes.json, {
    success: false,
    message: 'Invalid JSON request payload',
  });

  const notFoundRes = await requestJson(app, 'GET', '/does-not-exist');
  assert.equal(notFoundRes.status, 404);
  assert.deepEqual(notFoundRes.json, {
    success: false,
    message: 'Route not found',
  });

  const valRes = await requestJson(app, 'GET', '/validation-envelope');
  assert.equal(valRes.status, 403);
  assert.deepEqual(valRes.json, {
    success: false,
    valid: false,
    status: 'REJECTED',
    dryRun: true,
    executedAgainstDatabase: false,
    code: 'INFERENCE_BLOCKED',
    message: 'Inference rule violated',
    rejection: {
      errorCode: 'INFERENCE_BLOCKED',
      reason: 'Inference rule violated',
      clause: 'WHERE',
      decisionReasonCode: 'INF_WHERE_SENSITIVE',
    },
  });
});
