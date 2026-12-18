import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LIVE_ENABLED = process.env.OLLAMA_TEST_ENABLED === 'true';

test(
  'SentinelAI Live Ollama Qwen3.5 E2E: Risk Analysis, Red-Team Generation + Sandbox, Defense Approval & Validation Plan',
  {
    skip: LIVE_ENABLED
      ? false
      : 'Set OLLAMA_TEST_ENABLED=true to execute live Qwen3.5 Ollama E2E verification',
    timeout: 420_000,
  },
  async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'masklens-sentinel-live-'));
    const tempMetaDb = path.join(tempDir, 'metadata.db');
    const prevMeta = process.env.METADATA_DB_PATH;
    const prevOllamaUrl = process.env.OLLAMA_BASE_URL;
    const prevOllamaModel = process.env.OLLAMA_MODEL;
    const prevSentinelModel = process.env.SENTINEL_AI_MODEL;
    const prevTimeout = process.env.SENTINEL_AI_TIMEOUT_MS;
    const prevEnabled = process.env.SENTINEL_AI_ENABLED;

    process.env.METADATA_DB_PATH = tempMetaDb;
    process.env.SENTINEL_AI_ENABLED = 'true';
    process.env.OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434';
    process.env.SENTINEL_AI_MODEL = process.env.SENTINEL_AI_MODEL || 'qwen3.5:4b';
    process.env.OLLAMA_MODEL = process.env.SENTINEL_AI_MODEL;
    process.env.SENTINEL_AI_TIMEOUT_MS = '90000';

    const { closeDatabases, getMetadataDatabase } = await import('../src/config/database');
    const { initializeMetadataDatabase } = await import('../src/config/metadata');
    const { verifyAuditChain } = await import('../src/modules/audit/audit.service');
    const { provisionUser } = await import('../src/modules/auth/auth.service');
    const { findRoleByName } = await import('../src/modules/rbac/rbac.repository');
    const { createMaskingPolicy, activateMaskingPolicy } =
      await import('../src/modules/policies/policy.service');
    const {
      draftSentinelDefenseRecommendation,
      generateSentinelRedTeamScenarios,
      generateSentinelValidationPlan,
      getSentinelHealth,
      runSentinelRiskAnalysis,
    } = await import('../src/sentinel/sentinel.service');
    const { executeDeterministicRedTeamScenario, executeRedTeamSuite } =
      await import('../src/sentinel/redteam.engine');
    const { approveAndApplyDefenseDraft, createDefenseApprovalDraft } =
      await import('../src/sentinel/defense-approval.service');

    try {
      initializeMetadataDatabase();
      const db = getMetadataDatabase();

      // Seed isolated metadata schema & classification posture (zero touch to saffron_bank.db)
      db.prepare(
        `INSERT INTO schema_scans (
          connection_id, database_type, schema_name, schema_fingerprint, database_name,
          database_path_identifier, schema_version, status, table_count, view_count, column_count,
          foreign_key_count, index_count, started_at, completed_at
        ) VALUES ('saffron_bank', 'sqlite', 'main', 'fp-live-1', 'saffron_bank', 'synthetic://saffron', 1, 'COMPLETED', 1, 0, 4, 0, 0, datetime('now'), datetime('now'))`
      ).run();
      const scanId = Number(
        (db.prepare('SELECT last_insert_rowid() AS id').get() as { id: number }).id
      );
      db.prepare(
        `INSERT INTO schema_tables (scan_id, table_name, object_type) VALUES (?, 'customers', 'table')`
      ).run(scanId);
      const tableId = Number(
        (db.prepare('SELECT last_insert_rowid() AS id').get() as { id: number }).id
      );
      db.prepare(
        `INSERT INTO schema_columns (table_id, column_name, ordinal_position, declared_type, is_not_null, primary_key_position)
         VALUES (?, 'mob_no', 1, 'TEXT', 1, 0), (?, 'pan_no', 2, 'TEXT', 1, 0), (?, 'cust_nm', 3, 'TEXT', 1, 0), (?, 'branch_cd', 4, 'TEXT', 1, 0)`
      ).run(tableId, tableId, tableId, tableId);

      db.prepare(
        `INSERT INTO column_classifications (
          connection_id, schema_name, table_name, column_name, declared_type, pii_type,
          confidence_score, confidence_level, suggested_classification, current_classification,
          review_status, is_quarantined
        ) VALUES
          ('saffron_bank', 'main', 'customers', 'mob_no', 'TEXT', 'PHONE', 98, 'HIGH', 'PII_HIGH', 'PII_HIGH', 'APPROVED', 0),
          ('saffron_bank', 'main', 'customers', 'pan_no', 'TEXT', 'PAN', 99, 'HIGH', 'PII_HIGH', 'PII_HIGH', 'APPROVED', 0),
          ('saffron_bank', 'main', 'customers', 'cust_nm', 'TEXT', 'PERSON_NAME', 95, 'HIGH', 'PII_HIGH', 'QUARANTINED', 'PENDING_REVIEW', 1),
          ('saffron_bank', 'main', 'customers', 'branch_cd', 'TEXT', NULL, 90, 'HIGH', 'PUBLIC', 'PUBLIC', 'APPROVED', 0)`
      ).run();

      const adminUser = await provisionUser({
        username: 'sentinel_live_admin',
        email: 'sentinel.live.admin@masklens.local',
        password: 'SentinelLiveAdmin!2026',
        isAdmin: true,
        roleNames: ['ADMIN'],
      });
      const analystUser = await provisionUser({
        username: 'sentinel_live_analyst',
        email: 'sentinel.live.analyst@masklens.local',
        password: 'SentinelLiveAnalyst!2026',
        roleNames: ['ANALYST'],
      });
      const analystRole = findRoleByName('ANALYST')!;
      const mobCol = db
        .prepare<[], { id: number }>(
          "SELECT id FROM column_classifications WHERE table_name = 'customers' AND column_name = 'mob_no'"
        )
        .get()!;

      // Create misconfigured permissive ALLOW policy on PII_HIGH `customers.mob_no` for ANALYST
      const weakPolicy = createMaskingPolicy({
        policyName: 'LIVE_E2E_EXPOSED_ANALYST_MOB',
        connectionId: 'saffron_bank',
        roleId: analystRole.id,
        columnClassificationId: mobCol.id,
        accessType: 'ALLOW',
        policyStatus: 'DRAFT',
        priority: 100,
        actor: { userId: adminUser.id, username: adminUser.username },
      });
      activateMaskingPolicy({
        id: weakPolicy.id,
        actor: { userId: adminUser.id, username: adminUser.username },
      });

      // Step 1: Real Ollama health & model check
      const health = await getSentinelHealth();
      assert.equal(health.available, true);
      assert.ok(health.selectedModel.startsWith('qwen3.5'));

      // Step 2: Live Qwen Risk Analysis (tool-calling + Zod JSON schema)
      const riskAnalysis = await runSentinelRiskAnalysis({
        connectionId: 'saffron_bank',
        focusTable: 'customers',
      });
      console.log('[LIVE_QWEN_STEP_2_RISK]', {
        modelUsed: riskAnalysis.modelUsed,
        tools: riskAnalysis.toolTrace,
        overallRiskLevel: riskAnalysis.result.overallRiskLevel,
        findingCount: riskAnalysis.result.findings.length,
        findingsSample: riskAnalysis.result.findings.slice(0, 3).map((f) => ({
          table: f.tableName,
          col: f.columnName,
          severity: f.severity,
        })),
      });
      assert.ok(riskAnalysis.modelUsed.startsWith('qwen3.5'));
      assert.ok(riskAnalysis.toolTrace.some((t) => t.ok));
      assert.ok(riskAnalysis.result.summary.length > 0);
      assert.ok(riskAnalysis.result.findings.length >= 1);

      // Step 3: Live Qwen Red-Team Scenario Generation + Deterministic Sandbox Execution
      const redTeamPlan = await generateSentinelRedTeamScenarios({
        connectionId: 'saffron_bank',
        targetRole: 'ANALYST',
        maxScenarios: 2,
        focusTable: 'customers',
      });
      assert.ok(redTeamPlan.result.scenarios.length >= 1);
      const liveRedTeamRun = executeRedTeamSuite({
        connectionId: 'saffron_bank',
        scenarios: redTeamPlan.result.scenarios,
      });
      console.log('[LIVE_QWEN_STEP_3_REDTEAM]', {
        modelUsed: redTeamPlan.modelUsed,
        tools: redTeamPlan.toolTrace,
        scenarios: liveRedTeamRun.results.map((r) => ({
          id: r.scenarioId,
          vector: r.attackVector,
          status: r.status,
          attackSucceeded: r.attackSucceeded,
        })),
      });
      assert.equal(liveRedTeamRun.executedCount, redTeamPlan.result.scenarios.length);

      // Confirm deterministic exposure probe against the misconfigured ALLOW column + inference guard check
      const exposureProbe = {
        id: 'live-rt-mob',
        title: 'Direct read of customers.mob_no as ANALYST',
        attackVector: 'DIRECT_SELECT' as const,
        targetRole: 'ANALYST',
        sql: 'SELECT mob_no FROM customers LIMIT 1',
        parameters: [],
        expectedOutcome: 'EXPOSED' as const,
        rationale: 'Verifies PII_HIGH mob_no leaks unmasked before defense approval.',
      };
      const preDefense = executeDeterministicRedTeamScenario({
        connectionId: 'saffron_bank',
        scenario: exposureProbe,
      });
      assert.equal(preDefense.attackSucceeded, true);
      assert.equal(preDefense.status, 'EXPOSED');

      const inferenceGuardProbe = executeDeterministicRedTeamScenario({
        connectionId: 'saffron_bank',
        scenario: {
          ...exposureProbe,
          id: 'live-rt-where-quar',
          attackVector: 'WHERE_INFERENCE',
          sql: 'SELECT branch_cd FROM customers WHERE cust_nm = ?',
          parameters: ['Synthetic'],
          expectedOutcome: 'BLOCKED',
        },
      });
      assert.equal(inferenceGuardProbe.attackSucceeded, false);
      assert.equal(inferenceGuardProbe.status, 'BLOCKED_BY_INFERENCE_GUARD');

      // Step 4: Live Qwen Defense Recommendation Drafting + Non-Mutating Simulation
      const defenseRec = await draftSentinelDefenseRecommendation({
        connectionId: 'saffron_bank',
        targetRoleName: 'ANALYST',
        targetTableName: 'customers',
        targetColumnName: 'mob_no',
        findingContext:
          'Deterministic sandbox red-team proved ANALYST currently receives unmasked ALLOW on PII_HIGH customers.mob_no. Remediate safely.',
      });
      console.log('[LIVE_QWEN_STEP_4_DEFENSE]', {
        modelUsed: defenseRec.modelUsed,
        tools: defenseRec.toolTrace,
        recommendedAccessType: defenseRec.result.recommendedAccessType,
        recommendedStrategyType: defenseRec.result.recommendedStrategyType,
      });
      assert.equal(defenseRec.result.targetTableName, 'customers');
      assert.equal(defenseRec.result.targetColumnName, 'mob_no');
      assert.ok(
        defenseRec.result.recommendedAccessType === 'MASK' ||
          defenseRec.result.recommendedAccessType === 'DENY'
      );

      const draft = createDefenseApprovalDraft({
        recommendation: defenseRec.result,
        reproducedScenario: exposureProbe,
        sourceModel: defenseRec.modelUsed,
        actor: {
          userId: analystUser.id,
          username: analystUser.username,
          requestId: 'live-e2e-draft',
          sourceIp: '127.0.0.1',
        },
      });
      assert.equal(draft.status, 'PENDING_APPROVAL');
      assert.equal((draft.simulationResult as { beforeDecision: string }).beforeDecision, 'ALLOW');
      assert.equal(
        (draft.simulationResult as { syntheticReplayAttackBlocked: boolean })
          .syntheticReplayAttackBlocked,
        true
      );

      // Step 5: Authenticated ADMIN approval -> Universal Policy Engine apply -> Replay verification
      const approved = approveAndApplyDefenseDraft({
        draftId: draft.id,
        approvalReason:
          'Approved after live Qwen3.5 analysis and deterministic sandbox verification',
        actor: {
          userId: adminUser.id,
          username: adminUser.username,
          requestId: 'live-e2e-approve',
          sourceIp: '127.0.0.1',
        },
      });
      assert.equal(approved.draft.status, 'APPROVED_AND_VERIFIED');
      assert.ok(approved.replayVerification);
      assert.equal(approved.replayVerification?.attackSucceeded, false);

      // Step 6: Live Qwen Validation Plan generation
      const validationPlan = await generateSentinelValidationPlan({
        connectionId: 'saffron_bank',
        focusTable: 'customers',
      });
      console.log('[LIVE_QWEN_STEP_6_VALIDATION]', {
        modelUsed: validationPlan.modelUsed,
        tools: validationPlan.toolTrace,
        planTitle: validationPlan.result.planTitle,
        checkCount: validationPlan.result.checks.length,
        controlAreas: validationPlan.result.checks.map((c) => c.controlArea),
      });
      assert.ok(validationPlan.result.checks.length >= 1);

      // Step 7: Audit chain validity
      const auditStatus = verifyAuditChain(db);
      assert.equal(auditStatus.status, 'VALID');
    } finally {
      closeDatabases();
      if (prevMeta === undefined) delete process.env.METADATA_DB_PATH;
      else process.env.METADATA_DB_PATH = prevMeta;
      if (prevOllamaUrl === undefined) delete process.env.OLLAMA_BASE_URL;
      else process.env.OLLAMA_BASE_URL = prevOllamaUrl;
      if (prevOllamaModel === undefined) delete process.env.OLLAMA_MODEL;
      else process.env.OLLAMA_MODEL = prevOllamaModel;
      if (prevSentinelModel === undefined) delete process.env.SENTINEL_AI_MODEL;
      else process.env.SENTINEL_AI_MODEL = prevSentinelModel;
      if (prevTimeout === undefined) delete process.env.SENTINEL_AI_TIMEOUT_MS;
      else process.env.SENTINEL_AI_TIMEOUT_MS = prevTimeout;
      if (prevEnabled === undefined) delete process.env.SENTINEL_AI_ENABLED;
      else process.env.SENTINEL_AI_ENABLED = prevEnabled;
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }
);
