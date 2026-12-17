import fs from 'node:fs';
import Database from 'better-sqlite3';
import { getBankDatabase } from '../../../../config/database';
import { DatabaseAdapter } from '../../database-adapter.interface';
import {
  AdapterQueryExecutionRequest,
  AdapterQueryExecutionResult,
  DatabaseAdapterError,
  DatabaseCapabilities,
  DatabaseHealth,
  DatabaseType,
  NormalizedColumn,
  NormalizedForeignKey,
  NormalizedIndex,
  NormalizedSchema,
  NormalizedTable,
  ReadOnlyTransactionHandle,
  SqliteConnectionConfig,
} from '../../database-adapter.types';
import {
  normalizeColumnRecord,
  normalizeForeignKeyRecord,
  normalizeIndexRecord,
  normalizeSchemaRecord,
  normalizeTableRecord,
  validateIdentifierSafe,
} from '../../schema/schema-normalizer.service';

interface PragmaDatabaseListRow {
  seq: number;
  name: string;
  file: string;
}

interface PragmaTableListRow {
  schema: string;
  name: string;
  type: string;
  ncol: number;
  wr: number;
  strict: number;
}

interface PragmaTableXInfoRow {
  cid: number;
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
  hidden: number;
}

interface PragmaForeignKeyRow {
  id: number;
  seq: number;
  table: string;
  from: string;
  to: string | null;
  on_update: string;
  on_delete: string;
  match: string;
}

interface PragmaIndexListRow {
  seq: number;
  name: string;
  unique: number;
  origin: string;
  partial: number;
}

interface PragmaIndexXInfoRow {
  seqno: number;
  cid: number;
  name: string | null;
  desc: number;
  coll: string;
  key: number;
}

function quoteSqliteIdentifier(identifier: string): string {
  const safe = validateIdentifierSafe(identifier, 'SQLite identifier');
  return `"${safe.replace(/"/g, '""')}"`;
}

export class SqliteDatabaseAdapter implements DatabaseAdapter {
  private readonly config: SqliteConnectionConfig;
  private readonly useSharedBankSingleton: boolean;
  private dedicatedDb: Database.Database | null = null;
  private connected = false;

  constructor(config: SqliteConnectionConfig, useSharedBankSingleton = true) {
    if (!config.connectionId.trim() || !config.filePath.trim()) {
      throw new DatabaseAdapterError(
        'ADAPTER_CONFIGURATION_INVALID',
        'SQLite adapter configuration requires connectionId and filePath.',
        400
      );
    }
    this.config = config;
    this.useSharedBankSingleton = useSharedBankSingleton;
  }

  public getConnectionId(): string {
    return this.config.connectionId;
  }

  public getType(): DatabaseType {
    return 'sqlite';
  }

  public getDefaultSchema(): string {
    return this.config.defaultSchema;
  }

  private getReadOnlyConnection(): Database.Database {
    const db = this.useSharedBankSingleton ? getBankDatabase() : this.ensureDedicatedDb();
    if (!db.open || !db.readonly) {
      throw new DatabaseAdapterError(
        'ADAPTER_READ_ONLY_VIOLATION',
        'SQLite adapter connection is not open in READ_ONLY mode.',
        500
      );
    }
    return db;
  }

  private ensureDedicatedDb(): Database.Database {
    if (this.dedicatedDb && this.dedicatedDb.open) {
      return this.dedicatedDb;
    }
    if (!fs.existsSync(this.config.filePath)) {
      throw new DatabaseAdapterError(
        'ADAPTER_CONNECTION_FAILED',
        'Configured SQLite database file does not exist.',
        500
      );
    }
    const db = new Database(this.config.filePath, {
      readonly: true,
      fileMustExist: true,
    });
    if (!db.readonly) {
      db.close();
      throw new DatabaseAdapterError(
        'ADAPTER_READ_ONLY_VIOLATION',
        'SQLite connection failed READ_ONLY verification.',
        500
      );
    }
    this.dedicatedDb = db;
    return db;
  }

  public async connect(): Promise<void> {
    this.getReadOnlyConnection();
    this.connected = true;
  }

  public async disconnect(): Promise<void> {
    if (!this.useSharedBankSingleton && this.dedicatedDb && this.dedicatedDb.open) {
      this.dedicatedDb.close();
    }
    this.dedicatedDb = null;
    this.connected = false;
  }

  public async close(): Promise<void> {
    await this.disconnect();
  }

  public async healthCheck(): Promise<DatabaseHealth> {
    const checkedAt = new Date().toISOString();
    try {
      const db = this.getReadOnlyConnection();
      const ping = db
        .prepare<[], { ok: number; version: string }>(
          'SELECT 1 AS ok, sqlite_version() AS version'
        )
        .get();
      const ok = Boolean(db.open && db.readonly && ping?.ok === 1);
      return {
        connectionId: this.config.connectionId,
        type: 'sqlite',
        connected: ok,
        mode: 'READ_ONLY',
        privilegesVerifiedReadOnly: ok,
        databaseVersion: ping?.version ? `SQLite ${ping.version}` : null,
        checkedAt,
        errorSummary: ok ? null : 'SQLite read-only verification failed.',
      };
    } catch {
      return {
        connectionId: this.config.connectionId,
        type: 'sqlite',
        connected: false,
        mode: 'READ_ONLY',
        privilegesVerifiedReadOnly: false,
        databaseVersion: null,
        checkedAt,
        errorSummary: 'SQLite health check failed.',
      };
    }
  }

  public getCapabilities(): DatabaseCapabilities {
    return {
      type: 'sqlite',
      parserDialect: 'SQLite',
      parameterStyle: 'QUESTION_MARK',
      supportsMultipleSchemas: false,
      supportsReadOnlyTransactions: false,
      supportsPrivilegeIntrospection: false,
      supportsForeignKeyDiscovery: true,
      supportsIndexDiscovery: true,
      supportsStatementTimeout: false,
      quotedIdentifierChar: '"',
      defaultSchema: this.config.defaultSchema,
      systemSchemas: ['temp', 'sqlite_internal'],
    };
  }

  public async beginReadOnlyTransaction(): Promise<ReadOnlyTransactionHandle | null> {
    // SQLite enforces read-only access at file open time (readonly: true); explicit READ ONLY tx SQL is unsupported.
    return null;
  }

  public async discoverSchemas(): Promise<NormalizedSchema[]> {
    try {
      const db = this.getReadOnlyConnection();
      const rows = db.prepare<[], PragmaDatabaseListRow>('PRAGMA database_list').all();
      return rows.map((row) =>
        normalizeSchemaRecord({
          connectionId: this.config.connectionId,
          databaseType: 'sqlite',
          schemaName: row.name,
          defaultSchema: this.config.defaultSchema,
        })
      );
    } catch {
      throw new DatabaseAdapterError(
        'ADAPTER_METADATA_DISCOVERY_FAILED',
        'Failed to discover SQLite schemas.',
        500
      );
    }
  }

  public async discoverTables(schemaName?: string): Promise<NormalizedTable[]> {
    const targetSchema = (schemaName?.trim() || this.config.defaultSchema).toLowerCase();
    try {
      const db = this.getReadOnlyConnection();
      const rows = db.prepare<[], PragmaTableListRow>('PRAGMA table_list').all();
      const tables: NormalizedTable[] = [];

      for (const row of rows) {
        if (row.schema.toLowerCase() !== targetSchema) {
          continue;
        }
        if (row.name.toLowerCase().startsWith('sqlite_')) {
          continue;
        }
        if (row.type !== 'table' && row.type !== 'view' && row.type !== 'virtual') {
          continue;
        }

        tables.push(
          normalizeTableRecord({
            connectionId: this.config.connectionId,
            databaseType: 'sqlite',
            schemaName: row.schema,
            tableName: row.name,
            objectType: row.type === 'view' ? 'VIEW' : 'TABLE',
            nativeMeta: {
              isVirtual: row.type === 'virtual',
              isWithoutRowId: row.wr === 1,
              isStrict: row.strict === 1,
            },
          })
        );
      }

      return tables;
    } catch {
      throw new DatabaseAdapterError(
        'ADAPTER_METADATA_DISCOVERY_FAILED',
        'Failed to discover SQLite tables.',
        500
      );
    }
  }

  public async discoverColumns(
    tableName: string,
    schemaName?: string
  ): Promise<NormalizedColumn[]> {
    const targetSchema = schemaName?.trim() || this.config.defaultSchema;
    const quotedTable = quoteSqliteIdentifier(tableName);
    try {
      const db = this.getReadOnlyConnection();
      const rows = db
        .prepare<[], PragmaTableXInfoRow>(`PRAGMA table_xinfo(${quotedTable})`)
        .all();

      return rows.map((col, idx) =>
        normalizeColumnRecord({
          connectionId: this.config.connectionId,
          databaseType: 'sqlite',
          schemaName: targetSchema,
          tableName,
          columnName: col.name,
          ordinalPosition: idx + 1,
          nativeDataType: col.type,
          isNullable: col.notnull === 0,
          defaultExpression: col.dflt_value,
          primaryKeyPosition: col.pk,
          isHiddenOrGenerated: col.hidden !== 0,
        })
      );
    } catch {
      throw new DatabaseAdapterError(
        'ADAPTER_METADATA_DISCOVERY_FAILED',
        'Failed to discover SQLite table columns.',
        500
      );
    }
  }

  public async discoverForeignKeys(schemaName?: string): Promise<NormalizedForeignKey[]> {
    const targetSchema = schemaName?.trim() || this.config.defaultSchema;
    const tables = await this.discoverTables(targetSchema);
    const db = this.getReadOnlyConnection();
    const results: NormalizedForeignKey[] = [];

    try {
      for (const tbl of tables) {
        if (tbl.objectType !== 'TABLE') {
          continue;
        }
        const quoted = quoteSqliteIdentifier(tbl.tableName);
        const fkRows = db
          .prepare<[], PragmaForeignKeyRow>(`PRAGMA foreign_key_list(${quoted})`)
          .all();

        const grouped = new Map<number, PragmaForeignKeyRow[]>();
        for (const row of fkRows) {
          const list = grouped.get(row.id) ?? [];
          list.push(row);
          grouped.set(row.id, list);
        }

        for (const [fkId, group] of grouped.entries()) {
          group.sort((a, b) => a.seq - b.seq);
          const refTable = group[0].table;
          let fallbackPkCols: string[] | null = null;
          if (group.some((g) => !g.to)) {
            const pkMeta = await this.discoverColumns(refTable, targetSchema);
            fallbackPkCols = pkMeta
              .filter((c) => c.isPrimaryKey)
              .sort((a, b) => a.primaryKeyPosition - b.primaryKeyPosition)
              .map((c) => c.columnName);
          }

          results.push(
            normalizeForeignKeyRecord({
              connectionId: this.config.connectionId,
              databaseType: 'sqlite',
              constraintName: `fk_${tbl.tableName}_${fkId}`,
              sourceSchema: targetSchema,
              sourceTable: tbl.tableName,
              sourceColumns: group.map((g) => g.from),
              referencedSchema: targetSchema,
              referencedTable: refTable,
              referencedColumns: group.map((g, idx) => g.to ?? fallbackPkCols?.[idx] ?? 'UNKNOWN'),
              onUpdateAction: group[0].on_update || null,
              onDeleteAction: group[0].on_delete || null,
            })
          );
        }
      }
      return results;
    } catch {
      throw new DatabaseAdapterError(
        'ADAPTER_METADATA_DISCOVERY_FAILED',
        'Failed to discover SQLite foreign keys.',
        500
      );
    }
  }

  public async discoverIndexes(schemaName?: string): Promise<NormalizedIndex[]> {
    const targetSchema = schemaName?.trim() || this.config.defaultSchema;
    const tables = await this.discoverTables(targetSchema);
    const db = this.getReadOnlyConnection();
    const results: NormalizedIndex[] = [];

    try {
      for (const tbl of tables) {
        if (tbl.objectType !== 'TABLE') {
          continue;
        }
        const quotedTbl = quoteSqliteIdentifier(tbl.tableName);
        const indexRows = db
          .prepare<[], PragmaIndexListRow>(`PRAGMA index_list(${quotedTbl})`)
          .all();

        for (const idxRow of indexRows) {
          const quotedIdx = quoteSqliteIdentifier(idxRow.name);
          const idxCols = db
            .prepare<[], PragmaIndexXInfoRow>(`PRAGMA index_xinfo(${quotedIdx})`)
            .all()
            .filter((c) => c.key === 1)
            .sort((a, b) => a.seqno - b.seqno);

          results.push(
            normalizeIndexRecord({
              connectionId: this.config.connectionId,
              databaseType: 'sqlite',
              schemaName: targetSchema,
              tableName: tbl.tableName,
              indexName: idxRow.name,
              isUnique: idxRow.unique === 1,
              isPrimary: idxRow.origin === 'pk',
              isPartial: idxRow.partial === 1,
              columns: idxCols.map((c) => ({
                columnName: c.name,
                position: c.seqno + 1,
                sortOrder: c.desc === 1 ? 'DESC' : 'ASC',
              })),
            })
          );
        }
      }
      return results;
    } catch {
      throw new DatabaseAdapterError(
        'ADAPTER_METADATA_DISCOVERY_FAILED',
        'Failed to discover SQLite indexes.',
        500
      );
    }
  }

  public executeReadOnlySelectSync(
    request: AdapterQueryExecutionRequest
  ): AdapterQueryExecutionResult {
    const db = this.getReadOnlyConnection();
    const startedAt = Date.now();
    try {
      const boundParams = request.parameters.map((val) => {
        if (typeof val === 'boolean') {
          return val ? 1 : 0;
        }
        return val;
      });
      const stmt = db.prepare(request.canonicalSql);
      const collectedRows: Record<string, unknown>[] = [];
      let truncatedByLimit = false;

      for (const row of stmt.iterate(...boundParams)) {
        if (collectedRows.length >= request.rowLimitApplied) {
          truncatedByLimit = request.enforceTruncationProbe;
          break;
        }
        collectedRows.push(row as Record<string, unknown>);
      }

      return {
        rawRows: collectedRows,
        rowLimitApplied: request.rowLimitApplied,
        truncatedByLimit,
        executionMs: Math.max(0, Date.now() - startedAt),
      };
    } catch {
      throw new DatabaseAdapterError(
        'ADAPTER_QUERY_FAILED',
        'Read-only SQL execution failed against SQLite data source.',
        400
      );
    }
  }

  public async executeReadOnlySelect(
    request: AdapterQueryExecutionRequest
  ): Promise<AdapterQueryExecutionResult> {
    return this.executeReadOnlySelectSync(request);
  }
}
