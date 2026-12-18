import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendDir = path.resolve(__dirname, '..');
const lcovPath = path.join(frontendDir, 'coverage', 'lcov.info');

if (!fs.existsSync(lcovPath)) {
  process.stderr.write(`Missing frontend LCOV report at ${lcovPath}\n`);
  process.exit(1);
}

const raw = fs.readFileSync(lcovPath, 'utf8');
const lines = raw.split(/\r?\n/).map((line) => {
  if (!line.startsWith('SF:')) return line;
  let sfPath = line.slice(3).trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!sfPath.startsWith('Masklens-Frontend/')) {
    sfPath = `Masklens-Frontend/${sfPath}`;
  }
  return `SF:${sfPath}`;
});

fs.writeFileSync(lcovPath, lines.join('\n'), 'utf8');
process.stdout.write(`Normalized frontend LCOV paths in ${lcovPath}\n`);
