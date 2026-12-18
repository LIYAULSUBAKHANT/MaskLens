import { getMetadataDatabase } from '../config/database';
import {
  DiscoveredForeignKey,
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
import { InvalidInputError, ResourceNotFoundError } from '../utils/domain-errors';

export const BANK_DATABASE_NAME = 'saffron_bank';
export const BANK_DATABASE_IDENTIFIER = 'dataset/saffron_bank.db';

export interface SchemaScanRow {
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

export function getLatestCompletedScanRow(connectionId = BANK_DATABASE_NAME): SchemaScanRow | null {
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

function mapScanRowToSummary(
  row: SchemaScanRow,
  diff?: SchemaDiffSummary | null
): SchemaScanSummary {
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

function computeSchemaDiff(previousScanId: number, currentScanId: number): SchemaDiffSummary {
  const metadataDb = getMetadataDatabase();

  const loadSnapshot = (scanId: number): Map<string, Map<string, string>> => {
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

export function persistDiscoveredSchemaScan(params: {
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
          string,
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
      [
        number,
        string,
        string,
        string,
        string | null,
        number,
        number,
        string,
        string,
        string,
        number,
      ]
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

export function recordFailedSchemaScan(params: {
  connectionId: string;
  databaseType: string;
  schemaName: string;
  databaseName: string;
  databasePathIdentifier: string;
  startedAt: string;
  errorMessage: string;
}): void {
  const metadataDb = getMetadataDatabase();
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
        params.connectionId,
        params.databaseType,
        params.schemaName,
        params.databaseName,
        params.databasePathIdentifier,
        0,
        'FAILED',
        params.startedAt,
        new Date().toISOString(),
        params.errorMessage
      );
  } catch {
    // Preserve primary failure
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
    throw new ResourceNotFoundError(
      'No completed schema scan found. Run POST /api/schema/scan first.'
    );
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
    throw new ResourceNotFoundError(
      'No completed schema scan found. Run POST /api/schema/scan first.'
    );
  }

  const metadataDb = getMetadataDatabase();
  const tableRow = metadataDb
    .prepare<[number, string], SchemaTableRow>(
      `SELECT * FROM schema_tables WHERE scan_id = ? AND LOWER(table_name) = LOWER(?) LIMIT 1`
    )
    .get(latest.id, requested);

  if (!tableRow) {
    throw new ResourceNotFoundError(
      `Table or view "${requested}" was not found in the latest schema scan.`
    );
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
    throw new ResourceNotFoundError(
      'No completed schema scan found. Run POST /api/schema/scan first.'
    );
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
    throw new ResourceNotFoundError(
      'No completed schema scan found. Run POST /api/schema/scan first.'
    );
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
    let parsedColumns: DiscoveredIndexColumn[];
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
