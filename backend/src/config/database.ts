import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import Database from 'better-sqlite3';

// Resolve project backend root from compiled/source location (src/config or dist/config -> backend/)
const BACKEND_ROOT = path.resolve(__dirname, '../..');

dotenv.config({ path: path.resolve(BACKEND_ROOT, '.env') });

const DEFAULT_BANK_DB_RELATIVE_PATH = '../dataset/saffron_bank.db';
const DEFAULT_METADATA_DB_RELATIVE_PATH = './data/masklens_metadata.db';

function resolveConfiguredPath(
  rawValue: string | undefined,
  defaultRelativePath: string,
  label: string
): string {
  const candidate = rawValue?.trim() || defaultRelativePath;

  if (candidate.includes('\0')) {
    throw new Error(`[MaskLens] Invalid ${label} path configuration.`);
  }

  return path.isAbsolute(candidate)
    ? path.normalize(candidate)
    : path.resolve(BACKEND_ROOT, candidate);
}

const bankDatabasePath = resolveConfiguredPath(
  process.env.BANK_DB_PATH,
  DEFAULT_BANK_DB_RELATIVE_PATH,
  'BANK_DB_PATH'
);

const metadataDatabasePath = resolveConfiguredPath(
  process.env.METADATA_DB_PATH,
  DEFAULT_METADATA_DB_RELATIVE_PATH,
  'METADATA_DB_PATH'
);

let bankDbInstance: Database.Database | null = null;
let metadataDbInstance: Database.Database | null = null;

function validateSeparateDatabases(): void {
  if (path.resolve(bankDatabasePath) === path.resolve(metadataDatabasePath)) {
    throw new Error(
      '[MaskLens] Configuration error: BANK_DB_PATH and METADATA_DB_PATH must point to separate database files.'
    );
  }
}

/**
 * Returns the singleton READ-ONLY connection to the original bank SQLite database.
 */
export function getBankDatabase(): Database.Database {
  if (bankDbInstance && bankDbInstance.open) {
    return bankDbInstance;
  }

  validateSeparateDatabases();

  if (!fs.existsSync(bankDatabasePath)) {
    throw new Error('[MaskLens] Original bank database file is missing at configured BANK_DB_PATH.');
  }

  const stats = fs.statSync(bankDatabasePath);
  if (!stats.isFile()) {
    throw new Error('[MaskLens] Configured BANK_DB_PATH does not point to a regular file.');
  }

  const db = new Database(bankDatabasePath, {
    readonly: true,
    fileMustExist: true,
  });

  if (!db.readonly) {
    db.close();
    throw new Error('[MaskLens] Safety violation: bank database connection is not read-only.');
  }

  bankDbInstance = db;
  return bankDbInstance;
}

/**
 * Returns the singleton READ-WRITE connection to the separate MaskLens metadata SQLite database.
 */
export function getMetadataDatabase(): Database.Database {
  if (metadataDbInstance && metadataDbInstance.open) {
    return metadataDbInstance;
  }

  validateSeparateDatabases();

  const metadataDir = path.dirname(metadataDatabasePath);
  fs.mkdirSync(metadataDir, { recursive: true });

  if (fs.existsSync(metadataDatabasePath) && !fs.statSync(metadataDatabasePath).isFile()) {
    throw new Error('[MaskLens] Configured METADATA_DB_PATH does not point to a regular file.');
  }

  const db = new Database(metadataDatabasePath, {
    readonly: false,
  });

  if (db.readonly) {
    db.close();
    throw new Error('[MaskLens] Metadata database opened in unexpected read-only mode.');
  }

  db.pragma('busy_timeout = 5000');
  metadataDbInstance = db;
  return metadataDbInstance;
}

export function closeDatabases(): void {
  if (bankDbInstance && bankDbInstance.open) {
    bankDbInstance.close();
  }
  bankDbInstance = null;

  if (metadataDbInstance && metadataDbInstance.open) {
    metadataDbInstance.close();
  }
  metadataDbInstance = null;
}
