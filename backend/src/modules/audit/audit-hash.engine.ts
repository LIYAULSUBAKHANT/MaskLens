import crypto from 'node:crypto';
import { AUDIT_CHAIN_VERSION } from './audit.types';

const FORBIDDEN_METADATA_KEY_REGEX =
  /^(password|passwordhash|accesstoken|refreshtoken|token|secret|authorization|cookie|rawvalue|rawrows|parameters|params|samplevalue|sql|rawsql)$/i;

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;

/**
 * Deterministic UTF-16 code-unit comparator matching historical JS `.sort()` order
 * without locale dependence, preserving existing SHA-256 audit-chain hashes.
 */
function compareAuditKeys(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function isValidSha256Hex(value: unknown): value is string {
  return typeof value === 'string' && SHA256_HEX_REGEX.test(value);
}

/**
 * Normalizes any timestamp input to canonical UTC ISO-8601 format (YYYY-MM-DDTHH:mm:ss.sssZ).
 */
export function normalizeAuditTimestamp(rawTimestamp?: string): string {
  if (rawTimestamp === undefined) {
    return new Date().toISOString();
  }
  const parsedMs = Date.parse(rawTimestamp);
  if (!Number.isFinite(parsedMs)) {
    throw new Error('Invalid audit timestamp.');
  }
  return new Date(parsedMs).toISOString();
}

/**
 * Recursively canonicalizes JSON structures (sorted object keys, explicit null handling,
 * no undefined values) for deterministic serialization across runs.
 */
export function canonicalizeJsonValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeJsonValue(item));
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const sortedKeys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort(compareAuditKeys);
    const out: Record<string, unknown> = {};
    for (const key of sortedKeys) {
      out[key] = canonicalizeJsonValue(obj[key]);
    }
    return out;
  }
  return String(value);
}

/**
 * Scrubs forbidden secret/parameter/raw-SQL keys and truncates oversized metadata values
 * before persisting audit metadata.
 */
export function sanitizeAuditMetadata(
  raw: Record<string, unknown> | undefined
): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }

  const scrub = (value: unknown, depth: number): unknown => {
    if (depth > 4) {
      return '[TRUNCATED]';
    }
    if (value === null || value === undefined) {
      return null;
    }
    if (typeof value === 'string') {
      return value.length > 256 ? `${value.slice(0, 253)}...` : value;
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
      return value;
    }
    if (Array.isArray(value)) {
      return value.slice(0, 50).map((item) => scrub(item, depth + 1));
    }
    if (typeof value === 'object') {
      const rec = value as Record<string, unknown>;
      const clean: Record<string, unknown> = {};
      for (const key of Object.keys(rec).sort(compareAuditKeys)) {
        if (rec[key] === undefined) {
          continue;
        }
        if (FORBIDDEN_METADATA_KEY_REGEX.test(key)) {
          clean[key] = '[REDACTED]';
          continue;
        }
        clean[key] = scrub(rec[key], depth + 1);
      }
      return clean;
    }
    return null;
  };

  return scrub(raw, 0) as Record<string, unknown>;
}

export interface HashableAuditEventFields {
  chainVersion: string;
  chainSeq: number;
  eventId: string;
  actorUserId: number | null;
  eventType: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  outcome: string;
  reasonCode: string | null;
  requestId: string | null;
  sourceIp: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  previousHash: string;
}

/**
 * Builds an unambiguous fixed-order canonical tuple string in UTF-8.
 * Never uses raw string concatenation without delimiters.
 */
export function serializeCanonicalAuditPayload(fields: HashableAuditEventFields): string {
  const tuple = [
    fields.chainVersion || AUDIT_CHAIN_VERSION,
    fields.chainSeq,
    fields.eventId,
    fields.actorUserId ?? null,
    fields.eventType,
    fields.action,
    fields.resourceType,
    fields.resourceId ?? null,
    fields.outcome,
    fields.reasonCode ?? null,
    fields.requestId ?? null,
    fields.sourceIp ?? null,
    canonicalizeJsonValue(fields.metadata ?? {}),
    normalizeAuditTimestamp(fields.createdAt),
    fields.previousHash,
  ];
  return JSON.stringify(tuple);
}

/**
 * Computes the deterministic SHA-256 hex digest of an audit event chained with its previousHash.
 */
export function computeAuditEventHash(fields: HashableAuditEventFields): string {
  const canonicalPayload = serializeCanonicalAuditPayload(fields);
  return crypto.createHash('sha256').update(canonicalPayload, 'utf8').digest('hex');
}

/**
 * Produces a non-reversible SHA-256 fingerprint for normalized SQL queries or identifiers
 * without storing raw SQL or parameter values.
 */
export function computeQueryFingerprint(canonicalSql: string): string {
  return crypto.createHash('sha256').update(canonicalSql.trim(), 'utf8').digest('hex');
}
