import { resolveOptionalAllowlistedConnectionId } from '../database-adapters/database-adapter.registry';
import { DatabaseAdapterError } from '../database-adapters/database-adapter.types';
import {
  InvalidInputError,
  ResourceNotFoundError,
  ScanConflictError,
} from '../../services/schema-scanner.service';
import {
  findDetectionResults,
  findDetectionRunById,
  findLatestCompletedDetectionRun,
  loadSchemaContextForDetection,
} from '../pii-detection/pii-detection.repository';
import { PiiDetectionResultRecord } from '../pii-detection/pii-detection.types';
import { AuthenticatedPrincipal } from '../auth/auth.types';
import { ForbiddenError, UnauthorizedError } from '../auth/auth.service';
import { AuthenticatedAdminAuthorizer } from './classification-authorizer';
import { evaluateColumnClassification } from './classification-rule.engine';
import {
  applyAdminReviewUpdate,
  findClassificationDetailById,
  findClassificationHistoryById,
  findColumnClassifications,
  findLatestClassificationRun,
  findPendingReviewClassifications,
  findQuarantinedClassifications,
  loadClassificationRules,
  loadExistingClassificationsMap,
  saveClassificationRunBatch,
  UpsertColumnClassificationInput,
} from './classification.repository';
import {
  ClassificationCategory,
  ClassificationFilter,
  ClassificationHistoryRecord,
  ClassificationReviewAuthorizer,
  ClassificationRunSummary,
  ClassificationWithEvidence,
  ColumnClassificationRecord,
  ReviewAction,
} from './classification.types';

const DEFAULT_CONNECTION_ID = 'saffron_bank';
const DEFAULT_SCHEMA_NAME = 'main';

let isClassificationRunning = false;

export interface RunClassificationOptions {
  connectionId?: string;
  schemaScanId?: number;
  detectionRunId?: number;
}

export interface ReviewClassificationInput {
  action: ReviewAction;
  classification?: ClassificationCategory;
  reason: string;
  principal: AuthenticatedPrincipal | undefined;
}

export function planColumnClassificationUpsert(params: {
  connectionId?: string;
  schemaName?: string;
  column: {
    tableName: string;
    objectType: 'table' | 'view';
    columnName: string;
    declaredType: string;
    isNotNull: boolean;
    primaryKeyPosition: number;
    isForeignKey: boolean;
    referencedTable: string | null;
  };
  detection: PiiDetectionResultRecord | null;
  existingRecord: ColumnClassificationRecord | null;
  rulesByPiiType: ReadonlyMap<
    import('../pii-detection/pii-detection.types').CandidatePiiType,
    import('./classification.types').ClassificationRuleRecord
  >;
}): UpsertColumnClassificationInput {
  const { column: col, detection, existingRecord, rulesByPiiType } = params;
  const connId = params.connectionId ?? DEFAULT_CONNECTION_ID;
  const schName = params.schemaName ?? DEFAULT_SCHEMA_NAME;

  const isDrifted =
    existingRecord !== null &&
    existingRecord.declaredType !== '' &&
    existingRecord.declaredType !== col.declaredType;

  if (isDrifted && existingRecord) {
    return {
      connectionId: connId,
      schemaName: schName,
      tableName: col.tableName,
      columnName: col.columnName,
      declaredType: col.declaredType,
      piiDetectionResultId: detection?.id ?? null,
      piiType: detection?.candidatePiiType ?? existingRecord.piiType,
      confidenceScore: detection?.confidenceScore ?? 0,
      confidenceLevel: detection?.confidenceLevel ?? 'LOW',
      suggestedClassification: 'QUARANTINED',
      currentClassification: 'QUARANTINED',
      reviewStatus: 'PENDING_REVIEW',
      isQuarantined: true,
      reviewedBy: null,
      reviewReason: `Schema drift detected (type changed from "${existingRecord.declaredType}" to "${col.declaredType}"); quarantined pending Admin review.`,
      historyAction: 'SCHEMA_DRIFT_QUARANTINE',
      existingRecord,
      isDrifted: true,
      preserveAdminDecision: false,
    };
  }

  const preserveAdminDecision =
    existingRecord !== null &&
    existingRecord.reviewedBy !== null &&
    existingRecord.reviewedBy !== 'AUTO_RULE_ENGINE' &&
    (existingRecord.reviewStatus === 'APPROVED' ||
      existingRecord.reviewStatus === 'CHANGED' ||
      existingRecord.reviewStatus === 'REJECTED');

  const decision = evaluateColumnClassification({
    column: col,
    detection:
      detection && detection.id !== undefined
        ? {
            detectionResultId: detection.id,
            piiType: detection.candidatePiiType,
            confidenceScore: detection.confidenceScore,
            confidenceLevel: detection.confidenceLevel,
          }
        : null,
    rulesByPiiType,
  });

  return {
    connectionId: connId,
    schemaName: schName,
    tableName: col.tableName,
    columnName: col.columnName,
    declaredType: col.declaredType,
    piiDetectionResultId: detection?.id ?? null,
    piiType: detection?.candidatePiiType ?? null,
    confidenceScore: detection?.confidenceScore ?? 0,
    confidenceLevel: detection?.confidenceLevel ?? 'LOW',
    suggestedClassification: decision.suggestedClassification,
    currentClassification: decision.currentClassification,
    reviewStatus: decision.reviewStatus,
    isQuarantined: decision.isQuarantined,
    reviewedBy: decision.reviewedBy,
    reviewReason: decision.reviewReason,
    historyAction: decision.historyAction,
    existingRecord,
    isDrifted: false,
    preserveAdminDecision,
  };
}

export function runClassification(
  options: RunClassificationOptions = {}
): ClassificationRunSummary {
  if (isClassificationRunning) {
    throw new ScanConflictError('A classification run is already in progress.');
  }

  isClassificationRunning = true;
  const startedAt = new Date().toISOString();

  try {
    let validatedConnectionId: string | undefined;
    try {
      validatedConnectionId = resolveOptionalAllowlistedConnectionId(options.connectionId);
    } catch (err) {
      if (err instanceof DatabaseAdapterError) {
        throw new InvalidInputError(err.message);
      }
      throw err;
    }

    const detectionRun =
      options.detectionRunId !== undefined
        ? findDetectionRunById(options.detectionRunId)
        : findLatestCompletedDetectionRun(validatedConnectionId);

    if (!detectionRun || detectionRun.status !== 'COMPLETED') {
      throw new ResourceNotFoundError(
        options.detectionRunId !== undefined
          ? `Completed PII detection run ${options.detectionRunId} was not found.`
          : `No completed PII detection run found${validatedConnectionId ? ` for connection "${validatedConnectionId}"` : ''}. Run POST /api/pii-detection/scan first.`
      );
    }

    if (
      validatedConnectionId &&
      detectionRun.connectionId.toLowerCase() !== validatedConnectionId.toLowerCase()
    ) {
      throw new ScanConflictError(
        `PII detection run ${detectionRun.runId} belongs to connection "${detectionRun.connectionId}", not "${validatedConnectionId}".`
      );
    }

    const expectedConnectionId = validatedConnectionId ?? detectionRun.connectionId;
    const targetSchemaScanId = options.schemaScanId ?? detectionRun.schemaScanId;
    const schemaContext = loadSchemaContextForDetection(targetSchemaScanId, expectedConnectionId);
    if (!schemaContext) {
      throw new ResourceNotFoundError(
        `Completed schema scan ${targetSchemaScanId} for connection "${expectedConnectionId}" was not found.`
      );
    }

    const targetConnectionId = schemaContext.connectionId;
    const targetSchemaName = schemaContext.schemaName;

    const detectionResults = findDetectionResults({ runId: detectionRun.runId });
    const detectionByColKey = new Map<string, PiiDetectionResultRecord>();
    for (const det of detectionResults) {
      const key = `${det.tableName.toLowerCase()}::${det.columnName.toLowerCase()}`;
      detectionByColKey.set(key, det);
    }

    const rulesByPiiType = loadClassificationRules();
    const existingMap = loadExistingClassificationsMap(targetConnectionId, targetSchemaName);

    const items: UpsertColumnClassificationInput[] = schemaContext.columns.map((col) => {
      const key = `${col.tableName.toLowerCase()}::${col.columnName.toLowerCase()}`;
      return planColumnClassificationUpsert({
        connectionId: targetConnectionId,
        schemaName: targetSchemaName,
        column: col,
        detection: detectionByColKey.get(key) ?? null,
        existingRecord: existingMap.get(key) ?? null,
        rulesByPiiType,
      });
    });

    return saveClassificationRunBatch({
      connectionId: targetConnectionId,
      schemaName: targetSchemaName,
      schemaScanId: schemaContext.schemaScanId,
      detectionRunId: detectionRun.runId,
      startedAt,
      completedAt: new Date().toISOString(),
      items,
    });
  } finally {
    isClassificationRunning = false;
  }
}

export function getLatestClassificationRunSummary(
  connectionId?: string
): ClassificationRunSummary {
  const latest = findLatestClassificationRun(connectionId);
  if (!latest) {
    throw new ResourceNotFoundError(
      'No classification run found. Run POST /api/classification/run first.'
    );
  }
  return latest;
}

export function listClassificationResults(
  filter: ClassificationFilter
): ColumnClassificationRecord[] {
  return findColumnClassifications(filter);
}

export function listQuarantinedColumns(connectionId?: string): ColumnClassificationRecord[] {
  return findQuarantinedClassifications(connectionId);
}

export function listPendingReviewColumns(connectionId?: string): ColumnClassificationRecord[] {
  return findPendingReviewClassifications(connectionId);
}

export function getClassificationDetail(id: number): ClassificationWithEvidence {
  if (!Number.isInteger(id) || id <= 0) {
    throw new InvalidInputError('Invalid classification id. Expected a positive integer.');
  }

  const detail = findClassificationDetailById(id);
  if (!detail) {
    throw new ResourceNotFoundError(`Classification record ${id} was not found.`);
  }
  return detail;
}

export function reviewColumnClassification(
  id: number,
  input: ReviewClassificationInput,
  authorizer: ClassificationReviewAuthorizer = new AuthenticatedAdminAuthorizer()
): ColumnClassificationRecord {
  if (!Number.isInteger(id) || id <= 0) {
    throw new InvalidInputError('Invalid classification id. Expected a positive integer.');
  }

  const authCheck = authorizer.authorizeReview({
    principal: input.principal,
    action: input.action,
    classificationId: id,
  });
  if (!authCheck.authorized || !input.principal) {
    if (authCheck.statusCode === 403) {
      throw new ForbiddenError(authCheck.reason ?? 'Administrative privileges required.');
    }
    throw new UnauthorizedError(authCheck.reason ?? 'Authentication required.');
  }

  const reason = input.reason.trim();
  if (reason.length < 3) {
    throw new InvalidInputError(
      'A mandatory review reason (minimum 3 characters) is required for classification review.'
    );
  }

  const detail = findClassificationDetailById(id);
  if (!detail) {
    throw new ResourceNotFoundError(`Classification record ${id} was not found.`);
  }

  const existing = detail.classification;
  let nextClassification: ClassificationCategory;
  let nextStatus: 'APPROVED' | 'REJECTED' | 'CHANGED';
  let nextQuarantined: boolean;
  let historyAction: string;

  if (input.action === 'APPROVE') {
    nextClassification = input.classification ?? existing.suggestedClassification;
    nextStatus = 'APPROVED';
    nextQuarantined = nextClassification === 'QUARANTINED';
    historyAction =
      nextClassification === 'PUBLIC'
        ? 'ADMIN_APPROVED_PUBLIC'
        : 'ADMIN_APPROVED';
  } else if (input.action === 'CHANGE') {
    if (!input.classification) {
      throw new InvalidInputError(
        'Target classification is required when action is CHANGE.'
      );
    }
    nextClassification = input.classification;
    nextStatus = 'CHANGED';
    nextQuarantined = nextClassification === 'QUARANTINED';
    historyAction = 'ADMIN_CHANGED';
  } else {
    // REJECT: incorrect detection -> lock safely in QUARANTINED
    nextClassification = 'QUARANTINED';
    nextStatus = 'REJECTED';
    nextQuarantined = true;
    historyAction = 'ADMIN_REJECTED_QUARANTINED';
  }

  return applyAdminReviewUpdate({
    id,
    previousClassification: existing.currentClassification,
    newClassification: nextClassification,
    reviewStatus: nextStatus,
    isQuarantined: nextQuarantined,
    action: historyAction,
    actor: input.principal.username,
    actorUserId: input.principal.userId,
    reason,
  });
}

export function getClassificationHistory(id: number): ClassificationHistoryRecord[] {
  if (!Number.isInteger(id) || id <= 0) {
    throw new InvalidInputError('Invalid classification id. Expected a positive integer.');
  }

  const detail = findClassificationDetailById(id);
  if (!detail) {
    throw new ResourceNotFoundError(`Classification record ${id} was not found.`);
  }

  return findClassificationHistoryById(id);
}
