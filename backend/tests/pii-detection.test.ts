import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

import { validateEmail } from '../src/modules/pii-detection/validators/email.validator';
import { validateIndianPhone } from '../src/modules/pii-detection/validators/phone.validator';
import { validatePAN } from '../src/modules/pii-detection/validators/pan.validator';
import { validateAadhaarVerhoeff } from '../src/modules/pii-detection/validators/aadhaar.validator';
import { validateCardLuhn } from '../src/modules/pii-detection/validators/card.validator';
import { validateIFSC } from '../src/modules/pii-detection/validators/ifsc.validator';
import { validateDate } from '../src/modules/pii-detection/validators/date.validator';
import { selectPiiCandidatesForColumns } from '../src/modules/pii-detection/pii-candidate-selector.service';
import { evaluateConfidenceScore } from '../src/modules/pii-detection/pii-confidence.service';
import { inspectColumnSample } from '../src/modules/pii-detection/pii-sampling.service';
import { AggregatedEvidence, ColumnSchemaContext } from '../src/modules/pii-detection/pii-detection.types';
import { getBankDatabase, getMetadataDatabase } from '../src/config/database';
import { initializeMetadataDatabase } from '../src/config/metadata';
import { provisionUser } from '../src/modules/auth/auth.service';

const BASE_URL = 'http://localhost:5000';

test('Validator Tests: Email, Phone, PAN, Aadhaar (Verhoeff), Card (Luhn), IFSC, Date', () => {
  // Email
  assert.equal(validateEmail('alice.synthetic@example.org').isValid, true);
  assert.equal(validateEmail('invalid-email-at-domain').isValid, false);
  assert.equal(validateEmail('bad..dots@example.org').isValid, false);

  // Indian Phone (synthetic)
  assert.equal(validateIndianPhone('+91 98765-43210').isValid, true);
  assert.equal(validateIndianPhone('9123456789').isValid, true);
  assert.equal(validateIndianPhone('9999999999').isValid, false);
  assert.equal(validateIndianPhone('12345').isValid, false);

  // PAN (synthetic)
  assert.equal(validatePAN('abcde1234f').isValid, true);
  assert.equal(validatePAN('AB1234567Z').isValid, false);
  assert.equal(validatePAN('AAAAA0000A').isValid, false);

  // Aadhaar Verhoeff (synthetic fixture: 234123412346 is Verhoeff-valid)
  assert.equal(validateAadhaarVerhoeff('2341 2341 2346').isValid, true);
  assert.equal(validateAadhaarVerhoeff('2341 2341 2347').isValid, false);
  assert.equal(validateAadhaarVerhoeff('134123412346').isValid, false); // cannot start with 1

  // Card Luhn (synthetic fixture: 4000000000000002 is Luhn-valid)
  assert.equal(validateCardLuhn('4000-0000-0000-0002').isValid, true);
  assert.equal(validateCardLuhn('4000-0000-0000-0003').isValid, false);
  assert.equal(validateCardLuhn('12345').isValid, false);

  // IFSC (synthetic)
  assert.equal(validateIFSC('SBIN0001234').isValid, true);
  assert.equal(validateIFSC('SBIN1001234').isValid, false); // 5th char must be 0

  // Date
  assert.equal(validateDate('1992-02-29').isValid, true); // leap year
  assert.equal(validateDate('1993-02-29').isValid, false); // non-leap year
  assert.equal(validateDate('2020-04-31').isValid, false);
});

test('Candidate Selector Tests: naming conventions, abbreviations, and non-PII exclusion', () => {
  const columns: ColumnSchemaContext[] = [
    { tableName: 'customers', objectType: 'table', columnName: 'emailAddress', declaredType: 'VARCHAR(80)', isNotNull: false, primaryKeyPosition: 0, isForeignKey: false, referencedTable: null },
    { tableName: 'customers', objectType: 'table', columnName: 'mob_no', declaredType: 'VARCHAR(20)', isNotNull: true, primaryKeyPosition: 0, isForeignKey: false, referencedTable: null },
    { tableName: 'kyc_records', objectType: 'table', columnName: 'pan_no', declaredType: 'VARCHAR(10)', isNotNull: false, primaryKeyPosition: 0, isForeignKey: false, referencedTable: null },
    { tableName: 'cards', objectType: 'table', columnName: 'CARD_NO', declaredType: 'VARCHAR(19)', isNotNull: true, primaryKeyPosition: 0, isForeignKey: false, referencedTable: null },
    { tableName: 'accounts', objectType: 'table', columnName: 'account_no', declaredType: 'VARCHAR(16)', isNotNull: true, primaryKeyPosition: 1, isForeignKey: false, referencedTable: null },
    { tableName: 'transactions', objectType: 'table', columnName: 'txn_id', declaredType: 'VARCHAR(16)', isNotNull: true, primaryKeyPosition: 1, isForeignKey: false, referencedTable: null },
    { tableName: 'accounts', objectType: 'table', columnName: 'curr_bal', declaredType: 'DECIMAL(15,2)', isNotNull: true, primaryKeyPosition: 0, isForeignKey: false, referencedTable: null },
    { tableName: 'customers', objectType: 'table', columnName: 'dateOfBirth', declaredType: 'DATE', isNotNull: true, primaryKeyPosition: 0, isForeignKey: false, referencedTable: null },
  ];

  const selected = selectPiiCandidatesForColumns(columns);
  const byCol = new Map(selected.map((s) => [s.column.columnName, s.candidates.map((c) => c.candidateType)]));

  assert.deepEqual(byCol.get('emailAddress'), ['EMAIL']);
  assert.deepEqual(byCol.get('mob_no'), ['PHONE']);
  assert.deepEqual(byCol.get('pan_no'), ['PAN']);
  assert.deepEqual(byCol.get('CARD_NO'), ['CARD_NUMBER']);
  assert.deepEqual(byCol.get('account_no'), ['BANK_ACCOUNT_NUMBER']);
  assert.deepEqual(byCol.get('dateOfBirth'), ['DATE_OF_BIRTH']);
  assert.equal(byCol.has('txn_id'), false);
  assert.equal(byCol.has('curr_bal'), false);
});

test('Confidence Scoring Tests: multi-evidence vs name-only vs heuristic caps', () => {
  const baseEvidence = (overrides: Partial<AggregatedEvidence>): AggregatedEvidence => ({
    tableName: 'customers',
    columnName: 'pan_no',
    candidatePiiType: 'PAN',
    sampleCount: 50,
    regexMatchCount: 50,
    validatedMatchCount: 50,
    matchRatio: 1,
    detectionMethods: ['COLUMN_NAME', 'DECLARED_TYPE', 'SCHEMA_CONTEXT', 'REGEX', 'VALIDATOR'],
    isGenericProbe: false,
    evidenceSummary: {
      columnNameSignal: true,
      nameSignalStrength: 'STRONG',
      compatibleDeclaredType: true,
      relevantSchemaContext: true,
      sampleCount: 50,
      regexMatchCount: 50,
      validatedMatchCount: 50,
      regexMatchRatio: 1,
      validatorSuccessRatio: 1,
      samplingStrategy: 'BOUNDED_DISTINCT_SUBQUERY',
      coverageNote: 'Sampled 50 rows',
      limitations: null,
    },
    ...overrides,
  });

  // Strong multi-evidence -> HIGH
  const strong = evaluateConfidenceScore(baseEvidence({}));
  assert.equal(strong.confidenceLevel, 'HIGH');
  assert.ok(strong.confidenceScore >= 85);

  // Name-only with 0 validated matches -> LOW (capped at 45)
  const nameOnly = evaluateConfidenceScore(
    baseEvidence({
      sampleCount: 25,
      regexMatchCount: 0,
      validatedMatchCount: 0,
      matchRatio: 0,
      evidenceSummary: {
        ...baseEvidence({}).evidenceSummary,
        sampleCount: 25,
        regexMatchCount: 0,
        validatedMatchCount: 0,
        regexMatchRatio: 0,
        validatorSuccessRatio: 0,
      },
    })
  );
  assert.equal(nameOnly.confidenceLevel, 'LOW');
  assert.ok(nameOnly.confidenceScore <= 45);

  // Low sample count (< 5) reduces confidence below HIGH
  const lowSample = evaluateConfidenceScore(
    baseEvidence({
      sampleCount: 3,
      regexMatchCount: 3,
      validatedMatchCount: 3,
      evidenceSummary: {
        ...baseEvidence({}).evidenceSummary,
        sampleCount: 3,
        regexMatchCount: 3,
        validatedMatchCount: 3,
      },
    })
  );
  assert.ok(lowSample.confidenceScore <= 75);
  assert.notEqual(lowSample.confidenceLevel, 'HIGH');

  // Name heuristic capped below HIGH (<= 78)
  const personName = evaluateConfidenceScore(
    baseEvidence({
      columnName: 'cust_nm',
      candidatePiiType: 'PERSON_NAME',
    })
  );
  assert.ok(personName.confidenceScore <= 78);
  assert.equal(personName.confidenceLevel, 'MEDIUM');
});

test('Sampling Engine Tests: excludes NULL/empty, deduplicates, enforces sampleLimit, and bank DB is readonly', () => {
  const bankDb = getBankDatabase();
  assert.equal(bankDb.open, true);
  assert.equal(bankDb.readonly, true);

  let observedCount = -1;
  const stats = inspectColumnSample('branches', 'branch_code', 5, (values, s) => {
    observedCount = values.length;
    assert.ok(values.length <= 5);
    assert.equal(new Set(values).size, values.length);
    for (const v of values) {
      assert.ok(v.trim().length > 0);
    }
    assert.equal(s.sampleLimit, 5);
  });

  assert.equal(stats.sampleCount, observedCount);
  assert.throws(() => inspectColumnSample('branches', 'branch_code', 501, () => {}));
  assert.throws(() => inspectColumnSample('branches', 'branch_code', 0, () => {}));

  // Verify disposable temp DB rejects writes when readonly
  const tmpFile = path.join(os.tmpdir(), `masklens_stage4_ro_${Date.now()}.db`);
  const rw = new Database(tmpFile);
  rw.exec('CREATE TABLE sample_tbl (id INTEGER PRIMARY KEY, email TEXT); INSERT INTO sample_tbl VALUES (1, NULL), (2, \'\'), (3, \'a@b.com\');');
  rw.close();

  const ro = new Database(tmpFile, { readonly: true, fileMustExist: true });
  assert.equal(ro.readonly, true);
  assert.throws(() => ro.prepare("INSERT INTO sample_tbl VALUES (4, 'x@y.com')").run());
  ro.close();
  fs.unlinkSync(tmpFile);
});

test('API Integration Tests: Stages 1-4 endpoints, RBAC hardening (401/403/200), filters, validation, and zero raw PII persistence', async () => {
  initializeMetadataDatabase();
  const metaDb = getMetadataDatabase();

  // 1. Public /api/health accessible; /api/database/health requires auth (401)
  const h1 = await fetch(`${BASE_URL}/api/health`);
  assert.equal(h1.status, 200);
  assert.equal((await fetch(`${BASE_URL}/api/database/health`)).status, 401);

  // 2. Unauthenticated Stage 3 & Stage 4 requests must return 401
  assert.equal((await fetch(`${BASE_URL}/api/schema/latest`)).status, 401);
  assert.equal((await fetch(`${BASE_URL}/api/pii-detection/latest`)).status, 401);
  assert.equal(
    (
      await fetch(`${BASE_URL}/api/pii-detection/scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sampleLimit: 100 }),
      })
    ).status,
    401
  );

  // Provision ephemeral ANALYST (no SCHEMA_SCAN) and DEVELOPER (has SCHEMA_SCAN)
  const suffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const password = `PiiTest!${crypto.randomBytes(8).toString('hex')}`;
  const analystUser = await provisionUser({
    username: `pii_analyst_${suffix}`,
    email: `pii_analyst_${suffix}@masklens.test`,
    password,
    roleNames: ['ANALYST'],
  });
  const developerUser = await provisionUser({
    username: `pii_dev_${suffix}`,
    email: `pii_dev_${suffix}@masklens.test`,
    password,
    roleNames: ['DEVELOPER'],
  });

  try {
    const analystLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: analystUser.username, password }),
    });
    assert.equal(analystLogin.status, 200);
    const analystToken = ((await analystLogin.json()) as { data: { accessToken: string } }).data
      .accessToken;

    // 3. Authenticated user can view /api/database/health (200) but without SCHEMA_SCAN receives 403
    const h2 = await fetch(`${BASE_URL}/api/database/health`, {
      headers: { Authorization: `Bearer ${analystToken}` },
    });
    assert.equal(h2.status, 200);
    const h2Json = (await h2.json()) as { databases: { bank: { mode: string } } };
    assert.equal(h2Json.databases.bank.mode, 'READ_ONLY');

    assert.equal(
      (
        await fetch(`${BASE_URL}/api/schema/latest`, {
          headers: { Authorization: `Bearer ${analystToken}` },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/pii-detection/results`, {
          headers: { Authorization: `Bearer ${analystToken}` },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/pii-detection/scan`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${analystToken}`,
          },
          body: JSON.stringify({ sampleLimit: 100 }),
        })
      ).status,
      403
    );

    const devLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: developerUser.username, password }),
    });
    assert.equal(devLogin.status, 200);
    const devToken = ((await devLogin.json()) as { data: { accessToken: string } }).data.accessToken;
    const devHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${devToken}`,
    };

    // 4. Authorized Stage 3 schema endpoint -> 200
    const sLatest = await fetch(`${BASE_URL}/api/schema/latest`, { headers: devHeaders });
    assert.equal(sLatest.status, 200);

    // 5. Stage 4 validation errors
    const badLimit = await fetch(`${BASE_URL}/api/pii-detection/scan`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({ sampleLimit: 999 }),
    });
    assert.equal(badLimit.status, 400);

    const badRunId = await fetch(`${BASE_URL}/api/pii-detection/runs/999999`, {
      headers: devHeaders,
    });
    assert.equal(badRunId.status, 404);

    const nonIntRunId = await fetch(`${BASE_URL}/api/pii-detection/runs/notanumber`, {
      headers: devHeaders,
    });
    assert.equal(nonIntRunId.status, 400);

    // 6. Trigger Stage 4 PII detection scan as authorized DEVELOPER
    const scanRes = await fetch(`${BASE_URL}/api/pii-detection/scan`, {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({ sampleLimit: 100 }),
    });
    assert.equal(scanRes.status, 200);
    const scanJson = (await scanRes.json()) as {
      success: boolean;
      data: {
        runId: number;
        status: string;
        totalTables: number;
        totalColumns: number;
        analyzedColumns: number;
        candidateColumns: number;
      };
    };
    assert.equal(scanJson.success, true);
    assert.equal(scanJson.data.status, 'COMPLETED');
    assert.ok(scanJson.data.candidateColumns > 0);

    // 7. Latest, runs, run detail, summary, and filters
    const latestRes = await fetch(`${BASE_URL}/api/pii-detection/latest`, { headers: devHeaders });
    assert.equal(latestRes.status, 200);

    const runsRes = await fetch(`${BASE_URL}/api/pii-detection/runs`, { headers: devHeaders });
    assert.equal(runsRes.status, 200);

    const runDetailRes = await fetch(`${BASE_URL}/api/pii-detection/runs/${scanJson.data.runId}`, {
      headers: devHeaders,
    });
    assert.equal(runDetailRes.status, 200);

    const filteredHighRes = await fetch(
      `${BASE_URL}/api/pii-detection/results?confidenceLevel=HIGH`,
      { headers: devHeaders }
    );
    assert.equal(filteredHighRes.status, 200);
    const filteredHighJson = (await filteredHighRes.json()) as {
      data: Array<{ confidenceLevel: string }>;
    };
    for (const r of filteredHighJson.data) {
      assert.equal(r.confidenceLevel, 'HIGH');
    }

    const summaryRes = await fetch(`${BASE_URL}/api/pii-detection/summary`, { headers: devHeaders });
    assert.equal(summaryRes.status, 200);

    // 8. Verify metadata schema columns contain no raw value columns
    const cols = metaDb.pragma('table_info("pii_detection_results")') as Array<{ name: string }>;
    const colNames = new Set(cols.map((c) => c.name));
    for (const forbidden of ['raw_value', 'sample_value', 'example_value', 'customer_data']) {
      assert.equal(colNames.has(forbidden), false);
    }
  } finally {
    metaDb
      .prepare('DELETE FROM auth_login_attempts WHERE normalized_username IN (?, ?)')
      .run(analystUser.username.toLowerCase(), developerUser.username.toLowerCase());
    metaDb
      .prepare('DELETE FROM auth_users WHERE id IN (?, ?)')
      .run(analystUser.id, developerUser.id);
  }
});
