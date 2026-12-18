import { recordCriticalAuditEvent } from '../modules/audit/audit.service';
import { resolveAllowlistedAdapter } from '../modules/database-adapters/database-adapter.registry';
import { DatabaseAdapterError } from '../modules/database-adapters/database-adapter.types';
import { evaluatePolicyDecision } from '../modules/policies/policy-evaluation.engine';
import {
  findAllStrategies,
  findColumnContextById,
  findColumnContextByIdentity,
  findConflictingActivePolicy,
  findEffectiveRolesForUser,
  findPolicies,
} from '../modules/policies/policy.repository';
import {
  activateMaskingPolicy,
  createMaskingPolicy,
  updateMaskingPolicy,
} from '../modules/policies/policy.service';
import { MaskingPolicyRecord, MaskingStrategyType } from '../modules/policies/policy.types';
import { findRoleByName } from '../modules/rbac/rbac.repository';
import {
  ForbiddenError,
  InvalidInputError,
  ResourceNotFoundError,
  ScanConflictError,
} from '../utils/domain-errors';
import {
  executeDeterministicRedTeamScenario,
  RedTeamScenarioExecutionResult,
} from './redteam.engine';
import {
  findDefenseDraftById,
  insertDefenseDraft,
  listDefenseDrafts,
  SentinelDefenseDraftRecord,
  SentinelDraftStatus,
  updateDefenseDraftDecision,
} from './sentinel.repository';
import { DefenseDraftOutput, RedTeamScenarioProposal } from './sentinel.schemas';

const STRATEGY_NAME_BY_TYPE: Record<MaskingStrategyType, string> = {
  FULL_MASK: 'SYS_FULL_MASK',
  PARTIAL_MASK: 'SYS_PARTIAL_2_2',
  LAST4: 'SYS_LAST4',
  FIRST4: 'SYS_FIRST4',
  EMAIL_MASK: 'SYS_EMAIL_MASK',
  CUSTOM_PATTERN: 'SYS_CUSTOM_DIGITS_KEEP4',
};

export interface DefenseActorContext {
  userId: number;
  username: string;
  requestId: string | null;
  sourceIp: string | null;
}

function validateProposalAgainstMaskLensRules(input: {
  connectionId: string;
  targetRoleName: string;
  targetTableName: string;
  targetColumnName: string;
  recommendedAccessType: 'MASK' | 'DENY';
  recommendedStrategyType: MaskingStrategyType;
}) {
  let adapter;
  try {
    adapter = resolveAllowlistedAdapter(input.connectionId);
  } catch (err) {
    throw new InvalidInputError(
      err instanceof DatabaseAdapterError
        ? err.message
        : `Invalid connectionId "${input.connectionId}".`
    );
  }

  const connectionId = adapter.getConnectionId();
  const schemaName = adapter.getDefaultSchema();

  const role = findRoleByName(input.targetRoleName.trim());
  if (!role) {
    throw new ResourceNotFoundError(`Target RBAC role "${input.targetRoleName}" does not exist.`);
  }
  if (role.name.toUpperCase() === 'ADMIN') {
    throw new ForbiddenError('SentinelAI cannot target or alter ADMIN role privileges.');
  }

  const column = findColumnContextByIdentity({
    sourceId: connectionId,
    schemaName,
    tableName: input.targetTableName.trim(),
    columnName: input.targetColumnName.trim(),
  });
  if (!column) {
    throw new ResourceNotFoundError(
      `Column classification record "${connectionId}.${schemaName}.${input.targetTableName}.${input.targetColumnName}" not found.`
    );
  }

  // Enforce Quarantine & Unapproved classification invariants strictly
  if (column.isQuarantined || column.currentClassification === 'QUARANTINED') {
    throw new ScanConflictError(
      `Cannot generate permissive defense policy: "${column.tableName}.${column.columnName}" is QUARANTINED.`
    );
  }
  if (column.reviewStatus !== 'APPROVED' && column.reviewStatus !== 'CHANGED') {
    throw new ScanConflictError(
      `Column "${column.tableName}.${column.columnName}" reviewStatus is "${column.reviewStatus}" and must be approved first.`
    );
  }

  const existingActive = findConflictingActivePolicy(role.id, column.id);
  if (existingActive && existingActive.accessType === 'DENY') {
    throw new ScanConflictError(
      `Existing active policy "${existingActive.policyName}" already enforces DENY; AI cannot weaken DENY.`
    );
  }

  let maskingStrategyId: number | null = null;
  let strategyRecord = null;
  if (input.recommendedAccessType === 'MASK') {
    const strategies = findAllStrategies();
    const targetName = STRATEGY_NAME_BY_TYPE[input.recommendedStrategyType];
    strategyRecord =
      strategies.find((s) => s.strategyName === targetName) ??
      strategies.find((s) => s.strategyType === input.recommendedStrategyType) ??
      null;

    if (!strategyRecord) {
      throw new ResourceNotFoundError(
        `No valid MaskLens masking strategy found for "${input.recommendedStrategyType}".`
      );
    }
    maskingStrategyId = strategyRecord.id;
  }

  return {
    connectionId,
    schemaName,
    role,
    column,
    existingActive,
    maskingStrategyId,
    strategyRecord,
  };
}

/**
 * Steps 1–4 of Defense & Human Approval:
 * Validates recommendation against MaskLens rules, runs non-mutating simulation,
 * and saves a PENDING_APPROVAL draft requiring authenticated ADMIN sign-off.
 */
export function createDefenseApprovalDraft(params: {
  recommendation: DefenseDraftOutput;
  reproducedScenario?: RedTeamScenarioProposal | null;
  sourceModel: string;
  actor: DefenseActorContext;
}): SentinelDefenseDraftRecord {
  const resolved = validateProposalAgainstMaskLensRules({
    connectionId: params.recommendation.targetConnectionId,
    targetRoleName: params.recommendation.targetRoleName,
    targetTableName: params.recommendation.targetTableName,
    targetColumnName: params.recommendation.targetColumnName,
    recommendedAccessType: params.recommendation.recommendedAccessType,
    recommendedStrategyType: params.recommendation.recommendedStrategyType,
  });

  // Non-mutating current vs simulated policy evaluation
  const currentPolicies = findPolicies({
    columnClassificationId: resolved.column.id,
    policyStatus: 'ACTIVE',
  });

  const beforeDecision = evaluatePolicyDecision({
    user: {
      userId: 999999,
      username: `sim_${resolved.role.name.toLowerCase()}`,
      accountStatus: 'ACTIVE',
    },
    sourceId: resolved.connectionId,
    schemaName: resolved.schemaName,
    tableName: resolved.column.tableName,
    columnName: resolved.column.columnName,
    column: resolved.column,
    effectiveRoles: [{ id: resolved.role.id, name: resolved.role.name }],
    candidatePolicies: currentPolicies,
  });

  const simulatedPolicy: MaskingPolicyRecord = {
    id: resolved.existingActive?.id ?? 999999,
    policyName: `SIM_SENTINEL_${resolved.role.name}_${resolved.column.tableName}_${resolved.column.columnName}`,
    description: params.recommendation.summary,
    roleId: resolved.role.id,
    roleName: resolved.role.name,
    columnClassificationId: resolved.column.id,
    connectionId: resolved.connectionId,
    schemaName: resolved.schemaName,
    tableName: resolved.column.tableName,
    columnName: resolved.column.columnName,
    accessType: params.recommendation.recommendedAccessType,
    maskingStrategyId: resolved.maskingStrategyId,
    maskingStrategy: resolved.strategyRecord,
    policyStatus: 'ACTIVE',
    priority: 500,
    version: (resolved.existingActive?.version ?? 0) + 1,
    createdBy: 'SENTINEL_AI',
    updatedBy: 'SENTINEL_AI',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const simulatedDecision = evaluatePolicyDecision({
    user: {
      userId: 999999,
      username: `sim_${resolved.role.name.toLowerCase()}`,
      accountStatus: 'ACTIVE',
    },
    sourceId: resolved.connectionId,
    schemaName: resolved.schemaName,
    tableName: resolved.column.tableName,
    columnName: resolved.column.columnName,
    column: resolved.column,
    effectiveRoles: [{ id: resolved.role.id, name: resolved.role.name }],
    candidatePolicies: [simulatedPolicy],
  });

  let simulatedScenarioReplay: RedTeamScenarioExecutionResult | null = null;
  if (params.reproducedScenario) {
    simulatedScenarioReplay = executeDeterministicRedTeamScenario({
      connectionId: resolved.connectionId,
      scenario: params.reproducedScenario,
      overridePolicies: [simulatedPolicy],
    });
  }

  const draft = insertDefenseDraft({
    title: params.recommendation.title,
    summary: params.recommendation.summary,
    connectionId: resolved.connectionId,
    schemaName: resolved.schemaName,
    tableName: resolved.column.tableName,
    columnName: resolved.column.columnName,
    columnClassificationId: resolved.column.id,
    roleId: resolved.role.id,
    roleName: resolved.role.name,
    recommendedAccessType: params.recommendation.recommendedAccessType,
    recommendedStrategyType: params.recommendation.recommendedStrategyType,
    maskingStrategyId: resolved.maskingStrategyId,
    evidenceSummary: params.recommendation.evidenceSummary,
    expectedImpact: params.recommendation.expectedImpact,
    reproducedScenario: (params.reproducedScenario as unknown as Record<string, unknown>) ?? null,
    simulationResult: {
      nonMutatingSimulation: true,
      beforeDecision: beforeDecision.decision,
      afterDecision: simulatedDecision.decision,
      afterStrategy: simulatedDecision.maskingStrategy?.name ?? null,
      syntheticReplayAttackBlocked: simulatedScenarioReplay
        ? !simulatedScenarioReplay.attackSucceeded
        : null,
    },
    sourceModel: params.sourceModel,
    createdByUserId: params.actor.userId,
    createdByUsername: params.actor.username,
  });

  recordCriticalAuditEvent({
    actorUserId: params.actor.userId,
    eventType: 'POLICY',
    action: 'SENTINEL_DEFENSE_DRAFT_CREATED',
    resourceType: 'SENTINEL_DRAFT',
    resourceId: String(draft.id),
    outcome: 'SUCCESS',
    requestId: params.actor.requestId,
    sourceIp: params.actor.sourceIp,
    metadata: {
      connectionId: draft.connectionId,
      tableName: draft.tableName,
      columnName: draft.columnName,
      roleName: draft.roleName,
      recommendedAccessType: draft.recommendedAccessType,
      sourceModel: draft.sourceModel,
    },
  });

  return draft;
}

export function listDefenseApprovalDrafts(
  status?: SentinelDraftStatus
): SentinelDefenseDraftRecord[] {
  return listDefenseDrafts(status);
}

/**
 * Steps 5–10 of Defense & Human Approval:
 * Requires authenticated ADMIN approval (never AI self-approval), revalidates DB/classification/policy state,
 * applies via the Stage 8 Universal Policy Engine, replays the synthetic test deterministically,
 * verifies remediation, and writes immutable audit chain records.
 */
export function approveAndApplyDefenseDraft(params: {
  draftId: number;
  approvalReason: string;
  actor: DefenseActorContext;
}): {
  draft: SentinelDefenseDraftRecord;
  appliedPolicy: MaskingPolicyRecord;
  replayVerification: RedTeamScenarioExecutionResult | null;
} {
  if (params.actor.username.toUpperCase() === 'SENTINEL_AI') {
    throw new ForbiddenError('AI agents cannot self-approve security defense drafts.');
  }

  const actorRoles = findEffectiveRolesForUser(params.actor.userId);
  const isAdmin = actorRoles.some((r) => r.name.toUpperCase() === 'ADMIN');
  if (!isAdmin) {
    throw new ForbiddenError(
      'Authenticated ADMIN role is required to approve Sentinel defense drafts.'
    );
  }

  const draft = findDefenseDraftById(params.draftId);
  if (draft.status !== 'PENDING_APPROVAL') {
    throw new ScanConflictError(`Defense draft ${draft.id} is already "${draft.status}".`);
  }

  // Step 6: Revalidate current DB, classification, quarantine & active policy state
  const currentCol = findColumnContextById(draft.columnClassificationId);
  if (!currentCol) {
    throw new ResourceNotFoundError('Associated column classification no longer exists.');
  }
  if (currentCol.isQuarantined || currentCol.currentClassification === 'QUARANTINED') {
    throw new ScanConflictError(
      `Cannot apply defense policy: "${currentCol.tableName}.${currentCol.columnName}" is currently QUARANTINED.`
    );
  }
  if (currentCol.reviewStatus !== 'APPROVED' && currentCol.reviewStatus !== 'CHANGED') {
    throw new ScanConflictError(
      `Cannot apply defense policy: column reviewStatus changed to "${currentCol.reviewStatus}".`
    );
  }

  const existingActive = findConflictingActivePolicy(draft.roleId, draft.columnClassificationId);
  if (existingActive && existingActive.accessType === 'DENY') {
    throw new ScanConflictError(
      `Cannot overwrite existing DENY policy "${existingActive.policyName}".`
    );
  }

  // Step 7: Apply through the Stage 8 Universal Policy Engine
  let appliedPolicy: MaskingPolicyRecord;
  const policyActor = {
    userId: params.actor.userId,
    username: params.actor.username,
  };

  if (existingActive) {
    appliedPolicy = updateMaskingPolicy({
      id: existingActive.id,
      accessType: draft.recommendedAccessType,
      maskingStrategyId: draft.maskingStrategyId,
      changeReason: `SentinelAI approved remediation (#${draft.id}): ${params.approvalReason}`,
      actor: policyActor,
    });
  } else {
    const policyName =
      `SENTINEL_DEF_${draft.id}_${draft.roleName}_${draft.tableName}_${draft.columnName}`.slice(
        0,
        78
      );
    const created = createMaskingPolicy({
      policyName,
      description: draft.summary,
      connectionId: draft.connectionId,
      roleId: draft.roleId,
      columnClassificationId: draft.columnClassificationId,
      accessType: draft.recommendedAccessType,
      maskingStrategyId: draft.maskingStrategyId,
      policyStatus: 'DRAFT',
      priority: 500,
      changeReason: `SentinelAI approved remediation (#${draft.id}): ${params.approvalReason}`,
      actor: policyActor,
    });
    appliedPolicy = activateMaskingPolicy({
      id: created.id,
      changeReason: `Activated via Admin approval of SentinelAI draft #${draft.id}`,
      actor: policyActor,
    });
  }

  // Step 8 & 9: Replay the original synthetic test and verify remediation
  let replayVerification: RedTeamScenarioExecutionResult | null = null;
  let verifiedOk = true;
  if (draft.reproducedScenario) {
    const scenario = draft.reproducedScenario as unknown as RedTeamScenarioProposal;
    replayVerification = executeDeterministicRedTeamScenario({
      connectionId: draft.connectionId,
      scenario,
    });
    verifiedOk = !replayVerification.attackSucceeded;
  }

  const finalStatus: SentinelDraftStatus = verifiedOk
    ? 'APPROVED_AND_VERIFIED'
    : 'VERIFICATION_FAILED';

  const updatedDraft = updateDefenseDraftDecision({
    id: draft.id,
    status: finalStatus,
    appliedPolicyId: appliedPolicy.id,
    replayResult: (replayVerification as unknown as Record<string, unknown>) ?? {
      verifiedPolicyId: appliedPolicy.id,
      syntheticReplaySkipped: true,
    },
    reviewedByUserId: params.actor.userId,
    reviewedByUsername: params.actor.username,
    reviewReason: params.approvalReason,
  });

  // Step 10: Write approved action & verification result to tamper-evident audit chain
  recordCriticalAuditEvent({
    actorUserId: params.actor.userId,
    eventType: 'POLICY',
    action: 'SENTINEL_DEFENSE_APPROVED_AND_VERIFIED',
    resourceType: 'SENTINEL_DRAFT',
    resourceId: String(draft.id),
    outcome: verifiedOk ? 'SUCCESS' : 'FAILURE',
    requestId: params.actor.requestId,
    sourceIp: params.actor.sourceIp,
    metadata: {
      appliedPolicyId: appliedPolicy.id,
      appliedPolicyName: appliedPolicy.policyName,
      accessType: appliedPolicy.accessType,
      remediatedVerified: verifiedOk,
      replayStatus: replayVerification?.status ?? 'POLICY_APPLIED',
    },
  });

  return {
    draft: updatedDraft,
    appliedPolicy,
    replayVerification,
  };
}

export function rejectDefenseDraft(params: {
  draftId: number;
  rejectionReason: string;
  actor: DefenseActorContext;
}): SentinelDefenseDraftRecord {
  const actorRoles = findEffectiveRolesForUser(params.actor.userId);
  const isAdmin = actorRoles.some((r) => r.name.toUpperCase() === 'ADMIN');
  if (!isAdmin) {
    throw new ForbiddenError(
      'Authenticated ADMIN role is required to reject Sentinel defense drafts.'
    );
  }

  const draft = findDefenseDraftById(params.draftId);
  if (draft.status !== 'PENDING_APPROVAL') {
    throw new ScanConflictError(`Defense draft ${draft.id} is already "${draft.status}".`);
  }

  const updated = updateDefenseDraftDecision({
    id: draft.id,
    status: 'REJECTED',
    appliedPolicyId: null,
    replayResult: null,
    reviewedByUserId: params.actor.userId,
    reviewedByUsername: params.actor.username,
    reviewReason: params.rejectionReason,
  });

  recordCriticalAuditEvent({
    actorUserId: params.actor.userId,
    eventType: 'POLICY',
    action: 'SENTINEL_DEFENSE_REJECTED',
    resourceType: 'SENTINEL_DRAFT',
    resourceId: String(draft.id),
    outcome: 'REJECTED',
    requestId: params.actor.requestId,
    sourceIp: params.actor.sourceIp,
    metadata: {
      connectionId: draft.connectionId,
      tableName: draft.tableName,
      columnName: draft.columnName,
    },
  });

  return updated;
}
