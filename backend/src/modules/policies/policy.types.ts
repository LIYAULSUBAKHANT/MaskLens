import {
  ClassificationCategory,
  ClassificationReviewStatus,
} from '../classification/classification.types';

export type AccessType = 'ALLOW' | 'MASK' | 'DENY';
export type PolicyStatus = 'DRAFT' | 'ACTIVE' | 'DISABLED';

export type MaskingStrategyType =
  | 'FULL_MASK'
  | 'PARTIAL_MASK'
  | 'LAST4'
  | 'FIRST4'
  | 'EMAIL_MASK'
  | 'CUSTOM_PATTERN';

export interface MaskingStrategyRecord {
  id: number;
  strategyName: string;
  strategyType: MaskingStrategyType;
  configuration: Record<string, unknown>;
  description: string;
  isSystem: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface MaskingPolicyRecord {
  id: number;
  policyName: string;
  description: string;
  roleId: number;
  roleName: string;
  columnClassificationId: number;
  connectionId: string;
  schemaName: string;
  tableName: string;
  columnName: string;
  accessType: AccessType;
  maskingStrategyId: number | null;
  maskingStrategy: MaskingStrategyRecord | null;
  policyStatus: PolicyStatus;
  priority: number;
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface PolicyVersionRecord {
  id: number;
  policyId: number;
  versionNumber: number;
  previousConfiguration: Record<string, unknown> | null;
  newConfiguration: Record<string, unknown>;
  changedBy: string;
  changeReason: string;
  createdAt: string;
}

export interface PolicyAuditEventRecord {
  id: number;
  actorId: number | null;
  actorUsername: string;
  action: string;
  policyId: number | null;
  resourceType: string;
  resourceId: number | null;
  eventData: Record<string, unknown>;
  createdAt: string;
}

export interface PolicyColumnContext {
  id: number;
  connectionId: string;
  schemaName: string;
  tableName: string;
  columnName: string;
  currentClassification: ClassificationCategory;
  reviewStatus: ClassificationReviewStatus;
  isQuarantined: boolean;
}

export interface PolicyRoleRef {
  id: number;
  name: string;
}

export interface PolicyEvaluationInput {
  user: {
    userId: number;
    username: string;
    accountStatus: 'ACTIVE' | 'DISABLED' | 'LOCKED';
  } | null;
  sourceId: string;
  schemaName: string;
  tableName: string;
  columnName: string;
  column: PolicyColumnContext | null;
  effectiveRoles: readonly PolicyRoleRef[];
  candidatePolicies: readonly MaskingPolicyRecord[];
}

export type PolicyReasonCode =
  | 'INACTIVE_OR_MISSING_USER'
  | 'NO_ASSIGNED_ROLES'
  | 'UNKNOWN_OR_UNDISCOVERED_COLUMN'
  | 'COLUMN_QUARANTINED'
  | 'UNAPPROVED_CLASSIFICATION'
  | 'NO_ACTIVE_POLICY_DEFAULT_DENY'
  | 'INVALID_MASKING_STRATEGY'
  | 'EXPLICIT_DENY_POLICY'
  | 'ACTIVE_MASK_POLICY'
  | 'ACTIVE_ALLOW_POLICY'
  | 'CONFLICT_RESOLVED_BY_PRECEDENCE';

export interface PolicyDecision {
  decision: AccessType;
  roleId: string | null;
  roleName: string | null;
  columnId: string;
  tableName: string;
  columnName: string;
  classification: ClassificationCategory | 'UNKNOWN';
  policyId?: string;
  policyName?: string;
  policyVersion?: number;
  temporaryGrantId?: number;
  temporaryGrantExpiresAt?: string;
  maskingStrategy?: {
    id: number;
    name: string;
    type: MaskingStrategyType;
    config: Record<string, unknown>;
  };
  reasonCode: PolicyReasonCode;
  explanation: string;
  conflictDetected: boolean;
  evaluatedRoles: string[];
  matchedPolicies: Array<{
    policyId: number;
    policyName: string;
    roleName: string;
    accessType: AccessType;
    priority: number;
    version: number;
  }>;
}

export interface ExplainMyMaskResponse {
  decision: AccessType;
  column: string;
  table: string;
  role: string | null;
  strategy: MaskingStrategyType | null;
  strategyName: string | null;
  reasonCode: PolicyReasonCode;
  explanation: string;
  policyVersion?: number;
  conflictDetected: boolean;
  evaluatedRoles: string[];
}
