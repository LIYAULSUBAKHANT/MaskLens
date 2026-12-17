import {
  ClassificationCategory,
  ClassificationReviewStatus,
} from '../classification/classification.types';
import {
  AccessType,
  ExplainMyMaskResponse,
  MaskingStrategyType,
  PolicyDecision,
  PolicyReasonCode,
} from '../policies/policy.types';

export const MASKING_EXECUTION_LIMITS = {
  MAX_ROWS: 500,
  MAX_COLUMNS: 50,
  MAX_FIXTURE_API_ROWS: 25,
  MAX_CELL_LENGTH: 4096,
} as const;

export type MaskingFieldOutcome =
  | 'ORIGINAL_ALLOWED'
  | 'MASKED'
  | 'FIELD_OMITTED'
  | 'FAILED_CLOSED_OMITTED';

export type Stage9FailureReasonCode =
  | 'UNMAPPED_FIELD_FAIL_CLOSED'
  | 'MISSING_POLICY_DECISION'
  | 'INVALID_POLICY_DECISION'
  | 'QUARANTINED_ALLOW_BLOCKED'
  | 'MASK_EXECUTION_FAILED_CLOSED'
  | 'CELL_TOO_LARGE_FAIL_CLOSED';

export interface ColumnMetadataMapping {
  fieldName: string;
  sourceId: string;
  schemaName: string;
  tableName: string;
  columnName: string;
  classificationId: number | null;
  piiType: string | null;
  classification: ClassificationCategory | 'UNKNOWN';
  reviewStatus: ClassificationReviewStatus | 'UNKNOWN';
  isQuarantined: boolean;
  ambiguous?: boolean;
}

export interface MaskedValueResult {
  omit: boolean;
  value?: unknown;
  outcome: MaskingFieldOutcome;
  failureReason?: Stage9FailureReasonCode;
}

export interface MaskedRowResult {
  row: Record<string, unknown>;
  fieldOutcomes: Record<string, MaskingFieldOutcome>;
}

export interface MaskingFieldExplanation {
  field: string;
  table: string | null;
  column: string | null;
  classification: ClassificationCategory | 'UNKNOWN';
  decision: AccessType;
  strategy: MaskingStrategyType | null;
  strategyName: string | null;
  reasonCode: PolicyReasonCode | Stage9FailureReasonCode;
  execution: MaskingFieldOutcome;
  policyId?: string;
  policyVersion?: number;
  explain: string;
  explainMyMask?: ExplainMyMaskResponse;
}

export interface MaskingExecutionSummary {
  totalRows: number;
  totalInputColumns: number;
  allowedColumns: number;
  maskedColumns: number;
  deniedColumns: number;
  failClosedColumns: number;
  permittedFields: string[];
  maskedFields: string[];
  deniedFields: string[];
  durationMs: number;
}

export interface MaskingExecutionResult {
  rows: Record<string, unknown>[];
  summary: MaskingExecutionSummary;
  explainMyMask: MaskingFieldExplanation[];
}

export class MaskingExecutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MaskingExecutionError';
  }
}
