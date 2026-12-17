import { getBankDatabase, getMetadataDatabase } from '../config/database';

export interface BankDatabaseHealth {
  connected: boolean;
  mode: 'READ_ONLY';
}

export interface MetadataDatabaseHealth {
  connected: boolean;
  mode: 'READ_WRITE';
}

export interface DatabasesHealthStatus {
  bank: BankDatabaseHealth;
  metadata: MetadataDatabaseHealth;
}

interface PingRow {
  ok: number;
}

/**
 * Verifies the original bank SQLite connection with a read-only SELECT 1 query.
 */
export function checkBankDatabaseHealth(): BankDatabaseHealth {
  try {
    const bankDb = getBankDatabase();
    const row = bankDb.prepare<[], PingRow>('SELECT 1 AS ok').get();
    const isConnected = bankDb.open && bankDb.readonly && row?.ok === 1;

    return {
      connected: isConnected,
      mode: 'READ_ONLY',
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error(`[MaskLens] Bank database health check failed: ${message}`);
    return {
      connected: false,
      mode: 'READ_ONLY',
    };
  }
}

/**
 * Verifies the separate MaskLens metadata SQLite connection with SELECT 1.
 */
export function checkMetadataDatabaseHealth(): MetadataDatabaseHealth {
  try {
    const metadataDb = getMetadataDatabase();
    const row = metadataDb.prepare<[], PingRow>('SELECT 1 AS ok').get();
    const isConnected = metadataDb.open && !metadataDb.readonly && row?.ok === 1;

    return {
      connected: isConnected,
      mode: 'READ_WRITE',
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error(`[MaskLens] Metadata database health check failed: ${message}`);
    return {
      connected: false,
      mode: 'READ_WRITE',
    };
  }
}

export function getDatabasesHealth(): DatabasesHealthStatus {
  return {
    bank: checkBankDatabaseHealth(),
    metadata: checkMetadataDatabaseHealth(),
  };
}
