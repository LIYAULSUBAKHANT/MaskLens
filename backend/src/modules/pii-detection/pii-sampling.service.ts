import { getBankDatabase } from '../../config/database';
import { resolveAllowlistedAdapter } from '../database-adapters/database-adapter.registry';
import { validateIdentifierSafe } from '../database-adapters/schema/schema-normalizer.service';
import { SamplingStats } from './pii-detection.types';

export const DEFAULT_SAMPLE_LIMIT = 100;
export const MAX_SAMPLE_LIMIT = 500;
export const MIN_SAMPLE_LIMIT = 1;

function quoteSqliteIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

function quoteDialectIdentifier(identifier: string, quoteChar: '"' | '`'): string {
  const safe = validateIdentifierSafe(identifier, 'column/table identifier');
  if (quoteChar === '`') {
    return `\`${safe.replace(/`/g, '``')}\``;
  }
  return `"${safe.replace(/"/g, '""')}"`;
}

function assertValidSampleLimit(sampleLimit: number): void {
  if (
    !Number.isInteger(sampleLimit) ||
    sampleLimit < MIN_SAMPLE_LIMIT ||
    sampleLimit > MAX_SAMPLE_LIMIT
  ) {
    throw new Error(
      `Invalid sampleLimit (${sampleLimit}). Must be an integer between ${MIN_SAMPLE_LIMIT} and ${MAX_SAMPLE_LIMIT}.`
    );
  }
}

function sanitizeSampledRows(rows: readonly Record<string, unknown>[]): string[] {
  const values: string[] = [];
  for (const row of rows) {
    const rawVal = row.sample_val;
    if (rawVal === null || rawVal === undefined) {
      continue;
    }
    const asText = String(rawVal).trim();
    if (asText.length === 0) {
      continue;
    }
    values.push(asText.length > 512 ? asText.slice(0, 512) : asText);
  }
  return values;
}

/**
 * Adapter-driven async bounded sampling across SQLite, PostgreSQL, or MySQL.
 * Raw values remain strictly in local memory for the duration of `onSampleBatch`.
 */
export async function inspectColumnSampleForConnection(
  connectionId: string,
  schemaName: string,
  tableName: string,
  columnName: string,
  sampleLimit: number,
  onSampleBatch: (values: readonly string[], stats: SamplingStats) => void
): Promise<SamplingStats> {
  assertValidSampleLimit(sampleLimit);
  const adapter = resolveAllowlistedAdapter(connectionId);
  const capabilities = adapter.getCapabilities();
  const dbType = adapter.getType();
  const innerScanCap = Math.trunc(Math.min(sampleLimit * 3, MAX_SAMPLE_LIMIT * 3));
  const boundedSampleLimit = Math.trunc(sampleLimit);

  const q = capabilities.quotedIdentifierChar;
  const quotedTable = quoteDialectIdentifier(tableName, q);
  const quotedCol = quoteDialectIdentifier(columnName, q);
  const qualifiedTable =
    dbType === 'sqlite'
      ? quotedTable
      : `${quoteDialectIdentifier(schemaName || adapter.getDefaultSchema(), q)}.${quotedTable}`;
  const castType = dbType === 'mysql' ? 'CHAR' : 'TEXT';

  const canonicalSql =
    `SELECT DISTINCT sub.val AS sample_val ` +
    `FROM (` +
    `SELECT ${quotedCol} AS val FROM ${qualifiedTable} ` +
    `WHERE ${quotedCol} IS NOT NULL AND TRIM(CAST(${quotedCol} AS ${castType})) <> '' ` +
    `LIMIT ${innerScanCap}` +
    `) sub ` +
    `LIMIT ${boundedSampleLimit}`;

  const result = await adapter.executeReadOnlySelect({
    canonicalSql,
    parameters: [],
    rowLimitApplied: boundedSampleLimit,
    enforceTruncationProbe: false,
  });

  const values = sanitizeSampledRows(result.rawRows);
  const stats: SamplingStats = {
    tableName,
    columnName,
    sampleLimit,
    sampleCount: values.length,
    rawNonEmptyRowsExamined: innerScanCap,
    truncatedByLimit: values.length >= sampleLimit,
  };

  try {
    onSampleBatch(values, stats);
  } finally {
    values.length = 0;
  }

  return stats;
}

/**
 * Safely samples bounded distinct non-null, non-empty values from a single verified column
 * using the read-only bank database connection.
 */
export function inspectColumnSample(
  tableName: string,
  columnName: string,
  sampleLimit: number,
  onSampleBatch: (values: readonly string[], stats: SamplingStats) => void
): SamplingStats {
  assertValidSampleLimit(sampleLimit);

  const bankDb = getBankDatabase();
  if (!bankDb.open || !bankDb.readonly) {
    throw new Error('Safety violation: bank database connection must be open and strictly read-only.');
  }

  const quotedTable = quoteSqliteIdentifier(tableName);
  const quotedCol = quoteSqliteIdentifier(columnName);
  const innerScanCap = Math.min(sampleLimit * 3, MAX_SAMPLE_LIMIT * 3);

  const stmt = bankDb.prepare<[number, number], { sample_val: unknown }>(
    `SELECT DISTINCT val AS sample_val
     FROM (
       SELECT ${quotedCol} AS val
       FROM ${quotedTable}
       WHERE ${quotedCol} IS NOT NULL
         AND TRIM(CAST(${quotedCol} AS TEXT)) <> ''
       LIMIT ?
     )
     LIMIT ?`
  );

  const rows = stmt.all(innerScanCap, sampleLimit);
  const values = sanitizeSampledRows(rows);

  const stats: SamplingStats = {
    tableName,
    columnName,
    sampleLimit,
    sampleCount: values.length,
    rawNonEmptyRowsExamined: innerScanCap,
    truncatedByLimit: values.length >= sampleLimit,
  };

  try {
    onSampleBatch(values, stats);
  } finally {
    values.length = 0;
  }

  return stats;
}
