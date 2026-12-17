import { PolicyDecision } from '../policies/policy.types';
import {
  InferenceProtectionDecision,
  InferenceRejectionReasonCode,
  NonProjectionClause,
  NonProjectionColumnEvaluation,
  ResolvedNonProjectionUsage,
} from './inference-protection.types';

function mapClauseToRestrictionCode(clause: NonProjectionClause): InferenceRejectionReasonCode {
  switch (clause) {
    case 'WHERE':
      return 'RESTRICTED_WHERE_COLUMN';
    case 'JOIN_ON':
      return 'RESTRICTED_JOIN_COLUMN';
    case 'ORDER_BY':
      return 'RESTRICTED_ORDER_BY_COLUMN';
    case 'GROUP_BY':
    case 'HAVING':
    case 'AGGREGATE':
    case 'SUBQUERY':
      return 'UNSUPPORTED_CLAUSE_INFERENCE';
  }
}

/**
 * Evaluates whether a single non-projection column usage (WHERE, JOIN ON, ORDER BY, etc.)
 * is safe to permit under its authoritative Stage 8 PolicyDecision.
 *
 * Fail-closed security rule:
 * - Only explicit ALLOW on an approved, non-quarantined, active-user column is permitted.
 * - MASK, DENY, QUARANTINED, UNAPPROVED, UNKNOWN, or missing decisions MUST reject.
 */
export function evaluateSingleNonProjectionUsage(
  usage: ResolvedNonProjectionUsage,
  decision: PolicyDecision | null
): { allowed: boolean; reasonCode?: InferenceRejectionReasonCode } {
  if (!decision) {
    return { allowed: false, reasonCode: 'POLICY_UNAVAILABLE' };
  }

  if (decision.reasonCode === 'INACTIVE_OR_MISSING_USER') {
    return { allowed: false, reasonCode: 'INACTIVE_OR_MISSING_USER' };
  }

  if (decision.reasonCode === 'UNKNOWN_OR_UNDISCOVERED_COLUMN') {
    return { allowed: false, reasonCode: 'UNKNOWN_COLUMN' };
  }

  if (
    decision.reasonCode === 'COLUMN_QUARANTINED' ||
    decision.classification === 'QUARANTINED' ||
    decision.classification === 'UNKNOWN'
  ) {
    return { allowed: false, reasonCode: 'QUARANTINED_COLUMN' };
  }

  if (decision.reasonCode === 'UNAPPROVED_CLASSIFICATION') {
    return { allowed: false, reasonCode: 'UNAPPROVED_CLASSIFICATION' };
  }

  if (
    decision.reasonCode === 'NO_ASSIGNED_ROLES' ||
    decision.reasonCode === 'NO_ACTIVE_POLICY_DEFAULT_DENY'
  ) {
    return { allowed: false, reasonCode: 'POLICY_DENIED' };
  }

  // MASK must NOT be allowed in WHERE / JOIN ON / ORDER BY inference surfaces
  if (decision.decision === 'MASK' || decision.decision === 'DENY') {
    return {
      allowed: false,
      reasonCode: mapClauseToRestrictionCode(usage.clause),
    };
  }

  if (decision.decision === 'ALLOW') {
    return { allowed: true };
  }

  return { allowed: false, reasonCode: 'POLICY_UNAVAILABLE' };
}

/**
 * Pure, deterministic Stage 11 Inference Protection decision engine.
 * Rejects the entire query if ANY non-projection column reference fails security validation.
 */
export function evaluateInferenceProtection(
  evaluations: readonly NonProjectionColumnEvaluation[]
): InferenceProtectionDecision {
  for (let i = 0; i < evaluations.length; i += 1) {
    const item = evaluations[i];
    const check = evaluateSingleNonProjectionUsage(item.usage, item.policyDecision);
    if (!check.allowed) {
      return {
        action: 'REJECT_QUERY',
        evaluatedColumnsCount: i + 1,
        internalReasonCode: check.reasonCode ?? 'POLICY_UNAVAILABLE',
        internalSummary: `Rejected non-projection column usage in ${item.usage.clause} clause (${check.reasonCode ?? 'POLICY_UNAVAILABLE'}).`,
      };
    }
  }

  return {
    action: 'ALLOW_QUERY',
    evaluatedColumnsCount: evaluations.length,
  };
}
