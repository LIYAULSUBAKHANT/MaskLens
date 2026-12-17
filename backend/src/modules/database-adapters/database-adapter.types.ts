export type DatabaseType = 'sqlite' | 'postgres' | 'mysql';

export type SqlParserDialect = 'SQLite' | 'PostgreSQL' | 'MySQL';

export type NormalizedCanonicalDataType =
  | 'STRING'
  | 'INTEGER'
  | 'DECIMAL'
  | 'BOOLEAN'
  | 'DATE'
  | 'DATETIME'
  | 'JSON'
  | 'BINARY'
  | 'UUID'
  | 'UNKNOWN';

export interface SqliteConnectionConfig {
  connectionId: string;
  type: 'sqlite';
  filePath: string;
  defaultSchema: 'main';
  readOnly: true;
  fileMustExist: true;
}

export interface PostgresConnectionConfig {
  connectionId: string;
  type: 'postgres';
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  defaultSchema: string;
  ssl: boolean;
  serverPublicKey?: string;
  maxPoolSize: number;
  connectionTimeoutMs: number;
  idleTimeoutMs: number;
  statementTimeoutMs: number;
  readOnly: true;
}

export interface MysqlConnectionConfig {
  connectionId: string;
  type: 'mysql';
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  defaultSchema: string;
  ssl: boolean;
  serverPublicKey?: string;
  maxPoolSize: number;
  connectionTimeoutMs: number;
  readOnly: true;
}

export type DatabaseConnectionConfig =
  | SqliteConnectionConfig
  | PostgresConnectionConfig
  | MysqlConnectionConfig;

export interface SafeAdapterSummary {
  connectionId: string;
  type: DatabaseType;
  defaultSchema: string;
  readOnlyEnforced: boolean;
}

export interface DatabaseHealth {
  connectionId: string;
  type: DatabaseType;
  connected: boolean;
  mode: 'READ_ONLY';
  privilegesVerifiedReadOnly: boolean | null;
  databaseVersion: string | null;
  checkedAt: string;
  errorSummary: string | null;
}

export interface DatabaseCapabilities {
  type: DatabaseType;
  parserDialect: SqlParserDialect;
  parameterStyle: 'QUESTION_MARK' | 'DOLLAR_NUMBERED';
  supportsMultipleSchemas: boolean;
  supportsReadOnlyTransactions: boolean;
  supportsPrivilegeIntrospection: boolean;
  supportsForeignKeyDiscovery: boolean;
  supportsIndexDiscovery: boolean;
  supportsStatementTimeout: boolean;
  quotedIdentifierChar: '"' | '`';
  defaultSchema: string;
  systemSchemas: readonly string[];
}

export interface NormalizedSchema {
  connectionId: string;
  databaseType: DatabaseType;
  schemaName: string;
  isSystemSchema: boolean;
  isDefault: boolean;
}

export interface NormalizedTable {
  connectionId: string;
  databaseType: DatabaseType;
  schemaName: string;
  tableName: string;
  objectType: 'TABLE' | 'VIEW';
  nativeMeta: {
    isVirtual?: boolean;
    isWithoutRowId?: boolean;
    isStrict?: boolean;
    engine?: string | null;
  };
}

export interface NormalizedColumn {
  connectionId: string;
  databaseType: DatabaseType;
  schemaName: string;
  tableName: string;
  columnName: string;
  ordinalPosition: number;
  nativeDataType: string;
  normalizedDataType: NormalizedCanonicalDataType;
  isNullable: boolean;
  defaultExpression: string | null;
  isPrimaryKey: boolean;
  primaryKeyPosition: number;
  isHiddenOrGenerated: boolean;
}

export interface NormalizedForeignKey {
  connectionId: string;
  databaseType: DatabaseType;
  constraintName: string;
  sourceSchema: string;
  sourceTable: string;
  sourceColumns: string[];
  referencedSchema: string;
  referencedTable: string;
  referencedColumns: string[];
  onUpdateAction: string | null;
  onDeleteAction: string | null;
}

export interface NormalizedIndex {
  connectionId: string;
  databaseType: DatabaseType;
  schemaName: string;
  tableName: string;
  indexName: string;
  isUnique: boolean;
  isPrimary: boolean;
  isPartial: boolean;
  columns: Array<{
    columnName: string | null;
    position: number;
    sortOrder: 'ASC' | 'DESC' | null;
  }>;
}

export type AdapterBindValue = string | number | boolean | null;

export interface AdapterQueryExecutionRequest {
  canonicalSql: string;
  parameters: readonly AdapterBindValue[];
  rowLimitApplied: number;
  enforceTruncationProbe: boolean;
}

export interface AdapterQueryExecutionResult {
  rawRows: Record<string, unknown>[];
  rowLimitApplied: number;
  truncatedByLimit: boolean;
  executionMs: number;
}

export interface ReadOnlyTransactionHandle {
  connectionId: string;
  databaseType: DatabaseType;
  active: boolean;
  rollbackAndRelease(): Promise<void>;
}

export type AdapterErrorCode =
  | 'ADAPTER_CONFIGURATION_INVALID'
  | 'ADAPTER_NOT_FOUND'
  | 'ADAPTER_CONNECTION_FAILED'
  | 'ADAPTER_READ_ONLY_VIOLATION'
  | 'ADAPTER_UNSUPPORTED_CAPABILITY'
  | 'ADAPTER_METADATA_DISCOVERY_FAILED'
  | 'ADAPTER_QUERY_FAILED';

export class DatabaseAdapterError extends Error {
  public readonly code: AdapterErrorCode;
  public readonly statusCode: number;

  constructor(code: AdapterErrorCode, message: string, statusCode = 500) {
    super(message);
    this.name = 'DatabaseAdapterError';
    this.code = code;
    this.statusCode = statusCode;
  }
}
