import mysql, { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { DatabaseAdapter } from '../../database-adapter.interface';
import {
  AdapterQueryExecutionRequest,
  AdapterQueryExecutionResult,
  DatabaseAdapterError,
  DatabaseCapabilities,
  DatabaseHealth,
  DatabaseType,
  MysqlConnectionConfig,
  NormalizedColumn,
  NormalizedForeignKey,
  NormalizedIndex,
  NormalizedSchema,
  NormalizedTable,
  ReadOnlyTransactionHandle,
} from '../../database-adapter.types';
import {
  isSystemSchema,
  normalizeColumnRecord,
  normalizeForeignKeyRecord,
  normalizeIndexRecord,
  normalizeSchemaRecord,
  normalizeTableRecord,
} from '../../schema/schema-normalizer.service';

function validateMysqlConfig(config: MysqlConnectionConfig): void {
  if (!config.connectionId.trim()) {
    throw new DatabaseAdapterError('ADAPTER_CONFIGURATION_INVALID', 'MySQL connectionId is required.', 400);
  }
  if (!config.host.trim() || config.host.includes('\0')) {
    throw new DatabaseAdapterError('ADAPTER_CONFIGURATION_INVALID', 'MySQL host is invalid.', 400);
  }
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new DatabaseAdapterError('ADAPTER_CONFIGURATION_INVALID', 'MySQL port must be 1..65535.', 400);
  }
  if (!config.database.trim() || !config.user.trim()) {
    throw new DatabaseAdapterError('ADAPTER_CONFIGURATION_INVALID', 'MySQL database and user are required.', 400);
  }
  if (!config.defaultSchema.trim()) {
    throw new DatabaseAdapterError('ADAPTER_CONFIGURATION_INVALID', 'MySQL defaultSchema is required.', 400);
  }
  if (!Number.isInteger(config.maxPoolSize) || config.maxPoolSize < 1 || config.maxPoolSize > 50) {
    throw new DatabaseAdapterError('ADAPTER_CONFIGURATION_INVALID', 'MySQL maxPoolSize must be 1..50.', 400);
  }
}

export class MysqlDatabaseAdapter implements DatabaseAdapter {
  private readonly config: MysqlConnectionConfig;
  private pool: Pool | null = null;

  constructor(config: MysqlConnectionConfig) {
    validateMysqlConfig(config);
    this.config = config;
  }

  public getConnectionId(): string {
    return this.config.connectionId;
  }

  public getType(): DatabaseType {
    return 'mysql';
  }

  public getDefaultSchema(): string {
    return this.config.defaultSchema;
  }

  private getOrCreatePool(): Pool {
    if (!this.pool) {
      this.pool = mysql.createPool({
        host: this.config.host,
        port: this.config.port,
        database: this.config.database,
        user: this.config.user,
        password: this.config.password,
        ssl: this.config.ssl ? { rejectUnauthorized: true } : undefined,
        serverPublicKey: this.config.serverPublicKey,
        allowPublicKeyRetrieval:
          !this.config.ssl &&
          !this.config.serverPublicKey &&
          (process.env.ALLOW_PLAINTEXT_DB_INTERNAL === 'true' ||
            this.config.host === '127.0.0.1' ||
            this.config.host === 'localhost'),
        waitForConnections: true,
        connectionLimit: this.config.maxPoolSize,
        connectTimeout: this.config.connectionTimeoutMs,
        multipleStatements: false,
      });
    }
    return this.pool;
  }

  public async connect(): Promise<void> {
    let conn: PoolConnection | null = null;
    try {
      conn = await this.getOrCreatePool().getConnection();
      await conn.query('SELECT 1 AS ok');
    } catch {
      throw new DatabaseAdapterError(
        'ADAPTER_CONNECTION_FAILED',
        'Failed to connect to configured MySQL data source.',
        503
      );
    } finally {
      conn?.release();
    }
  }

  public async disconnect(): Promise<void> {
    if (this.pool) {
      const poolToClose = this.pool;
      this.pool = null;
      await poolToClose.end();
    }
  }

  public async close(): Promise<void> {
    await this.disconnect();
  }

  private async verifyReadOnlyPrivileges(conn: PoolConnection): Promise<boolean | null> {
    try {
      const [rows] = await conn.query<RowDataPacket[]>('SHOW GRANTS FOR CURRENT_USER()');
      const forbiddenPrivilegePattern =
        /\b(ALL PRIVILEGES|INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|TRUNCATE|TRIGGER|REFERENCES|INDEX|SUPER|GRANT OPTION)\b/i;
      for (const row of rows) {
        const grantText = String(Object.values(row)[0] ?? '').toUpperCase();
        const privClause = grantText.split(' ON ')[0] ?? grantText;
        if (
          forbiddenPrivilegePattern.test(privClause) ||
          grantText.includes('WITH GRANT OPTION')
        ) {
          return false;
        }
      }
      return true;
    } catch {
      return null;
    }
  }

  public async healthCheck(): Promise<DatabaseHealth> {
    const checkedAt = new Date().toISOString();
    let conn: PoolConnection | null = null;
    try {
      conn = await this.getOrCreatePool().getConnection();
      const [rows] = await conn.query<RowDataPacket[]>('SELECT 1 AS ok, VERSION() AS version');
      const first = rows[0] as { ok?: number | string; version?: string } | undefined;
      const ok = Number(first?.ok) === 1;
      const readOnlyVerified = await this.verifyReadOnlyPrivileges(conn);
      return {
        connectionId: this.config.connectionId,
        type: 'mysql',
        connected: ok,
        mode: 'READ_ONLY',
        privilegesVerifiedReadOnly: readOnlyVerified,
        databaseVersion: first?.version ? `MySQL ${first.version}` : null,
        checkedAt,
        errorSummary: ok ? null : 'MySQL ping check did not succeed.',
      };
    } catch {
      return {
        connectionId: this.config.connectionId,
        type: 'mysql',
        connected: false,
        mode: 'READ_ONLY',
        privilegesVerifiedReadOnly: null,
        databaseVersion: null,
        checkedAt,
        errorSummary: 'MySQL connection or health check failed.',
      };
    } finally {
      conn?.release();
    }
  }

  public getCapabilities(): DatabaseCapabilities {
    return {
      type: 'mysql',
      parserDialect: 'MySQL',
      parameterStyle: 'QUESTION_MARK',
      supportsMultipleSchemas: true,
      supportsReadOnlyTransactions: true,
      supportsPrivilegeIntrospection: true,
      supportsForeignKeyDiscovery: true,
      supportsIndexDiscovery: true,
      supportsStatementTimeout: false,
      quotedIdentifierChar: '`',
      defaultSchema: this.config.defaultSchema,
      systemSchemas: ['mysql', 'information_schema', 'performance_schema', 'sys'],
    };
  }

  public async beginReadOnlyTransaction(): Promise<ReadOnlyTransactionHandle | null> {
    let conn: PoolConnection | null = null;
    try {
      conn = await this.getOrCreatePool().getConnection();
      await conn.query('START TRANSACTION READ ONLY');
      let active = true;
      const captured = conn;
      return {
        connectionId: this.config.connectionId,
        databaseType: 'mysql',
        get active() {
          return active;
        },
        async rollbackAndRelease() {
          if (!active) {
            return;
          }
          active = false;
          try {
            await captured.query('ROLLBACK');
          } finally {
            captured.release();
          }
        },
      };
    } catch {
      conn?.release();
      throw new DatabaseAdapterError(
        'ADAPTER_CONNECTION_FAILED',
        'Failed to start read-only MySQL transaction.',
        503
      );
    }
  }

  public async discoverSchemas(): Promise<NormalizedSchema[]> {
    let conn: PoolConnection | null = null;
    try {
      conn = await this.getOrCreatePool().getConnection();
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT SCHEMA_NAME AS schema_name FROM INFORMATION_SCHEMA.SCHEMATA ORDER BY SCHEMA_NAME ASC`
      );
      return rows.map((row) =>
        normalizeSchemaRecord({
          connectionId: this.config.connectionId,
          databaseType: 'mysql',
          schemaName: String(row.schema_name),
          defaultSchema: this.config.defaultSchema,
        })
      );
    } catch {
      throw new DatabaseAdapterError(
        'ADAPTER_METADATA_DISCOVERY_FAILED',
        'Failed to discover MySQL schemas.',
        500
      );
    } finally {
      conn?.release();
    }
  }

  public async discoverTables(schemaName?: string): Promise<NormalizedTable[]> {
    const targetSchema = schemaName?.trim() || this.config.defaultSchema;
    if (isSystemSchema('mysql', targetSchema)) {
      return [];
    }
    let conn: PoolConnection | null = null;
    try {
      conn = await this.getOrCreatePool().getConnection();
      const [rows] = await conn.execute<RowDataPacket[]>(
        `SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE, ENGINE
         FROM INFORMATION_SCHEMA.TABLES
         WHERE TABLE_SCHEMA = ?
           AND TABLE_TYPE IN ('BASE TABLE', 'VIEW')
         ORDER BY TABLE_NAME ASC`,
        [targetSchema]
      );
      return rows.map((row) =>
        normalizeTableRecord({
          connectionId: this.config.connectionId,
          databaseType: 'mysql',
          schemaName: String(row.TABLE_SCHEMA),
          tableName: String(row.TABLE_NAME),
          objectType: String(row.TABLE_TYPE) === 'VIEW' ? 'VIEW' : 'TABLE',
          nativeMeta: {
            engine: row.ENGINE ? String(row.ENGINE) : null,
          },
        })
      );
    } catch {
      throw new DatabaseAdapterError(
        'ADAPTER_METADATA_DISCOVERY_FAILED',
        'Failed to discover MySQL tables.',
        500
      );
    } finally {
      conn?.release();
    }
  }

  public async discoverColumns(
    tableName: string,
    schemaName?: string
  ): Promise<NormalizedColumn[]> {
    const targetSchema = schemaName?.trim() || this.config.defaultSchema;
    let conn: PoolConnection | null = null;
    try {
      conn = await this.getOrCreatePool().getConnection();
      const [rows] = await conn.execute<RowDataPacket[]>(
        `SELECT
           c.COLUMN_NAME,
           c.ORDINAL_POSITION,
           c.DATA_TYPE,
           c.COLUMN_TYPE,
           c.IS_NULLABLE,
           c.COLUMN_DEFAULT,
           c.EXTRA,
           k.ORDINAL_POSITION AS PK_POS
         FROM INFORMATION_SCHEMA.COLUMNS c
         LEFT JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE k
           ON k.TABLE_SCHEMA = c.TABLE_SCHEMA
           AND k.TABLE_NAME = c.TABLE_NAME
           AND k.COLUMN_NAME = c.COLUMN_NAME
           AND k.CONSTRAINT_NAME = 'PRIMARY'
         WHERE c.TABLE_SCHEMA = ?
           AND c.TABLE_NAME = ?
         ORDER BY c.ORDINAL_POSITION ASC`,
        [targetSchema, tableName]
      );

      return rows.map((col) => {
        const extra = String(col.EXTRA ?? '').toUpperCase();
        return normalizeColumnRecord({
          connectionId: this.config.connectionId,
          databaseType: 'mysql',
          schemaName: targetSchema,
          tableName,
          columnName: String(col.COLUMN_NAME),
          ordinalPosition: Number(col.ORDINAL_POSITION),
          nativeDataType: String(col.COLUMN_TYPE || col.DATA_TYPE),
          isNullable: String(col.IS_NULLABLE) === 'YES',
          defaultExpression: col.COLUMN_DEFAULT !== null && col.COLUMN_DEFAULT !== undefined ? String(col.COLUMN_DEFAULT) : null,
          primaryKeyPosition: col.PK_POS ? Number(col.PK_POS) : 0,
          isHiddenOrGenerated: extra.includes('GENERATED'),
        });
      });
    } catch {
      throw new DatabaseAdapterError(
        'ADAPTER_METADATA_DISCOVERY_FAILED',
        'Failed to discover MySQL columns.',
        500
      );
    } finally {
      conn?.release();
    }
  }

  public async discoverForeignKeys(schemaName?: string): Promise<NormalizedForeignKey[]> {
    const targetSchema = schemaName?.trim() || this.config.defaultSchema;
    let conn: PoolConnection | null = null;
    try {
      conn = await this.getOrCreatePool().getConnection();
      const [rows] = await conn.execute<RowDataPacket[]>(
        `SELECT
           k.CONSTRAINT_NAME,
           k.TABLE_SCHEMA AS SOURCE_SCHEMA,
           k.TABLE_NAME AS SOURCE_TABLE,
           k.COLUMN_NAME AS SOURCE_COLUMN,
           k.REFERENCED_TABLE_SCHEMA AS TARGET_SCHEMA,
           k.REFERENCED_TABLE_NAME AS TARGET_TABLE,
           k.REFERENCED_COLUMN_NAME AS TARGET_COLUMN,
           k.ORDINAL_POSITION,
           rc.UPDATE_RULE,
           rc.DELETE_RULE
         FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE k
         INNER JOIN INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS rc
           ON rc.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
           AND rc.CONSTRAINT_NAME = k.CONSTRAINT_NAME
           AND rc.TABLE_NAME = k.TABLE_NAME
         WHERE k.TABLE_SCHEMA = ?
           AND k.REFERENCED_TABLE_NAME IS NOT NULL
         ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION ASC`,
        [targetSchema]
      );

      const grouped = new Map<string, RowDataPacket[]>();
      for (const row of rows) {
        const key = `${String(row.SOURCE_TABLE)}.${String(row.CONSTRAINT_NAME)}`;
        const list = grouped.get(key) ?? [];
        list.push(row);
        grouped.set(key, list);
      }

      const fks: NormalizedForeignKey[] = [];
      for (const group of grouped.values()) {
        group.sort((a, b) => Number(a.ORDINAL_POSITION) - Number(b.ORDINAL_POSITION));
        const first = group[0];
        fks.push(
          normalizeForeignKeyRecord({
            connectionId: this.config.connectionId,
            databaseType: 'mysql',
            constraintName: String(first.CONSTRAINT_NAME),
            sourceSchema: String(first.SOURCE_SCHEMA),
            sourceTable: String(first.SOURCE_TABLE),
            sourceColumns: group.map((g) => String(g.SOURCE_COLUMN)),
            referencedSchema: String(first.TARGET_SCHEMA),
            referencedTable: String(first.TARGET_TABLE),
            referencedColumns: group.map((g) => String(g.TARGET_COLUMN)),
            onUpdateAction: first.UPDATE_RULE ? String(first.UPDATE_RULE) : null,
            onDeleteAction: first.DELETE_RULE ? String(first.DELETE_RULE) : null,
          })
        );
      }
      return fks;
    } catch {
      throw new DatabaseAdapterError(
        'ADAPTER_METADATA_DISCOVERY_FAILED',
        'Failed to discover MySQL foreign keys.',
        500
      );
    } finally {
      conn?.release();
    }
  }

  public async discoverIndexes(schemaName?: string): Promise<NormalizedIndex[]> {
    const targetSchema = schemaName?.trim() || this.config.defaultSchema;
    let conn: PoolConnection | null = null;
    try {
      conn = await this.getOrCreatePool().getConnection();
      const [rows] = await conn.execute<RowDataPacket[]>(
        `SELECT
           TABLE_NAME,
           INDEX_NAME,
           NON_UNIQUE,
           SEQ_IN_INDEX,
           COLUMN_NAME,
           COLLATION
         FROM INFORMATION_SCHEMA.STATISTICS
         WHERE TABLE_SCHEMA = ?
         ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX ASC`,
        [targetSchema]
      );

      const grouped = new Map<string, RowDataPacket[]>();
      for (const row of rows) {
        const key = `${String(row.TABLE_NAME)}.${String(row.INDEX_NAME)}`;
        const list = grouped.get(key) ?? [];
        list.push(row);
        grouped.set(key, list);
      }

      const indexes: NormalizedIndex[] = [];
      for (const group of grouped.values()) {
        group.sort((a, b) => Number(a.SEQ_IN_INDEX) - Number(b.SEQ_IN_INDEX));
        const first = group[0];
        indexes.push(
          normalizeIndexRecord({
            connectionId: this.config.connectionId,
            databaseType: 'mysql',
            schemaName: targetSchema,
            tableName: String(first.TABLE_NAME),
            indexName: String(first.INDEX_NAME),
            isUnique: Number(first.NON_UNIQUE) === 0,
            isPrimary: String(first.INDEX_NAME) === 'PRIMARY',
            isPartial: false,
            columns: group.map((g) => ({
              columnName: g.COLUMN_NAME ? String(g.COLUMN_NAME) : null,
              position: Number(g.SEQ_IN_INDEX),
              sortOrder: g.COLLATION === 'D' ? 'DESC' : g.COLLATION === 'A' ? 'ASC' : null,
            })),
          })
        );
      }
      return indexes;
    } catch {
      throw new DatabaseAdapterError(
        'ADAPTER_METADATA_DISCOVERY_FAILED',
        'Failed to discover MySQL indexes.',
        500
      );
    } finally {
      conn?.release();
    }
  }

  public async executeReadOnlySelect(
    request: AdapterQueryExecutionRequest
  ): Promise<AdapterQueryExecutionResult> {
    const startedAt = Date.now();
    let conn: PoolConnection | null = null;
    try {
      conn = await this.getOrCreatePool().getConnection();
      await conn.query('START TRANSACTION READ ONLY');

      const [rows] = await conn.execute<RowDataPacket[]>(
        request.canonicalSql,
        [...request.parameters]
      );
      await conn.query('ROLLBACK');

      const truncatedByLimit =
        request.enforceTruncationProbe && rows.length > request.rowLimitApplied;
      const sliced = rows.slice(0, request.rowLimitApplied) as Record<string, unknown>[];

      return {
        rawRows: sliced,
        rowLimitApplied: request.rowLimitApplied,
        truncatedByLimit,
        executionMs: Math.max(0, Date.now() - startedAt),
      };
    } catch {
      if (conn) {
        try {
          await conn.query('ROLLBACK');
        } catch {
          // Ignore rollback cleanup failure
        }
      }
      throw new DatabaseAdapterError(
        'ADAPTER_QUERY_FAILED',
        'Read-only SQL execution failed against MySQL data source.',
        400
      );
    } finally {
      conn?.release();
    }
  }
}
