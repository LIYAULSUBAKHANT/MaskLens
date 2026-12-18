import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendDir = path.resolve(__dirname, '..');
const coverageDir = path.join(backendDir, 'coverage');
const lcovPath = path.join(coverageDir, 'lcov.info');

const testFiles = [
  'tests/error-handling.test.ts',
  'tests/sonar-remediation-coverage.test.ts',
];

const tsxCli = path.join(backendDir, 'node_modules', 'tsx', 'dist', 'cli.mjs');

fs.mkdirSync(coverageDir, { recursive: true });

const result = spawnSync(
  process.execPath,
  [tsxCli, '--test', '--experimental-test-coverage', '--test-reporter=lcov', ...testFiles],
  {
    cwd: backendDir,
    env: { ...process.env, NODE_ENV: 'test' },
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
  }
);

if (result.stderr) {
  process.stderr.write(result.stderr);
}

if (result.status !== 0) {
  process.stderr.write(`Backend unit coverage tests failed with exit code ${result.status ?? 1}.\n`);
  process.exit(result.status ?? 1);
}

const rawLcov = result.stdout ?? '';
const records = rawLcov.split('end_of_record');
const keptRecords = [];

let totalFound = 0;
let totalHit = 0;

for (const rawRecord of records) {
  const record = rawRecord.trim();
  if (!record) continue;

  const lines = record.split(/\r?\n/);
  const sfIndex = lines.findIndex((line) => line.startsWith('SF:'));
  if (sfIndex === -1) continue;

  let sfPath = lines[sfIndex].slice(3).trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (sfPath.startsWith('tests/') || sfPath.includes('/tests/') || sfPath.includes('node_modules/')) {
    continue;
  }
  if (!sfPath.startsWith('backend/')) {
    sfPath = `backend/${sfPath}`;
  }
  lines[sfIndex] = `SF:${sfPath}`;

  for (const line of lines) {
    if (line.startsWith('LF:')) {
      totalFound += Number(line.slice(3)) || 0;
    } else if (line.startsWith('LH:')) {
      totalHit += Number(line.slice(3)) || 0;
    }
  }

  keptRecords.push(`${lines.join('\n')}\nend_of_record`);
}

fs.writeFileSync(lcovPath, `${keptRecords.join('\n')}\n`, 'utf8');

const pct = totalFound > 0 ? ((totalHit / totalFound) * 100).toFixed(2) : '0.00';
process.stdout.write(
  `Generated ${lcovPath} (${keptRecords.length} source files, ${totalHit}/${totalFound} lines covered = ${pct}%)\n`
);
