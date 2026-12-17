import {
  MaskingExecutionSummary,
  MaskingFieldExplanation,
} from '../masking/masking-execution.types';
import {
  AdapterBindValue,
  DatabaseType,
} from '../database-adapters/database-adapter.types';
import { ExplainMyMaskResponse } from '../policies/policy.types';
import {
  NonProjectionClause,
  ResolvedNonProjectionUsage,
} from '../inference-protection/inference-protection.types';

export const QUERY_GATEWAY_LIMITS = {
  MAX_SQL_LENGTH: 4000,
  MAX_PARAMETERS: 25,
  MAX_RESULT_ROWS: 500,
  DEFAULT_RESULT_ROWS: 100,
  MAX_PROJECTION_COLUMNS: 50,
  MAX_JOIN_TABLES: 4,
  MAX_ORDER_BY_ITEMS: 5,
  MAX_AST_DEPTH: 20,
} as const;

export type QueryGatewayErrorCode =
  | 'INVALID_SQL'
  | 'UNSUPPORTED_QUERY'
  | 'MULTIPLE_STATEMENTS_NOT_ALLOWED'
  | 'READ_ONLY_OPERATION_REQUIRED'
  | 'UNKNOWN_TABLE'
  | 'UNKNOWN_COLUMN'
  | 'AMBIGUOUS_COLUMN'
  | 'UNRESOLVED_PROJECTION'
  | 'INVALID_PARAMETERS'
  | 'QUERY_LIMIT_EXCEEDED'
  | 'QUERY_EXECUTION_FAILED'
  | 'INFERENCE_PROTECTION_REJECTED'
  | 'QUARANTINED_COLUMN'
  | 'POLICY_DENIED'
  | 'MASKING_FAILED'
  | 'UNKNOWN_CONNECTION';

export type SqlBindPrimitive = AdapterBindValue;
export type SqliteBoundValue = string | number | null;

export interface QueryGatewayRequest {
  sql: string;
  parameters?: unknown[];
  connectionId?: string;
}

export interface ParsedTableReference {
  schemaName: string;
  tableName: string;
  alias: string | null;
  effectiveRef: string;
  joinType: string | null;
}

export interface ParsedColumnProjection {
  tableQualifier: string | null;
  columnName: string;
  alias: string | null;
  outputField: string;
}

export interface ParsedColumnReference {
  clause: 'WHERE' | 'JOIN_ON' | 'ORDER_BY';
  tableQualifier: string | null;
  columnName: string;
}

export interface LikePatternCheck {
  clause: 'WHERE' | 'JOIN_ON';
  paramIndex: number | null;
  literalPattern: string | null;
}

export interface ParsedSelectQuery {
  statementType: 'select';
  ast: Record<string, unknown>;
  tables: ParsedTableReference[];
  projections: ParsedColumnProjection[];
  referencedColumns: ParsedColumnReference[];
  placeholderCount: number;
  requestedLimit: number | null;
  whereOperators?: string[];
  likePatterns?: LikePatternCheck[];
}

export interface ResolvedProjectionMetadata {
  outputField: string;
  sourceId: string;
  schemaName: string;
  tableName: string;
  columnName: string;
}

export interface QueryExecutionMetadata {
  statementType: 'SELECT';
  connectionId?: string;
  databaseType?: DatabaseType;
  rowLimitApplied: number;
  truncatedByLimit: boolean;
  resolvedTables: Array<{ tableName: string; alias: string | null }>;
  resolvedProjections: ResolvedProjectionMetadata[];
  inferenceProtection: {
    status: 'ALLOW_QUERY';
    evaluatedNonProjectionColumns: number;
  };
  executionMs: number;
}

export interface QueryGatewayResult {
  rows: Record<string, unknown>[];
  summary: MaskingExecutionSummary;
  explainMyMask: MaskingFieldExplanation[];
  queryMetadata: QueryExecutionMetadata;
}

export interface QueryValidationPolicyEntry {
  clause: 'SELECT' | NonProjectionClause;
  outputField?: string;
  tableName: string;
  columnName: string;
  classification: string;
  decision: 'ALLOW' | 'MASK' | 'DENY';
  reasonCode: string;
  quarantined: boolean;
  temporaryGrantApplied: boolean;
  explain: ExplainMyMaskResponse;
}

export interface QueryValidationResult {
  valid: boolean;
  status: 'ACCEPTED' | 'REJECTED';
  dryRun: true;
  executedAgainstDatabase: false;
  connectionId?: string;
  databaseType?: DatabaseType;
  statementType: 'SELECT';
  resolvedTables: Array<{ tableName: string; alias: string | null }>;
  resolvedProjections: ResolvedProjectionMetadata[];
  resolvedNonProjectionColumns: ResolvedNonProjectionUsage[];
  policyDecisions: QueryValidationPolicyEntry[];
  securityValidation: {
    astValidated: true;
    metadataResolved: true;
    inferenceProtectionStatus: 'ALLOW_QUERY';
    evaluatedNonProjectionColumns: number;
    quarantinedColumns: number;
    deniedProjections: number;
    maskedProjections: number;
  };
  explainMyMask: ExplainMyMaskResponse[];
}

export interface QueryGatewayErrorDetails {
  clause?: string;
  reasonCode?: string;
}

export class QueryGatewayError extends Error {
  public readonly code: QueryGatewayErrorCode;
  public readonly statusCode: number;
  public readonly details?: QueryGatewayErrorDetails;

  constructor(
    code: QueryGatewayErrorCode,
    message: string,
    statusCode = 400,
    details?: QueryGatewayErrorDetails
  ) {
    super(message);
    this.name = 'QueryGatewayError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}
