import crypto from 'node:crypto';
import { getBankDatabase, getMetadataDatabase } from '../config/database';
import { resolveAllowlistedAdapter } from '../modules/database-adapters/database-adapter.registry';
import { DatabaseAdapterError } from '../modules/database-adapters/database-adapter.types';
import {
  DiscoveredColumn,
  DiscoveredForeignKey,
  DiscoveredIndex,
  DiscoveredIndexColumn,
  DiscoveredTable,
  SchemaColumnDetail,
  SchemaDiffSummary,
  SchemaIndexDetail,
  SchemaObjectType,
  SchemaRelationshipDetail,
  SchemaScanSummary,
  SchemaTableSummary,
} from '../types/schema.types';

export class ScanConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScanConflictError';
  }
}

export class ResourceNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ResourceNotFoundError';
  }
}

export class InvalidInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidInputError';
  }
}

interface SqliteSchemaObjectRow {
  type: string;
  name: string;
  tbl_name: string;
  sql: string | null;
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

interface SchemaScanRow {
  id: number;
  connection_id?: string;
  database_type?: string;
  schema_name?: string;
  schema_fingerprint?: string;
  database_name: string;
  database_path_identifier: string;
  schema_version: number;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED';
  table_count: number;
  view_count: number;
  column_count: number;
  foreign_key_count: number;
  index_count: number;
  started_at: string;
  completed_at: string | null;
  error_message: string | null;
}

interface SchemaTableRow {
  id: number;
  scan_id: number;
  table_name: string;
  object_type: SchemaObjectType;
  is_virtual: number;
  is_without_rowid: number;
  is_strict: number;
}

interface SchemaColumnRow {
  id: number;
  table_id: number;
  column_name: string;
  ordinal_position: number;
  declared_type: string;
  is_not_null: number;
  default_expression: string | null;
  primary_key_position: number;
  hidden_status: number;
}

interface SchemaForeignKeyRow {
  id: number;
  scan_id: number;
  source_table: string;
  source_column: string;
  referenced_table: string;
  referenced_column: string | null;
  foreign_key_id: number;
  sequence_number: number;
  on_update: string;
  on_delete: string;
  match_type: string;
  is_resolved: number;
}

interface SchemaIndexRow {
  id: number;
  table_id: number;
  table_name: string;
  index_name: string;
  is_unique: number;
  is_partial: number;
  origin: string;
  indexed_columns: string;
}

const BANK_DATABASE_NAME = 'saffron_bank';
const BANK_DATABASE_IDENTIFIER = 'dataset/saffron_bank.db';

let isScanInProgress = false;

function quoteSqliteIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

function isInternalSqliteObject(name: string): boolean {
  return name.startsWith('sqlite_');
}

function buildPrimaryKeyMap(
  tables: readonly DiscoveredTable[]
): Map<string, Array<{ columnName: string; primaryKeyPosition: number }>> {
  const pkMap = new Map<string, Array<{ columnName: string; primaryKeyPosition: number }>>();
  for (const tbl of tables) {
    const pkCols = tbl.columns
      .filter((col) => col.primaryKeyPosition > 0)
      .sort((a, b) => a.primaryKeyPosition - b.primaryKeyPosition)
      .map((col) => ({
        columnName: col.columnName,
        primaryKeyPosition: col.primaryKeyPosition,
      }));
    pkMap.set(tbl.tableName.toLowerCase(), pkCols);
  }
  return pkMap;
}

function validateDiscoveredSchema(
  tables: readonly DiscoveredTable[],
  foreignKeys: readonly DiscoveredForeignKey[]
): void {
  const tableMap = new Map<string, DiscoveredTable>();
  const columnMap = new Map<string, Map<string, DiscoveredColumn>>();

  for (const tbl of tables) {
    if (!tbl.tableName || tbl.tableName.trim() === '') {
      throw new Error('Schema validation failed: empty table name discovered.');
    }
    const lowerName = tbl.tableName.toLowerCase();
    if (tableMap.has(lowerName)) {
      throw new Error(`Schema validation failed: duplicate object "${tbl.tableName}".`);
    }
    tableMap.set(lowerName, tbl);

    const colsByName = new Map<string, DiscoveredColumn>();
    const pkPositions: number[] = [];

    tbl.columns.forEach((col, index) => {
      if (col.ordinalPosition !== index + 1) {
        throw new Error(
          `Schema validation failed: column "${tbl.tableName}.${col.columnName}" has invalid position ${col.ordinalPosition}.`
        );
      }
      colsByName.set(col.columnName.toLowerCase(), col);
      if (col.primaryKeyPosition > 0) {
        pkPositions.push(col.primaryKeyPosition);
      }
    });

    const sortedPks = [...pkPositions].sort((a, b) => a - b);
    sortedPks.forEach((pos, idx) => {
      if (pos !== idx + 1) {
        throw new Error(
          `Schema validation failed: composite primary key ordering mismatch on "${tbl.tableName}".`
        );
      }
    });

    columnMap.set(lowerName, colsByName);
  }

  for (const fk of foreignKeys) {
    const srcCols = columnMap.get(fk.sourceTable.toLowerCase());
    if (!srcCols || !srcCols.has(fk.sourceColumn.toLowerCase())) {
      throw new Error(
        `Schema validation failed: foreign key source "${fk.sourceTable}.${fk.sourceColumn}" missing.`
      );
    }

    if (fk.isResolved) {
      const refCols = columnMap.get(fk.referencedTable.toLowerCase());
      if (!refCols || !fk.referencedColumn || !refCols.has(fk.referencedColumn.toLowerCase())) {
        throw new Error(
          `Schema validation failed: resolved foreign key target "${fk.referencedTable}.${fk.referencedColumn}" missing.`
        );
      }
    }
  }
}

function computeSchemaDiff(previousScanId: number, currentScanId: number): SchemaDiffSummary {
  const metadataDb = getMetadataDatabase();

  const loadSnapshot = (
    scanId: number
  ): Map<string, Map<string, string>> => {
    const tableRows = metadataDb
      .prepare<[number], { id: number; table_name: string }>(
        'SELECT id, table_name FROM schema_tables WHERE scan_id = ? ORDER BY table_name'
      )
      .all(scanId);

    const colStmt = metadataDb.prepare<[number], { column_name: string; declared_type: string }>(
      'SELECT column_name, declared_type FROM schema_columns WHERE table_id = ? ORDER BY ordinal_position'
    );

    const map = new Map<string, Map<string, string>>();
    for (const t of tableRows) {
      const cols = colStmt.all(t.id);
      const colMap = new Map<string, string>();
      for (const c of cols) {
        colMap.set(c.column_name, c.declared_type);
      }
      map.set(t.table_name, colMap);
    }
    return map;
  };

  const prevMap = loadSnapshot(previousScanId);
  const currMap = loadSnapshot(currentScanId);

  const newTables: string[] = [];
  const removedTables: string[] = [];
  const newColumns: Array<{ tableName: string; columnName: string }> = [];
  const removedColumns: Array<{ tableName: string; columnName: string }> = [];
  const changedColumnTypes: Array<{
    tableName: string;
    columnName: string;
    previousType: string;
    currentType: string;
  }> = [];

  for (const [tableName, currCols] of currMap.entries()) {
    const prevCols = prevMap.get(tableName);
    if (!prevCols) {
      newTables.push(tableName);
      continue;
    }

    for (const [colName, currType] of currCols.entries()) {
      const prevType = prevCols.get(colName);
      if (prevType === undefined) {
        newColumns.push({ tableName, columnName: colName });
      } else if (prevType !== currType) {
        changedColumnTypes.push({
          tableName,
          columnName: colName,
          previousType: prevType,
          currentType: currType,
        });
      }
    }

    for (const prevColName of prevCols.keys()) {
      if (!currCols.has(prevColName)) {
        removedColumns.push({ tableName, columnName: prevColName });
      }
    }
  }

  for (const prevTableName of prevMap.keys()) {
    if (!currMap.has(prevTableName)) {
      removedTables.push(prevTableName);
    }
  }

  return {
    previousScanId,
    newTables,
    removedTables,
    newColumns,
    removedColumns,
    changedColumnTypes,
  };
}

function computeSchemaFingerprint(
  tables: readonly DiscoveredTable[],
  foreignKeys: readonly DiscoveredForeignKey[]
): string {
  const canonical = {
    tables: [...tables]
      .sort((a, b) => a.tableName.localeCompare(b.tableName))
      .map((t) => ({
        tableName: t.tableName,
        objectType: t.objectType,
        columns: [...t.columns]
          .sort((a, b) => a.ordinalPosition - b.ordinalPosition)
          .map((c) => ({
            columnName: c.columnName,
            declaredType: c.declaredType,
            isNotNull: c.isNotNull,
            primaryKeyPosition: c.primaryKeyPosition,
          })),
      })),
    foreignKeys: [...foreignKeys]
      .sort(
        (a, b) =>
          a.sourceTable.localeCompare(b.sourceTable) ||
          a.foreignKeyId - b.foreignKeyId ||
          a.sequenceNumber - b.sequenceNumber
      )
      .map((fk) => ({
        sourceTable: fk.sourceTable,
        sourceColumn: fk.sourceColumn,
        referencedTable: fk.referencedTable,
        referencedColumn: fk.referencedColumn,
      })),
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

function getLatestCompletedScanRow(connectionId = BANK_DATABASE_NAME): SchemaScanRow | null {
  const metadataDb = getMetadataDatabase();
  const normalizedConn = connectionId.trim() || BANK_DATABASE_NAME;
  const row = metadataDb
    .prepare<[string], SchemaScanRow>(
      `SELECT *
       FROM schema_scans
       WHERE status = 'COMPLETED'
         AND connection_id = ? COLLATE NOCASE
       ORDER BY id DESC
       LIMIT 1`
    )
    .get(normalizedConn);
  return row ?? null;
}

function mapScanRowToSummary(row: SchemaScanRow, diff?: SchemaDiffSummary | null): SchemaScanSummary {
  const summary: SchemaScanSummary = {
    id: row.id,
    connectionId: row.connection_id ?? BANK_DATABASE_NAME,
    databaseType: row.database_type ?? 'sqlite',
    schemaName: row.schema_name ?? 'main',
    schemaFingerprint: row.schema_fingerprint ?? '',
    databaseName: row.database_name,
    databasePathIdentifier: row.database_path_identifier,
    schemaVersion: row.schema_version,
    status: row.status,
    tables: row.table_count,
    views: row.view_count,
    columns: row.column_count,
    foreignKeys: row.foreign_key_count,
    indexes: row.index_count,
    startedAt: row.started_at,
    completedAt: row.completed_at,
  };

  if (diff !== undefined) {
    summary.diff = diff;
  }

  return summary;
}

function persistDiscoveredSchemaScan(params: {
  connectionId: string;
  databaseType: string;
  schemaName: string;
  databaseName: string;
  databasePathIdentifier: string;
  schemaVersion: number;
  schemaFingerprint: string;
  startedAt: string;
  discoveredTables: readonly DiscoveredTable[];
  discoveredForeignKeys: readonly DiscoveredForeignKey[];
}): SchemaScanSummary {
  const metadataDb = getMetadataDatabase();
  const tableCount = params.discoveredTables.filter((t) => t.objectType === 'table').length;
  const viewCount = params.discoveredTables.filter((t) => t.objectType === 'view').length;
  const columnCount = params.discoveredTables.reduce((sum, t) => sum + t.columns.length, 0);
  const distinctFkKeys = new Set(
    params.discoveredForeignKeys.map((fk) => `${fk.sourceTable.toLowerCase()}::${fk.foreignKeyId}`)
  );
  const foreignKeyCount = distinctFkKeys.size;
  const indexCount = params.discoveredTables.reduce((sum, t) => sum + t.indexes.length, 0);

  const previousCompleted = getLatestCompletedScanRow(params.connectionId);
  const completedAt = new Date().toISOString();

  const saveTransaction = metadataDb.transaction((): number => {
    const scanInsert = metadataDb
      .prepare<
        [
          string,
          string,
          string,
          string,
          string,
          string,
          number,
          string,
          number,
          number,
          number,
          number,
          number,
          string,
          string
        ]
      >(
        `INSERT INTO schema_scans (
          connection_id,
          database_type,
          schema_name,
          schema_fingerprint,
          database_name,
          database_path_identifier,
          schema_version,
          status,
          table_count,
          view_count,
          column_count,
          foreign_key_count,
          index_count,
          started_at,
          completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.connectionId,
        params.databaseType,
        params.schemaName,
        params.schemaFingerprint,
        params.databaseName,
        params.databasePathIdentifier,
        params.schemaVersion,
        'COMPLETED',
        tableCount,
        viewCount,
        columnCount,
        foreignKeyCount,
        indexCount,
        params.startedAt,
        completedAt
      );

    const scanId = Number(scanInsert.lastInsertRowid);

    const insertTable = metadataDb.prepare<[number, string, string, number, number, number]>(
      `INSERT INTO schema_tables (
        scan_id,
        table_name,
        object_type,
        is_virtual,
        is_without_rowid,
        is_strict
      ) VALUES (?, ?, ?, ?, ?, ?)`
    );

    const insertColumn = metadataDb.prepare<
      [number, string, number, string, number, string | null, number, number]
    >(
      `INSERT INTO schema_columns (
        table_id,
        column_name,
        ordinal_position,
        declared_type,
        is_not_null,
        default_expression,
        primary_key_position,
        hidden_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const insertIndex = metadataDb.prepare<[number, string, number, number, string, string]>(
      `INSERT INTO schema_indexes (
        table_id,
        index_name,
        is_unique,
        is_partial,
        origin,
        indexed_columns
      ) VALUES (?, ?, ?, ?, ?, ?)`
    );

    for (const tbl of params.discoveredTables) {
      const tblRes = insertTable.run(
        scanId,
        tbl.tableName,
        tbl.objectType,
        tbl.isVirtual ? 1 : 0,
        tbl.isWithoutRowid ? 1 : 0,
        tbl.isStrict ? 1 : 0
      );
      const tableId = Number(tblRes.lastInsertRowid);

      for (const col of tbl.columns) {
        insertColumn.run(
          tableId,
          col.columnName,
          col.ordinalPosition,
          col.declaredType,
          col.isNotNull ? 1 : 0,
          col.defaultExpression,
          col.primaryKeyPosition,
          col.hiddenStatus
        );
      }

      for (const idx of tbl.indexes) {
        insertIndex.run(
          tableId,
          idx.indexName,
          idx.isUnique ? 1 : 0,
          idx.isPartial ? 1 : 0,
          idx.origin,
          JSON.stringify(idx.indexedColumns)
        );
      }
    }

    const insertFk = metadataDb.prepare<
      [number, string, string, string, string | null, number, number, string, string, string, number]
    >(
      `INSERT INTO schema_foreign_keys (
        scan_id,
        source_table,
        source_column,
        referenced_table,
        referenced_column,
        foreign_key_id,
        sequence_number,
        on_update,
        on_delete,
        match_type,
        is_resolved
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const fk of params.discoveredForeignKeys) {
      insertFk.run(
        scanId,
        fk.sourceTable,
        fk.sourceColumn,
        fk.referencedTable,
        fk.referencedColumn,
        fk.foreignKeyId,
        fk.sequenceNumber,
        fk.onUpdate,
        fk.onDelete,
        fk.matchType,
        fk.isResolved ? 1 : 0
      );
    }

    return scanId;
  });

  const newScanId = saveTransaction();
  const savedRow = metadataDb
    .prepare<[number], SchemaScanRow>('SELECT * FROM schema_scans WHERE id = ?')
    .get(newScanId);

  if (!savedRow) {
    throw new Error('Failed to retrieve saved schema scan record.');
  }

  const diff = previousCompleted ? computeSchemaDiff(previousCompleted.id, newScanId) : null;
  return mapScanRowToSummary(savedRow, diff);
}

/**
 * Discovers normalized metadata from any server-allowlisted DatabaseAdapter (SQLite, PostgreSQL, MySQL)
 * and persists an independent, connection-scoped schema scan snapshot into masklens_metadata.db.
 */
export async function runSchemaScanForConnection(
  rawConnectionId = BANK_DATABASE_NAME,
  rawSchemaName?: string
): Promise<SchemaScanSummary> {
  if (isScanInProgress) {
    throw new ScanConflictError('A schema scan is already in progress. Please wait for it to finish.');
  }

  let adapter;
  try {
    adapter = resolveAllowlistedAdapter(rawConnectionId);
  } catch (err) {
    if (err instanceof DatabaseAdapterError) {
      throw new InvalidInputError(err.message);
    }
    throw err;
  }

  if (adapter.getType() === 'sqlite' && adapter.getConnectionId() === BANK_DATABASE_NAME && !rawSchemaName) {
    return runSchemaScan();
  }

  isScanInProgress = true;
  const startedAt = new Date().toISOString();
  const metadataDb = getMetadataDatabase();
  const connectionId = adapter.getConnectionId();
  const schemaName = rawSchemaName?.trim() || adapter.getDefaultSchema();

  try {
    await adapter.connect();
    const normTables = await adapter.discoverTables(schemaName);
    const normFks = await adapter.discoverForeignKeys(schemaName);
    const normIndexes = await adapter.discoverIndexes(schemaName);

    const indexesByTable = new Map<string, typeof normIndexes>();
    for (const idx of normIndexes) {
      const key = idx.tableName.toLowerCase();
      const list = indexesByTable.get(key) ?? [];
      list.push(idx);
      indexesByTable.set(key, list);
    }

    const discoveredTables: DiscoveredTable[] = [];
    for (const tbl of normTables) {
      const normCols = await adapter.discoverColumns(tbl.tableName, tbl.schemaName);
      const tblIndexes = (indexesByTable.get(tbl.tableName.toLowerCase()) ?? []).map((idx) => ({
        tableName: tbl.tableName,
        indexName: idx.indexName,
        isUnique: idx.isUnique,
        isPartial: idx.isPartial,
        origin: idx.isPrimary ? 'pk' : idx.isUnique ? 'u' : 'c',
        indexedColumns: idx.columns.map((c) => ({
          sequenceNumber: Math.max(0, c.position - 1),
          columnId: 0,
          columnName: c.columnName,
          descending: c.sortOrder === 'DESC',
          collation: 'BINARY',
        })),
      }));

      discoveredTables.push({
        tableName: tbl.tableName,
        objectType: tbl.objectType === 'VIEW' ? 'view' : 'table',
        isVirtual: Boolean(tbl.nativeMeta.isVirtual),
        isWithoutRowid: Boolean(tbl.nativeMeta.isWithoutRowId),
        isStrict: Boolean(tbl.nativeMeta.isStrict),
        columns: normCols.map((c) => ({
          columnName: c.columnName,
          ordinalPosition: c.ordinalPosition,
          declaredType: c.nativeDataType,
          isNotNull: !c.isNullable,
          defaultExpression: c.defaultExpression,
          primaryKeyPosition: c.primaryKeyPosition,
          hiddenStatus: c.isHiddenOrGenerated ? 1 : 0,
        })),
        indexes: tblIndexes,
      });
    }

    const discoveredForeignKeys: DiscoveredForeignKey[] = [];
    normFks.forEach((fk, fkIdx) => {
      fk.sourceColumns.forEach((srcCol, seqIdx) => {
        const refCol = fk.referencedColumns[seqIdx] ?? null;
        discoveredForeignKeys.push({
          sourceTable: fk.sourceTable,
          sourceColumn: srcCol,
          referencedTable: fk.referencedTable,
          referencedColumn: refCol,
          foreignKeyId: fkIdx + 1,
          sequenceNumber: seqIdx,
          onUpdate: fk.onUpdateAction ?? 'NO ACTION',
          onDelete: fk.onDeleteAction ?? 'NO ACTION',
          matchType: 'NONE',
          isResolved: refCol !== null && refCol !== 'UNKNOWN',
        });
      });
    });

    validateDiscoveredSchema(discoveredTables, discoveredForeignKeys);

    const schemaFingerprint = computeSchemaFingerprint(discoveredTables, discoveredForeignKeys);
    const prevScan = getLatestCompletedScanRow(connectionId);
    const nextVersion = prevScan
      ? prevScan.schema_fingerprint === schemaFingerprint
        ? prevScan.schema_version
        : prevScan.schema_version + 1
      : 1;

    return persistDiscoveredSchemaScan({
      connectionId,
      databaseType: adapter.getType(),
      schemaName,
      databaseName: connectionId,
      databasePathIdentifier: `adapter://${adapter.getType()}/${connectionId}`,
      schemaVersion: nextVersion,
      schemaFingerprint,
      startedAt,
      discoveredTables,
      discoveredForeignKeys,
    });
  } catch (err) {
    if (err instanceof ScanConflictError || err instanceof InvalidInputError) {
      throw err;
    }
    const message = err instanceof Error ? err.message : 'Schema scan failed';
    try {
      metadataDb
        .prepare<[string, string, string, string, string, number, string, string, string, string]>(
          `INSERT INTO schema_scans (
            connection_id,
            database_type,
            schema_name,
            database_name,
            database_path_identifier,
            schema_version,
            status,
            started_at,
            completed_at,
            error_message
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          connectionId,
          adapter.getType(),
          schemaName,
          connectionId,
          `adapter://${adapter.getType()}/${connectionId}`,
          0,
          'FAILED',
          startedAt,
          new Date().toISOString(),
          message
        );
    } catch {
      // Preserve primary failure
    }
    throw err;
  } finally {
    isScanInProgress = false;
  }
}

/**
 * Executes a full read-only SQLite schema discovery scan against the bank database
 * and atomically saves the discovered structure into masklens_metadata.db.
 */
export function runSchemaScan(): SchemaScanSummary {
  if (isScanInProgress) {
    throw new ScanConflictError('A schema scan is already in progress. Please wait for it to finish.');
  }

  isScanInProgress = true;
  const startedAt = new Date().toISOString();
  const metadataDb = getMetadataDatabase();

  try {
    const bankDb = getBankDatabase();
    if (!bankDb.open || !bankDb.readonly) {
      throw new Error('Safety violation: bank database connection must be open and strictly read-only.');
    }

    const schemaVersionRaw = bankDb.pragma('schema_version', { simple: true });
    const schemaVersion = typeof schemaVersionRaw === 'number' ? schemaVersionRaw : 0;

    const tableListRows = (bankDb.pragma('table_list') as PragmaTableListRow[]).filter(
      (row) => row.schema === 'main' && !isInternalSqliteObject(row.name)
    );
    const tableListByName = new Map<string, PragmaTableListRow>();
    for (const row of tableListRows) {
      tableListByName.set(row.name.toLowerCase(), row);
    }

    const schemaObjects = bankDb
      .prepare<[], SqliteSchemaObjectRow>(
        `SELECT type, name, tbl_name, sql
         FROM sqlite_schema
         WHERE type IN ('table', 'view')
         ORDER BY type, name`
      )
      .all();

    const discoveredTables: DiscoveredTable[] = [];
    const rawFkRowsByTable: Array<{ sourceTable: string; rows: PragmaForeignKeyRow[] }> = [];

    for (const obj of schemaObjects) {
      if (isInternalSqliteObject(obj.name)) {
        continue;
      }

      const listMeta = tableListByName.get(obj.name.toLowerCase());
      if (listMeta && listMeta.type === 'shadow') {
        // Exclude virtual table shadow tables from ordinary application table counts
        continue;
      }

      const objectType: SchemaObjectType = obj.type === 'view' ? 'view' : 'table';
      const quotedName = quoteSqliteIdentifier(obj.name);

      const ddl = obj.sql ?? '';
      const isVirtual =
        listMeta?.type === 'virtual' || /^\s*CREATE\s+VIRTUAL\s+TABLE\b/i.test(ddl);
      const isWithoutRowid =
        listMeta?.wr === 1 || /\bWITHOUT\s+ROWID\b/i.test(ddl);
      const isStrict =
        listMeta?.strict === 1 || /\bSTRICT\b/i.test(ddl);

      const xinfoRows = bankDb.pragma(`table_xinfo(${quotedName})`) as PragmaTableXInfoRow[];
      const columns: DiscoveredColumn[] = xinfoRows.map((col, idx) => ({
        columnName: col.name,
        ordinalPosition: idx + 1,
        declaredType: col.type || 'UNSPECIFIED',
        isNotNull: col.notnull === 1,
        defaultExpression: col.dflt_value,
        primaryKeyPosition: col.pk,
        hiddenStatus: col.hidden,
      }));

      const indexes: DiscoveredIndex[] = [];
      if (objectType === 'table') {
        const fkRows = bankDb.pragma(`foreign_key_list(${quotedName})`) as PragmaForeignKeyRow[];
        if (fkRows.length > 0) {
          rawFkRowsByTable.push({ sourceTable: obj.name, rows: fkRows });
        }

        const indexList = bankDb.pragma(`index_list(${quotedName})`) as PragmaIndexListRow[];
        for (const idx of indexList) {
          const quotedIdx = quoteSqliteIdentifier(idx.name);
          const xinfo = bankDb.pragma(`index_xinfo(${quotedIdx})`) as PragmaIndexXInfoRow[];
          const keyColumns: DiscoveredIndexColumn[] = xinfo
            .filter((entry) => entry.key === 1)
            .sort((a, b) => a.seqno - b.seqno)
            .map((entry) => ({
              sequenceNumber: entry.seqno,
              columnId: entry.cid,
              columnName: entry.name,
              descending: entry.desc === 1,
              collation: entry.coll,
            }));

          indexes.push({
            tableName: obj.name,
            indexName: idx.name,
            isUnique: idx.unique === 1,
            isPartial: idx.partial === 1,
            origin: idx.origin || 'c',
            indexedColumns: keyColumns,
          });
        }
      }

      discoveredTables.push({
        tableName: obj.name,
        objectType,
        isVirtual,
        isWithoutRowid,
        isStrict,
        columns,
        indexes,
      });
    }

    // Resolve and validate foreign keys against discovered tables and primary keys
    const pkMap = buildPrimaryKeyMap(discoveredTables);
    const tableColumnsLookup = new Map<string, Map<string, string>>();
    const canonicalTableNameMap = new Map<string, string>();

    for (const tbl of discoveredTables) {
      canonicalTableNameMap.set(tbl.tableName.toLowerCase(), tbl.tableName);
      const colLookup = new Map<string, string>();
      for (const c of tbl.columns) {
        colLookup.set(c.columnName.toLowerCase(), c.columnName);
      }
      tableColumnsLookup.set(tbl.tableName.toLowerCase(), colLookup);
    }

    const discoveredForeignKeys: DiscoveredForeignKey[] = [];

    for (const entry of rawFkRowsByTable) {
      const groupedByFkId = new Map<number, PragmaForeignKeyRow[]>();
      for (const row of entry.rows) {
        const list = groupedByFkId.get(row.id) ?? [];
        list.push(row);
        groupedByFkId.set(row.id, list);
      }

      for (const [fkId, groupRows] of groupedByFkId.entries()) {
        const sortedRows = [...groupRows].sort((a, b) => a.seq - b.seq);
        const targetLower = sortedRows[0].table.toLowerCase();
        const canonicalTargetTable = canonicalTableNameMap.get(targetLower) ?? sortedRows[0].table;
        const targetColsMap = tableColumnsLookup.get(targetLower);
        const targetPkCols = pkMap.get(targetLower) ?? [];

        for (let idx = 0; idx < sortedRows.length; idx++) {
          const fkRow = sortedRows[idx];
          let resolvedTargetCol: string | null = null;
          let isResolved = false;

          if (fkRow.to && fkRow.to.trim() !== '') {
            const matchedCol = targetColsMap?.get(fkRow.to.toLowerCase());
            if (matchedCol) {
              resolvedTargetCol = matchedCol;
              isResolved = true;
            } else {
              resolvedTargetCol = fkRow.to;
              isResolved = false;
            }
          } else if (targetPkCols.length === sortedRows.length && targetPkCols[idx]) {
            resolvedTargetCol = targetPkCols[idx].columnName;
            isResolved = true;
          } else {
            resolvedTargetCol = null;
            isResolved = false;
          }

          discoveredForeignKeys.push({
            sourceTable: entry.sourceTable,
            sourceColumn: fkRow.from,
            referencedTable: canonicalTargetTable,
            referencedColumn: resolvedTargetCol,
            foreignKeyId: fkId,
            sequenceNumber: fkRow.seq,
            onUpdate: fkRow.on_update,
            onDelete: fkRow.on_delete,
            matchType: fkRow.match,
            isResolved,
          });
        }
      }
    }

    validateDiscoveredSchema(discoveredTables, discoveredForeignKeys);

    // Re-verify bankDb remains read-only after metadata inspection
    if (!bankDb.readonly) {
      throw new Error('Safety violation: bank database connection lost read-only invariant.');
    }

    const schemaFingerprint = computeSchemaFingerprint(discoveredTables, discoveredForeignKeys);

    return persistDiscoveredSchemaScan({
      connectionId: BANK_DATABASE_NAME,
      databaseType: 'sqlite',
      schemaName: 'main',
      databaseName: BANK_DATABASE_NAME,
      databasePathIdentifier: BANK_DATABASE_IDENTIFIER,
      schemaVersion,
      schemaFingerprint,
      startedAt,
      discoveredTables,
      discoveredForeignKeys,
    });
  } catch (err) {
    if (err instanceof ScanConflictError) {
      throw err;
    }

    const message = err instanceof Error ? err.message : 'Schema scan failed';
    try {
      metadataDb
        .prepare<[string, string, string, string, string, number, string, string, string, string]>(
          `INSERT INTO schema_scans (
            connection_id,
            database_type,
            schema_name,
            database_name,
            database_path_identifier,
            schema_version,
            status,
            started_at,
            completed_at,
            error_message
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          BANK_DATABASE_NAME,
          'sqlite',
          'main',
          BANK_DATABASE_NAME,
          BANK_DATABASE_IDENTIFIER,
          0,
          'FAILED',
          startedAt,
          new Date().toISOString(),
          message
        );
    } catch {
      // Preserve original failure if failure logging also fails
    }

    throw err;
  } finally {
    isScanInProgress = false;
  }
}

export function getLatestSchemaScan(connectionId = BANK_DATABASE_NAME): SchemaScanSummary {
  const latest = getLatestCompletedScanRow(connectionId);
  if (!latest) {
    throw new ResourceNotFoundError(
      `No completed schema scan found for connection "${connectionId}". Run POST /api/schema/scan first.`
    );
  }

  const metadataDb = getMetadataDatabase();
  const previous = metadataDb
    .prepare<[string, number], SchemaScanRow>(
      `SELECT *
       FROM schema_scans
       WHERE status = 'COMPLETED'
         AND connection_id = ? COLLATE NOCASE
         AND id < ?
       ORDER BY id DESC
       LIMIT 1`
    )
    .get(latest.connection_id ?? connectionId, latest.id);

  const diff = previous ? computeSchemaDiff(previous.id, latest.id) : null;
  return mapScanRowToSummary(latest, diff);
}

export function getDiscoveredTables(connectionId = BANK_DATABASE_NAME): {
  scanId: number;
  tables: SchemaTableSummary[];
} {
  const latest = getLatestCompletedScanRow(connectionId);
  if (!latest) {
    throw new ResourceNotFoundError('No completed schema scan found. Run POST /api/schema/scan first.');
  }

  const metadataDb = getMetadataDatabase();
  const tableRows = metadataDb
    .prepare<[number], SchemaTableRow>(
      `SELECT * FROM schema_tables WHERE scan_id = ? ORDER BY object_type, table_name`
    )
    .all(latest.id);

  const columnRows = metadataDb
    .prepare<[number], SchemaColumnRow>(
      `SELECT c.*
       FROM schema_columns c
       INNER JOIN schema_tables t ON t.id = c.table_id
       WHERE t.scan_id = ?
       ORDER BY c.table_id, c.ordinal_position`
    )
    .all(latest.id);

  const columnsByTableId = new Map<number, SchemaColumnRow[]>();
  for (const col of columnRows) {
    const list = columnsByTableId.get(col.table_id) ?? [];
    list.push(col);
    columnsByTableId.set(col.table_id, list);
  }

  const tables: SchemaTableSummary[] = tableRows.map((tbl) => {
    const cols = columnsByTableId.get(tbl.id) ?? [];
    const primaryKeyColumns = cols
      .filter((c) => c.primary_key_position > 0)
      .sort((a, b) => a.primary_key_position - b.primary_key_position)
      .map((c) => c.column_name);

    return {
      tableName: tbl.table_name,
      objectType: tbl.object_type,
      isVirtual: tbl.is_virtual === 1,
      isWithoutRowid: tbl.is_without_rowid === 1,
      isStrict: tbl.is_strict === 1,
      columnCount: cols.length,
      primaryKeyColumns,
    };
  });

  return {
    scanId: latest.id,
    tables,
  };
}

export function getDiscoveredTableColumns(
  rawTableName: string,
  connectionId = BANK_DATABASE_NAME
): {
  scanId: number;
  tableName: string;
  objectType: SchemaObjectType;
  columns: SchemaColumnDetail[];
} {
  const requested = rawTableName.trim();
  if (!requested || requested.length > 128 || !/^[A-Za-z0-9_.-]+$/.test(requested)) {
    throw new InvalidInputError('Invalid table name parameter.');
  }

  const latest = getLatestCompletedScanRow(connectionId);
  if (!latest) {
    throw new ResourceNotFoundError('No completed schema scan found. Run POST /api/schema/scan first.');
  }

  const metadataDb = getMetadataDatabase();
  const tableRow = metadataDb
    .prepare<[number, string], SchemaTableRow>(
      `SELECT * FROM schema_tables WHERE scan_id = ? AND LOWER(table_name) = LOWER(?) LIMIT 1`
    )
    .get(latest.id, requested);

  if (!tableRow) {
    throw new ResourceNotFoundError(`Table or view "${requested}" was not found in the latest schema scan.`);
  }

  const columnRows = metadataDb
    .prepare<[number], SchemaColumnRow>(
      `SELECT * FROM schema_columns WHERE table_id = ? ORDER BY ordinal_position`
    )
    .all(tableRow.id);

  const columns: SchemaColumnDetail[] = columnRows.map((c) => ({
    columnName: c.column_name,
    declaredType: c.declared_type,
    position: c.ordinal_position,
    isNotNull: c.is_not_null === 1,
    defaultExpression: c.default_expression,
    primaryKeyPosition: c.primary_key_position,
    hiddenStatus: c.hidden_status,
  }));

  return {
    scanId: latest.id,
    tableName: tableRow.table_name,
    objectType: tableRow.object_type,
    columns,
  };
}

export function getDiscoveredRelationships(connectionId = BANK_DATABASE_NAME): {
  scanId: number;
  relationships: SchemaRelationshipDetail[];
} {
  const latest = getLatestCompletedScanRow(connectionId);
  if (!latest) {
    throw new ResourceNotFoundError('No completed schema scan found. Run POST /api/schema/scan first.');
  }

  const metadataDb = getMetadataDatabase();
  const fkRows = metadataDb
    .prepare<[number], SchemaForeignKeyRow>(
      `SELECT * FROM schema_foreign_keys
       WHERE scan_id = ?
       ORDER BY source_table, foreign_key_id, sequence_number`
    )
    .all(latest.id);

  const grouped = new Map<string, SchemaForeignKeyRow[]>();
  for (const row of fkRows) {
    const key = `${row.source_table}::${row.foreign_key_id}`;
    const list = grouped.get(key) ?? [];
    list.push(row);
    grouped.set(key, list);
  }

  const relationships: SchemaRelationshipDetail[] = [];
  for (const rows of grouped.values()) {
    const first = rows[0];
    relationships.push({
      foreignKeyId: first.foreign_key_id,
      sourceTable: first.source_table,
      referencedTable: first.referenced_table,
      onUpdate: first.on_update,
      onDelete: first.on_delete,
      matchType: first.match_type,
      isComposite: rows.length > 1,
      isResolved: rows.every((r) => r.is_resolved === 1),
      columns: rows.map((r) => ({
        sequenceNumber: r.sequence_number,
        sourceColumn: r.source_column,
        referencedColumn: r.referenced_column,
        isResolved: r.is_resolved === 1,
      })),
    });
  }

  return {
    scanId: latest.id,
    relationships,
  };
}

export function getDiscoveredIndexes(connectionId = BANK_DATABASE_NAME): {
  scanId: number;
  indexes: SchemaIndexDetail[];
} {
  const latest = getLatestCompletedScanRow(connectionId);
  if (!latest) {
    throw new ResourceNotFoundError('No completed schema scan found. Run POST /api/schema/scan first.');
  }

  const metadataDb = getMetadataDatabase();
  const rows = metadataDb
    .prepare<[number], SchemaIndexRow>(
      `SELECT i.*, t.table_name
       FROM schema_indexes i
       INNER JOIN schema_tables t ON t.id = i.table_id
       WHERE t.scan_id = ?
       ORDER BY t.table_name, i.index_name`
    )
    .all(latest.id);

  const indexes: SchemaIndexDetail[] = rows.map((row) => {
    let parsedColumns: DiscoveredIndexColumn[] = [];
    try {
      parsedColumns = JSON.parse(row.indexed_columns) as DiscoveredIndexColumn[];
    } catch {
      parsedColumns = [];
    }

    return {
      tableName: row.table_name,
      indexName: row.index_name,
      isUnique: row.is_unique === 1,
      isPartial: row.is_partial === 1,
      origin: row.origin,
      indexedColumns: parsedColumns,
    };
  });

  return {
    scanId: latest.id,
    indexes,
  };
}
