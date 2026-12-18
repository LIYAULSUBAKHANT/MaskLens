import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('Batch 1 Domain Errors Parity: canonical instances extend AppError with exact status codes', async () => {
  const { AppError } = await import('../src/utils/app-error');
  const domainErrors = await import('../src/utils/domain-errors');

  const invalid = new domainErrors.InvalidInputError('bad');
  assert.ok(invalid instanceof AppError);
  assert.equal(invalid.statusCode, 400);
  assert.equal(invalid.name, 'InvalidInputError');

  const notFound = new domainErrors.ResourceNotFoundError('missing');
  assert.ok(notFound instanceof AppError);
  assert.equal(notFound.statusCode, 404);

  const conflict = new domainErrors.ScanConflictError('busy');
  assert.ok(conflict instanceof AppError);
  assert.equal(conflict.statusCode, 409);

  const unauth = new domainErrors.UnauthorizedError('auth');
  assert.ok(unauth instanceof AppError);
  assert.equal(unauth.statusCode, 401);

  const forbidden = new domainErrors.ForbiddenError('deny');
  assert.ok(forbidden instanceof AppError);
  assert.equal(forbidden.statusCode, 403);

  const limited = new domainErrors.TooManyRequestsError('rate');
  assert.ok(limited instanceof AppError);
  assert.equal(limited.statusCode, 429);
});

test('Batch 1 Schema Scanner Parity: re-exports, legacy runSchemaScan, and connection-scoped saffron_bank scan match identically', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'masklens-batch1-parity-'));
  const tempMetaDb = path.join(tempDir, 'metadata.db');
  const prevMetaEnv = process.env.METADATA_DB_PATH;
  process.env.METADATA_DB_PATH = tempMetaDb;

  const domainErrors = await import('../src/utils/domain-errors');
  const authSvc = await import('../src/modules/auth/auth.service');
  const { closeDatabases, getBankDatabase } = await import('../src/config/database');
  const { initializeMetadataDatabase } = await import('../src/config/metadata');
  const { initializeAdapterRegistry, closeAllRegisteredAdapters } =
    await import('../src/modules/database-adapters/database-adapter.registry');
  const { SqliteDatabaseAdapter } =
    await import('../src/modules/database-adapters/adapters/sqlite/sqlite.adapter');
  const { inspectSqliteReadOnlySchema } = await import('../src/services/schema-sqlite-inspector');
  const { computeSchemaFingerprint, validateDiscoveredSchema } =
    await import('../src/services/schema-validation.utils');
  const scanner = await import('../src/services/schema-scanner.service');

  try {
    // 1. Re-export identity parity
    assert.equal(scanner.InvalidInputError, domainErrors.InvalidInputError);
    assert.equal(scanner.ResourceNotFoundError, domainErrors.ResourceNotFoundError);
    assert.equal(scanner.ScanConflictError, domainErrors.ScanConflictError);
    assert.equal(authSvc.UnauthorizedError, domainErrors.UnauthorizedError);
    assert.equal(authSvc.ForbiddenError, domainErrors.ForbiddenError);
    assert.equal(authSvc.TooManyRequestsError, domainErrors.TooManyRequestsError);

    initializeMetadataDatabase();
    initializeAdapterRegistry();

    const bankDb = getBankDatabase();
    assert.equal(bankDb.readonly, true);

    // 2. Direct SQLite inspector vs SqliteDatabaseAdapter structural parity
    const inspected = inspectSqliteReadOnlySchema(bankDb);
    validateDiscoveredSchema(inspected.discoveredTables, inspected.discoveredForeignKeys);
    const inspectedFingerprint = computeSchemaFingerprint(
      inspected.discoveredTables,
      inspected.discoveredForeignKeys
    );

    const adapter = new SqliteDatabaseAdapter(
      {
        connectionId: 'saffron_bank_parity_check',
        displayName: 'Parity SQLite',
        type: 'sqlite',
        filePath: path.resolve(__dirname, '../../dataset/saffron_bank.db'),
        readOnly: true,
      },
      true
    );
    await adapter.connect();
    const adapterTables = await adapter.discoverTables('main');
    const adapterFks = await adapter.discoverForeignKeys('main');
    await adapter.disconnect();

    assert.equal(inspected.discoveredTables.length, adapterTables.length);
    assert.equal(
      new Set(inspected.discoveredForeignKeys.map((fk) => `${fk.sourceTable}::${fk.foreignKeyId}`))
        .size,
      adapterFks.length
    );

    // 3. Legacy runSchemaScan() vs runSchemaScanForConnection('saffron_bank') parity
    const legacyScan = scanner.runSchemaScan();
    const connScan = await scanner.runSchemaScanForConnection('saffron_bank');

    assert.equal(legacyScan.connectionId, 'saffron_bank');
    assert.equal(connScan.connectionId, 'saffron_bank');
    assert.equal(legacyScan.tables, connScan.tables);
    assert.equal(legacyScan.views, connScan.views);
    assert.equal(legacyScan.columns, connScan.columns);
    assert.equal(legacyScan.foreignKeys, connScan.foreignKeys);
    assert.equal(legacyScan.indexes, connScan.indexes);
    assert.equal(legacyScan.schemaFingerprint, inspectedFingerprint);
    assert.equal(connScan.schemaFingerprint, inspectedFingerprint);
    assert.ok(connScan.diff);
    assert.equal(connScan.diff?.newTables.length, 0);
    assert.equal(connScan.diff?.removedTables.length, 0);
    assert.equal(connScan.diff?.newColumns.length, 0);
    assert.equal(connScan.diff?.removedColumns.length, 0);
    assert.equal(connScan.diff?.changedColumnTypes.length, 0);

    // 4. Preserved read APIs work identically for latest scan
    const latest = scanner.getLatestSchemaScan('saffron_bank');
    assert.equal(latest.id, connScan.id);

    const tablesResult = scanner.getDiscoveredTables('saffron_bank');
    assert.equal(tablesResult.tables.length, legacyScan.tables + legacyScan.views);

    const colsResult = scanner.getDiscoveredTableColumns('customers', 'saffron_bank');
    assert.ok(colsResult.columns.some((c) => c.columnName === 'cust_nm'));

    const relResult = scanner.getDiscoveredRelationships('saffron_bank');
    assert.equal(relResult.relationships.length, legacyScan.foreignKeys);

    const idxResult = scanner.getDiscoveredIndexes('saffron_bank');
    assert.equal(idxResult.indexes.length, legacyScan.indexes);
  } finally {
    await closeAllRegisteredAdapters().catch(() => undefined);
    closeDatabases();
    if (prevMetaEnv === undefined) {
      delete process.env.METADATA_DB_PATH;
    } else {
      process.env.METADATA_DB_PATH = prevMetaEnv;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
