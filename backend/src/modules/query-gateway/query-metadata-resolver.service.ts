import { getMetadataDatabase } from '../../config/database';
import { ResolvedNonProjectionUsage } from '../inference-protection/inference-protection.types';
import {
  ParsedSelectQuery,
  ParsedTableReference,
  QueryGatewayError,
  ResolvedProjectionMetadata,
} from './query-gateway.types';

interface LatestScanRow {
  id: number;
  connection_id?: string;
  schema_name?: string;
  database_name: string;
}

interface SchemaTableRow {
  id: number;
  table_name: string;
}

interface SchemaColumnRow {
  column_name: string;
}

interface DiscoveredTableCatalog {
  canonicalTableName: string;
  columnsByLower: Map<string, string>;
}

function loadLatestDiscoveredSchemaCatalog(connectionId?: string): {
  sourceId: string;
  schemaName: string;
  tablesByLower: Map<string, DiscoveredTableCatalog>;
} {
  const metadataDb = getMetadataDatabase();
  const normalizedConn = connectionId?.trim() || 'saffron_bank';

  const latestScan = metadataDb
    .prepare<[string], LatestScanRow>(
      `SELECT id, connection_id, schema_name, database_name
       FROM schema_scans
       WHERE status = 'COMPLETED'
         AND connection_id = ? COLLATE NOCASE
       ORDER BY id DESC
       LIMIT 1`
    )
    .get(normalizedConn);

  if (!latestScan) {
    throw new QueryGatewayError(
      'QUERY_EXECUTION_FAILED',
      `No completed schema discovery scan exists for connection "${normalizedConn}"; run schema scan before querying.`,
      400
    );
  }

  const tableRows = metadataDb
    .prepare<[number], SchemaTableRow>(
      `SELECT id, table_name FROM schema_tables WHERE scan_id = ?`
    )
    .all(latestScan.id);

  const tablesByLower = new Map<string, DiscoveredTableCatalog>();
  const selectColsStmt = metadataDb.prepare<[number], SchemaColumnRow>(
    `SELECT column_name FROM schema_columns WHERE table_id = ?`
  );

  for (const tbl of tableRows) {
    const cols = selectColsStmt.all(tbl.id);
    const columnsByLower = new Map<string, string>();
    for (const c of cols) {
      columnsByLower.set(c.column_name.toLowerCase(), c.column_name);
    }
    tablesByLower.set(tbl.table_name.toLowerCase(), {
      canonicalTableName: tbl.table_name,
      columnsByLower,
    });
  }

  const sourceId = latestScan.connection_id?.trim() || normalizedConn;
  const schemaName = latestScan.schema_name?.trim() || 'main';
  return { sourceId, schemaName, tablesByLower };
}

interface BoundTableScope {
  parsedRef: ParsedTableReference;
  catalog: DiscoveredTableCatalog;
}

function resolveSingleColumnReference(
  tableQualifier: string | null,
  columnName: string,
  tablesInScope: readonly BoundTableScope[],
  refMap: ReadonlyMap<string, BoundTableScope>
): { canonicalTableName: string; canonicalColumnName: string } {
  const colLower = columnName.toLowerCase();

  if (tableQualifier !== null) {
    const bound = refMap.get(tableQualifier.toLowerCase());
    if (!bound) {
      throw new QueryGatewayError(
        'UNKNOWN_TABLE',
        `Table or alias "${tableQualifier}" does not exist in FROM clause.`,
        400
      );
    }
    const canonicalCol = bound.catalog.columnsByLower.get(colLower);
    if (!canonicalCol) {
      throw new QueryGatewayError(
        'UNKNOWN_COLUMN',
        `Column "${tableQualifier}.${columnName}" does not exist on table "${bound.catalog.canonicalTableName}".`,
        400
      );
    }
    return {
      canonicalTableName: bound.catalog.canonicalTableName,
      canonicalColumnName: canonicalCol,
    };
  }

  const matches: Array<{ canonicalTableName: string; canonicalColumnName: string }> = [];
  for (const bound of tablesInScope) {
    const canonicalCol = bound.catalog.columnsByLower.get(colLower);
    if (canonicalCol) {
      matches.push({
        canonicalTableName: bound.catalog.canonicalTableName,
        canonicalColumnName: canonicalCol,
      });
    }
  }

  if (matches.length === 0) {
    throw new QueryGatewayError(
      'UNKNOWN_COLUMN',
      `Column "${columnName}" was not found on any referenced table.`,
      400
    );
  }
  if (matches.length > 1) {
    throw new QueryGatewayError(
      'AMBIGUOUS_COLUMN',
      `Column "${columnName}" is ambiguous across multiple referenced tables; qualify it with a table name or alias.`,
      400
    );
  }

  return matches[0];
}

/**
 * Resolves every table, WHERE/JOIN/ORDER BY column reference, and SELECT projection alias
 * against Stage 3 trusted schema metadata. Fails closed on unknown or ambiguous identifiers.
 */
export function resolveQueryMetadata(
  parsed: ParsedSelectQuery,
  options: { connectionId?: string; defaultSchema?: string } = {}
): {
  sourceId: string;
  schemaName: string;
  primaryTableName: string;
  resolvedTables: Array<{ tableName: string; alias: string | null }>;
  resolvedProjections: ResolvedProjectionMetadata[];
  resolvedNonProjectionReferences: ResolvedNonProjectionUsage[];
} {
  const { sourceId, schemaName: catalogSchemaName, tablesByLower } = loadLatestDiscoveredSchemaCatalog(
    options.connectionId
  );
  const resolvedSchemaName = options.defaultSchema?.trim() || catalogSchemaName || 'main';

  const tablesInScope: BoundTableScope[] = [];
  const refMap = new Map<string, BoundTableScope>();

  for (const parsedTable of parsed.tables) {
    const catalog = tablesByLower.get(parsedTable.tableName.toLowerCase());
    if (!catalog) {
      throw new QueryGatewayError(
        'UNKNOWN_TABLE',
        `Table "${parsedTable.tableName}" does not exist in discovered schema metadata.`,
        400
      );
    }

    const scopeEntry: BoundTableScope = {
      parsedRef: parsedTable,
      catalog,
    };
    tablesInScope.push(scopeEntry);
    refMap.set(parsedTable.effectiveRef.toLowerCase(), scopeEntry);
  }

  // Resolve all WHERE, JOIN ON, and ORDER BY column references unambiguously for Stage 11 inference protection
  const resolvedNonProjectionReferences: ResolvedNonProjectionUsage[] = [];
  for (const colRef of parsed.referencedColumns) {
    const resolved = resolveSingleColumnReference(
      colRef.tableQualifier,
      colRef.columnName,
      tablesInScope,
      refMap
    );
    resolvedNonProjectionReferences.push({
      clause: colRef.clause,
      sourceId,
      schemaName: resolvedSchemaName,
      tableName: resolved.canonicalTableName,
      columnName: resolved.canonicalColumnName,
      tableQualifier: colRef.tableQualifier,
      rawColumnName: colRef.columnName,
    });
  }

  // Resolve all SELECT projection columns & preserve source mapping even when aliased
  const resolvedProjections: ResolvedProjectionMetadata[] = [];
  for (const proj of parsed.projections) {
    const resolved = resolveSingleColumnReference(
      proj.tableQualifier,
      proj.columnName,
      tablesInScope,
      refMap
    );
    resolvedProjections.push({
      outputField: proj.outputField,
      sourceId,
      schemaName: resolvedSchemaName,
      tableName: resolved.canonicalTableName,
      columnName: resolved.canonicalColumnName,
    });
  }

  return {
    sourceId,
    schemaName: resolvedSchemaName,
    primaryTableName: tablesInScope[0].catalog.canonicalTableName,
    resolvedTables: tablesInScope.map((t) => ({
      tableName: t.catalog.canonicalTableName,
      alias: t.parsedRef.alias,
    })),
    resolvedProjections,
    resolvedNonProjectionReferences,
  };
}
