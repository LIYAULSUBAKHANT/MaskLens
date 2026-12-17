import { CandidatePiiType, ConfidenceLevel, EvidenceSummary } from '../pii-detection/pii-detection.types';

export type ClassificationCategory =
  | 'PII_HIGH'
  | 'FINANCIAL_CONFIDENTIAL'
  | 'PUBLIC'
  | 'QUARANTINED';

export type ClassificationReviewStatus =
  | 'PENDING_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'CHANGED';

export type ReviewAction = 'APPROVE' | 'REJECT' | 'CHANGE';

export interface ClassificationCategoryDefinition {
  code: ClassificationCategory;
  description: string;
  securityLevel: 'CRITICAL_RESTRICTED' | 'HIGH' | 'LOW';
  defaultAccessRestriction: string;
  reviewRequirement: string;
}

export const CLASSIFICATION_CATALOG: Record<
  ClassificationCategory,
  ClassificationCategoryDefinition
> = {
  PII_HIGH: {
    code: 'PII_HIGH',
    description: 'Direct or high-risk personal identifiable information (e.g. PAN, Aadhaar, Card, Phone, Email, DOB, Name, Address).',
    securityLevel: 'HIGH',
    defaultAccessRestriction: 'MASKED_BY_ROLE_POLICY',
    reviewRequirement: 'Auto-approved on HIGH confidence rules or explicit Admin approval.',
  },
  FINANCIAL_CONFIDENTIAL: {
    code: 'FINANCIAL_CONFIDENTIAL',
    description: 'Sensitive banking/financial account identifiers and routing metadata (e.g. Account Number, IFSC, Customer/Account IDs).',
    securityLevel: 'HIGH',
    defaultAccessRestriction: 'RESTRICTED_PARTIAL_OR_HASHED',
    reviewRequirement: 'Auto-approved on HIGH confidence non-ambiguous rules or Admin review.',
  },
  PUBLIC: {
    code: 'PUBLIC',
    description: 'Non-sensitive operational or reference fields explicitly cleared for general visibility.',
    securityLevel: 'LOW',
    defaultAccessRestriction: 'UNRESTRICTED',
    reviewRequirement: 'Mandatory explicit Admin approval (never auto-assigned).',
  },
  QUARANTINED: {
    code: 'QUARANTINED',
    description: 'Unclassified, unknown, LOW-confidence, drifted, or unreviewed columns locked down by default.',
    securityLevel: 'CRITICAL_RESTRICTED',
    defaultAccessRestriction: 'BLOCKED_DENY_ALL',
    reviewRequirement: 'Mandatory Admin review and classification before operational exposure.',
  },
};

export interface ClassificationRuleRecord {
  id: number;
  piiType: CandidatePiiType;
  classification: ClassificationCategory;
  minimumConfidence: number;
  requiresReview: boolean;
  enabled: boolean;
}

export interface ColumnClassificationRecord {
  id: number;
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
  reviewedAt: string | null;
  reviewReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ClassificationWithEvidence {
  classification: ColumnClassificationRecord;
  categoryMetadata: ClassificationCategoryDefinition;
  detectionEvidence: {
    detectionResultId: number;
    sampleCount: number;
    regexMatchCount: number;
    validatedMatchCount: number;
    matchRatio: number;
    detectionMethods: string[];
    evidenceSummary: EvidenceSummary;
  } | null;
}

export interface ClassificationHistoryRecord {
  id: number;
  classificationId: number;
  previousClassification: ClassificationCategory | null;
  newClassification: ClassificationCategory;
  action: string;
  actor: string;
  reason: string;
  createdAt: string;
}

export interface ClassificationRunSummary {
  id: number;
  connectionId?: string;
  schemaName?: string;
  schemaScanId: number;
  detectionRunId: number;
  status: 'COMPLETED' | 'FAILED';
  totalColumns: number;
  classifiedCount: number;
  quarantinedCount: number;
  pendingReviewCount: number;
  newColumnsQuarantined: number;
  driftedColumnsQuarantined: number;
  startedAt: string;
  completedAt: string;
  distribution: Record<ClassificationCategory, number>;
}

export interface ClassificationFilter {
  connectionId?: string;
  schemaName?: string;
  classification?: ClassificationCategory;
  piiType?: CandidatePiiType;
  confidenceLevel?: ConfidenceLevel;
  reviewStatus?: ClassificationReviewStatus;
  tableName?: string;
}

import { AuthenticatedPrincipal } from '../auth/auth.types';

export interface ReviewAuthorizationContext {
  principal: AuthenticatedPrincipal | undefined;
  action: ReviewAction;
  classificationId: number;
}

export interface ClassificationReviewAuthorizer {
  authorizeReview(ctx: ReviewAuthorizationContext): {
    authorized: boolean;
    statusCode?: 401 | 403;
    reason?: string;
  };
}
