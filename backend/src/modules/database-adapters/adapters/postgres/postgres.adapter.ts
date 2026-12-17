import { Pool, PoolClient } from 'pg';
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
  PostgresConnectionConfig,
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

function validatePostgresConfig(config: PostgresConnectionConfig): void {
  if (!config.connectionId.trim()) {
    throw new DatabaseAdapterError('ADAPTER_CONFIGURATION_INVALID', 'PostgreSQL connectionId is required.', 400);
  }
  if (!config.host.trim() || config.host.includes('\0')) {
    throw new DatabaseAdapterError('ADAPTER_CONFIGURATION_INVALID', 'PostgreSQL host is invalid.', 400);
  }
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new DatabaseAdapterError('ADAPTER_CONFIGURATION_INVALID', 'PostgreSQL port must be 1..65535.', 400);
  }
  if (!config.database.trim() || !config.user.trim()) {
    throw new DatabaseAdapterError('ADAPTER_CONFIGURATION_INVALID', 'PostgreSQL database and user are required.', 400);
  }
  if (!config.defaultSchema.trim()) {
    throw new DatabaseAdapterError('ADAPTER_CONFIGURATION_INVALID', 'PostgreSQL defaultSchema is required.', 400);
  }
  if (!Number.isInteger(config.maxPoolSize) || config.maxPoolSize < 1 || config.maxPoolSize > 50) {
    throw new DatabaseAdapterError('ADAPTER_CONFIGURATION_INVALID', 'PostgreSQL maxPoolSize must be 1..50.', 400);
  }
}

export class PostgresDatabaseAdapter implements DatabaseAdapter {
  private readonly config: PostgresConnectionConfig;
  private pool: Pool | null = null;

  constructor(config: PostgresConnectionConfig) {
    validatePostgresConfig(config);
    this.config = config;
  }

  public getConnectionId(): string {
    return this.config.connectionId;
  }

  public getType(): DatabaseType {
    return 'postgres';
  }

  public getDefaultSchema(): string {
    return this.config.defaultSchema;
  }

  private getOrCreatePool(): Pool {
    if (!this.pool) {
      this.pool = new Pool({
        host: this.config.host,
        port: this.config.port,
        database: this.config.database,
        user: this.config.user,
        password: this.config.password,
        ssl: this.config.ssl ? { rejectUnauthorized: true } : undefined,
        max: this.config.maxPoolSize,
        connectionTimeoutMillis: this.config.connectionTimeoutMs,
        idleTimeoutMillis: this.config.idleTimeoutMs,
        application_name: 'MaskLens_Gateway',
      });
    }
    return this.pool;
  }

  public async connect(): Promise<void> {
    try {
      const pool = this.getOrCreatePool();
      const client = await pool.connect();
      try {
        await client.query('SELECT 1 AS ok');
      } finally {
        client.release();
      }
    } catch {
      throw new DatabaseAdapterError(
        'ADAPTER_CONNECTION_FAILED',
        'Failed to connect to configured PostgreSQL data source.',
        503
      );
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

  private async verifyReadOnlyPrivileges(client: PoolClient): Promise<boolean> {
    const roleCheck = await client.query<{ is_super: boolean }>(
      `SELECT rolsuper AS is_super FROM pg_roles WHERE rolname = current_user LIMIT 1`
    );
    if (roleCheck.rows[0]?.is_super) {
      return false;
    }

    const schemaCreateCheck = await client.query<{ can_create: boolean }>(
      `SELECT has_schema_privilege(current_user, $1, 'CREATE') AS can_create`,
      [this.config.defaultSchema]
    );
    if (schemaCreateCheck.rows[0]?.can_create) {
      return false;
    }

    const ownerCheck = await client.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt
       FROM pg_tables
       WHERE schemaname = $1 AND tableowner = current_user`,
      [this.config.defaultSchema]
    );
    if (Number(ownerCheck.rows[0]?.cnt ?? '0') > 0) {
      return false;
    }

    const writePrivCheck = await client.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt
       FROM information_schema.table_privileges
       WHERE grantee = current_user
         AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER')
         AND table_schema NOT IN ('pg_catalog', 'information_schema')`
    );
    const writePrivCount = Number(writePrivCheck.rows[0]?.cnt ?? '0');
    return writePrivCount === 0;
  }

  public async healthCheck(): Promise<DatabaseHealth> {
    const checkedAt = new Date().toISOString();
    let client: PoolClient | null = null;
    try {
      const pool = this.getOrCreatePool();
      client = await pool.connect();
      const res = await client.query<{ ok: number; version: string }>(
        'SELECT 1 AS ok, version() AS version'
      );
      const readOnlyVerified = await this.verifyReadOnlyPrivileges(client);
      const ok = res.rows[0]?.ok === 1;
      const versionShort = res.rows[0]?.version ? res.rows[0].version.split(' on ')[0] : null;
      return {
        connectionId: this.config.connectionId,
        type: 'postgres',
        connected: ok,
        mode: 'READ_ONLY',
        privilegesVerifiedReadOnly: readOnlyVerified,
        databaseVersion: versionShort,
        checkedAt,
        errorSummary: ok ? null : 'PostgreSQL ping check did not succeed.',
      };
    } catch {
      return {
        connectionId: this.config.connectionId,
        type: 'postgres',
        connected: false,
        mode: 'READ_ONLY',
        privilegesVerifiedReadOnly: null,
        databaseVersion: null,
        checkedAt,
        errorSummary: 'PostgreSQL connection or health check failed.',
      };
    } finally {
      if (client) {
        client.release();
      }
    }
  }

  public getCapabilities(): DatabaseCapabilities {
    return {
      type: 'postgres',
      parserDialect: 'PostgreSQL',
      parameterStyle: 'DOLLAR_NUMBERED',
      supportsMultipleSchemas: true,
      supportsReadOnlyTransactions: true,
      supportsPrivilegeIntrospection: true,
      supportsForeignKeyDiscovery: true,
      supportsIndexDiscovery: true,
      supportsStatementTimeout: true,
      quotedIdentifierChar: '"',
      defaultSchema: this.config.defaultSchema,
      systemSchemas: ['pg_catalog', 'information_schema', 'pg_toast'],
    };
  }

  public async beginReadOnlyTransaction(): Promise<ReadOnlyTransactionHandle | null> {
    let client: PoolClient | null = null;
    try {
      const pool = this.getOrCreatePool();
      client = await pool.connect();
      await client.query('BEGIN READ ONLY');
      await client.query(`SET LOCAL statement_timeout = ${Math.trunc(this.config.statementTimeoutMs)}`);
      let active = true;
      const capturedClient = client;
      return {
        connectionId: this.config.connectionId,
        databaseType: 'postgres',
        get active() {
          return active;
        },
        async rollbackAndRelease() {
          if (!active) {
            return;
          }
          active = false;
          try {
            await capturedClient.query('ROLLBACK');
          } finally {
            capturedClient.release();
          }
        },
      };
    } catch {
      if (client) {
        client.release();
      }
      throw new DatabaseAdapterError(
        'ADAPTER_CONNECTION_FAILED',
        'Failed to start read-only PostgreSQL transaction.',
        503
      );
    }
  }

  public async discoverSchemas(): Promise<NormalizedSchema[]> {
    let client: PoolClient | null = null;
    try {
      client = await this.getOrCreatePool().connect();
      const res = await client.query<{ schema_name: string }>(
        `SELECT schema_name FROM information_schema.schemata ORDER BY schema_name ASC`
      );
      return res.rows.map((row) =>
        normalizeSchemaRecord({
          connectionId: this.config.connectionId,
          databaseType: 'postgres',
          schemaName: row.schema_name,
          defaultSchema: this.config.defaultSchema,
        })
      );
    } catch {
      throw new DatabaseAdapterError(
        'ADAPTER_METADATA_DISCOVERY_FAILED',
        'Failed to discover PostgreSQL schemas.',
        500
      );
    } finally {
      client?.release();
    }
  }

  public async discoverTables(schemaName?: string): Promise<NormalizedTable[]> {
    const targetSchema = schemaName?.trim() || this.config.defaultSchema;
    if (isSystemSchema('postgres', targetSchema)) {
      return [];
    }
    let client: PoolClient | null = null;
    try {
      client = await this.getOrCreatePool().connect();
      const res = await client.query<{ table_schema: string; table_name: string; table_type: string }>(
        `SELECT table_schema, table_name, table_type
         FROM information_schema.tables
         WHERE table_schema = $1
           AND table_type IN ('BASE TABLE', 'VIEW')
         ORDER BY table_name ASC`,
        [targetSchema]
      );
      return res.rows.map((row) =>
        normalizeTableRecord({
          connectionId: this.config.connectionId,
          databaseType: 'postgres',
          schemaName: row.table_schema,
          tableName: row.table_name,
          objectType: row.table_type === 'VIEW' ? 'VIEW' : 'TABLE',
        })
      );
    } catch {
      throw new DatabaseAdapterError(
        'ADAPTER_METADATA_DISCOVERY_FAILED',
        'Failed to discover PostgreSQL tables.',
        500
      );
    } finally {
      client?.release();
    }
  }

  public async discoverColumns(
    tableName: string,
    schemaName?: string
  ): Promise<NormalizedColumn[]> {
    const targetSchema = schemaName?.trim() || this.config.defaultSchema;
    let client: PoolClient | null = null;
    try {
      client = await this.getOrCreatePool().connect();
      const res = await client.query<{
        column_name: string;
        ordinal_position: number;
        data_type: string;
        is_nullable: boolean;
        column_default: string | null;
        is_generated: boolean;
        pk_pos: number | null;
      }>(
        `SELECT
           a.attname AS column_name,
           (ROW_NUMBER() OVER (ORDER BY a.attnum ASC))::int AS ordinal_position,
           pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
           (NOT a.attnotnull) AS is_nullable,
           pg_catalog.pg_get_expr(ad.adbin, ad.adrelid) AS column_default,
           (a.attgenerated <> '') AS is_generated,
           COALESCE(pk.pk_pos, 0)::int AS pk_pos
         FROM pg_catalog.pg_class c
         INNER JOIN pg_catalog.pg_namespace ns ON ns.oid = c.relnamespace
         INNER JOIN pg_catalog.pg_attribute a
           ON a.attrelid = c.oid
           AND a.attnum > 0
           AND NOT a.attisdropped
         LEFT JOIN pg_catalog.pg_attrdef ad
           ON ad.adrelid = c.oid
           AND ad.adnum = a.attnum
         LEFT JOIN LATERAL (
           SELECT u.ord::int AS pk_pos
           FROM pg_catalog.pg_index ix
           CROSS JOIN LATERAL unnest(ix.indkey) WITH ORDINALITY AS u(attnum, ord)
           WHERE ix.indrelid = c.oid
             AND ix.indisprimary
             AND u.attnum = a.attnum
           LIMIT 1
         ) pk ON TRUE
         WHERE ns.nspname = $1
           AND c.relname = $2
           AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
         ORDER BY a.attnum ASC`,
        [targetSchema, tableName]
      );

      return res.rows.map((col, idx) =>
        normalizeColumnRecord({
          connectionId: this.config.connectionId,
          databaseType: 'postgres',
          schemaName: targetSchema,
          tableName,
          columnName: col.column_name,
          ordinalPosition: idx + 1,
          nativeDataType: col.data_type,
          isNullable: col.is_nullable,
          defaultExpression: col.column_default,
          primaryKeyPosition: col.pk_pos ?? 0,
          isHiddenOrGenerated: col.is_generated,
        })
      );
    } catch {
      throw new DatabaseAdapterError(
        'ADAPTER_METADATA_DISCOVERY_FAILED',
        'Failed to discover PostgreSQL columns.',
        500
      );
    } finally {
      client?.release();
    }
  }

  public async discoverForeignKeys(schemaName?: string): Promise<NormalizedForeignKey[]> {
    const targetSchema = schemaName?.trim() || this.config.defaultSchema;
    let client: PoolClient | null = null;
    try {
      client = await this.getOrCreatePool().connect();
      const res = await client.query<{
        constraint_name: string;
        source_schema: string;
        source_table: string;
        source_column: string;
        target_schema: string;
        target_table: string;
        target_column: string;
        ordinal_position: number;
        update_rule: string;
        delete_rule: string;
      }>(
        `SELECT
           con.conname AS constraint_name,
           src_ns.nspname AS source_schema,
           src_cls.relname AS source_table,
           src_att.attname AS source_column,
           tgt_ns.nspname AS target_schema,
           tgt_cls.relname AS target_table,
           tgt_att.attname AS target_column,
           u.ord::int AS ordinal_position,
           CASE con.confupdtype
             WHEN 'a' THEN 'NO ACTION'
             WHEN 'r' THEN 'RESTRICT'
             WHEN 'c' THEN 'CASCADE'
             WHEN 'n' THEN 'SET NULL'
             WHEN 'd' THEN 'SET DEFAULT'
             ELSE 'NO ACTION'
           END AS update_rule,
           CASE con.confdeltype
             WHEN 'a' THEN 'NO ACTION'
             WHEN 'r' THEN 'RESTRICT'
             WHEN 'c' THEN 'CASCADE'
             WHEN 'n' THEN 'SET NULL'
             WHEN 'd' THEN 'SET DEFAULT'
             ELSE 'NO ACTION'
           END AS delete_rule
         FROM pg_catalog.pg_constraint con
         INNER JOIN pg_catalog.pg_class src_cls ON src_cls.oid = con.conrelid
         INNER JOIN pg_catalog.pg_namespace src_ns ON src_ns.oid = src_cls.relnamespace
         INNER JOIN pg_catalog.pg_class tgt_cls ON tgt_cls.oid = con.confrelid
         INNER JOIN pg_catalog.pg_namespace tgt_ns ON tgt_ns.oid = tgt_cls.relnamespace
         CROSS JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS u(src_attnum, tgt_attnum, ord)
         INNER JOIN pg_catalog.pg_attribute src_att
           ON src_att.attrelid = src_cls.oid AND src_att.attnum = u.src_attnum
         INNER JOIN pg_catalog.pg_attribute tgt_att
           ON tgt_att.attrelid = tgt_cls.oid AND tgt_att.attnum = u.tgt_attnum
         WHERE con.contype = 'f'
           AND src_ns.nspname = $1
         ORDER BY src_cls.relname, con.conname, u.ord ASC`,
        [targetSchema]
      );

      const grouped = new Map<string, typeof res.rows>();
      for (const row of res.rows) {
        const key = `${row.source_table}.${row.constraint_name}`;
        const list = grouped.get(key) ?? [];
        list.push(row);
        grouped.set(key, list);
      }

      const fks: NormalizedForeignKey[] = [];
      for (const group of grouped.values()) {
        group.sort((a, b) => a.ordinal_position - b.ordinal_position);
        const first = group[0];
        fks.push(
          normalizeForeignKeyRecord({
            connectionId: this.config.connectionId,
            databaseType: 'postgres',
            constraintName: first.constraint_name,
            sourceSchema: first.source_schema,
            sourceTable: first.source_table,
            sourceColumns: group.map((g) => g.source_column),
            referencedSchema: first.target_schema,
            referencedTable: first.target_table,
            referencedColumns: group.map((g) => g.target_column),
            onUpdateAction: first.update_rule,
            onDeleteAction: first.delete_rule,
          })
        );
      }
      return fks;
    } catch {
      throw new DatabaseAdapterError(
        'ADAPTER_METADATA_DISCOVERY_FAILED',
        'Failed to discover PostgreSQL foreign keys.',
        500
      );
    } finally {
      client?.release();
    }
  }

  public async discoverIndexes(schemaName?: string): Promise<NormalizedIndex[]> {
    const targetSchema = schemaName?.trim() || this.config.defaultSchema;
    let client: PoolClient | null = null;
    try {
      client = await this.getOrCreatePool().connect();
      const res = await client.query<{
        table_name: string;
        index_name: string;
        is_unique: boolean;
        is_primary: boolean;
        is_partial: boolean;
        column_name: string | null;
        col_pos: number;
      }>(
        `SELECT
           t.relname AS table_name,
           i.relname AS index_name,
           ix.indisunique AS is_unique,
           ix.indisprimary AS is_primary,
           (ix.indpred IS NOT NULL) AS is_partial,
           a.attname AS column_name,
           k.ord AS col_pos
         FROM pg_index ix
         INNER JOIN pg_class t ON t.oid = ix.indrelid
         INNER JOIN pg_class i ON i.oid = ix.indexrelid
         INNER JOIN pg_namespace ns ON ns.oid = t.relnamespace
         CROSS JOIN LATERAL unnest(ix.indkey) WITH ORDINALITY AS k(attnum, ord)
         LEFT JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
         WHERE ns.nspname = $1
         ORDER BY t.relname, i.relname, k.ord ASC`,
        [targetSchema]
      );

      const grouped = new Map<string, typeof res.rows>();
      for (const row of res.rows) {
        const key = `${row.table_name}.${row.index_name}`;
        const list = grouped.get(key) ?? [];
        list.push(row);
        grouped.set(key, list);
      }

      const indexes: NormalizedIndex[] = [];
      for (const group of grouped.values()) {
        group.sort((a, b) => a.col_pos - b.col_pos);
        const first = group[0];
        indexes.push(
          normalizeIndexRecord({
            connectionId: this.config.connectionId,
            databaseType: 'postgres',
            schemaName: targetSchema,
            tableName: first.table_name,
            indexName: first.index_name,
            isUnique: first.is_unique,
            isPrimary: first.is_primary,
            isPartial: first.is_partial,
            columns: group.map((g) => ({
              columnName: g.column_name,
              position: g.col_pos,
              sortOrder: null,
            })),
          })
        );
      }
      return indexes;
    } catch {
      throw new DatabaseAdapterError(
        'ADAPTER_METADATA_DISCOVERY_FAILED',
        'Failed to discover PostgreSQL indexes.',
        500
      );
    } finally {
      client?.release();
    }
  }

  public async executeReadOnlySelect(
    request: AdapterQueryExecutionRequest
  ): Promise<AdapterQueryExecutionResult> {
    const startedAt = Date.now();
    let client: PoolClient | null = null;
    try {
      client = await this.getOrCreatePool().connect();
      await client.query('BEGIN READ ONLY');
      await client.query(`SET LOCAL statement_timeout = ${Math.trunc(this.config.statementTimeoutMs)}`);

      const queryRes = await client.query(request.canonicalSql, [...request.parameters]);
      await client.query('ROLLBACK');

      const truncatedByLimit =
        request.enforceTruncationProbe && queryRes.rows.length > request.rowLimitApplied;
      const rows = queryRes.rows.slice(0, request.rowLimitApplied) as Record<string, unknown>[];

      return {
        rawRows: rows,
        rowLimitApplied: request.rowLimitApplied,
        truncatedByLimit,
        executionMs: Math.max(0, Date.now() - startedAt),
      };
    } catch {
      if (client) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Ignore rollback cleanup failure
        }
      }
      throw new DatabaseAdapterError(
        'ADAPTER_QUERY_FAILED',
        'Read-only SQL execution failed against PostgreSQL data source.',
        400
      );
    } finally {
      if (client) {
        client.release();
      }
    }
  }
}
