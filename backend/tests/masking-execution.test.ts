import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { getMetadataDatabase } from '../src/config/database';
import { initializeMetadataDatabase } from '../src/config/metadata';
import { provisionUser } from '../src/modules/auth/auth.service';
import {
  executeMaskingBatch,
  executeMaskingForColumn,
  executeMaskingForRow,
  executeMaskingForValue,
} from '../src/modules/masking/masking-execution.engine';
import { maskResolvedDataset } from '../src/modules/masking/masking-execution.service';
import { ColumnMetadataMapping } from '../src/modules/masking/masking-execution.types';
import { disablePermissivePoliciesOnDrift } from '../src/modules/policies/policy.repository';
import {
  ExplainMyMaskResponse,
  PolicyDecision,
} from '../src/modules/policies/policy.types';

const BASE_URL = 'http://localhost:5000';

function makeDecision(overrides: Partial<PolicyDecision> = {}): PolicyDecision {
  return {
    decision: 'ALLOW',
    roleId: '3',
    roleName: 'SUPPORT',
    columnId: 'saffron_bank.main.customers.cust_nm',
    tableName: 'customers',
    columnName: 'cust_nm',
    classification: 'PII_HIGH',
    policyId: '1',
    policyName: 'test_policy',
    policyVersion: 1,
    reasonCode: 'ACTIVE_ALLOW_POLICY',
    explanation: 'Allowed by policy',
    conflictDetected: false,
    evaluatedRoles: ['SUPPORT'],
    matchedPolicies: [],
    ...overrides,
  };
}

function makeExplain(decision: PolicyDecision): ExplainMyMaskResponse {
  return {
    decision: decision.decision,
    column: decision.columnName,
    table: decision.tableName,
    role: decision.roleName,
    strategy: decision.maskingStrategy?.type ?? null,
    strategyName: decision.maskingStrategy?.name ?? null,
    reasonCode: decision.reasonCode,
    explanation: decision.explanation,
    policyVersion: decision.policyVersion,
    conflictDetected: decision.conflictDetected,
    evaluatedRoles: decision.evaluatedRoles,
  };
}

function makeColMeta(
  fieldName: string,
  overrides: Partial<ColumnMetadataMapping> = {}
): ColumnMetadataMapping {
  return {
    fieldName,
    sourceId: 'saffron_bank',
    schemaName: 'main',
    tableName: 'customers',
    columnName: fieldName,
    classificationId: 1,
    piiType: null,
    classification: 'PII_HIGH',
    reviewStatus: 'APPROVED',
    isQuarantined: false,
    ...overrides,
  };
}

test('Stage 9 Value & Decision Execution Tests: ALLOW/MASK/DENY, strategies, fail-closed, edge types', () => {
  // ALLOW returns original value
  const allowRes = executeMaskingForValue('Arun Kumar', makeDecision({ decision: 'ALLOW' }));
  assert.equal(allowRes.omit, false);
  assert.equal(allowRes.value, 'Arun Kumar');
  assert.equal(allowRes.outcome, 'ORIGINAL_ALLOWED');

  // ALLOW defensively fails closed if quarantined or unapproved classification metadata appears
  const quarAllowRes = executeMaskingForValue(
    'SECRET_VAL',
    makeDecision({ decision: 'ALLOW', classification: 'QUARANTINED' })
  );
  assert.equal(quarAllowRes.omit, true);
  assert.equal(quarAllowRes.outcome, 'FAILED_CLOSED_OMITTED');

  const unapprovedAllowRes = executeMaskingForValue(
    'SECRET_VAL',
    makeDecision({ decision: 'ALLOW', reasonCode: 'UNAPPROVED_CLASSIFICATION' })
  );
  assert.equal(unapprovedAllowRes.omit, true);
  assert.equal(unapprovedAllowRes.outcome, 'FAILED_CLOSED_OMITTED');

  // DENY omits field cleanly
  const denyRes = executeMaskingForValue('ABCDE1234F', makeDecision({ decision: 'DENY' }));
  assert.equal(denyRes.omit, true);
  assert.equal(denyRes.outcome, 'FIELD_OMITTED');

  // Missing or invalid decision fails closed
  assert.equal(executeMaskingForValue('SENSITIVE', undefined).omit, true);
  assert.equal(executeMaskingForValue('SENSITIVE', null).omit, true);
  assert.equal(
    executeMaskingForValue('SENSITIVE', { ...makeDecision(), decision: 'BYPASS' as 'ALLOW' }).omit,
    true
  );

  // All 6 Masking Strategies via Stage 9 engine
  const strategies: Array<{
    name: string;
    type: 'FULL_MASK' | 'PARTIAL_MASK' | 'LAST4' | 'FIRST4' | 'EMAIL_MASK' | 'CUSTOM_PATTERN';
    config: Record<string, unknown>;
    input: unknown;
    expected: unknown;
  }> = [
    {
      name: 'SYS_FULL_MASK',
      type: 'FULL_MASK',
      config: { maskCharacter: 'X', preserveLength: true },
      input: '9876543210',
      expected: 'XXXXXXXXXX',
    },
    {
      name: 'SYS_PARTIAL_2_2',
      type: 'PARTIAL_MASK',
      config: { visiblePrefix: 2, visibleSuffix: 2, maskCharacter: 'X' },
      input: '9876543210',
      expected: '98XXXXXX10',
    },
    {
      name: 'SYS_LAST4',
      type: 'LAST4',
      config: { maskCharacter: 'X' },
      input: '123456789012',
      expected: 'XXXXXXXX9012',
    },
    {
      name: 'SYS_FIRST4',
      type: 'FIRST4',
      config: { maskCharacter: 'X' },
      input: '123456789012',
      expected: '1234XXXXXXXX',
    },
    {
      name: 'SYS_EMAIL_MASK',
      type: 'EMAIL_MASK',
      config: { maskCharacter: '*', maskCount: 3 },
      input: 'arun@example.com',
      expected: 'a***@example.com',
    },
    {
      name: 'SYS_CUSTOM_DIGITS_KEEP4',
      type: 'CUSTOM_PATTERN',
      config: {
        mode: 'KEEP_LAST_N_ALNUM',
        visibleCount: 4,
        maskCharacter: '*',
        preserveSeparators: true,
      },
      input: '1234-5678-9012',
      expected: '****-****-9012',
    },
  ];

  for (const s of strategies) {
    const decision = makeDecision({
      decision: 'MASK',
      maskingStrategy: { id: 1, name: s.name, type: s.type, config: s.config },
    });
    const out = executeMaskingForValue(s.input, decision);
    assert.equal(out.omit, false, `Expected ${s.type} not to omit`);
    assert.equal(out.value, s.expected, `Mismatch for ${s.type}`);
    assert.equal(out.outcome, 'MASKED');
  }

  // Edge values: null, empty string, numeric 0, short value, Unicode
  const maskLast4 = makeDecision({
    decision: 'MASK',
    maskingStrategy: { id: 3, name: 'SYS_LAST4', type: 'LAST4', config: { maskCharacter: 'X' } },
  });
  assert.equal(executeMaskingForValue(null, maskLast4).value, null);
  assert.equal(executeMaskingForValue(undefined, maskLast4).value, null);
  assert.equal(executeMaskingForValue('', maskLast4).value, '');
  assert.equal(executeMaskingForValue(0, maskLast4).value, 'X');
  assert.equal(executeMaskingForValue('98', maskLast4).value, 'XX');
  assert.equal(executeMaskingForValue('🔐🔑1234', maskLast4).value, 'XX1234');
  assert.equal(executeMaskingForValue('அருண்1234', maskLast4).value, 'XXXXX1234');

  // Missing strategy, bad config, invalid runtime value type -> fail closed cleanly without raw value leak
  const missingStrat = executeMaskingForValue('SECRET_PII_ABC', makeDecision({ decision: 'MASK' }));
  assert.equal(missingStrat.omit, true);
  assert.equal(missingStrat.outcome, 'FAILED_CLOSED_OMITTED');

  const badConfig = executeMaskingForValue(
    'SECRET_PII_ABC',
    makeDecision({
      decision: 'MASK',
      maskingStrategy: {
        id: 99,
        name: 'BAD',
        type: 'PARTIAL_MASK',
        config: { visiblePrefix: -3 },
      },
    })
  );
  assert.equal(badConfig.omit, true);
  assert.equal(badConfig.outcome, 'FAILED_CLOSED_OMITTED');

  const badType = executeMaskingForValue({ secret: 'RAW_OBJECT_PII' }, maskLast4);
  assert.equal(badType.omit, true);
  assert.equal(badType.outcome, 'FAILED_CLOSED_OMITTED');
});

test('Stage 9 Row & Batch Masking Tests: mixed ALLOW/MASK/DENY, column batch, immutability, empty rows, unmapped fields', () => {
  const inputRow = {
    cust_nm: 'Arun',
    emailid: 'arun@example.com',
    mob_no: '9876543210',
    pan_no: 'ABCDE1234F',
    unexpected_col: 'UNMAPPED_SECRET',
  };
  const snapshotBefore = JSON.stringify(inputRow);

  const dName = makeDecision({
    columnName: 'cust_nm',
    decision: 'ALLOW',
    reasonCode: 'ACTIVE_ALLOW_POLICY',
  });
  const dEmail = makeDecision({
    columnName: 'emailid',
    decision: 'MASK',
    reasonCode: 'ACTIVE_MASK_POLICY',
    maskingStrategy: {
      id: 5,
      name: 'SYS_EMAIL_MASK',
      type: 'EMAIL_MASK',
      config: { maskCharacter: '*', maskCount: 3 },
    },
  });
  const dMob = makeDecision({
    columnName: 'mob_no',
    decision: 'MASK',
    reasonCode: 'ACTIVE_MASK_POLICY',
    maskingStrategy: {
      id: 3,
      name: 'SYS_LAST4',
      type: 'LAST4',
      config: { maskCharacter: 'X' },
    },
  });
  const dPan = makeDecision({
    columnName: 'pan_no',
    decision: 'DENY',
    reasonCode: 'EXPLICIT_DENY_POLICY',
  });

  const decisionsMap = new Map<string, PolicyDecision>([
    ['cust_nm', dName],
    ['emailid', dEmail],
    ['mob_no', dMob],
    ['pan_no', dPan],
  ]);

  const explainMap = new Map<string, ExplainMyMaskResponse>([
    ['cust_nm', makeExplain(dName)],
    ['emailid', makeExplain(dEmail)],
    ['mob_no', makeExplain(dMob)],
    ['pan_no', makeExplain(dPan)],
  ]);

  // Single row without mutating original input object; unexpected_col omitted (fail closed)
  const singleRowResult = executeMaskingForRow(inputRow, decisionsMap);
  assert.equal(JSON.stringify(inputRow), snapshotBefore, 'Input row must never be mutated');
  assert.deepEqual(singleRowResult.row, {
    cust_nm: 'Arun',
    emailid: 'a***@example.com',
    mob_no: 'XXXXXX3210',
  });
  assert.equal('pan_no' in singleRowResult.row, false);
  assert.equal('unexpected_col' in singleRowResult.row, false);

  // Column-level execution helper
  const colOut = executeMaskingForColumn(['9876543210', '9123456789'], dMob);
  assert.deepEqual(
    colOut.map((r) => r.value),
    ['XXXXXX3210', 'XXXXXX6789']
  );

  // Batch execution across multiple rows (without unexpected_col)
  const batchRows = [
    { cust_nm: 'Arun', emailid: 'arun@example.com', mob_no: '9876543210', pan_no: 'ABCDE1234F' },
    { cust_nm: 'Priya', emailid: 'priya@bank.in', mob_no: '9988776655', pan_no: 'XYZPQ9876K' },
  ];
  const columns = [
    makeColMeta('cust_nm'),
    makeColMeta('emailid'),
    makeColMeta('mob_no'),
    makeColMeta('pan_no'),
  ];

  const batchResult = executeMaskingBatch({
    rows: batchRows,
    columns,
    decisionsByField: decisionsMap,
    explainByField: explainMap,
  });

  assert.equal(batchResult.summary.totalRows, 2);
  assert.equal(batchResult.summary.allowedColumns, 1);
  assert.equal(batchResult.summary.maskedColumns, 2);
  assert.equal(batchResult.summary.deniedColumns, 1);
  assert.deepEqual(batchResult.rows, [
    { cust_nm: 'Arun', emailid: 'a***@example.com', mob_no: 'XXXXXX3210' },
    { cust_nm: 'Priya', emailid: 'p***@bank.in', mob_no: 'XXXXXX6655' },
  ]);

  // Empty rows still produce accurate explain & summary without leaking anything
  const emptyResult = executeMaskingBatch({
    rows: [],
    columns,
    decisionsByField: decisionsMap,
    explainByField: explainMap,
  });
  assert.equal(emptyResult.summary.totalRows, 0);
  assert.deepEqual(emptyResult.summary.deniedFields, ['pan_no']);
  assert.equal(emptyResult.explainMyMask.find((e) => e.field === 'pan_no')?.execution, 'FIELD_OMITTED');
});

test('Stage 9 End-to-End Integration Tests: DB Policies, API Security, Drift/Quarantine Enforcement & Explain Agreement', async () => {
  initializeMetadataDatabase();
  const db = getMetadataDatabase();

  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const password = `MaskExec!${crypto.randomBytes(8).toString('hex')}`;

  const secOfficer = await provisionUser({
    username: `m9_secoff_${suffix}`,
    email: `m9_secoff_${suffix}@masklens.test`,
    password,
    roleNames: ['SECURITY_OFFICER'],
  });
  const supportUser = await provisionUser({
    username: `m9_support_${suffix}`,
    email: `m9_support_${suffix}@masklens.test`,
    password,
    roleNames: ['SUPPORT'],
  });
  const auditorUser = await provisionUser({
    username: `m9_auditor_${suffix}`,
    email: `m9_auditor_${suffix}@masklens.test`,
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
    // 1. Unauthenticated -> 401
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/masking/execute`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tableName: 'customers' }),
        })
      ).status,
      401
    );

    const secToken = await loginAs(secOfficer.username);
    const supportToken = await loginAs(supportUser.username);
    const auditorToken = await loginAs(auditorUser.username);

    const secHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${secToken}` };
    const supportHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${supportToken}`,
    };

    // 2. AUDITOR lacks QUERY_EXECUTE -> 403
    const auditorRes = await fetch(`${BASE_URL}/api/masking/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auditorToken}` },
      body: JSON.stringify({ tableName: 'customers', fields: ['cust_nm'] }),
    });
    assert.equal(auditorRes.status, 403);

    // 3. Reject client-supplied overrides (mass-assignment / raw rows / decisions / SQL)
    for (const forbiddenBody of [
      { tableName: 'customers', rows: [{ cust_nm: 'Hack' }] },
      { tableName: 'customers', decisions: { cust_nm: 'ALLOW' } },
      { tableName: 'customers', roleId: 1 },
      { tableName: 'customers', sql: 'SELECT * FROM customers' },
    ]) {
      const badRes = await fetch(`${BASE_URL}/api/masking/execute`, {
        method: 'POST',
        headers: supportHeaders,
        body: JSON.stringify(forbiddenBody),
      });
      assert.equal(badRes.status, 400);
    }

    // 4. Resolve real approved columns & quarantined column in customers
    const clsRes = await fetch(`${BASE_URL}/api/classification/results?tableName=customers`, {
      headers: secHeaders,
    });
    assert.equal(clsRes.status, 200);
    const clsRows = (
      (await clsRes.json()) as {
        data: Array<{
          id: number;
          columnName: string;
          isQuarantined: boolean;
          reviewStatus: string;
        }>;
      }
    ).data;

    const nameCol = clsRows.find((c) => c.columnName === 'cust_nm' && !c.isQuarantined);
    const emailCol = clsRows.find((c) => c.columnName === 'emailid' && !c.isQuarantined);
    const mobCol = clsRows.find((c) => c.columnName === 'mob_no' && !c.isQuarantined);
    const quarantinedCol = clsRows.find((c) => c.isQuarantined === true);
    assert.ok(nameCol && emailCol && mobCol && quarantinedCol);

    const supportRoleId = db
      .prepare<[], { id: number }>("SELECT id FROM rbac_roles WHERE name = 'SUPPORT'")
      .get()!.id;
    const strategies = db
      .prepare<[], { id: number; strategy_name: string }>(
        'SELECT id, strategy_name FROM masking_strategies'
      )
      .all();
    const stratMap = new Map(strategies.map((s) => [s.strategy_name, s.id]));

    // Create active ALLOW for cust_nm, MASK(EMAIL_MASK) for emailid, MASK(LAST4) for mob_no for SUPPORT
    const createPolicy = async (
      policyName: string,
      columnClassificationId: number,
      accessType: 'ALLOW' | 'MASK' | 'DENY',
      maskingStrategyId: number | null
    ): Promise<number> => {
      const r = await fetch(`${BASE_URL}/api/policies`, {
        method: 'POST',
        headers: secHeaders,
        body: JSON.stringify({
          policyName,
          roleId: supportRoleId,
          columnClassificationId,
          accessType,
          maskingStrategyId,
          policyStatus: 'ACTIVE',
          changeReason: 'Stage 9 integration test policy',
        }),
      });
      assert.equal(r.status, 201);
      const id = ((await r.json()) as { data: { id: number } }).data.id;
      createdPolicyIds.push(id);
      return id;
    };

    const namePolicyId = await createPolicy(`m9_allow_name_${suffix}`, nameCol.id, 'ALLOW', null);
    await createPolicy(
      `m9_mask_email_${suffix}`,
      emailCol.id,
      'MASK',
      stratMap.get('SYS_EMAIL_MASK')!
    );
    await createPolicy(`m9_mask_mob_${suffix}`, mobCol.id, 'MASK', stratMap.get('SYS_LAST4')!);

    // 5. Execute POST /api/masking/execute as SUPPORT (including quarantinedCol & unknown column)
    const execRes = await fetch(`${BASE_URL}/api/masking/execute`, {
      method: 'POST',
      headers: supportHeaders,
      body: JSON.stringify({
        tableName: 'customers',
        fields: ['cust_nm', 'emailid', 'mob_no', quarantinedCol.columnName, 'unknown_field_xyz'],
        rowCount: 2,
      }),
    });
    assert.equal(execRes.status, 200);
    const execJson = (await execRes.json()) as {
      success: boolean;
      fixtureMode: string;
      summary: {
        totalRows: number;
        allowedColumns: number;
        maskedColumns: number;
        deniedColumns: number;
        permittedFields: string[];
        maskedFields: string[];
        deniedFields: string[];
      };
      rows: Array<Record<string, unknown>>;
      explainMyMask: Array<{
        field: string;
        decision: string;
        strategyName: string | null;
        execution: string;
        reasonCode: string;
      }>;
    };

    assert.equal(execJson.fixtureMode, 'SYNTHETIC_FIXTURE_PREVIEW');
    assert.equal(execJson.summary.totalRows, 2);
    assert.deepEqual(execJson.summary.permittedFields, ['cust_nm']);
    assert.deepEqual(execJson.summary.maskedFields, ['emailid', 'mob_no']);
    assert.deepEqual(execJson.summary.deniedFields, [
      quarantinedCol.columnName,
      'unknown_field_xyz',
    ]);

    // Verify row values match expected masking & omitted fields absent
    assert.equal(execJson.rows[0].cust_nm, 'Arun Kumar');
    assert.equal(execJson.rows[0].emailid, 'a***@example.com');
    assert.equal(execJson.rows[0].mob_no, 'XXXXXX3210');
    assert.equal(quarantinedCol.columnName in execJson.rows[0], false);
    assert.equal('unknown_field_xyz' in execJson.rows[0], false);

    // Explain My Mask matches actual execution
    assert.equal(
      execJson.explainMyMask.find((e) => e.field === 'emailid')?.strategyName,
      'SYS_EMAIL_MASK'
    );
    assert.equal(
      execJson.explainMyMask.find((e) => e.field === quarantinedCol.columnName)?.execution,
      'FIELD_OMITTED'
    );
    assert.equal(
      execJson.explainMyMask.find((e) => e.field === quarantinedCol.columnName)?.reasonCode,
      'COLUMN_QUARANTINED'
    );

    // 6. Test internal maskResolvedDataset directly with disposable fixture rows
    const internalOut = maskResolvedDataset({
      authenticatedUserId: supportUser.id,
      tableName: 'customers',
      rows: [
        {
          cust_nm: 'Test Citizen',
          emailid: 'citizen@bank.in',
          mob_no: '9123456780',
          [quarantinedCol.columnName]: 'SHOULD_BE_OMITTED',
        },
      ],
    });
    assert.equal(internalOut.rows[0].cust_nm, 'Test Citizen');
    assert.equal(internalOut.rows[0].emailid, 'c***@bank.in');
    assert.equal(internalOut.rows[0].mob_no, 'XXXXXX6780');
    assert.equal(quarantinedCol.columnName in internalOut.rows[0], false);

    // 7. Deactivating policy immediately removes ALLOW on next execution
    const deactivateRes = await fetch(`${BASE_URL}/api/policies/${namePolicyId}/deactivate`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({ changeReason: 'Revoke ALLOW for Stage 9 verification' }),
    });
    assert.equal(deactivateRes.status, 200);

    const postDeactivateExec = await fetch(`${BASE_URL}/api/masking/execute`, {
      method: 'POST',
      headers: supportHeaders,
      body: JSON.stringify({ tableName: 'customers', fields: ['cust_nm', 'mob_no'], rowCount: 1 }),
    });
    assert.equal(postDeactivateExec.status, 200);
    const postDeactivateJson = (await postDeactivateExec.json()) as {
      rows: Array<Record<string, unknown>>;
      summary: { deniedFields: string[] };
    };
    assert.equal('cust_nm' in postDeactivateJson.rows[0], false);
    assert.deepEqual(postDeactivateJson.summary.deniedFields, ['cust_nm']);

    // 8. Schema drift disabled policies stay denied on subsequent Stage 9 execution
    const disabledDriftCount = disablePermissivePoliciesOnDrift(
      mobCol.id,
      'Stage 9 drift simulation'
    );
    assert.equal(disabledDriftCount, 1);

    const postDriftExec = await fetch(`${BASE_URL}/api/masking/execute`, {
      method: 'POST',
      headers: supportHeaders,
      body: JSON.stringify({ tableName: 'customers', fields: ['mob_no'], rowCount: 1 }),
    });
    assert.equal(postDriftExec.status, 200);
    const postDriftJson = (await postDriftExec.json()) as {
      rows: Array<Record<string, unknown>>;
      summary: { deniedFields: string[] };
    };
    assert.equal('mob_no' in postDriftJson.rows[0], false);
    assert.deepEqual(postDriftJson.summary.deniedFields, ['mob_no']);
  } finally {
    for (const polId of createdPolicyIds) {
      db.prepare('DELETE FROM policy_audit_events WHERE policy_id = ?').run(polId);
      db.prepare('DELETE FROM masking_policies WHERE id = ?').run(polId);
    }
    db.prepare('DELETE FROM policy_audit_events WHERE actor_username LIKE ?').run(`m9_%${suffix}%`);
    db.prepare('DELETE FROM auth_login_attempts WHERE normalized_username LIKE ?').run(
      `m9_%${suffix}%`
    );
    db.prepare('DELETE FROM auth_users WHERE id IN (?, ?, ?)').run(
      secOfficer.id,
      supportUser.id,
      auditorUser.id
    );
  }
});
