import path from 'node:path';
import dotenv from 'dotenv';
import { createDatabaseAdapter } from './database-adapter.factory';
import { DatabaseAdapter } from './database-adapter.interface';
import {
  DatabaseAdapterError,
  DatabaseConnectionConfig,
  MysqlConnectionConfig,
  PostgresConnectionConfig,
  SafeAdapterSummary,
  SqliteConnectionConfig,
} from './database-adapter.types';

const BACKEND_ROOT = path.resolve(__dirname, '../../..');
dotenv.config({ path: path.resolve(BACKEND_ROOT, '.env') });

export const DEFAULT_BANK_CONNECTION_ID = 'saffron_bank';
const SAFE_CONNECTION_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

interface RegistryEntry {
  config: DatabaseConnectionConfig;
  adapter: DatabaseAdapter;
  isSystemDefault: boolean;
}

const registryMap = new Map<string, RegistryEntry>();
let registryInitialized = false;

function parseEnvInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
  label: string
): number {
  if (!raw || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new DatabaseAdapterError(
      'ADAPTER_CONFIGURATION_INVALID',
      `Invalid environment integer for ${label}.`,
      500
    );
  }
  return parsed;
}

function buildDefaultSqliteConfig(): SqliteConnectionConfig {
  const rawPath = process.env.BANK_DB_PATH?.trim() || '../dataset/saffron_bank.db';
  if (rawPath.includes('\0')) {
    throw new DatabaseAdapterError(
      'ADAPTER_CONFIGURATION_INVALID',
      'Invalid BANK_DB_PATH configuration.',
      500
    );
  }
  const resolvedPath = path.isAbsolute(rawPath)
    ? path.normalize(rawPath)
    : path.resolve(BACKEND_ROOT, rawPath);

  return {
    connectionId: DEFAULT_BANK_CONNECTION_ID,
    type: 'sqlite',
    filePath: resolvedPath,
    defaultSchema: 'main',
    readOnly: true,
    fileMustExist: true,
  };
}

function buildOptionalPostgresConfigFromEnv(): PostgresConnectionConfig | null {
  if (process.env.MASKLENS_PG_ENABLED?.trim().toLowerCase() !== 'true') {
    return null;
  }
  const connectionId = (process.env.PG_CONNECTION_ID?.trim() || 'postgres_bank').toLowerCase();
  if (!SAFE_CONNECTION_ID_REGEX.test(connectionId)) {
    throw new DatabaseAdapterError(
      'ADAPTER_CONFIGURATION_INVALID',
      'Invalid PG_CONNECTION_ID format.',
      500
    );
  }

  return {
    connectionId,
    type: 'postgres',
    host: process.env.PG_HOST?.trim() || '',
    port: parseEnvInt(process.env.PG_PORT, 5432, 1, 65535, 'PG_PORT'),
    database: process.env.PG_DATABASE?.trim() || '',
    user: process.env.PG_USER?.trim() || '',
    password: process.env.PG_PASSWORD ?? '',
    defaultSchema: process.env.PG_SCHEMA?.trim() || 'public',
    ssl: process.env.PG_SSL?.trim().toLowerCase() === 'true',
    maxPoolSize: parseEnvInt(process.env.PG_POOL_MAX, 5, 1, 50, 'PG_POOL_MAX'),
    connectionTimeoutMs: parseEnvInt(
      process.env.PG_CONNECT_TIMEOUT_MS,
      5000,
      500,
      30000,
      'PG_CONNECT_TIMEOUT_MS'
    ),
    idleTimeoutMs: parseEnvInt(
      process.env.PG_IDLE_TIMEOUT_MS,
      30000,
      1000,
      300000,
      'PG_IDLE_TIMEOUT_MS'
    ),
    statementTimeoutMs: parseEnvInt(
      process.env.PG_STATEMENT_TIMEOUT_MS,
      10000,
      500,
      60000,
      'PG_STATEMENT_TIMEOUT_MS'
    ),
    readOnly: true,
  };
}

function buildOptionalMysqlConfigFromEnv(): MysqlConnectionConfig | null {
  if (process.env.MASKLENS_MYSQL_ENABLED?.trim().toLowerCase() !== 'true') {
    return null;
  }
  const connectionId = (process.env.MYSQL_CONNECTION_ID?.trim() || 'mysql_bank').toLowerCase();
  if (!SAFE_CONNECTION_ID_REGEX.test(connectionId)) {
    throw new DatabaseAdapterError(
      'ADAPTER_CONFIGURATION_INVALID',
      'Invalid MYSQL_CONNECTION_ID format.',
      500
    );
  }
  const database = process.env.MYSQL_DATABASE?.trim() || '';

  return {
    connectionId,
    type: 'mysql',
    host: process.env.MYSQL_HOST?.trim() || '',
    port: parseEnvInt(process.env.MYSQL_PORT, 3306, 1, 65535, 'MYSQL_PORT'),
    database,
    user: process.env.MYSQL_USER?.trim() || '',
    password: process.env.MYSQL_PASSWORD ?? '',
    defaultSchema: process.env.MYSQL_SCHEMA?.trim() || database,
    ssl: process.env.MYSQL_SSL?.trim().toLowerCase() === 'true',
    maxPoolSize: parseEnvInt(process.env.MYSQL_POOL_MAX, 5, 1, 50, 'MYSQL_POOL_MAX'),
    connectionTimeoutMs: parseEnvInt(
      process.env.MYSQL_CONNECT_TIMEOUT_MS,
      5000,
      500,
      30000,
      'MYSQL_CONNECT_TIMEOUT_MS'
    ),
    readOnly: true,
  };
}

export function initializeAdapterRegistry(): void {
  if (registryInitialized) {
    return;
  }

  const sqliteConfig = buildDefaultSqliteConfig();
  registryMap.set(sqliteConfig.connectionId.toLowerCase(), {
    config: sqliteConfig,
    adapter: createDatabaseAdapter(sqliteConfig, { useSharedBankSingleton: true }),
    isSystemDefault: true,
  });

  const pgConfig = buildOptionalPostgresConfigFromEnv();
  if (pgConfig) {
    registryMap.set(pgConfig.connectionId.toLowerCase(), {
      config: pgConfig,
      adapter: createDatabaseAdapter(pgConfig),
      isSystemDefault: false,
    });
  }

  const mysqlConfig = buildOptionalMysqlConfigFromEnv();
  if (mysqlConfig) {
    registryMap.set(mysqlConfig.connectionId.toLowerCase(), {
      config: mysqlConfig,
      adapter: createDatabaseAdapter(mysqlConfig),
      isSystemDefault: false,
    });
  }

  registryInitialized = true;
}

/**
 * Registers a server-side adapter instance into the runtime allowlist (for server configuration or controlled tests).
 * Never accepts untrusted client-submitted hostnames or credentials via public APIs.
 */
export function registerServerSideAdapter(
  config: DatabaseConnectionConfig,
  options: { useSharedBankSingleton?: boolean } = {}
): DatabaseAdapter {
  initializeAdapterRegistry();
  const normalizedId = config.connectionId.trim().toLowerCase();
  if (!SAFE_CONNECTION_ID_REGEX.test(normalizedId)) {
    throw new DatabaseAdapterError(
      'ADAPTER_CONFIGURATION_INVALID',
      'Connection identifier contains disallowed characters.',
      400
    );
  }
  const adapter = createDatabaseAdapter({ ...config, connectionId: normalizedId }, options);
  registryMap.set(normalizedId, {
    config: { ...config, connectionId: normalizedId },
    adapter,
    isSystemDefault: false,
  });
  return adapter;
}

export async function unregisterServerSideAdapter(connectionId: string): Promise<void> {
  const key = connectionId.trim().toLowerCase();
  const entry = registryMap.get(key);
  if (!entry || entry.isSystemDefault) {
    return;
  }
  registryMap.delete(key);
  await entry.adapter.close();
}

export function resolveAllowlistedAdapter(rawConnectionId?: string): DatabaseAdapter {
  initializeAdapterRegistry();
  const candidate =
    rawConnectionId === undefined || rawConnectionId.trim() === ''
      ? DEFAULT_BANK_CONNECTION_ID
      : rawConnectionId.trim();

  if (!SAFE_CONNECTION_ID_REGEX.test(candidate)) {
    throw new DatabaseAdapterError(
      'ADAPTER_NOT_FOUND',
      'Invalid or unauthorized database connection identifier.',
      400
    );
  }

  const entry = registryMap.get(candidate.toLowerCase());
  if (!entry) {
    throw new DatabaseAdapterError(
      'ADAPTER_NOT_FOUND',
      'Requested database connection is not configured in the server allowlist.',
      404
    );
  }

  return entry.adapter;
}

/**
 * Validates and resolves an optional connectionId against the server allowlist.
 * Rejects empty strings, malformed characters, SSRF payloads, or unregistered connections.
 */
export function resolveOptionalAllowlistedConnectionId(raw: unknown): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new DatabaseAdapterError(
      'ADAPTER_NOT_FOUND',
      'connectionId must be a non-empty allowlisted connection identifier.',
      400
    );
  }
  return resolveAllowlistedAdapter(raw.trim()).getConnectionId();
}

export function listSafeAdapterSummaries(): SafeAdapterSummary[] {
  initializeAdapterRegistry();
  const summaries: SafeAdapterSummary[] = [];
  for (const entry of registryMap.values()) {
    summaries.push({
      connectionId: entry.adapter.getConnectionId(),
      type: entry.adapter.getType(),
      defaultSchema: entry.adapter.getDefaultSchema(),
      readOnlyEnforced: entry.config.readOnly === true,
    });
  }
  return summaries;
}

export async function closeAllRegisteredAdapters(): Promise<void> {
  for (const entry of registryMap.values()) {
    await entry.adapter.close();
  }
}
