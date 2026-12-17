import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { Request } from 'express';
import {
  InvalidInputError,
  ResourceNotFoundError,
} from '../../services/schema-scanner.service';
import { normalizeAuditTimestamp } from './audit-hash.engine';
import { verifyAuditChainRecords } from './audit-verifier.engine';
import {
  appendAuditEvent,
  findAllAuditEventsForVerification,
  findAuditChainHead,
  findAuditEventById,
  findAuditEventsPaginated,
} from './audit.repository';
import {
  AppendAuditEventInput,
  AuditChainVerificationResult,
  AuditEventRecord,
  AuditEventsFilter,
  AuditOutcome,
} from './audit.types';

const VALID_OUTCOMES = new Set<AuditOutcome>([
  'SUCCESS',
  'FAILURE',
  'REJECTED',
  'ALLOW',
  'DENY',
  'VALID',
  'INVALID',
  'EMPTY',
]);

export interface RequestAuditContext {
  requestId: string;
  sourceIp: string | null;
}

export function extractRequestAuditContext(req: Request): RequestAuditContext {
  const rawReqId = req.headers['x-request-id'];
  const headerReqId =
    typeof rawReqId === 'string' && /^[A-Za-z0-9_.-]{4,64}$/.test(rawReqId.trim())
      ? rawReqId.trim()
      : crypto.randomUUID();

  const rawIp = req.ip || req.socket?.remoteAddress || null;
  const sourceIp = rawIp ? String(rawIp).slice(0, 64) : null;

  return {
    requestId: headerReqId,
    sourceIp,
  };
}

/**
 * Records a security-critical audit event. Throws on failure so critical mutations fail closed.
 */
export function recordCriticalAuditEvent(
  input: AppendAuditEventInput,
  dbOverride?: Database.Database
): AuditEventRecord {
  return appendAuditEvent(input, dbOverride);
}

/**
 * Records an operational audit event without crashing non-critical rejection paths,
 * logging only a safe error marker if persistence fails.
 */
export function recordBestEffortAuditEvent(
  input: AppendAuditEventInput,
  dbOverride?: Database.Database
): AuditEventRecord | null {
  try {
    return appendAuditEvent(input, dbOverride);
  } catch (err) {
    const safeName = err instanceof Error ? err.name : 'AUDIT_WRITE_ERROR';
    console.error(`[MaskLens] Best-effort audit recording failed (${safeName})`);
    return null;
  }
}

export function listAuditEvents(rawFilter: {
  eventType?: string;
  action?: string;
  actorUserId?: number;
  outcome?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}): {
  events: AuditEventRecord[];
  total: number;
  page: number;
  limit: number;
} {
  const filter: AuditEventsFilter = {};

  if (rawFilter.eventType !== undefined) {
    filter.eventType = rawFilter.eventType.trim();
  }
  if (rawFilter.action !== undefined) {
    filter.action = rawFilter.action.trim();
  }
  if (rawFilter.actorUserId !== undefined) {
    if (!Number.isInteger(rawFilter.actorUserId) || rawFilter.actorUserId <= 0) {
      throw new InvalidInputError('actorUserId must be a positive integer.');
    }
    filter.actorUserId = rawFilter.actorUserId;
  }
  if (rawFilter.outcome !== undefined) {
    const upper = rawFilter.outcome.trim().toUpperCase() as AuditOutcome;
    if (!VALID_OUTCOMES.has(upper)) {
      throw new InvalidInputError('Invalid audit outcome filter.');
    }
    filter.outcome = upper;
  }
  if (rawFilter.from !== undefined) {
    try {
      filter.from = normalizeAuditTimestamp(rawFilter.from);
    } catch {
      throw new InvalidInputError('Invalid "from" timestamp format.');
    }
  }
  if (rawFilter.to !== undefined) {
    try {
      filter.to = normalizeAuditTimestamp(rawFilter.to);
    } catch {
      throw new InvalidInputError('Invalid "to" timestamp format.');
    }
  }
  if (rawFilter.page !== undefined) {
    if (!Number.isInteger(rawFilter.page) || rawFilter.page < 1) {
      throw new InvalidInputError('page must be an integer >= 1.');
    }
    filter.page = rawFilter.page;
  }
  if (rawFilter.limit !== undefined) {
    if (!Number.isInteger(rawFilter.limit) || rawFilter.limit < 1 || rawFilter.limit > 100) {
      throw new InvalidInputError('limit must be an integer between 1 and 100.');
    }
    filter.limit = rawFilter.limit;
  }

  return findAuditEventsPaginated(filter);
}

export function getAuditEventById(id: number): AuditEventRecord {
  if (!Number.isInteger(id) || id <= 0) {
    throw new InvalidInputError('Invalid audit event id. Expected a positive integer.');
  }
  const event = findAuditEventById(id);
  if (!event) {
    throw new ResourceNotFoundError(`Audit event ${id} was not found.`);
  }
  return event;
}

/**
 * Verifies the complete SHA-256 audit hash chain in read-only fashion
 * (never modifies, repairs, or deletes records).
 */
export function verifyAuditChain(
  dbOverride?: Database.Database
): AuditChainVerificationResult {
  const events = findAllAuditEventsForVerification(dbOverride);
  const head = findAuditChainHead(dbOverride);
  return verifyAuditChainRecords(events, head);
}

/**
 * Executes chain verification for an authenticated AUDIT_VIEW request and records
 * the verification event cleanly AFTER capturing verification state.
 */
export function verifyAuditChainWithAuditTrail(params: {
  actorUserId: number;
  requestId: string;
  sourceIp: string | null;
}): AuditChainVerificationResult {
  const result = verifyAuditChain();

  recordCriticalAuditEvent({
    actorUserId: params.actorUserId,
    eventType: 'AUDIT',
    action: 'CHAIN_VERIFIED',
    resourceType: 'AUDIT_CHAIN',
    resourceId: 'audit_events',
    outcome: result.status,
    reasonCode: result.failureCategory ?? null,
    requestId: params.requestId,
    sourceIp: params.sourceIp,
    metadata: {
      verifiedStatus: result.status,
      totalEventsVerified: result.totalEvents,
      headSequence: result.headSequence,
    },
  });

  return result;
}
