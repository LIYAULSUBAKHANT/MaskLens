import crypto from 'node:crypto';
import { DiscoveredColumn, DiscoveredForeignKey, DiscoveredTable } from '../types/schema.types';

/**
 * Builds a case-insensitive lookup of ordered primary key columns per table.
 */
export function buildPrimaryKeyMap(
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

/**
 * Validates structural consistency of discovered tables, columns, primary keys,
 * and foreign key endpoint references before persisting a schema snapshot.
 */
export function validateDiscoveredSchema(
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

/**
 * Computes a canonical SHA-256 structural fingerprint over discovered tables and foreign keys.
 */
export function computeSchemaFingerprint(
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
