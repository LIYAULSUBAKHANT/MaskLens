import {
  InvalidInputError,
  ResourceNotFoundError,
  ScanConflictError,
} from '../../services/schema-scanner.service';
import {
  findActiveTemporaryGrantForUserColumn,
  syncExpiredGrantsTransaction,
} from '../access-requests/access-requests.repository';
import { findAuthUserById } from '../auth/auth.repository';
import { findRoleById } from '../rbac/rbac.repository';
import { validateStrategyConfiguration } from './masking-strategy.engine';
import {
  buildExplainMyMaskResponse,
  evaluatePolicyDecision,
} from './policy-evaluation.engine';
import {
  changePolicyStatusTransaction,
  createPolicyTransaction,
  createStrategyTransaction,
  findAllStrategies,
  findColumnContextById,
  findColumnContextByIdentity,
  findConflictingActivePolicy,
  findEffectiveRolesForUser,
  findPolicies,
  findPolicyAuditEvents,
  findPolicyById,
  findPolicyByName,
  findPolicyVersions,
  findStrategyById,
  findStrategyByName,
  updatePolicyTransaction,
  updateStrategyTransaction,
} from './policy.repository';
import {
  AccessType,
  ExplainMyMaskResponse,
  MaskingPolicyRecord,
  MaskingStrategyRecord,
  MaskingStrategyType,
  PolicyAuditEventRecord,
  PolicyColumnContext,
  PolicyDecision,
  PolicyStatus,
  PolicyVersionRecord,
} from './policy.types';

const STRATEGY_NAME_REGEX = /^[A-Z0-9_]{2,64}$/;
const POLICY_NAME_REGEX = /^[A-Za-z0-9_.-]{3,80}$/;

export interface PolicyActorContext {
  userId: number;
  username: string;
}

function isColumnApprovedAndNotQuarantined(col: PolicyColumnContext): boolean {
  if (col.isQuarantined || col.currentClassification === 'QUARANTINED') {
    return false;
  }
  return col.reviewStatus === 'APPROVED' || col.reviewStatus === 'CHANGED';
}

export function listMaskingStrategies(): MaskingStrategyRecord[] {
  return findAllStrategies();
}

export function getMaskingStrategyById(id: number): MaskingStrategyRecord {
  if (!Number.isInteger(id) || id <= 0) {
    throw new InvalidInputError('Invalid strategy id. Expected a positive integer.');
  }
  const strategy = findStrategyById(id);
  if (!strategy) {
    throw new ResourceNotFoundError(`Masking strategy ${id} was not found.`);
  }
  return strategy;
}

export function createMaskingStrategy(input: {
  strategyName: string;
  strategyType: MaskingStrategyType;
  configuration: unknown;
  description?: string;
  actor: PolicyActorContext;
}): MaskingStrategyRecord {
  const normalizedName = input.strategyName.trim().toUpperCase();
  if (!STRATEGY_NAME_REGEX.test(normalizedName)) {
    throw new InvalidInputError(
      'strategyName must be 2–64 characters using uppercase letters, digits, or underscores.'
    );
  }

  if (findStrategyByName(normalizedName)) {
    throw new ScanConflictError(`Masking strategy "${normalizedName}" already exists.`);
  }

  const validatedConfig = validateStrategyConfiguration(input.strategyType, input.configuration);
  const description = (input.description ?? '').trim();
  if (description.length > 300) {
    throw new InvalidInputError('Strategy description must not exceed 300 characters.');
  }

  return createStrategyTransaction({
    strategyName: normalizedName,
    strategyType: input.strategyType,
    configuration: validatedConfig,
    description,
    actorId: input.actor.userId,
    actorUsername: input.actor.username,
  });
}

export function updateMaskingStrategy(input: {
  id: number;
  strategyName?: string;
  configuration?: unknown;
  description?: string;
  actor: PolicyActorContext;
}): MaskingStrategyRecord {
  const existing = getMaskingStrategyById(input.id);

  let nextName = existing.strategyName;
  if (typeof input.strategyName === 'string' && input.strategyName.trim().length > 0) {
    const candidate = input.strategyName.trim().toUpperCase();
    if (!STRATEGY_NAME_REGEX.test(candidate)) {
      throw new InvalidInputError(
        'strategyName must be 2–64 characters using uppercase letters, digits, or underscores.'
      );
    }
    if (existing.isSystem && candidate !== existing.strategyName.toUpperCase()) {
      throw new ScanConflictError(`System strategy "${existing.strategyName}" cannot be renamed.`);
    }
    const duplicate = findStrategyByName(candidate);
    if (duplicate && duplicate.id !== existing.id) {
      throw new ScanConflictError(`Masking strategy "${candidate}" already exists.`);
    }
    nextName = candidate;
  }

  const nextConfig =
    input.configuration !== undefined
      ? validateStrategyConfiguration(existing.strategyType, input.configuration)
      : existing.configuration;

  const nextDescription =
    typeof input.description === 'string' ? input.description.trim() : existing.description;
  if (nextDescription.length > 300) {
    throw new InvalidInputError('Strategy description must not exceed 300 characters.');
  }

  return updateStrategyTransaction({
    strategyId: existing.id,
    strategyName: nextName,
    configuration: nextConfig,
    description: nextDescription,
    actorId: input.actor.userId,
    actorUsername: input.actor.username,
  });
}

export function listMaskingPolicies(filter: {
  connectionId?: string;
  roleId?: number;
  columnClassificationId?: number;
  policyStatus?: PolicyStatus;
  accessType?: AccessType;
  tableName?: string;
}): MaskingPolicyRecord[] {
  return findPolicies(filter);
}

export function getMaskingPolicyById(id: number): MaskingPolicyRecord {
  if (!Number.isInteger(id) || id <= 0) {
    throw new InvalidInputError('Invalid policy id. Expected a positive integer.');
  }
  const policy = findPolicyById(id);
  if (!policy) {
    throw new ResourceNotFoundError(`Masking policy ${id} was not found.`);
  }
  return policy;
}

function validateStrategyBinding(
  accessType: AccessType,
  rawStrategyId: number | null | undefined
): number | null {
  if (accessType === 'MASK') {
    if (rawStrategyId === undefined || rawStrategyId === null || !Number.isInteger(rawStrategyId) || rawStrategyId <= 0) {
      throw new InvalidInputError('maskingStrategyId is required when accessType is MASK.');
    }
    const strategy = findStrategyById(rawStrategyId);
    if (!strategy) {
      throw new ResourceNotFoundError(`Masking strategy ${rawStrategyId} was not found.`);
    }
    validateStrategyConfiguration(strategy.strategyType, strategy.configuration);
    return strategy.id;
  }

  return null;
}

export function createMaskingPolicy(input: {
  policyName: string;
  description?: string;
  connectionId?: string;
  roleId: number;
  columnClassificationId: number;
  accessType: AccessType;
  maskingStrategyId?: number | null;
  policyStatus?: PolicyStatus;
  priority?: number;
  changeReason?: string;
  actor: PolicyActorContext;
}): MaskingPolicyRecord {
  const policyName = input.policyName.trim();
  if (!POLICY_NAME_REGEX.test(policyName)) {
    throw new InvalidInputError(
      'policyName must be 3–80 characters using letters, digits, underscores, dots, or hyphens.'
    );
  }

  if (findPolicyByName(policyName)) {
    throw new ScanConflictError(`Policy "${policyName}" already exists.`);
  }

  if (!Number.isInteger(input.roleId) || input.roleId <= 0) {
    throw new InvalidInputError('Valid roleId is required.');
  }
  const role = findRoleById(input.roleId);
  if (!role) {
    throw new ResourceNotFoundError(`RBAC role ${input.roleId} was not found.`);
  }

  if (!Number.isInteger(input.columnClassificationId) || input.columnClassificationId <= 0) {
    throw new InvalidInputError('Valid columnClassificationId is required.');
  }
  const column = findColumnContextById(input.columnClassificationId);
  if (!column) {
    throw new ResourceNotFoundError(
      `Column classification ${input.columnClassificationId} was not found.`
    );
  }
  if (
    input.connectionId &&
    column.connectionId.toLowerCase() !== input.connectionId.trim().toLowerCase()
  ) {
    throw new ScanConflictError(
      `Column classification ${input.columnClassificationId} belongs to "${column.connectionId}", not "${input.connectionId}".`
    );
  }

  const priority = input.priority ?? 100;
  if (!Number.isInteger(priority) || priority < 1 || priority > 1000) {
    throw new InvalidInputError('priority must be an integer between 1 and 1000.');
  }

  const policyStatus: PolicyStatus = input.policyStatus ?? 'DRAFT';
  const strategyId = validateStrategyBinding(input.accessType, input.maskingStrategyId);
  const columnApproved = isColumnApprovedAndNotQuarantined(column);

  if (input.accessType === 'ALLOW' && !columnApproved) {
    throw new ScanConflictError(
      `Quarantined or unapproved column ${column.tableName}.${column.columnName} cannot receive an ALLOW policy.`
    );
  }

  if (policyStatus === 'ACTIVE' && input.accessType === 'MASK' && !columnApproved) {
    throw new ScanConflictError(
      `Cannot activate permissive MASK policy for quarantined or unapproved column ${column.tableName}.${column.columnName}.`
    );
  }

  if (policyStatus === 'ACTIVE') {
    const conflict = findConflictingActivePolicy(role.id, column.id);
    if (conflict) {
      throw new ScanConflictError(
        `An ACTIVE policy ("${conflict.policyName}") already exists for role ${role.name} on ${column.tableName}.${column.columnName}.`
      );
    }
  }

  const description = (input.description ?? '').trim();
  const changeReason = (input.changeReason ?? 'Initial policy creation').trim();
  if (changeReason.length < 3) {
    throw new InvalidInputError('changeReason must be at least 3 characters.');
  }

  return createPolicyTransaction({
    policyName,
    description,
    roleId: role.id,
    columnClassificationId: column.id,
    accessType: input.accessType,
    maskingStrategyId: strategyId,
    policyStatus,
    priority,
    changeReason,
    actorId: input.actor.userId,
    actorUsername: input.actor.username,
  });
}

export function updateMaskingPolicy(input: {
  id: number;
  policyName?: string;
  description?: string;
  accessType?: AccessType;
  maskingStrategyId?: number | null;
  priority?: number;
  changeReason: string;
  actor: PolicyActorContext;
}): MaskingPolicyRecord {
  const existing = getMaskingPolicyById(input.id);

  const changeReason = input.changeReason.trim();
  if (changeReason.length < 3) {
    throw new InvalidInputError('changeReason (minimum 3 characters) is required for policy updates.');
  }

  let nextName = existing.policyName;
  if (typeof input.policyName === 'string' && input.policyName.trim().length > 0) {
    const candidate = input.policyName.trim();
    if (!POLICY_NAME_REGEX.test(candidate)) {
      throw new InvalidInputError(
        'policyName must be 3–80 characters using letters, digits, underscores, dots, or hyphens.'
      );
    }
    const duplicate = findPolicyByName(candidate);
    if (duplicate && duplicate.id !== existing.id) {
      throw new ScanConflictError(`Policy "${candidate}" already exists.`);
    }
    nextName = candidate;
  }

  const nextAccessType = input.accessType ?? existing.accessType;
  const candidateStrategyId =
    input.maskingStrategyId !== undefined ? input.maskingStrategyId : existing.maskingStrategyId;
  const nextStrategyId = validateStrategyBinding(nextAccessType, candidateStrategyId);

  const nextPriority = input.priority ?? existing.priority;
  if (!Number.isInteger(nextPriority) || nextPriority < 1 || nextPriority > 1000) {
    throw new InvalidInputError('priority must be an integer between 1 and 1000.');
  }

  const column = findColumnContextById(existing.columnClassificationId);
  if (!column) {
    throw new ResourceNotFoundError('Associated column classification record was not found.');
  }

  const columnApproved = isColumnApprovedAndNotQuarantined(column);
  if (nextAccessType === 'ALLOW' && !columnApproved) {
    throw new ScanConflictError(
      `Quarantined or unapproved column ${column.tableName}.${column.columnName} cannot receive an ALLOW policy.`
    );
  }
  if (existing.policyStatus === 'ACTIVE' && nextAccessType === 'MASK' && !columnApproved) {
    throw new ScanConflictError(
      `Cannot hold an ACTIVE MASK policy on quarantined or unapproved column ${column.tableName}.${column.columnName}.`
    );
  }

  const nextDescription =
    typeof input.description === 'string' ? input.description.trim() : existing.description;

  return updatePolicyTransaction({
    policyId: existing.id,
    previousPolicy: existing,
    policyName: nextName,
    description: nextDescription,
    accessType: nextAccessType,
    maskingStrategyId: nextStrategyId,
    priority: nextPriority,
    changeReason,
    actorId: input.actor.userId,
    actorUsername: input.actor.username,
  });
}

export function activateMaskingPolicy(input: {
  id: number;
  changeReason?: string;
  actor: PolicyActorContext;
}): MaskingPolicyRecord {
  const existing = getMaskingPolicyById(input.id);

  if (existing.policyStatus === 'ACTIVE') {
    throw new ScanConflictError(`Policy "${existing.policyName}" is already ACTIVE.`);
  }

  const column = findColumnContextById(existing.columnClassificationId);
  if (!column) {
    throw new ResourceNotFoundError('Associated column classification record was not found.');
  }

  if (
    (existing.accessType === 'ALLOW' || existing.accessType === 'MASK') &&
    !isColumnApprovedAndNotQuarantined(column)
  ) {
    throw new ScanConflictError(
      `Cannot activate ${existing.accessType} policy while ${column.tableName}.${column.columnName} is quarantined or unapproved.`
    );
  }

  if (existing.accessType === 'MASK') {
    validateStrategyBinding('MASK', existing.maskingStrategyId);
  }

  const conflict = findConflictingActivePolicy(
    existing.roleId,
    existing.columnClassificationId,
    existing.id
  );
  if (conflict) {
    throw new ScanConflictError(
      `An ACTIVE policy ("${conflict.policyName}") already exists for role ${existing.roleName} on ${existing.tableName}.${existing.columnName}.`
    );
  }

  const changeReason = (input.changeReason ?? 'Policy activated').trim();
  if (changeReason.length < 3) {
    throw new InvalidInputError('changeReason must be at least 3 characters.');
  }

  return changePolicyStatusTransaction({
    policyId: existing.id,
    previousPolicy: existing,
    nextStatus: 'ACTIVE',
    action: 'POLICY_ACTIVATED',
    changeReason,
    actorId: input.actor.userId,
    actorUsername: input.actor.username,
  });
}

export function deactivateMaskingPolicy(input: {
  id: number;
  changeReason?: string;
  actor: PolicyActorContext;
}): MaskingPolicyRecord {
  const existing = getMaskingPolicyById(input.id);

  if (existing.policyStatus === 'DISABLED') {
    throw new ScanConflictError(`Policy "${existing.policyName}" is already DISABLED.`);
  }

  const changeReason = (input.changeReason ?? 'Policy deactivated').trim();
  if (changeReason.length < 3) {
    throw new InvalidInputError('changeReason must be at least 3 characters.');
  }

  return changePolicyStatusTransaction({
    policyId: existing.id,
    previousPolicy: existing,
    nextStatus: 'DISABLED',
    action: 'POLICY_DEACTIVATED',
    changeReason,
    actorId: input.actor.userId,
    actorUsername: input.actor.username,
  });
}

export function getPolicyVersionHistory(policyId: number): PolicyVersionRecord[] {
  getMaskingPolicyById(policyId);
  return findPolicyVersions(policyId);
}

export function listPolicyAuditEvents(rawLimit?: number): PolicyAuditEventRecord[] {
  const limit =
    rawLimit !== undefined && Number.isInteger(rawLimit) && rawLimit > 0 && rawLimit <= 500
      ? rawLimit
      : 100;
  return findPolicyAuditEvents(limit);
}

export function evaluateAuthenticatedPolicyAccess(input: {
  authenticatedUserId: number;
  columnClassificationId?: number;
  sourceId?: string;
  schemaName?: string;
  tableName?: string;
  columnName?: string;
}): {
  decision: PolicyDecision;
  explain: ExplainMyMaskResponse;
} {
  const userRow = findAuthUserById(input.authenticatedUserId);
  const effectiveRoles = userRow ? findEffectiveRolesForUser(userRow.id) : [];

  let column: PolicyColumnContext | null;
  let resolvedSourceId = (input.sourceId ?? 'saffron_bank').trim() || 'saffron_bank';
  let resolvedSchemaName = (input.schemaName ?? 'main').trim() || 'main';
  let resolvedTableName = (input.tableName ?? '').trim();
  let resolvedColumnName = (input.columnName ?? '').trim();

  if (input.columnClassificationId !== undefined) {
    if (!Number.isInteger(input.columnClassificationId) || input.columnClassificationId <= 0) {
      throw new InvalidInputError('columnClassificationId must be a positive integer.');
    }
    column = findColumnContextById(input.columnClassificationId);
    if (column) {
      if (
        input.sourceId &&
        column.connectionId.toLowerCase() !== input.sourceId.trim().toLowerCase()
      ) {
        throw new InvalidInputError(
          `columnClassificationId ${input.columnClassificationId} belongs to "${column.connectionId}", not "${input.sourceId}".`
        );
      }
      resolvedSourceId = column.connectionId;
      resolvedSchemaName = column.schemaName;
      resolvedTableName = column.tableName;
      resolvedColumnName = column.columnName;
    } else if (!resolvedTableName || !resolvedColumnName) {
      resolvedTableName = resolvedTableName || `classification#${input.columnClassificationId}`;
      resolvedColumnName = resolvedColumnName || 'unknown';
    }
  } else {
    if (!resolvedTableName || !resolvedColumnName) {
      throw new InvalidInputError(
        'Either columnClassificationId or both tableName and columnName are required.'
      );
    }
    column = findColumnContextByIdentity({
      sourceId: resolvedSourceId,
      schemaName: resolvedSchemaName,
      tableName: resolvedTableName,
      columnName: resolvedColumnName,
    });
  }

  const candidatePolicies = column
    ? findPolicies({
        columnClassificationId: column.id,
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
    sourceId: resolvedSourceId,
    schemaName: resolvedSchemaName,
    tableName: resolvedTableName,
    columnName: resolvedColumnName,
    column,
    effectiveRoles,
    candidatePolicies,
  });

  const decision = applyTemporaryAccessGrantIfEligible(
    baseDecision,
    userRow ? userRow.id : null,
    column
  );

  return {
    decision,
    explain: buildExplainMyMaskResponse(decision),
  };
}

/**
 * Applies an active, unexpired, non-revoked temporary access grant ONLY when Stage 8 base
 * evaluation permits masked access (`MASK`) on an approved, non-quarantined column for an active user.
 *
 * NEVER overrides DENY, QUARANTINED, UNAPPROVED_CLASSIFICATION, missing policies, or inactive users.
 */
export function applyTemporaryAccessGrantIfEligible(
  baseDecision: PolicyDecision,
  userId: number | null,
  column: PolicyColumnContext | null,
  nowIso = new Date().toISOString()
): PolicyDecision {
  if (!userId || !column) {
    return baseDecision;
  }

  // Strictly enforce non-override invariants
  if (baseDecision.decision !== 'MASK') {
    return baseDecision;
  }
  if (!isColumnApprovedAndNotQuarantined(column)) {
    return baseDecision;
  }

  // Sync elapsed grants lazily on access check so expired status & audit events remain accurate
  syncExpiredGrantsTransaction(nowIso);

  const activeGrant = findActiveTemporaryGrantForUserColumn(userId, column.id, nowIso);
  if (!activeGrant || activeGrant.accessLevel !== 'ALLOW') {
    return baseDecision;
  }

  return {
    ...baseDecision,
    decision: 'ALLOW',
    maskingStrategy: undefined,
    reasonCode: 'ACTIVE_ALLOW_POLICY',
    temporaryGrantId: activeGrant.id,
    temporaryGrantExpiresAt: activeGrant.expiresAt,
    explanation: `Temporary approved access grant (#${activeGrant.id}, expires ${activeGrant.expiresAt}) elevates ${baseDecision.roleName} MASK policy to ALLOW for this approved column.`,
  };
}
