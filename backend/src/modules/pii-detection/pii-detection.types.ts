export type CandidatePiiType =
  | 'PERSON_NAME'
  | 'EMAIL'
  | 'PHONE'
  | 'DATE_OF_BIRTH'
  | 'ADDRESS'
  | 'AADHAAR'
  | 'PAN'
  | 'CARD_NUMBER'
  | 'BANK_ACCOUNT_NUMBER'
  | 'IFSC'
  | 'CUSTOMER_IDENTIFIER'
  | 'ACCOUNT_IDENTIFIER';

export type ConfidenceLevel = 'HIGH' | 'MEDIUM' | 'LOW';

export type DetectionMethod =
  | 'COLUMN_NAME'
  | 'DECLARED_TYPE'
  | 'SCHEMA_CONTEXT'
  | 'REGEX'
  | 'VALIDATOR';

export type ReviewStatus = 'PENDING_REVIEW' | 'CONFIRMED' | 'DISMISSED';

export type DetectionRunStatus = 'RUNNING' | 'COMPLETED' | 'FAILED';

export type NameSignalStrength = 'STRONG' | 'MODERATE' | 'NONE';

export interface ColumnSchemaContext {
  tableName: string;
  objectType: 'table' | 'view';
  columnName: string;
  declaredType: string;
  isNotNull: boolean;
  primaryKeyPosition: number;
  isForeignKey: boolean;
  referencedTable: string | null;
}

export interface CandidateSignal {
  candidateType: CandidatePiiType;
  nameSignalStrength: NameSignalStrength;
  compatibleDeclaredType: boolean;
  relevantSchemaContext: boolean;
  isGenericProbe: boolean;
  reason: string;
}

export interface CandidateSelectionResult {
  column: ColumnSchemaContext;
  candidates: CandidateSignal[];
}

export interface SamplingStats {
  tableName: string;
  columnName: string;
  sampleLimit: number;
  sampleCount: number;
  rawNonEmptyRowsExamined: number;
  truncatedByLimit: boolean;
}

export interface ValidatorOutcome {
  isValid: boolean;
  reasonCode: string;
}

export interface EvidenceSummary {
  columnNameSignal: boolean;
  nameSignalStrength: NameSignalStrength;
  compatibleDeclaredType: boolean;
  relevantSchemaContext: boolean;
  sampleCount: number;
  regexMatchCount: number;
  validatedMatchCount: number;
  regexMatchRatio: number;
  validatorSuccessRatio: number;
  samplingStrategy: 'BOUNDED_DISTINCT_SUBQUERY';
  coverageNote: string;
  limitations: string | null;
}

export interface AggregatedEvidence {
  tableName: string;
  columnName: string;
  candidatePiiType: CandidatePiiType;
  sampleCount: number;
  regexMatchCount: number;
  validatedMatchCount: number;
  matchRatio: number;
  detectionMethods: DetectionMethod[];
  evidenceSummary: EvidenceSummary;
  isGenericProbe: boolean;
}

export interface ConfidenceEvaluation {
  confidenceScore: number;
  confidenceLevel: ConfidenceLevel;
  scoreBreakdown: {
    nameWeight: number;
    declaredTypeWeight: number;
    regexWeight: number;
    validatorWeight: number;
    sampleSufficiencyWeight: number;
    contextWeight: number;
    capApplied: string | null;
  };
}

export interface PiiDetectionResultRecord {
  id?: number;
  detectionRunId?: number;
  connectionId?: string;
  schemaName?: string;
  tableName: string;
  columnName: string;
  candidatePiiType: CandidatePiiType;
  sampleCount: number;
  regexMatchCount: number;
  validatedMatchCount: number;
  matchRatio: number;
  confidenceScore: number;
  confidenceLevel: ConfidenceLevel;
  detectionMethods: DetectionMethod[];
  evidenceSummary: EvidenceSummary;
  reviewStatus: ReviewStatus;
  createdAt?: string;
  updatedAt?: string;
}

export interface DetectionErrorRecord {
  tableName: string;
  columnName: string;
  errorCode: string;
  message: string;
}

export interface PiiDetectionRunSummary {
  runId: number;
  schemaScanId: number;
  connectionId: string;
  schemaName: string;
  status: DetectionRunStatus;
  sampleLimit: number;
  startedAt: string;
  completedAt: string | null;
  totalTables: number;
  totalColumns: number;
  analyzedColumns: number;
  candidateColumns: number;
  detectionErrors: DetectionErrorRecord[];
}

export interface PiiDetectionFilter {
  connectionId?: string;
  runId?: number;
  tableName?: string;
  candidatePiiType?: CandidatePiiType;
  confidenceLevel?: ConfidenceLevel;
  reviewStatus?: ReviewStatus;
}

export interface PiiDetectionAggregateStats {
  runId: number;
  connectionId: string;
  schemaName: string;
  totalTables: number;
  totalColumns: number;
  analyzedColumns: number;
  candidateColumns: number;
  countsByPiiType: Record<string, number>;
  highConfidenceCount: number;
  mediumConfidenceCount: number;
  lowConfidenceCount: number;
  detectionErrorCount: number;
}
