import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { getMetadataDatabase } from '../src/config/database';
import { initializeMetadataDatabase } from '../src/config/metadata';
import { provisionUser } from '../src/modules/auth/auth.service';
import {
  computeAuditEventHash,
  normalizeAuditTimestamp,
  sanitizeAuditMetadata,
  serializeCanonicalAuditPayload,
} from '../src/modules/audit/audit-hash.engine';
import { verifyAuditChainRecords } from '../src/modules/audit/audit-verifier.engine';
import { appendAuditEvent } from '../src/modules/audit/audit.repository';
import {
  recordBestEffortAuditEvent,
  recordCriticalAuditEvent,
  verifyAuditChain,
} from '../src/modules/audit/audit.service';
import { AUDIT_CHAIN_VERSION, AUDIT_GENESIS_HASH } from '../src/modules/audit/audit.types';

const BASE_URL = 'http://localhost:5000';

function createTempAuditDb(): { dbPath: string; db: Database.Database } {
  const dbPath = path.join(
    os.tmpdir(),
    `masklens_audit_test_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.db`
  );
  const db = new Database(dbPath);
  db.pragma('busy_timeout = 5000');
  db.exec(`
    CREATE TABLE audit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chain_seq INTEGER NOT NULL UNIQUE,
      event_id TEXT NOT NULL UNIQUE,
      actor_user_id INTEGER,
      event_type TEXT NOT NULL,
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT,
      outcome TEXT NOT NULL,
      reason_code TEXT,
      request_id TEXT,
      source_ip TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      previous_hash TEXT NOT NULL,
      event_hash TEXT NOT NULL,
      chain_version TEXT NOT NULL DEFAULT '1.0'
    );
    CREATE TABLE audit_chain_head (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      last_seq INTEGER NOT NULL,
      last_event_hash TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TRIGGER trg_audit_events_no_update
    BEFORE UPDATE ON audit_events
    BEGIN
      SELECT RAISE(ABORT, 'audit_events records are append-only and cannot be modified');
    END;
    CREATE TRIGGER trg_audit_events_no_delete
    BEFORE DELETE ON audit_events
    BEGIN
      SELECT RAISE(ABORT, 'audit_events records are append-only and cannot be deleted');
    END;
    INSERT INTO audit_chain_head (id, last_seq, last_event_hash, updated_at)
    VALUES (1, 0, '${AUDIT_GENESIS_HASH}', '${new Date().toISOString()}');
  `);
  return { dbPath, db };
}

test('Stage 12 Hash Chain, Canonical Serialization, Append-Only Triggers & Tampering Detection Tests', () => {
  // 1. Canonical serialization: deterministic across key ordering, normalized timestamps, and nulls
  const h1 = computeAuditEventHash({
    chainVersion: AUDIT_CHAIN_VERSION,
    chainSeq: 1,
    eventId: 'evt-1',
    actorUserId: null,
    eventType: 'AUTH',
    action: 'LOGIN_FAILED',
    resourceType: 'AUTH_SESSION',
    resourceId: null,
    outcome: 'FAILURE',
    reasonCode: 'INVALID_CREDENTIALS',
    requestId: 'req-1',
    sourceIp: null,
    metadata: { b: 2, a: 1, nested: { z: true, y: undefined } },
    createdAt: '2026-12-17T10:00:00Z',
    previousHash: AUDIT_GENESIS_HASH,
  });
  const h2 = computeAuditEventHash({
    chainVersion: AUDIT_CHAIN_VERSION,
    chainSeq: 1,
    eventId: 'evt-1',
    actorUserId: null,
    eventType: 'AUTH',
    action: 'LOGIN_FAILED',
    resourceType: 'AUTH_SESSION',
    resourceId: null,
    outcome: 'FAILURE',
    reasonCode: 'INVALID_CREDENTIALS',
    requestId: 'req-1',
    sourceIp: null,
    metadata: { a: 1, nested: { y: undefined, z: true }, b: 2 },
    createdAt: '2026-12-17T10:00:00.000Z',
    previousHash: AUDIT_GENESIS_HASH,
  });
  assert.equal(h1, h2);
  assert.equal(normalizeAuditTimestamp('2026-12-17T10:00:00Z'), '2026-12-17T10:00:00.000Z');
  assert.ok(serializeCanonicalAuditPayload({
    chainVersion: '1.0',
    chainSeq: 1,
    eventId: 'e1',
    actorUserId: null,
    eventType: 'AUTH',
    action: 'LOGIN',
    resourceType: 'USER',
    resourceId: null,
    outcome: 'SUCCESS',
    reasonCode: null,
    requestId: null,
    sourceIp: null,
    metadata: {},
    createdAt: '2026-12-17T10:00:00Z',
    previousHash: AUDIT_GENESIS_HASH,
  }).startsWith('["1.0",1,"e1",null'));

  // Sanitization strips forbidden secret/parameter fields
  const cleanMeta = sanitizeAuditMetadata({
    table: 'customers',
    password: 'SecretPassword!',
    accessToken: 'jwt.token.val',
    parameters: ['9876543210'],
    rawRows: [{ pan: 'ABCDE1234F' }],
  });
  assert.equal(cleanMeta.table, 'customers');
  assert.equal(cleanMeta.password, '[REDACTED]');
  assert.equal(cleanMeta.accessToken, '[REDACTED]');
  assert.equal(cleanMeta.parameters, '[REDACTED]');
  assert.equal(cleanMeta.rawRows, '[REDACTED]');

  const { dbPath, db } = createTempAuditDb();
  try {
    // 2. Empty chain verification -> EMPTY
    assert.equal(verifyAuditChain(db).status, 'EMPTY');

    // 3. First event genesis hash + second event previous_hash + multi-event VALID chain
    const e1 = appendAuditEvent(
      {
        actorUserId: null,
        eventType: 'AUTH',
        action: 'LOGIN_FAILED',
        resourceType: 'AUTH_SESSION',
        outcome: 'FAILURE',
        reasonCode: 'INVALID_CREDENTIALS',
      },
      db
    );
    assert.equal(e1.chainSeq, 1);
    assert.equal(e1.previousHash, AUDIT_GENESIS_HASH);

    const e2 = appendAuditEvent(
      {
        actorUserId: 7,
        eventType: 'POLICY',
        action: 'POLICY_CREATED',
        resourceType: 'POLICY',
        resourceId: '10',
        outcome: 'SUCCESS',
      },
      db
    );
    assert.equal(e2.chainSeq, 2);
    assert.equal(e2.previousHash, e1.eventHash);

    const e3 = appendAuditEvent(
      {
        actorUserId: 7,
        eventType: 'QUERY',
        action: 'QUERY_EXECUTED',
        resourceType: 'SQL_QUERY',
        resourceId: 'branches',
        outcome: 'ALLOW',
      },
      db
    );
    assert.equal(e3.chainSeq, 3);
    assert.equal(e3.previousHash, e2.eventHash);

    const validResult = verifyAuditChain(db);
    assert.equal(validResult.status, 'VALID');
    assert.equal(validResult.totalEvents, 3);

    // 4. Append-only triggers block UPDATE & DELETE and UNIQUE blocks duplicate chain_seq
    assert.throws(() => db.prepare("UPDATE audit_events SET outcome = 'ALLOW' WHERE id = 1").run());
    assert.throws(() => db.prepare('DELETE FROM audit_events WHERE id = 1').run());
    assert.throws(() =>
      db
        .prepare(
          `INSERT INTO audit_events (chain_seq, event_id, event_type, action, resource_type, outcome, created_at, previous_hash, event_hash)
           VALUES (2, 'dup-seq', 'AUTH', 'X', 'USER', 'SUCCESS', '2026-12-17T00:00:00.000Z', '${e1.eventHash}', '${e2.eventHash}')`
        )
        .run()
    );

    // 5. Simulate out-of-band tampering checks using pure verifier & dropped triggers on disposable DB
    db.exec('DROP TRIGGER trg_audit_events_no_update; DROP TRIGGER trg_audit_events_no_delete;');

    // 5a. Modified payload detected
    db.prepare("UPDATE audit_events SET outcome = 'ALLOW' WHERE chain_seq = 2").run();
    const tamperedPayloadRes = verifyAuditChain(db);
    assert.equal(tamperedPayloadRes.status, 'INVALID');
    assert.equal(tamperedPayloadRes.failureCategory, 'EVENT_HASH_MISMATCH');
    assert.equal(tamperedPayloadRes.firstInvalidChainSeq, 2);
    db.prepare("UPDATE audit_events SET outcome = 'SUCCESS' WHERE chain_seq = 2").run();
    assert.equal(verifyAuditChain(db).status, 'VALID');

    // 5b. Modified event_hash detected
    db.prepare(`UPDATE audit_events SET event_hash = '${'a'.repeat(64)}' WHERE chain_seq = 1`).run();
    const modHashRes = verifyAuditChain(db);
    assert.equal(modHashRes.status, 'INVALID');
    assert.equal(modHashRes.failureCategory, 'EVENT_HASH_MISMATCH');
    db.prepare(`UPDATE audit_events SET event_hash = '${e1.eventHash}' WHERE chain_seq = 1`).run();

    // 5c. Broken previous_hash detected
    db.prepare(`UPDATE audit_events SET previous_hash = '${'b'.repeat(64)}' WHERE chain_seq = 2`).run();
    const brokenPrevRes = verifyAuditChain(db);
    assert.equal(brokenPrevRes.status, 'INVALID');
    assert.equal(brokenPrevRes.failureCategory, 'BROKEN_PREVIOUS_HASH');
    db.prepare(`UPDATE audit_events SET previous_hash = '${e1.eventHash}' WHERE chain_seq = 2`).run();

    // 5d. Reordered events detected via pure verifier
    const reorderedRes = verifyAuditChainRecords([e1, e3, e2], {
      id: 1,
      lastSeq: 3,
      lastEventHash: e3.eventHash,
      updatedAt: e3.createdAt,
    });
    assert.equal(reorderedRes.status, 'INVALID');
    assert.equal(reorderedRes.failureCategory, 'SEQUENCE_GAP_OR_DUPLICATE');

    // 5e. Deleted event detected (middle event deleted)
    db.prepare('DELETE FROM audit_events WHERE chain_seq = 2').run();
    const deletedMidRes = verifyAuditChain(db);
    assert.equal(deletedMidRes.status, 'INVALID');
    assert.equal(deletedMidRes.failureCategory, 'SEQUENCE_GAP_OR_DUPLICATE');

    // 5f. All events deleted while chain_head > 0 detected
    db.prepare('DELETE FROM audit_events').run();
    const deletedAllRes = verifyAuditChain(db);
    assert.equal(deletedAllRes.status, 'INVALID');
    assert.equal(deletedAllRes.failureCategory, 'DELETED_OR_MISSING_EVENTS');

    // 6. Failure-handling test: missing chain head throws on critical, returns null on best-effort
    db.exec('DROP TABLE audit_chain_head; DROP TABLE audit_events;');
    assert.throws(() =>
      recordCriticalAuditEvent(
        {
          eventType: 'POLICY',
          action: 'POLICY_CREATED',
          resourceType: 'POLICY',
          outcome: 'SUCCESS',
        },
        db
      )
    );
    assert.equal(
      recordBestEffortAuditEvent(
        {
          eventType: 'QUERY',
          action: 'QUERY_REJECTED',
          resourceType: 'SQL_QUERY',
          outcome: 'REJECTED',
        },
        db
      ),
      null
    );
  } finally {
    db.close();
    fs.unlinkSync(dbPath);
  }
});

test('Stage 12 Concurrent Audit Writes Test: multi-connection BEGIN IMMEDIATE serialization', async () => {
  const { dbPath, db } = createTempAuditDb();
  const dbConn2 = new Database(dbPath);
  dbConn2.pragma('busy_timeout = 5000');

  try {
    const writes: Promise<void>[] = [];
    for (let i = 0; i < 12; i += 1) {
      writes.push(
        new Promise((resolve) => {
          setImmediate(() => {
            const targetConn = i % 2 === 0 ? db : dbConn2;
            appendAuditEvent(
              {
                actorUserId: i + 1,
                eventType: 'QUERY',
                action: 'QUERY_EXECUTED',
                resourceType: 'SQL_QUERY',
                resourceId: 'branches',
                outcome: 'ALLOW',
                metadata: { batchIdx: i },
              },
              targetConn
            );
            resolve();
          });
        })
      );
    }

    await Promise.all(writes);

    const verified = verifyAuditChain(db);
    assert.equal(verified.status, 'VALID');
    assert.equal(verified.totalEvents, 12);
    assert.equal(verified.headSequence, 12);
  } finally {
    dbConn2.close();
    db.close();
    fs.unlinkSync(dbPath);
  }
});

test('Stage 12 API & End-to-End Integration Tests: RBAC, Pagination/Filters, Live Chain & Verification', async () => {
  initializeMetadataDatabase();
  const db = getMetadataDatabase();

  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const password = `AudInt!${crypto.randomBytes(8).toString('hex')}`;

  const secOfficer = await provisionUser({
    username: `aud_secoff_${suffix}`,
    email: `aud_secoff_${suffix}@masklens.test`,
    password,
    roleNames: ['SECURITY_OFFICER'],
  });
  const developer = await provisionUser({
    username: `aud_dev_${suffix}`,
    email: `aud_dev_${suffix}@masklens.test`,
    password,
    roleNames: ['DEVELOPER'],
  });
  const auditor = await provisionUser({
    username: `aud_auditor_${suffix}`,
    email: `aud_auditor_${suffix}@masklens.test`,
    password,
    roleNames: ['AUDITOR'],
  });
  const auditViewOnlyRoleName = `AUDIT_VIEW_ONLY_${suffix}`;
  db.prepare('INSERT INTO rbac_roles (name, description, is_system) VALUES (?, ?, 0)').run(
    auditViewOnlyRoleName,
    'Custom role with AUDIT_VIEW only (no AUDIT_VERIFY)'
  );
  const customRoleId = (
    db.prepare<[string], { id: number }>('SELECT id FROM rbac_roles WHERE name = ? LIMIT 1').get(
      auditViewOnlyRoleName
    ) as { id: number }
  ).id;
  const auditViewPermId = (
    db.prepare<[string], { id: number }>('SELECT id FROM rbac_permissions WHERE code = ? LIMIT 1').get(
      'AUDIT_VIEW'
    ) as { id: number }
  ).id;
  db.prepare(
    'INSERT INTO rbac_role_permissions (role_id, permission_id, assigned_by) VALUES (?, ?, ?)'
  ).run(customRoleId, auditViewPermId, 'TEST_SETUP');
  const auditViewOnlyUser = await provisionUser({
    username: `aud_viewonly_${suffix}`,
    email: `aud_viewonly_${suffix}@masklens.test`,
    password,
    roleNames: [auditViewOnlyRoleName],
  });

  const createdPolicyIds: number[] = [];

  async function loginAs(username: string): Promise<string> {
    const res = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: username, password }),
    });
    assert.equal(res.status, 200);
    return ((await res.json()) as { data: { accessToken: string } }).data.accessToken;
  }

  try {
    // 1. Unauthenticated audit endpoints -> 401
    assert.equal((await fetch(`${BASE_URL}/api/audit/events`)).status, 401);
    assert.equal((await fetch(`${BASE_URL}/api/audit/events/1`)).status, 401);
    assert.equal((await fetch(`${BASE_URL}/api/audit/verify`)).status, 401);

    // 2. Failed login event recorded safely
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: developer.username, password: 'WrongPassword!999' }),
        })
      ).status,
      401
    );

    const secToken = await loginAs(secOfficer.username);
    const devToken = await loginAs(developer.username);
    const audToken = await loginAs(auditor.username);
    const viewOnlyToken = await loginAs(auditViewOnlyUser.username);

    const secHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${secToken}` };
    const devHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` };
    const audHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${audToken}` };
    const viewOnlyHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${viewOnlyToken}`,
    };

    // 3. DEVELOPER lacks AUDIT_VIEW/AUDIT_VERIFY -> 403; AUDIT_VIEW-only user can list events (200) but CANNOT verify chain (403)
    assert.equal((await fetch(`${BASE_URL}/api/audit/events`, { headers: devHeaders })).status, 403);
    assert.equal((await fetch(`${BASE_URL}/api/audit/verify`, { headers: devHeaders })).status, 403);
    assert.equal(
      (await fetch(`${BASE_URL}/api/audit/events`, { headers: viewOnlyHeaders })).status,
      200
    );
    assert.equal(
      (await fetch(`${BASE_URL}/api/audit/verify`, { headers: viewOnlyHeaders })).status,
      403
    );

    // 4. Trigger classification review, policy lifecycle, allowed query, rejected query, and inference rejection
    const clsBranches = (
      (await (
        await fetch(`${BASE_URL}/api/classification/results?tableName=branches`, {
          headers: secHeaders,
        })
      ).json()) as { data: Array<{ id: number; columnName: string }> }
    ).data;
    const regionCol = clsBranches.find((c) => c.columnName === 'region')!;
    const branchEmailCol = clsBranches.find((c) => c.columnName === 'branch_email')!;

    assert.equal(
      (
        await fetch(`${BASE_URL}/api/classification/${regionCol.id}/review`, {
          method: 'POST',
          headers: secHeaders,
          body: JSON.stringify({
            action: 'CHANGE',
            classification: 'PUBLIC',
            reason: 'Stage 12 audit review integration verification.',
          }),
        })
      ).status,
      200
    );

    const devRoleId = db
      .prepare<[], { id: number }>("SELECT id FROM rbac_roles WHERE name = 'DEVELOPER'")
      .get()!.id;
    const emailStratId = db
      .prepare<[], { id: number }>("SELECT id FROM masking_strategies WHERE strategy_name = 'SYS_EMAIL_MASK'")
      .get()!.id;

    const polCreateRes = await fetch(`${BASE_URL}/api/policies`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({
        policyName: `aud_allow_region_${suffix}`,
        roleId: devRoleId,
        columnClassificationId: regionCol.id,
        accessType: 'ALLOW',
        policyStatus: 'ACTIVE',
        changeReason: 'Stage 12 policy audit test',
      }),
    });
    assert.equal(polCreateRes.status, 201);
    createdPolicyIds.push(((await polCreateRes.json()) as { data: { id: number } }).data.id);

    const polMaskRes = await fetch(`${BASE_URL}/api/policies`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({
        policyName: `aud_mask_email_${suffix}`,
        roleId: devRoleId,
        columnClassificationId: branchEmailCol.id,
        accessType: 'MASK',
        maskingStrategyId: emailStratId,
        policyStatus: 'ACTIVE',
        changeReason: 'Stage 12 inference audit test',
      }),
    });
    assert.equal(polMaskRes.status, 201);
    createdPolicyIds.push(((await polMaskRes.json()) as { data: { id: number } }).data.id);

    // Allowed parameterized query
    const secretParamMarker = 'SECRET_PARAM_MARKER_8812';
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/query/execute`, {
          method: 'POST',
          headers: devHeaders,
          body: JSON.stringify({
            sql: 'SELECT region FROM branches WHERE region = ? LIMIT 1',
            parameters: [secretParamMarker],
          }),
        })
      ).status,
      200
    );

    // Rejected invalid SQL query
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/query/execute`, {
          method: 'POST',
          headers: devHeaders,
          body: JSON.stringify({ sql: 'DROP TABLE branches' }),
        })
      ).status,
      400
    );

    // Rejected inference protection query
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/query/execute`, {
          method: 'POST',
          headers: devHeaders,
          body: JSON.stringify({
            sql: 'SELECT region FROM branches WHERE branch_email = ? LIMIT 1',
            parameters: ['secret.p.marker@bank.test'],
          }),
        })
      ).status,
      403
    );

    // 5. AUDITOR queries /api/audit/events with pagination & filters
    const listRes = await fetch(`${BASE_URL}/api/audit/events?page=1&limit=10`, {
      headers: audHeaders,
    });
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as {
      page: number;
      limit: number;
      total: number;
      count: number;
      data: Array<{
        id: number;
        eventType: string;
        action: string;
        outcome: string;
        eventHash: string;
        previousHash: string;
      }>;
    };
    assert.equal(listJson.page, 1);
    assert.equal(listJson.limit, 10);
    assert.ok(listJson.total >= 6);
    assert.ok(listJson.count <= 10);

    // Filter by actorUserId + eventType
    const queryEvtsRes = await fetch(
      `${BASE_URL}/api/audit/events?eventType=QUERY&actorUserId=${developer.id}`,
      { headers: audHeaders }
    );
    assert.equal(queryEvtsRes.status, 200);
    const queryEvtsJson = (await queryEvtsRes.json()) as {
      data: Array<{ action: string; outcome: string }>;
    };
    const qActions = new Set(queryEvtsJson.data.map((e) => e.action));
    assert.ok(qActions.has('QUERY_EXECUTED'));
    assert.ok(qActions.has('QUERY_REJECTED'));

    // Filter by INFERENCE_PROTECTION
    const infEvtsRes = await fetch(
      `${BASE_URL}/api/audit/events?eventType=INFERENCE_PROTECTION&outcome=REJECTED`,
      { headers: audHeaders }
    );
    assert.equal(infEvtsRes.status, 200);
    assert.ok(((await infEvtsRes.json()) as { data: unknown[] }).data.length >= 1);

    // Sensitive data exclusion check: parameters & password must NEVER appear in audit records
    const serializedAudit = JSON.stringify(listJson.data) + JSON.stringify(queryEvtsJson.data);
    assert.equal(serializedAudit.includes(secretParamMarker), false);
    assert.equal(serializedAudit.includes('WrongPassword!999'), false);
    assert.equal(serializedAudit.includes(password), false);

    // Single event lookup & error cases
    const firstId = listJson.data[0].id;
    assert.equal(
      (await fetch(`${BASE_URL}/api/audit/events/${firstId}`, { headers: audHeaders })).status,
      200
    );
    assert.equal(
      (await fetch(`${BASE_URL}/api/audit/events/99999999`, { headers: audHeaders })).status,
      404
    );
    assert.equal(
      (await fetch(`${BASE_URL}/api/audit/events/badid`, { headers: audHeaders })).status,
      400
    );

    // 6. Verify entire live hash chain via GET /api/audit/verify
    const verifyRes = await fetch(`${BASE_URL}/api/audit/verify`, { headers: audHeaders });
    assert.equal(verifyRes.status, 200);
    const verifyJson = (await verifyRes.json()) as {
      data: { status: string; totalEvents: number; headSequence: number };
    };
    assert.equal(verifyJson.data.status, 'VALID');
    assert.ok(verifyJson.data.totalEvents >= 6);

    // Re-verifying after CHAIN_VERIFIED was logged must remain VALID
    const verifyRes2 = await fetch(`${BASE_URL}/api/audit/verify`, { headers: audHeaders });
    assert.equal(verifyRes2.status, 200);
    const verifyJson2 = (await verifyRes2.json()) as {
      data: { status: string; totalEvents: number };
    };
    assert.equal(verifyJson2.data.status, 'VALID');
    assert.ok(verifyJson2.data.totalEvents >= verifyJson.data.totalEvents + 1);
  } finally {
    for (const polId of createdPolicyIds) {
      db.prepare('DELETE FROM policy_audit_events WHERE policy_id = ?').run(polId);
      db.prepare('DELETE FROM masking_policies WHERE id = ?').run(polId);
    }
    db.prepare('DELETE FROM policy_audit_events WHERE actor_username LIKE ?').run(`aud_%${suffix}%`);
    db.prepare('DELETE FROM auth_login_attempts WHERE normalized_username LIKE ?').run(
      `aud_%${suffix}%`
    );
    db.prepare('DELETE FROM auth_users WHERE id IN (?, ?, ?)').run(
      secOfficer.id,
      developer.id,
      auditor.id
    );
  }
});
