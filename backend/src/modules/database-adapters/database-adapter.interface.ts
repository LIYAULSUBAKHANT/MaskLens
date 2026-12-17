import {
  AdapterQueryExecutionRequest,
  AdapterQueryExecutionResult,
  DatabaseCapabilities,
  DatabaseHealth,
  DatabaseType,
  NormalizedColumn,
  NormalizedForeignKey,
  NormalizedIndex,
  NormalizedSchema,
  NormalizedTable,
  ReadOnlyTransactionHandle,
} from './database-adapter.types';

/**
 * Unified read-only database adapter contract for SQLite, PostgreSQL, and MySQL.
 * Never exposes underlying driver pools, sockets, or mutable connections.
 */
export interface DatabaseAdapter {
  getConnectionId(): string;
  getType(): DatabaseType;
  getDefaultSchema(): string;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  close(): Promise<void>;
  healthCheck(): Promise<DatabaseHealth>;
  getCapabilities(): DatabaseCapabilities;
  discoverSchemas(): Promise<NormalizedSchema[]>;
  discoverTables(schemaName?: string): Promise<NormalizedTable[]>;
  discoverColumns(tableName: string, schemaName?: string): Promise<NormalizedColumn[]>;
  discoverForeignKeys(schemaName?: string): Promise<NormalizedForeignKey[]>;
  discoverIndexes(schemaName?: string): Promise<NormalizedIndex[]>;
  executeReadOnlySelect(
    request: AdapterQueryExecutionRequest
  ): Promise<AdapterQueryExecutionResult>;
  beginReadOnlyTransaction(): Promise<ReadOnlyTransactionHandle | null>;
}
