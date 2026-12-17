import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { getMetadataDatabase } from '../../config/database';
import {
  computeAuditEventHash,
  normalizeAuditTimestamp,
  sanitizeAuditMetadata,
} from './audit-hash.engine';
import {
  AUDIT_CHAIN_VERSION,
  AUDIT_GENESIS_HASH,
  AppendAuditEventInput,
  AuditChainHeadRecord,
  AuditEventRecord,
  AuditEventsFilter,
  AuditOutcome,
} from './audit.types';

interface AuditEventRow {
  id: number;
  chain_seq: number;
  event_id: string;
  actor_user_id: number | null;
  event_type: string;
  action: string;
  resource_type: string;
  resource_id: string | null;
  outcome: AuditOutcome;
  reason_code: string | null;
  request_id: string | null;
  source_ip: string | null;
  metadata_json: string;
  created_at: string;
  previous_hash: string;
  event_hash: string;
  chain_version: string;
}

interface AuditChainHeadRow {
  id: number;
  last_seq: number;
  last_event_hash: string;
  updated_at: string;
}

function parseMetadataJson(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function mapAuditRow(row: AuditEventRow): AuditEventRecord {
  return {
    id: row.id,
    chainSeq: row.chain_seq,
    eventId: row.event_id,
    actorUserId: row.actor_user_id,
    eventType: row.event_type,
    action: row.action,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    outcome: row.outcome,
    reasonCode: row.reason_code,
    requestId: row.request_id,
    sourceIp: row.source_ip,
    metadata: parseMetadataJson(row.metadata_json),
    createdAt: row.created_at,
    previousHash: row.previous_hash,
    eventHash: row.event_hash,
    chainVersion: row.chain_version,
  };
}

/**
 * Atomically appends a hash-chained audit event using BEGIN IMMEDIATE serialization
 * (or joins an active outer SQLite transaction if already inside one).
 * Append-only: never updates or deletes existing rows in audit_events.
 */
export function appendAuditEvent(
  input: AppendAuditEventInput,
  dbOverride?: Database.Database
): AuditEventRecord {
  const db = dbOverride ?? getMetadataDatabase();

  const runAppend = (): AuditEventRecord => {
    const headRow = db
      .prepare<[], AuditChainHeadRow>(
        'SELECT id, last_seq, last_event_hash, updated_at FROM audit_chain_head WHERE id = 1 LIMIT 1'
      )
      .get();

    const previousSeq = headRow?.last_seq ?? 0;
    const previousHash = headRow?.last_event_hash ?? AUDIT_GENESIS_HASH;
    const chainSeq = previousSeq + 1;
    const eventId = crypto.randomUUID();
    const createdAt = normalizeAuditTimestamp(input.createdAt);
    const sanitizedMetadata = sanitizeAuditMetadata(input.metadata);
    const actorUserId = input.actorUserId ?? null;
    const resourceId = input.resourceId ?? null;
    const reasonCode = input.reasonCode ?? null;
    const requestId = input.requestId ?? null;
    const sourceIp = input.sourceIp ?? null;

    const eventHash = computeAuditEventHash({
      chainVersion: AUDIT_CHAIN_VERSION,
      chainSeq,
      eventId,
      actorUserId,
      eventType: input.eventType,
      action: input.action,
      resourceType: input.resourceType,
      resourceId,
      outcome: input.outcome,
      reasonCode,
      requestId,
      sourceIp,
      metadata: sanitizedMetadata,
      createdAt,
      previousHash,
    });

    const insertRes = db
      .prepare<
        [
          number,
          string,
          number | null,
          string,
          string,
          string,
          string | null,
          string,
          string | null,
          string | null,
          string | null,
          string,
          string,
          string,
          string,
          string,
        ]
      >(
        `INSERT INTO audit_events (
          chain_seq,
          event_id,
          actor_user_id,
          event_type,
          action,
          resource_type,
          resource_id,
          outcome,
          reason_code,
          request_id,
          source_ip,
          metadata_json,
          created_at,
          previous_hash,
          event_hash,
          chain_version
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        chainSeq,
        eventId,
        actorUserId,
        input.eventType,
        input.action,
        input.resourceType,
        resourceId,
        input.outcome,
        reasonCode,
        requestId,
        sourceIp,
        JSON.stringify(sanitizedMetadata),
        createdAt,
        previousHash,
        eventHash,
        AUDIT_CHAIN_VERSION
      );

    if (!headRow) {
      db.prepare<[number, string, string]>(
        `INSERT INTO audit_chain_head (id, last_seq, last_event_hash, updated_at)
         VALUES (1, ?, ?, ?)`
      ).run(chainSeq, eventHash, createdAt);
    } else {
      db.prepare<[number, string, string]>(
        `UPDATE audit_chain_head
         SET last_seq = ?, last_event_hash = ?, updated_at = ?
         WHERE id = 1`
      ).run(chainSeq, eventHash, createdAt);
    }

    const row = db
      .prepare<[number], AuditEventRow>('SELECT * FROM audit_events WHERE id = ? LIMIT 1')
      .get(Number(insertRes.lastInsertRowid));

    if (!row) {
      throw new Error('Failed to load committed audit event record.');
    }

    return mapAuditRow(row);
  };

  if (db.inTransaction) {
    return runAppend();
  }

  return db.transaction(runAppend).immediate();
}

export function findAuditEventById(
  id: number,
  dbOverride?: Database.Database
): AuditEventRecord | null {
  const db = dbOverride ?? getMetadataDatabase();
  const row = db
    .prepare<[number], AuditEventRow>('SELECT * FROM audit_events WHERE id = ? LIMIT 1')
    .get(id);
  return row ? mapAuditRow(row) : null;
}

export function findAuditEventsPaginated(
  filter: AuditEventsFilter,
  dbOverride?: Database.Database
): {
  events: AuditEventRecord[];
  total: number;
  page: number;
  limit: number;
} {
  const db = dbOverride ?? getMetadataDatabase();
  const page = Math.max(1, filter.page ?? 1);
  const limit = Math.min(100, Math.max(1, filter.limit ?? 25));
  const offset = (page - 1) * limit;

  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (filter.eventType) {
    clauses.push('UPPER(event_type) = UPPER(?)');
    params.push(filter.eventType);
  }
  if (filter.action) {
    clauses.push('UPPER(action) = UPPER(?)');
    params.push(filter.action);
  }
  if (filter.actorUserId !== undefined) {
    clauses.push('actor_user_id = ?');
    params.push(filter.actorUserId);
  }
  if (filter.outcome) {
    clauses.push('outcome = ?');
    params.push(filter.outcome);
  }
  if (filter.from) {
    clauses.push('created_at >= ?');
    params.push(filter.from);
  }
  if (filter.to) {
    clauses.push('created_at <= ?');
    params.push(filter.to);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const totalRow = db
    .prepare<Array<string | number>, { cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM audit_events ${whereSql}`
    )
    .get(...params);

  const rows = db
    .prepare<Array<string | number>, AuditEventRow>(
      `SELECT * FROM audit_events ${whereSql} ORDER BY chain_seq DESC LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset);

  return {
    events: rows.map(mapAuditRow),
    total: totalRow?.cnt ?? 0,
    page,
    limit,
  };
}

export function findAuditChainHead(
  dbOverride?: Database.Database
): AuditChainHeadRecord | null {
  const db = dbOverride ?? getMetadataDatabase();
  const row = db
    .prepare<[], AuditChainHeadRow>(
      'SELECT id, last_seq, last_event_hash, updated_at FROM audit_chain_head WHERE id = 1 LIMIT 1'
    )
    .get();

  if (!row) {
    return null;
  }

  return {
    id: row.id,
    lastSeq: row.last_seq,
    lastEventHash: row.last_event_hash,
    updatedAt: row.updated_at,
  };
}

export function findAllAuditEventsForVerification(
  dbOverride?: Database.Database
): AuditEventRecord[] {
  const db = dbOverride ?? getMetadataDatabase();
  const rows = db
    .prepare<[], AuditEventRow>('SELECT * FROM audit_events ORDER BY id ASC')
    .all();
  return rows.map(mapAuditRow);
}
