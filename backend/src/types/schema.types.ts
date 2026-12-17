export type SchemaObjectType = 'table' | 'view';

export type ScanStatus = 'RUNNING' | 'COMPLETED' | 'FAILED';

export interface DiscoveredColumn {
  columnName: string;
  ordinalPosition: number;
  declaredType: string;
  isNotNull: boolean;
  defaultExpression: string | null;
  primaryKeyPosition: number;
  hiddenStatus: number;
}

export interface DiscoveredPrimaryKey {
  tableName: string;
  columns: Array<{
    columnName: string;
    primaryKeyPosition: number;
  }>;
}

export interface DiscoveredForeignKey {
  sourceTable: string;
  sourceColumn: string;
  referencedTable: string;
  referencedColumn: string | null;
  foreignKeyId: number;
  sequenceNumber: number;
  onUpdate: string;
  onDelete: string;
  matchType: string;
  isResolved: boolean;
}

export interface DiscoveredIndexColumn {
  sequenceNumber: number;
  columnId: number;
  columnName: string | null;
  descending: boolean;
  collation: string;
}

export interface DiscoveredIndex {
  tableName: string;
  indexName: string;
  isUnique: boolean;
  isPartial: boolean;
  origin: string;
  indexedColumns: DiscoveredIndexColumn[];
}

export interface DiscoveredTable {
  tableName: string;
  objectType: SchemaObjectType;
  isVirtual: boolean;
  isWithoutRowid: boolean;
  isStrict: boolean;
  columns: DiscoveredColumn[];
  indexes: DiscoveredIndex[];
}

export interface SchemaDiffSummary {
  previousScanId: number;
  newTables: string[];
  removedTables: string[];
  newColumns: Array<{ tableName: string; columnName: string }>;
  removedColumns: Array<{ tableName: string; columnName: string }>;
  changedColumnTypes: Array<{
    tableName: string;
    columnName: string;
    previousType: string;
    currentType: string;
  }>;
}

export interface SchemaScanSummary {
  id: number;
  connectionId?: string;
  databaseType?: string;
  schemaName?: string;
  schemaFingerprint?: string;
  databaseName: string;
  databasePathIdentifier: string;
  schemaVersion: number;
  status: ScanStatus;
  tables: number;
  views: number;
  columns: number;
  foreignKeys: number;
  indexes: number;
  startedAt: string;
  completedAt: string | null;
  diff?: SchemaDiffSummary | null;
}

export interface SchemaTableSummary {
  tableName: string;
  objectType: SchemaObjectType;
  isVirtual: boolean;
  isWithoutRowid: boolean;
  isStrict: boolean;
  columnCount: number;
  primaryKeyColumns: string[];
}

export interface SchemaColumnDetail {
  columnName: string;
  declaredType: string;
  position: number;
  isNotNull: boolean;
  defaultExpression: string | null;
  primaryKeyPosition: number;
  hiddenStatus: number;
}

export interface SchemaRelationshipDetail {
  foreignKeyId: number;
  sourceTable: string;
  referencedTable: string;
  onUpdate: string;
  onDelete: string;
  matchType: string;
  isComposite: boolean;
  isResolved: boolean;
  columns: Array<{
    sequenceNumber: number;
    sourceColumn: string;
    referencedColumn: string | null;
    isResolved: boolean;
  }>;
}

export interface SchemaIndexDetail {
  tableName: string;
  indexName: string;
  isUnique: boolean;
  isPartial: boolean;
  origin: string;
  indexedColumns: DiscoveredIndexColumn[];
}
