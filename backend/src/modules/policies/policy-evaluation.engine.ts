import { validateStrategyConfiguration } from './masking-strategy.engine';
import {
  AccessType,
  ExplainMyMaskResponse,
  MaskingPolicyRecord,
  PolicyDecision,
  PolicyEvaluationInput,
} from './policy.types';

const ACCESS_PRECEDENCE: Record<AccessType, number> = {
  DENY: 3,
  MASK: 2,
  ALLOW: 1,
};

function buildColumnIdentifier(sourceId: string, schemaName: string, tableName: string, columnName: string): string {
  return `${sourceId}.${schemaName}.${tableName}.${columnName}`;
}

/**
 * Pure database-independent Universal Policy Evaluation Engine.
 *
 * Security invariants enforced in order:
 * 1. Deny if user is missing or inactive.
 * 2. Deny if column identity is unknown / undiscovered.
 * 3. Deny unconditionally if column is quarantined.
 * 4. Deny unconditionally if column classification is not explicitly approved/changed.
 * 5. Deny if user has no effective roles.
 * 6. Deny by default if no ACTIVE policy matches user's roles on this column.
 * 7. Resolve multi-role conflicts using DENY > MASK > ALLOW, then priority DESC, id ASC.
 * 8. Fail closed if a winning MASK policy references an invalid or missing strategy.
 */
export function evaluatePolicyDecision(input: PolicyEvaluationInput): PolicyDecision {
  const columnId = buildColumnIdentifier(
    input.sourceId,
    input.schemaName,
    input.tableName,
    input.columnName
  );
  const evaluatedRoles = input.effectiveRoles.map((r) => r.name);

  if (!input.user || input.user.accountStatus !== 'ACTIVE') {
    return {
      decision: 'DENY',
      roleId: null,
      roleName: null,
      columnId,
      tableName: input.tableName,
      columnName: input.columnName,
      classification: input.column?.currentClassification ?? 'UNKNOWN',
      reasonCode: 'INACTIVE_OR_MISSING_USER',
      explanation: 'Access denied: user identity is missing or account is not ACTIVE.',
      conflictDetected: false,
      evaluatedRoles,
      matchedPolicies: [],
    };
  }

  if (!input.column) {
    return {
      decision: 'DENY',
      roleId: null,
      roleName: null,
      columnId,
      tableName: input.tableName,
      columnName: input.columnName,
      classification: 'UNKNOWN',
      reasonCode: 'UNKNOWN_OR_UNDISCOVERED_COLUMN',
      explanation:
        'Access denied by default: column does not exist in discovered classification metadata and is treated as quarantined.',
      conflictDetected: false,
      evaluatedRoles,
      matchedPolicies: [],
    };
  }

  if (
    input.column.isQuarantined ||
    input.column.currentClassification === 'QUARANTINED'
  ) {
    return {
      decision: 'DENY',
      roleId: null,
      roleName: null,
      columnId,
      tableName: input.column.tableName,
      columnName: input.column.columnName,
      classification: input.column.currentClassification,
      reasonCode: 'COLUMN_QUARANTINED',
      explanation:
        'Access denied: column is currently QUARANTINED and locked down until reviewed and approved by an authorized officer.',
      conflictDetected: false,
      evaluatedRoles,
      matchedPolicies: [],
    };
  }

  if (
    input.column.reviewStatus !== 'APPROVED' &&
    input.column.reviewStatus !== 'CHANGED'
  ) {
    return {
      decision: 'DENY',
      roleId: null,
      roleName: null,
      columnId,
      tableName: input.column.tableName,
      columnName: input.column.columnName,
      classification: input.column.currentClassification,
      reasonCode: 'UNAPPROVED_CLASSIFICATION',
      explanation: `Access denied: column classification reviewStatus is "${input.column.reviewStatus}" and has not been approved.`,
      conflictDetected: false,
      evaluatedRoles,
      matchedPolicies: [],
    };
  }

  if (input.effectiveRoles.length === 0) {
    return {
      decision: 'DENY',
      roleId: null,
      roleName: null,
      columnId,
      tableName: input.column.tableName,
      columnName: input.column.columnName,
      classification: input.column.currentClassification,
      reasonCode: 'NO_ASSIGNED_ROLES',
      explanation: 'Access denied: authenticated user has no assigned RBAC roles.',
      conflictDetected: false,
      evaluatedRoles: [],
      matchedPolicies: [],
    };
  }

  const userRoleIds = new Set(input.effectiveRoles.map((r) => r.id));
  const activeMatches = input.candidatePolicies.filter(
    (p) =>
      p.policyStatus === 'ACTIVE' &&
      p.columnClassificationId === input.column?.id &&
      userRoleIds.has(p.roleId)
  );

  if (activeMatches.length === 0) {
    return {
      decision: 'DENY',
      roleId: null,
      roleName: null,
      columnId,
      tableName: input.column.tableName,
      columnName: input.column.columnName,
      classification: input.column.currentClassification,
      reasonCode: 'NO_ACTIVE_POLICY_DEFAULT_DENY',
      explanation: `Access denied by default: no active policy authorizes role(s) [${evaluatedRoles.join(', ')}] to access ${input.column.tableName}.${input.column.columnName}.`,
      conflictDetected: false,
      evaluatedRoles,
      matchedPolicies: [],
    };
  }

  const sorted = [...activeMatches].sort((a: MaskingPolicyRecord, b: MaskingPolicyRecord) => {
    const tierDiff = ACCESS_PRECEDENCE[b.accessType] - ACCESS_PRECEDENCE[a.accessType];
    if (tierDiff !== 0) return tierDiff;
    const priorityDiff = b.priority - a.priority;
    if (priorityDiff !== 0) return priorityDiff;
    return a.id - b.id;
  });

  const winner = sorted[0];
  const matchedSummary = sorted.map((p) => ({
    policyId: p.id,
    policyName: p.policyName,
    roleName: p.roleName,
    accessType: p.accessType,
    priority: p.priority,
    version: p.version,
  }));

  const distinctDecisions = new Set(sorted.map((p) => p.accessType));
  const distinctStrategies = new Set(
    sorted
      .filter((p) => p.accessType === 'MASK')
      .map((p) => p.maskingStrategyId ?? -1)
  );
  const conflictDetected = distinctDecisions.size > 1 || distinctStrategies.size > 1;

  if (winner.accessType === 'MASK') {
    if (!winner.maskingStrategy) {
      return {
        decision: 'DENY',
        roleId: String(winner.roleId),
        roleName: winner.roleName,
        columnId,
        tableName: input.column.tableName,
        columnName: input.column.columnName,
        classification: input.column.currentClassification,
        policyId: String(winner.id),
        policyName: winner.policyName,
        policyVersion: winner.version,
        reasonCode: 'INVALID_MASKING_STRATEGY',
        explanation:
          'Access denied (fail closed): winning MASK policy is missing a valid masking strategy.',
        conflictDetected,
        evaluatedRoles,
        matchedPolicies: matchedSummary,
      };
    }

    try {
      const validatedConfig = validateStrategyConfiguration(
        winner.maskingStrategy.strategyType,
        winner.maskingStrategy.configuration
      );

      return {
        decision: 'MASK',
        roleId: String(winner.roleId),
        roleName: winner.roleName,
        columnId,
        tableName: input.column.tableName,
        columnName: input.column.columnName,
        classification: input.column.currentClassification,
        policyId: String(winner.id),
        policyName: winner.policyName,
        policyVersion: winner.version,
        maskingStrategy: {
          id: winner.maskingStrategy.id,
          name: winner.maskingStrategy.strategyName,
          type: winner.maskingStrategy.strategyType,
          config: validatedConfig,
        },
        reasonCode: conflictDetected ? 'CONFLICT_RESOLVED_BY_PRECEDENCE' : 'ACTIVE_MASK_POLICY',
        explanation: conflictDetected
          ? `Multiple role policies matched (${sorted.map((p) => `${p.roleName}:${p.accessType}`).join(', ')}); precedence DENY > MASK > ALLOW selected ${winner.roleName} (${winner.maskingStrategy.strategyType}).`
          : `The ${winner.roleName} role has an active ${winner.maskingStrategy.strategyType} masking policy ("${winner.policyName}") for this column.`,
        conflictDetected,
        evaluatedRoles,
        matchedPolicies: matchedSummary,
      };
    } catch {
      return {
        decision: 'DENY',
        roleId: String(winner.roleId),
        roleName: winner.roleName,
        columnId,
        tableName: input.column.tableName,
        columnName: input.column.columnName,
        classification: input.column.currentClassification,
        policyId: String(winner.id),
        policyName: winner.policyName,
        policyVersion: winner.version,
        reasonCode: 'INVALID_MASKING_STRATEGY',
        explanation:
          'Access denied (fail closed): winning MASK policy references an invalid masking strategy configuration.',
        conflictDetected,
        evaluatedRoles,
        matchedPolicies: matchedSummary,
      };
    }
  }

  if (winner.accessType === 'DENY') {
    return {
      decision: 'DENY',
      roleId: String(winner.roleId),
      roleName: winner.roleName,
      columnId,
      tableName: input.column.tableName,
      columnName: input.column.columnName,
      classification: input.column.currentClassification,
      policyId: String(winner.id),
      policyName: winner.policyName,
      policyVersion: winner.version,
      reasonCode: conflictDetected ? 'CONFLICT_RESOLVED_BY_PRECEDENCE' : 'EXPLICIT_DENY_POLICY',
      explanation: conflictDetected
        ? `Multiple role policies matched (${sorted.map((p) => `${p.roleName}:${p.accessType}`).join(', ')}); explicit DENY precedence overrode permissive policies.`
        : `The ${winner.roleName} role has an explicit active DENY policy ("${winner.policyName}") for this column.`,
      conflictDetected,
      evaluatedRoles,
      matchedPolicies: matchedSummary,
    };
  }

  return {
    decision: 'ALLOW',
    roleId: String(winner.roleId),
    roleName: winner.roleName,
    columnId,
    tableName: input.column.tableName,
    columnName: input.column.columnName,
    classification: input.column.currentClassification,
    policyId: String(winner.id),
    policyName: winner.policyName,
    policyVersion: winner.version,
    reasonCode: conflictDetected ? 'CONFLICT_RESOLVED_BY_PRECEDENCE' : 'ACTIVE_ALLOW_POLICY',
    explanation: `The ${winner.roleName} role has an active ALLOW policy ("${winner.policyName}") for this approved column.`,
    conflictDetected,
    evaluatedRoles,
    matchedPolicies: matchedSummary,
  };
}

/**
 * Formats a normalized PolicyDecision into the Explain My Mask response format without exposing raw PII.
 */
export function buildExplainMyMaskResponse(decision: PolicyDecision): ExplainMyMaskResponse {
  return {
    decision: decision.decision,
    column: decision.columnName,
    table: decision.tableName,
    role: decision.roleName,
    strategy: decision.maskingStrategy?.type ?? null,
    strategyName: decision.maskingStrategy?.name ?? null,
    reasonCode: decision.reasonCode,
    explanation: decision.explanation,
    policyVersion: decision.policyVersion,
    conflictDetected: decision.conflictDetected,
    evaluatedRoles: decision.evaluatedRoles,
  };
}
