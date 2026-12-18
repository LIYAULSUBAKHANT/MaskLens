import Database from 'better-sqlite3';
import {
  DiscoveredColumn,
  DiscoveredForeignKey,
  DiscoveredIndex,
  DiscoveredIndexColumn,
  DiscoveredTable,
  SchemaObjectType,
} from '../types/schema.types';
import { buildPrimaryKeyMap } from './schema-validation.utils';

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

export interface SqliteInspectedSchema {
  schemaVersion: number;
  discoveredTables: DiscoveredTable[];
  discoveredForeignKeys: DiscoveredForeignKey[];
}

function quoteSqliteIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

function isInternalSqliteObject(name: string): boolean {
  return name.startsWith('sqlite_');
}

function resolveRawForeignKeys(
  discoveredTables: readonly DiscoveredTable[],
  rawFkRowsByTable: ReadonlyArray<{ sourceTable: string; rows: PragmaForeignKeyRow[] }>
): DiscoveredForeignKey[] {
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
        let resolvedTargetCol: string | null;
        let isResolved: boolean;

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

  return discoveredForeignKeys;
}

/**
 * Inspects schema structure from an open, strictly read-only SQLite database connection
 * using PRAGMA and sqlite_schema metadata only (no business table queries).
 */
export function inspectSqliteReadOnlySchema(bankDb: Database.Database): SqliteInspectedSchema {
  if (!bankDb.open || !bankDb.readonly) {
    throw new Error(
      'Safety violation: bank database connection must be open and strictly read-only.'
    );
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
      continue;
    }

    const objectType: SchemaObjectType = obj.type === 'view' ? 'view' : 'table';
    const quotedName = quoteSqliteIdentifier(obj.name);

    const ddl = obj.sql ?? '';
    const isVirtual = listMeta?.type === 'virtual' || /^\s*CREATE\s+VIRTUAL\s+TABLE\b/i.test(ddl);
    const isWithoutRowid = listMeta?.wr === 1 || /\bWITHOUT\s+ROWID\b/i.test(ddl);
    const isStrict = listMeta?.strict === 1 || /\bSTRICT\b/i.test(ddl);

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

  const discoveredForeignKeys = resolveRawForeignKeys(discoveredTables, rawFkRowsByTable);

  if (!bankDb.readonly) {
    throw new Error('Safety violation: bank database connection lost read-only invariant.');
  }

  return {
    schemaVersion,
    discoveredTables,
    discoveredForeignKeys,
  };
}
