import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { getBankDatabase, getMetadataDatabase } from '../src/config/database';
import { initializeMetadataDatabase } from '../src/config/metadata';
import { provisionUser } from '../src/modules/auth/auth.service';
import { disablePermissivePoliciesOnDrift } from '../src/modules/policies/policy.repository';
import { QueryGatewayError } from '../src/modules/query-gateway/query-gateway.types';
import { resolveQueryMetadata } from '../src/modules/query-gateway/query-metadata-resolver.service';
import {
  validateBindParameters,
  validateParsedSelectAst,
} from '../src/modules/query-gateway/query-validator.service';
import { parseSqlToAst } from '../src/modules/query-gateway/sql-parser.service';

const BASE_URL = 'http://localhost:5000';

test('Stage 10 Parser, Read-Only Enforcement & Validator Tests', () => {
  // 1. Valid SELECT with comments and string literal containing SQL keywords
  const validAst = parseSqlToAst(
    "/* header */ SELECT c.cust_nm AS customer_name, c.emailid FROM customers AS c WHERE c.cust_nm != 'DELETE; DROP TABLE branches --' LIMIT 5 -- trailing"
  );
  const validated = validateParsedSelectAst(validAst);
  assert.equal(validated.statementType, 'select');
  assert.equal(validated.tables[0].tableName, 'customers');
  assert.equal(validated.tables[0].alias, 'c');
  assert.equal(validated.projections[0].outputField, 'customer_name');
  assert.equal(validated.projections[0].columnName, 'cust_nm');
  assert.equal(validated.requestedLimit, 5);

  // 2. Malformed SQL rejected
  assert.throws(
    () => parseSqlToAst('SELECT FROM WHERE ???'),
    (err: unknown) => err instanceof QueryGatewayError && err.code === 'INVALID_SQL'
  );

  // 3. Multiple statements rejected
  assert.throws(
    () => parseSqlToAst('SELECT region FROM branches; SELECT cust_nm FROM customers;'),
    (err: unknown) =>
      err instanceof QueryGatewayError && err.code === 'MULTIPLE_STATEMENTS_NOT_ALLOWED'
  );

  // 4. Write & DDL/administrative statements rejected
  const disallowedStatements = [
    "INSERT INTO branches (branch_code) VALUES ('X')",
    "UPDATE branches SET region = 'North'",
    'DELETE FROM branches',
    'DROP TABLE branches',
    'ALTER TABLE branches ADD COLUMN evil TEXT',
    'CREATE TABLE evil (id INT)',
    "ATTACH DATABASE 'temp.db' AS evil",
    'PRAGMA table_info(customers)',
  ];
  for (const stmt of disallowedStatements) {
    assert.throws(
      () => {
        const parsed = parseSqlToAst(stmt);
        validateParsedSelectAst(parsed);
      },
      (err: unknown) =>
        err instanceof QueryGatewayError &&
        (err.code === 'READ_ONLY_OPERATION_REQUIRED' || err.code === 'INVALID_SQL'),
      `Expected rejection for: ${stmt}`
    );
  }

  // 5. Unsupported syntax: subqueries, CTEs, functions, GROUP BY, UNION, LIMIT > 500
  const unsupportedQueries = [
    'SELECT cust_nm FROM customers WHERE customer_id IN (SELECT customer_id FROM accounts)',
    'WITH cte AS (SELECT region FROM branches) SELECT region FROM cte',
    'SELECT COUNT(*) AS total FROM customers',
    'SELECT UPPER(region) AS up_reg FROM branches',
    'SELECT region FROM branches GROUP BY region',
    'SELECT region FROM branches UNION SELECT city FROM customers',
    'SELECT region FROM branches LIMIT 501',
    'SELECT * FROM branches',
    "SELECT 'literal_only' AS note FROM branches",
    'SELECT region FROM branches ORDER BY 1',
  ];
  for (const q of unsupportedQueries) {
    assert.throws(
      () => {
        const parsed = parseSqlToAst(q);
        validateParsedSelectAst(parsed);
      },
      (err: unknown) => err instanceof QueryGatewayError,
      `Expected rejection for unsupported query: ${q}`
    );
  }

  // 6. Parameter validation checks (positional ?, missing, extra, invalid types)
  const paramParsed = validateParsedSelectAst(
    parseSqlToAst('SELECT region FROM branches WHERE region = ? AND branch_code = ?')
  );
  assert.equal(paramParsed.placeholderCount, 2);
  assert.deepEqual(validateBindParameters(['South', 101], 2), ['South', 101]);

  assert.throws(
    () => validateBindParameters(['South'], 2),
    (err: unknown) => err instanceof QueryGatewayError && err.code === 'INVALID_PARAMETERS'
  );
  assert.throws(
    () => validateBindParameters(['South', 101, 'extra'], 2),
    (err: unknown) => err instanceof QueryGatewayError && err.code === 'INVALID_PARAMETERS'
  );
  assert.throws(
    () => validateBindParameters([{ nested: 1 }, 'x'], 2),
    (err: unknown) => err instanceof QueryGatewayError && err.code === 'INVALID_PARAMETERS'
  );
  assert.throws(
    () => validateBindParameters([Number.NaN, 'x'], 2),
    (err: unknown) => err instanceof QueryGatewayError && err.code === 'INVALID_PARAMETERS'
  );
});

test('Stage 10 Metadata Resolution Tests: Tables, Aliases, Joins, Ambiguity & Unresolved Projections', () => {
  initializeMetadataDatabase();

  // 1. Valid alias & source retention
  const aliased = validateParsedSelectAst(
    parseSqlToAst('SELECT c.cust_nm AS customer_name, c.emailid AS customer_email FROM customers AS c')
  );
  const resolvedAliased = resolveQueryMetadata(aliased);
  assert.equal(resolvedAliased.primaryTableName, 'customers');
  assert.deepEqual(resolvedAliased.resolvedProjections, [
    {
      outputField: 'customer_name',
      sourceId: 'saffron_bank',
      schemaName: 'main',
      tableName: 'customers',
      columnName: 'cust_nm',
    },
    {
      outputField: 'customer_email',
      sourceId: 'saffron_bank',
      schemaName: 'main',
      tableName: 'customers',
      columnName: 'emailid',
    },
  ]);

  // 2. Qualified JOIN columns across two tables
  const joinQuery = validateParsedSelectAst(
    parseSqlToAst(
      'SELECT c.cust_nm AS customer_name, b.region AS branch_region FROM customers c INNER JOIN branches b ON c.home_branch = b.branch_code'
    )
  );
  const resolvedJoin = resolveQueryMetadata(joinQuery);
  assert.equal(resolvedJoin.resolvedTables.length, 2);
  assert.equal(resolvedJoin.resolvedProjections[1].tableName, 'branches');
  assert.equal(resolvedJoin.resolvedProjections[1].columnName, 'region');

  // 3. Unknown table & sqlite internal table rejected
  assert.throws(
    () => resolveQueryMetadata(validateParsedSelectAst(parseSqlToAst('SELECT x FROM unknown_tbl'))),
    (err: unknown) => err instanceof QueryGatewayError && err.code === 'UNKNOWN_TABLE'
  );
  assert.throws(
    () => resolveQueryMetadata(validateParsedSelectAst(parseSqlToAst('SELECT name FROM sqlite_schema'))),
    (err: unknown) => err instanceof QueryGatewayError && err.code === 'UNKNOWN_TABLE'
  );

  // 4. Unknown column rejected
  assert.throws(
    () =>
      resolveQueryMetadata(
        validateParsedSelectAst(parseSqlToAst('SELECT secret_col FROM customers'))
      ),
    (err: unknown) => err instanceof QueryGatewayError && err.code === 'UNKNOWN_COLUMN'
  );

  // 5. Ambiguous unqualified column across joined tables rejected ("city" exists on both customers and branches)
  assert.throws(
    () =>
      resolveQueryMetadata(
        validateParsedSelectAst(
          parseSqlToAst(
            'SELECT city FROM customers c INNER JOIN branches b ON c.home_branch = b.branch_code'
          )
        )
      ),
    (err: unknown) => err instanceof QueryGatewayError && err.code === 'AMBIGUOUS_COLUMN'
  );

  // 6. Duplicate output aliases rejected at AST validation
  assert.throws(
    () =>
      validateParsedSelectAst(
        parseSqlToAst('SELECT cust_nm AS out_val, emailid AS out_val FROM customers')
      ),
    (err: unknown) => err instanceof QueryGatewayError && err.code === 'AMBIGUOUS_COLUMN'
  );
});

test('Stage 10 API & End-to-End Read-Only Execution, Parameter Binding, Stage 8/9 Masking & Security Tests', async () => {
  initializeMetadataDatabase();
  const db = getMetadataDatabase();
  assert.equal(getBankDatabase().readonly, true);

  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const password = `QryGw!${crypto.randomBytes(8).toString('hex')}`;

  const secOfficer = await provisionUser({
    username: `qg_secoff_${suffix}`,
    email: `qg_secoff_${suffix}@masklens.test`,
    password,
    roleNames: ['SECURITY_OFFICER'],
  });
  const developer = await provisionUser({
    username: `qg_dev_${suffix}`,
    email: `qg_dev_${suffix}@masklens.test`,
    password,
    roleNames: ['DEVELOPER'],
  });
  const auditor = await provisionUser({
    username: `qg_aud_${suffix}`,
    email: `qg_aud_${suffix}@masklens.test`,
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
        await fetch(`${BASE_URL}/api/query/execute`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sql: 'SELECT region FROM branches LIMIT 1' }),
        })
      ).status,
      401
    );

    const secToken = await loginAs(secOfficer.username);
    const devToken = await loginAs(developer.username);
    const audToken = await loginAs(auditor.username);

    const secHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${secToken}` };
    const devHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` };

    // 2. AUDITOR lacks QUERY_EXECUTE -> 403
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/query/execute`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${audToken}` },
          body: JSON.stringify({ sql: 'SELECT region FROM branches LIMIT 1' }),
        })
      ).status,
      403
    );

    // 3. Reject client-supplied overrides (roles, policies, decisions, rows, classifications, strategies)
    for (const forbiddenBody of [
      { sql: 'SELECT region FROM branches LIMIT 1', roles: ['ADMIN'] },
      { sql: 'SELECT region FROM branches LIMIT 1', decisions: { region: 'ALLOW' } },
      { sql: 'SELECT region FROM branches LIMIT 1', rows: [{ region: 'FAKE' }] },
      { sql: 'SELECT region FROM branches LIMIT 1', classifications: { region: 'PUBLIC' } },
      { sql: 'SELECT region FROM branches LIMIT 1', maskingStrategy: 'FULL_MASK' },
      { sql: 'SELECT region FROM branches LIMIT 1', userId: 1 },
    ]) {
      const badRes = await fetch(`${BASE_URL}/api/query/execute`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify(forbiddenBody),
      });
      assert.equal(badRes.status, 400);
    }

    // 4. Invalid SQL returns sanitized 400 without paths or stack traces
    const invalidRes = await fetch(`${BASE_URL}/api/query/execute`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({ sql: 'DELETE FROM branches' }),
    });
    assert.equal(invalidRes.status, 400);
    const invalidJson = (await invalidRes.json()) as {
      success: boolean;
      code: string;
      message: string;
    };
    assert.equal(invalidJson.success, false);
    assert.equal(invalidJson.code, 'READ_ONLY_OPERATION_REQUIRED');
    assert.equal(invalidJson.message.includes('D:\\'), false);

    // 5. Lookup classifications & create active Stage 8 policies for DEVELOPER role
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

    const clsCustomers = (
      (await (
        await fetch(`${BASE_URL}/api/classification/results?tableName=customers`, {
          headers: secHeaders,
        })
      ).json()) as {
        data: Array<{ id: number; columnName: string; isQuarantined: boolean }>;
      }
    ).data;
    const clsBranches = (
      (await (
        await fetch(`${BASE_URL}/api/classification/results?tableName=branches`, {
          headers: secHeaders,
        })
      ).json()) as {
        data: Array<{ id: number; columnName: string; isQuarantined: boolean }>;
      }
    ).data;

    const clsAccounts = (
      (await (
        await fetch(`${BASE_URL}/api/classification/results?tableName=accounts`, {
          headers: secHeaders,
        })
      ).json()) as {
        data: Array<{ id: number; columnName: string; isQuarantined: boolean }>;
      }
    ).data;

    const nameCol = clsCustomers.find((c) => c.columnName === 'cust_nm' && !c.isQuarantined)!;
    const emailCol = clsCustomers.find((c) => c.columnName === 'emailid' && !c.isQuarantined)!;
    const mobCol = clsCustomers.find((c) => c.columnName === 'mob_no' && !c.isQuarantined)!;
    const quarantinedCustCol = clsCustomers.find((c) => c.columnName === 'customer_id' && c.isQuarantined)!;
    const branchRegionCol = clsBranches.find((c) => c.columnName === 'region' && !c.isQuarantined)!;
    const branchIfscCol = clsBranches.find((c) => c.columnName === 'ifsc' && !c.isQuarantined)!;
    const acctIfscCol = clsAccounts.find((c) => c.columnName === 'ifsc' && !c.isQuarantined)!;
    const acctNoCol = clsAccounts.find((c) => c.columnName === 'account_no' && !c.isQuarantined)!;

    const createPol = async (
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
          changeReason: 'Stage 10 gateway test policy',
        }),
      });
      assert.equal(r.status, 201);
      const id = ((await r.json()) as { data: { id: number } }).data.id;
      createdPolicyIds.push(id);
      return id;
    };

    const allowNamePolicyId = await createPol(`qg_allow_name_${suffix}`, nameCol.id, 'ALLOW', null);
    await createPol(`qg_mask_email_${suffix}`, emailCol.id, 'MASK', stratMap.get('SYS_EMAIL_MASK')!);
    await createPol(`qg_mask_mob_${suffix}`, mobCol.id, 'MASK', stratMap.get('SYS_LAST4')!);
    await createPol(`qg_allow_region_${suffix}`, branchRegionCol.id, 'ALLOW', null);
    await createPol(`qg_allow_bifsc_${suffix}`, branchIfscCol.id, 'ALLOW', null);
    await createPol(`qg_allow_aifsc_${suffix}`, acctIfscCol.id, 'ALLOW', null);
    await createPol(`qg_mask_acctno_${suffix}`, acctNoCol.id, 'MASK', stratMap.get('SYS_LAST4')!);

    // 6. Real SQLite execution with aliased projections, authorized JOIN (both sides ALLOW), ALLOW + MASK + QUARANTINED DENY
    const custExecRes = await fetch(`${BASE_URL}/api/query/execute`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        sql: `
          SELECT
            c.cust_nm AS customer_name,
            c.emailid AS customer_email,
            c.mob_no,
            c.customer_id
          FROM customers AS c
          LIMIT 3
        `,
      }),
    });
    assert.equal(custExecRes.status, 200);
    const custJson = (await custExecRes.json()) as {
      success: boolean;
      rows: Array<Record<string, unknown>>;
      summary: {
        totalRows: number;
        permittedFields: string[];
        maskedFields: string[];
        deniedFields: string[];
      };
      explainMyMask: Array<{
        field: string;
        column: string;
        table: string;
        classification: string;
        decision: string;
        strategyName: string | null;
        execution: string;
        reasonCode: string;
      }>;
      queryMetadata: {
        statementType: string;
        rowLimitApplied: number;
      };
    };

    assert.equal(custJson.success, true);
    assert.equal(custJson.queryMetadata.statementType, 'SELECT');
    assert.equal(custJson.queryMetadata.rowLimitApplied, 3);
    assert.ok(custJson.rows.length > 0 && custJson.rows.length <= 3);
    assert.deepEqual(custJson.summary.permittedFields, ['customer_name']);
    assert.deepEqual(custJson.summary.maskedFields, ['customer_email', 'mob_no']);
    assert.deepEqual(custJson.summary.deniedFields, ['customer_id']);

    for (const row of custJson.rows) {
      assert.equal(typeof row.customer_name, 'string');
      assert.ok(String(row.customer_email).includes('***@'));
      assert.ok(String(row.mob_no).startsWith('XXXXXX'));
      assert.equal('customer_id' in row, false);
    }

    // Aliased column kept PII_HIGH classification from source customers.emailid
    const emailExplain = custJson.explainMyMask.find((e) => e.field === 'customer_email');
    assert.equal(emailExplain?.table, 'customers');
    assert.equal(emailExplain?.column, 'emailid');
    assert.equal(emailExplain?.classification, 'PII_HIGH');
    assert.equal(emailExplain?.strategyName, 'SYS_EMAIL_MASK');
    assert.equal(emailExplain?.execution, 'MASKED');

    const quarExplain = custJson.explainMyMask.find((e) => e.field === quarantinedCustCol.columnName);
    assert.equal(quarExplain?.decision, 'DENY');
    assert.equal(quarExplain?.reasonCode, 'COLUMN_QUARANTINED');

    // Authorized JOIN using approved ALLOW IFSC keys
    const joinExecRes = await fetch(`${BASE_URL}/api/query/execute`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        sql: `
          SELECT
            a.account_no AS masked_acct,
            b.region AS branch_region,
            b.branch_nm
          FROM accounts AS a
          INNER JOIN branches AS b ON a.ifsc = b.ifsc
          LIMIT 2
        `,
      }),
    });
    assert.equal(joinExecRes.status, 200);
    const joinJson = (await joinExecRes.json()) as {
      rows: Array<Record<string, unknown>>;
      summary: { permittedFields: string[]; maskedFields: string[]; deniedFields: string[] };
    };
    assert.deepEqual(joinJson.summary.permittedFields, ['branch_region']);
    assert.deepEqual(joinJson.summary.maskedFields, ['masked_acct']);
    assert.deepEqual(joinJson.summary.deniedFields, ['branch_nm']);
    assert.ok(joinJson.rows.length > 0);
    assert.ok(String(joinJson.rows[0].masked_acct).startsWith('X'));
    assert.equal('branch_nm' in joinJson.rows[0], false);

    // 7. SQL injection attempt inside positional parameter value cannot execute SQL
    const sqliParamRes = await fetch(`${BASE_URL}/api/query/execute`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        sql: 'SELECT region FROM branches WHERE region = ? LIMIT 5',
        parameters: ["South' OR '1'='1"],
      }),
    });
    assert.equal(sqliParamRes.status, 200);
    const sqliJson = (await sqliParamRes.json()) as { rows: unknown[] };
    assert.equal(sqliJson.rows.length, 0);

    // 8. Deactivating policy immediately removes ALLOW access on next query
    const deactRes = await fetch(`${BASE_URL}/api/policies/${allowNamePolicyId}/deactivate`, {
      method: 'POST',
      headers: secHeaders,
      body: JSON.stringify({ changeReason: 'Stage 10 deactivation check' }),
    });
    assert.equal(deactRes.status, 200);

    const afterDeactRes = await fetch(`${BASE_URL}/api/query/execute`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({ sql: 'SELECT cust_nm FROM customers LIMIT 1' }),
    });
    assert.equal(afterDeactRes.status, 200);
    const afterDeactJson = (await afterDeactRes.json()) as {
      rows: Array<Record<string, unknown>>;
      summary: { deniedFields: string[] };
    };
    assert.deepEqual(afterDeactJson.summary.deniedFields, ['cust_nm']);
    assert.equal('cust_nm' in afterDeactJson.rows[0], false);

    // 9. Drift-disabled policy fails closed
    const driftDisabled = disablePermissivePoliciesOnDrift(mobCol.id, 'Stage 10 drift simulation');
    assert.equal(driftDisabled, 1);

    const afterDriftRes = await fetch(`${BASE_URL}/api/query/execute`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({ sql: 'SELECT mob_no FROM customers LIMIT 1' }),
    });
    assert.equal(afterDriftRes.status, 200);
    const afterDriftJson = (await afterDriftRes.json()) as {
      rows: Array<Record<string, unknown>>;
      summary: { deniedFields: string[] };
    };
    assert.deepEqual(afterDriftJson.summary.deniedFields, ['mob_no']);
    assert.equal('mob_no' in afterDriftJson.rows[0], false);
  } finally {
    for (const polId of createdPolicyIds) {
      db.prepare('DELETE FROM policy_audit_events WHERE policy_id = ?').run(polId);
      db.prepare('DELETE FROM masking_policies WHERE id = ?').run(polId);
    }
    db.prepare('DELETE FROM policy_audit_events WHERE actor_username LIKE ?').run(`qg_%${suffix}%`);
    db.prepare('DELETE FROM auth_login_attempts WHERE normalized_username LIKE ?').run(
      `qg_%${suffix}%`
    );
    db.prepare('DELETE FROM auth_users WHERE id IN (?, ?, ?)').run(
      secOfficer.id,
      developer.id,
      auditor.id
    );
  }
});

test('Dry-Run Query Validation API (POST /api/query/validate): All 25 Security, Policy, Inference & Rejection Scenarios', async () => {
  initializeMetadataDatabase();
  const db = getMetadataDatabase();
  assert.equal(getBankDatabase().readonly, true);

  const suffix = `val_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const password = `QryVal!${crypto.randomBytes(8).toString('hex')}`;

  const secOfficer = await provisionUser({
    username: `qv_secoff_${suffix}`,
    email: `qv_secoff_${suffix}@masklens.test`,
    password,
    roleNames: ['SECURITY_OFFICER'],
  });
  const developer = await provisionUser({
    username: `qv_dev_${suffix}`,
    email: `qv_dev_${suffix}@masklens.test`,
    password,
    roleNames: ['DEVELOPER'],
  });
  const auditor = await provisionUser({
    username: `qv_aud_${suffix}`,
    email: `qv_aud_${suffix}@masklens.test`,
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
    // 20. Unauthenticated request -> 401
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/query/validate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sql: 'SELECT region FROM branches LIMIT 1' }),
        })
      ).status,
      401
    );

    const secToken = await loginAs(secOfficer.username);
    const devToken = await loginAs(developer.username);
    const audToken = await loginAs(auditor.username);

    const secHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${secToken}` };
    const devHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` };

    // 21. Authenticated user without QUERY_EXECUTE permission (AUDITOR) -> 403
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/query/validate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${audToken}` },
          body: JSON.stringify({ sql: 'SELECT region FROM branches LIMIT 1' }),
        })
      ).status,
      403
    );

    // 25. Forged client-supplied role/user/policy overrides rejected -> 400
    for (const forgedPayload of [
      { sql: 'SELECT region FROM branches LIMIT 1', roles: ['ADMIN'] },
      { sql: 'SELECT region FROM branches LIMIT 1', userId: 1 },
      { sql: 'SELECT region FROM branches LIMIT 1', classifications: { region: 'PUBLIC' } },
      { sql: 'SELECT region FROM branches LIMIT 1', decisions: { region: 'ALLOW' } },
    ]) {
      const forgedRes = await fetch(`${BASE_URL}/api/query/validate`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify(forgedPayload),
      });
      assert.equal(forgedRes.status, 400);
      const forgedJson = (await forgedRes.json()) as { valid: boolean; code: string };
      assert.equal(forgedJson.valid, false);
      assert.equal(forgedJson.code, 'INVALID_PARAMETERS');
    }

    // Lookup classification IDs & seed explicit Stage 8 policies for DEVELOPER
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

    const fetchTableCls = async (tableName: string) => {
      const r = await fetch(`${BASE_URL}/api/classification/results?tableName=${tableName}`, {
        headers: secHeaders,
      });
      assert.equal(r.status, 200);
      return ((await r.json()) as {
        data: Array<{ id: number; columnName: string; isQuarantined: boolean }>;
      }).data;
    };

    const clsCustomers = await fetchTableCls('customers');
    const clsBranches = await fetchTableCls('branches');
    const clsAccounts = await fetchTableCls('accounts');

    const custNameCol = clsCustomers.find((c) => c.columnName === 'cust_nm' && !c.isQuarantined)!;
    const custEmailCol = clsCustomers.find((c) => c.columnName === 'emailid' && !c.isQuarantined)!;
    const custMobCol = clsCustomers.find((c) => c.columnName === 'mob_no' && !c.isQuarantined)!;
    const custQuarantinedCol = clsCustomers.find((c) => c.columnName === 'customer_id' && c.isQuarantined)!;
    const branchRegionCol = clsBranches.find((c) => c.columnName === 'region' && !c.isQuarantined)!;
    const branchIfscCol = clsBranches.find((c) => c.columnName === 'ifsc' && !c.isQuarantined)!;
    const acctIfscCol = clsAccounts.find((c) => c.columnName === 'ifsc' && !c.isQuarantined)!;
    const acctNoCol = clsAccounts.find((c) => c.columnName === 'account_no' && !c.isQuarantined)!;

    const addPol = async (
      name: string,
      colId: number,
      accessType: 'ALLOW' | 'MASK' | 'DENY',
      stratId: number | null
    ) => {
      const res = await fetch(`${BASE_URL}/api/policies`, {
        method: 'POST',
        headers: secHeaders,
        body: JSON.stringify({
          policyName: name,
          roleId: devRoleId,
          columnClassificationId: colId,
          accessType,
          maskingStrategyId: stratId,
          policyStatus: 'ACTIVE',
          changeReason: 'Dry-run validation test policy',
        }),
      });
      assert.equal(res.status, 201);
      const id = ((await res.json()) as { data: { id: number } }).data.id;
      createdPolicyIds.push(id);
      return id;
    };

    await addPol(`qv_allow_region_${suffix}`, branchRegionCol.id, 'ALLOW', null);
    await addPol(`qv_allow_bifsc_${suffix}`, branchIfscCol.id, 'ALLOW', null);
    await addPol(`qv_allow_aifsc_${suffix}`, acctIfscCol.id, 'ALLOW', null);
    await addPol(`qv_allow_cname_${suffix}`, custNameCol.id, 'ALLOW', null);
    await addPol(`qv_mask_email_${suffix}`, custEmailCol.id, 'MASK', stratMap.get('SYS_EMAIL_MASK')!);
    await addPol(`qv_deny_mob_${suffix}`, custMobCol.id, 'DENY', null);
    await addPol(`qv_mask_acctno_${suffix}`, acctNoCol.id, 'MASK', stratMap.get('SYS_LAST4')!);

    // Helper for dry-run validate calls
    const callValidate = (sql: string, parameters?: unknown[]) =>
      fetch(`${BASE_URL}/api/query/validate`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify(parameters !== undefined ? { sql, parameters } : { sql }),
      });

    // 1. Simple SELECT -> 200 ACCEPTED, dryRun=true, executedAgainstDatabase=false, no rows returned
    const simpleRes = await callValidate('SELECT region FROM branches LIMIT 5');
    assert.equal(simpleRes.status, 200);
    const simpleJson = (await simpleRes.json()) as Record<string, unknown>;
    assert.equal(simpleJson.valid, true);
    assert.equal(simpleJson.status, 'ACCEPTED');
    assert.equal(simpleJson.dryRun, true);
    assert.equal(simpleJson.executedAgainstDatabase, false);
    assert.equal(simpleJson.statementType, 'SELECT');
    assert.equal('rows' in simpleJson, false);

    // 2, 3, 23. SELECT with aliases, multiple columns, and Policy MASK enforcement (ALLOW + MASK)
    const aliasMultiRes = await callValidate(
      'SELECT c.cust_nm AS customer_name, c.emailid AS contact_email FROM customers AS c LIMIT 5'
    );
    assert.equal(aliasMultiRes.status, 200);
    const aliasMultiJson = (await aliasMultiRes.json()) as {
      valid: boolean;
      policyDecisions: Array<{
        clause: string;
        outputField?: string;
        columnName: string;
        decision: string;
        classification: string;
      }>;
      securityValidation: { maskedProjections: number; deniedProjections: number };
    };
    assert.equal(aliasMultiJson.valid, true);
    assert.equal(aliasMultiJson.securityValidation.maskedProjections, 1);
    assert.equal(aliasMultiJson.securityValidation.deniedProjections, 0);
    const emailDecision = aliasMultiJson.policyDecisions.find((d) => d.outputField === 'contact_email');
    assert.equal(emailDecision?.columnName, 'emailid');
    assert.equal(emailDecision?.decision, 'MASK');
    assert.equal(emailDecision?.classification, 'PII_HIGH');

    // 4. Valid parameterized SELECT with ALLOW WHERE column
    const whereOkRes = await callValidate(
      'SELECT region FROM branches WHERE region = ? LIMIT 5',
      ['South']
    );
    assert.equal(whereOkRes.status, 200);

    // 5. Valid SELECT with authorized JOIN (both IFSC keys ALLOW, projected MASK account_no)
    const joinOkRes = await callValidate(
      'SELECT a.account_no AS masked_acct, b.region AS branch_region FROM accounts AS a INNER JOIN branches AS b ON a.ifsc = b.ifsc LIMIT 5'
    );
    assert.equal(joinOkRes.status, 200);

    // 6. Ambiguous JOIN columns -> 400 AMBIGUOUS_COLUMN
    const ambJoinRes = await callValidate(
      'SELECT ifsc FROM accounts a INNER JOIN branches b ON a.ifsc = b.ifsc LIMIT 5'
    );
    assert.equal(ambJoinRes.status, 400);
    assert.equal(((await ambJoinRes.json()) as { code: string }).code, 'AMBIGUOUS_COLUMN');

    // 7. Restricted column (MASK & DENY) in WHERE -> 403 INFERENCE_PROTECTION_REJECTED with clause=WHERE
    for (const badWhereSql of [
      'SELECT cust_nm FROM customers WHERE emailid = ? LIMIT 5',
      'SELECT cust_nm FROM customers WHERE mob_no = ? LIMIT 5',
    ]) {
      const r = await callValidate(badWhereSql, ['sensitive_value_never_logged']);
      assert.equal(r.status, 403);
      const j = (await r.json()) as {
        valid: boolean;
        code: string;
        rejection: { clause: string | null; errorCode: string };
      };
      assert.equal(j.valid, false);
      assert.equal(j.code, 'INFERENCE_PROTECTION_REJECTED');
      assert.equal(j.rejection.clause, 'WHERE');
    }

    // 8. Restricted column in JOIN ON -> 403 INFERENCE_PROTECTION_REJECTED with clause=JOIN_ON
    const badJoinRes = await callValidate(
      'SELECT a.account_no, b.region FROM accounts a INNER JOIN branches b ON a.account_no = b.ifsc LIMIT 5'
    );
    assert.equal(badJoinRes.status, 403);
    const badJoinJson = (await badJoinRes.json()) as {
      code: string;
      rejection: { clause: string | null };
    };
    assert.equal(badJoinJson.code, 'INFERENCE_PROTECTION_REJECTED');
    assert.equal(badJoinJson.rejection.clause, 'JOIN_ON');

    // 9. GROUP BY rejected fail-closed -> 400 UNSUPPORTED_QUERY
    const groupByRes = await callValidate('SELECT region FROM branches GROUP BY region');
    assert.equal(groupByRes.status, 400);
    assert.equal(((await groupByRes.json()) as { code: string }).code, 'UNSUPPORTED_QUERY');

    // 10. Restricted column in ORDER BY -> 403 INFERENCE_PROTECTION_REJECTED with clause=ORDER_BY
    const badOrderRes = await callValidate('SELECT cust_nm FROM customers ORDER BY emailid LIMIT 5');
    assert.equal(badOrderRes.status, 403);
    const badOrderJson = (await badOrderRes.json()) as {
      code: string;
      rejection: { clause: string | null };
    };
    assert.equal(badOrderJson.code, 'INFERENCE_PROTECTION_REJECTED');
    assert.equal(badOrderJson.rejection.clause, 'ORDER_BY');

    // 11, 12, 13, 14, 15, 16, 17, 18, 19. Syntax, DDL, DML, Multi-stmt, CTE, Subquery, Unknown identifiers -> 400
    const expectedBadQueries: Array<{ sql: string; expectedCode: string }> = [
      { sql: 'SELECT cust_nm FROM customers WHERE customer_id IN (SELECT customer_id FROM accounts)', expectedCode: 'UNSUPPORTED_QUERY' },
      { sql: 'WITH cte AS (SELECT region FROM branches) SELECT region FROM cte', expectedCode: 'UNSUPPORTED_QUERY' },
      { sql: 'SELECT non_existent_col FROM branches', expectedCode: 'UNKNOWN_COLUMN' },
      { sql: 'SELECT region FROM nonexistent_table', expectedCode: 'UNKNOWN_TABLE' },
      { sql: 'SELECT FROM WHERE ???', expectedCode: 'INVALID_SQL' },
      { sql: 'SELECT region FROM branches; SELECT cust_nm FROM customers;', expectedCode: 'MULTIPLE_STATEMENTS_NOT_ALLOWED' },
      { sql: "INSERT INTO branches (branch_code) VALUES ('X')", expectedCode: 'READ_ONLY_OPERATION_REQUIRED' },
      { sql: "UPDATE branches SET region = 'North'", expectedCode: 'READ_ONLY_OPERATION_REQUIRED' },
      { sql: 'DELETE FROM branches', expectedCode: 'READ_ONLY_OPERATION_REQUIRED' },
      { sql: 'DROP TABLE branches', expectedCode: 'READ_ONLY_OPERATION_REQUIRED' },
      { sql: 'ALTER TABLE branches ADD COLUMN evil TEXT', expectedCode: 'READ_ONLY_OPERATION_REQUIRED' },
      { sql: 'CREATE TABLE evil (id INT)', expectedCode: 'READ_ONLY_OPERATION_REQUIRED' },
      { sql: 'SELECT * FROM branches', expectedCode: 'UNRESOLVED_PROJECTION' },
      { sql: 'SELECT COUNT(*) AS cnt FROM branches', expectedCode: 'UNRESOLVED_PROJECTION' },
    ];
    for (const tc of expectedBadQueries) {
      const r = await callValidate(tc.sql);
      assert.equal(r.status, 400, `Expected 400 for SQL: ${tc.sql}`);
      const j = (await r.json()) as { valid: boolean; status: string; code: string };
      assert.equal(j.valid, false);
      assert.equal(j.status, 'REJECTED');
      assert.equal(j.code, tc.expectedCode, `Unexpected error code for SQL: ${tc.sql}`);
    }

    // 22. Policy DENY enforcement in SELECT -> 403 POLICY_DENIED
    const denySelectRes = await callValidate('SELECT mob_no FROM customers LIMIT 5');
    assert.equal(denySelectRes.status, 403);
    const denySelectJson = (await denySelectRes.json()) as {
      valid: boolean;
      code: string;
      rejection: { clause: string | null };
    };
    assert.equal(denySelectJson.valid, false);
    assert.equal(denySelectJson.code, 'POLICY_DENIED');
    assert.equal(denySelectJson.rejection.clause, 'SELECT');

    // 24. Quarantined column rejection in SELECT -> 403 QUARANTINED_COLUMN
    const quarSelectRes = await callValidate(
      `SELECT ${custQuarantinedCol.columnName} FROM customers LIMIT 5`
    );
    assert.equal(quarSelectRes.status, 403);
    const quarSelectJson = (await quarSelectRes.json()) as {
      valid: boolean;
      code: string;
      rejection: { clause: string | null; decisionReasonCode: string };
    };
    assert.equal(quarSelectJson.valid, false);
    assert.equal(quarSelectJson.code, 'QUARANTINED_COLUMN');
    assert.equal(quarSelectJson.rejection.clause, 'SELECT');
    assert.equal(quarSelectJson.rejection.decisionReasonCode, 'COLUMN_QUARANTINED');
  } finally {
    for (const polId of createdPolicyIds) {
      db.prepare('DELETE FROM policy_audit_events WHERE policy_id = ?').run(polId);
      db.prepare('DELETE FROM masking_policies WHERE id = ?').run(polId);
    }
    db.prepare('DELETE FROM policy_audit_events WHERE actor_username LIKE ?').run(`qv_%${suffix}%`);
    db.prepare('DELETE FROM auth_login_attempts WHERE normalized_username LIKE ?').run(
      `qv_%${suffix}%`
    );
    db.prepare('DELETE FROM auth_users WHERE id IN (?, ?, ?)').run(
      secOfficer.id,
      developer.id,
      auditor.id
    );
  }
});

test('Customer Lookup Search Restrictions: Backend Enforcement for SUPPORT & LIKE Patterns', async () => {
  initializeMetadataDatabase();
  const db = getMetadataDatabase();
  assert.equal(getBankDatabase().readonly, true);

  const likeAst = validateParsedSelectAst(
    parseSqlToAst('SELECT cust_nm FROM customers WHERE cust_nm LIKE ? LIMIT 25')
  );
  assert.equal(likeAst.likePatterns?.length, 1);
  assert.equal(likeAst.likePatterns?.[0].paramIndex, 0);
  assert.deepEqual(likeAst.whereOperators, ['LIKE']);

  const suffix = `sup_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const password = `SupLookup!${crypto.randomBytes(8).toString('hex')}`;

  const secOfficer = await provisionUser({
    username: `qsup_sec_${suffix}`,
    email: `qsup_sec_${suffix}@masklens.test`,
    password,
    roleNames: ['SECURITY_OFFICER'],
  });
  const supportUser = await provisionUser({
    username: `qsup_sup_${suffix}`,
    email: `qsup_sup_${suffix}@masklens.test`,
    password,
    roleNames: ['SUPPORT'],
  });
  const auditor = await provisionUser({
    username: `qsup_aud_${suffix}`,
    email: `qsup_aud_${suffix}@masklens.test`,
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
    const supportToken = await loginAs(supportUser.username);
    const auditorToken = await loginAs(auditor.username);

    const secHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${secToken}` };
    const supportHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${supportToken}`,
    };
    const auditorHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${auditorToken}`,
    };

    const supportRoleId = db
      .prepare<[], { id: number }>("SELECT id FROM rbac_roles WHERE name = 'SUPPORT'")
      .get()!.id;
    const stratMap = new Map(
      db
        .prepare<[], { id: number; strategy_name: string }>(
          'SELECT id, strategy_name FROM masking_strategies'
        )
        .all()
        .map((s) => [s.strategy_name, s.id])
    );

    const clsCustomers = (
      (await (
        await fetch(`${BASE_URL}/api/classification/results?tableName=customers`, {
          headers: secHeaders,
        })
      ).json()) as {
        data: Array<{ id: number; columnName: string; isQuarantined: boolean }>;
      }
    ).data;

    const ensureSupportPolicy = async (
      columnName: string,
      accessType: 'ALLOW' | 'MASK',
      strategyName?: string
    ) => {
      const col = clsCustomers.find((c) => c.columnName === columnName);
      assert.ok(col, `Expected classification for customers.${columnName}`);
      const existing = db
        .prepare<[number, number], { id: number }>(
          "SELECT id FROM masking_policies WHERE role_id = ? AND column_classification_id = ? AND policy_status = 'ACTIVE' LIMIT 1"
        )
        .get(supportRoleId, col.id);
      if (existing) {
        return;
      }
      const res = await fetch(`${BASE_URL}/api/policies`, {
        method: 'POST',
        headers: secHeaders,
        body: JSON.stringify({
          policyName: `qsup_${columnName}_${suffix}`,
          roleId: supportRoleId,
          columnClassificationId: col.id,
          accessType,
          maskingStrategyId: strategyName ? stratMap.get(strategyName) ?? null : null,
          policyStatus: 'ACTIVE',
          changeReason: 'Test SUPPORT customer lookup search enforcement',
        }),
      });
      assert.equal(res.status, 201, `Failed creating test policy for ${columnName}`);
      const json = (await res.json()) as { data: { id: number } };
      createdPolicyIds.push(json.data.id);
    };

    await ensureSupportPolicy('cust_nm', 'ALLOW');
    await ensureSupportPolicy('dob_dt', 'MASK', 'SYS_FULL_MASK');
    await ensureSupportPolicy('mob_no', 'MASK', 'SYS_LAST4');
    await ensureSupportPolicy('emailid', 'MASK', 'SYS_EMAIL_MASK');

    // 1. AUDITOR lacks QUERY_EXECUTE -> 403
    const audRes = await fetch(`${BASE_URL}/api/query/execute`, {
      method: 'POST',
      headers: auditorHeaders,
      body: JSON.stringify({
        connectionId: 'saffron_bank',
        sql: 'SELECT cust_nm FROM customers WHERE cust_nm LIKE ? LIMIT 25',
        parameters: ['%sukh%'],
      }),
    });
    assert.equal(audRes.status, 403);

    // 2. SUPPORT unbounded full-list query without WHERE -> 400 INVALID_PARAMETERS
    const unboundedRes = await fetch(`${BASE_URL}/api/query/execute`, {
      method: 'POST',
      headers: supportHeaders,
      body: JSON.stringify({
        connectionId: 'saffron_bank',
        sql: 'SELECT cust_nm, dob_dt, mob_no, emailid FROM customers LIMIT 25',
        parameters: [],
      }),
    });
    assert.equal(unboundedRes.status, 400);
    assert.equal(((await unboundedRes.json()) as { code: string }).code, 'INVALID_PARAMETERS');

    // 3. SUPPORT wildcard / short search patterns rejected -> 400 INVALID_PARAMETERS
    for (const badParam of ['%%', '%a%', '%_%', '  a  ']) {
      const shortRes = await fetch(`${BASE_URL}/api/query/execute`, {
        method: 'POST',
        headers: supportHeaders,
        body: JSON.stringify({
          connectionId: 'saffron_bank',
          sql: 'SELECT cust_nm FROM customers WHERE cust_nm LIKE ? LIMIT 25',
          parameters: [badParam],
        }),
      });
      assert.equal(shortRes.status, 400, `Expected 400 for short/wildcard LIKE pattern: ${badParam}`);
      assert.equal(((await shortRes.json()) as { code: string }).code, 'INVALID_PARAMETERS');
    }

    // 4. SUPPORT negative operator bypass rejected -> 403 POLICY_DENIED
    const negOpRes = await fetch(`${BASE_URL}/api/query/execute`, {
      method: 'POST',
      headers: supportHeaders,
      body: JSON.stringify({
        connectionId: 'saffron_bank',
        sql: 'SELECT cust_nm FROM customers WHERE cust_nm != ? LIMIT 25',
        parameters: ['zzzzzz'],
      }),
    });
    assert.equal(negOpRes.status, 403);
    assert.equal(((await negOpRes.json()) as { code: string }).code, 'POLICY_DENIED');

    // 5. SUPPORT missing LIMIT or LIMIT > 25 rejected -> 400 QUERY_LIMIT_EXCEEDED
    const highLimitRes = await fetch(`${BASE_URL}/api/query/execute`, {
      method: 'POST',
      headers: supportHeaders,
      body: JSON.stringify({
        connectionId: 'saffron_bank',
        sql: 'SELECT cust_nm FROM customers WHERE cust_nm LIKE ? LIMIT 50',
        parameters: ['%sukh%'],
      }),
    });
    assert.equal(highLimitRes.status, 400);
    assert.equal(((await highLimitRes.json()) as { code: string }).code, 'QUERY_LIMIT_EXCEEDED');

    // 6. SUPPORT valid search returns matching masked customer records
    const validRes = await fetch(`${BASE_URL}/api/query/execute`, {
      method: 'POST',
      headers: supportHeaders,
      body: JSON.stringify({
        connectionId: 'saffron_bank',
        sql: 'SELECT cust_nm, dob_dt, mob_no, emailid FROM customers WHERE cust_nm LIKE ? LIMIT 25',
        parameters: ['%sukh%'],
      }),
    });
    assert.equal(validRes.status, 200);
    const validJson = (await validRes.json()) as {
      rows: Array<Record<string, unknown>>;
    };
    assert.ok(validJson.rows.length >= 1, 'Expected at least 1 matching customer for "sukh"');
    const first = validJson.rows[0];
    assert.ok(String(first.cust_nm).toLowerCase().includes('sukh'));
    assert.ok(String(first.dob_dt).includes('*') || String(first.dob_dt).includes('X'));
    assert.ok(String(first.mob_no).startsWith('X'));
    assert.ok(String(first.emailid).includes('***@'));

    // 7. SUPPORT non-matching search returns empty list cleanly
    const noMatchRes = await fetch(`${BASE_URL}/api/query/execute`, {
      method: 'POST',
      headers: supportHeaders,
      body: JSON.stringify({
        connectionId: 'saffron_bank',
        sql: 'SELECT cust_nm, dob_dt, mob_no, emailid FROM customers WHERE cust_nm LIKE ? LIMIT 25',
        parameters: ['%zzznonexistent99%'],
      }),
    });
    assert.equal(noMatchRes.status, 200);
    assert.equal(((await noMatchRes.json()) as { rows: unknown[] }).rows.length, 0);
  } finally {
    for (const polId of createdPolicyIds) {
      db.prepare('DELETE FROM policy_audit_events WHERE policy_id = ?').run(polId);
      db.prepare('DELETE FROM masking_policies WHERE id = ?').run(polId);
    }
    db.prepare('DELETE FROM policy_audit_events WHERE actor_username LIKE ?').run(`qsup_%${suffix}%`);
    db.prepare('DELETE FROM auth_login_attempts WHERE normalized_username LIKE ?').run(
      `qsup_%${suffix}%`
    );
    db.prepare('DELETE FROM auth_users WHERE id IN (?, ?, ?)').run(
      secOfficer.id,
      supportUser.id,
      auditor.id
    );
  }
});
