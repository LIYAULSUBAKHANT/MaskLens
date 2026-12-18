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
import { UnauthorizedError } from '../src/modules/auth/auth.service';
import {
  approveAccessRequest,
  rejectAccessRequest,
  submitAccessRequest,
} from '../src/modules/access-requests/access-requests.service';
import { applyTemporaryAccessGrantIfEligible } from '../src/modules/policies/policy.service';
import { PolicyColumnContext, PolicyDecision } from '../src/modules/policies/policy.types';
import { AUDIT_GENESIS_HASH } from '../src/modules/audit/audit.types';
import { ScanConflictError } from '../src/services/schema-scanner.service';

const BASE_URL = 'http://localhost:5000';

function createTempAccessRequestDb(): { dbPath: string; db: Database.Database } {
  const dbPath = path.join(
    os.tmpdir(),
    `masklens_ar_test_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.db`
  );
  const db = new Database(dbPath);
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.exec(`
    CREATE TABLE auth_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      account_status TEXT NOT NULL DEFAULT 'ACTIVE',
      is_admin INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE rbac_roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE
    );
    CREATE TABLE rbac_permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE
    );
    CREATE TABLE rbac_user_roles (
      user_id INTEGER NOT NULL,
      role_id INTEGER NOT NULL,
      PRIMARY KEY (user_id, role_id)
    );
    CREATE TABLE rbac_role_permissions (
      role_id INTEGER NOT NULL,
      permission_id INTEGER NOT NULL,
      PRIMARY KEY (role_id, permission_id)
    );
    CREATE TABLE schema_scans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      status TEXT NOT NULL
    );
    CREATE TABLE schema_tables (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scan_id INTEGER NOT NULL,
      table_name TEXT NOT NULL
    );
    CREATE TABLE schema_columns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      table_id INTEGER NOT NULL,
      column_name TEXT NOT NULL
    );
    CREATE TABLE column_classifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      connection_id TEXT NOT NULL,
      schema_name TEXT NOT NULL,
      table_name TEXT NOT NULL,
      column_name TEXT NOT NULL,
      current_classification TEXT NOT NULL,
      review_status TEXT NOT NULL,
      is_quarantined INTEGER NOT NULL
    );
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
    CREATE TABLE access_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      requester_user_id INTEGER NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
      resource_type TEXT NOT NULL DEFAULT 'COLUMN',
      source_id TEXT NOT NULL DEFAULT 'saffron_bank',
      schema_name TEXT NOT NULL DEFAULT 'main',
      table_name TEXT NOT NULL,
      column_name TEXT NOT NULL,
      column_classification_id INTEGER NOT NULL REFERENCES column_classifications(id),
      requested_access_level TEXT NOT NULL,
      justification TEXT NOT NULL,
      supporting_context TEXT,
      requested_duration_minutes INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE access_request_decisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      access_request_id INTEGER NOT NULL UNIQUE REFERENCES access_requests(id) ON DELETE CASCADE,
      approver_user_id INTEGER NOT NULL REFERENCES auth_users(id),
      decision TEXT NOT NULL,
      approval_reason TEXT NOT NULL,
      approved_scope_json TEXT NOT NULL,
      decided_at TEXT NOT NULL
    );
    CREATE TABLE temporary_access_grants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      access_request_id INTEGER NOT NULL UNIQUE REFERENCES access_requests(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
      column_classification_id INTEGER NOT NULL REFERENCES column_classifications(id),
      resource_scope_json TEXT NOT NULL,
      access_level TEXT NOT NULL,
      granted_by INTEGER NOT NULL REFERENCES auth_users(id),
      starts_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      revoked_by INTEGER,
      revocation_reason TEXT,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX idx_unique_pending_access_req ON access_requests (requester_user_id, column_classification_id) WHERE status = 'PENDING';
    CREATE UNIQUE INDEX idx_unique_active_temp_grant ON temporary_access_grants (user_id, column_classification_id) WHERE status = 'ACTIVE';

    INSERT INTO audit_chain_head (id, last_seq, last_event_hash, updated_at) VALUES (1, 0, '${AUDIT_GENESIS_HASH}', '${new Date().toISOString()}');
    INSERT INTO auth_users (id, username, email, password_hash, account_status) VALUES (1, 'emp1', 'emp1@b.test', 'h', 'ACTIVE');
    INSERT INTO auth_users (id, username, email, password_hash, account_status) VALUES (2, 'approver1', 'app1@b.test', 'h', 'ACTIVE');
    INSERT INTO auth_users (id, username, email, password_hash, account_status) VALUES (3, 'disabled1', 'dis1@b.test', 'h', 'DISABLED');
    INSERT INTO rbac_roles (id, name) VALUES (1, 'SECURITY_OFFICER');
    INSERT INTO rbac_permissions (id, code) VALUES (1, 'POLICY_MANAGE');
    INSERT INTO rbac_role_permissions (role_id, permission_id) VALUES (1, 1);
    INSERT INTO rbac_user_roles (user_id, role_id) VALUES (2, 1);
    INSERT INTO schema_scans (id, status) VALUES (1, 'COMPLETED');
    INSERT INTO schema_tables (id, scan_id, table_name) VALUES (1, 1, 'customers');
    INSERT INTO schema_columns (id, table_id, column_name) VALUES (1, 1, 'mob_no');
    INSERT INTO column_classifications (id, connection_id, schema_name, table_name, column_name, current_classification, review_status, is_quarantined)
      VALUES (1, 'saffron_bank', 'main', 'customers', 'mob_no', 'PII_HIGH', 'APPROVED', 0);
  `);
  return { dbPath, db };
}

test('Stage 13 Isolated Workflow Tests: Inactive User, Concurrency, Audit Rollback on Failure & Non-Override Rules', async () => {
  const { dbPath, db } = createTempAccessRequestDb();
  const dbConn2 = new Database(dbPath);
  dbConn2.pragma('busy_timeout = 5000');

  try {
    // 1. Inactive user rejected
    assert.throws(
      () =>
        submitAccessRequest(
          {
            actor: { userId: 3, username: 'disabled1' },
            connectionId: 'saffron_bank',
            tableName: 'customers',
            columnName: 'mob_no',
            requestedAccessLevel: 'ALLOW',
            justification: 'Verify disabled requester rejection.',
            requestedDurationMinutes: 30,
          },
          db
        ),
      UnauthorizedError
    );

    // 2. Concurrent approval on same pending request -> exactly 1 succeeds, 1 fails with ScanConflictError
    const createdReq = submitAccessRequest(
      {
        actor: { userId: 1, username: 'emp1' },
        connectionId: 'saffron_bank',
        tableName: 'customers',
        columnName: 'mob_no',
        requestedAccessLevel: 'ALLOW',
        justification: 'Customer dispute verification #901.',
        requestedDurationMinutes: 60,
      },
      db
    );

    const results = await Promise.allSettled([
      Promise.resolve().then(() =>
        approveAccessRequest(
          {
            accessRequestId: createdReq.id,
            approver: { userId: 2, username: 'approver1' },
            approvalReason: 'Approval attempt 1',
            approvedAccessLevel: 'ALLOW',
            approvedDurationMinutes: 60,
            approvedScope: { tableName: 'customers', columnName: 'mob_no' },
          },
          db
        )
      ),
      Promise.resolve().then(() =>
        approveAccessRequest(
          {
            accessRequestId: createdReq.id,
            approver: { userId: 2, username: 'approver1' },
            approvalReason: 'Approval attempt 2',
            approvedAccessLevel: 'ALLOW',
            approvedDurationMinutes: 60,
            approvedScope: { tableName: 'customers', columnName: 'mob_no' },
          },
          dbConn2
        )
      ),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.ok(rejected[0].status === 'rejected' && rejected[0].reason instanceof ScanConflictError);

    // 3. Stage 8 Non-Override checks even with active grant concept:
    // DENY, QUARANTINED, UNAPPROVED, Missing Policy (NO_ACTIVE_POLICY_DEFAULT_DENY) NEVER elevate
    const approvedCol: PolicyColumnContext = {
      id: 1,
      connectionId: 'saffron_bank',
      schemaName: 'main',
      tableName: 'customers',
      columnName: 'mob_no',
      currentClassification: 'PII_HIGH',
      reviewStatus: 'APPROVED',
      isQuarantined: false,
    };

    const denyBase: PolicyDecision = {
      decision: 'DENY',
      roleId: '1',
      roleName: 'ANALYST',
      columnId: 'saffron_bank.main.customers.mob_no',
      tableName: 'customers',
      columnName: 'mob_no',
      classification: 'PII_HIGH',
      reasonCode: 'EXPLICIT_DENY_POLICY',
      explanation: 'Explicitly denied',
      conflictDetected: false,
      evaluatedRoles: ['ANALYST'],
      matchedPolicies: [],
    };
    assert.equal(applyTemporaryAccessGrantIfEligible(denyBase, 1, approvedCol).decision, 'DENY');

    const missingPolicyBase: PolicyDecision = {
      ...denyBase,
      reasonCode: 'NO_ACTIVE_POLICY_DEFAULT_DENY',
    };
    assert.equal(
      applyTemporaryAccessGrantIfEligible(missingPolicyBase, 1, approvedCol).decision,
      'DENY'
    );

    const quarantinedBase: PolicyDecision = {
      ...denyBase,
      decision: 'MASK',
      reasonCode: 'ACTIVE_MASK_POLICY',
    };
    assert.equal(
      applyTemporaryAccessGrantIfEligible(quarantinedBase, 1, {
        ...approvedCol,
        isQuarantined: true,
        currentClassification: 'QUARANTINED',
      }).decision,
      'MASK'
    );
    assert.equal(
      applyTemporaryAccessGrantIfEligible(quarantinedBase, 1, {
        ...approvedCol,
        reviewStatus: 'PENDING_REVIEW',
      }).decision,
      'MASK'
    );

    // 4. Audit failure prevents critical workflow mutation (atomicity rollback!)
    const reqForRollback = submitAccessRequest(
      {
        actor: { userId: 2, username: 'approver1' }, // different user since emp1 already has grant
        connectionId: 'saffron_bank',
        tableName: 'customers',
        columnName: 'mob_no',
        requestedAccessLevel: 'ALLOW',
        justification: 'Rollback test request',
        requestedDurationMinutes: 30,
      },
      db
    );
    // Drop audit_events so recordCriticalAuditEvent throws inside transaction
    db.exec('DROP TABLE audit_events;');
    assert.throws(() =>
      submitAccessRequest(
        {
          actor: { userId: 1, username: 'emp1' },
          connectionId: 'saffron_bank',
          tableName: 'customers',
          columnName: 'mob_no',
          requestedAccessLevel: 'MASK',
          justification: 'Must roll back on audit failure',
          requestedDurationMinutes: 30,
        },
        db
      )
    );
    // Verify no extra PENDING request persisted after audit failure rollback
    const pendingForEmp1 = db
      .prepare('SELECT COUNT(*) AS cnt FROM access_requests WHERE requester_user_id = 1 AND status = ?')
      .get('PENDING') as { cnt: number };
    assert.equal(pendingForEmp1.cnt, 0);

    // Rejecting reqForRollback also fails & rolls back when audit_events is unavailable
    db.prepare('INSERT INTO rbac_user_roles (user_id, role_id) VALUES (1, 1)').run();
    assert.throws(() =>
      rejectAccessRequest(
        {
          accessRequestId: reqForRollback.id,
          approver: { userId: 1, username: 'emp1' },
          reason: 'Must roll back',
        },
        db
      )
    );
    const stillPending = db
      .prepare('SELECT status FROM access_requests WHERE id = ?')
      .get(reqForRollback.id) as { status: string };
    assert.equal(stillPending.status, 'PENDING');
  } finally {
    dbConn2.close();
    db.close();
    fs.unlinkSync(dbPath);
  }
});

test('Stage 13 End-to-End API, RBAC, IDOR, Expiry, Revocation, Policy/Inference Integration & Audit Tests', async () => {
  initializeMetadataDatabase();
  const db = getMetadataDatabase();

  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const password = `AccReq!${crypto.randomBytes(8).toString('hex')}`;

  const analystA = await provisionUser({
    username: `ar_empA_${suffix}`,
    email: `ar_empA_${suffix}@masklens.test`,
    password,
    roleNames: ['ANALYST'],
  });
  const analystB = await provisionUser({
    username: `ar_empB_${suffix}`,
    email: `ar_empB_${suffix}@masklens.test`,
    password,
    roleNames: ['ANALYST'],
  });
  const secOfficer = await provisionUser({
    username: `ar_secoff_${suffix}`,
    email: `ar_secoff_${suffix}@masklens.test`,
    password,
    roleNames: ['SECURITY_OFFICER'],
  });
  const auditor = await provisionUser({
    username: `ar_aud_${suffix}`,
    email: `ar_aud_${suffix}@masklens.test`,
    password,
    roleNames: ['AUDITOR'],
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
    // 1. Unauthenticated requests rejected -> 401
    assert.equal((await fetch(`${BASE_URL}/api/access-requests`)).status, 401);
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/access-requests`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tableName: 'branches', columnName: 'branch_email' }),
        })
      ).status,
      401
    );

    const tokenA = await loginAs(analystA.username);
    const tokenB = await loginAs(analystB.username);
    const secToken = await loginAs(secOfficer.username);
    const audToken = await loginAs(auditor.username);

    const headersA = { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` };
    const headersB = { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` };
    const secHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${secToken}` };
    const audHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${audToken}` };

    // Setup active MASK policy for ANALYST on branches.branch_email, active ALLOW on branches.region,
    // and active DENY policy on branches.branch_phone
    const analystRoleId = db
      .prepare<[], { id: number }>("SELECT id FROM rbac_roles WHERE name = 'ANALYST'")
      .get()!.id;
    const emailStratId = db
      .prepare<[], { id: number }>("SELECT id FROM masking_strategies WHERE strategy_name = 'SYS_EMAIL_MASK'")
      .get()!.id;

    const clsBranches = (
      (await (
        await fetch(`${BASE_URL}/api/classification/results?tableName=branches`, {
          headers: secHeaders,
        })
      ).json()) as { data: Array<{ id: number; columnName: string; isQuarantined: boolean }> }
    ).data;

    const branchEmailCol = clsBranches.find((c) => c.columnName === 'branch_email')!;
    const branchPhoneCol = clsBranches.find((c) => c.columnName === 'branch_phone')!;
    const branchRegionCol = clsBranches.find((c) => c.columnName === 'region')!;
    const quarantinedCol = clsBranches.find((c) => c.isQuarantined)!;

    for (const cfg of [
      { name: `ar_mask_bemail_${suffix}`, colId: branchEmailCol.id, access: 'MASK', strat: emailStratId },
      { name: `ar_allow_reg_${suffix}`, colId: branchRegionCol.id, access: 'ALLOW', strat: null },
      { name: `ar_deny_bphone_${suffix}`, colId: branchPhoneCol.id, access: 'DENY', strat: null },
    ]) {
      const r = await fetch(`${BASE_URL}/api/policies`, {
        method: 'POST',
        headers: secHeaders,
        body: JSON.stringify({
          policyName: cfg.name,
          roleId: analystRoleId,
          columnClassificationId: cfg.colId,
          accessType: cfg.access,
          maskingStrategyId: cfg.strat,
          policyStatus: 'ACTIVE',
          changeReason: 'Stage 13 setup policy',
        }),
      });
      assert.equal(r.status, 201);
      createdPolicyIds.push(((await r.json()) as { data: { id: number } }).data.id);
    }

    // 2. Validation failures on submit: unknown table, unknown column, empty justification, invalid duration
    // Missing, empty, spoofed, unknown, and conflicting connectionId must be rejected (no silent fallback to saffron_bank)
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/access-requests`, {
          method: 'POST',
          headers: headersA,
          body: JSON.stringify({
            tableName: 'branches',
            columnName: 'branch_email',
            requestedAccessLevel: 'ALLOW',
            justification: 'Missing connectionId must fail closed',
            requestedDurationMinutes: 60,
          }),
        })
      ).status,
      400
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/access-requests`, {
          method: 'POST',
          headers: headersA,
          body: JSON.stringify({
            connectionId: '   ',
            tableName: 'branches',
            columnName: 'branch_email',
            requestedAccessLevel: 'ALLOW',
            justification: 'Empty connectionId must fail closed',
            requestedDurationMinutes: 60,
          }),
        })
      ).status,
      400
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/access-requests`, {
          method: 'POST',
          headers: headersA,
          body: JSON.stringify({
            connectionId: 'evil_spoof_bank',
            tableName: 'branches',
            columnName: 'branch_email',
            requestedAccessLevel: 'ALLOW',
            justification: 'Unknown connectionId must fail closed',
            requestedDurationMinutes: 60,
          }),
        })
      ).status,
      404
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/access-requests`, {
          method: 'POST',
          headers: headersA,
          body: JSON.stringify({
            connectionId: '../etc/passwd',
            tableName: 'branches',
            columnName: 'branch_email',
            requestedAccessLevel: 'ALLOW',
            justification: 'Malformed spoofed connectionId must fail closed',
            requestedDurationMinutes: 60,
          }),
        })
      ).status,
      400
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/access-requests`, {
          method: 'POST',
          headers: headersA,
          body: JSON.stringify({
            connectionId: 'saffron_bank',
            sourceId: 'other_bank',
            tableName: 'branches',
            columnName: 'branch_email',
            requestedAccessLevel: 'ALLOW',
            justification: 'Conflicting connectionId and sourceId must be rejected',
            requestedDurationMinutes: 60,
          }),
        })
      ).status,
      400
    );

    assert.equal(
      (
        await fetch(`${BASE_URL}/api/access-requests`, {
          method: 'POST',
          headers: headersA,
          body: JSON.stringify({
            connectionId: 'saffron_bank',
            tableName: 'nonexistent_table',
            columnName: 'col',
            requestedAccessLevel: 'ALLOW',
            justification: 'Valid justification text',
            requestedDurationMinutes: 60,
          }),
        })
      ).status,
      404
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/access-requests`, {
          method: 'POST',
          headers: headersA,
          body: JSON.stringify({
            connectionId: 'saffron_bank',
            tableName: 'branches',
            columnName: 'nonexistent_col',
            requestedAccessLevel: 'ALLOW',
            justification: 'Valid justification text',
            requestedDurationMinutes: 60,
          }),
        })
      ).status,
      404
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/access-requests`, {
          method: 'POST',
          headers: headersA,
          body: JSON.stringify({
            connectionId: 'saffron_bank',
            tableName: 'branches',
            columnName: 'branch_email',
            requestedAccessLevel: 'ALLOW',
            justification: '   ',
            requestedDurationMinutes: 60,
          }),
        })
      ).status,
      400
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/access-requests`, {
          method: 'POST',
          headers: headersA,
          body: JSON.stringify({
            connectionId: 'saffron_bank',
            tableName: 'branches',
            columnName: 'branch_email',
            requestedAccessLevel: 'ALLOW',
            justification: 'Valid justification text',
            requestedDurationMinutes: 9999,
          }),
        })
      ).status,
      400
    );

    // 3. Employee A submits valid request for branches.branch_email (currently MASK for ANALYST)
    const submitRes = await fetch(`${BASE_URL}/api/access-requests`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        connectionId: 'saffron_bank',
        tableName: 'branches',
        columnName: 'branch_email',
        requestedAccessLevel: 'ALLOW',
        justification: 'Investigating branch routing bounce tickets #441.',
        supportingContext: 'Ticket INC-441',
        requestedDurationMinutes: 60,
      }),
    });
    assert.equal(submitRes.status, 201);
    const submitJson = (await submitRes.json()) as {
      data: { id: number; status: string; connectionId?: string; sourceId: string };
    };
    assert.equal(submitJson.data.connectionId, 'saffron_bank');
    assert.equal(submitJson.data.sourceId, 'saffron_bank');
    const reqId = submitJson.data.id;

    // Duplicate PENDING request rejected -> 409
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/access-requests`, {
          method: 'POST',
          headers: headersA,
          body: JSON.stringify({
            connectionId: 'saffron_bank',
            tableName: 'branches',
            columnName: 'branch_email',
            requestedAccessLevel: 'ALLOW',
            justification: 'Duplicate pending request',
            requestedDurationMinutes: 30,
          }),
        })
      ).status,
      409
    );

    // 4. IDOR checks: Employee B CANNOT view Employee A's request (403), and list hides A's request
    assert.equal(
      (await fetch(`${BASE_URL}/api/access-requests/${reqId}`, { headers: headersB })).status,
      403
    );
    const listBJson = (await (
      await fetch(`${BASE_URL}/api/access-requests`, { headers: headersB })
    ).json()) as { data: Array<{ id: number }> };
    assert.equal(listBJson.data.some((r) => r.id === reqId), false);

    // Unauthorized employee B cannot approve -> 403
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/access-requests/${reqId}/approve`, {
          method: 'POST',
          headers: headersB,
          body: JSON.stringify({
            approvalReason: 'Unauthorized approval',
            approvedAccessLevel: 'ALLOW',
            approvedDurationMinutes: 30,
            approvedScope: { tableName: 'branches', columnName: 'branch_email' },
          }),
        })
      ).status,
      403
    );

    // Self-approval test: secOfficer submits their own request and tries approving it -> 403 Forbidden
    const selfReqRes = await fetch(`${BASE_URL}/api/access-requests`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({
        connectionId: 'saffron_bank',
        tableName: 'branches',
        columnName: 'branch_email',
        requestedAccessLevel: 'ALLOW',
        justification: 'Self approval must be blocked',
        requestedDurationMinutes: 30,
      }),
    });
    assert.equal(selfReqRes.status, 201);
    const selfReqId = ((await selfReqRes.json()) as { data: { id: number } }).data.id;

    assert.equal(
      (
        await fetch(`${BASE_URL}/api/access-requests/${selfReqId}/approve`, {
          method: 'POST',
          headers: secHeaders,
          body: JSON.stringify({
            approvalReason: 'Self approve attempt',
            approvedAccessLevel: 'ALLOW',
            approvedDurationMinutes: 30,
            approvedScope: { tableName: 'branches', columnName: 'branch_email' },
          }),
        })
      ).status,
      403
    );

    // 5. Reject without reason -> 400; Authorized approver rejects selfReqId -> 200 (tested via second admin or reject after creating another)
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/access-requests/${reqId}/reject`, {
          method: 'POST',
          headers: secHeaders,
          body: JSON.stringify({ reason: '' }),
        })
      ).status,
      400
    );

    // Quarantined column request cannot be approved -> 409
    const quarReqRes = await fetch(`${BASE_URL}/api/access-requests`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        connectionId: 'saffron_bank',
        tableName: 'branches',
        columnName: quarantinedCol.columnName,
        requestedAccessLevel: 'ALLOW',
        justification: 'Attempt to access quarantined column',
        requestedDurationMinutes: 30,
      }),
    });
    assert.equal(quarReqRes.status, 201);
    const quarReqId = ((await quarReqRes.json()) as { data: { id: number } }).data.id;

    assert.equal(
      (
        await fetch(`${BASE_URL}/api/access-requests/${quarReqId}/approve`, {
          method: 'POST',
          headers: secHeaders,
          body: JSON.stringify({
            approvalReason: 'Cannot approve quarantined column',
            approvedAccessLevel: 'ALLOW',
            approvedDurationMinutes: 30,
            approvedScope: { tableName: 'branches', columnName: quarantinedCol.columnName },
          }),
        })
      ).status,
      409
    );

    // Reject quarReqId cleanly -> 200
    const rejectQuarRes = await fetch(`${BASE_URL}/api/access-requests/${quarReqId}/reject`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({ reason: 'Column remains quarantined pending review.' }),
    });
    assert.equal(rejectQuarRes.status, 200);
    assert.equal(
      ((await rejectQuarRes.json()) as { data: { request: { status: string } } }).data.request
        .status,
      'REJECTED'
    );

    // 6. Approve Analyst A's branches.branch_email request & verify duplicate approval -> 409
    const approveRes = await fetch(`${BASE_URL}/api/access-requests/${reqId}/approve`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({
        approvalReason: 'Approved 60m window for ticket INC-441 investigation.',
        approvedAccessLevel: 'ALLOW',
        approvedDurationMinutes: 60,
        approvedScope: { tableName: 'branches', columnName: 'branch_email' },
      }),
    });
    assert.equal(approveRes.status, 200);
    const approveJson = (await approveRes.json()) as {
      data: {
        request: { status: string };
        grant: { id: number; status: string; accessLevel: string };
      };
    };
    assert.equal(approveJson.data.request.status, 'APPROVED');
    assert.equal(approveJson.data.grant.status, 'ACTIVE');

    assert.equal(
      (
        await fetch(`${BASE_URL}/api/access-requests/${reqId}/approve`, {
          method: 'POST',
          headers: secHeaders,
          body: JSON.stringify({
            approvalReason: 'Duplicate approval',
            approvedAccessLevel: 'ALLOW',
            approvedDurationMinutes: 60,
            approvedScope: { tableName: 'branches', columnName: 'branch_email' },
          }),
        })
      ).status,
      409
    );

    // 7. Verify Stage 8 + Stage 10/11 integration:
    // Before grant expiration/revocation: Analyst A gets ALLOW on branches.branch_email (even in WHERE!), while Analyst B still gets MASK!
    const evalARes = await fetch(`${BASE_URL}/api/policies/evaluate`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ tableName: 'branches', columnName: 'branch_email' }),
    });
    assert.equal(evalARes.status, 200);
    assert.equal(((await evalARes.json()) as { data: { decision: string } }).data.decision, 'ALLOW');

    const evalBRes = await fetch(`${BASE_URL}/api/policies/evaluate`, {
      method: 'POST',
      headers: headersB,
      body: JSON.stringify({ tableName: 'branches', columnName: 'branch_email' }),
    });
    assert.equal(evalBRes.status, 200);
    assert.equal(((await evalBRes.json()) as { data: { decision: string } }).data.decision, 'MASK');

    // Query execution for Analyst A returns unmasked branch_email and allows ORDER BY branch_email (Stage 11)
    const queryARes = await fetch(`${BASE_URL}/api/query/execute`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        sql: 'SELECT branch_email, region FROM branches ORDER BY branch_email LIMIT 1',
      }),
    });
    assert.equal(queryARes.status, 200);
    const queryAJson = (await queryARes.json()) as {
      rows: Array<{ branch_email: string }>;
      summary: { permittedFields: string[] };
    };
    assert.ok(queryAJson.summary.permittedFields.includes('branch_email'));
    assert.equal(String(queryAJson.rows[0].branch_email).includes('***@'), false);

    // 8. DENY non-override check via HTTP: even if Analyst A submits & gets DENY column grant (approve works only if MASK/ALLOW, wait: test DENY if grant existed via direct DB or approve then policy changed to DENY!)
    const phoneReqRes = await fetch(`${BASE_URL}/api/access-requests`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        connectionId: 'saffron_bank',
        tableName: 'branches',
        columnName: 'branch_phone',
        requestedAccessLevel: 'ALLOW',
        justification: 'Testing DENY non-override against policy engine',
        requestedDurationMinutes: 30,
      }),
    });
    assert.equal(phoneReqRes.status, 201);
    const phoneReqId = ((await phoneReqRes.json()) as { data: { id: number } }).data.id;
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/access-requests/${phoneReqId}/approve`, {
          method: 'POST',
          headers: secHeaders,
          body: JSON.stringify({
            approvalReason: 'Test grant alongside DENY policy',
            approvedAccessLevel: 'ALLOW',
            approvedDurationMinutes: 30,
            approvedScope: { tableName: 'branches', columnName: 'branch_phone' },
          }),
        })
      ).status,
      200
    );
    // Stage 8 evaluation STILL returns DENY because explicit DENY policy cannot be overridden!
    const evalDenyRes = await fetch(`${BASE_URL}/api/policies/evaluate`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ tableName: 'branches', columnName: 'branch_phone' }),
    });
    assert.equal(
      ((await evalDenyRes.json()) as { data: { decision: string } }).data.decision,
      'DENY'
    );

    // 9. Revocation immediately ends access (Stage 8 reverts to MASK, Stage 11 blocks WHERE/ORDER BY again!)
    const revokeRes = await fetch(`${BASE_URL}/api/access-requests/${reqId}/revoke`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({ reason: 'Incident resolved early; revoking temporary access.' }),
    });
    assert.equal(revokeRes.status, 200);
    assert.equal(
      ((await revokeRes.json()) as { data: { request: { status: string } } }).data.request.status,
      'REVOKED'
    );

    const afterRevokeEval = await fetch(`${BASE_URL}/api/policies/evaluate`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ tableName: 'branches', columnName: 'branch_email' }),
    });
    assert.equal(
      ((await afterRevokeEval.json()) as { data: { decision: string } }).data.decision,
      'MASK'
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/query/execute`, {
          method: 'POST',
          headers: headersA,
          body: JSON.stringify({ sql: 'SELECT region FROM branches ORDER BY branch_email LIMIT 1' }),
        })
      ).status,
      403
    );

    // 10. Expiry enforcement without waiting on a timer: submit & approve new grant, simulate elapsed expires_at in DB, verify immediate reversion + EXPIRED transition
    const expReqRes = await fetch(`${BASE_URL}/api/access-requests`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        connectionId: 'saffron_bank',
        tableName: 'branches',
        columnName: 'branch_email',
        requestedAccessLevel: 'ALLOW',
        justification: 'Testing deterministic timestamp expiry enforcement.',
        requestedDurationMinutes: 15,
      }),
    });
    assert.equal(expReqRes.status, 201);
    const expReqId = ((await expReqRes.json()) as { data: { id: number } }).data.id;
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/access-requests/${expReqId}/approve`, {
          method: 'POST',
          headers: secHeaders,
          body: JSON.stringify({
            approvalReason: 'Test expiry',
            approvedAccessLevel: 'ALLOW',
            approvedDurationMinutes: 15,
            approvedScope: { tableName: 'branches', columnName: 'branch_email' },
          }),
        })
      ).status,
      200
    );

    const pastIso = new Date(Date.now() - 60_000).toISOString();
    db.prepare('UPDATE temporary_access_grants SET expires_at = ? WHERE access_request_id = ?').run(
      pastIso,
      expReqId
    );

    const afterExpEval = await fetch(`${BASE_URL}/api/policies/evaluate`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ tableName: 'branches', columnName: 'branch_email' }),
    });
    assert.equal(
      ((await afterExpEval.json()) as { data: { decision: string } }).data.decision,
      'MASK'
    );

    const expDetailJson = (await (
      await fetch(`${BASE_URL}/api/access-requests/${expReqId}`, { headers: headersA })
    ).json()) as { data: { request: { status: string }; grant: { status: string } } };
    assert.equal(expDetailJson.data.request.status, 'EXPIRED');
    assert.equal(expDetailJson.data.grant.status, 'EXPIRED');

    // 11. Verify all 5 lifecycle audit events & hash chain validity
    const auditEventsJson = (await (
      await fetch(`${BASE_URL}/api/audit/events?eventType=AUDIT&limit=50`, { headers: audHeaders })
    ).json()) as { data: Array<{ action: string }> };
    const actions = new Set(auditEventsJson.data.map((e) => e.action));
    assert.ok(actions.has('ACCESS_REQUEST_CREATED'));
    assert.ok(actions.has('ACCESS_REQUEST_APPROVED'));
    assert.ok(actions.has('ACCESS_REQUEST_REJECTED'));
    assert.ok(actions.has('ACCESS_REQUEST_REVOKED'));
    assert.ok(actions.has('ACCESS_REQUEST_EXPIRED'));

    const verifyChainJson = (await (
      await fetch(`${BASE_URL}/api/audit/verify`, { headers: audHeaders })
    ).json()) as { data: { status: string } };
    assert.equal(verifyChainJson.data.status, 'VALID');
  } finally {
    for (const polId of createdPolicyIds) {
      db.prepare('DELETE FROM policy_audit_events WHERE policy_id = ?').run(polId);
      db.prepare('DELETE FROM masking_policies WHERE id = ?').run(polId);
    }
    db.prepare('DELETE FROM policy_audit_events WHERE actor_username LIKE ?').run(`ar_%${suffix}%`);
    db.prepare('DELETE FROM auth_login_attempts WHERE normalized_username LIKE ?').run(
      `ar_%${suffix}%`
    );
    // Remove test access requests (cascades decisions & temporary grants) BEFORE deleting auth_users (due to ON DELETE RESTRICT FKs)
    db.prepare(
      'DELETE FROM access_requests WHERE requester_user_id IN (?, ?, ?, ?)'
    ).run(analystA.id, analystB.id, secOfficer.id, auditor.id);
    db.prepare('DELETE FROM auth_users WHERE id IN (?, ?, ?, ?)').run(
      analystA.id,
      analystB.id,
      secOfficer.id,
      auditor.id
    );
  }
});
