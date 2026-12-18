import path from 'node:path';
import dotenv from 'dotenv';
import express, { Application, Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { closeDatabases, getBankDatabase } from './config/database';
import { initializeMetadataDatabase } from './config/metadata';
import databaseRoutes from './routes/database.routes';
import schemaRoutes from './routes/schema.routes';
import piiDetectionRoutes from './modules/pii-detection/pii-detection.routes';
import classificationRoutes from './modules/classification/classification.routes';
import authRoutes from './modules/auth/auth.routes';
import rbacRoutes from './modules/rbac/rbac.routes';
import policyRoutes from './modules/policies/policy.routes';
import maskingExecutionRoutes from './modules/masking/masking-execution.routes';
import queryGatewayRoutes from './modules/query-gateway/query-gateway.routes';
import auditRoutes from './modules/audit/audit.routes';
import accessRequestRoutes from './modules/access-requests/access-requests.routes';
import nerRoutes from './modules/ner/ner.routes';
import sentinelRoutes from './routes/sentinel.routes';
import { getAuthConfig, getRuntimeSecurityConfig } from './config/auth.config';
import { createApiRateLimiter } from './middleware/auth.middleware';
import { errorHandlerMiddleware, notFoundMiddleware } from './middleware/error.middleware';
import { bootstrapInitialAdminFromEnv } from './modules/auth/auth.service';
import {
  closeAllRegisteredAdapters,
  initializeAdapterRegistry,
  listSafeAdapterSummaries,
} from './modules/database-adapters/database-adapter.registry';
import { recordBestEffortAuditEvent } from './modules/audit/audit.service';

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

interface HealthResponse {
  success: boolean;
  application: string;
  message: string;
  environment: string;
}

const DEFAULT_PORT = 5000;

/**
 * Safely parses and validates the configured TCP port, falling back to 5000 if invalid.
 */
function resolvePort(rawPort: string | undefined): number {
  if (!rawPort || rawPort.trim() === '') {
    return DEFAULT_PORT;
  }

  const parsedPort = Number(rawPort.trim());
  if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
    console.warn(
      `[MaskLens] Invalid PORT configuration "${rawPort}". Falling back to default port ${DEFAULT_PORT}.`
    );
    return DEFAULT_PORT;
  }

  return parsedPort;
}

const runtimeSecurity = getRuntimeSecurityConfig();
const port = resolvePort(process.env.PORT);
const environment = runtimeSecurity.environment;
const allowedOriginSet = new Set(runtimeSecurity.allowedOrigins);
const frontendOrigin = runtimeSecurity.allowedOrigins.join(', ');

const app: Application = express();

app.disable('x-powered-by');
app.set('trust proxy', runtimeSecurity.trustProxy);

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
      },
    },
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'no-referrer' },
    hsts: runtimeSecurity.isProduction ? { maxAge: 31536000, includeSubDomains: true } : false,
  })
);
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOriginSet.has(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error('Origin not allowed by MaskLens CORS policy'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);
app.use(express.json({ limit: '100kb' }));

const queryRateLimiter = createApiRateLimiter(
  runtimeSecurity.apiRateLimitWindowMs,
  runtimeSecurity.apiRateLimitMaxRequests
);

app.get('/api/health', (_req: Request, res: Response<HealthResponse>) => {
  res.status(200).json({
    success: true,
    application: 'MaskLens',
    message: 'Backend is running successfully',
    environment,
  });
});

app.use('/api/database', databaseRoutes);
app.use('/api/schema', schemaRoutes);
app.use('/api/pii-detection', piiDetectionRoutes);
app.use('/api/classification', classificationRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/rbac', rbacRoutes);
app.use('/api/policies', policyRoutes);
app.use('/api/masking', maskingExecutionRoutes);
app.use('/api/query', queryRateLimiter, queryGatewayRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/access-requests', accessRequestRoutes);
app.use('/api/ner', nerRoutes);
app.use('/api/sentinel', sentinelRoutes);

app.use(notFoundMiddleware);
app.use(errorHandlerMiddleware);

async function startServer(): Promise<void> {
  try {
    getAuthConfig();
    getBankDatabase();
    initializeMetadataDatabase();
    initializeAdapterRegistry();
    for (const adapter of listSafeAdapterSummaries()) {
      recordBestEffortAuditEvent({
        actorUserId: null,
        eventType: 'AUDIT',
        action: 'DATASOURCE_REGISTERED',
        resourceType: 'DATASOURCE',
        resourceId: adapter.connectionId,
        outcome: 'SUCCESS',
        metadata: {
          databaseType: adapter.type,
          defaultSchema: adapter.defaultSchema,
          readOnlyEnforced: adapter.readOnlyEnforced,
        },
      });
    }
    await bootstrapInitialAdminFromEnv();

    const server = app.listen(port, () => {
      console.log(
        `[MaskLens] Backend server started on http://localhost:${port} (env: ${environment}, allowed origin(s): ${frontendOrigin})`
      );
      console.log('[MaskLens] Bank DB: READ_ONLY | Metadata DB: READ_WRITE (separate)');
    });

    server.requestTimeout = 30000;
    server.headersTimeout = 35000;
    server.keepAliveTimeout = 65000;

    let shuttingDown = false;
    const shutdown = (): void => {
      if (shuttingDown) {
        return;
      }
      shuttingDown = true;
      const forceTimer = setTimeout(() => {
        console.error('[MaskLens] Graceful shutdown timed out; forcing process exit.');
        process.exit(1);
      }, 10000);
      forceTimer.unref();

      server.close(() => {
        void closeAllRegisteredAdapters().finally(() => {
          closeDatabases();
          clearTimeout(forceTimer);
          process.exit(0);
        });
      });
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown initialization error';
    console.error(`[MaskLens] Startup aborted: ${message}`);
    closeDatabases();
    process.exit(1);
  }
}

void startServer();
