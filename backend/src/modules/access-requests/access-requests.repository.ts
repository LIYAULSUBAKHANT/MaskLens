import Database from 'better-sqlite3';
import { getMetadataDatabase } from '../../config/database';
import { recordCriticalAuditEvent } from '../audit/audit.service';
import {
  ClassificationCategory,
  ClassificationReviewStatus,
} from '../classification/classification.types';
import {
  AccessRequestActor,
  AccessRequestDecisionRecord,
  AccessRequestDetail,
  AccessRequestRecord,
  AccessRequestStatus,
  RequestedAccessLevel,
  TemporaryAccessGrantRecord,
  TemporaryGrantStatus,
} from './access-requests.types';

interface AccessRequestRow {
  id: number;
  requester_user_id: number;
  resource_type: 'COLUMN';
  source_id: string;
  schema_name: string;
  table_name: string;
  column_name: string;
  column_classification_id: number;
  requested_access_level: RequestedAccessLevel;
  justification: string;
  supporting_context: string | null;
  requested_duration_minutes: number;
  status: AccessRequestStatus;
  created_at: string;
  updated_at: string;
}

interface DecisionRow {
  id: number;
  access_request_id: number;
  approver_user_id: number;
  decision: 'APPROVED' | 'REJECTED';
  approval_reason: string;
  approved_scope_json: string;
  decided_at: string;
}

interface GrantRow {
  id: number;
  access_request_id: number;
  user_id: number;
  column_classification_id: number;
  resource_scope_json: string;
  access_level: RequestedAccessLevel;
  granted_by: number;
  starts_at: string;
  expires_at: string;
  revoked_at: string | null;
  revoked_by: number | null;
  revocation_reason: string | null;
  status: TemporaryGrantStatus;
  created_at: string;
}

export interface DiscoveredColumnEligibilityRow {
  classificationId: number;
  sourceId: string;
  schemaName: string;
  tableName: string;
  columnName: string;
  currentClassification: ClassificationCategory;
  reviewStatus: ClassificationReviewStatus;
  isQuarantined: boolean;
}

function safeJsonParse(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function mapRequestRow(row: AccessRequestRow): AccessRequestRecord {
  return {
    id: row.id,
    requesterUserId: row.requester_user_id,
    resourceType: row.resource_type,
    connectionId: row.source_id,
    sourceId: row.source_id,
    schemaName: row.schema_name,
    tableName: row.table_name,
    columnName: row.column_name,
    columnClassificationId: row.column_classification_id,
    requestedAccessLevel: row.requested_access_level,
    justification: row.justification,
    supportingContext: row.supporting_context,
    requestedDurationMinutes: row.requested_duration_minutes,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapDecisionRow(row: DecisionRow): AccessRequestDecisionRecord {
  return {
    id: row.id,
    accessRequestId: row.access_request_id,
    approverUserId: row.approver_user_id,
    decision: row.decision,
    approvalReason: row.approval_reason,
    approvedScope: safeJsonParse(row.approved_scope_json),
    decidedAt: row.decided_at,
  };
}

function mapGrantRow(row: GrantRow): TemporaryAccessGrantRecord {
  return {
    id: row.id,
    accessRequestId: row.access_request_id,
    userId: row.user_id,
    columnClassificationId: row.column_classification_id,
    resourceScope: safeJsonParse(row.resource_scope_json),
    accessLevel: row.access_level,
    grantedBy: row.granted_by,
    startsAt: row.starts_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    revokedBy: row.revoked_by,
    revocationReason: row.revocation_reason,
    status: row.status,
    createdAt: row.created_at,
  };
}

/**
 * Verifies that a column exists in the latest COMPLETED schema scan AND has classification metadata.
 */
export function findColumnEligibility(
  sourceId: string,
  schemaName: string,
  tableName: string,
  columnName: string,
  dbOverride?: Database.Database
): DiscoveredColumnEligibilityRow | null {
  const db = dbOverride ?? getMetadataDatabase();

  const schemaMatch = db
    .prepare<[string, string], { table_name: string; column_name: string }>(
      `SELECT st.table_name, sc.column_name
       FROM schema_scans ss
       INNER JOIN schema_tables st ON st.scan_id = ss.id
       INNER JOIN schema_columns sc ON sc.table_id = st.id
       WHERE ss.status = 'COMPLETED'
         AND st.table_name = ? COLLATE NOCASE
         AND sc.column_name = ? COLLATE NOCASE
       ORDER BY ss.id DESC
       LIMIT 1`
    )
    .get(tableName, columnName);

  if (!schemaMatch) {
    return null;
  }

  const clsRow = db
    .prepare<
      [string, string, string, string],
      {
        id: number;
        connection_id: string;
        schema_name: string;
        table_name: string;
        column_name: string;
        current_classification: ClassificationCategory;
        review_status: ClassificationReviewStatus;
        is_quarantined: number;
      }
    >(
      `SELECT id, connection_id, schema_name, table_name, column_name,
              current_classification, review_status, is_quarantined
       FROM column_classifications
       WHERE connection_id = ? COLLATE NOCASE
         AND schema_name = ? COLLATE NOCASE
         AND table_name = ? COLLATE NOCASE
         AND column_name = ? COLLATE NOCASE
       LIMIT 1`
    )
    .get(sourceId, schemaName, schemaMatch.table_name, schemaMatch.column_name);

  if (!clsRow) {
    return null;
  }

  return {
    classificationId: clsRow.id,
    sourceId: clsRow.connection_id,
    schemaName: clsRow.schema_name,
    tableName: clsRow.table_name,
    columnName: clsRow.column_name,
    currentClassification: clsRow.current_classification,
    reviewStatus: clsRow.review_status,
    isQuarantined: clsRow.is_quarantined === 1,
  };
}

export function findColumnEligibilityById(
  classificationId: number,
  dbOverride?: Database.Database
): DiscoveredColumnEligibilityRow | null {
  const db = dbOverride ?? getMetadataDatabase();
  const row = db
    .prepare<
      [number],
      {
        id: number;
        connection_id: string;
        schema_name: string;
        table_name: string;
        column_name: string;
        current_classification: ClassificationCategory;
        review_status: ClassificationReviewStatus;
        is_quarantined: number;
      }
    >(
      `SELECT id, connection_id, schema_name, table_name, column_name,
              current_classification, review_status, is_quarantined
       FROM column_classifications
       WHERE id = ?
       LIMIT 1`
    )
    .get(classificationId);

  if (!row) return null;

  return {
    classificationId: row.id,
    sourceId: row.connection_id,
    schemaName: row.schema_name,
    tableName: row.table_name,
    columnName: row.column_name,
    currentClassification: row.current_classification,
    reviewStatus: row.review_status,
    isQuarantined: row.is_quarantined === 1,
  };
}

export function createAccessRequestTransaction(
  params: {
    requesterUserId: number;
    sourceId: string;
    schemaName: string;
    tableName: string;
    columnName: string;
    columnClassificationId: number;
    requestedAccessLevel: RequestedAccessLevel;
    justification: string;
    supportingContext: string | null;
    requestedDurationMinutes: number;
    actor: AccessRequestActor;
  },
  dbOverride?: Database.Database
): AccessRequestRecord {
  const db = dbOverride ?? getMetadataDatabase();
  const tx = db.transaction((): number => {
    const nowIso = new Date().toISOString();
    const res = db
      .prepare<
        [number, string, string, string, string, number, string, string, string | null, number, string, string]
      >(
        `INSERT INTO access_requests (
          requester_user_id,
          resource_type,
          source_id,
          schema_name,
          table_name,
          column_name,
          column_classification_id,
          requested_access_level,
          justification,
          supporting_context,
          requested_duration_minutes,
          status,
          created_at,
          updated_at
        ) VALUES (?, 'COLUMN', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`
      )
      .run(
        params.requesterUserId,
        params.sourceId,
        params.schemaName,
        params.tableName,
        params.columnName,
        params.columnClassificationId,
        params.requestedAccessLevel,
        params.justification,
        params.supportingContext,
        params.requestedDurationMinutes,
        nowIso,
        nowIso
      );

    const reqId = Number(res.lastInsertRowid);

    recordCriticalAuditEvent(
      {
        actorUserId: params.actor.userId,
        eventType: 'AUDIT',
        action: 'ACCESS_REQUEST_CREATED',
        resourceType: 'ACCESS_REQUEST',
        resourceId: String(reqId),
        outcome: 'SUCCESS',
        requestId: params.actor.requestId ?? null,
        sourceIp: params.actor.sourceIp ?? null,
        metadata: {
          tableName: params.tableName,
          columnName: params.columnName,
          requestedAccessLevel: params.requestedAccessLevel,
          requestedDurationMinutes: params.requestedDurationMinutes,
        },
      },
      db
    );

    return reqId;
  }).immediate;

  const newId = tx();
  const row = db
    .prepare<[number], AccessRequestRow>('SELECT * FROM access_requests WHERE id = ? LIMIT 1')
    .get(newId);
  if (!row) {
    throw new Error('Failed to load newly created access request.');
  }
  return mapRequestRow(row);
}

/**
 * Transitions any elapsed ACTIVE temporary grants (expires_at <= nowIso) to EXPIRED
 * and records an ACCESS_REQUEST_EXPIRED audit event atomically.
 */
export function syncExpiredGrantsTransaction(
  nowIso = new Date().toISOString(),
  dbOverride?: Database.Database
): number {
  const db = dbOverride ?? getMetadataDatabase();

  const runSync = (): number => {
    const expiredGrants = db
      .prepare<[string], GrantRow>(
        `SELECT * FROM temporary_access_grants
         WHERE status = 'ACTIVE' AND expires_at <= ?`
      )
      .all(nowIso);

    if (expiredGrants.length === 0) {
      return 0;
    }

    const markGrantExpired = db.prepare<[number]>(
      `UPDATE temporary_access_grants SET status = 'EXPIRED' WHERE id = ?`
    );
    const markReqExpired = db.prepare<[string, number]>(
      `UPDATE access_requests SET status = 'EXPIRED', updated_at = ? WHERE id = ? AND status = 'APPROVED'`
    );

    for (const g of expiredGrants) {
      markGrantExpired.run(g.id);
      markReqExpired.run(nowIso, g.access_request_id);

      recordCriticalAuditEvent(
        {
          actorUserId: null,
          eventType: 'AUDIT',
          action: 'ACCESS_REQUEST_EXPIRED',
          resourceType: 'ACCESS_REQUEST',
          resourceId: String(g.access_request_id),
          outcome: 'SUCCESS',
          reasonCode: 'GRANT_TTL_ELAPSED',
          metadata: {
            grantId: g.id,
            targetUserId: g.user_id,
            expiresAt: g.expires_at,
          },
        },
        db
      );
    }

    return expiredGrants.length;
  };

  if (db.inTransaction) {
    return runSync();
  }
  return db.transaction(runSync).immediate();
}

export function findAccessRequestDetailById(
  id: number,
  dbOverride?: Database.Database
): AccessRequestDetail | null {
  const db = dbOverride ?? getMetadataDatabase();
  const reqRow = db
    .prepare<[number], AccessRequestRow>('SELECT * FROM access_requests WHERE id = ? LIMIT 1')
    .get(id);
  if (!reqRow) {
    return null;
  }

  const decRow = db
    .prepare<[number], DecisionRow>(
      'SELECT * FROM access_request_decisions WHERE access_request_id = ? LIMIT 1'
    )
    .get(id);

  const grantRow = db
    .prepare<[number], GrantRow>(
      'SELECT * FROM temporary_access_grants WHERE access_request_id = ? LIMIT 1'
    )
    .get(id);

  return {
    request: mapRequestRow(reqRow),
    decision: decRow ? mapDecisionRow(decRow) : null,
    grant: grantRow ? mapGrantRow(grantRow) : null,
  };
}

export function findAccessRequests(
  filter: {
    status?: AccessRequestStatus;
    requesterUserId?: number;
    limit?: number;
  },
  dbOverride?: Database.Database
): AccessRequestRecord[] {
  const db = dbOverride ?? getMetadataDatabase();
  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (filter.status) {
    clauses.push('status = ?');
    params.push(filter.status);
  }
  if (filter.requesterUserId !== undefined) {
    clauses.push('requester_user_id = ?');
    params.push(filter.requesterUserId);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(200, Math.max(1, filter.limit ?? 100));

  const rows = db
    .prepare<Array<string | number>, AccessRequestRow>(
      `SELECT * FROM access_requests ${whereSql} ORDER BY id DESC LIMIT ?`
    )
    .all(...params, limit);

  return rows.map(mapRequestRow);
}

export function approveAccessRequestAtomic(
  params: {
    accessRequestId: number;
    approver: AccessRequestActor;
    approvedAccessLevel: RequestedAccessLevel;
    approvalReason: string;
    approvedScope: Record<string, unknown>;
    startsAt: string;
    expiresAt: string;
    checkEligibilityBeforeCommit: (req: AccessRequestRecord, db: Database.Database) => void;
  },
  dbOverride?: Database.Database
): AccessRequestDetail {
  const db = dbOverride ?? getMetadataDatabase();

  const tx = db.transaction(() => {
    const nowIso = params.startsAt;
    syncExpiredGrantsTransaction(nowIso, db);

    const reqRow = db
      .prepare<[number], AccessRequestRow>('SELECT * FROM access_requests WHERE id = ? LIMIT 1')
      .get(params.accessRequestId);

    if (!reqRow) {
      return { kind: 'NOT_FOUND' as const };
    }

    const req = mapRequestRow(reqRow);
    params.checkEligibilityBeforeCommit(req, db);

    const updRes = db
      .prepare<[string, number]>(
        `UPDATE access_requests
         SET status = 'APPROVED', updated_at = ?
         WHERE id = ? AND status = 'PENDING'`
      )
      .run(nowIso, req.id);

    if (updRes.changes !== 1) {
      return { kind: 'ALREADY_DECIDED' as const, status: req.status };
    }

    db.prepare<[number, number, string, string, string]>(
      `INSERT INTO access_request_decisions (
        access_request_id,
        approver_user_id,
        decision,
        approval_reason,
        approved_scope_json,
        decided_at
      ) VALUES (?, ?, 'APPROVED', ?, ?, ?)`
    ).run(
      req.id,
      params.approver.userId,
      params.approvalReason,
      JSON.stringify(params.approvedScope),
      nowIso
    );

    const grantRes = db
      .prepare<[number, number, number, string, string, number, string, string, string]>(
        `INSERT INTO temporary_access_grants (
          access_request_id,
          user_id,
          column_classification_id,
          resource_scope_json,
          access_level,
          granted_by,
          starts_at,
          expires_at,
          status,
          created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`
      )
      .run(
        req.id,
        req.requesterUserId,
        req.columnClassificationId,
        JSON.stringify(params.approvedScope),
        params.approvedAccessLevel,
        params.approver.userId,
        params.startsAt,
        params.expiresAt,
        nowIso
      );

    const grantId = Number(grantRes.lastInsertRowid);

    recordCriticalAuditEvent(
      {
        actorUserId: params.approver.userId,
        eventType: 'AUDIT',
        action: 'ACCESS_REQUEST_APPROVED',
        resourceType: 'ACCESS_REQUEST',
        resourceId: String(req.id),
        outcome: 'SUCCESS',
        requestId: params.approver.requestId ?? null,
        sourceIp: params.approver.sourceIp ?? null,
        metadata: {
          grantId,
          requesterUserId: req.requesterUserId,
          tableName: req.tableName,
          columnName: req.columnName,
          approvedAccessLevel: params.approvedAccessLevel,
          expiresAt: params.expiresAt,
        },
      },
      db
    );

    return { kind: 'OK' as const };
  }).immediate;

  const outcome = tx();
  if (outcome.kind === 'NOT_FOUND') {
    throw new Error('ACCESS_REQUEST_NOT_FOUND');
  }
  if (outcome.kind === 'ALREADY_DECIDED') {
    throw new Error(`ACCESS_REQUEST_ALREADY_DECIDED:${outcome.status}`);
  }

  const detail = findAccessRequestDetailById(params.accessRequestId, db);
  if (!detail) {
    throw new Error('Failed to load approved access request.');
  }
  return detail;
}

export function rejectAccessRequestAtomic(
  params: {
    accessRequestId: number;
    approver: AccessRequestActor;
    reason: string;
    checkPreconditions: (req: AccessRequestRecord, db: Database.Database) => void;
  },
  dbOverride?: Database.Database
): AccessRequestDetail {
  const db = dbOverride ?? getMetadataDatabase();

  const tx = db.transaction(() => {
    const nowIso = new Date().toISOString();
    syncExpiredGrantsTransaction(nowIso, db);

    const reqRow = db
      .prepare<[number], AccessRequestRow>('SELECT * FROM access_requests WHERE id = ? LIMIT 1')
      .get(params.accessRequestId);
    if (!reqRow) {
      return { kind: 'NOT_FOUND' as const };
    }

    const req = mapRequestRow(reqRow);
    params.checkPreconditions(req, db);

    const updRes = db
      .prepare<[string, number]>(
        `UPDATE access_requests
         SET status = 'REJECTED', updated_at = ?
         WHERE id = ? AND status = 'PENDING'`
      )
      .run(nowIso, req.id);

    if (updRes.changes !== 1) {
      return { kind: 'ALREADY_DECIDED' as const, status: req.status };
    }

    db.prepare<[number, number, string, string]>(
      `INSERT INTO access_request_decisions (
        access_request_id,
        approver_user_id,
        decision,
        approval_reason,
        approved_scope_json,
        decided_at
      ) VALUES (?, ?, 'REJECTED', ?, '{}', ?)`
    ).run(req.id, params.approver.userId, params.reason, nowIso);

    recordCriticalAuditEvent(
      {
        actorUserId: params.approver.userId,
        eventType: 'AUDIT',
        action: 'ACCESS_REQUEST_REJECTED',
        resourceType: 'ACCESS_REQUEST',
        resourceId: String(req.id),
        outcome: 'REJECTED',
        reasonCode: 'APPROVER_REJECTED',
        requestId: params.approver.requestId ?? null,
        sourceIp: params.approver.sourceIp ?? null,
        metadata: {
          requesterUserId: req.requesterUserId,
          tableName: req.tableName,
          columnName: req.columnName,
        },
      },
      db
    );

    return { kind: 'OK' as const };
  }).immediate;

  const outcome = tx();
  if (outcome.kind === 'NOT_FOUND') {
    throw new Error('ACCESS_REQUEST_NOT_FOUND');
  }
  if (outcome.kind === 'ALREADY_DECIDED') {
    throw new Error(`ACCESS_REQUEST_ALREADY_DECIDED:${outcome.status}`);
  }

  const detail = findAccessRequestDetailById(params.accessRequestId, db);
  if (!detail) {
    throw new Error('Failed to load rejected access request.');
  }
  return detail;
}

export function revokeAccessRequestAtomic(
  params: {
    accessRequestId: number;
    actor: AccessRequestActor;
    reason: string;
  },
  dbOverride?: Database.Database
): AccessRequestDetail {
  const db = dbOverride ?? getMetadataDatabase();

  const tx = db.transaction(() => {
    const nowIso = new Date().toISOString();
    syncExpiredGrantsTransaction(nowIso, db);

    const reqRow = db
      .prepare<[number], AccessRequestRow>('SELECT * FROM access_requests WHERE id = ? LIMIT 1')
      .get(params.accessRequestId);
    if (!reqRow) {
      return { kind: 'NOT_FOUND' as const };
    }

    if (reqRow.status !== 'APPROVED') {
      return { kind: 'INVALID_STATUS' as const, status: reqRow.status };
    }

    const grantUpd = db
      .prepare<[string, number, string, number]>(
        `UPDATE temporary_access_grants
         SET status = 'REVOKED',
             revoked_at = ?,
             revoked_by = ?,
             revocation_reason = ?
         WHERE access_request_id = ? AND status = 'ACTIVE'`
      )
      .run(nowIso, params.actor.userId, params.reason, params.accessRequestId);

    if (grantUpd.changes !== 1) {
      return { kind: 'NO_ACTIVE_GRANT' as const };
    }

    db.prepare<[string, number]>(
      `UPDATE access_requests SET status = 'REVOKED', updated_at = ? WHERE id = ?`
    ).run(nowIso, params.accessRequestId);

    recordCriticalAuditEvent(
      {
        actorUserId: params.actor.userId,
        eventType: 'AUDIT',
        action: 'ACCESS_REQUEST_REVOKED',
        resourceType: 'ACCESS_REQUEST',
        resourceId: String(params.accessRequestId),
        outcome: 'SUCCESS',
        requestId: params.actor.requestId ?? null,
        sourceIp: params.actor.sourceIp ?? null,
        metadata: {
          requesterUserId: reqRow.requester_user_id,
          tableName: reqRow.table_name,
          columnName: reqRow.column_name,
        },
      },
      db
    );

    return { kind: 'OK' as const };
  }).immediate;

  const outcome = tx();
  if (outcome.kind === 'NOT_FOUND') {
    throw new Error('ACCESS_REQUEST_NOT_FOUND');
  }
  if (outcome.kind === 'INVALID_STATUS') {
    throw new Error(`ACCESS_REQUEST_CANNOT_REVOKE:${outcome.status}`);
  }
  if (outcome.kind === 'NO_ACTIVE_GRANT') {
    throw new Error('ACCESS_REQUEST_NO_ACTIVE_GRANT');
  }

  const detail = findAccessRequestDetailById(params.accessRequestId, db);
  if (!detail) {
    throw new Error('Failed to load revoked access request.');
  }
  return detail;
}

/**
 * Returns a currently valid, non-revoked, unexpired ACTIVE temporary grant
 * using exact current timestamp comparison (never relies solely on timers).
 */
export function findActiveTemporaryGrantForUserColumn(
  userId: number,
  columnClassificationId: number,
  nowIso = new Date().toISOString(),
  dbOverride?: Database.Database
): TemporaryAccessGrantRecord | null {
  const db = dbOverride ?? getMetadataDatabase();
  const row = db
    .prepare<[number, number, string, string], GrantRow>(
      `SELECT g.*
       FROM temporary_access_grants g
       INNER JOIN access_requests ar ON ar.id = g.access_request_id
       WHERE g.user_id = ?
         AND g.column_classification_id = ?
         AND g.status = 'ACTIVE'
         AND ar.status = 'APPROVED'
         AND g.revoked_at IS NULL
         AND g.starts_at <= ?
         AND g.expires_at > ?
       LIMIT 1`
    )
    .get(userId, columnClassificationId, nowIso, nowIso);

  return row ? mapGrantRow(row) : null;
}
