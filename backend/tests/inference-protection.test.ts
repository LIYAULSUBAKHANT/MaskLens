import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { getMetadataDatabase } from '../src/config/database';
import { initializeMetadataDatabase } from '../src/config/metadata';
import { provisionUser } from '../src/modules/auth/auth.service';
import {
  evaluateInferenceProtection,
  evaluateSingleNonProjectionUsage,
} from '../src/modules/inference-protection/inference-protection.engine';
import { ResolvedNonProjectionUsage } from '../src/modules/inference-protection/inference-protection.types';
import { PolicyDecision } from '../src/modules/policies/policy.types';
import { executeQueryThroughGateway } from '../src/modules/query-gateway/query-gateway.service';
import { QueryGatewayError } from '../src/modules/query-gateway/query-gateway.types';

const BASE_URL = 'http://localhost:5000';

function makeUsage(
  clause: ResolvedNonProjectionUsage['clause'],
  tableName = 'customers',
  columnName = 'mob_no'
): ResolvedNonProjectionUsage {
  return {
    clause,
    sourceId: 'saffron_bank',
    schemaName: 'main',
    tableName,
    columnName,
    tableQualifier: null,
    rawColumnName: columnName,
  };
}

function makeDecision(overrides: Partial<PolicyDecision> = {}): PolicyDecision {
  return {
    decision: 'ALLOW',
    roleId: '6',
    roleName: 'DEVELOPER',
    columnId: 'saffron_bank.main.customers.mob_no',
    tableName: 'customers',
    columnName: 'mob_no',
    classification: 'PII_HIGH',
    policyId: '1',
    policyName: 'test_pol',
    policyVersion: 1,
    reasonCode: 'ACTIVE_ALLOW_POLICY',
    explanation: 'Allowed',
    conflictDetected: false,
    evaluatedRoles: ['DEVELOPER'],
    matchedPolicies: [],
    ...overrides,
  };
}

test('Stage 11 Pure Inference Engine Tests: ALLOW/MASK/DENY/QUARANTINED across WHERE, JOIN_ON, ORDER_BY', () => {
  // ALLOW on approved column in WHERE, JOIN_ON, ORDER_BY -> ALLOW_QUERY
  const allowAll = evaluateInferenceProtection([
    { usage: makeUsage('WHERE', 'branches', 'region'), policyDecision: makeDecision({ classification: 'PUBLIC' }) },
    { usage: makeUsage('JOIN_ON', 'branches', 'ifsc'), policyDecision: makeDecision({ classification: 'FINANCIAL_CONFIDENTIAL' }) },
    { usage: makeUsage('ORDER_BY', 'branches', 'region'), policyDecision: makeDecision({ classification: 'PUBLIC' }) },
  ]);
  assert.equal(allowAll.action, 'ALLOW_QUERY');
  assert.equal(allowAll.evaluatedColumnsCount, 3);

  // MASK in WHERE -> REJECT_QUERY (RESTRICTED_WHERE_COLUMN)
  const maskWhere = evaluateInferenceProtection([
    { usage: makeUsage('WHERE'), policyDecision: makeDecision({ decision: 'MASK' }) },
  ]);
  assert.equal(maskWhere.action, 'REJECT_QUERY');
  assert.equal(maskWhere.internalReasonCode, 'RESTRICTED_WHERE_COLUMN');

  // DENY in JOIN_ON -> REJECT_QUERY (RESTRICTED_JOIN_COLUMN)
  const denyJoin = evaluateInferenceProtection([
    { usage: makeUsage('JOIN_ON'), policyDecision: makeDecision({ decision: 'DENY', reasonCode: 'EXPLICIT_DENY_POLICY' }) },
  ]);
  assert.equal(denyJoin.action, 'REJECT_QUERY');
  assert.equal(denyJoin.internalReasonCode, 'RESTRICTED_JOIN_COLUMN');

  // MASK in ORDER_BY -> REJECT_QUERY (RESTRICTED_ORDER_BY_COLUMN)
  const maskOrder = evaluateInferenceProtection([
    { usage: makeUsage('ORDER_BY'), policyDecision: makeDecision({ decision: 'MASK' }) },
  ]);
  assert.equal(maskOrder.action, 'REJECT_QUERY');
  assert.equal(maskOrder.internalReasonCode, 'RESTRICTED_ORDER_BY_COLUMN');

  // QUARANTINED / UNAPPROVED / UNKNOWN / MISSING POLICY / INACTIVE USER -> REJECT_QUERY
  assert.equal(
    evaluateSingleNonProjectionUsage(
      makeUsage('WHERE'),
      makeDecision({ classification: 'QUARANTINED', reasonCode: 'COLUMN_QUARANTINED' })
    ).reasonCode,
    'QUARANTINED_COLUMN'
  );
  assert.equal(
    evaluateSingleNonProjectionUsage(
      makeUsage('WHERE'),
      makeDecision({ decision: 'DENY', reasonCode: 'UNAPPROVED_CLASSIFICATION' })
    ).reasonCode,
    'UNAPPROVED_CLASSIFICATION'
  );
  assert.equal(
    evaluateSingleNonProjectionUsage(
      makeUsage('WHERE'),
      makeDecision({ decision: 'DENY', reasonCode: 'UNKNOWN_OR_UNDISCOVERED_COLUMN', classification: 'UNKNOWN' })
    ).reasonCode,
    'UNKNOWN_COLUMN'
  );
  assert.equal(
    evaluateSingleNonProjectionUsage(
      makeUsage('WHERE'),
      makeDecision({ decision: 'DENY', reasonCode: 'NO_ACTIVE_POLICY_DEFAULT_DENY' })
    ).reasonCode,
    'POLICY_DENIED'
  );
  assert.equal(
    evaluateSingleNonProjectionUsage(
      makeUsage('WHERE'),
      makeDecision({ decision: 'DENY', reasonCode: 'INACTIVE_OR_MISSING_USER' })
    ).reasonCode,
    'INACTIVE_OR_MISSING_USER'
  );
  assert.equal(evaluateSingleNonProjectionUsage(makeUsage('WHERE'), null).reasonCode, 'POLICY_UNAVAILABLE');

  // Mixed ALLOW + MASK -> REJECT_QUERY
  const mixedReject = evaluateInferenceProtection([
    { usage: makeUsage('WHERE', 'branches', 'region'), policyDecision: makeDecision({ classification: 'PUBLIC' }) },
    { usage: makeUsage('WHERE', 'kyc_records', 'pan_no'), policyDecision: makeDecision({ decision: 'MASK' }) },
  ]);
  assert.equal(mixedReject.action, 'REJECT_QUERY');
  assert.equal(mixedReject.internalReasonCode, 'RESTRICTED_WHERE_COLUMN');
});

test('Stage 11 Spy & End-to-End Inference Attack Prevention Tests', async (t) => {
  initializeMetadataDatabase();
  const db = getMetadataDatabase();

  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const password = `InfProt!${crypto.randomBytes(8).toString('hex')}`;

  const secOfficer = await provisionUser({
    username: `ip_secoff_${suffix}`,
    email: `ip_secoff_${suffix}@masklens.test`,
    password,
    roleNames: ['SECURITY_OFFICER'],
  });
  const developer = await provisionUser({
    username: `ip_dev_${suffix}`,
    email: `ip_dev_${suffix}@masklens.test`,
    password,
    roleNames: ['DEVELOPER'],
  });
  const adminUser = await provisionUser({
    username: `ip_admin_${suffix}`,
    email: `ip_admin_${suffix}@masklens.test`,
    password,
    isAdmin: true,
  });
  const auditor = await provisionUser({
    username: `ip_aud_${suffix}`,
    email: `ip_aud_${suffix}@masklens.test`,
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
    const secToken = await loginAs(secOfficer.username);
    const devToken = await loginAs(developer.username);
    const adminToken = await loginAs(adminUser.username);
    const audToken = await loginAs(auditor.username);

    const secHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${secToken}` };
    const devHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` };
    const adminHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    };

    const devRoleId = db
      .prepare<[], { id: number }>("SELECT id FROM rbac_roles WHERE name = 'DEVELOPER'")
      .get()!.id;
    const stratMap = new Map(
      db
        .prepare<[], { id: number; strategy_name: string }>(
          'SELECT id, strategy_name FROM masking_strategies'
        )
        .all()
        .map((s) => [s.strategy_name, s.id])
    );

    const fetchCls = async (tableName: string) =>
      (
        (await (
          await fetch(`${BASE_URL}/api/classification/results?tableName=${tableName}`, {
            headers: secHeaders,
          })
        ).json()) as { data: Array<{ id: number; columnName: string; isQuarantined: boolean }> }
      ).data;

    const clsCustomers = await fetchCls('customers');
    const clsBranches = await fetchCls('branches');
    const clsAccounts = await fetchCls('accounts');
    const clsKyc = await fetchCls('kyc_records');

    const custNameCol = clsCustomers.find((c) => c.columnName === 'cust_nm' && !c.isQuarantined)!;
    const mobCol = clsCustomers.find((c) => c.columnName === 'mob_no' && !c.isQuarantined)!;
    const altMobCol = clsCustomers.find((c) => c.columnName === 'alt_mob' && !c.isQuarantined)!;
    const panCol = clsKyc.find((c) => c.columnName === 'pan_no' && !c.isQuarantined)!;
    const branchRegionCol = clsBranches.find((c) => c.columnName === 'region' && !c.isQuarantined)!;
    const branchEmailCol = clsBranches.find(
      (c) => c.columnName === 'branch_email' && !c.isQuarantined
    )!;
    const branchIfscCol = clsBranches.find((c) => c.columnName === 'ifsc' && !c.isQuarantined)!;
    const acctIfscCol = clsAccounts.find((c) => c.columnName === 'ifsc' && !c.isQuarantined)!;

    const createDevPol = async (
      name: string,
      colId: number,
      accessType: 'ALLOW' | 'MASK' | 'DENY',
      stratId: number | null
    ): Promise<number> => {
      const r = await fetch(`${BASE_URL}/api/policies`, {
        method: 'POST',
        headers: secHeaders,
        body: JSON.stringify({
          policyName: name,
          roleId: devRoleId,
          columnClassificationId: colId,
          accessType,
          maskingStrategyId: stratId,
          policyStatus: 'ACTIVE',
          changeReason: 'Stage 11 inference protection test',
        }),
      });
      assert.equal(r.status, 201);
      const id = ((await r.json()) as { data: { id: number } }).data.id;
      createdPolicyIds.push(id);
      return id;
    };

    await createDevPol(`ip_allow_cust_nm_${suffix}`, custNameCol.id, 'ALLOW', null);
    await createDevPol(`ip_mask_mob_${suffix}`, mobCol.id, 'MASK', stratMap.get('SYS_LAST4')!);
    await createDevPol(`ip_deny_alt_mob_${suffix}`, altMobCol.id, 'DENY', null);
    await createDevPol(`ip_mask_pan_${suffix}`, panCol.id, 'MASK', stratMap.get('SYS_LAST4')!);
    await createDevPol(`ip_allow_region_${suffix}`, branchRegionCol.id, 'ALLOW', null);
    await createDevPol(
      `ip_mask_bemail_${suffix}`,
      branchEmailCol.id,
      'MASK',
      stratMap.get('SYS_EMAIL_MASK')!
    );
    await createDevPol(`ip_allow_bifsc_${suffix}`, branchIfscCol.id, 'ALLOW', null);
    await createDevPol(`ip_mask_aifsc_${suffix}`, acctIfscCol.id, 'MASK', stratMap.get('SYS_LAST4')!);

    // 1. Spy test: rejected inference queries NEVER reach DB execution (callCount === 0)
    const dbSpy = t.mock.fn(() => ({
      rawRows: [{ branch_email: 'branch@saffronbank.test' }],
      rowLimitApplied: 5,
      truncatedByLimit: false,
      executionMs: 1,
    }));

    assert.throws(
      () =>
        executeQueryThroughGateway(
          {
            authenticatedUserId: developer.id,
            sql: 'SELECT cust_nm FROM customers WHERE mob_no = ?',
            parameters: ['9876543210'],
          },
          { executeQuery: dbSpy }
        ),
      (err: unknown) =>
        err instanceof QueryGatewayError &&
        err.code === 'INFERENCE_PROTECTION_REJECTED' &&
        err.statusCode === 403
    );
    assert.equal(dbSpy.mock.callCount(), 0, 'Rejected query must never call DB execution');

    // Also verify ORDER BY and JOIN ON rejections do not invoke DB execution
    assert.throws(
      () =>
        executeQueryThroughGateway(
          {
            authenticatedUserId: developer.id,
            sql: 'SELECT cust_nm FROM customers ORDER BY mob_no',
          },
          { executeQuery: dbSpy }
        ),
      (err: unknown) =>
        err instanceof QueryGatewayError && err.code === 'INFERENCE_PROTECTION_REJECTED'
    );
    assert.equal(dbSpy.mock.callCount(), 0);

    assert.throws(
      () =>
        executeQueryThroughGateway(
          {
            authenticatedUserId: developer.id,
            sql: 'SELECT b.region FROM accounts a INNER JOIN branches b ON a.ifsc = b.ifsc',
          },
          { executeQuery: dbSpy }
        ),
      (err: unknown) =>
        err instanceof QueryGatewayError && err.code === 'INFERENCE_PROTECTION_REJECTED'
    );
    assert.equal(dbSpy.mock.callCount(), 0);

    // Allowed non-projection column in WHERE DOES invoke DB execution once & masks SELECT projection
    const allowedSpyOut = executeQueryThroughGateway(
      {
        authenticatedUserId: developer.id,
        sql: 'SELECT branch_email, region FROM branches WHERE region = ? LIMIT 5',
        parameters: ['South'],
      },
      { executeQuery: dbSpy }
    );
    assert.equal(dbSpy.mock.callCount(), 1);
    assert.equal(allowedSpyOut.queryMetadata.inferenceProtection.status, 'ALLOW_QUERY');
    assert.equal(allowedSpyOut.rows[0].branch_email, 'b***@saffronbank.test');

    // 2. Live HTTP tests: Allowed column in WHERE + Masked column in SELECT -> 200
    const allowedHttpRes = await fetch(`${BASE_URL}/api/query/execute`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        sql: 'SELECT b.branch_email AS email, b.region FROM branches AS b WHERE b.region = ? ORDER BY b.region LIMIT 2',
        parameters: ['South'],
      }),
    });
    assert.equal(allowedHttpRes.status, 200);
    const allowedHttpJson = (await allowedHttpRes.json()) as {
      rows: Array<Record<string, unknown>>;
    };
    if (allowedHttpJson.rows.length > 0) {
      assert.ok(String(allowedHttpJson.rows[0].email).includes('***@'));
    }

    // 3. Attack Scenarios rejected via HTTP (403 INFERENCE_PROTECTION_REJECTED) without leaking sensitive details
    const blockedQueries: Array<{ label: string; sql: string; parameters?: unknown[] }> = [
      {
        label: 'WHERE MASK column (mob_no)',
        sql: 'SELECT cust_nm FROM customers WHERE mob_no = ?',
        parameters: ['9876543210'],
      },
      {
        label: 'Boolean WHERE inference (ALLOW + MASK)',
        sql: 'SELECT cust_nm FROM customers WHERE cust_nm = ? AND mob_no = ?',
        parameters: ['Arun', '9876543210'],
      },
      {
        label: 'WHERE DENY column (alt_mob)',
        sql: 'SELECT cust_nm FROM customers WHERE alt_mob = ?',
        parameters: ['9876543211'],
      },
      {
        label: 'WHERE QUARANTINED column (customer_id)',
        sql: 'SELECT cust_nm FROM customers WHERE customer_id = ?',
        parameters: [101],
      },
      {
        label: 'Table alias + qualified WHERE bypass attempt',
        sql: 'SELECT c.cust_nm FROM customers AS c WHERE c.mob_no = ?',
        parameters: ['9876543210'],
      },
      {
        label: 'JOIN ON with MASK on one side (accounts.ifsc is MASK, branches.ifsc is ALLOW)',
        sql: 'SELECT b.region FROM accounts AS a INNER JOIN branches AS b ON a.ifsc = b.ifsc LIMIT 2',
      },
      {
        label: 'JOIN ON with quarantined columns (home_branch = branch_code)',
        sql: 'SELECT c.cust_nm FROM customers c INNER JOIN branches b ON c.home_branch = b.branch_code LIMIT 2',
      },
      {
        label: 'ORDER BY MASK column (mob_no)',
        sql: 'SELECT cust_nm FROM customers ORDER BY mob_no LIMIT 2',
      },
      {
        label: 'ORDER BY QUARANTINED column (customer_id)',
        sql: 'SELECT cust_nm FROM customers ORDER BY customer_id LIMIT 2',
      },
      {
        label: 'kyc_records MASK pan_no in WHERE',
        sql: 'SELECT kyc_status FROM kyc_records WHERE pan_no = ?',
        parameters: ['ABCDE1234F'],
      },
    ];

    for (const scenario of blockedQueries) {
      const res = await fetch(`${BASE_URL}/api/query/execute`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify({
          sql: scenario.sql,
          ...(scenario.parameters ? { parameters: scenario.parameters } : {}),
        }),
      });
      assert.equal(res.status, 403, `Expected 403 for scenario: ${scenario.label}`);
      const json = (await res.json()) as { success: boolean; code: string; message: string };
      assert.equal(json.success, false);
      assert.equal(json.code, 'INFERENCE_PROTECTION_REJECTED');
      assert.equal(json.message.includes('PII_HIGH'), false);
      assert.equal(json.message.includes('9876543210'), false);
      assert.equal(json.message.includes('ABCDE1234F'), false);
    }

    // 4. ADMIN without explicit ALLOW policy cannot bypass Stage 11 inference protection
    const adminNoPolicyRes = await fetch(`${BASE_URL}/api/query/execute`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        sql: 'SELECT region FROM branches WHERE region = ? LIMIT 1',
        parameters: ['South'],
      }),
    });
    assert.equal(adminNoPolicyRes.status, 403);
    assert.equal(
      ((await adminNoPolicyRes.json()) as { code: string }).code,
      'INFERENCE_PROTECTION_REJECTED'
    );

    // 5. Unknown & ambiguous column references fail cleanly (400)
    const unknownColRes = await fetch(`${BASE_URL}/api/query/execute`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        sql: 'SELECT region FROM branches WHERE missing_column_xyz = ?',
        parameters: ['South'],
      }),
    });
    assert.equal(unknownColRes.status, 400);

    const ambigColRes = await fetch(`${BASE_URL}/api/query/execute`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        sql: 'SELECT b.region FROM accounts a INNER JOIN branches b ON a.ifsc = b.ifsc WHERE ifsc = ?',
        parameters: ['SAFF0001'],
      }),
    });
    assert.equal(ambigColRes.status, 400);

    // 6. Auth/RBAC & forged client input regressions
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/query/execute`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sql: 'SELECT region FROM branches WHERE region = ?', parameters: ['South'] }),
        })
      ).status,
      401
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/query/execute`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${audToken}` },
          body: JSON.stringify({ sql: 'SELECT region FROM branches WHERE region = ?', parameters: ['South'] }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/query/execute`, {
          method: 'POST',
          headers: devHeaders,
          body: JSON.stringify({
            sql: 'SELECT region FROM branches WHERE region = ?',
            parameters: ['South'],
            roles: ['ADMIN'],
          }),
        })
      ).status,
      400
    );

    // 7. SQLi parameter attempt on permitted ALLOW WHERE clause safely returns 0 rows
    const sqliRes = await fetch(`${BASE_URL}/api/query/execute`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        sql: 'SELECT region FROM branches WHERE region = ? LIMIT 5',
        parameters: ["South' OR '1'='1"],
      }),
    });
    assert.equal(sqliRes.status, 200);
    assert.equal(((await sqliRes.json()) as { rows: unknown[] }).rows.length, 0);
  } finally {
    for (const polId of createdPolicyIds) {
      db.prepare('DELETE FROM policy_audit_events WHERE policy_id = ?').run(polId);
      db.prepare('DELETE FROM masking_policies WHERE id = ?').run(polId);
    }
    db.prepare('DELETE FROM policy_audit_events WHERE actor_username LIKE ?').run(`ip_%${suffix}%`);
    db.prepare('DELETE FROM auth_login_attempts WHERE normalized_username LIKE ?').run(
      `ip_%${suffix}%`
    );
    db.prepare('DELETE FROM auth_users WHERE id IN (?, ?, ?, ?)').run(
      secOfficer.id,
      developer.id,
      adminUser.id,
      auditor.id
    );
  }
});
