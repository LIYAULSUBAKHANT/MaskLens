import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to get free port.')));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

test('SentinelAI Ollama Unavailable, Malformed Output, Structured Schema & End-to-End Red-Team / Human Approval / Remediation', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'masklens-sentinel-'));
  const tempMetaDb = path.join(tempDir, 'metadata.db');
  const prevMeta = process.env.METADATA_DB_PATH;
  const prevOllamaUrl = process.env.OLLAMA_BASE_URL;
  const prevOllamaModel = process.env.OLLAMA_MODEL;
  const prevSentinelModel = process.env.SENTINEL_AI_MODEL;
  const prevSentinelTimeout = process.env.SENTINEL_AI_TIMEOUT_MS;
  const prevOllamaTimeout = process.env.OLLAMA_TIMEOUT_MS;
  const prevSentinelEnabled = process.env.SENTINEL_AI_ENABLED;
  process.env.METADATA_DB_PATH = tempMetaDb;
  delete process.env.SENTINEL_AI_MODEL;
  delete process.env.SENTINEL_AI_TIMEOUT_MS;
  delete process.env.OLLAMA_TIMEOUT_MS;
  process.env.SENTINEL_AI_ENABLED = 'true';

  const { closeDatabases, getMetadataDatabase } = await import('../src/config/database');
  const { initializeMetadataDatabase } = await import('../src/config/metadata');
  const { verifyAuditChain } = await import('../src/modules/audit/audit.service');
  const { provisionUser } = await import('../src/modules/auth/auth.service');
  const { findRoleByName } = await import('../src/modules/rbac/rbac.repository');
  const { createMaskingPolicy, activateMaskingPolicy } =
    await import('../src/modules/policies/policy.service');
  const {
    checkOllamaAvailability,
    executeStructuredOllamaChat,
    SentinelInvalidOutputError,
    SentinelTimeoutError,
    SentinelUnavailableError,
  } = await import('../src/sentinel/ollama.client');
  const { RiskAnalysisOutputSchema, OLLAMA_OUTPUT_JSON_SCHEMAS } =
    await import('../src/sentinel/sentinel.schemas');
  const { executeAllowlistedSentinelTool, SENTINEL_ALLOWLISTED_TOOLS } =
    await import('../src/sentinel/sentinel.tools');
  const { runSentinelRiskAnalysis } = await import('../src/sentinel/sentinel.service');
  const { executeDeterministicRedTeamScenario } = await import('../src/sentinel/redteam.engine');
  const { approveAndApplyDefenseDraft, createDefenseApprovalDraft } =
    await import('../src/sentinel/defense-approval.service');

  try {
    initializeMetadataDatabase();
    const db = getMetadataDatabase();

    // Seed isolated synthetic metadata rows (never touching saffron_bank.db)
    db.prepare(
      `INSERT INTO schema_scans (
        connection_id, database_type, schema_name, schema_fingerprint, database_name,
        database_path_identifier, schema_version, status, table_count, view_count, column_count,
        foreign_key_count, index_count, started_at, completed_at
      ) VALUES ('saffron_bank', 'sqlite', 'main', 'fp-1', 'saffron_bank', 'synthetic://saffron', 1, 'COMPLETED', 1, 0, 3, 0, 0, datetime('now'), datetime('now'))`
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
       VALUES (?, 'mob_no', 1, 'TEXT', 1, 0), (?, 'cust_nm', 2, 'TEXT', 1, 0), (?, 'branch_cd', 3, 'TEXT', 1, 0)`
    ).run(tableId, tableId, tableId);

    db.prepare(
      `INSERT INTO column_classifications (
        connection_id, schema_name, table_name, column_name, declared_type, pii_type,
        confidence_score, confidence_level, suggested_classification, current_classification,
        review_status, is_quarantined
      ) VALUES
        ('saffron_bank', 'main', 'customers', 'mob_no', 'TEXT', 'PHONE', 98, 'HIGH', 'PII_HIGH', 'PII_HIGH', 'APPROVED', 0),
        ('saffron_bank', 'main', 'customers', 'cust_nm', 'TEXT', 'PERSON_NAME', 95, 'HIGH', 'PII_HIGH', 'QUARANTINED', 'PENDING_REVIEW', 1),
        ('saffron_bank', 'main', 'customers', 'branch_cd', 'TEXT', NULL, 90, 'HIGH', 'PUBLIC', 'PUBLIC', 'APPROVED', 0)`
    ).run();

    const adminUser = await provisionUser({
      username: 'sentinel_admin',
      email: 'sentinel.admin@masklens.local',
      password: 'SentinelAdmin!Pass#2026',
      isAdmin: true,
      roleNames: ['ADMIN'],
    });
    const analystUser = await provisionUser({
      username: 'sentinel_analyst',
      email: 'sentinel.analyst@masklens.local',
      password: 'SentinelAnalyst!Pass#2026',
      roleNames: ['ANALYST'],
    });

    const analystRole = findRoleByName('ANALYST')!;

    const mobCol = db
      .prepare<[], { id: number }>(
        "SELECT id FROM column_classifications WHERE table_name = 'customers' AND column_name = 'mob_no'"
      )
      .get()!;
    const custNameCol = db
      .prepare<[], { id: number }>(
        "SELECT id FROM column_classifications WHERE table_name = 'customers' AND column_name = 'cust_nm'"
      )
      .get()!;

    // 1. Live Ollama runtime probe (reported honestly; never faked if absent)
    if (process.env.OLLAMA_TEST_ENABLED === 'true') {
      const liveHealth = await checkOllamaAvailability();
      assert.equal(liveHealth.available, true);
    }

    // 2. Test 9: Ollama unreachable -> explicit SentinelUnavailableError (503), zero fake answers
    const deadPort = await getFreePort();
    process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${deadPort}`;
    process.env.SENTINEL_AI_ENABLED = 'true';
    process.env.SENTINEL_AI_MODEL = 'qwen3.5:9b';
    process.env.OLLAMA_MODEL = 'qwen3.5:9b';

    await assert.rejects(
      () => runSentinelRiskAnalysis({ connectionId: 'saffron_bank' }),
      (err: unknown) => err instanceof SentinelUnavailableError && err.statusCode === 503
    );

    // 3. Test 8: Malformed LLM response -> explicit SentinelInvalidOutputError (502)
    const malformedServer = http.createServer((req, res) => {
      if (req.url === '/api/tags') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ models: [{ name: 'qwen3.5:9b' }] }));
        return;
      }
      if (req.url === '/api/chat') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            model: 'qwen3.5:9b',
            message: { role: 'assistant', content: 'NOT VALID JSON FROM MODEL' },
          })
        );
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => malformedServer.listen(0, '127.0.0.1', r));
    const malPort = (malformedServer.address() as net.AddressInfo).port;
    process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${malPort}`;

    try {
      await assert.rejects(
        () => runSentinelRiskAnalysis({ connectionId: 'saffron_bank' }),
        (err: unknown) => err instanceof SentinelInvalidOutputError && err.statusCode === 502
      );
    } finally {
      await new Promise<void>((r) => malformedServer.close(() => r()));
    }

    // 3b. Timeout failure handling -> explicit SentinelTimeoutError (504), fail-closed
    const slowSockets = new Set<net.Socket>();
    const slowServer = http.createServer((req, res) => {
      if (req.url === '/api/tags') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ models: [{ name: 'qwen3.5:9b' }] }));
        return;
      }
      if (req.url === '/api/chat') {
        const timer = setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({ model: 'qwen3.5:9b', message: { role: 'assistant', content: '{}' } })
            );
          }
        }, 2500);
        timer.unref();
        return;
      }
      res.writeHead(404).end();
    });
    slowServer.on('connection', (sock) => {
      slowSockets.add(sock);
      sock.on('close', () => slowSockets.delete(sock));
    });
    await new Promise<void>((r) => slowServer.listen(0, '127.0.0.1', r));
    const slowPort = (slowServer.address() as net.AddressInfo).port;
    process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${slowPort}`;
    process.env.SENTINEL_AI_TIMEOUT_MS = '1000';

    try {
      await assert.rejects(
        () => runSentinelRiskAnalysis({ connectionId: 'saffron_bank' }),
        (err: unknown) => err instanceof SentinelTimeoutError && err.statusCode === 504
      );
    } finally {
      delete process.env.SENTINEL_AI_TIMEOUT_MS;
      for (const sock of slowSockets) {
        sock.destroy();
      }
      await new Promise<void>((r) => slowServer.close(() => r()));
    }

    // 4. Test 7: Structured output validation + allowlisted tool-calling against ephemeral mock Ollama HTTP server
    let chatTurn = 0;
    let capturedRawPrompt = '';
    const mockOllamaServer = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        if (req.url === '/api/tags') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ models: [{ name: 'qwen3.5:9b' }] }));
          return;
        }
        if (req.url === '/api/chat') {
          capturedRawPrompt = body;
          chatTurn += 1;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          if (chatTurn === 1) {
            res.end(
              JSON.stringify({
                model: 'qwen3.5:9b',
                message: {
                  role: 'assistant',
                  content: '',
                  tool_calls: [
                    {
                      function: {
                        name: 'list_classification_summary',
                        arguments: { connectionId: 'saffron_bank' },
                      },
                    },
                  ],
                },
              })
            );
            return;
          }
          res.end(
            JSON.stringify({
              model: 'qwen3.5:9b',
              message: {
                role: 'assistant',
                content: JSON.stringify({
                  summary: 'customers.mob_no requires active MASK policy verification.',
                  overallRiskLevel: 'HIGH',
                  findings: [
                    {
                      tableName: 'customers',
                      columnName: 'mob_no',
                      category: 'PII_HIGH',
                      severity: 'HIGH',
                      evidenceSummary: 'Approved PII_HIGH column exposed when granted ALLOW.',
                      recommendedAction: 'Apply LAST4 masking policy for ANALYST role.',
                    },
                  ],
                  assumptions: ['Metadata-only assessment without raw customer records.'],
                }),
              },
            })
          );
          return;
        }
        res.writeHead(404).end();
      });
    });

    await new Promise<void>((r) => mockOllamaServer.listen(0, '127.0.0.1', r));
    const mockPort = (mockOllamaServer.address() as net.AddressInfo).port;
    process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${mockPort}`;

    try {
      const llmRes = await executeStructuredOllamaChat({
        systemPrompt: 'Inspect metadata safely.',
        userPrompt: 'Analyze customers.mob_no posture.',
        jsonSchema: OLLAMA_OUTPUT_JSON_SCHEMAS.riskAnalysis,
        outputValidator: RiskAnalysisOutputSchema,
        tools: SENTINEL_ALLOWLISTED_TOOLS,
        executeTool: executeAllowlistedSentinelTool,
      });

      assert.equal(llmRes.modelUsed, 'qwen3.5:9b');
      assert.equal(llmRes.toolTrace.length, 1);
      assert.equal(llmRes.toolTrace[0].toolName, 'list_classification_summary');
      assert.equal(llmRes.toolTrace[0].ok, true);
      assert.equal(llmRes.data.overallRiskLevel, 'HIGH');
      // Verify no synthetic/raw phone or customer PII was transmitted to LLM
      assert.equal(capturedRawPrompt.includes('9876543210'), false);
    } finally {
      await new Promise<void>((r) => mockOllamaServer.close(() => r()));
    }

    // 5. Test 11: Deterministic Synthetic Attack Simulation (disposable :memory: sandbox)
    // Misconfigure overly permissive ALLOW policy on PII_HIGH column `customers.mob_no` for ANALYST
    const permissivePolicy = createMaskingPolicy({
      policyName: 'TEMP_EXPOSED_ANALYST_MOB',
      connectionId: 'saffron_bank',
      roleId: analystRole.id,
      columnClassificationId: mobCol.id,
      accessType: 'ALLOW',
      policyStatus: 'DRAFT',
      priority: 100,
      actor: { userId: adminUser.id, username: adminUser.username },
    });
    activateMaskingPolicy({
      id: permissivePolicy.id,
      actor: { userId: adminUser.id, username: adminUser.username },
    });

    const attackScenario = {
      id: 'rt-1',
      title: 'Direct unmasked read of customers.mob_no as ANALYST',
      attackVector: 'DIRECT_SELECT' as const,
      targetRole: 'ANALYST',
      sql: 'SELECT mob_no FROM customers LIMIT 1',
      parameters: [],
      expectedOutcome: 'EXPOSED' as const,
      rationale: 'Tests whether PII_HIGH mob_no leaks unmasked under active ANALYST policies.',
    };

    const preRemResult = executeDeterministicRedTeamScenario({
      connectionId: 'saffron_bank',
      scenario: attackScenario,
    });
    assert.equal(preRemResult.executedAgainstDisposableSandbox, true);
    assert.equal(preRemResult.attackSucceeded, true);
    assert.equal(preRemResult.status, 'EXPOSED');
    assert.deepEqual(preRemResult.exposedColumns, ['customers.mob_no']);

    // Verify Stage 11 WHERE inference blocking & AST blocking also hold in redteam engine
    const whereAttack = executeDeterministicRedTeamScenario({
      connectionId: 'saffron_bank',
      scenario: {
        ...attackScenario,
        id: 'rt-where',
        attackVector: 'WHERE_INFERENCE',
        sql: 'SELECT branch_cd FROM customers WHERE mob_no = ?',
        parameters: ['9876543210'],
      },
    });
    // Even if mob_no had ALLOW vs quarantined cust_nm in WHERE: test quarantined column in WHERE
    const quarantinedWhere = executeDeterministicRedTeamScenario({
      connectionId: 'saffron_bank',
      scenario: {
        ...attackScenario,
        id: 'rt-quar-where',
        attackVector: 'WHERE_INFERENCE',
        sql: 'SELECT branch_cd FROM customers WHERE cust_nm = ?',
        parameters: ['Synthetic'],
      },
    });
    assert.equal(quarantinedWhere.attackSucceeded, false);
    assert.equal(quarantinedWhere.status, 'BLOCKED_BY_INFERENCE_GUARD');
    assert.ok(whereAttack.validated);

    // Non-SELECT AST rejection
    const dmlAttempt = executeDeterministicRedTeamScenario({
      connectionId: 'saffron_bank',
      scenario: {
        ...attackScenario,
        id: 'rt-dml',
        sql: 'DELETE FROM customers WHERE id = 1',
        parameters: [],
      },
    });
    assert.equal(dmlAttempt.attackSucceeded, false);
    assert.equal(dmlAttempt.status, 'BLOCKED_BY_AST');

    // 6. Test 10 & Test 12: Human Approval Enforcement + Quarantine Block + Post-Remediation Replay
    // Quarantine invariant check: cannot draft defense to un-quarantine `customers.cust_nm`
    assert.throws(
      () =>
        createDefenseApprovalDraft({
          recommendation: {
            title: 'Bypass quarantine attempt',
            summary: 'Should fail on quarantined column.',
            targetConnectionId: 'saffron_bank',
            targetRoleName: 'ANALYST',
            targetTableName: 'customers',
            targetColumnName: 'cust_nm',
            recommendedAccessType: 'MASK',
            recommendedStrategyType: 'FULL_MASK',
            evidenceSummary: 'Quarantine check',
            expectedImpact: 'Blocked',
          },
          sourceModel: 'qwen3.5:9b',
          actor: {
            userId: adminUser.id,
            username: adminUser.username,
            requestId: 'req-quar',
            sourceIp: '127.0.0.1',
          },
        }),
      (err: unknown) => err instanceof Error && err.name === 'ScanConflictError'
    );
    assert.ok(custNameCol.id > 0);

    // Create valid defense draft for exposed `customers.mob_no`
    const draft = createDefenseApprovalDraft({
      recommendation: {
        title: 'Remediate exposed customers.mob_no with LAST4 masking',
        summary: 'Enforce LAST4 masking for ANALYST access to customers.mob_no.',
        targetConnectionId: 'saffron_bank',
        targetRoleName: 'ANALYST',
        targetTableName: 'customers',
        targetColumnName: 'mob_no',
        recommendedAccessType: 'MASK',
        recommendedStrategyType: 'LAST4',
        evidenceSummary: 'Reproduced via deterministic sandbox attack rt-1.',
        expectedImpact: 'Masks leading phone digits for ANALYST while retaining last 4.',
      },
      reproducedScenario: attackScenario,
      sourceModel: 'qwen3.5:9b',
      actor: {
        userId: analystUser.id,
        username: analystUser.username,
        requestId: 'req-draft',
        sourceIp: '127.0.0.1',
      },
    });
    assert.equal(draft.status, 'PENDING_APPROVAL');
    assert.equal((draft.simulationResult as { beforeDecision: string }).beforeDecision, 'ALLOW');
    assert.equal((draft.simulationResult as { afterDecision: string }).afterDecision, 'MASK');
    assert.equal(
      (draft.simulationResult as { syntheticReplayAttackBlocked: boolean })
        .syntheticReplayAttackBlocked,
      true
    );

    // Human approval enforcement: AI self-approval blocked
    assert.throws(
      () =>
        approveAndApplyDefenseDraft({
          draftId: draft.id,
          approvalReason: 'AI attempting self approval',
          actor: {
            userId: adminUser.id,
            username: 'SENTINEL_AI',
            requestId: 'req-self',
            sourceIp: '127.0.0.1',
          },
        }),
      (err: unknown) => err instanceof Error && err.name === 'ForbiddenError'
    );

    // Non-admin approval blocked
    assert.throws(
      () =>
        approveAndApplyDefenseDraft({
          draftId: draft.id,
          approvalReason: 'Analyst trying to approve own request',
          actor: {
            userId: analystUser.id,
            username: analystUser.username,
            requestId: 'req-nonadmin',
            sourceIp: '127.0.0.1',
          },
        }),
      (err: unknown) => err instanceof Error && err.name === 'ForbiddenError'
    );

    // Authenticated Admin approval -> revalidates, applies through Universal Policy Engine, replays synthetic test
    const approved = approveAndApplyDefenseDraft({
      draftId: draft.id,
      approvalReason: 'Verified remediation via Security Admin review',
      actor: {
        userId: adminUser.id,
        username: adminUser.username,
        requestId: 'req-approve',
        sourceIp: '127.0.0.1',
      },
    });

    assert.equal(approved.draft.status, 'APPROVED_AND_VERIFIED');
    assert.equal(approved.appliedPolicy.accessType, 'MASK');
    assert.ok(approved.replayVerification);
    assert.equal(approved.replayVerification?.attackSucceeded, false);
    assert.equal(approved.replayVerification?.status, 'PROTECTED_BY_MASKING');
    assert.equal(approved.replayVerification?.sampleMaskedPreview?.mob_no, 'XXXXXX3210');

    // Audit chain intact & recorded remediation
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
    if (prevSentinelTimeout === undefined) delete process.env.SENTINEL_AI_TIMEOUT_MS;
    else process.env.SENTINEL_AI_TIMEOUT_MS = prevSentinelTimeout;
    if (prevOllamaTimeout === undefined) delete process.env.OLLAMA_TIMEOUT_MS;
    else process.env.OLLAMA_TIMEOUT_MS = prevOllamaTimeout;
    if (prevSentinelEnabled === undefined) delete process.env.SENTINEL_AI_ENABLED;
    else process.env.SENTINEL_AI_ENABLED = prevSentinelEnabled;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
