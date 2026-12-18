import {
  DatabaseType,
  NormalizedCanonicalDataType,
  NormalizedColumn,
  NormalizedForeignKey,
  NormalizedIndex,
  NormalizedSchema,
  NormalizedTable,
} from '../database-adapter.types';

const POSTGRES_SYSTEM_SCHEMAS = new Set([
  'pg_catalog',
  'information_schema',
  'pg_toast',
]);

const MYSQL_SYSTEM_SCHEMAS = new Set([
  'mysql',
  'information_schema',
  'performance_schema',
  'sys',
]);

export function isSystemSchema(databaseType: DatabaseType, schemaName: string): boolean {
  const lower = schemaName.trim().toLowerCase();
  if (databaseType === 'sqlite') {
    return lower === 'temp' || lower.startsWith('sqlite_');
  }
  if (databaseType === 'postgres') {
    return POSTGRES_SYSTEM_SCHEMAS.has(lower) || lower.startsWith('pg_temp_') || lower.startsWith('pg_toast_temp_');
  }
  return MYSQL_SYSTEM_SCHEMAS.has(lower);
}

/**
 * Maps engine-native declared SQL types to a consistent canonical MaskLens type
 * without discarding original engine type declarations (`nativeDataType`).
 */
export function normalizeColumnDataType(
  nativeTypeRaw: string | null | undefined,
  databaseType: DatabaseType
): NormalizedCanonicalDataType {
  const raw = (nativeTypeRaw ?? '').trim().toUpperCase();
  if (!raw) {
    return 'UNKNOWN';
  }

  // Strip length/precision modifiers such as VARCHAR(255) or DECIMAL(12,2)
  const openParenIdx = raw.indexOf('(');
  const base = (openParenIdx >= 0 && raw.endsWith(')') ? raw.slice(0, openParenIdx) : raw).trim();

  if (base === 'UUID') {
    return 'UUID';
  }
  if (base === 'JSON' || base === 'JSONB') {
    return 'JSON';
  }
  if (base === 'BOOLEAN' || base === 'BOOL' || (databaseType === 'mysql' && raw === 'TINYINT(1)')) {
    return 'BOOLEAN';
  }
  if (
    base.includes('INT') ||
    base === 'SMALLSERIAL' ||
    base === 'SERIAL' ||
    base === 'BIGSERIAL'
  ) {
    return 'INTEGER';
  }
  if (
    base.includes('DECIMAL') ||
    base.includes('NUMERIC') ||
    base.includes('FLOAT') ||
    base.includes('DOUBLE') ||
    base.includes('REAL') ||
    base === 'MONEY'
  ) {
    return 'DECIMAL';
  }
  if (base === 'DATE') {
    return 'DATE';
  }
  if (base.includes('TIMESTAMP') || base.includes('DATETIME') || base === 'TIME') {
    return 'DATETIME';
  }
  if (
    base.includes('CHAR') ||
    base.includes('TEXT') ||
    base === 'CLOB' ||
    base === 'ENUM' ||
    base === 'SET' ||
    base === 'CITEXT'
  ) {
    return 'STRING';
  }
  if (base.includes('BLOB') || base.includes('BINARY') || base === 'BYTEA') {
    return 'BINARY';
  }

  return 'UNKNOWN';
}

export function normalizeSchemaRecord(input: {
  connectionId: string;
  databaseType: DatabaseType;
  schemaName: string;
  defaultSchema: string;
}): NormalizedSchema {
  return {
    connectionId: input.connectionId,
    databaseType: input.databaseType,
    schemaName: input.schemaName,
    isSystemSchema: isSystemSchema(input.databaseType, input.schemaName),
    isDefault: input.schemaName.toLowerCase() === input.defaultSchema.toLowerCase(),
  };
}

export function normalizeTableRecord(input: {
  connectionId: string;
  databaseType: DatabaseType;
  schemaName: string;
  tableName: string;
  objectType: 'TABLE' | 'VIEW';
  nativeMeta?: {
    isVirtual?: boolean;
    isWithoutRowId?: boolean;
    isStrict?: boolean;
    engine?: string | null;
  };
}): NormalizedTable {
  return {
    connectionId: input.connectionId,
    databaseType: input.databaseType,
    schemaName: input.schemaName,
    tableName: input.tableName,
    objectType: input.objectType,
    nativeMeta: input.nativeMeta ?? {},
  };
}

export function normalizeColumnRecord(input: {
  connectionId: string;
  databaseType: DatabaseType;
  schemaName: string;
  tableName: string;
  columnName: string;
  ordinalPosition: number;
  nativeDataType: string | null | undefined;
  isNullable: boolean;
  defaultExpression: string | null;
  primaryKeyPosition: number;
  isHiddenOrGenerated?: boolean;
}): NormalizedColumn {
  const nativeDataType = (input.nativeDataType ?? '').trim() || 'UNSPECIFIED';
  return {
    connectionId: input.connectionId,
    databaseType: input.databaseType,
    schemaName: input.schemaName,
    tableName: input.tableName,
    columnName: input.columnName,
    ordinalPosition: input.ordinalPosition,
    nativeDataType,
    normalizedDataType: normalizeColumnDataType(input.nativeDataType, input.databaseType),
    isNullable: input.isNullable,
    defaultExpression: input.defaultExpression,
    isPrimaryKey: input.primaryKeyPosition > 0,
    primaryKeyPosition: input.primaryKeyPosition,
    isHiddenOrGenerated: Boolean(input.isHiddenOrGenerated),
  };
}

export function normalizeForeignKeyRecord(input: NormalizedForeignKey): NormalizedForeignKey {
  return {
    ...input,
    sourceColumns: [...input.sourceColumns],
    referencedColumns: [...input.referencedColumns],
  };
}

export function normalizeIndexRecord(input: NormalizedIndex): NormalizedIndex {
  return {
    ...input,
    columns: input.columns.map((c) => ({ ...c })),
  };
}

export function validateIdentifierSafe(identifier: string, label: string): string {
  const trimmed = identifier.trim();
  if (!trimmed || trimmed.includes('\0') || trimmed.length > 128) {
    throw new Error(`Invalid ${label} identifier.`);
  }
  return trimmed;
}
