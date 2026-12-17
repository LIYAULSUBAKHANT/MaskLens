import {
  listSafeAdapterSummaries,
  resolveAllowlistedAdapter,
} from './database-adapter.registry';
import {
  DatabaseCapabilities,
  DatabaseHealth,
  NormalizedColumn,
  NormalizedForeignKey,
  NormalizedIndex,
  NormalizedSchema,
  NormalizedTable,
  SafeAdapterSummary,
} from './database-adapter.types';

export function listConfiguredAdapters(): SafeAdapterSummary[] {
  return listSafeAdapterSummaries();
}

export function getAdapterCapabilities(connectionId?: string): DatabaseCapabilities {
  const adapter = resolveAllowlistedAdapter(connectionId);
  return adapter.getCapabilities();
}

export async function checkAdapterHealth(connectionId?: string): Promise<DatabaseHealth> {
  const adapter = resolveAllowlistedAdapter(connectionId);
  return adapter.healthCheck();
}

export async function checkAllAdaptersHealth(): Promise<DatabaseHealth[]> {
  const summaries = listSafeAdapterSummaries();
  const results: DatabaseHealth[] = [];
  for (const item of summaries) {
    const adapter = resolveAllowlistedAdapter(item.connectionId);
    results.push(await adapter.healthCheck());
  }
  return results;
}

export async function discoverNormalizedSchema(
  connectionId?: string,
  schemaName?: string
): Promise<{
  connectionId: string;
  schemas: NormalizedSchema[];
  tables: NormalizedTable[];
  columnsByTable: Record<string, NormalizedColumn[]>;
  foreignKeys: NormalizedForeignKey[];
  indexes: NormalizedIndex[];
}> {
  const adapter = resolveAllowlistedAdapter(connectionId);
  const targetSchema = schemaName?.trim() || adapter.getDefaultSchema();
  const [schemas, tables, foreignKeys, indexes] = await Promise.all([
    adapter.discoverSchemas(),
    adapter.discoverTables(targetSchema),
    adapter.discoverForeignKeys(targetSchema),
    adapter.discoverIndexes(targetSchema),
  ]);

  const columnsByTable: Record<string, NormalizedColumn[]> = {};
  for (const tbl of tables) {
    columnsByTable[tbl.tableName] = await adapter.discoverColumns(tbl.tableName, tbl.schemaName);
  }

  return {
    connectionId: adapter.getConnectionId(),
    schemas,
    tables,
    columnsByTable,
    foreignKeys,
    indexes,
  };
}
