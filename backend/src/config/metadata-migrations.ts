import type Database from 'better-sqlite3';

export type MigratableMetadataTable = 'schema_scans' | 'pii_detection_runs' | 'classification_runs';

/**
 * Checks PRAGMA table_info before executing ALTER TABLE so repeated initialization
 * never runs duplicate ADD COLUMN statements on existing databases.
 */
export function ensureColumnExists(
  metadataDb: Database.Database,
  tableName: MigratableMetadataTable,
  columnName: string,
  alterSql: string
): void {
  const cols = metadataDb.prepare<[], { name: string }>(`PRAGMA table_info(${tableName})`).all();
  if (!cols.some((c) => c.name.toLowerCase() === columnName.toLowerCase())) {
    metadataDb.exec(alterSql);
  }
}

/**
 * Applies incremental connection-scoping columns and indexes to pre-existing metadata
 * databases before default catalog seeding executes.
 */
export function migrateConnectionScopedMetadataColumns(metadataDb: Database.Database): void {
  ensureColumnExists(
    metadataDb,
    'schema_scans',
    'connection_id',
    `ALTER TABLE schema_scans ADD COLUMN connection_id TEXT NOT NULL DEFAULT 'saffron_bank'`
  );
  ensureColumnExists(
    metadataDb,
    'schema_scans',
    'database_type',
    `ALTER TABLE schema_scans ADD COLUMN database_type TEXT NOT NULL DEFAULT 'sqlite'`
  );
  ensureColumnExists(
    metadataDb,
    'schema_scans',
    'schema_name',
    `ALTER TABLE schema_scans ADD COLUMN schema_name TEXT NOT NULL DEFAULT 'main'`
  );
  ensureColumnExists(
    metadataDb,
    'schema_scans',
    'schema_fingerprint',
    `ALTER TABLE schema_scans ADD COLUMN schema_fingerprint TEXT NOT NULL DEFAULT ''`
  );

  ensureColumnExists(
    metadataDb,
    'pii_detection_runs',
    'connection_id',
    `ALTER TABLE pii_detection_runs ADD COLUMN connection_id TEXT NOT NULL DEFAULT 'saffron_bank'`
  );
  ensureColumnExists(
    metadataDb,
    'pii_detection_runs',
    'schema_name',
    `ALTER TABLE pii_detection_runs ADD COLUMN schema_name TEXT NOT NULL DEFAULT 'main'`
  );

  ensureColumnExists(
    metadataDb,
    'classification_runs',
    'connection_id',
    `ALTER TABLE classification_runs ADD COLUMN connection_id TEXT NOT NULL DEFAULT 'saffron_bank'`
  );
  ensureColumnExists(
    metadataDb,
    'classification_runs',
    'schema_name',
    `ALTER TABLE classification_runs ADD COLUMN schema_name TEXT NOT NULL DEFAULT 'main'`
  );

  metadataDb.exec(`
    CREATE INDEX IF NOT EXISTS idx_schema_scans_conn_status
      ON schema_scans (connection_id, schema_name, status, id DESC);

    CREATE INDEX IF NOT EXISTS idx_col_cls_conn_schema
      ON column_classifications (connection_id, schema_name, table_name, column_name);

    CREATE INDEX IF NOT EXISTS idx_pii_runs_conn
      ON pii_detection_runs (connection_id, schema_name, id DESC);

    CREATE INDEX IF NOT EXISTS idx_cls_runs_conn
      ON classification_runs (connection_id, schema_name, id DESC);
  `);
}
