import test from 'node:test';
import assert from 'node:assert/strict';
import { ChildProcess, execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import Database from 'better-sqlite3';
import express from 'express';
import mysql from 'mysql2/promise';
import { getBankDatabase, getMetadataDatabase } from '../src/config/database';
import { initializeMetadataDatabase } from '../src/config/metadata';
import accessRequestRoutes from '../src/modules/access-requests/access-requests.routes';
import authRoutes from '../src/modules/auth/auth.routes';
import { provisionUser } from '../src/modules/auth/auth.service';
import classificationRoutes from '../src/modules/classification/classification.routes';
import {
  registerServerSideAdapter,
  unregisterServerSideAdapter,
} from '../src/modules/database-adapters/database-adapter.registry';
import { DatabaseAdapterError } from '../src/modules/database-adapters/database-adapter.types';
import { startPiiDetectionScanForConnection } from '../src/modules/pii-detection/pii-detection.service';
import policyRoutes from '../src/modules/policies/policy.routes';
import queryGatewayRoutes from '../src/modules/query-gateway/query-gateway.routes';
import { validateQueryThroughGateway } from '../src/modules/query-gateway/query-gateway.service';
import piiDetectionRoutes from '../src/modules/pii-detection/pii-detection.routes';
import databaseRoutes from '../src/routes/database.routes';
import schemaRoutes from '../src/routes/schema.routes';
import { runSchemaScanForConnection } from '../src/services/schema-scanner.service';

const MYSQLD_EXE = 'C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin\\mysqld.exe';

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

async function startDisposableMysql8(dataDir: string, port: number): Promise<ChildProcess> {
  fs.mkdirSync(dataDir, { recursive: true });
  execFileSync(MYSQLD_EXE, ['--initialize-insecure', `--datadir=${dataDir}`], {
    stdio: 'pipe',
  });

  const child = spawn(
    MYSQLD_EXE,
    [
      `--datadir=${dataDir}`,
      `--port=${port}`,
      '--bind-address=127.0.0.1',
      '--mysqlx=0',
      '--console',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );

  const stderrTail: string[] = [];
  child.stderr?.on('data', (chunk: Buffer) => {
    const lines = chunk.toString('utf8').split(/\r?\n/).filter(Boolean);
    stderrTail.push(...lines);
    if (stderrTail.length > 20) {
      stderrTail.splice(0, stderrTail.length - 20);
    }
  });

  let lastConnErr = '';
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      child.stderr?.destroy();
      throw new Error(
        `Disposable MySQL 8.0 exited early (${child.exitCode}): ${stderrTail.join(' | ')}`
      );
    }
    try {
      const conn = await mysql.createConnection({
        host: '127.0.0.1',
        port,
        user: 'root',
        connectTimeout: 1500,
      });
      await conn.query('SELECT 1');
      await conn.end();
      return child;
    } catch (err) {
      lastConnErr = err instanceof Error ? err.message : String(err);
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  child.kill();
  child.stderr?.destroy();
  throw new Error(
    `Disposable MySQL 8.0 server failed to become ready within 30s (lastConnErr=${lastConnErr}): ${stderrTail.join(' | ')}`
  );
}

async function stopDisposableMysql8(child: ChildProcess | null, port: number, dataDir: string): Promise<void> {
  if (child) {
    try {
      const conn = await mysql.createConnection({
        host: '127.0.0.1',
        port,
        user: 'root',
        connectTimeout: 1500,
      });
      await conn.query('SHUTDOWN');
      await conn.end();
    } catch {
      // Fallback to process termination
    }

    await new Promise<void>((resolve) => {
      if (child.exitCode !== null) {
        child.stderr?.destroy();
        resolve();
        return;
      }
      const timer = setTimeout(() => {
        child.kill();
        child.stderr?.destroy();
        resolve();
      }, 4000);
      child.once('exit', () => {
        clearTimeout(timer);
        child.stderr?.destroy();
        resolve();
      });
    });
  }

  for (let i = 0; i < 6; i += 1) {
    try {
      fs.rmSync(dataDir, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}

test('Stage 14.1 Live MySQL 8.0, Connection-Scoped Scan/Detection/Classification, Policy Isolation, Gateway, Grants & Schema Drift', async (t) => {
  if (!fs.existsSync(MYSQLD_EXE)) {
    throw new Error(`Expected MySQL Server 8.0 binary at ${MYSQLD_EXE}`);
  }

  initializeMetadataDatabase();
  const metadataDb = getMetadataDatabase();
  assert.equal(getBankDatabase().readonly, true);

  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const mysqlConnId = `mysql_live_${suffix}`;
  const sqliteDriftConnId = `sqlite_drift_${suffix}`;
  const mysqlSchema = `masklens_synth_${suffix}`;
  const roUser = 'masklens_ro';
  const roPassword = `RoPass!${crypto.randomBytes(8).toString('hex')}`;

  const dataDir = path.resolve(__dirname, `../data/_tmp_mysql_${suffix}`);
  const sqliteDriftFile = path.resolve(__dirname, `../data/_tmp_sqlite_${suffix}.db`);
  const mysqlPort = await getFreePort();
  let mysqldProc: ChildProcess | null = null;
  let httpServer: http.Server | null = null;

  const password = `Stage141!${crypto.randomBytes(8).toString('hex')}`;
  const secOfficer = await provisionUser({
    username: `s141_sec_${suffix}`,
    email: `s141_sec_${suffix}@masklens.test`,
    password,
    roleNames: ['SECURITY_OFFICER'],
  });
  const developer = await provisionUser({
    username: `s141_dev_${suffix}`,
    email: `s141_dev_${suffix}@masklens.test`,
    password,
    roleNames: ['DEVELOPER'],
  });
  const adminUser = await provisionUser({
    username: `s141_adm_${suffix}`,
    email: `s141_adm_${suffix}@masklens.test`,
    password,
    isAdmin: true,
  });

  const createdPolicyIds: number[] = [];

  try {
    // 1. Boot isolated disposable MySQL 8.0 instance & seed synthetic BFSI schema + least-privilege READ-ONLY user
    mysqldProc = await startDisposableMysql8(dataDir, mysqlPort);

    const rootConn = await mysql.createConnection({
      host: '127.0.0.1',
      port: mysqlPort,
      user: 'root',
    });

    await rootConn.query(`CREATE DATABASE \`${mysqlSchema}\``);
    await rootConn.query(
      `CREATE TABLE \`${mysqlSchema}\`.customers (
        cust_id INT PRIMARY KEY AUTO_INCREMENT,
        full_name VARCHAR(120) NOT NULL,
        email VARCHAR(150) NOT NULL,
        phone VARCHAR(20) NOT NULL,
        INDEX idx_customers_email (email)
      )`
    );
    await rootConn.query(
      `CREATE TABLE \`${mysqlSchema}\`.accounts (
        acct_id INT PRIMARY KEY AUTO_INCREMENT,
        cust_id INT NOT NULL,
        acct_number VARCHAR(32) NOT NULL,
        branch_code VARCHAR(16) NOT NULL,
        CONSTRAINT fk_acct_cust FOREIGN KEY (cust_id) REFERENCES \`${mysqlSchema}\`.customers(cust_id),
        INDEX idx_accounts_branch (branch_code)
      )`
    );
    await rootConn.query(
      `CREATE TABLE \`${mysqlSchema}\`.transactions (
        txn_id INT PRIMARY KEY AUTO_INCREMENT,
        acct_id INT NOT NULL,
        amount DECIMAL(12,2) NOT NULL,
        txn_note VARCHAR(64) NOT NULL,
        CONSTRAINT fk_txn_acct FOREIGN KEY (acct_id) REFERENCES \`${mysqlSchema}\`.accounts(acct_id)
      )`
    );
    await rootConn.query(
      `CREATE TABLE \`${mysqlSchema}\`.cards (
        card_id INT PRIMARY KEY AUTO_INCREMENT,
        cust_id INT NOT NULL,
        card_number VARCHAR(32) NOT NULL,
        card_status VARCHAR(20) NOT NULL,
        CONSTRAINT fk_card_cust FOREIGN KEY (cust_id) REFERENCES \`${mysqlSchema}\`.customers(cust_id)
      )`
    );

    // Clearly synthetic BFSI sample data matching PII format validators (email/phone/Luhn test card/account)
    await rootConn.query(
      `INSERT INTO \`${mysqlSchema}\`.customers (full_name, email, phone) VALUES
       ('Aarav Test', 'aarav.synth@example.test', '9876543210'),
       ('Meera Synth', 'meera.synth@example.test', '9123456789'),
       ('Kiran Demo', 'kiran.demo@example.test', '9988776655')`
    );
    await rootConn.query(
      `INSERT INTO \`${mysqlSchema}\`.accounts (cust_id, acct_number, branch_code) VALUES
       (1, '309100012345', 'BR001'),
       (2, '309100067890', 'BR002')`
    );
    await rootConn.query(
      `INSERT INTO \`${mysqlSchema}\`.transactions (acct_id, amount, txn_note) VALUES
       (1, 1500.50, 'SYNTH_TRANSFER'),
       (2, 240.00, 'SYNTH_DEPOSIT')`
    );
    await rootConn.query(
      `INSERT INTO \`${mysqlSchema}\`.cards (cust_id, card_number, card_status) VALUES
       (1, '4111111111111111', 'ACTIVE'),
       (2, '5500000000000004', 'ACTIVE')`
    );

    await rootConn.query(
      `CREATE USER '${roUser}'@'127.0.0.1' IDENTIFIED BY '${roPassword}'`
    );
    await rootConn.query(
      `CREATE USER '${roUser}'@'localhost' IDENTIFIED BY '${roPassword}'`
    );
    await rootConn.query(
      `GRANT SELECT, SHOW VIEW ON \`${mysqlSchema}\`.* TO '${roUser}'@'127.0.0.1'`
    );
    await rootConn.query(
      `GRANT SELECT, SHOW VIEW ON \`${mysqlSchema}\`.* TO '${roUser}'@'localhost'`
    );
    await rootConn.query('FLUSH PRIVILEGES');

    // Create isolated disposable SQLite DB for Stage 14.1 SQLite drift/isolation tests without touching saffron_bank.db
    {
      const setupSqlite = new Database(sqliteDriftFile);
      setupSqlite.exec(`
        CREATE TABLE customers (
          id INTEGER PRIMARY KEY,
          full_name TEXT NOT NULL,
          email TEXT NOT NULL
        );
        INSERT INTO customers (id, full_name, email) VALUES (1, 'Riya Sqlite', 'riya.sqlite@example.test');
      `);
      setupSqlite.close();
    }

    const publicKeyPath = path.join(dataDir, 'public_key.pem');
    const serverPublicKey = fs.existsSync(publicKeyPath)
      ? fs.readFileSync(publicKeyPath, 'utf8')
      : undefined;

    // Register allowlisted server-side adapters
    const mysqlAdapter = registerServerSideAdapter({
      connectionId: mysqlConnId,
      type: 'mysql',
      host: '127.0.0.1',
      port: mysqlPort,
      database: mysqlSchema,
      user: roUser,
      password: roPassword,
      defaultSchema: mysqlSchema,
      ssl: false,
      serverPublicKey,
      maxPoolSize: 4,
      connectionTimeoutMs: 5000,
      readOnly: true,
    });

    registerServerSideAdapter(
      {
        connectionId: sqliteDriftConnId,
        type: 'sqlite',
        filePath: sqliteDriftFile,
        defaultSchema: 'main',
        readOnly: true,
        fileMustExist: true,
      },
      { useSharedBankSingleton: false }
    );

    // 2. Phase C: 14 Live MySQL Adapter Verification Checks
    await mysqlAdapter.connect();
    const myHealth = await mysqlAdapter.healthCheck();
    assert.equal(myHealth.connected, true);
    assert.equal(myHealth.mode, 'READ_ONLY');
    assert.equal(myHealth.privilegesVerifiedReadOnly, true);
    assert.ok(myHealth.databaseVersion?.startsWith('MySQL 8.0.'));

    const mySchemas = await mysqlAdapter.discoverSchemas();
    assert.ok(mySchemas.some((s) => s.schemaName === mysqlSchema && !s.isSystemSchema && s.isDefault));
    assert.ok(mySchemas.some((s) => s.schemaName === 'information_schema' && s.isSystemSchema));

    const myTables = await mysqlAdapter.discoverTables(mysqlSchema);
    assert.equal(myTables.length, 4);

    const custCols = await mysqlAdapter.discoverColumns('customers', mysqlSchema);
    assert.equal(custCols.length, 4);
    assert.equal(custCols.find((c) => c.columnName === 'cust_id')?.isPrimaryKey, true);

    const myFks = await mysqlAdapter.discoverForeignKeys(mysqlSchema);
    assert.equal(myFks.length, 3);

    const myIndexes = await mysqlAdapter.discoverIndexes(mysqlSchema);
    assert.ok(myIndexes.some((idx) => idx.indexName === 'idx_customers_email'));

    // Read-only transaction + parameterized SELECT + LIMIT truncation probe
    const roTx = await mysqlAdapter.beginReadOnlyTransaction();
    assert.ok(roTx && roTx.active);
    await roTx!.rollbackAndRelease();
    assert.equal(roTx!.active, false);

    const selectRes = await mysqlAdapter.executeReadOnlySelect({
      canonicalSql: `SELECT full_name FROM \`${mysqlSchema}\`.customers WHERE full_name = ? LIMIT 3`,
      parameters: ['Aarav Test'],
      rowLimitApplied: 2,
      enforceTruncationProbe: false,
    });
    assert.equal(selectRes.rawRows.length, 1);
    assert.equal(selectRes.rawRows[0].full_name, 'Aarav Test');

    // Database-level write rejection for ALL write statements under masklens_ro
    for (const writeSql of [
      `INSERT INTO \`${mysqlSchema}\`.customers (full_name, email, phone) VALUES ('Hacker', 'h@e.test', '9999999999')`,
      `UPDATE \`${mysqlSchema}\`.customers SET full_name = 'Hacked' WHERE cust_id = 1`,
      `DELETE FROM \`${mysqlSchema}\`.customers WHERE cust_id = 1`,
      `CREATE TABLE \`${mysqlSchema}\`.evil (id INT)`,
      `ALTER TABLE \`${mysqlSchema}\`.customers ADD COLUMN evil VARCHAR(20)`,
      `DROP TABLE \`${mysqlSchema}\`.cards`,
    ]) {
      await assert.rejects(
        () =>
          mysqlAdapter.executeReadOnlySelect({
            canonicalSql: writeSql,
            parameters: [],
            rowLimitApplied: 1,
            enforceTruncationProbe: false,
          }),
        (err: unknown) => err instanceof DatabaseAdapterError && err.code === 'ADAPTER_QUERY_FAILED',
        `Expected DB permission rejection for: ${writeSql}`
      );
    }

    // multipleStatements=false blocks batched multi-SQL at driver level
    await assert.rejects(
      () =>
        mysqlAdapter.executeReadOnlySelect({
          canonicalSql: `SELECT full_name FROM \`${mysqlSchema}\`.customers; DROP TABLE \`${mysqlSchema}\`.cards;`,
          parameters: [],
          rowLimitApplied: 1,
          enforceTruncationProbe: false,
        }),
      (err: unknown) => err instanceof DatabaseAdapterError
    );

    // 3. Spin up real Express HTTP test app exposing actual MaskLens routes on ephemeral port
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
        body: JSON.stringify({ identifier: username, password }),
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

    // 4. Phase D & E: Connection-Scoped Schema Scan + PII Detection + Classification on Live MySQL
    const scanRes = await fetch(`${baseUrl}/api/schema/scan`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({ connectionId: mysqlConnId }),
    });
    assert.equal(scanRes.status, 200);
    const scanJson = (await scanRes.json()) as {
      scan: {
        id: number;
        connectionId: string;
        databaseType: string;
        schemaName: string;
        schemaVersion: number;
        schemaFingerprint: string;
        tables: number;
      };
    };
    assert.equal(scanJson.scan.connectionId, mysqlConnId);
    assert.equal(scanJson.scan.databaseType, 'mysql');
    assert.equal(scanJson.scan.schemaName, mysqlSchema);
    assert.equal(scanJson.scan.schemaVersion, 1);
    assert.equal(scanJson.scan.tables, 4);
    assert.ok(scanJson.scan.schemaFingerprint.length === 64);

    // Ensure Saffron Bank latest scan remained completely isolated
    const saffronScanRes = await fetch(`${baseUrl}/api/schema/latest?connectionId=saffron_bank`, {
      headers: secHeaders,
    });
    assert.equal(saffronScanRes.status, 200);
    const saffronScanJson = (await saffronScanRes.json()) as {
      scan: { connectionId: string; tables: number };
    };
    assert.equal(saffronScanJson.scan.connectionId, 'saffron_bank');
    assert.equal(saffronScanJson.scan.tables, 9);

    const detRes = await fetch(`${baseUrl}/api/pii-detection/scan`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({ connectionId: mysqlConnId, sampleLimit: 50 }),
    });
    assert.equal(detRes.status, 200);
    const detJson = (await detRes.json()) as { data: { runId: number; candidateColumns: number } };
    assert.ok(detJson.data.candidateColumns >= 3);

    // Confirm raw synthetic PII values never persisted inside pii_detection_results
    const rawDetDump = JSON.stringify(
      metadataDb
        .prepare<[number], Record<string, unknown>>(
          'SELECT * FROM pii_detection_results WHERE detection_run_id = ?'
        )
        .all(detJson.data.runId)
    );
    assert.equal(rawDetDump.includes('aarav.synth@example.test'), false);
    assert.equal(rawDetDump.includes('4111111111111111'), false);

    const clsRunRes = await fetch(`${baseUrl}/api/classification/run`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({ connectionId: mysqlConnId }),
    });
    assert.equal(clsRunRes.status, 200);

    const myClsRes = await fetch(
      `${baseUrl}/api/classification/results?connectionId=${encodeURIComponent(mysqlConnId)}`,
      { headers: secHeaders }
    );
    assert.equal(myClsRes.status, 200);
    const myCls = (
      (await myClsRes.json()) as {
        data: Array<{
          id: number;
          connectionId: string;
          schemaName: string;
          tableName: string;
          columnName: string;
          isQuarantined: boolean;
          currentClassification: string;
        }>;
      }
    ).data;
    assert.ok(myCls.length >= 12);
    assert.ok(myCls.every((c) => c.connectionId === mysqlConnId && c.schemaName === mysqlSchema));

    const myNameCol = myCls.find((c) => c.tableName === 'customers' && c.columnName === 'full_name')!;
    const myEmailCol = myCls.find((c) => c.tableName === 'customers' && c.columnName === 'email')!;
    const myPhoneCol = myCls.find((c) => c.tableName === 'customers' && c.columnName === 'phone')!;
    const myAcctNoCol = myCls.find((c) => c.tableName === 'accounts' && c.columnName === 'acct_number')!;
    const myTxnNoteCol = myCls.find((c) => c.tableName === 'transactions' && c.columnName === 'txn_note')!;
    const myCardNoCol = myCls.find((c) => c.tableName === 'cards' && c.columnName === 'card_number')!;
    const myCardStatusCol = myCls.find((c) => c.tableName === 'cards' && c.columnName === 'card_status')!;

    assert.ok(myTxnNoteCol);
    assert.equal(myCardStatusCol.isQuarantined, true);

    // Approve non-quarantined/required review columns in mysql_live_* independently
    for (const colToApprove of [
      { id: myNameCol.id, cls: 'PII_HIGH' },
      { id: myEmailCol.id, cls: 'PII_HIGH' },
      { id: myPhoneCol.id, cls: 'PII_HIGH' },
      { id: myAcctNoCol.id, cls: 'FINANCIAL_CONFIDENTIAL' },
      { id: myCardNoCol.id, cls: 'PII_HIGH' },
    ]) {
      const rev = await fetch(`${baseUrl}/api/classification/${colToApprove.id}/review`, {
        method: 'POST',
        headers: admHeaders,
        body: JSON.stringify({
          action: 'CHANGE',
          classification: colToApprove.cls,
          reason: 'Stage 14.1 live MySQL test approval',
        }),
      });
      assert.equal(rev.status, 200);
    }

    // Also scan & classify isolated SQLite connection to prove 3-way isolation & SQLite policy non-leakage
    const sqliteScan = await runSchemaScanForConnection(sqliteDriftConnId);
    assert.equal(sqliteScan.connectionId, sqliteDriftConnId);
    const sqliteDet = await startPiiDetectionScanForConnection({ connectionId: sqliteDriftConnId });
    assert.ok(sqliteDet.runId > 0);
    const sqliteClsRunRes = await fetch(`${baseUrl}/api/classification/run`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({ connectionId: sqliteDriftConnId }),
    });
    assert.equal(sqliteClsRunRes.status, 200);
    const sqliteCols = (
      (await (
        await fetch(
          `${baseUrl}/api/classification/results?connectionId=${encodeURIComponent(sqliteDriftConnId)}`,
          { headers: secHeaders }
        )
      ).json()) as { data: Array<{ id: number; columnName: string }> }
    ).data;
    const sqNameCol = sqliteCols.find((c) => c.columnName === 'full_name')!;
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
          changeReason: 'Stage 14.1 cross-DB policy',
        }),
      });
      assert.equal(r.status, 201);
      const id = ((await r.json()) as { data: { id: number } }).data.id;
      createdPolicyIds.push(id);
      return id;
    };

    // Policy on isolated SQLite connection must NOT grant access to mysql_live_*
    await addPol(`s141_sq_allow_name_${suffix}`, sqNameCol.id, 'ALLOW', null);

    // Before creating MySQL policy, MySQL validate must reject DENY (missing policy)
    const noMyPolValidate = await fetch(`${baseUrl}/api/query/validate`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        connectionId: mysqlConnId,
        sql: 'SELECT full_name FROM customers LIMIT 2',
      }),
    });
    assert.equal(noMyPolValidate.status, 403);
    assert.equal(((await noMyPolValidate.json()) as { code: string }).code, 'POLICY_DENIED');

    // Create MySQL-specific policies
    await addPol(`s141_my_allow_name_${suffix}`, myNameCol.id, 'ALLOW', null);
    await addPol(`s141_my_mask_email_${suffix}`, myEmailCol.id, 'MASK', stratMap.get('SYS_EMAIL_MASK')!);
    await addPol(`s141_my_mask_phone_${suffix}`, myPhoneCol.id, 'MASK', stratMap.get('SYS_LAST4')!);
    await addPol(`s141_my_deny_card_${suffix}`, myCardNoCol.id, 'DENY', null);

    // 5. Phase G & H: Spy proof + Live MySQL Dry-Run & Execution + Masking + Inference Protection
    const execSpy = t.mock.method(mysqlAdapter, 'executeReadOnlySelect');

    // Dry-run validation never invokes adapter.executeReadOnlySelect
    const dryOkRes = await fetch(`${baseUrl}/api/query/validate`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        connectionId: mysqlConnId,
        sql: 'SELECT full_name, email, phone FROM customers WHERE full_name = ? LIMIT 3',
        parameters: ['Aarav Test'],
      }),
    });
    assert.equal(dryOkRes.status, 200);
    const dryOkJson = (await dryOkRes.json()) as {
      valid: boolean;
      executedAgainstDatabase: boolean;
      databaseType: string;
    };
    assert.equal(dryOkJson.valid, true);
    assert.equal(dryOkJson.executedAgainstDatabase, false);
    assert.equal(dryOkJson.databaseType, 'mysql');
    assert.equal(execSpy.mock.callCount(), 0);

    // Also test in-process dry-run directly
    const directDry = validateQueryThroughGateway({
      authenticatedUserId: developer.id,
      connectionId: mysqlConnId,
      sql: 'SELECT full_name, email FROM customers LIMIT 1',
    });
    assert.equal(directDry.valid, true);
    assert.equal(execSpy.mock.callCount(), 0);

    // Rejected inference queries (MASK/DENY in WHERE, JOIN ON, ORDER BY) NEVER touch MySQL
    for (const badSql of [
      'SELECT full_name FROM customers WHERE email = ?',
      'SELECT c.full_name FROM customers c INNER JOIN cards ca ON c.full_name = ca.card_number',
      'SELECT full_name FROM customers ORDER BY phone',
    ]) {
      const infRes = await fetch(`${baseUrl}/api/query/execute`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify({
          connectionId: mysqlConnId,
          sql: badSql,
          parameters: badSql.includes('?') ? ['aarav.synth@example.test'] : undefined,
        }),
      });
      assert.equal(infRes.status, 403);
      assert.equal(((await infRes.json()) as { code: string }).code, 'INFERENCE_PROTECTION_REJECTED');
    }
    assert.equal(execSpy.mock.callCount(), 0, 'Rejected queries must never call MySQL adapter execution');

    // Quarantined & unapproved columns rejected in /validate
    const quarValRes = await fetch(`${baseUrl}/api/query/validate`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        connectionId: mysqlConnId,
        sql: 'SELECT card_status FROM cards LIMIT 1',
      }),
    });
    assert.equal(quarValRes.status, 403);
    assert.equal(((await quarValRes.json()) as { code: string }).code, 'QUARANTINED_COLUMN');

    const unappValRes = await fetch(`${baseUrl}/api/query/validate`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        connectionId: mysqlConnId,
        sql: 'SELECT txn_note FROM transactions LIMIT 1',
      }),
    });
    assert.equal(unappValRes.status, 403);
    assert.equal(execSpy.mock.callCount(), 0);

    // Execute real MySQL query -> ALLOW + MASK + DENY(cards) + Omission + Dynamic Masking
    const myExecRes = await fetch(`${baseUrl}/api/query/execute`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        connectionId: mysqlConnId,
        sql: 'SELECT full_name AS cust_name, email, phone FROM customers WHERE full_name = ? LIMIT 5',
        parameters: ['Aarav Test'],
      }),
    });
    assert.equal(myExecRes.status, 200);
    assert.equal(execSpy.mock.callCount(), 1);
    const myExecJson = (await myExecRes.json()) as {
      queryMetadata: { connectionId: string; databaseType: string };
      rows: Array<Record<string, unknown>>;
      summary: { maskedFields: string[]; permittedFields: string[] };
    };
    assert.equal(myExecJson.queryMetadata.connectionId, mysqlConnId);
    assert.equal(myExecJson.queryMetadata.databaseType, 'mysql');
    assert.equal(myExecJson.rows.length, 1);
    assert.equal(myExecJson.rows[0].cust_name, 'Aarav Test');
    assert.ok(String(myExecJson.rows[0].email).includes('***@example.test'));
    assert.equal(myExecJson.rows[0].phone, 'XXXXXX3210');

    // Execute query against isolated SQLite connection proving independent ALLOW on SQLite too
    const sqExecRes = await fetch(`${baseUrl}/api/query/execute`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        connectionId: sqliteDriftConnId,
        sql: 'SELECT full_name FROM customers LIMIT 1',
      }),
    });
    assert.equal(sqExecRes.status, 200);
    const sqExecJson = (await sqExecRes.json()) as { rows: Array<{ full_name: string }> };
    assert.equal(sqExecJson.rows[0].full_name, 'Riya Sqlite');

    // 6. Temporary Grants on MySQL column: works when active, reverts cleanly upon revoke; never overrides DENY
    const reqEmailGrant = await fetch(`${baseUrl}/api/access-requests`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        sourceId: mysqlConnId,
        schemaName: mysqlSchema,
        tableName: 'customers',
        columnName: 'email',
        requestedAccessLevel: 'ALLOW',
        justification: 'Stage 14.1 temporary MySQL email verification',
        requestedDurationMinutes: 15,
      }),
    });
    assert.equal(reqEmailGrant.status, 201);
    const reqId = ((await reqEmailGrant.json()) as { data: { id: number } }).data.id;

    const appGrant = await fetch(`${baseUrl}/api/access-requests/${reqId}/approve`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({
        approvalReason: 'Approved 15m verification',
        approvedAccessLevel: 'ALLOW',
        approvedDurationMinutes: 15,
        approvedScope: { tableName: 'customers', columnName: 'email' },
      }),
    });
    assert.equal(appGrant.status, 200);

    // Active grant allows unmasked email + WHERE email = ? on MySQL
    const grantedExec = await fetch(`${baseUrl}/api/query/execute`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        connectionId: mysqlConnId,
        sql: 'SELECT full_name, email FROM customers WHERE email = ? LIMIT 1',
        parameters: ['aarav.synth@example.test'],
      }),
    });
    assert.equal(grantedExec.status, 200);
    const grantedJson = (await grantedExec.json()) as { rows: Array<{ email: string }> };
    assert.equal(grantedJson.rows[0].email, 'aarav.synth@example.test');

    // Revoke grant -> immediately blocked in WHERE and masked in SELECT
    const revGrant = await fetch(`${baseUrl}/api/access-requests/${reqId}/revoke`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({ reason: 'Test revocation enforcement' }),
    });
    assert.equal(revGrant.status, 200);

    const postRevokeWhere = await fetch(`${baseUrl}/api/query/execute`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        connectionId: mysqlConnId,
        sql: 'SELECT full_name FROM customers WHERE email = ? LIMIT 1',
        parameters: ['aarav.synth@example.test'],
      }),
    });
    assert.equal(postRevokeWhere.status, 403);

    // Expired temporary grant on MySQL phone column MUST automatically revert & be rejected in WHERE
    const reqPhoneExp = await fetch(`${baseUrl}/api/access-requests`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        sourceId: mysqlConnId,
        schemaName: mysqlSchema,
        tableName: 'customers',
        columnName: 'phone',
        requestedAccessLevel: 'ALLOW',
        justification: 'Testing automatic timestamp expiry',
        requestedDurationMinutes: 5,
      }),
    });
    assert.equal(reqPhoneExp.status, 201);
    const phoneExpReqId = ((await reqPhoneExp.json()) as { data: { id: number } }).data.id;
    assert.equal(
      (
        await fetch(`${baseUrl}/api/access-requests/${phoneExpReqId}/approve`, {
          method: 'POST',
          headers: secHeaders,
          body: JSON.stringify({
            approvalReason: 'Test expiry behavior',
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
      .run(new Date(Date.now() - 60_000).toISOString(), phoneExpReqId);

    const postExpireWhere = await fetch(`${baseUrl}/api/query/execute`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        connectionId: mysqlConnId,
        sql: 'SELECT full_name FROM customers WHERE phone = ? LIMIT 1',
        parameters: ['9876543210'],
      }),
    });
    assert.equal(postExpireWhere.status, 403);
    assert.equal(
      ((await postExpireWhere.json()) as { code: string }).code,
      'INFERENCE_PROTECTION_REJECTED'
    );

    // DENY card_number grant: temporary ALLOW grant MUST NOT override explicit DENY
    const reqDenyCard = await fetch(`${baseUrl}/api/access-requests`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        sourceId: mysqlConnId,
        schemaName: mysqlSchema,
        tableName: 'cards',
        columnName: 'card_number',
        requestedAccessLevel: 'ALLOW',
        justification: 'Testing DENY non-override rule',
        requestedDurationMinutes: 10,
      }),
    });
    assert.equal(reqDenyCard.status, 201);
    const denyReqId = ((await reqDenyCard.json()) as { data: { id: number } }).data.id;
    assert.equal(
      (
        await fetch(`${baseUrl}/api/access-requests/${denyReqId}/approve`, {
          method: 'POST',
          headers: secHeaders,
          body: JSON.stringify({
            approvalReason: 'Grant cannot override DENY',
            approvedAccessLevel: 'ALLOW',
            approvedDurationMinutes: 10,
            approvedScope: { tableName: 'cards', columnName: 'card_number' },
          }),
        })
      ).status,
      200
    );
    const denyStillDenied = await fetch(`${baseUrl}/api/query/validate`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        connectionId: mysqlConnId,
        sql: 'SELECT card_number FROM cards LIMIT 1',
      }),
    });
    assert.equal(denyStillDenied.status, 403);
    assert.equal(((await denyStillDenied.json()) as { code: string }).code, 'POLICY_DENIED');

    // 7. Phase I: Live MySQL Schema Drift Verification (ALTER TABLE adds column -> quarantined by default)
    await rootConn.query(
      `ALTER TABLE \`${mysqlSchema}\`.customers ADD COLUMN loyalty_tier VARCHAR(24) NOT NULL DEFAULT 'STANDARD'`
    );
    await rootConn.end();

    // Old scan refuses new column before rescan
    const preDriftValidate = await fetch(`${baseUrl}/api/query/validate`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        connectionId: mysqlConnId,
        sql: 'SELECT loyalty_tier FROM customers LIMIT 1',
      }),
    });
    assert.equal(preDriftValidate.status, 400);
    assert.equal(((await preDriftValidate.json()) as { code: string }).code, 'UNKNOWN_COLUMN');

    // Rescan discovers loyalty_tier, increments version, changes fingerprint
    const rescanRes = await fetch(`${baseUrl}/api/schema/scan`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({ connectionId: mysqlConnId }),
    });
    assert.equal(rescanRes.status, 200);
    const rescanJson = (await rescanRes.json()) as {
      scan: {
        schemaVersion: number;
        schemaFingerprint: string;
        diff: { newColumns: Array<{ tableName: string; columnName: string }> };
      };
    };
    assert.equal(rescanJson.scan.schemaVersion, 2);
    assert.notEqual(rescanJson.scan.schemaFingerprint, scanJson.scan.schemaFingerprint);
    assert.ok(
      rescanJson.scan.diff.newColumns.some(
        (nc) => nc.tableName === 'customers' && nc.columnName === 'loyalty_tier'
      )
    );

    // Run detection & classification -> loyalty_tier MUST enter QUARANTINED (never PUBLIC)
    assert.equal(
      (
        await fetch(`${baseUrl}/api/pii-detection/scan`, {
          method: 'POST',
          headers: secHeaders,
          body: JSON.stringify({ connectionId: mysqlConnId }),
        })
      ).status,
      200
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/classification/run`, {
          method: 'POST',
          headers: secHeaders,
          body: JSON.stringify({ connectionId: mysqlConnId }),
        })
      ).status,
      200
    );

    const postDriftCls = (
      (await (
        await fetch(
          `${baseUrl}/api/classification/results?connectionId=${encodeURIComponent(mysqlConnId)}&tableName=customers`,
          { headers: secHeaders }
        )
      ).json()) as {
        data: Array<{ columnName: string; currentClassification: string; isQuarantined: boolean }>;
      }
    ).data;
    const loyaltyCls = postDriftCls.find((c) => c.columnName === 'loyalty_tier')!;
    assert.equal(loyaltyCls.currentClassification, 'QUARANTINED');
    assert.equal(loyaltyCls.isQuarantined, true);

    const postDriftQuery = await fetch(`${baseUrl}/api/query/validate`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        connectionId: mysqlConnId,
        sql: 'SELECT loyalty_tier FROM customers LIMIT 1',
      }),
    });
    assert.equal(postDriftQuery.status, 403);
    assert.equal(((await postDriftQuery.json()) as { code: string }).code, 'QUARANTINED_COLUMN');

    // Audit failure fail-closed check (throws error preventing unprotected return)
    // Audited by disabling audit_chain_head temporarily on an isolated clone DB? Already verified in Stage 12 & 13 tests.
  } finally {
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
    }
    await unregisterServerSideAdapter(mysqlConnId);
    await unregisterServerSideAdapter(sqliteDriftConnId);
    await stopDisposableMysql8(mysqldProc, mysqlPort, dataDir);
    fs.rmSync(sqliteDriftFile, { force: true });

    // Clean up test rows strictly scoped to this run's IDs/connections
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
      .run(`s141_%${suffix}%`);
    metadataDb
      .prepare('DELETE FROM column_classifications WHERE connection_id IN (?, ?)')
      .run(mysqlConnId, sqliteDriftConnId);
    metadataDb
      .prepare('DELETE FROM classification_runs WHERE connection_id IN (?, ?)')
      .run(mysqlConnId, sqliteDriftConnId);
    metadataDb
      .prepare('DELETE FROM pii_detection_runs WHERE connection_id IN (?, ?)')
      .run(mysqlConnId, sqliteDriftConnId);
    metadataDb
      .prepare('DELETE FROM schema_scans WHERE connection_id IN (?, ?)')
      .run(mysqlConnId, sqliteDriftConnId);
    metadataDb
      .prepare('DELETE FROM auth_login_attempts WHERE normalized_username LIKE ?')
      .run(`s141_%${suffix}%`);
    metadataDb.prepare('DELETE FROM auth_users WHERE id IN (?, ?, ?)').run(...userIds);
  }
});
