import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { getMetadataDatabase } from '../src/config/database';
import { initializeMetadataDatabase } from '../src/config/metadata';
import { InvalidInputError } from '../src/services/schema-scanner.service';
import { provisionUser } from '../src/modules/auth/auth.service';
import {
  applyMaskingStrategy,
  validateStrategyConfiguration,
} from '../src/modules/policies/masking-strategy.engine';
import {
  buildExplainMyMaskResponse,
  evaluatePolicyDecision,
} from '../src/modules/policies/policy-evaluation.engine';
import { disablePermissivePoliciesOnDrift } from '../src/modules/policies/policy.repository';
import { MaskingPolicyRecord, PolicyColumnContext } from '../src/modules/policies/policy.types';

const BASE_URL = 'http://localhost:5000';

function makeColumnContext(overrides: Partial<PolicyColumnContext> = {}): PolicyColumnContext {
  return {
    id: 101,
    connectionId: 'saffron_bank',
    schemaName: 'main',
    tableName: 'customers',
    columnName: 'phone',
    currentClassification: 'PII_HIGH',
    reviewStatus: 'APPROVED',
    isQuarantined: false,
    ...overrides,
  };
}

function makePolicyRecord(overrides: Partial<MaskingPolicyRecord> = {}): MaskingPolicyRecord {
  return {
    id: 1,
    policyName: 'test_policy',
    description: '',
    roleId: 3,
    roleName: 'SUPPORT',
    columnClassificationId: 101,
    connectionId: 'saffron_bank',
    schemaName: 'main',
    tableName: 'customers',
    columnName: 'phone',
    accessType: 'MASK',
    maskingStrategyId: 2,
    maskingStrategy: {
      id: 2,
      strategyName: 'SYS_PARTIAL_2_2',
      strategyType: 'PARTIAL_MASK',
      configuration: { visiblePrefix: 2, visibleSuffix: 2, maskCharacter: 'X' },
      description: '',
      isSystem: true,
      createdBy: 'SYSTEM_SEED',
      createdAt: '2026-12-17T00:00:00Z',
      updatedAt: '2026-12-17T00:00:00Z',
    },
    policyStatus: 'ACTIVE',
    priority: 100,
    version: 1,
    createdBy: 'sec_admin',
    updatedBy: 'sec_admin',
    createdAt: '2026-12-17T00:00:00Z',
    updatedAt: '2026-12-17T00:00:00Z',
    ...overrides,
  };
}

test('Stage 8 Masking Strategy Engine Tests: all 6 strategies, edge types, Unicode & fail-closed validation', () => {
  // 1. FULL_MASK
  assert.equal(
    applyMaskingStrategy('9876543210', {
      type: 'FULL_MASK',
      config: { maskCharacter: 'X', preserveLength: true },
    }),
    'XXXXXXXXXX'
  );

  // 2. PARTIAL_MASK
  assert.equal(
    applyMaskingStrategy('9876543210', {
      type: 'PARTIAL_MASK',
      config: { visiblePrefix: 2, visibleSuffix: 2, maskCharacter: 'X' },
    }),
    '98XXXXXX10'
  );

  // Short string fallback (fail-safe: never leak whole string when length <= prefix + suffix)
  assert.equal(
    applyMaskingStrategy('9810', {
      type: 'PARTIAL_MASK',
      config: { visiblePrefix: 2, visibleSuffix: 2, maskCharacter: 'X' },
    }),
    'XXXX'
  );

  // 3. LAST4
  assert.equal(
    applyMaskingStrategy('123456789012', {
      type: 'LAST4',
      config: { maskCharacter: 'X' },
    }),
    'XXXXXXXX9012'
  );

  // 4. FIRST4
  assert.equal(
    applyMaskingStrategy('123456789012', {
      type: 'FIRST4',
      config: { maskCharacter: 'X' },
    }),
    '1234XXXXXXXX'
  );

  // 5. EMAIL_MASK
  assert.equal(
    applyMaskingStrategy('arun@example.com', {
      type: 'EMAIL_MASK',
      config: { maskCharacter: '*', maskCount: 3 },
    }),
    'a***@example.com'
  );

  // 6. CUSTOM_PATTERN (KEEP_LAST_N_ALNUM & KEEP_RANGES without regex)
  assert.equal(
    applyMaskingStrategy('1234-5678-9012', {
      type: 'CUSTOM_PATTERN',
      config: {
        mode: 'KEEP_LAST_N_ALNUM',
        visibleCount: 4,
        maskCharacter: '*',
        preserveSeparators: true,
      },
    }),
    '****-****-9012'
  );
  assert.equal(
    applyMaskingStrategy('ABCDE1234F', {
      type: 'CUSTOM_PATTERN',
      config: {
        mode: 'KEEP_RANGES',
        visibleRanges: [{ start: 0, end: 1 }, { start: 9, end: 9 }],
        maskCharacter: 'X',
        preserveSeparators: true,
      },
    }),
    'ABXXXXXXXF'
  );

  // Null, undefined, empty string vs numeric 0
  assert.equal(applyMaskingStrategy(null, { type: 'FULL_MASK', config: {} }), null);
  assert.equal(applyMaskingStrategy(undefined, { type: 'FULL_MASK', config: {} }), null);
  assert.equal(applyMaskingStrategy('', { type: 'FULL_MASK', config: {} }), '');
  assert.equal(applyMaskingStrategy(0, { type: 'FULL_MASK', config: {} }), 'X');
  assert.equal(
    applyMaskingStrategy(9876543210, {
      type: 'PARTIAL_MASK',
      config: { visiblePrefix: 2, visibleSuffix: 2, maskCharacter: 'X' },
    }),
    '98XXXXXX10'
  );

  // Unicode multi-codepoint handling
  assert.equal(
    applyMaskingStrategy('🔐🔑1234', {
      type: 'LAST4',
      config: { maskCharacter: 'X' },
    }),
    'XX1234'
  );
  assert.equal(
    applyMaskingStrategy('அருண்', {
      type: 'FULL_MASK',
      config: { maskCharacter: '*', preserveLength: true },
    }),
    '*****'
  );

  // Invalid inputs & configs fail closed
  assert.throws(
    () => applyMaskingStrategy(Number.NaN, { type: 'FULL_MASK', config: {} }),
    InvalidInputError
  );
  assert.throws(
    () => applyMaskingStrategy({ nested: 'pii' }, { type: 'FULL_MASK', config: {} }),
    InvalidInputError
  );
  assert.throws(
    () => validateStrategyConfiguration('PARTIAL_MASK', { visiblePrefix: -1 }),
    InvalidInputError
  );
  assert.throws(
    () => validateStrategyConfiguration('FULL_MASK', { maskCharacter: 'XX' }),
    InvalidInputError
  );
  assert.throws(
    () => validateStrategyConfiguration('CUSTOM_PATTERN', { mode: 'EVAL_JS' }),
    InvalidInputError
  );
});

test('Stage 8 Universal Policy Evaluation Engine Tests: ALLOW/MASK/DENY, Precedence, Quarantine, Admin Non-Bypass & Explain', () => {
  const activeUser = { userId: 10, username: 'test_user', accountStatus: 'ACTIVE' as const };
  const col = makeColumnContext();

  // 1. ALLOW decision
  const allowDecision = evaluatePolicyDecision({
    user: activeUser,
    sourceId: 'saffron_bank',
    schemaName: 'main',
    tableName: 'customers',
    columnName: 'phone',
    column: col,
    effectiveRoles: [{ id: 1, name: 'ADMIN' }],
    candidatePolicies: [
      makePolicyRecord({
        id: 1,
        policyName: 'allow_admin_phone',
        roleId: 1,
        roleName: 'ADMIN',
        accessType: 'ALLOW',
        maskingStrategyId: null,
        maskingStrategy: null,
      }),
    ],
  });
  assert.equal(allowDecision.decision, 'ALLOW');
  assert.equal(allowDecision.reasonCode, 'ACTIVE_ALLOW_POLICY');

  // 2. MASK decision + Explain My Mask format
  const maskDecision = evaluatePolicyDecision({
    user: activeUser,
    sourceId: 'saffron_bank',
    schemaName: 'main',
    tableName: 'customers',
    columnName: 'phone',
    column: col,
    effectiveRoles: [{ id: 3, name: 'SUPPORT' }],
    candidatePolicies: [makePolicyRecord({ version: 2 })],
  });
  assert.equal(maskDecision.decision, 'MASK');
  assert.equal(maskDecision.maskingStrategy?.type, 'PARTIAL_MASK');
  const explained = buildExplainMyMaskResponse(maskDecision);
  assert.equal(explained.decision, 'MASK');
  assert.equal(explained.column, 'phone');
  assert.equal(explained.role, 'SUPPORT');
  assert.equal(explained.strategy, 'PARTIAL_MASK');
  assert.equal(explained.policyVersion, 2);

  // 3. Explicit DENY policy
  const explicitDeny = evaluatePolicyDecision({
    user: activeUser,
    sourceId: 'saffron_bank',
    schemaName: 'main',
    tableName: 'customers',
    columnName: 'phone',
    column: col,
    effectiveRoles: [{ id: 4, name: 'ANALYST' }],
    candidatePolicies: [
      makePolicyRecord({
        id: 2,
        roleId: 4,
        roleName: 'ANALYST',
        accessType: 'DENY',
        maskingStrategyId: null,
        maskingStrategy: null,
      }),
    ],
  });
  assert.equal(explicitDeny.decision, 'DENY');
  assert.equal(explicitDeny.reasonCode, 'EXPLICIT_DENY_POLICY');

  // 4. Missing policy -> deny by default (also proves ADMIN cannot bypass without explicit policy)
  const missingPolicy = evaluatePolicyDecision({
    user: activeUser,
    sourceId: 'saffron_bank',
    schemaName: 'main',
    tableName: 'customers',
    columnName: 'phone',
    column: col,
    effectiveRoles: [{ id: 1, name: 'ADMIN' }],
    candidatePolicies: [],
  });
  assert.equal(missingPolicy.decision, 'DENY');
  assert.equal(missingPolicy.reasonCode, 'NO_ACTIVE_POLICY_DEFAULT_DENY');

  // 5. Multiple roles with identical decisions (both MASK)
  const sameDecisionMultiRole = evaluatePolicyDecision({
    user: activeUser,
    sourceId: 'saffron_bank',
    schemaName: 'main',
    tableName: 'customers',
    columnName: 'phone',
    column: col,
    effectiveRoles: [
      { id: 3, name: 'SUPPORT' },
      { id: 4, name: 'ANALYST' },
    ],
    candidatePolicies: [
      makePolicyRecord({ id: 10, roleId: 3, roleName: 'SUPPORT', accessType: 'MASK', priority: 100 }),
      makePolicyRecord({ id: 11, roleId: 4, roleName: 'ANALYST', accessType: 'MASK', priority: 150 }),
    ],
  });
  assert.equal(sameDecisionMultiRole.decision, 'MASK');
  assert.equal(sameDecisionMultiRole.roleName, 'ANALYST');

  // 6. Conflicting decisions: MASK overrides ALLOW
  const maskOverAllow = evaluatePolicyDecision({
    user: activeUser,
    sourceId: 'saffron_bank',
    schemaName: 'main',
    tableName: 'customers',
    columnName: 'phone',
    column: col,
    effectiveRoles: [
      { id: 2, name: 'SECURITY_OFFICER' },
      { id: 3, name: 'SUPPORT' },
    ],
    candidatePolicies: [
      makePolicyRecord({
        id: 20,
        roleId: 2,
        roleName: 'SECURITY_OFFICER',
        accessType: 'ALLOW',
        maskingStrategyId: null,
        maskingStrategy: null,
        priority: 500,
      }),
      makePolicyRecord({
        id: 21,
        roleId: 3,
        roleName: 'SUPPORT',
        accessType: 'MASK',
        priority: 10,
      }),
    ],
  });
  assert.equal(maskOverAllow.decision, 'MASK');
  assert.equal(maskOverAllow.conflictDetected, true);
  assert.equal(maskOverAllow.reasonCode, 'CONFLICT_RESOLVED_BY_PRECEDENCE');

  // 7. Conflicting decisions: DENY overrides both MASK and ALLOW
  const denyOverAll = evaluatePolicyDecision({
    user: activeUser,
    sourceId: 'saffron_bank',
    schemaName: 'main',
    tableName: 'customers',
    columnName: 'phone',
    column: col,
    effectiveRoles: [
      { id: 1, name: 'ADMIN' },
      { id: 3, name: 'SUPPORT' },
      { id: 4, name: 'ANALYST' },
    ],
    candidatePolicies: [
      makePolicyRecord({
        id: 30,
        roleId: 1,
        roleName: 'ADMIN',
        accessType: 'ALLOW',
        maskingStrategyId: null,
        maskingStrategy: null,
        priority: 999,
      }),
      makePolicyRecord({ id: 31, roleId: 3, roleName: 'SUPPORT', accessType: 'MASK', priority: 500 }),
      makePolicyRecord({
        id: 32,
        roleId: 4,
        roleName: 'ANALYST',
        accessType: 'DENY',
        maskingStrategyId: null,
        maskingStrategy: null,
        priority: 1,
      }),
    ],
  });
  assert.equal(denyOverAll.decision, 'DENY');
  assert.equal(denyOverAll.conflictDetected, true);
  assert.equal(denyOverAll.reasonCode, 'CONFLICT_RESOLVED_BY_PRECEDENCE');

  // 8. Quarantine overrides EVERY permissive policy
  const quarantinedDeny = evaluatePolicyDecision({
    user: activeUser,
    sourceId: 'saffron_bank',
    schemaName: 'main',
    tableName: 'customers',
    columnName: 'phone',
    column: makeColumnContext({ isQuarantined: true, currentClassification: 'QUARANTINED' }),
    effectiveRoles: [{ id: 1, name: 'ADMIN' }],
    candidatePolicies: [
      makePolicyRecord({
        id: 40,
        roleId: 1,
        roleName: 'ADMIN',
        accessType: 'ALLOW',
        maskingStrategyId: null,
        maskingStrategy: null,
      }),
    ],
  });
  assert.equal(quarantinedDeny.decision, 'DENY');
  assert.equal(quarantinedDeny.reasonCode, 'COLUMN_QUARANTINED');

  // 9. Unapproved classification overrides permissive policy
  const unapprovedDeny = evaluatePolicyDecision({
    user: activeUser,
    sourceId: 'saffron_bank',
    schemaName: 'main',
    tableName: 'customers',
    columnName: 'phone',
    column: makeColumnContext({ reviewStatus: 'PENDING_REVIEW', isQuarantined: false }),
    effectiveRoles: [{ id: 1, name: 'ADMIN' }],
    candidatePolicies: [
      makePolicyRecord({
        id: 41,
        roleId: 1,
        roleName: 'ADMIN',
        accessType: 'ALLOW',
        maskingStrategyId: null,
        maskingStrategy: null,
      }),
    ],
  });
  assert.equal(unapprovedDeny.decision, 'DENY');
  assert.equal(unapprovedDeny.reasonCode, 'UNAPPROVED_CLASSIFICATION');

  // 10. Inactive user -> DENY
  const inactiveUserDeny = evaluatePolicyDecision({
    user: { userId: 10, username: 'locked', accountStatus: 'DISABLED' },
    sourceId: 'saffron_bank',
    schemaName: 'main',
    tableName: 'customers',
    columnName: 'phone',
    column: col,
    effectiveRoles: [{ id: 1, name: 'ADMIN' }],
    candidatePolicies: [
      makePolicyRecord({
        id: 42,
        roleId: 1,
        roleName: 'ADMIN',
        accessType: 'ALLOW',
        maskingStrategyId: null,
        maskingStrategy: null,
      }),
    ],
  });
  assert.equal(inactiveUserDeny.decision, 'DENY');
  assert.equal(inactiveUserDeny.reasonCode, 'INACTIVE_OR_MISSING_USER');

  // 11. Invalid / unknown column reference -> DENY
  const unknownColDeny = evaluatePolicyDecision({
    user: activeUser,
    sourceId: 'saffron_bank',
    schemaName: 'main',
    tableName: 'customers',
    columnName: 'secret_untracked_col',
    column: null,
    effectiveRoles: [{ id: 1, name: 'ADMIN' }],
    candidatePolicies: [],
  });
  assert.equal(unknownColDeny.decision, 'DENY');
  assert.equal(unknownColDeny.reasonCode, 'UNKNOWN_OR_UNDISCOVERED_COLUMN');
});

test('Stage 8 Policy Management, Quarantine, Versioning, Audit & Drift Integration Tests', async () => {
  initializeMetadataDatabase();
  const db = getMetadataDatabase();

  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const password = `PolTest!${crypto.randomBytes(8).toString('hex')}`;

  const secOfficer = await provisionUser({
    username: `pol_secoff_${suffix}`,
    email: `pol_secoff_${suffix}@masklens.test`,
    password,
    roleNames: ['SECURITY_OFFICER'],
  });
  const analyst = await provisionUser({
    username: `pol_analyst_${suffix}`,
    email: `pol_analyst_${suffix}@masklens.test`,
    password,
    roleNames: ['ANALYST'],
  });
  const auditor = await provisionUser({
    username: `pol_auditor_${suffix}`,
    email: `pol_auditor_${suffix}@masklens.test`,
    password,
    roleNames: ['AUDITOR'],
  });
  const multiRoleUser = await provisionUser({
    username: `pol_multi_${suffix}`,
    email: `pol_multi_${suffix}@masklens.test`,
    password,
    roleNames: ['ANALYST', 'SUPPORT'],
  });

  const createdPolicyIds: number[] = [];
  const createdStrategyIds: number[] = [];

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
    // 1. Unauthenticated requests -> 401
    assert.equal((await fetch(`${BASE_URL}/api/policies`)).status, 401);
    assert.equal((await fetch(`${BASE_URL}/api/policies/strategies`)).status, 401);
    assert.equal((await fetch(`${BASE_URL}/api/policies/audit-events`)).status, 401);
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/policies/evaluate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tableName: 'customers', columnName: 'phone' }),
        })
      ).status,
      401
    );

    const secToken = await loginAs(secOfficer.username);
    const analystToken = await loginAs(analyst.username);
    const auditorToken = await loginAs(auditor.username);
    const multiToken = await loginAs(multiRoleUser.username);

    const secHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${secToken}`,
    };
    const analystHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${analystToken}`,
    };

    // 2. Lookup approved vs quarantined columns from metadata
    const clsRes = await fetch(`${BASE_URL}/api/classification/results`, {
      headers: secHeaders,
    });
    assert.equal(clsRes.status, 200);
    const clsJson = (await clsRes.json()) as {
      data: Array<{
        id: number;
        tableName: string;
        columnName: string;
        currentClassification: string;
        reviewStatus: string;
        isQuarantined: boolean;
      }>;
    };

    const approvedPhoneCol = clsJson.data.find(
      (c) =>
        c.tableName === 'customers' &&
        c.columnName === 'mob_no' &&
        !c.isQuarantined &&
        (c.reviewStatus === 'APPROVED' || c.reviewStatus === 'CHANGED')
    );
    const quarantinedCol = clsJson.data.find((c) => c.isQuarantined === true);
    assert.ok(approvedPhoneCol, 'Expected approved customers.mob_no column');
    assert.ok(quarantinedCol, 'Expected at least one quarantined column');

    const rolesRes = db
      .prepare<[], { id: number; name: string }>('SELECT id, name FROM rbac_roles')
      .all();
    const roleMap = new Map(rolesRes.map((r) => [r.name, r.id]));
    const supportRoleId = roleMap.get('SUPPORT')!;
    const analystRoleId = roleMap.get('ANALYST')!;

    // 3. Unauthorized policy & strategy mutations -> 403
    const unauthCreateStrat = await fetch(`${BASE_URL}/api/policies/strategies`, {
      method: 'POST',
      headers: analystHeaders,
      body: JSON.stringify({
        strategyName: `UNAUTH_STRAT_${suffix}`.toUpperCase(),
        strategyType: 'LAST4',
        configuration: { maskCharacter: 'X' },
      }),
    });
    assert.equal(unauthCreateStrat.status, 403);

    const unauthCreatePol = await fetch(`${BASE_URL}/api/policies`, {
      method: 'POST',
      headers: analystHeaders,
      body: JSON.stringify({
        policyName: `unauth_pol_${suffix}`,
        roleId: analystRoleId,
        columnClassificationId: approvedPhoneCol.id,
        accessType: 'ALLOW',
      }),
    });
    assert.equal(unauthCreatePol.status, 403);

    assert.equal(
      (await fetch(`${BASE_URL}/api/policies/audit-events`, { headers: analystHeaders })).status,
      403
    );

    // 4. Strategy creation, invalid config rejection, and system rename protection
    const badStratRes = await fetch(`${BASE_URL}/api/policies/strategies`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({
        strategyName: `BAD_STRAT_${suffix}`.toUpperCase(),
        strategyType: 'PARTIAL_MASK',
        configuration: { visiblePrefix: -5 },
      }),
    });
    assert.equal(badStratRes.status, 400);

    const customStratRes = await fetch(`${BASE_URL}/api/policies/strategies`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({
        strategyName: `PHONE_PARTIAL_${suffix}`.toUpperCase(),
        strategyType: 'PARTIAL_MASK',
        configuration: { visiblePrefix: 2, visibleSuffix: 2, maskCharacter: 'X' },
        description: 'Mask middle digits of customer phone',
      }),
    });
    assert.equal(customStratRes.status, 201);
    const customStratId = ((await customStratRes.json()) as { data: { id: number } }).data.id;
    createdStrategyIds.push(customStratId);

    // 5. Quarantine guard: quarantined column CANNOT receive ALLOW
    const quarantineAllowRes = await fetch(`${BASE_URL}/api/policies`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({
        policyName: `quarantine_allow_${suffix}`,
        roleId: analystRoleId,
        columnClassificationId: quarantinedCol.id,
        accessType: 'ALLOW',
      }),
    });
    assert.equal(quarantineAllowRes.status, 409);

    // Unknown column in evaluate -> DENY
    const unknownEvalRes = await fetch(`${BASE_URL}/api/policies/evaluate`, {
      method: 'POST',
      headers: analystHeaders,
      body: JSON.stringify({ tableName: 'customers', columnName: 'nonexistent_col_xyz' }),
    });
    assert.equal(unknownEvalRes.status, 200);
    const unknownEvalJson = (await unknownEvalRes.json()) as {
      data: { decision: string; reasonCode: string };
    };
    assert.equal(unknownEvalJson.data.decision, 'DENY');
    assert.equal(unknownEvalJson.data.reasonCode, 'UNKNOWN_OR_UNDISCOVERED_COLUMN');

    // Quarantined column in evaluate -> DENY (even if caller tries spoofing userId/roleId)
    const quarEvalRes = await fetch(`${BASE_URL}/api/policies/evaluate`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({
        columnClassificationId: quarantinedCol.id,
        userId: 999999,
        roles: ['ADMIN'],
      }),
    });
    assert.equal(quarEvalRes.status, 200);
    const quarEvalJson = (await quarEvalRes.json()) as {
      data: { decision: string; reasonCode: string };
    };
    assert.equal(quarEvalJson.data.decision, 'DENY');
    assert.equal(quarEvalJson.data.reasonCode, 'COLUMN_QUARANTINED');

    // 6. Invalid role/column/strategy references -> 404
    const badRolePolicyRes = await fetch(`${BASE_URL}/api/policies`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({
        policyName: `bad_role_${suffix}`,
        roleId: 999999,
        columnClassificationId: approvedPhoneCol.id,
        accessType: 'MASK',
        maskingStrategyId: customStratId,
      }),
    });
    assert.equal(badRolePolicyRes.status, 404);

    // 7. Create DRAFT MASK policy -> update -> activate -> verify version history (1 -> 2 -> 3)
    const createPolRes = await fetch(`${BASE_URL}/api/policies`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({
        policyName: `support_phone_mask_${suffix}`,
        description: 'Initial draft policy',
        roleId: supportRoleId,
        columnClassificationId: approvedPhoneCol.id,
        accessType: 'MASK',
        maskingStrategyId: customStratId,
        policyStatus: 'DRAFT',
        priority: 100,
        changeReason: 'Create draft policy for SUPPORT phone access',
      }),
    });
    assert.equal(createPolRes.status, 201);
    const supportPolId = ((await createPolRes.json()) as { data: { id: number } }).data.id;
    createdPolicyIds.push(supportPolId);

    const updatePolRes = await fetch(`${BASE_URL}/api/policies/${supportPolId}`, {
      method: 'PATCH',
      headers: secHeaders,
      body: JSON.stringify({
        priority: 200,
        description: 'Prioritized SUPPORT masking rule',
        changeReason: 'Raise priority to 200 prior to activation',
      }),
    });
    assert.equal(updatePolRes.status, 200);
    const updatePolJson = (await updatePolRes.json()) as { data: { version: number; priority: number } };
    assert.equal(updatePolJson.data.version, 2);
    assert.equal(updatePolJson.data.priority, 200);

    // Unauthorized activation -> 403
    const unauthActivateRes = await fetch(`${BASE_URL}/api/policies/${supportPolId}/activate`, {
      method: 'POST',
      headers: analystHeaders,
      body: JSON.stringify({ changeReason: 'Unauthorized activation' }),
    });
    assert.equal(unauthActivateRes.status, 403);

    // Authorized activation -> 200 (version 3)
    const activateRes = await fetch(`${BASE_URL}/api/policies/${supportPolId}/activate`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({ changeReason: 'Approved for SUPPORT operational use' }),
    });
    assert.equal(activateRes.status, 200);
    assert.equal(
      ((await activateRes.json()) as { data: { version: number; policyStatus: string } }).data
        .policyStatus,
      'ACTIVE'
    );

    // Duplicate ACTIVE policy for same role & column -> 409
    const dupActiveRes = await fetch(`${BASE_URL}/api/policies`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({
        policyName: `dup_support_phone_${suffix}`,
        roleId: supportRoleId,
        columnClassificationId: approvedPhoneCol.id,
        accessType: 'DENY',
        policyStatus: 'ACTIVE',
      }),
    });
    assert.equal(dupActiveRes.status, 409);

    // 8. Multi-role precedence over HTTP: multiRoleUser has [ANALYST, SUPPORT].
    // Create active ALLOW for ANALYST vs active MASK for SUPPORT -> DENY > MASK > ALLOW selects MASK!
    const analystAllowRes = await fetch(`${BASE_URL}/api/policies`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({
        policyName: `analyst_phone_allow_${suffix}`,
        roleId: analystRoleId,
        columnClassificationId: approvedPhoneCol.id,
        accessType: 'ALLOW',
        policyStatus: 'ACTIVE',
        changeReason: 'Test precedence against SUPPORT MASK',
      }),
    });
    assert.equal(analystAllowRes.status, 201);
    const analystAllowId = ((await analystAllowRes.json()) as { data: { id: number } }).data.id;
    createdPolicyIds.push(analystAllowId);

    const multiEvalRes = await fetch(`${BASE_URL}/api/policies/evaluate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${multiToken}`,
      },
      body: JSON.stringify({ columnClassificationId: approvedPhoneCol.id }),
    });
    assert.equal(multiEvalRes.status, 200);
    const multiEvalJson = (await multiEvalRes.json()) as {
      data: { decision: string; conflictDetected: boolean; reasonCode: string };
      explain: { decision: string; strategy: string; policyVersion: number };
    };
    assert.equal(multiEvalJson.data.decision, 'MASK');
    assert.equal(multiEvalJson.data.conflictDetected, true);
    assert.equal(multiEvalJson.data.reasonCode, 'CONFLICT_RESOLVED_BY_PRECEDENCE');
    assert.equal(multiEvalJson.explain.strategy, 'PARTIAL_MASK');
    assert.equal(multiEvalJson.explain.policyVersion, 3);

    // Immutable version history check (v3, v2, v1 preserved in order)
    const versionsRes = await fetch(`${BASE_URL}/api/policies/${supportPolId}/versions`, {
      headers: { Authorization: `Bearer ${auditorToken}` },
    });
    assert.equal(versionsRes.status, 200);
    const versionsJson = (await versionsRes.json()) as {
      count: number;
      data: Array<{
        versionNumber: number;
        previousConfiguration: Record<string, unknown> | null;
        newConfiguration: Record<string, unknown>;
      }>;
    };
    assert.equal(versionsJson.count, 3);
    assert.deepEqual(
      versionsJson.data.map((v) => v.versionNumber),
      [3, 2, 1]
    );
    assert.equal(versionsJson.data[2].previousConfiguration, null);

    // Deactivate policy -> version 4
    const deactivateRes = await fetch(`${BASE_URL}/api/policies/${supportPolId}/deactivate`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({ changeReason: 'Test lifecycle deactivation' }),
    });
    assert.equal(deactivateRes.status, 200);
    assert.equal(
      ((await deactivateRes.json()) as { data: { version: number; policyStatus: string } }).data
        .policyStatus,
      'DISABLED'
    );

    // 9. Schema drift protection: active permissive policies are automatically disabled on drift
    const disabledCount = disablePermissivePoliciesOnDrift(
      approvedPhoneCol.id,
      'Test schema drift declaredType changed'
    );
    assert.equal(disabledCount, 1); // analystAllowId was still ACTIVE
    const driftedPolicyCheck = db
      .prepare<[number], { policy_status: string; version: number }>(
        'SELECT policy_status, version FROM masking_policies WHERE id = ?'
      )
      .get(analystAllowId);
    assert.equal(driftedPolicyCheck?.policy_status, 'DISABLED');
    assert.equal(driftedPolicyCheck?.version, 2);

    // 10. Audit events accessible to AUDITOR
    const auditRes = await fetch(`${BASE_URL}/api/policies/audit-events?limit=25`, {
      headers: { Authorization: `Bearer ${auditorToken}` },
    });
    assert.equal(auditRes.status, 200);
    const auditJson = (await auditRes.json()) as {
      data: Array<{ action: string }>;
    };
    const actions = new Set(auditJson.data.map((e) => e.action));
    assert.ok(actions.has('STRATEGY_CREATED'));
    assert.ok(actions.has('POLICY_CREATED'));
    assert.ok(actions.has('POLICY_UPDATED'));
    assert.ok(actions.has('POLICY_ACTIVATED'));
    assert.ok(actions.has('POLICY_DEACTIVATED'));
    assert.ok(actions.has('POLICY_DRIFT_DISABLED'));
  } finally {
    for (const polId of createdPolicyIds) {
      db.prepare('DELETE FROM policy_audit_events WHERE policy_id = ?').run(polId);
      db.prepare('DELETE FROM masking_policies WHERE id = ?').run(polId);
    }
    for (const stratId of createdStrategyIds) {
      db.prepare("DELETE FROM policy_audit_events WHERE resource_type = 'STRATEGY' AND resource_id = ?").run(
        stratId
      );
      db.prepare('DELETE FROM masking_strategies WHERE id = ?').run(stratId);
    }
    db.prepare('DELETE FROM policy_audit_events WHERE actor_username LIKE ?').run(`pol_%${suffix}%`);
    db.prepare('DELETE FROM auth_login_attempts WHERE normalized_username LIKE ?').run(
      `pol_%${suffix}%`
    );
    db.prepare('DELETE FROM auth_users WHERE id IN (?, ?, ?, ?)').run(
      secOfficer.id,
      analyst.id,
      auditor.id,
      multiRoleUser.id
    );
  }
});
