import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeAuditEventHash,
  sanitizeAuditMetadata,
} from '../src/modules/audit/audit-hash.engine';
import { provisionUser } from '../src/modules/auth/auth.service';
import { normalizeColumnDataType } from '../src/modules/database-adapters/schema/schema-normalizer.service';
import { resolveNerServiceConfig } from '../src/modules/ner/ner.client';
import { resolveOllamaConfig } from '../src/sentinel/ollama.client';

test('auth.service provisionUser rejects invalid usernames and emails in linear time', async () => {
  await assert.rejects(
    () =>
      provisionUser({
        username: 'ab',
        email: 'user@example.com',
        password: 'StrongPassword#2026',
      }),
    /Username must be 3–64 characters/
  );

  const invalidEmails = [
    '',
    'plainaddress',
    'missing-domain@',
    '@missing-local.com',
    'two@@example.com',
    'has space@example.com',
    'empty-domain@example..com',
    'leading-dot@.example.com',
    'short-tld@example.c',
    `${'a'.repeat(245)}@example.com`,
    `a@${'.a'.repeat(5000)}`,
  ];

  for (const email of invalidEmails) {
    const start = Date.now();
    await assert.rejects(
      () =>
        provisionUser({
          username: 'valid_user',
          email,
          password: 'StrongPassword#2026',
        }),
      /Valid email address is required/
    );
    assert.ok(Date.now() - start < 500, `Email validation took too long for length ${email.length}`);
  }
});

test('schema-normalizer normalizeColumnDataType handles engine types and unclosed parens in linear time', () => {
  assert.equal(normalizeColumnDataType('', 'sqlite'), 'UNKNOWN');
  assert.equal(normalizeColumnDataType(null, 'postgres'), 'UNKNOWN');
  assert.equal(normalizeColumnDataType('UUID', 'postgres'), 'UUID');
  assert.equal(normalizeColumnDataType('JSONB', 'postgres'), 'JSON');
  assert.equal(normalizeColumnDataType('BOOLEAN', 'postgres'), 'BOOLEAN');
  assert.equal(normalizeColumnDataType('TINYINT(1)', 'mysql'), 'BOOLEAN');
  assert.equal(normalizeColumnDataType('INT', 'sqlite'), 'INTEGER');
  assert.equal(normalizeColumnDataType('BIGSERIAL', 'postgres'), 'INTEGER');
  assert.equal(normalizeColumnDataType('DECIMAL(12,2)', 'mysql'), 'DECIMAL');
  assert.equal(normalizeColumnDataType('VARCHAR(255)', 'postgres'), 'STRING');
  assert.equal(normalizeColumnDataType('DATE', 'mysql'), 'DATE');

  const start = Date.now();
  const pathological = `VARCHAR(${'('.repeat(50000)}`;
  assert.equal(normalizeColumnDataType(pathological, 'postgres'), 'STRING');
  assert.ok(Date.now() - start < 500, 'normalizeColumnDataType must run in linear time');
});

test('ner.client resolveNerServiceConfig strips trailing slashes and validates URL and timeout', () => {
  const prevUrl = process.env.NER_SERVICE_URL;
  const prevTimeout = process.env.NER_TIMEOUT_MS;
  try {
    process.env.NER_SERVICE_URL = 'http://masklens-ner:8001///';
    process.env.NER_TIMEOUT_MS = '2500';
    assert.deepEqual(resolveNerServiceConfig(), {
      baseUrl: 'http://masklens-ner:8001',
      timeoutMs: 2500,
    });

    process.env.NER_SERVICE_URL = 'http://masklens-ner:8001';
    process.env.NER_TIMEOUT_MS = '999999';
    assert.equal(resolveNerServiceConfig().timeoutMs, 5000);

    process.env.NER_SERVICE_URL = 'ftp://masklens-ner:8001';
    assert.throws(() => resolveNerServiceConfig(), /HTTP or HTTPS/);

    process.env.NER_SERVICE_URL = 'not a valid url';
    assert.throws(() => resolveNerServiceConfig(), /Invalid NER_SERVICE_URL/);
  } finally {
    if (prevUrl === undefined) delete process.env.NER_SERVICE_URL;
    else process.env.NER_SERVICE_URL = prevUrl;
    if (prevTimeout === undefined) delete process.env.NER_TIMEOUT_MS;
    else process.env.NER_TIMEOUT_MS = prevTimeout;
  }
});

test('ollama.client resolveOllamaConfig strips trailing slashes and validates enabled/URL/fallbacks', () => {
  const prevEnabled = process.env.SENTINEL_AI_ENABLED;
  const prevUrl = process.env.OLLAMA_BASE_URL;
  const prevModel = process.env.SENTINEL_AI_MODEL;
  const prevFallbacks = process.env.OLLAMA_FALLBACK_MODELS;
  const prevTimeout = process.env.OLLAMA_TIMEOUT_MS;
  const prevSentinelTimeout = process.env.SENTINEL_AI_TIMEOUT_MS;
  try {
    delete process.env.SENTINEL_AI_TIMEOUT_MS;
    process.env.SENTINEL_AI_ENABLED = 'false';
    process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:11434////';
    process.env.SENTINEL_AI_MODEL = 'qwen3.5:4b';
    process.env.OLLAMA_FALLBACK_MODELS = 'qwen3.5:4b, llama3.2:3b ';
    process.env.OLLAMA_TIMEOUT_MS = '45000';

    const cfg = resolveOllamaConfig();
    assert.equal(cfg.enabled, false);
    assert.equal(cfg.baseUrl, 'http://127.0.0.1:11434');
    assert.equal(cfg.defaultModel, 'qwen3.5:4b');
    assert.deepEqual(cfg.fallbackModels, ['llama3.2:3b']);
    assert.equal(cfg.timeoutMs, 45000);

    process.env.OLLAMA_BASE_URL = 'file:///tmp/ollama';
    assert.throws(() => resolveOllamaConfig(), /HTTP or HTTPS/);

    process.env.OLLAMA_BASE_URL = ':::invalid:::';
    assert.throws(() => resolveOllamaConfig(), /Invalid OLLAMA_BASE_URL/);
  } finally {
    if (prevEnabled === undefined) delete process.env.SENTINEL_AI_ENABLED;
    else process.env.SENTINEL_AI_ENABLED = prevEnabled;
    if (prevUrl === undefined) delete process.env.OLLAMA_BASE_URL;
    else process.env.OLLAMA_BASE_URL = prevUrl;
    if (prevModel === undefined) delete process.env.SENTINEL_AI_MODEL;
    else process.env.SENTINEL_AI_MODEL = prevModel;
    if (prevFallbacks === undefined) delete process.env.OLLAMA_FALLBACK_MODELS;
    else process.env.OLLAMA_FALLBACK_MODELS = prevFallbacks;
    if (prevTimeout === undefined) delete process.env.OLLAMA_TIMEOUT_MS;
    else process.env.OLLAMA_TIMEOUT_MS = prevTimeout;
    if (prevSentinelTimeout === undefined) delete process.env.SENTINEL_AI_TIMEOUT_MS;
    else process.env.SENTINEL_AI_TIMEOUT_MS = prevSentinelTimeout;
  }
});

test('audit-hash sanitizeAuditMetadata sorts keys deterministically and redacts secrets', () => {
  const clean = sanitizeAuditMetadata({
    z: 1,
    password: 'secret-value',
    a: { d: 2, b: 3, c: 4 },
  });
  assert.deepEqual(Object.keys(clean), ['a', 'password', 'z']);
  assert.deepEqual(Object.keys(clean.a as Record<string, unknown>), ['b', 'c', 'd']);
  assert.equal(clean.password, '[REDACTED]');

  const base = {
    chainVersion: 'v1',
    chainSeq: 1,
    eventId: 'evt-1',
    actorUserId: 1,
    eventType: 'QUERY',
    action: 'SELECT',
    resourceType: 'TABLE',
    resourceId: 'customers',
    outcome: 'ALLOWED',
    reasonCode: null,
    requestId: 'req-1',
    sourceIp: '127.0.0.1',
    createdAt: '2026-12-18T10:00:00.000Z',
    previousHash: '0'.repeat(64),
  };
  const h1 = computeAuditEventHash({ ...base, metadata: { b: 2, a: 1 } });
  const h2 = computeAuditEventHash({ ...base, metadata: { a: 1, b: 2 } });
  assert.equal(h1, h2);
  assert.match(h1, /^[0-9a-f]{64}$/);
});
