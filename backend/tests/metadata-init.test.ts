import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

test('Batch 2 Fresh Metadata DB Init: creates all 30 tables, indexes, triggers, seeds, and is idempotent across repeated runs', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'masklens-meta-fresh-'));
  const tempDbPath = path.join(tempDir, 'fresh_metadata.db');
  const prevEnv = process.env.METADATA_DB_PATH;
  process.env.METADATA_DB_PATH = tempDbPath;

  const { closeDatabases, getMetadataDatabase } = await import('../src/config/database');
  const { initializeMetadataDatabase } = await import('../src/config/metadata');
  const { verifyAuditChain } = await import('../src/modules/audit/audit.service');
  const domainErrors = await import('../src/utils/domain-errors');
  const scannerSvc = await import('../src/services/schema-scanner.service');
  const authSvc = await import('../src/modules/auth/auth.service');

  try {
    // 1. Fresh empty DB initialization + repeated runs (3x)
    initializeMetadataDatabase();
    initializeMetadataDatabase();
    initializeMetadataDatabase();

    const db = getMetadataDatabase();
    assert.equal(db.readonly, false);
    assert.deepEqual(db.pragma('foreign_key_check'), []);
    assert.deepEqual(db.pragma('integrity_check'), [{ integrity_check: 'ok' }]);

    const tables = (
      db
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
        )
        .all() as Array<{ name: string }>
    ).map((r) => r.name);

    const expectedTables = [
      'access_request_decisions',
      'access_requests',
      'audit_chain_head',
      'audit_events',
      'auth_login_attempts',
      'auth_refresh_tokens',
      'auth_users',
      'classification_history',
      'classification_rules',
      'classification_runs',
      'column_classifications',
      'masking_policies',
      'masking_strategies',
      'pii_detection_results',
      'pii_detection_runs',
      'policy_audit_events',
      'policy_versions',
      'rbac_audit_events',
      'rbac_permissions',
      'rbac_role_permissions',
      'rbac_roles',
      'rbac_user_roles',
      'schema_columns',
      'schema_foreign_keys',
      'schema_indexes',
      'schema_scans',
      'schema_tables',
      'sentinel_defense_drafts',
      'system_metadata',
      'temporary_access_grants',
    ];
    assert.deepEqual(tables, expectedTables);

    // 2. Append-only audit triggers and connection-scoped migration indexes exist
    const triggers = (
      db
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_schema WHERE type='trigger' ORDER BY name"
        )
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
    assert.deepEqual(triggers, ['trg_audit_events_no_delete', 'trg_audit_events_no_update']);

    const indexNames = (
      db
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_schema WHERE type='index' AND name NOT LIKE 'sqlite_%' ORDER BY name"
        )
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
    for (const reqIdx of [
      'idx_schema_scans_status_id',
      'idx_schema_scans_conn_status',
      'idx_col_cls_conn_schema',
      'idx_pii_runs_conn',
      'idx_cls_runs_conn',
      'idx_unique_active_policy_role_col',
      'idx_unique_pending_access_req',
      'idx_unique_active_temp_grant',
    ]) {
      assert.ok(indexNames.includes(reqIdx), `Missing expected index: ${reqIdx}`);
    }

    // 3. Seed counts remain exact (no duplicate seeds after 3x init)
    assert.equal(
      (
        db.prepare<[], { c: number }>('SELECT COUNT(*) AS c FROM classification_rules').get() as {
          c: number;
        }
      ).c,
      12
    );
    assert.equal(
      (db.prepare<[], { c: number }>('SELECT COUNT(*) AS c FROM rbac_roles').get() as { c: number })
        .c,
      6
    );
    assert.equal(
      (
        db.prepare<[], { c: number }>('SELECT COUNT(*) AS c FROM rbac_permissions').get() as {
          c: number;
        }
      ).c,
      10
    );
    assert.equal(
      (
        db.prepare<[], { c: number }>('SELECT COUNT(*) AS c FROM rbac_role_permissions').get() as {
          c: number;
        }
      ).c,
      26
    );
    assert.equal(
      (
        db.prepare<[], { c: number }>('SELECT COUNT(*) AS c FROM masking_strategies').get() as {
          c: number;
        }
      ).c,
      6
    );
    assert.equal(
      (
        db.prepare<[], { c: number }>('SELECT COUNT(*) AS c FROM audit_chain_head').get() as {
          c: number;
        }
      ).c,
      1
    );

    const auditResult = verifyAuditChain(db);
    assert.equal(auditResult.status, 'EMPTY');

    // 4. Verify Batch 1 domain error re-exports remain intact alongside metadata imports
    assert.equal(scannerSvc.InvalidInputError, domainErrors.InvalidInputError);
    assert.equal(scannerSvc.ResourceNotFoundError, domainErrors.ResourceNotFoundError);
    assert.equal(scannerSvc.ScanConflictError, domainErrors.ScanConflictError);
    assert.equal(authSvc.UnauthorizedError, domainErrors.UnauthorizedError);
    assert.equal(authSvc.ForbiddenError, domainErrors.ForbiddenError);
    assert.equal(authSvc.TooManyRequestsError, domainErrors.TooManyRequestsError);
  } finally {
    closeDatabases();
    if (prevEnv === undefined) {
      delete process.env.METADATA_DB_PATH;
    } else {
      process.env.METADATA_DB_PATH = prevEnv;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Batch 2 Incremental Migration Guards: safely upgrades legacy schema without duplicate ALTER errors', async () => {
  const { ensureColumnExists, migrateConnectionScopedMetadataColumns } =
    await import('../src/config/metadata-migrations');
  const { applyMetadataSchemaDdl } = await import('../src/config/metadata-schema');

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'masklens-meta-mig-'));
  const legacyDbPath = path.join(tempDir, 'legacy.db');
  const db = new Database(legacyDbPath);

  try {
    // Simulate pre-migration Stage 3-5 schema without connection_id/database_type/schema_name/schema_fingerprint
    db.exec(`
      CREATE TABLE schema_scans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        database_name TEXT NOT NULL,
        database_path_identifier TEXT NOT NULL,
        schema_version INTEGER NOT NULL,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL
      );
      CREATE TABLE pii_detection_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        schema_scan_id INTEGER NOT NULL,
        status TEXT NOT NULL,
        sample_limit INTEGER NOT NULL,
        started_at TEXT NOT NULL
      );
      CREATE TABLE classification_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        schema_scan_id INTEGER NOT NULL,
        detection_run_id INTEGER NOT NULL,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        completed_at TEXT NOT NULL
      );
    `);

    applyMetadataSchemaDdl(db);
    migrateConnectionScopedMetadataColumns(db);
    // Repeated guard execution must not throw duplicate column name errors
    migrateConnectionScopedMetadataColumns(db);
    ensureColumnExists(
      db,
      'schema_scans',
      'connection_id',
      `ALTER TABLE schema_scans ADD COLUMN connection_id TEXT NOT NULL DEFAULT 'saffron_bank'`
    );

    const scanCols = (db.pragma('table_info(schema_scans)') as Array<{ name: string }>).map(
      (c) => c.name
    );
    assert.ok(scanCols.includes('connection_id'));
    assert.ok(scanCols.includes('database_type'));
    assert.ok(scanCols.includes('schema_name'));
    assert.ok(scanCols.includes('schema_fingerprint'));
    assert.deepEqual(db.pragma('foreign_key_check'), []);
  } finally {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Batch 2 Existing Metadata DB Preservation: repeated init on safe SQLite backup copy preserves users, roles, permissions, strategies, policies & audit chain', async () => {
  const sourceMetadataPath = path.resolve(__dirname, '../data/masklens_metadata.db');
  if (!fs.existsSync(sourceMetadataPath)) {
    return;
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'masklens-meta-copy-'));
  const backupCopyPath = path.join(tempDir, 'metadata_backup_copy.db');
  const srcDb = new Database(sourceMetadataPath, { readonly: true });

  try {
    await srcDb.backup(backupCopyPath);
  } finally {
    srcDb.close();
  }

  const readCounts = (dbPath: string): Record<string, number> => {
    const db = new Database(dbPath, { readonly: true });
    try {
      const counts: Record<string, number> = {};
      for (const tbl of [
        'auth_users',
        'rbac_roles',
        'rbac_permissions',
        'rbac_user_roles',
        'rbac_role_permissions',
        'masking_strategies',
        'masking_policies',
        'classification_rules',
        'column_classifications',
        'audit_events',
        'audit_chain_head',
      ]) {
        counts[tbl] = (
          db.prepare<[], { c: number }>(`SELECT COUNT(*) AS c FROM "${tbl}"`).get() as { c: number }
        ).c;
      }
      return counts;
    } finally {
      db.close();
    }
  };

  const beforeCounts = readCounts(backupCopyPath);

  const backendRoot = path.resolve(__dirname, '..');
  const tsxBin = path.join(
    backendRoot,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'tsx.cmd' : 'tsx'
  );

  try {
    const scriptPath = path.join(tempDir, 'verify_existing_init.ts');
    const script = [
      `import { initializeMetadataDatabase } from ${JSON.stringify(path.join(backendRoot, 'src/config/metadata'))};`,
      `import { verifyAuditChain } from ${JSON.stringify(path.join(backendRoot, 'src/modules/audit/audit.service'))};`,
      `import { closeDatabases } from ${JSON.stringify(path.join(backendRoot, 'src/config/database'))};`,
      'initializeMetadataDatabase();',
      'initializeMetadataDatabase();',
      'const res = verifyAuditChain();',
      "if (res.status !== 'VALID' && res.status !== 'EMPTY') throw new Error('Invalid audit chain: ' + res.status);",
      'closeDatabases();',
    ].join('\n');
    fs.writeFileSync(scriptPath, script, 'utf8');

    execFileSync(tsxBin, [scriptPath], {
      cwd: backendRoot,
      env: { ...process.env, METADATA_DB_PATH: backupCopyPath },
      shell: process.platform === 'win32',
      stdio: 'pipe',
    });

    const afterCounts = readCounts(backupCopyPath);
    assert.deepEqual(afterCounts, beforeCounts);

    const checkDb = new Database(backupCopyPath, { readonly: true });
    try {
      assert.deepEqual(checkDb.pragma('integrity_check'), [{ integrity_check: 'ok' }]);
      assert.deepEqual(checkDb.pragma('foreign_key_check'), []);
    } finally {
      checkDb.close();
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
