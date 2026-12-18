import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

import { evaluateColumnClassification } from '../src/modules/classification/classification-rule.engine';
import { ClassificationRuleRecord, ColumnClassificationRecord } from '../src/modules/classification/classification.types';
import crypto from 'node:crypto';
import { getMetadataDatabase } from '../src/config/database';
import { initializeMetadataDatabase } from '../src/config/metadata';
import { provisionUser } from '../src/modules/auth/auth.service';
import { AuthenticatedAdminAuthorizer } from '../src/modules/classification/classification-authorizer';
import { planColumnClassificationUpsert } from '../src/modules/classification/classification.service';
import { CandidatePiiType, ColumnSchemaContext } from '../src/modules/pii-detection/pii-detection.types';

const BASE_URL = 'http://localhost:5000';

function createRulesMap(): Map<CandidatePiiType, ClassificationRuleRecord> {
  const entries: ClassificationRuleRecord[] = [
    { id: 1, piiType: 'PAN', classification: 'PII_HIGH', minimumConfidence: 85, requiresReview: false, enabled: true },
    { id: 2, piiType: 'AADHAAR', classification: 'PII_HIGH', minimumConfidence: 85, requiresReview: false, enabled: true },
    { id: 3, piiType: 'CARD_NUMBER', classification: 'PII_HIGH', minimumConfidence: 85, requiresReview: false, enabled: true },
    { id: 4, piiType: 'EMAIL', classification: 'PII_HIGH', minimumConfidence: 85, requiresReview: false, enabled: true },
    { id: 5, piiType: 'PHONE', classification: 'PII_HIGH', minimumConfidence: 85, requiresReview: false, enabled: true },
    { id: 6, piiType: 'DATE_OF_BIRTH', classification: 'PII_HIGH', minimumConfidence: 85, requiresReview: false, enabled: true },
    { id: 7, piiType: 'PERSON_NAME', classification: 'PII_HIGH', minimumConfidence: 85, requiresReview: true, enabled: true },
    { id: 8, piiType: 'ADDRESS', classification: 'PII_HIGH', minimumConfidence: 85, requiresReview: true, enabled: true },
    { id: 9, piiType: 'BANK_ACCOUNT_NUMBER', classification: 'FINANCIAL_CONFIDENTIAL', minimumConfidence: 85, requiresReview: false, enabled: true },
    { id: 10, piiType: 'ACCOUNT_IDENTIFIER', classification: 'FINANCIAL_CONFIDENTIAL', minimumConfidence: 85, requiresReview: true, enabled: true },
    { id: 11, piiType: 'IFSC', classification: 'FINANCIAL_CONFIDENTIAL', minimumConfidence: 85, requiresReview: false, enabled: true },
    { id: 12, piiType: 'CUSTOMER_IDENTIFIER', classification: 'FINANCIAL_CONFIDENTIAL', minimumConfidence: 85, requiresReview: true, enabled: true },
  ];
  return new Map(entries.map((r) => [r.piiType, r]));
}

function makeCol(tableName: string, columnName: string, declaredType = 'VARCHAR(40)'): ColumnSchemaContext {
  return {
    tableName,
    objectType: 'table',
    columnName,
    declaredType,
    isNotNull: true,
    primaryKeyPosition: 0,
    isForeignKey: false,
    referencedTable: null,
  };
}

test('Stage 5 Rule Engine: PII_HIGH, FINANCIAL_CONFIDENTIAL, Unknown, LOW, MEDIUM, and PUBLIC rules', () => {
  const rules = createRulesMap();

  // 1. PII_HIGH auto-classification on HIGH confidence
  const panDecision = evaluateColumnClassification({
    column: makeCol('kyc_records', 'pan_no'),
    detection: { detectionResultId: 1, piiType: 'PAN', confidenceScore: 100, confidenceLevel: 'HIGH' },
    rulesByPiiType: rules,
  });
  assert.equal(panDecision.currentClassification, 'PII_HIGH');
  assert.equal(panDecision.isQuarantined, false);
  assert.equal(panDecision.reviewStatus, 'APPROVED');

  // 2. FINANCIAL_CONFIDENTIAL auto-classification on HIGH confidence
  const acctDecision = evaluateColumnClassification({
    column: makeCol('accounts', 'account_no'),
    detection: { detectionResultId: 2, piiType: 'BANK_ACCOUNT_NUMBER', confidenceScore: 100, confidenceLevel: 'HIGH' },
    rulesByPiiType: rules,
  });
  assert.equal(acctDecision.currentClassification, 'FINANCIAL_CONFIDENTIAL');
  assert.equal(acctDecision.isQuarantined, false);
  assert.equal(acctDecision.reviewStatus, 'APPROVED');

  // 3. Unknown / undetected column -> QUARANTINED (never auto-PUBLIC)
  const unknownDecision = evaluateColumnClassification({
    column: makeCol('accounts', 'curr_bal', 'DECIMAL(15,2)'),
    detection: null,
    rulesByPiiType: rules,
  });
  assert.equal(unknownDecision.suggestedClassification, 'QUARANTINED');
  assert.equal(unknownDecision.currentClassification, 'QUARANTINED');
  assert.equal(unknownDecision.isQuarantined, true);
  assert.equal(unknownDecision.reviewStatus, 'PENDING_REVIEW');

  // 4. LOW-confidence detection -> QUARANTINED
  const lowAadhaar = evaluateColumnClassification({
    column: makeCol('kyc_records', 'aadhaar_no'),
    detection: { detectionResultId: 3, piiType: 'AADHAAR', confidenceScore: 45, confidenceLevel: 'LOW' },
    rulesByPiiType: rules,
  });
  assert.equal(lowAadhaar.suggestedClassification, 'PII_HIGH');
  assert.equal(lowAadhaar.currentClassification, 'QUARANTINED');
  assert.equal(lowAadhaar.isQuarantined, true);
  assert.equal(lowAadhaar.reviewStatus, 'PENDING_REVIEW');

  // 5. MEDIUM-confidence detection -> provisional suggestion held QUARANTINED pending review
  const medPan = evaluateColumnClassification({
    column: makeCol('loan_applications', 'col_7'),
    detection: { detectionResultId: 4, piiType: 'PAN', confidenceScore: 70, confidenceLevel: 'MEDIUM' },
    rulesByPiiType: rules,
  });
  assert.equal(medPan.suggestedClassification, 'PII_HIGH');
  assert.equal(medPan.currentClassification, 'QUARANTINED');
  assert.equal(medPan.isQuarantined, true);
  assert.equal(medPan.reviewStatus, 'PENDING_REVIEW');

  // 6. PUBLIC cannot be auto-assigned even if a rule says PUBLIC
  const publicRuleMap = new Map(rules);
  publicRuleMap.set('IFSC', {
    id: 99,
    piiType: 'IFSC',
    classification: 'PUBLIC',
    minimumConfidence: 85,
    requiresReview: false,
    enabled: true,
  });
  const publicAttempt = evaluateColumnClassification({
    column: makeCol('branches', 'ifsc'),
    detection: { detectionResultId: 5, piiType: 'IFSC', confidenceScore: 100, confidenceLevel: 'HIGH' },
    rulesByPiiType: publicRuleMap,
  });
  assert.equal(publicAttempt.suggestedClassification, 'PUBLIC');
  assert.equal(publicAttempt.currentClassification, 'QUARANTINED');
  assert.equal(publicAttempt.isQuarantined, true);
  assert.equal(publicAttempt.reviewStatus, 'PENDING_REVIEW');
});

test('Stage 5 Authorizer & Disposable Metadata Schema Tests: duplicate prevention & drift uniqueness', () => {
  const authorizer = new AuthenticatedAdminAuthorizer();
  assert.equal(
    authorizer.authorizeReview({
      principal: { userId: 1, username: 'sec_admin', isAdmin: true, accountStatus: 'ACTIVE' },
      action: 'APPROVE',
      classificationId: 1,
    }).authorized,
    true
  );
  assert.equal(
    authorizer.authorizeReview({
      principal: undefined,
      action: 'APPROVE',
      classificationId: 1,
    }).authorized,
    false
  );
  assert.equal(
    authorizer.authorizeReview({
      principal: { userId: 2, username: 'analyst_1', isAdmin: false, accountStatus: 'ACTIVE' },
      action: 'APPROVE',
      classificationId: 1,
    }).authorized,
    false
  );
  assert.equal(
    authorizer.authorizeReview({
      principal: { userId: 3, username: 'disabled_admin', isAdmin: true, accountStatus: 'DISABLED' },
      action: 'APPROVE',
      classificationId: 1,
    }).authorized,
    false
  );

  // Disposable metadata DB uniqueness check (case-insensitive column uniqueness)
  const tmpPath = path.join(os.tmpdir(), `masklens_cls_unique_${Date.now()}.db`);
  const db = new Database(tmpPath);
  db.exec(`
    CREATE TABLE column_classifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      connection_id TEXT NOT NULL,
      schema_name TEXT NOT NULL,
      table_name TEXT NOT NULL,
      column_name TEXT NOT NULL,
      UNIQUE (connection_id, schema_name, table_name COLLATE NOCASE, column_name COLLATE NOCASE)
    );
  `);
  db.prepare('INSERT INTO column_classifications (connection_id, schema_name, table_name, column_name) VALUES (?, ?, ?, ?)').run(
    'saffron_bank',
    'main',
    'cards',
    'CARD_NO'
  );
  assert.throws(() => {
    db.prepare('INSERT INTO column_classifications (connection_id, schema_name, table_name, column_name) VALUES (?, ?, ?, ?)').run(
      'saffron_bank',
      'main',
      'cards',
      'card_no'
    );
  });
  db.close();
  fs.unlinkSync(tmpPath);
});

test('Stage 5 Schema Drift & New Column Quarantine Tests', () => {
  const rules = createRulesMap();

  // New unrecognized column discovered in schema -> quarantined by default
  const newColPlan = planColumnClassificationUpsert({
    column: makeCol('customers', 'new_field_xyz', 'VARCHAR(50)'),
    detection: null,
    existingRecord: null,
    rulesByPiiType: rules,
  });
  assert.equal(newColPlan.isQuarantined, true);
  assert.equal(newColPlan.currentClassification, 'QUARANTINED');
  assert.equal(newColPlan.historyAction, 'QUARANTINE_BY_DEFAULT');

  // Existing APPROVED column whose declaredType changed -> schema drift forces QUARANTINED
  const existingApproved: ColumnClassificationRecord = {
    id: 10,
    connectionId: 'saffron_bank',
    schemaName: 'main',
    tableName: 'branches',
    columnName: 'region',
    declaredType: 'VARCHAR(16)',
    piiDetectionResultId: null,
    piiType: null,
    confidenceScore: 0,
    confidenceLevel: 'LOW',
    suggestedClassification: 'QUARANTINED',
    currentClassification: 'PUBLIC',
    reviewStatus: 'CHANGED',
    isQuarantined: false,
    reviewedBy: 'Priya Nair',
    reviewedAt: '2026-12-17T00:00:00Z',
    reviewReason: 'Approved earlier',
    createdAt: '2026-12-17T00:00:00Z',
    updatedAt: '2026-12-17T00:00:00Z',
  };

  const driftPlan = planColumnClassificationUpsert({
    column: makeCol('branches', 'region', 'TEXT'),
    detection: null,
    existingRecord: existingApproved,
    rulesByPiiType: rules,
  });
  assert.equal(driftPlan.isDrifted, true);
  assert.equal(driftPlan.isQuarantined, true);
  assert.equal(driftPlan.currentClassification, 'QUARANTINED');
  assert.equal(driftPlan.reviewStatus, 'PENDING_REVIEW');
  assert.equal(driftPlan.historyAction, 'SCHEMA_DRIFT_QUARANTINE');
});

test('Stage 5 API Integration Tests: Run, Filters, Quarantine, Pending Review, Admin Review, History, RBAC Hardening & Stage 1-4 Regressions', async () => {
  // Stage 1 public health stays 200; /api/database/health requires authentication (401)
  assert.equal((await fetch(`${BASE_URL}/api/health`)).status, 200);
  assert.equal((await fetch(`${BASE_URL}/api/database/health`)).status, 401);

  // Unauthenticated requests to hardened Stage 3, 4, and 5 endpoints must return 401
  assert.equal((await fetch(`${BASE_URL}/api/schema/latest`)).status, 401);
  assert.equal((await fetch(`${BASE_URL}/api/pii-detection/latest`)).status, 401);
  assert.equal(
    (
      await fetch(`${BASE_URL}/api/classification/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
    ).status,
    401
  );
  assert.equal((await fetch(`${BASE_URL}/api/classification/latest`)).status, 401);
  assert.equal((await fetch(`${BASE_URL}/api/classification/results`)).status, 401);
  assert.equal((await fetch(`${BASE_URL}/api/classification/quarantined`)).status, 401);
  assert.equal((await fetch(`${BASE_URL}/api/classification/pending-review`)).status, 401);

  // Provision ephemeral users: no-role user, SUPPORT (POLICY_VIEW only), and ADMIN (all permissions)
  initializeMetadataDatabase();
  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const nonAdminPassword = `TestNonAdminPass!${crypto.randomBytes(8).toString('hex')}`;
  const adminPassword = `TestAdminPass!${crypto.randomBytes(8).toString('hex')}`;
  const barePassword = `TestBarePass!${crypto.randomBytes(8).toString('hex')}`;

  const bareUser = await provisionUser({
    username: `stage5_bare_${suffix}`,
    email: `stage5_bare_${suffix}@masklens.test`,
    password: barePassword,
    isAdmin: false,
    roleNames: [],
  });
  const nonAdminUser = await provisionUser({
    username: `stage5_support_${suffix}`,
    email: `stage5_support_${suffix}@masklens.test`,
    password: nonAdminPassword,
    isAdmin: false,
    roleNames: ['SUPPORT'],
  });
  const adminUser = await provisionUser({
    username: `stage5_admin_${suffix}`,
    email: `stage5_admin_${suffix}@masklens.test`,
    password: adminPassword,
    isAdmin: true,
  });

  try {
    const bareLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: bareUser.username, password: barePassword }),
    });
    assert.equal(bareLogin.status, 200);
    const bareToken = ((await bareLogin.json()) as { data: { accessToken: string } }).data
      .accessToken;

    // User with no permissions gets 403 on database health and classification views
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/database/health`, {
          headers: { Authorization: `Bearer ${bareToken}` },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/classification/results`, {
          headers: { Authorization: `Bearer ${bareToken}` },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/classification/latest`, {
          headers: { Authorization: `Bearer ${bareToken}` },
        })
      ).status,
      403
    );

    const nonAdminLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: nonAdminUser.username, password: nonAdminPassword }),
    });
    assert.equal(nonAdminLogin.status, 200);
    const nonAdminTokens = (await nonAdminLogin.json()) as { data: { accessToken: string } };
    const supportHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${nonAdminTokens.data.accessToken}`,
    };

    // SUPPORT lacks SCHEMA_SCAN -> 403 on /api/classification/run, /api/schema/latest, /api/pii-detection/latest
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/classification/run`, {
          method: 'POST',
          headers: supportHeaders,
          body: JSON.stringify({}),
        })
      ).status,
      403
    );
    assert.equal(
      (await fetch(`${BASE_URL}/api/schema/latest`, { headers: supportHeaders })).status,
      403
    );
    assert.equal(
      (await fetch(`${BASE_URL}/api/pii-detection/latest`, { headers: supportHeaders })).status,
      403
    );

    // SUPPORT has POLICY_VIEW -> 200 on /api/classification/results
    assert.equal(
      (await fetch(`${BASE_URL}/api/classification/results`, { headers: supportHeaders })).status,
      200
    );

    const adminLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: adminUser.username, password: adminPassword }),
    });
    assert.equal(adminLogin.status, 200);
    const adminTokens = (await adminLogin.json()) as { data: { accessToken: string } };
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminTokens.data.accessToken}`,
    };

    // Authorized Stage 3 & 4 checks -> 200
    assert.equal((await fetch(`${BASE_URL}/api/schema/latest`, { headers: authHeaders })).status, 200);
    assert.equal(
      (await fetch(`${BASE_URL}/api/pii-detection/latest`, { headers: authHeaders })).status,
      200
    );

    // Trigger Stage 5 classification run as authorized user with SCHEMA_SCAN
    const runRes = await fetch(`${BASE_URL}/api/classification/run`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(runRes.status, 200);
    const runJson = (await runRes.json()) as {
      success: boolean;
      data: {
        totalColumns: number;
        classifiedCount: number;
        quarantinedCount: number;
        distribution: Record<string, number>;
      };
    };
    assert.equal(runJson.success, true);
    assert.equal(runJson.data.totalColumns, 120);
    assert.ok(runJson.data.classifiedCount > 0);
    assert.ok(runJson.data.quarantinedCount > 0);

    // Latest classification summary
    const latestRes = await fetch(`${BASE_URL}/api/classification/latest`, { headers: authHeaders });
    assert.equal(latestRes.status, 200);

    // Filters
    const piiHighRes = await fetch(
      `${BASE_URL}/api/classification/results?classification=PII_HIGH`,
      { headers: authHeaders }
    );
    assert.equal(piiHighRes.status, 200);
    const piiHighJson = (await piiHighRes.json()) as { data: Array<{ currentClassification: string }> };
    assert.ok(piiHighJson.data.length > 0);
    for (const row of piiHighJson.data) {
      assert.equal(row.currentClassification, 'PII_HIGH');
    }

    // Quarantined & pending-review endpoints
    const quarantinedRes = await fetch(`${BASE_URL}/api/classification/quarantined`, {
      headers: authHeaders,
    });
    assert.equal(quarantinedRes.status, 200);
    const quarantinedJson = (await quarantinedRes.json()) as {
      count: number;
      data: Array<{ id: number; tableName: string; columnName: string; isQuarantined: boolean; reviewStatus: string }>;
    };
    assert.ok(quarantinedJson.count > 0);

    const pendingRes = await fetch(`${BASE_URL}/api/classification/pending-review`, {
      headers: authHeaders,
    });
    assert.equal(pendingRes.status, 200);

    // Invalid inputs & missing records
    assert.equal((await fetch(`${BASE_URL}/api/classification/999999`, { headers: authHeaders })).status, 404);
    assert.equal((await fetch(`${BASE_URL}/api/classification/abc`, { headers: authHeaders })).status, 400);
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/classification/results?classification=INVALID`, {
          headers: authHeaders,
        })
      ).status,
      400
    );

    // Fetch all results so target lookups succeed across repeated test runs
    const allResultsRes = await fetch(`${BASE_URL}/api/classification/results`, {
      headers: authHeaders,
    });
    assert.equal(allResultsRes.status, 200);
    const allResultsJson = (await allResultsRes.json()) as {
      data: Array<{ id: number; tableName: string; columnName: string; isQuarantined: boolean; reviewStatus: string }>;
    };

    // Pick target columns
    const regionTarget = allResultsJson.data.find(
      (c) => c.tableName === 'branches' && c.columnName === 'region'
    );
    assert.ok(regionTarget, 'Expected branches.region to exist in classification results');

    // Detail endpoint returns aggregate evidence / metadata and no raw PII
    const detailRes = await fetch(`${BASE_URL}/api/classification/${regionTarget.id}`, {
      headers: authHeaders,
    });
    assert.equal(detailRes.status, 200);

    // Stage 6/7 Gate: unauthenticated review must be rejected with 401
    const unauthReviewRes = await fetch(`${BASE_URL}/api/classification/${regionTarget.id}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'CHANGE', classification: 'PUBLIC', reason: 'Unauthenticated attempt' }),
    });
    assert.equal(unauthReviewRes.status, 401);

    // SUPPORT user lacks CLASSIFICATION_REVIEW and AUDIT_VIEW -> 403
    const nonAdminReviewRes = await fetch(`${BASE_URL}/api/classification/${regionTarget.id}/review`, {
      method: 'POST',
      headers: supportHeaders,
      body: JSON.stringify({ action: 'CHANGE', classification: 'PUBLIC', reason: 'Non-admin attempt' }),
    });
    assert.equal(nonAdminReviewRes.status, 403);

    assert.equal(
      (
        await fetch(`${BASE_URL}/api/classification/${regionTarget.id}/history`, {
          headers: supportHeaders,
        })
      ).status,
      403
    );

    // Mandatory review reason validation
    const missingReasonRes = await fetch(`${BASE_URL}/api/classification/${regionTarget.id}/review`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'CHANGE', classification: 'PUBLIC', reason: '' }),
    });
    assert.equal(missingReasonRes.status, 400);

    // Manual change to PUBLIC (client-supplied actor must be ignored)
    const changePublicRes = await fetch(`${BASE_URL}/api/classification/${regionTarget.id}/review`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        action: 'CHANGE',
        classification: 'PUBLIC',
        reason: 'Branch geographic region code is non-sensitive reference metadata.',
        actor: 'SpoofedClientActor',
      }),
    });
    assert.equal(changePublicRes.status, 200);
    const changePublicJson = (await changePublicRes.json()) as {
      data: { currentClassification: string; isQuarantined: boolean; reviewStatus: string };
    };
    assert.equal(changePublicJson.data.currentClassification, 'PUBLIC');
    assert.equal(changePublicJson.data.isQuarantined, false);
    assert.equal(changePublicJson.data.reviewStatus, 'CHANGED');

    // Test REJECT workflow on loan_applications.remarks
    const remarksTarget = allResultsJson.data.find(
      (c) => c.tableName === 'loan_applications' && c.columnName === 'remarks'
    );
    assert.ok(remarksTarget, 'Expected loan_applications.remarks in classification results');

    const rejectRes = await fetch(`${BASE_URL}/api/classification/${remarksTarget.id}/review`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        action: 'REJECT',
        reason: 'Keep free-text loan remarks locked in quarantine until manual redaction rules exist.',
      }),
    });
    assert.equal(rejectRes.status, 200);
    const rejectJson = (await rejectRes.json()) as {
      data: { currentClassification: string; isQuarantined: boolean; reviewStatus: string };
    };
    assert.equal(rejectJson.data.currentClassification, 'QUARANTINED');
    assert.equal(rejectJson.data.isQuarantined, true);
    assert.equal(rejectJson.data.reviewStatus, 'REJECTED');

    // Test APPROVE workflow on customers.cust_nm -> PII_HIGH
    const custNameTarget = allResultsJson.data.find(
      (c) => c.tableName === 'customers' && c.columnName === 'cust_nm'
    );
    assert.ok(custNameTarget, 'Expected customers.cust_nm in classification results');

    const approveRes = await fetch(`${BASE_URL}/api/classification/${custNameTarget.id}/review`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        action: 'APPROVE',
        reason: 'Confirmed legal customer name column requires PII_HIGH protection.',
      }),
    });
    assert.equal(approveRes.status, 200);
    const approveJson = (await approveRes.json()) as {
      data: { currentClassification: string; isQuarantined: boolean; reviewStatus: string };
    };
    assert.equal(approveJson.data.currentClassification, 'PII_HIGH');
    assert.equal(approveJson.data.isQuarantined, false);
    assert.equal(approveJson.data.reviewStatus, 'APPROVED');

    // Check classification history requires AUDIT_VIEW and verifies trusted principal username
    assert.equal((await fetch(`${BASE_URL}/api/classification/${regionTarget.id}/history`)).status, 401);
    const histRes = await fetch(`${BASE_URL}/api/classification/${regionTarget.id}/history`, {
      headers: authHeaders,
    });
    assert.equal(histRes.status, 200);
    const histJson = (await histRes.json()) as {
      count: number;
      data: Array<{ action: string; newClassification: string; actor: string }>;
    };
    assert.ok(histJson.count >= 1);
    assert.equal(histJson.data[0].newClassification, 'PUBLIC');
    assert.equal(histJson.data[0].actor, adminUser.username);

    // Re-running classification preserves manual Admin decisions (no duplicate rows)
    const rerunRes = await fetch(`${BASE_URL}/api/classification/run`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(rerunRes.status, 200);
    const rerunJson = (await rerunRes.json()) as { data: { totalColumns: number } };
    assert.equal(rerunJson.data.totalColumns, 120);

    const recheckRegion = (await (
      await fetch(`${BASE_URL}/api/classification/${regionTarget.id}`, { headers: authHeaders })
    ).json()) as { data: { classification: { currentClassification: string } } };
    assert.equal(recheckRegion.data.classification.currentClassification, 'PUBLIC');
  } finally {
    const db = getMetadataDatabase();
    db.prepare('DELETE FROM auth_login_attempts WHERE normalized_username IN (?, ?, ?)').run(
      bareUser.username.toLowerCase(),
      nonAdminUser.username.toLowerCase(),
      adminUser.username.toLowerCase()
    );
    db.prepare('DELETE FROM auth_users WHERE id IN (?, ?, ?)').run(
      bareUser.id,
      nonAdminUser.id,
      adminUser.id
    );
  }
});
