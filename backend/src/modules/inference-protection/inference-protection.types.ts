import { PolicyDecision } from '../policies/policy.types';

export type NonProjectionClause =
  | 'WHERE'
  | 'JOIN_ON'
  | 'ORDER_BY'
  | 'GROUP_BY'
  | 'HAVING'
  | 'AGGREGATE'
  | 'SUBQUERY';

export type InferenceDecisionAction = 'ALLOW_QUERY' | 'REJECT_QUERY';

export type InferenceRejectionReasonCode =
  | 'RESTRICTED_WHERE_COLUMN'
  | 'RESTRICTED_JOIN_COLUMN'
  | 'RESTRICTED_ORDER_BY_COLUMN'
  | 'UNSUPPORTED_CLAUSE_INFERENCE'
  | 'UNKNOWN_COLUMN'
  | 'QUARANTINED_COLUMN'
  | 'UNAPPROVED_CLASSIFICATION'
  | 'POLICY_DENIED'
  | 'POLICY_UNAVAILABLE'
  | 'INACTIVE_OR_MISSING_USER';

export interface ResolvedNonProjectionUsage {
  clause: NonProjectionClause;
  sourceId: string;
  schemaName: string;
  tableName: string;
  columnName: string;
  tableQualifier: string | null;
  rawColumnName: string;
}

export interface NonProjectionColumnEvaluation {
  usage: ResolvedNonProjectionUsage;
  policyDecision: PolicyDecision | null;
}

export interface InferenceProtectionDecision {
  action: InferenceDecisionAction;
  evaluatedColumnsCount: number;
  internalReasonCode?: InferenceRejectionReasonCode;
  internalSummary?: string;
}
