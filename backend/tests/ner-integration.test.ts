import test from 'node:test';
import assert from 'node:assert/strict';
import { ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import {
  checkNerServiceHealth,
  NerServiceUnavailableError,
  redactTextWithNerService,
} from '../src/modules/ner/ner.client';
import { validateAadhaarVerhoeff } from '../src/modules/pii-detection/validators/aadhaar.validator';
import { validateCardLuhn } from '../src/modules/pii-detection/validators/card.validator';

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to resolve free port.')));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

function generateVerhoeffValidAadhaar(prefix11: string): string {
  const d = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
    [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
    [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
    [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
    [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
    [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
    [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
    [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
    [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
  ];
  const p = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
    [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
    [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
    [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
    [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
    [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
    [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
  ];
  const inv = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];
  let c = 0;
  for (let i = 0; i < prefix11.length; i += 1) {
    const digit = Number(prefix11[prefix11.length - 1 - i]);
    c = d[c][p[(i + 1) % 8][digit]];
  }
  return `${prefix11}${inv[c]}`;
}

test('Deterministic Backend Checksums: Verhoeff Aadhaar and Luhn Card validators', () => {
  const validAadhaar = generateVerhoeffValidAadhaar('23456789012');
  const lastDigit = Number(validAadhaar[validAadhaar.length - 1]);
  const invalidAadhaar = `${validAadhaar.slice(0, -1)}${(lastDigit + 1) % 10}`;

  assert.equal(validateAadhaarVerhoeff(validAadhaar).isValid, true);
  assert.equal(validateAadhaarVerhoeff(invalidAadhaar).isValid, false);
  assert.equal(validateAadhaarVerhoeff('999999999999').isValid, false);

  assert.equal(validateCardLuhn('4111-1111-1111-1111').isValid, true);
  assert.equal(validateCardLuhn('4111-1111-1111-1112').isValid, false);
  assert.equal(validateCardLuhn('1111-1111-1111-1111').isValid, false);
});

test('NER Client Fail-Closed: rejects unreachable or malformed NER responses without returning unredacted text', async () => {
  const unusedPort = await getFreePort();
  const prevUrl = process.env.NER_SERVICE_URL;
  process.env.NER_SERVICE_URL = `http://127.0.0.1:${unusedPort}`;

  try {
    await assert.rejects(
      () => redactTextWithNerService('Confidential PAN ABCDE1234F'),
      (err: unknown) => err instanceof NerServiceUnavailableError && err.statusCode === 503
    );

    // Malformed / unredacted response from broken upstream must also fail closed
    const badServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"bad_schema":true}');
    });
    await new Promise<void>((resolve) => badServer.listen(0, '127.0.0.1', resolve));
    const addr = badServer.address();
    const badPort = typeof addr === 'object' && addr ? addr.port : 0;
    process.env.NER_SERVICE_URL = `http://127.0.0.1:${badPort}`;

    try {
      await assert.rejects(
        () => redactTextWithNerService('Confidential PAN ABCDE1234F'),
        (err: unknown) => err instanceof NerServiceUnavailableError && err.statusCode === 503
      );
    } finally {
      await new Promise<void>((resolve) => badServer.close(() => resolve()));
    }
  } finally {
    if (prevUrl === undefined) {
      delete process.env.NER_SERVICE_URL;
    } else {
      process.env.NER_SERVICE_URL = prevUrl;
    }
  }
});

test('NER Live FastAPI + spaCy Integration Test: live /health and /redact over HTTP', async () => {
  const nerRoot = path.resolve(__dirname, '../../ner_service');
  const pythonBin =
    process.platform === 'win32'
      ? path.join(nerRoot, '.venv', 'Scripts', 'python.exe')
      : path.join(nerRoot, '.venv', 'bin', 'python');

  assert.ok(fs.existsSync(pythonBin), `Expected NER virtualenv Python at ${pythonBin}`);

  const port = await getFreePort();
  const prevUrl = process.env.NER_SERVICE_URL;
  process.env.NER_SERVICE_URL = `http://127.0.0.1:${port}`;

  const child: ChildProcess = spawn(
    pythonBin,
    ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(port)],
    {
      cwd: nerRoot,
      stdio: 'pipe',
    }
  );

  try {
    let healthy = false;
    for (let i = 0; i < 40; i += 1) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/health`);
        if (res.ok) {
          healthy = true;
          break;
        }
      } catch {
        // Wait for uvicorn + spacy model load
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.equal(healthy, true, 'Live FastAPI NER service failed to become healthy in time');

    const health = await checkNerServiceHealth();
    assert.equal(health.status, 'healthy');
    assert.equal(health.model, 'en_core_web_sm');
    assert.equal(health.loaded, true);

    const aadhaar = generateVerhoeffValidAadhaar('23412341234');
    const spacedAadhaar = `${aadhaar.slice(0, 4)} ${aadhaar.slice(4, 8)} ${aadhaar.slice(8)}`;
    const result = await redactTextWithNerService(
      `Customer Priya Nair reported PAN ABCDE1234F, IFSC SBIN0001234, Aadhaar ${spacedAadhaar}, and card 4111-1111-1111-1111.`
    );

    assert.equal(result.success, true);
    assert.equal(result.model, 'en_core_web_sm');
    assert.ok(!result.redacted_text.includes('ABCDE1234F'));
    assert.ok(!result.redacted_text.includes('SBIN0001234'));
    assert.ok(!result.redacted_text.includes(spacedAadhaar));
    assert.ok(!result.redacted_text.includes('4111-1111-1111-1111'));
    assert.ok(result.redacted_text.includes('[REDACTED_PAN]'));
    assert.ok(result.redacted_text.includes('[REDACTED_AADHAAR]'));
    assert.ok(result.redacted_text.includes('[REDACTED_CARD_NUMBER]'));
  } finally {
    child.kill();
    if (prevUrl === undefined) {
      delete process.env.NER_SERVICE_URL;
    } else {
      process.env.NER_SERVICE_URL = prevUrl;
    }
  }
});
