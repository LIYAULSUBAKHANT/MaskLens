import { getBankDatabase } from '../config/database';
import { resolveAllowlistedAdapter } from '../modules/database-adapters/database-adapter.registry';
import { DatabaseAdapterError } from '../modules/database-adapters/database-adapter.types';
import { DiscoveredForeignKey, DiscoveredTable, SchemaScanSummary } from '../types/schema.types';
import {
  InvalidInputError,
  ResourceNotFoundError,
  ScanConflictError,
} from '../utils/domain-errors';
import {
  BANK_DATABASE_IDENTIFIER,
  BANK_DATABASE_NAME,
  getDiscoveredIndexes,
  getDiscoveredRelationships,
  getDiscoveredTableColumns,
  getDiscoveredTables,
  getLatestCompletedScanRow,
  getLatestSchemaScan,
  persistDiscoveredSchemaScan,
  recordFailedSchemaScan,
} from './schema-metadata.repository';
import { inspectSqliteReadOnlySchema } from './schema-sqlite-inspector';
import { computeSchemaFingerprint, validateDiscoveredSchema } from './schema-validation.utils';

export { InvalidInputError, ResourceNotFoundError, ScanConflictError };
export {
  getDiscoveredIndexes,
  getDiscoveredRelationships,
  getDiscoveredTableColumns,
  getDiscoveredTables,
  getLatestSchemaScan,
};

let isScanInProgress = false;

/**
 * Discovers normalized metadata from any server-allowlisted DatabaseAdapter (SQLite, PostgreSQL, MySQL)
 * and persists an independent, connection-scoped schema scan snapshot into masklens_metadata.db.
 */
export async function runSchemaScanForConnection(
  rawConnectionId = BANK_DATABASE_NAME,
  rawSchemaName?: string
): Promise<SchemaScanSummary> {
  if (isScanInProgress) {
    throw new ScanConflictError(
      'A schema scan is already in progress. Please wait for it to finish.'
    );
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

  if (
    adapter.getType() === 'sqlite' &&
    adapter.getConnectionId() === BANK_DATABASE_NAME &&
    !rawSchemaName
  ) {
    return runSchemaScan();
  }

  isScanInProgress = true;
  const startedAt = new Date().toISOString();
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
    recordFailedSchemaScan({
      connectionId,
      databaseType: adapter.getType(),
      schemaName,
      databaseName: connectionId,
      databasePathIdentifier: `adapter://${adapter.getType()}/${connectionId}`,
      startedAt,
      errorMessage: err instanceof Error ? err.message : 'Schema scan failed',
    });
    throw err;
  } finally {
    isScanInProgress = false;
  }
}

/**
 * Legacy Stage 3 entry point: executes a full read-only SQLite schema discovery scan
 * against saffron_bank and atomically saves the discovered structure into masklens_metadata.db.
 * Preserved alongside runSchemaScanForConnection until full parity is verified.
 */
export function runSchemaScan(): SchemaScanSummary {
  if (isScanInProgress) {
    throw new ScanConflictError(
      'A schema scan is already in progress. Please wait for it to finish.'
    );
  }

  isScanInProgress = true;
  const startedAt = new Date().toISOString();

  try {
    const bankDb = getBankDatabase();
    const { schemaVersion, discoveredTables, discoveredForeignKeys } =
      inspectSqliteReadOnlySchema(bankDb);

    validateDiscoveredSchema(discoveredTables, discoveredForeignKeys);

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
    recordFailedSchemaScan({
      connectionId: BANK_DATABASE_NAME,
      databaseType: 'sqlite',
      schemaName: 'main',
      databaseName: BANK_DATABASE_NAME,
      databasePathIdentifier: BANK_DATABASE_IDENTIFIER,
      startedAt,
      errorMessage: err instanceof Error ? err.message : 'Schema scan failed',
    });
    throw err;
  } finally {
    isScanInProgress = false;
  }
}
