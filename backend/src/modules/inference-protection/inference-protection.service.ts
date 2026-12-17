import { recordBestEffortAuditEvent } from '../audit/audit.service';
import { findAuthUserById } from '../auth/auth.repository';
import { evaluatePolicyDecision } from '../policies/policy-evaluation.engine';
import { applyTemporaryAccessGrantIfEligible } from '../policies/policy.service';
import {
  findColumnContextByIdentity,
  findEffectiveRolesForUser,
  findPolicies,
} from '../policies/policy.repository';
import { PolicyColumnContext, PolicyDecision } from '../policies/policy.types';
import { QueryGatewayError } from '../query-gateway/query-gateway.types';
import { evaluateInferenceProtection } from './inference-protection.engine';
import {
  InferenceProtectionDecision,
  NonProjectionColumnEvaluation,
  ResolvedNonProjectionUsage,
} from './inference-protection.types';

/**
 * Evaluates Stage 11 SQL inference protection BEFORE database query execution.
 * Resolves authoritative Stage 8 policies from metadata DB for every distinct column used
 * in WHERE, JOIN ON, ORDER BY, or other non-projection clauses, failing closed on any denial or error.
 */
export function enforceQueryInferenceProtection(input: {
  authenticatedUserId: number;
  nonProjectionUsages: readonly ResolvedNonProjectionUsage[];
  auditContext?: { requestId?: string | null; sourceIp?: string | null };
}): InferenceProtectionDecision {
  if (input.nonProjectionUsages.length === 0) {
    return {
      action: 'ALLOW_QUERY',
      evaluatedColumnsCount: 0,
    };
  }

  let decisionResult: InferenceProtectionDecision;

  try {
    const userRow = findAuthUserById(input.authenticatedUserId);
    const effectiveRoles = userRow ? findEffectiveRolesForUser(userRow.id) : [];

    // Per-request decision cache keyed by canonical column identity (never shared across requests or users)
    const perRequestPolicyCache = new Map<string, PolicyDecision>();
    const evaluations: NonProjectionColumnEvaluation[] = [];

    for (const usage of input.nonProjectionUsages) {
      const cacheKey = `${usage.sourceId.toLowerCase()}::${usage.schemaName.toLowerCase()}::${usage.tableName.toLowerCase()}::${usage.columnName.toLowerCase()}`;
      let policyDecision = perRequestPolicyCache.get(cacheKey);

      if (!policyDecision) {
        const columnCtx: PolicyColumnContext | null = findColumnContextByIdentity({
          sourceId: usage.sourceId,
          schemaName: usage.schemaName,
          tableName: usage.tableName,
          columnName: usage.columnName,
        });

        const candidatePolicies = columnCtx
          ? findPolicies({
              columnClassificationId: columnCtx.id,
              policyStatus: 'ACTIVE',
            })
          : [];

        const baseDecision = evaluatePolicyDecision({
          user: userRow
            ? {
                userId: userRow.id,
                username: userRow.username,
                accountStatus: userRow.account_status,
              }
            : null,
          sourceId: usage.sourceId,
          schemaName: usage.schemaName,
          tableName: usage.tableName,
          columnName: usage.columnName,
          column: columnCtx,
          effectiveRoles,
          candidatePolicies,
        });

        policyDecision = applyTemporaryAccessGrantIfEligible(
          baseDecision,
          userRow ? userRow.id : null,
          columnCtx
        );

        perRequestPolicyCache.set(cacheKey, policyDecision);
      }

      evaluations.push({
        usage,
        policyDecision,
      });
    }

    decisionResult = evaluateInferenceProtection(evaluations);
  } catch (err) {
    // Fail closed if metadata lookup or policy evaluation throws unexpectedly
    const safeReason = err instanceof Error ? err.name : 'POLICY_ERROR';
    console.error(`[MaskLens] Inference protection fail-closed (${safeReason})`);
    throw new QueryGatewayError(
      'INFERENCE_PROTECTION_REJECTED',
      'Query rejected because it uses a column that is not permitted for this operation.',
      403
    );
  }

  if (decisionResult.action !== 'ALLOW_QUERY') {
    const tables = Array.from(new Set(input.nonProjectionUsages.map((u) => u.tableName)));
    recordBestEffortAuditEvent({
      actorUserId: input.authenticatedUserId,
      eventType: 'INFERENCE_PROTECTION',
      action: 'INFERENCE_REJECTED',
      resourceType: 'SQL_QUERY',
      resourceId: tables[0] ?? null,
      outcome: 'REJECTED',
      reasonCode: decisionResult.internalReasonCode ?? 'POLICY_DENIED',
      requestId: input.auditContext?.requestId ?? null,
      sourceIp: input.auditContext?.sourceIp ?? null,
      metadata: {
        tables,
        evaluatedNonProjectionColumns: decisionResult.evaluatedColumnsCount,
      },
    });

    throw new QueryGatewayError(
      'INFERENCE_PROTECTION_REJECTED',
      'Query rejected because it uses a column that is not permitted for this operation.',
      403
    );
  }

  return decisionResult;
}
