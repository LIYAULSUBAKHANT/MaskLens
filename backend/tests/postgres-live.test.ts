import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import Database from 'better-sqlite3';
import express from 'express';
import { Client as PgClient } from 'pg';
import { getBankDatabase, getMetadataDatabase } from '../src/config/database';
import { initializeMetadataDatabase } from '../src/config/metadata';
import accessRequestRoutes from '../src/modules/access-requests/access-requests.routes';
import authRoutes from '../src/modules/auth/auth.routes';
import { provisionUser } from '../src/modules/auth/auth.service';
import classificationRoutes from '../src/modules/classification/classification.routes';
import { PostgresDatabaseAdapter } from '../src/modules/database-adapters/adapters/postgres/postgres.adapter';
import {
  registerServerSideAdapter,
  unregisterServerSideAdapter,
} from '../src/modules/database-adapters/database-adapter.registry';
import { DatabaseAdapterError } from '../src/modules/database-adapters/database-adapter.types';
import piiDetectionRoutes from '../src/modules/pii-detection/pii-detection.routes';
import policyRoutes from '../src/modules/policies/policy.routes';
import queryGatewayRoutes from '../src/modules/query-gateway/query-gateway.routes';
import { validateQueryThroughGateway } from '../src/modules/query-gateway/query-gateway.service';
import databaseRoutes from '../src/routes/database.routes';
import schemaRoutes from '../src/routes/schema.routes';
import { runSchemaScanForConnection } from '../src/services/schema-scanner.service';

const PG_IMAGE = 'postgres:16-alpine';

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to allocate free port.')));
        return;
      }
      const port = addr.port;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForPostgresReady(opts: {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
}): Promise<void> {
  const deadline = Date.now() + 35_000;
  let lastErr = '';
  while (Date.now() < deadline) {
    const client = new PgClient({ ...opts, connectionTimeoutMillis: 1500 });
    try {
      await client.connect();
      await client.query('SELECT 1');
      await client.end();
      return;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
      try {
        await client.end();
      } catch {
        // Ignore cleanup failure
      }
      await new Promise((r) => setTimeout(r, 350));
    }
  }
  throw new Error(`Disposable PostgreSQL container failed to become ready: ${lastErr}`);
}

test('Stage 14.2 Live PostgreSQL 16 Integration, Least-Privilege Read-Only, Masking, Inference, Grants & Schema Drift', async (t) => {
  // Verify Docker & postgres:16-alpine image availability cleanly before starting container
  execFileSync('docker', ['info', '--format', '{{.ServerVersion}}'], { stdio: 'pipe' });

  initializeMetadataDatabase();
  const metadataDb = getMetadataDatabase();
  assert.equal(getBankDatabase().readonly, true);

  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const containerName = `masklens_pg_s142_${suffix}`;
  const pgConnId = `pg_live_${suffix}`;
  const sqliteIsoConnId = `pg_sqliso_${suffix}`;
  const pgDbName = 'masklens_pg_test';
  const pgAdminUser = 'masklens_pg_root';
  const pgAdminPass = `PgAdm!${crypto.randomBytes(8).toString('hex')}`;
  const pgRoUser = 'masklens_ro';
  const pgRoPass = `PgRo!${crypto.randomBytes(8).toString('hex')}`;
  const pgPort = await getFreePort();

  const sqliteIsoFile = path.resolve(__dirname, `../data/_tmp_pgiso_${suffix}.db`);
  let httpServer: http.Server | null = null;
  let setupClient: PgClient | null = null;
  let containerStarted = false;

  const appPassword = `PgStage142!${crypto.randomBytes(8).toString('hex')}`;
  const secOfficer = await provisionUser({
    username: `pg142_sec_${suffix}`,
    email: `pg142_sec_${suffix}@masklens.test`,
    password: appPassword,
    roleNames: ['SECURITY_OFFICER'],
  });
  const developer = await provisionUser({
    username: `pg142_dev_${suffix}`,
    email: `pg142_dev_${suffix}@masklens.test`,
    password: appPassword,
    roleNames: ['DEVELOPER'],
  });
  const adminUser = await provisionUser({
    username: `pg142_adm_${suffix}`,
    email: `pg142_adm_${suffix}@masklens.test`,
    password: appPassword,
    isAdmin: true,
  });

  const createdPolicyIds: number[] = [];

  try {
    // 1. Start isolated ephemeral PostgreSQL 16 Alpine container on 127.0.0.1:<freePort>
    execFileSync(
      'docker',
      [
        'run',
        '--rm',
        '-d',
        '--name',
        containerName,
        '-e',
        `POSTGRES_USER=${pgAdminUser}`,
        '-e',
        `POSTGRES_PASSWORD=${pgAdminPass}`,
        '-e',
        `POSTGRES_DB=${pgDbName}`,
        '-p',
        `127.0.0.1:${pgPort}:5432`,
        PG_IMAGE,
      ],
      { stdio: 'pipe' }
    );
    containerStarted = true;

    await waitForPostgresReady({
      host: '127.0.0.1',
      port: pgPort,
      user: pgAdminUser,
      password: pgAdminPass,
      database: pgDbName,
    });

    // 2. Seed synthetic BFSI schema & create strictly READ-ONLY PostgreSQL role (no superuser, no create, no owner)
    setupClient = new PgClient({
      host: '127.0.0.1',
      port: pgPort,
      user: pgAdminUser,
      password: pgAdminPass,
      database: pgDbName,
    });
    await setupClient.connect();

    await setupClient.query(`
      CREATE TABLE public.customers (
        cust_id SERIAL PRIMARY KEY,
        full_name VARCHAR(120) NOT NULL,
        email VARCHAR(150) NOT NULL,
        phone VARCHAR(20) NOT NULL
      );
      CREATE INDEX idx_pg_customers_email ON public.customers (email);

      CREATE TABLE public.accounts (
        acct_id SERIAL PRIMARY KEY,
        cust_id INT NOT NULL REFERENCES public.customers(cust_id),
        acct_number VARCHAR(32) NOT NULL,
        branch_code VARCHAR(16) NOT NULL
      );
      CREATE INDEX idx_pg_accounts_branch ON public.accounts (branch_code);

      CREATE TABLE public.transactions (
        txn_id SERIAL PRIMARY KEY,
        acct_id INT NOT NULL REFERENCES public.accounts(acct_id),
        amount NUMERIC(12,2) NOT NULL,
        txn_note VARCHAR(64) NOT NULL
      );

      CREATE TABLE public.cards (
        card_id SERIAL PRIMARY KEY,
        cust_id INT NOT NULL REFERENCES public.customers(cust_id),
        card_number VARCHAR(32) NOT NULL,
        card_status VARCHAR(20) NOT NULL
      );
    `);

    // Synthetic BFSI sample rows only
    await setupClient.query(`
      INSERT INTO public.customers (full_name, email, phone) VALUES
        ('Rohan Synth', 'rohan.pg@example.test', '9876501234'),
        ('Ananya Test', 'ananya.pg@example.test', '9123409876'),
        ('Vikram Demo', 'vikram.pg@example.test', '9988701122');

      INSERT INTO public.accounts (cust_id, acct_number, branch_code) VALUES
        (1, '409200011223', 'PGB01'),
        (2, '409200044556', 'PGB02');

      INSERT INTO public.transactions (acct_id, amount, txn_note) VALUES
        (1, 2750.25, 'PG_SYNTH_CREDIT'),
        (2, 410.00, 'PG_SYNTH_DEBIT');

      INSERT INTO public.cards (cust_id, card_number, card_status) VALUES
        (1, '4111111111111111', 'ACTIVE'),
        (2, '5500000000000004', 'ACTIVE');
    `);

    await setupClient.query(`
      CREATE ROLE ${pgRoUser} WITH LOGIN PASSWORD '${pgRoPass}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
      REVOKE ALL ON SCHEMA public FROM PUBLIC;
      REVOKE ALL ON DATABASE ${pgDbName} FROM PUBLIC;
      GRANT CONNECT ON DATABASE ${pgDbName} TO ${pgRoUser};
      GRANT USAGE ON SCHEMA public TO ${pgRoUser};
      GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${pgRoUser};
    `);

    // Also create isolated disposable SQLite DB for cross-database policy non-leakage check
    {
      const setupSqlite = new Database(sqliteIsoFile);
      setupSqlite.exec(`
        CREATE TABLE customers (
          id INTEGER PRIMARY KEY,
          full_name TEXT NOT NULL,
          email TEXT NOT NULL
        );
        INSERT INTO customers (id, full_name, email) VALUES (1, 'Neha Sqlite', 'neha.sq@example.test');
      `);
      setupSqlite.close();
    }

    // Register allowlisted server-side adapters
    const pgAdapter = registerServerSideAdapter({
      connectionId: pgConnId,
      type: 'postgres',
      host: '127.0.0.1',
      port: pgPort,
      database: pgDbName,
      user: pgRoUser,
      password: pgRoPass,
      defaultSchema: 'public',
      ssl: false,
      maxPoolSize: 4,
      connectionTimeoutMs: 5000,
      idleTimeoutMs: 5000,
      statementTimeoutMs: 5000,
      readOnly: true,
    });

    registerServerSideAdapter(
      {
        connectionId: sqliteIsoConnId,
        type: 'sqlite',
        filePath: sqliteIsoFile,
        defaultSchema: 'main',
        readOnly: true,
        fileMustExist: true,
      },
      { useSharedBankSingleton: false }
    );

    // 3A. Connection, Health Check, Version, Invalid Auth & Pool Cleanup
    await pgAdapter.connect();
    const pgHealth = await pgAdapter.healthCheck();
    assert.equal(pgHealth.connected, true);
    assert.equal(pgHealth.mode, 'READ_ONLY');
    assert.equal(pgHealth.privilegesVerifiedReadOnly, true);
    assert.ok(pgHealth.databaseVersion?.startsWith('PostgreSQL 16.'));
    assert.equal(JSON.stringify(pgHealth).includes(pgRoPass), false);

    // Wrong password authentication failure test (sanitized without credential leak)
    const badAuthAdapter = new PostgresDatabaseAdapter({
      connectionId: `pg_badauth_${suffix}`,
      type: 'postgres',
      host: '127.0.0.1',
      port: pgPort,
      database: pgDbName,
      user: pgRoUser,
      password: 'WrongPassword!123',
      defaultSchema: 'public',
      ssl: false,
      maxPoolSize: 2,
      connectionTimeoutMs: 3000,
      idleTimeoutMs: 3000,
      statementTimeoutMs: 3000,
      readOnly: true,
    });
    await assert.rejects(
      () => badAuthAdapter.connect(),
      (err: unknown) => err instanceof DatabaseAdapterError && err.code === 'ADAPTER_CONNECTION_FAILED'
    );
    const badHealth = await badAuthAdapter.healthCheck();
    assert.equal(badHealth.connected, false);
    assert.equal(JSON.stringify(badHealth).includes('WrongPassword!123'), false);
    await badAuthAdapter.close();

    // 3B. Schema Discovery via PostgresAdapter
    const pgSchemas = await pgAdapter.discoverSchemas();
    assert.ok(pgSchemas.some((s) => s.schemaName === 'public' && !s.isSystemSchema && s.isDefault));
    assert.ok(pgSchemas.some((s) => s.schemaName === 'pg_catalog' && s.isSystemSchema));

    const pgTables = await pgAdapter.discoverTables('public');
    assert.equal(pgTables.length, 4);

    const pgCustCols = await pgAdapter.discoverColumns('customers', 'public');
    assert.equal(pgCustCols.length, 4);
    assert.equal(pgCustCols.find((c) => c.columnName === 'cust_id')?.isPrimaryKey, true);

    const pgFks = await pgAdapter.discoverForeignKeys('public');
    assert.equal(pgFks.length, 3);

    const pgIndexes = await pgAdapter.discoverIndexes('public');
    assert.ok(pgIndexes.some((idx) => idx.indexName === 'idx_pg_customers_email'));

    // Read-only transaction + $1 parameterized SELECT
    const roTx = await pgAdapter.beginReadOnlyTransaction();
    assert.ok(roTx && roTx.active);
    await roTx!.rollbackAndRelease();
    assert.equal(roTx!.active, false);

    const directSel = await pgAdapter.executeReadOnlySelect({
      canonicalSql: 'SELECT full_name FROM "public"."customers" WHERE full_name = $1 LIMIT 2',
      parameters: ['Rohan Synth'],
      rowLimitApplied: 2,
      enforceTruncationProbe: false,
    });
    assert.equal(directSel.rawRows.length, 1);
    assert.equal(directSel.rawRows[0].full_name, 'Rohan Synth');

    // Database-level write rejection under masklens_ro (INSERT, UPDATE, DELETE, CREATE, ALTER, DROP)
    for (const writeSql of [
      "INSERT INTO public.customers (full_name, email, phone) VALUES ('Hack', 'h@e.test', '9999999999')",
      "UPDATE public.customers SET full_name = 'Hacked' WHERE cust_id = 1",
      'DELETE FROM public.customers WHERE cust_id = 1',
      'CREATE TABLE public.evil (id INT)',
      'ALTER TABLE public.customers ADD COLUMN evil VARCHAR(20)',
      'DROP TABLE public.cards',
    ]) {
      await assert.rejects(
        () =>
          pgAdapter.executeReadOnlySelect({
            canonicalSql: writeSql,
            parameters: [],
            rowLimitApplied: 1,
            enforceTruncationProbe: false,
          }),
        (err: unknown) => err instanceof DatabaseAdapterError && err.code === 'ADAPTER_QUERY_FAILED',
        `Expected PG permission rejection for: ${writeSql}`
      );
    }

    // 4. Mount real MaskLens HTTP Express routes cleanly on ephemeral localhost port
    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    app.use('/api/database', databaseRoutes);
    app.use('/api/schema', schemaRoutes);
    app.use('/api/pii-detection', piiDetectionRoutes);
    app.use('/api/classification', classificationRoutes);
    app.use('/api/policies', policyRoutes);
    app.use('/api/query', queryGatewayRoutes);
    app.use('/api/access-requests', accessRequestRoutes);

    const baseUrl = await new Promise<string>((resolve) => {
      httpServer = app.listen(0, '127.0.0.1', () => {
        const addr = httpServer!.address() as net.AddressInfo;
        resolve(`http://127.0.0.1:${addr.port}`);
      });
    });

    const login = async (username: string) => {
      const r = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: username, password: appPassword }),
      });
      assert.equal(r.status, 200);
      return ((await r.json()) as { data: { accessToken: string } }).data.accessToken;
    };

    const secToken = await login(secOfficer.username);
    const devToken = await login(developer.username);
    const admToken = await login(adminUser.username);
    const secHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${secToken}` };
    const devHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` };
    const admHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${admToken}` };

    // 5C/D. Connection-Scoped Schema Scan + PII Detection + Classification on Live PostgreSQL
    const scanRes = await fetch(`${baseUrl}/api/schema/scan`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({ connectionId: pgConnId }),
    });
    assert.equal(scanRes.status, 200);
    const scanJson = (await scanRes.json()) as {
      scan: {
        connectionId: string;
        databaseType: string;
        schemaName: string;
        schemaVersion: number;
        schemaFingerprint: string;
        tables: number;
      };
    };
    assert.equal(scanJson.scan.connectionId, pgConnId);
    assert.equal(scanJson.scan.databaseType, 'postgres');
    assert.equal(scanJson.scan.schemaName, 'public');
    assert.equal(scanJson.scan.schemaVersion, 1);
    assert.equal(scanJson.scan.tables, 4);
    assert.equal(scanJson.scan.schemaFingerprint.length, 64);

    // Ensure Saffron Bank SQLite metadata remains completely unaffected
    const saffronLatest = await fetch(`${baseUrl}/api/schema/latest?connectionId=saffron_bank`, {
      headers: secHeaders,
    });
    assert.equal(saffronLatest.status, 200);
    assert.equal(
      ((await saffronLatest.json()) as { scan: { tables: number } }).scan.tables,
      9
    );

    const detRes = await fetch(`${baseUrl}/api/pii-detection/scan`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({ connectionId: pgConnId, sampleLimit: 50 }),
    });
    assert.equal(detRes.status, 200);
    const detJson = (await detRes.json()) as { data: { runId: number; candidateColumns: number } };
    assert.ok(detJson.data.candidateColumns >= 3);

    // Confirm raw synthetic PII never persisted to metadata
    const rawDetDump = JSON.stringify(
      metadataDb
        .prepare<[number], Record<string, unknown>>(
          'SELECT * FROM pii_detection_results WHERE detection_run_id = ?'
        )
        .all(detJson.data.runId)
    );
    assert.equal(rawDetDump.includes('rohan.pg@example.test'), false);
    assert.equal(rawDetDump.includes('4111111111111111'), false);

    assert.equal(
      (
        await fetch(`${baseUrl}/api/classification/run`, {
          method: 'POST',
          headers: secHeaders,
          body: JSON.stringify({ connectionId: pgConnId }),
        })
      ).status,
      200
    );

    const pgClsRes = await fetch(
      `${baseUrl}/api/classification/results?connectionId=${encodeURIComponent(pgConnId)}`,
      { headers: secHeaders }
    );
    assert.equal(pgClsRes.status, 200);
    const pgCls = (
      (await pgClsRes.json()) as {
        data: Array<{
          id: number;
          connectionId: string;
          schemaName: string;
          tableName: string;
          columnName: string;
          isQuarantined: boolean;
        }>;
      }
    ).data;
    assert.ok(pgCls.length >= 12);
    assert.ok(pgCls.every((c) => c.connectionId === pgConnId && c.schemaName === 'public'));

    const pgNameCol = pgCls.find((c) => c.tableName === 'customers' && c.columnName === 'full_name')!;
    const pgEmailCol = pgCls.find((c) => c.tableName === 'customers' && c.columnName === 'email')!;
    const pgPhoneCol = pgCls.find((c) => c.tableName === 'customers' && c.columnName === 'phone')!;
    const pgCardNoCol = pgCls.find((c) => c.tableName === 'cards' && c.columnName === 'card_number')!;
    const pgCardStatusCol = pgCls.find((c) => c.tableName === 'cards' && c.columnName === 'card_status')!;
    assert.equal(pgCardStatusCol.isQuarantined, true);

    for (const col of [
      { id: pgNameCol.id, cls: 'PII_HIGH' },
      { id: pgEmailCol.id, cls: 'PII_HIGH' },
      { id: pgPhoneCol.id, cls: 'PII_HIGH' },
      { id: pgCardNoCol.id, cls: 'PII_HIGH' },
    ]) {
      assert.equal(
        (
          await fetch(`${baseUrl}/api/classification/${col.id}/review`, {
            method: 'POST',
            headers: admHeaders,
            body: JSON.stringify({
              action: 'CHANGE',
              classification: col.cls,
              reason: 'Stage 14.2 live PostgreSQL approval',
            }),
          })
        ).status,
        200
      );
    }

    // Isolate SQLite connection scan + policy to prove zero cross-DB authorization bleed into PostgreSQL
    await runSchemaScanForConnection(sqliteIsoConnId);
    assert.equal(
      (
        await fetch(`${baseUrl}/api/pii-detection/scan`, {
          method: 'POST',
          headers: secHeaders,
          body: JSON.stringify({ connectionId: sqliteIsoConnId }),
        })
      ).status,
      200
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/classification/run`, {
          method: 'POST',
          headers: secHeaders,
          body: JSON.stringify({ connectionId: sqliteIsoConnId }),
        })
      ).status,
      200
    );

    // Step 2: Verify PII detection read endpoints remain isolated per connectionId even after another DB was scanned last
    const pgPiiLatestRes = await fetch(
      `${baseUrl}/api/pii-detection/latest?connectionId=${encodeURIComponent(pgConnId)}`,
      { headers: secHeaders }
    );
    assert.equal(pgPiiLatestRes.status, 200);
    const pgPiiLatestJson = (await pgPiiLatestRes.json()) as {
      data: { run: { connectionId: string }; summary: { connectionId: string }; results: Array<{ connectionId: string }> };
    };
    assert.equal(pgPiiLatestJson.data.run.connectionId, pgConnId);
    assert.equal(pgPiiLatestJson.data.summary.connectionId, pgConnId);
    assert.ok(pgPiiLatestJson.data.results.every((r) => r.connectionId === pgConnId));

    const pgPiiResultsRes = await fetch(
      `${baseUrl}/api/pii-detection/results?connectionId=${encodeURIComponent(pgConnId)}`,
      { headers: secHeaders }
    );
    assert.equal(pgPiiResultsRes.status, 200);
    const pgPiiResultsJson = (await pgPiiResultsRes.json()) as {
      connectionId: string;
      data: Array<{ connectionId: string }>;
    };
    assert.equal(pgPiiResultsJson.connectionId, pgConnId);
    assert.ok(pgPiiResultsJson.data.every((r) => r.connectionId === pgConnId));

    // Reject unknown / spoofed connectionId on discovery, classification, and policy endpoints
    for (const badUrl of [
      `${baseUrl}/api/schema/latest?connectionId=unknown_spoof_db`,
      `${baseUrl}/api/pii-detection/latest?connectionId=unknown_spoof_db`,
      `${baseUrl}/api/classification/results?connectionId=unknown_spoof_db`,
      `${baseUrl}/api/policies?connectionId=unknown_spoof_db`,
    ]) {
      const badConnRes = await fetch(badUrl, { headers: secHeaders });
      assert.ok(badConnRes.status === 400 || badConnRes.status === 404, `Expected 400/404 for ${badUrl}, got ${badConnRes.status}`);
    }

    // Reject connectionId spoofing when evaluating or creating a policy
    const spoofEvalRes = await fetch(`${baseUrl}/api/policies/evaluate`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({
        connectionId: sqliteIsoConnId,
        columnClassificationId: pgNameCol.id,
      }),
    });
    assert.equal(spoofEvalRes.status, 400);

    const spoofCreatePolRes = await fetch(`${baseUrl}/api/policies`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({
        policyName: `pg142_spoof_${suffix}`,
        connectionId: sqliteIsoConnId,
        roleId: metadataDb.prepare<[], { id: number }>("SELECT id FROM rbac_roles WHERE name = 'DEVELOPER'").get()!.id,
        columnClassificationId: pgNameCol.id,
        accessType: 'ALLOW',
        policyStatus: 'ACTIVE',
      }),
    });
    assert.equal(spoofCreatePolRes.status, 409);
    const sqIsoCols = (
      (await (
        await fetch(
          `${baseUrl}/api/classification/results?connectionId=${encodeURIComponent(sqliteIsoConnId)}`,
          { headers: secHeaders }
        )
      ).json()) as { data: Array<{ id: number; columnName: string }> }
    ).data;
    const sqNameCol = sqIsoCols.find((c) => c.columnName === 'full_name')!;
    await fetch(`${baseUrl}/api/classification/${sqNameCol.id}/review`, {
      method: 'POST',
      headers: admHeaders,
      body: JSON.stringify({
        action: 'CHANGE',
        classification: 'PII_HIGH',
        reason: 'Approve isolated SQLite full_name only',
      }),
    });

    const devRoleId = metadataDb
      .prepare<[], { id: number }>("SELECT id FROM rbac_roles WHERE name = 'DEVELOPER'")
      .get()!.id;
    const stratMap = new Map(
      metadataDb
        .prepare<[], { id: number; strategy_name: string }>(
          'SELECT id, strategy_name FROM masking_strategies'
        )
        .all()
        .map((s) => [s.strategy_name, s.id])
    );

    const addPol = async (
      name: string,
      colId: number,
      accessType: 'ALLOW' | 'MASK' | 'DENY',
      stratId: number | null
    ) => {
      const r = await fetch(`${baseUrl}/api/policies`, {
        method: 'POST',
        headers: secHeaders,
        body: JSON.stringify({
          policyName: name,
          roleId: devRoleId,
          columnClassificationId: colId,
          accessType,
          maskingStrategyId: stratId,
          policyStatus: 'ACTIVE',
          changeReason: 'Stage 14.2 cross-DB policy',
        }),
      });
      assert.equal(r.status, 201);
      const id = ((await r.json()) as { data: { id: number } }).data.id;
      createdPolicyIds.push(id);
      return id;
    };

    const mysqlIsoConnId = `pg_myiso_${suffix}`;
    // 5E. Policy on SQLite isolated DB AND MySQL isolated DB must NOT authorize PostgreSQL full_name
    await addPol(`s142_sq_allow_name_${suffix}`, sqNameCol.id, 'ALLOW', null);

    // Seed isolated MySQL schema + classification + ALLOW policy on full_name to test MySQL -> PG isolation
    metadataDb
      .prepare(
        `INSERT INTO column_classifications (
          connection_id, schema_name, table_name, column_name, declared_type,
          pii_type, confidence_score, confidence_level, suggested_classification,
          current_classification, review_status, is_quarantined, reviewed_by, review_reason
        ) VALUES (?, ?, 'customers', 'full_name', 'VARCHAR(120)', 'PERSON_NAME', 95, 'HIGH', 'PII_HIGH', 'PII_HIGH', 'APPROVED', 0, 'ADMIN', 'Isolated MySQL isolation fixture')`
      )
      .run(mysqlIsoConnId, 'masklens_mysql_iso');
    const myIsoColId = metadataDb
      .prepare<[string], { id: number }>(
        `SELECT id FROM column_classifications WHERE connection_id = ? AND table_name = 'customers' AND column_name = 'full_name'`
      )
      .get(mysqlIsoConnId)!.id;
    await addPol(`s142_my_allow_name_${suffix}`, myIsoColId, 'ALLOW', null);

    const missingPgPolRes = await fetch(`${baseUrl}/api/query/validate`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        connectionId: pgConnId,
        sql: 'SELECT full_name FROM customers LIMIT 2',
      }),
    });
    assert.equal(missingPgPolRes.status, 403);
    assert.equal(((await missingPgPolRes.json()) as { code: string }).code, 'POLICY_DENIED');

    // Create PostgreSQL policies
    await addPol(`s142_pg_allow_name_${suffix}`, pgNameCol.id, 'ALLOW', null);
    await addPol(`s142_pg_mask_email_${suffix}`, pgEmailCol.id, 'MASK', stratMap.get('SYS_EMAIL_MASK')!);
    await addPol(`s142_pg_mask_phone_${suffix}`, pgPhoneCol.id, 'MASK', stratMap.get('SYS_LAST4')!);
    await addPol(`s142_pg_deny_card_${suffix}`, pgCardNoCol.id, 'DENY', null);

    // Step 2: Verify GET /api/policies?connectionId=... isolates PG vs SQLite policies strictly
    const pgPolListRes = await fetch(
      `${baseUrl}/api/policies?connectionId=${encodeURIComponent(pgConnId)}`,
      { headers: secHeaders }
    );
    assert.equal(pgPolListRes.status, 200);
    const pgPolList = ((await pgPolListRes.json()) as { data: Array<{ connectionId: string }> }).data;
    assert.equal(pgPolList.length, 4);
    assert.ok(pgPolList.every((p) => p.connectionId === pgConnId));

    const sqPolListRes = await fetch(
      `${baseUrl}/api/policies?connectionId=${encodeURIComponent(sqliteIsoConnId)}`,
      { headers: secHeaders }
    );
    assert.equal(sqPolListRes.status, 200);
    const sqPolList = ((await sqPolListRes.json()) as { data: Array<{ connectionId: string }> }).data;
    assert.equal(sqPolList.length, 1);
    assert.ok(sqPolList.every((p) => p.connectionId === sqliteIsoConnId));

    // 5F/G/H. Spy proof + Dry-Run + Execution + Dynamic Masking + Inference Protection
    const execSpy = t.mock.method(pgAdapter, 'executeReadOnlySelect');

    // Dry-run validation never calls PostgreSQL
    const dryRes = await fetch(`${baseUrl}/api/query/validate`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        connectionId: pgConnId,
        sql: 'SELECT full_name, email, phone FROM customers WHERE full_name = $1 LIMIT 5',
        parameters: ['Rohan Synth'],
      }),
    });
    assert.equal(dryRes.status, 200);
    const dryJson = (await dryRes.json()) as {
      valid: boolean;
      executedAgainstDatabase: boolean;
      databaseType: string;
    };
    assert.equal(dryJson.valid, true);
    assert.equal(dryJson.executedAgainstDatabase, false);
    assert.equal(dryJson.databaseType, 'postgres');
    assert.equal(execSpy.mock.callCount(), 0);

    // Direct in-process dry-run check too
    assert.equal(
      validateQueryThroughGateway({
        authenticatedUserId: developer.id,
        connectionId: pgConnId,
        sql: 'SELECT full_name, email FROM customers LIMIT 1',
      }).valid,
      true
    );
    assert.equal(execSpy.mock.callCount(), 0);

    // Unsupported PostgreSQL dialect/syntax & inference attacks never execute on PG
    const rejectCases: Array<{ sql: string; params?: unknown[]; expectedStatus: number; expectedCode: string }> = [
      { sql: 'SELECT full_name FROM customers WHERE full_name = ?', params: ['Rohan Synth'], expectedStatus: 400, expectedCode: 'INVALID_SQL' },
      { sql: 'SELECT full_name FROM customers WHERE full_name = $1 AND email = $3', params: ['a', 'b', 'c'], expectedStatus: 400, expectedCode: 'INVALID_PARAMETERS' },
      { sql: 'SELECT full_name FROM customers GROUP BY full_name', expectedStatus: 400, expectedCode: 'UNSUPPORTED_QUERY' },
      { sql: 'WITH c AS (SELECT full_name FROM customers) SELECT full_name FROM c', expectedStatus: 400, expectedCode: 'UNSUPPORTED_QUERY' },
      { sql: 'SELECT full_name FROM customers WHERE email = $1', params: ['rohan.pg@example.test'], expectedStatus: 403, expectedCode: 'INFERENCE_PROTECTION_REJECTED' },
      { sql: 'SELECT c.full_name FROM customers c INNER JOIN cards ca ON c.full_name = ca.card_number', expectedStatus: 403, expectedCode: 'INFERENCE_PROTECTION_REJECTED' },
      { sql: 'SELECT full_name FROM customers ORDER BY phone', expectedStatus: 403, expectedCode: 'INFERENCE_PROTECTION_REJECTED' },
      { sql: 'SELECT card_status FROM cards LIMIT 1', expectedStatus: 403, expectedCode: 'QUARANTINED_COLUMN' },
      { sql: 'SELECT card_number FROM cards LIMIT 1', expectedStatus: 403, expectedCode: 'POLICY_DENIED' },
    ];
    for (const tc of rejectCases) {
      const endpoint = tc.expectedCode === 'QUARANTINED_COLUMN' || tc.expectedCode === 'POLICY_DENIED'
        ? '/api/query/validate'
        : '/api/query/execute';
      const r = await fetch(`${baseUrl}${endpoint}`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify({
          connectionId: pgConnId,
          sql: tc.sql,
          parameters: tc.params,
        }),
      });
      assert.equal(r.status, tc.expectedStatus, `Unexpected status for PG SQL: ${tc.sql}`);
      assert.equal(((await r.json()) as { code: string }).code, tc.expectedCode);
    }
    assert.equal(execSpy.mock.callCount(), 0, 'Rejected queries must never call PG adapter execution');

    // Execute real parameterized PG SELECT with ALLOW + SYS_EMAIL_MASK + SYS_LAST4 + LIMIT
    const pgExecRes = await fetch(`${baseUrl}/api/query/execute`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        connectionId: pgConnId,
        sql: 'SELECT full_name AS pg_cust_name, email, phone FROM customers WHERE full_name = $1 LIMIT 5',
        parameters: ['Rohan Synth'],
      }),
    });
    assert.equal(pgExecRes.status, 200);
    assert.equal(execSpy.mock.callCount(), 1);
    const pgExecJson = (await pgExecRes.json()) as {
      queryMetadata: { connectionId: string; databaseType: string };
      rows: Array<Record<string, unknown>>;
    };
    assert.equal(pgExecJson.queryMetadata.connectionId, pgConnId);
    assert.equal(pgExecJson.queryMetadata.databaseType, 'postgres');
    assert.equal(pgExecJson.rows.length, 1);
    assert.equal(pgExecJson.rows[0].pg_cust_name, 'Rohan Synth');
    assert.ok(String(pgExecJson.rows[0].email).includes('***@example.test'));
    assert.equal(pgExecJson.rows[0].phone, 'XXXXXX1234');

    // 5I. Temporary Grants on PostgreSQL (Approve -> Execute WHERE $1 -> Revoke -> Expiry -> DENY non-override)
    const emailGrantReq = await fetch(`${baseUrl}/api/access-requests`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        sourceId: pgConnId,
        schemaName: 'public',
        tableName: 'customers',
        columnName: 'email',
        requestedAccessLevel: 'ALLOW',
        justification: 'Stage 14.2 PG email verification',
        requestedDurationMinutes: 15,
      }),
    });
    assert.equal(emailGrantReq.status, 201);
    const emailReqId = ((await emailGrantReq.json()) as { data: { id: number } }).data.id;

    assert.equal(
      (
        await fetch(`${baseUrl}/api/access-requests/${emailReqId}/approve`, {
          method: 'POST',
          headers: secHeaders,
          body: JSON.stringify({
            approvalReason: 'Approved PG temporary access',
            approvedAccessLevel: 'ALLOW',
            approvedDurationMinutes: 15,
            approvedScope: { tableName: 'customers', columnName: 'email' },
          }),
        })
      ).status,
      200
    );

    const pgGrantedExec = await fetch(`${baseUrl}/api/query/execute`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        connectionId: pgConnId,
        sql: 'SELECT full_name, email FROM customers WHERE email = $1 LIMIT 1',
        parameters: ['rohan.pg@example.test'],
      }),
    });
    assert.equal(pgGrantedExec.status, 200);
    assert.equal(
      ((await pgGrantedExec.json()) as { rows: Array<{ email: string }> }).rows[0].email,
      'rohan.pg@example.test'
    );

    assert.equal(
      (
        await fetch(`${baseUrl}/api/access-requests/${emailReqId}/revoke`, {
          method: 'POST',
          headers: secHeaders,
          body: JSON.stringify({ reason: 'Revoke PG email access' }),
        })
      ).status,
      200
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/query/execute`, {
          method: 'POST',
          headers: devHeaders,
          body: JSON.stringify({
            connectionId: pgConnId,
            sql: 'SELECT full_name FROM customers WHERE email = $1 LIMIT 1',
            parameters: ['rohan.pg@example.test'],
          }),
        })
      ).status,
      403
    );

    // Expired grant check on PG phone
    const phoneExpReq = await fetch(`${baseUrl}/api/access-requests`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        sourceId: pgConnId,
        schemaName: 'public',
        tableName: 'customers',
        columnName: 'phone',
        requestedAccessLevel: 'ALLOW',
        justification: 'Testing PG grant expiry',
        requestedDurationMinutes: 5,
      }),
    });
    assert.equal(phoneExpReq.status, 201);
    const phoneExpId = ((await phoneExpReq.json()) as { data: { id: number } }).data.id;
    assert.equal(
      (
        await fetch(`${baseUrl}/api/access-requests/${phoneExpId}/approve`, {
          method: 'POST',
          headers: secHeaders,
          body: JSON.stringify({
            approvalReason: 'Test PG expiry',
            approvedAccessLevel: 'ALLOW',
            approvedDurationMinutes: 5,
            approvedScope: { tableName: 'customers', columnName: 'phone' },
          }),
        })
      ).status,
      200
    );
    metadataDb
      .prepare('UPDATE temporary_access_grants SET expires_at = ? WHERE access_request_id = ?')
      .run(new Date(Date.now() - 60_000).toISOString(), phoneExpId);
    assert.equal(
      (
        await fetch(`${baseUrl}/api/query/execute`, {
          method: 'POST',
          headers: devHeaders,
          body: JSON.stringify({
            connectionId: pgConnId,
            sql: 'SELECT full_name FROM customers WHERE phone = $1 LIMIT 1',
            parameters: ['9876501234'],
          }),
        })
      ).status,
      403
    );

    // Explicit DENY on cards.card_number never overridden by temporary ALLOW grant
    const denyGrantReq = await fetch(`${baseUrl}/api/access-requests`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        sourceId: pgConnId,
        schemaName: 'public',
        tableName: 'cards',
        columnName: 'card_number',
        requestedAccessLevel: 'ALLOW',
        justification: 'Testing PG DENY non-override',
        requestedDurationMinutes: 10,
      }),
    });
    assert.equal(denyGrantReq.status, 201);
    const denyReqId = ((await denyGrantReq.json()) as { data: { id: number } }).data.id;
    assert.equal(
      (
        await fetch(`${baseUrl}/api/access-requests/${denyReqId}/approve`, {
          method: 'POST',
          headers: secHeaders,
          body: JSON.stringify({
            approvalReason: 'Should never override DENY',
            approvedAccessLevel: 'ALLOW',
            approvedDurationMinutes: 10,
            approvedScope: { tableName: 'cards', columnName: 'card_number' },
          }),
        })
      ).status,
      200
    );
    const denyStillRes = await fetch(`${baseUrl}/api/query/validate`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        connectionId: pgConnId,
        sql: 'SELECT card_number FROM cards LIMIT 1',
      }),
    });
    assert.equal(denyStillRes.status, 403);
    assert.equal(((await denyStillRes.json()) as { code: string }).code, 'POLICY_DENIED');

    // 5J. Live PostgreSQL Schema Drift (ALTER TABLE adds column -> quarantined by default)
    await setupClient.query(
      "ALTER TABLE public.customers ADD COLUMN pg_loyalty_tier VARCHAR(24) NOT NULL DEFAULT 'STANDARD'"
    );
    await setupClient.end();
    setupClient = null;

    const preRescanRes = await fetch(`${baseUrl}/api/query/validate`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        connectionId: pgConnId,
        sql: 'SELECT pg_loyalty_tier FROM customers LIMIT 1',
      }),
    });
    assert.equal(preRescanRes.status, 400);
    assert.equal(((await preRescanRes.json()) as { code: string }).code, 'UNKNOWN_COLUMN');

    const rescanRes = await fetch(`${baseUrl}/api/schema/scan`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({ connectionId: pgConnId }),
    });
    assert.equal(rescanRes.status, 200);
    const rescanJson = (await rescanRes.json()) as {
      scan: {
        schemaVersion: number;
        schemaFingerprint: string;
        diff: { newColumns: Array<{ columnName: string }> };
      };
    };
    assert.equal(rescanJson.scan.schemaVersion, 2);
    assert.notEqual(rescanJson.scan.schemaFingerprint, scanJson.scan.schemaFingerprint);
    assert.ok(rescanJson.scan.diff.newColumns.some((c) => c.columnName === 'pg_loyalty_tier'));

    assert.equal(
      (
        await fetch(`${baseUrl}/api/pii-detection/scan`, {
          method: 'POST',
          headers: secHeaders,
          body: JSON.stringify({ connectionId: pgConnId }),
        })
      ).status,
      200
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/classification/run`, {
          method: 'POST',
          headers: secHeaders,
          body: JSON.stringify({ connectionId: pgConnId }),
        })
      ).status,
      200
    );

    const driftedPgCols = (
      (await (
        await fetch(
          `${baseUrl}/api/classification/results?connectionId=${encodeURIComponent(pgConnId)}&tableName=customers`,
          { headers: secHeaders }
        )
      ).json()) as {
        data: Array<{ columnName: string; currentClassification: string; isQuarantined: boolean }>;
      }
    ).data;
    const loyaltyCol = driftedPgCols.find((c) => c.columnName === 'pg_loyalty_tier')!;
    assert.equal(loyaltyCol.currentClassification, 'QUARANTINED');
    assert.equal(loyaltyCol.isQuarantined, true);

    const postDriftValRes = await fetch(`${baseUrl}/api/query/validate`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        connectionId: pgConnId,
        sql: 'SELECT pg_loyalty_tier FROM customers LIMIT 1',
      }),
    });
    assert.equal(postDriftValRes.status, 403);
    assert.equal(((await postDriftValRes.json()) as { code: string }).code, 'QUARANTINED_COLUMN');
  } finally {
    if (setupClient) {
      try {
        await setupClient.end();
      } catch {
        // Ignore cleanup failure
      }
    }
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
    }
    await unregisterServerSideAdapter(pgConnId);
    await unregisterServerSideAdapter(sqliteIsoConnId);
    if (containerStarted) {
      try {
        execFileSync('docker', ['rm', '-f', containerName], { stdio: 'pipe' });
      } catch {
        // Container may already be stopped/removed
      }
    }
    fs.rmSync(sqliteIsoFile, { force: true });

    const userIds = [secOfficer.id, developer.id, adminUser.id];
    metadataDb
      .prepare('DELETE FROM temporary_access_grants WHERE user_id IN (?, ?, ?)')
      .run(...userIds);
    metadataDb
      .prepare(
        'DELETE FROM access_request_decisions WHERE access_request_id IN (SELECT id FROM access_requests WHERE requester_user_id IN (?, ?, ?))'
      )
      .run(...userIds);
    metadataDb
      .prepare('DELETE FROM access_requests WHERE requester_user_id IN (?, ?, ?)')
      .run(...userIds);
    for (const polId of createdPolicyIds) {
      metadataDb.prepare('DELETE FROM policy_audit_events WHERE policy_id = ?').run(polId);
      metadataDb.prepare('DELETE FROM masking_policies WHERE id = ?').run(polId);
    }
    metadataDb
      .prepare('DELETE FROM policy_audit_events WHERE actor_username LIKE ?')
      .run(`pg142_%${suffix}%`);
    metadataDb
      .prepare('DELETE FROM column_classifications WHERE connection_id IN (?, ?, ?)')
      .run(pgConnId, sqliteIsoConnId, `pg_myiso_${suffix}`);
    metadataDb
      .prepare('DELETE FROM classification_runs WHERE connection_id IN (?, ?)')
      .run(pgConnId, sqliteIsoConnId);
    metadataDb
      .prepare('DELETE FROM pii_detection_runs WHERE connection_id IN (?, ?)')
      .run(pgConnId, sqliteIsoConnId);
    metadataDb
      .prepare('DELETE FROM schema_scans WHERE connection_id IN (?, ?)')
      .run(pgConnId, sqliteIsoConnId);
    metadataDb
      .prepare('DELETE FROM auth_login_attempts WHERE normalized_username LIKE ?')
      .run(`pg142_%${suffix}%`);
    metadataDb.prepare('DELETE FROM auth_users WHERE id IN (?, ?, ?)').run(...userIds);
  }
});
