import { getMetadataDatabase } from '../../config/database';
import { recordCriticalAuditEvent } from '../audit/audit.service';
import { disablePermissivePoliciesOnDrift } from '../policies/policy.repository';
import {
  CandidatePiiType,
  ConfidenceLevel,
  DetectionMethod,
  EvidenceSummary,
} from '../pii-detection/pii-detection.types';
import {
  CLASSIFICATION_CATALOG,
  ClassificationCategory,
  ClassificationFilter,
  ClassificationHistoryRecord,
  ClassificationReviewStatus,
  ClassificationRuleRecord,
  ClassificationRunSummary,
  ClassificationWithEvidence,
  ColumnClassificationRecord,
} from './classification.types';

interface ClassificationRuleRow {
  id: number;
  pii_type: CandidatePiiType;
  classification: ClassificationCategory;
  minimum_confidence: number;
  requires_review: number;
  enabled: number;
}

interface ColumnClassificationRow {
  id: number;
  connection_id: string;
  schema_name: string;
  table_name: string;
  column_name: string;
  declared_type: string;
  pii_detection_result_id: number | null;
  pii_type: CandidatePiiType | null;
  confidence_score: number;
  confidence_level: ConfidenceLevel;
  suggested_classification: ClassificationCategory;
  current_classification: ClassificationCategory;
  review_status: ClassificationReviewStatus;
  is_quarantined: number;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_reason: string | null;
  created_at: string;
  updated_at: string;
}

interface ClassificationHistoryRow {
  id: number;
  classification_id: number;
  previous_classification: ClassificationCategory | null;
  new_classification: ClassificationCategory;
  action: string;
  actor: string;
  reason: string;
  created_at: string;
}

interface ClassificationRunRow {
  id: number;
  connection_id?: string;
  schema_name?: string;
  schema_scan_id: number;
  detection_run_id: number;
  status: 'COMPLETED' | 'FAILED';
  total_columns: number;
  classified_count: number;
  quarantined_count: number;
  pending_review_count: number;
  new_columns_quarantined: number;
  drifted_columns_quarantined: number;
  started_at: string;
  completed_at: string;
}

interface DetectionResultJoinRow {
  id: number;
  sample_count: number;
  regex_match_count: number;
  validated_match_count: number;
  match_ratio: number;
  detection_methods: string;
  evidence_summary: string;
}

function mapClassificationRow(row: ColumnClassificationRow): ColumnClassificationRecord {
  return {
    id: row.id,
    connectionId: row.connection_id,
    schemaName: row.schema_name,
    tableName: row.table_name,
    columnName: row.column_name,
    declaredType: row.declared_type,
    piiDetectionResultId: row.pii_detection_result_id,
    piiType: row.pii_type,
    confidenceScore: row.confidence_score,
    confidenceLevel: row.confidence_level,
    suggestedClassification: row.suggested_classification,
    currentClassification: row.current_classification,
    reviewStatus: row.review_status,
    isQuarantined: row.is_quarantined === 1,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    reviewReason: row.review_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapHistoryRow(row: ClassificationHistoryRow): ClassificationHistoryRecord {
  return {
    id: row.id,
    classificationId: row.classification_id,
    previousClassification: row.previous_classification,
    newClassification: row.new_classification,
    action: row.action,
    actor: row.actor,
    reason: row.reason,
    createdAt: row.created_at,
  };
}

export function loadClassificationRules(): Map<CandidatePiiType, ClassificationRuleRecord> {
  const metadataDb = getMetadataDatabase();
  const rows = metadataDb
    .prepare<[], ClassificationRuleRow>('SELECT * FROM classification_rules')
    .all();

  const map = new Map<CandidatePiiType, ClassificationRuleRecord>();
  for (const r of rows) {
    map.set(r.pii_type, {
      id: r.id,
      piiType: r.pii_type,
      classification: r.classification,
      minimumConfidence: r.minimum_confidence,
      requiresReview: r.requires_review === 1,
      enabled: r.enabled === 1,
    });
  }
  return map;
}

export function loadExistingClassificationsMap(
  connectionId: string,
  schemaName: string
): Map<string, ColumnClassificationRecord> {
  const metadataDb = getMetadataDatabase();
  const rows = metadataDb
    .prepare<[string, string], ColumnClassificationRow>(
      `SELECT * FROM column_classifications
       WHERE connection_id = ? AND schema_name = ?`
    )
    .all(connectionId, schemaName);

  const map = new Map<string, ColumnClassificationRecord>();
  for (const row of rows) {
    const key = `${row.table_name.toLowerCase()}::${row.column_name.toLowerCase()}`;
    map.set(key, mapClassificationRow(row));
  }
  return map;
}

export function getClassificationDistribution(
  connectionId = 'saffron_bank',
  schemaName = 'main'
): Record<ClassificationCategory, number> {
  const metadataDb = getMetadataDatabase();
  const rows = metadataDb
    .prepare<[string, string], { current_classification: ClassificationCategory; cnt: number }>(
      `SELECT current_classification, COUNT(*) AS cnt
       FROM column_classifications
       WHERE connection_id = ? AND schema_name = ?
       GROUP BY current_classification`
    )
    .all(connectionId, schemaName);

  const dist: Record<ClassificationCategory, number> = {
    PII_HIGH: 0,
    FINANCIAL_CONFIDENTIAL: 0,
    PUBLIC: 0,
    QUARANTINED: 0,
  };

  for (const row of rows) {
    dist[row.current_classification] = row.cnt;
  }

  return dist;
}

export interface UpsertColumnClassificationInput {
  connectionId: string;
  schemaName: string;
  tableName: string;
  columnName: string;
  declaredType: string;
  piiDetectionResultId: number | null;
  piiType: CandidatePiiType | null;
  confidenceScore: number;
  confidenceLevel: ConfidenceLevel;
  suggestedClassification: ClassificationCategory;
  currentClassification: ClassificationCategory;
  reviewStatus: ClassificationReviewStatus;
  isQuarantined: boolean;
  reviewedBy: string | null;
  reviewReason: string;
  historyAction: string;
  existingRecord: ColumnClassificationRecord | null;
  isDrifted: boolean;
  preserveAdminDecision: boolean;
}

export function saveClassificationRunBatch(params: {
  connectionId?: string;
  schemaName?: string;
  schemaScanId: number;
  detectionRunId: number;
  startedAt: string;
  completedAt: string;
  items: readonly UpsertColumnClassificationInput[];
}): ClassificationRunSummary {
  const metadataDb = getMetadataDatabase();

  const tx = metadataDb.transaction((): number => {
    const insertClassification = metadataDb.prepare<
      [
        string,
        string,
        string,
        string,
        string,
        number | null,
        string | null,
        number,
        string,
        string,
        string,
        string,
        number,
        string | null,
        string | null,
        string,
      ]
    >(
      `INSERT INTO column_classifications (
        connection_id,
        schema_name,
        table_name,
        column_name,
        declared_type,
        pii_detection_result_id,
        pii_type,
        confidence_score,
        confidence_level,
        suggested_classification,
        current_classification,
        review_status,
        is_quarantined,
        reviewed_by,
        reviewed_at,
        review_reason
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const updateClassification = metadataDb.prepare<
      [
        string,
        number | null,
        string | null,
        number,
        string,
        string,
        string,
        string,
        number,
        string | null,
        string | null,
        string,
        number,
      ]
    >(
      `UPDATE column_classifications
       SET declared_type = ?,
           pii_detection_result_id = ?,
           pii_type = ?,
           confidence_score = ?,
           confidence_level = ?,
           suggested_classification = ?,
           current_classification = ?,
           review_status = ?,
           is_quarantined = ?,
           reviewed_by = ?,
           reviewed_at = ?,
           review_reason = ?,
           updated_at = datetime('now')
       WHERE id = ?`
    );

    const updateEvidenceOnly = metadataDb.prepare<[number | null, string | null, number, string, number]>(
      `UPDATE column_classifications
       SET pii_detection_result_id = ?,
           pii_type = ?,
           confidence_score = ?,
           confidence_level = ?,
           updated_at = datetime('now')
       WHERE id = ?`
    );

    const insertHistory = metadataDb.prepare<
      [number, string | null, string, string, string, string]
    >(
      `INSERT INTO classification_history (
        classification_id,
        previous_classification,
        new_classification,
        action,
        actor,
        reason
      ) VALUES (?, ?, ?, ?, ?, ?)`
    );

    let newColumnsQuarantined = 0;
    let driftedColumnsQuarantined = 0;
    let classifiedCount = 0;
    let quarantinedCount = 0;
    let pendingReviewCount = 0;

    for (const item of params.items) {
      if (!item.existingRecord) {
        const reviewedAt = item.reviewedBy ? params.completedAt : null;
        const res = insertClassification.run(
          item.connectionId,
          item.schemaName,
          item.tableName,
          item.columnName,
          item.declaredType,
          item.piiDetectionResultId,
          item.piiType,
          item.confidenceScore,
          item.confidenceLevel,
          item.suggestedClassification,
          item.currentClassification,
          item.reviewStatus,
          item.isQuarantined ? 1 : 0,
          item.reviewedBy,
          reviewedAt,
          item.reviewReason
        );
        const clsId = Number(res.lastInsertRowid);
        insertHistory.run(
          clsId,
          null,
          item.currentClassification,
          item.historyAction,
          item.reviewedBy ?? 'SYSTEM_CLASSIFIER',
          item.reviewReason
        );

        if (item.isQuarantined) {
          newColumnsQuarantined += 1;
          quarantinedCount += 1;
        } else {
          classifiedCount += 1;
        }
        if (item.reviewStatus === 'PENDING_REVIEW') {
          pendingReviewCount += 1;
        }
        continue;
      }

      const existing = item.existingRecord;

      if (item.isDrifted) {
        updateClassification.run(
          item.declaredType,
          item.piiDetectionResultId,
          item.piiType,
          item.confidenceScore,
          item.confidenceLevel,
          item.suggestedClassification,
          'QUARANTINED',
          'PENDING_REVIEW',
          1,
          null,
          null,
          item.reviewReason,
          existing.id
        );
        insertHistory.run(
          existing.id,
          existing.currentClassification,
          'QUARANTINED',
          'SCHEMA_DRIFT_QUARANTINE',
          'SYSTEM_CLASSIFIER',
          item.reviewReason
        );
        disablePermissivePoliciesOnDrift(existing.id, item.reviewReason);
        driftedColumnsQuarantined += 1;
        quarantinedCount += 1;
        pendingReviewCount += 1;
        continue;
      }

      if (item.preserveAdminDecision) {
        updateEvidenceOnly.run(
          item.piiDetectionResultId,
          item.piiType,
          item.confidenceScore,
          item.confidenceLevel,
          existing.id
        );
        if (existing.isQuarantined) {
          quarantinedCount += 1;
        } else {
          classifiedCount += 1;
        }
        if (existing.reviewStatus === 'PENDING_REVIEW') {
          pendingReviewCount += 1;
        }
        continue;
      }

      const reviewedAt = item.reviewedBy ? params.completedAt : null;
      updateClassification.run(
        item.declaredType,
        item.piiDetectionResultId,
        item.piiType,
        item.confidenceScore,
        item.confidenceLevel,
        item.suggestedClassification,
        item.currentClassification,
        item.reviewStatus,
        item.isQuarantined ? 1 : 0,
        item.reviewedBy,
        reviewedAt,
        item.reviewReason,
        existing.id
      );

      if (existing.currentClassification !== item.currentClassification) {
        insertHistory.run(
          existing.id,
          existing.currentClassification,
          item.currentClassification,
          item.historyAction,
          item.reviewedBy ?? 'SYSTEM_CLASSIFIER',
          item.reviewReason
        );
      }

      if (item.isQuarantined) {
        quarantinedCount += 1;
      } else {
        classifiedCount += 1;
      }
      if (item.reviewStatus === 'PENDING_REVIEW') {
        pendingReviewCount += 1;
      }
    }

    const connId = params.connectionId ?? 'saffron_bank';
    const schName = params.schemaName ?? 'main';

    const runInsert = metadataDb
      .prepare<
        [string, string, number, number, string, number, number, number, number, number, number, string, string]
      >(
        `INSERT INTO classification_runs (
          connection_id,
          schema_name,
          schema_scan_id,
          detection_run_id,
          status,
          total_columns,
          classified_count,
          quarantined_count,
          pending_review_count,
          new_columns_quarantined,
          drifted_columns_quarantined,
          started_at,
          completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        connId,
        schName,
        params.schemaScanId,
        params.detectionRunId,
        'COMPLETED',
        params.items.length,
        classifiedCount,
        quarantinedCount,
        pendingReviewCount,
        newColumnsQuarantined,
        driftedColumnsQuarantined,
        params.startedAt,
        params.completedAt
      );

    return Number(runInsert.lastInsertRowid);
  });

  const runId = tx();
  const saved = findClassificationRunById(runId);
  if (!saved) {
    throw new Error('Failed to load persisted classification run.');
  }
  return saved;
}

export function findClassificationRunById(runId: number): ClassificationRunSummary | null {
  const metadataDb = getMetadataDatabase();
  const row = metadataDb
    .prepare<[number], ClassificationRunRow>('SELECT * FROM classification_runs WHERE id = ? LIMIT 1')
    .get(runId);

  if (!row) {
    return null;
  }

  const connectionId = row.connection_id ?? 'saffron_bank';
  const schemaName = row.schema_name ?? 'main';

  return {
    id: row.id,
    connectionId,
    schemaName,
    schemaScanId: row.schema_scan_id,
    detectionRunId: row.detection_run_id,
    status: row.status,
    totalColumns: row.total_columns,
    classifiedCount: row.classified_count,
    quarantinedCount: row.quarantined_count,
    pendingReviewCount: row.pending_review_count,
    newColumnsQuarantined: row.new_columns_quarantined,
    driftedColumnsQuarantined: row.drifted_columns_quarantined,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    distribution: getClassificationDistribution(connectionId, schemaName),
  };
}

export function findLatestClassificationRun(connectionId?: string): ClassificationRunSummary | null {
  const metadataDb = getMetadataDatabase();
  const normalizedConn = connectionId?.trim();
  const row = normalizedConn
    ? metadataDb
        .prepare<[string], ClassificationRunRow>(
          `SELECT * FROM classification_runs
           WHERE status = 'COMPLETED' AND connection_id = ? COLLATE NOCASE
           ORDER BY id DESC LIMIT 1`
        )
        .get(normalizedConn)
    : metadataDb
        .prepare<[], ClassificationRunRow>(
          `SELECT * FROM classification_runs WHERE status = 'COMPLETED' ORDER BY id DESC LIMIT 1`
        )
        .get();

  if (!row) {
    return null;
  }

  const connId = row.connection_id ?? 'saffron_bank';
  const schName = row.schema_name ?? 'main';

  return {
    id: row.id,
    connectionId: connId,
    schemaName: schName,
    schemaScanId: row.schema_scan_id,
    detectionRunId: row.detection_run_id,
    status: row.status,
    totalColumns: row.total_columns,
    classifiedCount: row.classified_count,
    quarantinedCount: row.quarantined_count,
    pendingReviewCount: row.pending_review_count,
    newColumnsQuarantined: row.new_columns_quarantined,
    driftedColumnsQuarantined: row.drifted_columns_quarantined,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    distribution: getClassificationDistribution(connId, schName),
  };
}

export function findColumnClassifications(
  filter: ClassificationFilter
): ColumnClassificationRecord[] {
  const metadataDb = getMetadataDatabase();
  const clauses: string[] = [];
  const params: string[] = [];

  if (filter.connectionId) {
    clauses.push('connection_id = ? COLLATE NOCASE');
    params.push(filter.connectionId);
  }
  if (filter.schemaName) {
    clauses.push('schema_name = ? COLLATE NOCASE');
    params.push(filter.schemaName);
  }
  if (filter.classification) {
    clauses.push('current_classification = ?');
    params.push(filter.classification);
  }
  if (filter.piiType) {
    clauses.push('pii_type = ?');
    params.push(filter.piiType);
  }
  if (filter.confidenceLevel) {
    clauses.push('confidence_level = ?');
    params.push(filter.confidenceLevel);
  }
  if (filter.reviewStatus) {
    clauses.push('review_status = ?');
    params.push(filter.reviewStatus);
  }
  if (filter.tableName) {
    clauses.push('LOWER(table_name) = LOWER(?)');
    params.push(filter.tableName);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = metadataDb
    .prepare<string[], ColumnClassificationRow>(
      `SELECT * FROM column_classifications ${whereSql} ORDER BY table_name ASC, column_name ASC`
    )
    .all(...params);

  return rows.map(mapClassificationRow);
}

export function findQuarantinedClassifications(connectionId?: string): ColumnClassificationRecord[] {
  const metadataDb = getMetadataDatabase();
  const normalizedConn = connectionId?.trim();
  const rows = normalizedConn
    ? metadataDb
        .prepare<[string], ColumnClassificationRow>(
          `SELECT * FROM column_classifications
           WHERE connection_id = ? COLLATE NOCASE
             AND (is_quarantined = 1 OR current_classification = 'QUARANTINED')
           ORDER BY table_name ASC, column_name ASC`
        )
        .all(normalizedConn)
    : metadataDb
        .prepare<[], ColumnClassificationRow>(
          `SELECT * FROM column_classifications
           WHERE is_quarantined = 1 OR current_classification = 'QUARANTINED'
           ORDER BY table_name ASC, column_name ASC`
        )
        .all();
  return rows.map(mapClassificationRow);
}

export function findPendingReviewClassifications(connectionId?: string): ColumnClassificationRecord[] {
  const metadataDb = getMetadataDatabase();
  const normalizedConn = connectionId?.trim();
  const rows = normalizedConn
    ? metadataDb
        .prepare<[string], ColumnClassificationRow>(
          `SELECT * FROM column_classifications
           WHERE connection_id = ? COLLATE NOCASE
             AND review_status = 'PENDING_REVIEW'
           ORDER BY confidence_score DESC, table_name ASC, column_name ASC`
        )
        .all(normalizedConn)
    : metadataDb
        .prepare<[], ColumnClassificationRow>(
          `SELECT * FROM column_classifications
           WHERE review_status = 'PENDING_REVIEW'
           ORDER BY confidence_score DESC, table_name ASC, column_name ASC`
        )
        .all();
  return rows.map(mapClassificationRow);
}

export function findClassificationDetailById(id: number): ClassificationWithEvidence | null {
  const metadataDb = getMetadataDatabase();
  const row = metadataDb
    .prepare<[number], ColumnClassificationRow>(
      'SELECT * FROM column_classifications WHERE id = ? LIMIT 1'
    )
    .get(id);

  if (!row) {
    return null;
  }

  const classification = mapClassificationRow(row);
  let detectionEvidence: ClassificationWithEvidence['detectionEvidence'] = null;

  if (row.pii_detection_result_id !== null) {
    const detRow = metadataDb
      .prepare<[number], DetectionResultJoinRow>(
        `SELECT id, sample_count, regex_match_count, validated_match_count, match_ratio, detection_methods, evidence_summary
         FROM pii_detection_results
         WHERE id = ?
         LIMIT 1`
      )
      .get(row.pii_detection_result_id);

    if (detRow) {
      let detectionMethods: DetectionMethod[] = [];
      let evidenceSummary: EvidenceSummary = {
        columnNameSignal: false,
        nameSignalStrength: 'NONE',
        compatibleDeclaredType: false,
        relevantSchemaContext: false,
        sampleCount: detRow.sample_count,
        regexMatchCount: detRow.regex_match_count,
        validatedMatchCount: detRow.validated_match_count,
        regexMatchRatio: 0,
        validatorSuccessRatio: detRow.match_ratio,
        samplingStrategy: 'BOUNDED_DISTINCT_SUBQUERY',
        coverageNote: 'Evidence summary unavailable.',
        limitations: null,
      };
      try {
        detectionMethods = JSON.parse(detRow.detection_methods) as DetectionMethod[];
      } catch {
        detectionMethods = [];
      }
      try {
        evidenceSummary = JSON.parse(detRow.evidence_summary) as EvidenceSummary;
      } catch {
        // Keep fallback
      }

      detectionEvidence = {
        detectionResultId: detRow.id,
        sampleCount: detRow.sample_count,
        regexMatchCount: detRow.regex_match_count,
        validatedMatchCount: detRow.validated_match_count,
        matchRatio: detRow.match_ratio,
        detectionMethods,
        evidenceSummary,
      };
    }
  }

  return {
    classification,
    categoryMetadata: CLASSIFICATION_CATALOG[classification.currentClassification],
    detectionEvidence,
  };
}

export function applyAdminReviewUpdate(params: {
  id: number;
  previousClassification: ClassificationCategory;
  newClassification: ClassificationCategory;
  reviewStatus: ClassificationReviewStatus;
  isQuarantined: boolean;
  action: string;
  actor: string;
  actorUserId?: number | null;
  reason: string;
}): ColumnClassificationRecord {
  const metadataDb = getMetadataDatabase();

  const tx = metadataDb.transaction(() => {
    metadataDb
      .prepare<[string, string, number, string, string, number]>(
        `UPDATE column_classifications
         SET current_classification = ?,
             review_status = ?,
             is_quarantined = ?,
             reviewed_by = ?,
             reviewed_at = datetime('now'),
             review_reason = ?,
             updated_at = datetime('now')
         WHERE id = ?`
      )
      .run(
        params.newClassification,
        params.reviewStatus,
        params.isQuarantined ? 1 : 0,
        params.actor,
        params.reason,
        params.id
      );

    metadataDb
      .prepare<[number, string, string, string, string, string]>(
        `INSERT INTO classification_history (
          classification_id,
          previous_classification,
          new_classification,
          action,
          actor,
          reason
        ) VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.id,
        params.previousClassification,
        params.newClassification,
        params.action,
        params.actor,
        params.reason
      );

    recordCriticalAuditEvent({
      actorUserId: params.actorUserId ?? null,
      eventType: 'CLASSIFICATION',
      action: params.action,
      resourceType: 'COLUMN_CLASSIFICATION',
      resourceId: String(params.id),
      outcome: 'SUCCESS',
      metadata: {
        previousClassification: params.previousClassification,
        newClassification: params.newClassification,
        reviewStatus: params.reviewStatus,
        isQuarantined: params.isQuarantined,
      },
    });
  });

  tx();

  const updated = metadataDb
    .prepare<[number], ColumnClassificationRow>(
      'SELECT * FROM column_classifications WHERE id = ? LIMIT 1'
    )
    .get(params.id);

  if (!updated) {
    throw new Error('Failed to retrieve updated classification record.');
  }
  return mapClassificationRow(updated);
}

export function findClassificationHistoryById(classificationId: number): ClassificationHistoryRecord[] {
  const metadataDb = getMetadataDatabase();
  const rows = metadataDb
    .prepare<[number], ClassificationHistoryRow>(
      `SELECT * FROM classification_history
       WHERE classification_id = ?
       ORDER BY id DESC`
    )
    .all(classificationId);
  return rows.map(mapHistoryRow);
}
