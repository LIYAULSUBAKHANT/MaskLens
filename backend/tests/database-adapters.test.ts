import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { getBankDatabase, getMetadataDatabase } from '../src/config/database';
import { initializeMetadataDatabase } from '../src/config/metadata';
import { provisionUser } from '../src/modules/auth/auth.service';
import { MysqlDatabaseAdapter } from '../src/modules/database-adapters/adapters/mysql/mysql.adapter';
import { PostgresDatabaseAdapter } from '../src/modules/database-adapters/adapters/postgres/postgres.adapter';
import { SqliteDatabaseAdapter } from '../src/modules/database-adapters/adapters/sqlite/sqlite.adapter';
import { createDatabaseAdapter } from '../src/modules/database-adapters/database-adapter.factory';
import { DatabaseAdapter } from '../src/modules/database-adapters/database-adapter.interface';
import {
  DEFAULT_BANK_CONNECTION_ID,
  registerServerSideAdapter,
  resolveAllowlistedAdapter,
  unregisterServerSideAdapter,
} from '../src/modules/database-adapters/database-adapter.registry';
import {
  DatabaseAdapterError,
  DatabaseConnectionConfig,
} from '../src/modules/database-adapters/database-adapter.types';
import {
  isSystemSchema,
  normalizeColumnDataType,
} from '../src/modules/database-adapters/schema/schema-normalizer.service';
import { QueryGatewayError } from '../src/modules/query-gateway/query-gateway.types';
import {
  validateBindParameters,
  validateParsedSelectAst,
} from '../src/modules/query-gateway/query-validator.service';
import { parseSqlToAst } from '../src/modules/query-gateway/sql-parser.service';

const BASE_URL = 'http://localhost:5000';
const SECRET_SENTINEL = 'S3cr3tPgMysqlTestPass!';

test('Stage 14 Contract, Schema Normalization, Config Validation, Dialect Parser & SSRF Guard Tests', async () => {
  // 1. Factory enforces strict READ_ONLY invariant
  assert.throws(
    () =>
      createDatabaseAdapter({
        connectionId: 'bad_rw',
        type: 'sqlite',
        filePath: '../dataset/saffron_bank.db',
        defaultSchema: 'main',
        readOnly: false as unknown as true,
        fileMustExist: true,
      }),
    (err: unknown) => err instanceof DatabaseAdapterError && err.code === 'ADAPTER_READ_ONLY_VIOLATION'
  );

  // 2. Config validation for PostgreSQL & MySQL rejects invalid ports, hosts, empty DB/user, bad pool
  const invalidPgConfigs: DatabaseConnectionConfig[] = [
    {
      connectionId: 'pg_bad_port',
      type: 'postgres',
      host: 'localhost',
      port: 0,
      database: 'bank',
      user: 'ro',
      password: SECRET_SENTINEL,
      defaultSchema: 'public',
      ssl: false,
      maxPoolSize: 5,
      connectionTimeoutMs: 2000,
      idleTimeoutMs: 5000,
      statementTimeoutMs: 5000,
      readOnly: true,
    },
    {
      connectionId: 'pg_empty_host',
      type: 'postgres',
      host: '',
      port: 5432,
      database: 'bank',
      user: 'ro',
      password: SECRET_SENTINEL,
      defaultSchema: 'public',
      ssl: false,
      maxPoolSize: 5,
      connectionTimeoutMs: 2000,
      idleTimeoutMs: 5000,
      statementTimeoutMs: 5000,
      readOnly: true,
    },
  ];
  for (const cfg of invalidPgConfigs) {
    assert.throws(
      () => createDatabaseAdapter(cfg),
      (err: unknown) =>
        err instanceof DatabaseAdapterError && err.code === 'ADAPTER_CONFIGURATION_INVALID'
    );
  }

  assert.throws(
    () =>
      createDatabaseAdapter({
        connectionId: 'my_bad_pool',
        type: 'mysql',
        host: 'localhost',
        port: 3306,
        database: 'bank',
        user: 'ro',
        password: SECRET_SENTINEL,
        defaultSchema: 'bank',
        ssl: false,
        maxPoolSize: 0,
        connectionTimeoutMs: 2000,
        readOnly: true,
      }),
    (err: unknown) =>
      err instanceof DatabaseAdapterError && err.code === 'ADAPTER_CONFIGURATION_INVALID'
  );

  // 3. Common interface satisfaction across SQLite, PostgreSQL, MySQL adapters
  const pgAdapter: DatabaseAdapter = createDatabaseAdapter({
    connectionId: 'pg_unit_stub',
    type: 'postgres',
    host: '127.0.0.1',
    port: 59999,
    database: 'masklens_unit',
    user: 'masklens_ro',
    password: SECRET_SENTINEL,
    defaultSchema: 'public',
    ssl: false,
    maxPoolSize: 2,
    connectionTimeoutMs: 500,
    idleTimeoutMs: 1000,
    statementTimeoutMs: 2000,
    readOnly: true,
  });
  const mysqlAdapter: DatabaseAdapter = createDatabaseAdapter({
    connectionId: 'mysql_unit_stub',
    type: 'mysql',
    host: '127.0.0.1',
    port: 59998,
    database: 'masklens_unit',
    user: 'masklens_ro',
    password: SECRET_SENTINEL,
    defaultSchema: 'masklens_unit',
    ssl: false,
    maxPoolSize: 2,
    connectionTimeoutMs: 500,
    readOnly: true,
  });

  assert.ok(pgAdapter instanceof PostgresDatabaseAdapter);
  assert.ok(mysqlAdapter instanceof MysqlDatabaseAdapter);
  assert.equal(pgAdapter.getCapabilities().parserDialect, 'PostgreSQL');
  assert.equal(pgAdapter.getCapabilities().parameterStyle, 'DOLLAR_NUMBERED');
  assert.equal(mysqlAdapter.getCapabilities().parserDialect, 'MySQL');
  assert.equal(mysqlAdapter.getCapabilities().parameterStyle, 'QUESTION_MARK');

  // Health check against unreachable endpoint must fail safely WITHOUT leaking secrets/host
  const pgHealth = await pgAdapter.healthCheck();
  assert.equal(pgHealth.connected, false);
  assert.equal(pgHealth.mode, 'READ_ONLY');
  assert.equal(JSON.stringify(pgHealth).includes(SECRET_SENTINEL), false);
  await pgAdapter.close();

  const myHealth = await mysqlAdapter.healthCheck();
  assert.equal(myHealth.connected, false);
  assert.equal(myHealth.mode, 'READ_ONLY');
  assert.equal(JSON.stringify(myHealth).includes(SECRET_SENTINEL), false);
  await mysqlAdapter.close();

  // 4. Cross-engine schema & type normalization checks
  assert.equal(normalizeColumnDataType('VARCHAR(100)', 'postgres'), 'STRING');
  assert.equal(normalizeColumnDataType('TINYINT(1)', 'mysql'), 'BOOLEAN');
  assert.equal(normalizeColumnDataType('TINYINT(1)', 'postgres'), 'INTEGER');
  assert.equal(normalizeColumnDataType('DECIMAL(12,2)', 'mysql'), 'DECIMAL');
  assert.equal(normalizeColumnDataType('JSONB', 'postgres'), 'JSON');
  assert.equal(normalizeColumnDataType('UUID', 'postgres'), 'UUID');
  assert.equal(normalizeColumnDataType('BYTEA', 'postgres'), 'BINARY');
  assert.equal(normalizeColumnDataType('TIMESTAMP', 'sqlite'), 'DATETIME');

  assert.equal(isSystemSchema('postgres', 'pg_catalog'), true);
  assert.equal(isSystemSchema('postgres', 'information_schema'), true);
  assert.equal(isSystemSchema('postgres', 'public'), false);
  assert.equal(isSystemSchema('mysql', 'performance_schema'), true);
  assert.equal(isSystemSchema('mysql', 'saffron_bank'), false);
  assert.equal(isSystemSchema('sqlite', 'sqlite_temp_master'), true);
  assert.equal(isSystemSchema('sqlite', 'main'), false);

  // 5. Dialect-aware SQL AST parser & parameter contract enforcement
  const pgAst = parseSqlToAst(
    'SELECT c.cust_nm FROM public.customers AS c WHERE c.cust_nm = $1 AND c.city = $2 LIMIT 5',
    'PostgreSQL'
  );
  const pgValidated = validateParsedSelectAst(pgAst, {
    defaultSchema: 'public',
    parameterStyle: 'DOLLAR_NUMBERED',
    systemSchemas: pgAdapter.getCapabilities().systemSchemas,
  });
  assert.equal(pgValidated.placeholderCount, 2);
  assert.deepEqual(validateBindParameters(['Arun', true], 2, 'postgres'), ['Arun', true]);
  assert.deepEqual(validateBindParameters(['Arun', true], 2, 'sqlite'), ['Arun', 1]);

  // Reject '?' on PostgreSQL & reject '$1' gaps on PostgreSQL
  assert.throws(
    () =>
      parseSqlToAst('SELECT cust_nm FROM customers WHERE cust_nm = ?', 'PostgreSQL'),
    (err: unknown) => err instanceof QueryGatewayError && err.code === 'INVALID_SQL'
  );
  assert.throws(
    () =>
      validateParsedSelectAst(
        parseSqlToAst('SELECT cust_nm FROM customers WHERE cust_nm = $1 AND city = $3', 'PostgreSQL'),
        { defaultSchema: 'public', parameterStyle: 'DOLLAR_NUMBERED' }
      ),
    (err: unknown) => err instanceof QueryGatewayError && err.code === 'INVALID_PARAMETERS'
  );
  // Reject '$1' on SQLite & MySQL
  assert.throws(
    () =>
      validateParsedSelectAst(
        parseSqlToAst('SELECT cust_nm FROM customers WHERE cust_nm = $1', 'MySQL'),
        { defaultSchema: 'saffron_bank', parameterStyle: 'QUESTION_MARK' }
      ),
    (err: unknown) => err instanceof QueryGatewayError && err.code === 'INVALID_PARAMETERS'
  );
  // Reject PostgreSQL system schemas, CTE, SELECT *, GROUP BY, DDL/DML, multi-statement
  for (const unsafePg of [
    'SELECT tablename FROM pg_catalog.pg_tables',
    'WITH t AS (SELECT cust_nm FROM customers) SELECT cust_nm FROM t',
    'SELECT * FROM customers',
    'SELECT cust_nm FROM customers GROUP BY cust_nm',
    'DELETE FROM customers',
    'SELECT cust_nm FROM customers; DROP TABLE customers;',
  ]) {
    assert.throws(
      () => {
        const parsed = parseSqlToAst(unsafePg, 'PostgreSQL');
        validateParsedSelectAst(parsed, {
          defaultSchema: 'public',
          parameterStyle: 'DOLLAR_NUMBERED',
          systemSchemas: pgAdapter.getCapabilities().systemSchemas,
        });
      },
      (err: unknown) => err instanceof QueryGatewayError,
      `Expected PG AST rejection for: ${unsafePg}`
    );
  }

  // 6. Registry SSRF/arbitrary target prevention
  assert.throws(
    () => resolveAllowlistedAdapter('postgres://user:pass@169.254.169.254:5432/prod'),
    (err: unknown) => err instanceof DatabaseAdapterError && err.code === 'ADAPTER_NOT_FOUND'
  );
  assert.throws(
    () => resolveAllowlistedAdapter('unregistered_target'),
    (err: unknown) => err instanceof DatabaseAdapterError && err.code === 'ADAPTER_NOT_FOUND'
  );
});

test('Stage 14 SQLite Adapter Lifecycle, Schema Discovery, Read-Only & Protected HTTP Endpoint Tests', async () => {
  initializeMetadataDatabase();
  const db = getMetadataDatabase();

  // 1. Default SQLite adapter wraps existing read-only bank DB cleanly
  const adapter = resolveAllowlistedAdapter(DEFAULT_BANK_CONNECTION_ID);
  assert.ok(adapter instanceof SqliteDatabaseAdapter);
  assert.equal(getBankDatabase().readonly, true);

  await adapter.connect();
  const health = await adapter.healthCheck();
  assert.equal(health.connected, true);
  assert.equal(health.mode, 'READ_ONLY');
  assert.equal(health.privilegesVerifiedReadOnly, true);
  assert.ok(health.databaseVersion?.startsWith('SQLite '));

  // Unsupported capability check: SQLite beginReadOnlyTransaction returns null safely
  const tx = await adapter.beginReadOnlyTransaction();
  assert.equal(tx, null);
  assert.equal(adapter.getCapabilities().supportsReadOnlyTransactions, false);

  // Normalized schema discovery matches Stage 3 Saffron Bank counts (9 tables, 120 cols, 10 FKs, 20 indexes)
  const schemas = await adapter.discoverSchemas();
  assert.ok(schemas.some((s) => s.schemaName === 'main' && !s.isSystemSchema && s.isDefault));
  const tables = await adapter.discoverTables('main');
  assert.equal(tables.length, 9);

  let totalCols = 0;
  for (const t of tables) {
    const cols = await adapter.discoverColumns(t.tableName, 'main');
    totalCols += cols.length;
  }
  assert.equal(totalCols, 120);

  const fks = await adapter.discoverForeignKeys('main');
  assert.equal(fks.length, 10);

  const indexes = await adapter.discoverIndexes('main');
  assert.equal(indexes.length, 20);

  // Direct write statement rejected by read-only SQLite driver even if invoked directly
  await assert.rejects(
    () =>
      adapter.executeReadOnlySelect({
        canonicalSql: "DELETE FROM branches WHERE region = 'South'",
        parameters: [],
        rowLimitApplied: 10,
        enforceTruncationProbe: false,
      }),
    (err: unknown) => err instanceof DatabaseAdapterError && err.code === 'ADAPTER_QUERY_FAILED'
  );

  // Non-singleton SQLite adapter connect + disconnect cleanup does not disturb shared bank DB
  const dedicatedSqlite = registerServerSideAdapter(
    {
      connectionId: 'sqlite_isolated_test',
      type: 'sqlite',
      filePath: path.resolve(__dirname, '../../dataset/saffron_bank.db'),
      defaultSchema: 'main',
      readOnly: true,
      fileMustExist: true,
    },
    { useSharedBankSingleton: false }
  );
  await dedicatedSqlite.connect();
  assert.equal((await dedicatedSqlite.healthCheck()).connected, true);
  await unregisterServerSideAdapter('sqlite_isolated_test');
  assert.equal(getBankDatabase().open, true);

  // 2. Protected HTTP Adapter API tests (/api/database/adapters*) & Gateway SSRF check
  const suffix = `da_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const password = `DbAdapt!${crypto.randomBytes(8).toString('hex')}`;

  const adminUser = await provisionUser({
    username: `da_admin_${suffix}`,
    email: `da_admin_${suffix}@masklens.test`,
    password,
    isAdmin: true,
  });
  const developerUser = await provisionUser({
    username: `da_dev_${suffix}`,
    email: `da_dev_${suffix}@masklens.test`,
    password,
    roleNames: ['DEVELOPER'],
  });

  try {
    const login = async (username: string) => {
      const r = await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: username, password }),
      });
      assert.equal(r.status, 200);
      return ((await r.json()) as { data: { accessToken: string } }).data.accessToken;
    };

    const adminToken = await login(adminUser.username);
    const devToken = await login(developerUser.username);

    // /api/database/health requires authentication (401) and authorized role returns safe read-only summary
    assert.equal((await fetch(`${BASE_URL}/api/database/health`)).status, 401);
    const legacyHealthRes = await fetch(`${BASE_URL}/api/database/health`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(legacyHealthRes.status, 200);
    const legacyHealthBody = await legacyHealthRes.text();
    assert.equal(legacyHealthBody.includes('saffron_bank.db'), false);
    assert.equal(legacyHealthBody.includes('5432'), false);
    assert.equal(legacyHealthBody.includes('3306'), false);

    // Unauthenticated adapter listing -> 401
    assert.equal((await fetch(`${BASE_URL}/api/database/adapters`)).status, 401);

    // Developer without DATASOURCE_MANAGE -> 403
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/database/adapters`, {
          headers: { Authorization: `Bearer ${devToken}` },
        })
      ).status,
      403
    );

    // Admin with DATASOURCE_MANAGE -> 200 with safe summary (zero file paths / secrets)
    const listRes = await fetch(`${BASE_URL}/api/database/adapters`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as {
      success: boolean;
      data: Array<{ connectionId: string; type: string; readOnlyEnforced: boolean }>;
    };
    assert.equal(listJson.success, true);
    assert.ok(listJson.data.some((a) => a.connectionId === 'saffron_bank' && a.type === 'sqlite'));
    assert.equal(JSON.stringify(listJson).includes('saffron_bank.db'), false);

    // Adapter health & capabilities endpoints
    const hRes = await fetch(`${BASE_URL}/api/database/adapters/saffron_bank/health`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(hRes.status, 200);

    const capRes = await fetch(`${BASE_URL}/api/database/adapters/saffron_bank/capabilities`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(capRes.status, 200);
    const capJson = (await capRes.json()) as { data: { parserDialect: string } };
    assert.equal(capJson.data.parserDialect, 'SQLite');

    // Developer attempting SSRF / unauthorized connectionId via /api/query/validate & /execute -> 400 UNKNOWN_CONNECTION
    for (const ep of ['/api/query/validate', '/api/query/execute']) {
      const ssrfRes = await fetch(`${BASE_URL}${ep}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
        body: JSON.stringify({
          sql: 'SELECT region FROM branches LIMIT 1',
          connectionId: 'postgres://evil:pass@127.0.0.1:5432/bank',
        }),
      });
      assert.equal(ssrfRes.status, 400);
      assert.equal(((await ssrfRes.json()) as { code: string }).code, 'UNKNOWN_CONNECTION');
    }
  } finally {
    db.prepare('DELETE FROM auth_login_attempts WHERE normalized_username LIKE ?').run(
      `da_%${suffix}%`
    );
    db.prepare('DELETE FROM auth_users WHERE id IN (?, ?)').run(adminUser.id, developerUser.id);
  }
});

test('Stage 14 Environment-Gated Live PostgreSQL Integration Tests', async () => {
  if (process.env.PG_TEST_ENABLED?.trim().toLowerCase() !== 'true') {
    console.log(
      '# [Stage 14] PostgreSQL live integration tests NOT RUN (set PG_TEST_ENABLED=true with PG_HOST/PG_PORT/PG_DATABASE/PG_USER/PG_PASSWORD to enable).'
    );
    return;
  }

  const pgAdapter = new PostgresDatabaseAdapter({
    connectionId: 'pg_live_test',
    type: 'postgres',
    host: process.env.PG_HOST ?? 'localhost',
    port: Number(process.env.PG_PORT ?? '5432'),
    database: process.env.PG_DATABASE ?? '',
    user: process.env.PG_USER ?? '',
    password: process.env.PG_PASSWORD ?? '',
    defaultSchema: process.env.PG_SCHEMA ?? 'public',
    ssl: process.env.PG_SSL === 'true',
    maxPoolSize: 3,
    connectionTimeoutMs: 5000,
    idleTimeoutMs: 5000,
    statementTimeoutMs: 5000,
    readOnly: true,
  });

  try {
    await pgAdapter.connect();
    const health = await pgAdapter.healthCheck();
    assert.equal(health.connected, true);
    assert.equal(health.privilegesVerifiedReadOnly, true);
    await pgAdapter.discoverSchemas();
    await pgAdapter.discoverTables();
    const res = await pgAdapter.executeReadOnlySelect({
      canonicalSql: 'SELECT 1 AS ok',
      parameters: [],
      rowLimitApplied: 5,
      enforceTruncationProbe: false,
    });
    assert.equal(res.rawRows[0]?.ok, 1);

    await assert.rejects(() =>
      pgAdapter.executeReadOnlySelect({
        canonicalSql: 'CREATE TABLE IF NOT EXISTS masklens_should_fail (id INT)',
        parameters: [],
        rowLimitApplied: 1,
        enforceTruncationProbe: false,
      })
    );
  } finally {
    await pgAdapter.close();
  }
});

test('Stage 14 Environment-Gated Live MySQL Integration Tests', async () => {
  if (process.env.MYSQL_TEST_ENABLED?.trim().toLowerCase() !== 'true') {
    console.log(
      '# [Stage 14] MySQL live integration tests NOT RUN (set MYSQL_TEST_ENABLED=true with MYSQL_HOST/MYSQL_PORT/MYSQL_DATABASE/MYSQL_USER/MYSQL_PASSWORD to enable).'
    );
    return;
  }

  const mysqlAdapter = new MysqlDatabaseAdapter({
    connectionId: 'mysql_live_test',
    type: 'mysql',
    host: process.env.MYSQL_HOST ?? 'localhost',
    port: Number(process.env.MYSQL_PORT ?? '3306'),
    database: process.env.MYSQL_DATABASE ?? '',
    user: process.env.MYSQL_USER ?? '',
    password: process.env.MYSQL_PASSWORD ?? '',
    defaultSchema: process.env.MYSQL_SCHEMA ?? process.env.MYSQL_DATABASE ?? '',
    ssl: process.env.MYSQL_SSL === 'true',
    maxPoolSize: 3,
    connectionTimeoutMs: 5000,
    readOnly: true,
  });

  try {
    await mysqlAdapter.connect();
    const health = await mysqlAdapter.healthCheck();
    assert.equal(health.connected, true);
    assert.equal(health.privilegesVerifiedReadOnly, true);
    await mysqlAdapter.discoverSchemas();
    await mysqlAdapter.discoverTables();
    const res = await mysqlAdapter.executeReadOnlySelect({
      canonicalSql: 'SELECT 1 AS ok',
      parameters: [],
      rowLimitApplied: 5,
      enforceTruncationProbe: false,
    });
    assert.equal(Number(res.rawRows[0]?.ok), 1);

    await assert.rejects(() =>
      mysqlAdapter.executeReadOnlySelect({
        canonicalSql: 'CREATE TABLE IF NOT EXISTS masklens_should_fail (id INT)',
        parameters: [],
        rowLimitApplied: 1,
        enforceTruncationProbe: false,
      })
    );
  } finally {
    await mysqlAdapter.close();
  }
});
