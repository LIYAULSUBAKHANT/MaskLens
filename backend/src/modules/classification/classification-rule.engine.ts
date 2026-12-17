import {
  CandidatePiiType,
  ColumnSchemaContext,
  ConfidenceLevel,
} from '../pii-detection/pii-detection.types';
import {
  ClassificationCategory,
  ClassificationReviewStatus,
  ClassificationRuleRecord,
} from './classification.types';

export interface DetectionInputForClassification {
  detectionResultId: number;
  piiType: CandidatePiiType;
  confidenceScore: number;
  confidenceLevel: ConfidenceLevel;
}

export interface EvaluatedClassificationDecision {
  suggestedClassification: ClassificationCategory;
  currentClassification: ClassificationCategory;
  reviewStatus: ClassificationReviewStatus;
  isQuarantined: boolean;
  reviewedBy: string | null;
  reviewReason: string;
  historyAction: string;
}

/**
 * Pure classification rule engine.
 *
 * Security invariants enforced here:
 * - PUBLIC is never assigned automatically.
 * - Unrecognized / undetected columns -> QUARANTINED (PENDING_REVIEW).
 * - LOW confidence detections -> QUARANTINED (PENDING_REVIEW).
 * - MEDIUM confidence or rules with requiresReview=true -> provisional suggestion, held QUARANTINED until Admin review.
 * - HIGH confidence meeting rule threshold with requiresReview=false -> auto-classified as APPROVED.
 */
export function evaluateColumnClassification(params: {
  column: ColumnSchemaContext;
  detection: DetectionInputForClassification | null;
  rulesByPiiType: ReadonlyMap<CandidatePiiType, ClassificationRuleRecord>;
}): EvaluatedClassificationDecision {
  const { column, detection, rulesByPiiType } = params;

  // Case 1: Unknown / undetected column -> Quarantine-by-Default (never auto-PUBLIC)
  if (!detection) {
    return {
      suggestedClassification: 'QUARANTINED',
      currentClassification: 'QUARANTINED',
      reviewStatus: 'PENDING_REVIEW',
      isQuarantined: true,
      reviewedBy: null,
      reviewReason: 'Quarantined by default: no Stage 4 PII detection rule matched; requires Admin classification.',
      historyAction: 'QUARANTINE_BY_DEFAULT',
    };
  }

  const rule = rulesByPiiType.get(detection.piiType);

  // Case 2: No active/enabled classification rule for the detected type
  if (!rule || !rule.enabled) {
    return {
      suggestedClassification: 'QUARANTINED',
      currentClassification: 'QUARANTINED',
      reviewStatus: 'PENDING_REVIEW',
      isQuarantined: true,
      reviewedBy: null,
      reviewReason: `Quarantined: no active classification rule for ${detection.piiType}.`,
      historyAction: 'QUARANTINE_NO_RULE',
    };
  }

  // Case 3: LOW confidence detection must always remain QUARANTINED
  if (detection.confidenceLevel === 'LOW' || detection.confidenceScore < 60) {
    return {
      suggestedClassification: rule.classification,
      currentClassification: 'QUARANTINED',
      reviewStatus: 'PENDING_REVIEW',
      isQuarantined: true,
      reviewedBy: null,
      reviewReason: `Quarantined: LOW confidence (${detection.confidenceScore}) for ${detection.piiType}; Admin verification required.`,
      historyAction: 'QUARANTINE_LOW_CONFIDENCE',
    };
  }

  // Case 4: Special schema context guard for CUSTOMER_IDENTIFIER
  if (detection.piiType === 'CUSTOMER_IDENTIFIER') {
    const contextNote = column.isForeignKey
      ? `Foreign-key reference to ${column.referencedTable ?? 'parent table'}`
      : column.primaryKeyPosition > 0
        ? 'Primary key identifier'
        : 'Identifier column';
    return {
      suggestedClassification: rule.classification,
      currentClassification: 'QUARANTINED',
      reviewStatus: 'PENDING_REVIEW',
      isQuarantined: true,
      reviewedBy: null,
      reviewReason: `Provisional ${rule.classification} (${contextNote}); held in quarantine pending Admin review.`,
      historyAction: 'PROVISIONAL_QUARANTINE_REVIEW_REQUIRED',
    };
  }

  // Never allow automatic PUBLIC assignment even if a rule row were altered
  if (rule.classification === 'PUBLIC') {
    return {
      suggestedClassification: 'PUBLIC',
      currentClassification: 'QUARANTINED',
      reviewStatus: 'PENDING_REVIEW',
      isQuarantined: true,
      reviewedBy: null,
      reviewReason: 'PUBLIC classification requires explicit Admin approval.',
      historyAction: 'PROVISIONAL_PUBLIC_QUARANTINED',
    };
  }

  // Case 5: HIGH confidence and rule allows auto-classification
  if (
    detection.confidenceLevel === 'HIGH' &&
    detection.confidenceScore >= rule.minimumConfidence &&
    !rule.requiresReview
  ) {
    return {
      suggestedClassification: rule.classification,
      currentClassification: rule.classification,
      reviewStatus: 'APPROVED',
      isQuarantined: false,
      reviewedBy: 'AUTO_RULE_ENGINE',
      reviewReason: `Auto-classified as ${rule.classification} from HIGH confidence (${detection.confidenceScore}) ${detection.piiType} detection.`,
      historyAction: 'AUTO_CLASSIFIED',
    };
  }

  // Case 6: MEDIUM confidence or rule explicitly requires Admin review -> provisional suggestion, held QUARANTINED
  return {
    suggestedClassification: rule.classification,
    currentClassification: 'QUARANTINED',
    reviewStatus: 'PENDING_REVIEW',
    isQuarantined: true,
    reviewedBy: null,
    reviewReason: `Provisional ${rule.classification} (${detection.confidenceLevel} confidence ${detection.confidenceScore}) for ${detection.piiType}; quarantined pending Admin approval.`,
    historyAction: 'PROVISIONAL_QUARANTINE_REVIEW_REQUIRED',
  };
}
