import { Request, Response } from 'express';
import {
  InvalidInputError,
  ResourceNotFoundError,
  ScanConflictError,
} from '../../services/schema-scanner.service';
import { ForbiddenError, UnauthorizedError } from '../auth/auth.service';
import {
  activateMaskingPolicy,
  createMaskingPolicy,
  createMaskingStrategy,
  deactivateMaskingPolicy,
  evaluateAuthenticatedPolicyAccess,
  getMaskingPolicyById,
  getMaskingStrategyById,
  getPolicyVersionHistory,
  listMaskingPolicies,
  listMaskingStrategies,
  listPolicyAuditEvents,
  PolicyActorContext,
  updateMaskingPolicy,
  updateMaskingStrategy,
} from './policy.service';
import {
  AccessType,
  MaskingStrategyType,
  PolicyStatus,
} from './policy.types';

const VALID_ACCESS_TYPES = new Set<AccessType>(['ALLOW', 'MASK', 'DENY']);
const VALID_POLICY_STATUSES = new Set<PolicyStatus>(['DRAFT', 'ACTIVE', 'DISABLED']);
const VALID_STRATEGY_TYPES = new Set<MaskingStrategyType>([
  'FULL_MASK',
  'PARTIAL_MASK',
  'LAST4',
  'FIRST4',
  'EMAIL_MASK',
  'CUSTOM_PATTERN',
]);

function handlePolicyError(err: unknown, res: Response): void {
  if (err instanceof InvalidInputError) {
    res.status(400).json({ success: false, message: err.message });
    return;
  }
  if (err instanceof UnauthorizedError) {
    res.status(401).json({ success: false, message: err.message });
    return;
  }
  if (err instanceof ForbiddenError) {
    res.status(403).json({ success: false, message: err.message });
    return;
  }
  if (err instanceof ResourceNotFoundError) {
    res.status(404).json({ success: false, message: err.message });
    return;
  }
  if (err instanceof ScanConflictError) {
    res.status(409).json({ success: false, message: err.message });
    return;
  }

  const safeMsg = err instanceof Error ? err.message : 'Unexpected policy error';
  console.error(`[MaskLens] Policy controller error: ${safeMsg}`);
  res.status(500).json({ success: false, message: 'Policy operation failed.' });
}

function requireTrustedActor(req: Request): PolicyActorContext {
  if (!req.authUser) {
    throw new UnauthorizedError('Authentication required.');
  }
  return {
    userId: req.authUser.userId,
    username: req.authUser.username,
  };
}

function parseOptionalPositiveInt(raw: unknown, fieldName: string): number | undefined {
  if (raw === undefined || raw === null || raw === '') {
    return undefined;
  }
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isInteger(num) || num <= 0) {
    throw new InvalidInputError(`${fieldName} must be a positive integer.`);
  }
  return num;
}

export function listStrategiesHandler(_req: Request, res: Response): void {
  try {
    const strategies = listMaskingStrategies();
    res.status(200).json({
      success: true,
      count: strategies.length,
      data: strategies,
    });
  } catch (err) {
    handlePolicyError(err, res);
  }
}

export function getStrategyByIdHandler(req: Request, res: Response): void {
  try {
    const id = Number(req.params.id);
    const strategy = getMaskingStrategyById(id);
    res.status(200).json({
      success: true,
      data: strategy,
    });
  } catch (err) {
    handlePolicyError(err, res);
  }
}

export function createStrategyHandler(req: Request, res: Response): void {
  try {
    const actor = requireTrustedActor(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    if (typeof body.strategyName !== 'string' || !body.strategyName.trim()) {
      throw new InvalidInputError('strategyName is required.');
    }
    if (
      typeof body.strategyType !== 'string' ||
      !VALID_STRATEGY_TYPES.has(body.strategyType as MaskingStrategyType)
    ) {
      throw new InvalidInputError('Valid strategyType is required.');
    }

    const strategy = createMaskingStrategy({
      strategyName: body.strategyName,
      strategyType: body.strategyType as MaskingStrategyType,
      configuration: body.configuration ?? {},
      description: typeof body.description === 'string' ? body.description : '',
      actor,
    });

    res.status(201).json({
      success: true,
      message: 'Masking strategy created',
      data: strategy,
    });
  } catch (err) {
    handlePolicyError(err, res);
  }
}

export function updateStrategyHandler(req: Request, res: Response): void {
  try {
    const actor = requireTrustedActor(req);
    const id = Number(req.params.id);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    const strategy = updateMaskingStrategy({
      id,
      strategyName: typeof body.strategyName === 'string' ? body.strategyName : undefined,
      configuration: body.configuration !== undefined ? body.configuration : undefined,
      description: typeof body.description === 'string' ? body.description : undefined,
      actor,
    });

    res.status(200).json({
      success: true,
      message: 'Masking strategy updated',
      data: strategy,
    });
  } catch (err) {
    handlePolicyError(err, res);
  }
}

export function listPoliciesHandler(req: Request, res: Response): void {
  try {
    const roleId = parseOptionalPositiveInt(req.query.roleId, 'roleId');
    const columnClassificationId = parseOptionalPositiveInt(
      req.query.columnClassificationId,
      'columnClassificationId'
    );

    let policyStatus: PolicyStatus | undefined;
    if (typeof req.query.policyStatus === 'string' && req.query.policyStatus.trim() !== '') {
      const candidate = req.query.policyStatus.trim().toUpperCase() as PolicyStatus;
      if (!VALID_POLICY_STATUSES.has(candidate)) {
        throw new InvalidInputError('Invalid policyStatus filter.');
      }
      policyStatus = candidate;
    }

    let accessType: AccessType | undefined;
    if (typeof req.query.accessType === 'string' && req.query.accessType.trim() !== '') {
      const candidate = req.query.accessType.trim().toUpperCase() as AccessType;
      if (!VALID_ACCESS_TYPES.has(candidate)) {
        throw new InvalidInputError('Invalid accessType filter.');
      }
      accessType = candidate;
    }

    const tableName =
      typeof req.query.tableName === 'string' && req.query.tableName.trim() !== ''
        ? req.query.tableName.trim()
        : undefined;

    const policies = listMaskingPolicies({
      roleId,
      columnClassificationId,
      policyStatus,
      accessType,
      tableName,
    });

    res.status(200).json({
      success: true,
      count: policies.length,
      data: policies,
    });
  } catch (err) {
    handlePolicyError(err, res);
  }
}

export function getPolicyByIdHandler(req: Request, res: Response): void {
  try {
    const id = Number(req.params.id);
    const policy = getMaskingPolicyById(id);
    res.status(200).json({
      success: true,
      data: policy,
    });
  } catch (err) {
    handlePolicyError(err, res);
  }
}

export function createPolicyHandler(req: Request, res: Response): void {
  try {
    const actor = requireTrustedActor(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    if (typeof body.policyName !== 'string' || !body.policyName.trim()) {
      throw new InvalidInputError('policyName is required.');
    }

    const roleId = parseOptionalPositiveInt(body.roleId, 'roleId');
    const columnClassificationId = parseOptionalPositiveInt(
      body.columnClassificationId,
      'columnClassificationId'
    );
    if (!roleId || !columnClassificationId) {
      throw new InvalidInputError('roleId and columnClassificationId are required.');
    }

    const rawAccess = typeof body.accessType === 'string' ? body.accessType.trim().toUpperCase() : '';
    if (!VALID_ACCESS_TYPES.has(rawAccess as AccessType)) {
      throw new InvalidInputError('accessType must be ALLOW, MASK, or DENY.');
    }

    let policyStatus: PolicyStatus | undefined;
    if (body.policyStatus !== undefined) {
      const rawStatus =
        typeof body.policyStatus === 'string' ? body.policyStatus.trim().toUpperCase() : '';
      if (!VALID_POLICY_STATUSES.has(rawStatus as PolicyStatus)) {
        throw new InvalidInputError('policyStatus must be DRAFT, ACTIVE, or DISABLED.');
      }
      policyStatus = rawStatus as PolicyStatus;
    }

    const maskingStrategyId =
      body.maskingStrategyId === null
        ? null
        : parseOptionalPositiveInt(body.maskingStrategyId, 'maskingStrategyId');

    const priority =
      body.priority !== undefined ? Number(body.priority) : undefined;

    const created = createMaskingPolicy({
      policyName: body.policyName,
      description: typeof body.description === 'string' ? body.description : '',
      roleId,
      columnClassificationId,
      accessType: rawAccess as AccessType,
      maskingStrategyId,
      policyStatus,
      priority,
      changeReason: typeof body.changeReason === 'string' ? body.changeReason : undefined,
      actor,
    });

    res.status(201).json({
      success: true,
      message: 'Masking policy created',
      data: created,
    });
  } catch (err) {
    handlePolicyError(err, res);
  }
}

export function updatePolicyHandler(req: Request, res: Response): void {
  try {
    const actor = requireTrustedActor(req);
    const id = Number(req.params.id);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    if (typeof body.changeReason !== 'string' || !body.changeReason.trim()) {
      throw new InvalidInputError('changeReason is required when updating a policy.');
    }

    let accessType: AccessType | undefined;
    if (body.accessType !== undefined) {
      const rawAccess =
        typeof body.accessType === 'string' ? body.accessType.trim().toUpperCase() : '';
      if (!VALID_ACCESS_TYPES.has(rawAccess as AccessType)) {
        throw new InvalidInputError('accessType must be ALLOW, MASK, or DENY.');
      }
      accessType = rawAccess as AccessType;
    }

    const maskingStrategyId =
      body.maskingStrategyId === undefined
        ? undefined
        : body.maskingStrategyId === null
          ? null
          : parseOptionalPositiveInt(body.maskingStrategyId, 'maskingStrategyId');

    const priority = body.priority !== undefined ? Number(body.priority) : undefined;

    const updated = updateMaskingPolicy({
      id,
      policyName: typeof body.policyName === 'string' ? body.policyName : undefined,
      description: typeof body.description === 'string' ? body.description : undefined,
      accessType,
      maskingStrategyId,
      priority,
      changeReason: body.changeReason,
      actor,
    });

    res.status(200).json({
      success: true,
      message: 'Masking policy updated',
      data: updated,
    });
  } catch (err) {
    handlePolicyError(err, res);
  }
}

export function activatePolicyHandler(req: Request, res: Response): void {
  try {
    const actor = requireTrustedActor(req);
    const id = Number(req.params.id);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    const activated = activateMaskingPolicy({
      id,
      changeReason: typeof body.changeReason === 'string' ? body.changeReason : undefined,
      actor,
    });

    res.status(200).json({
      success: true,
      message: 'Masking policy activated',
      data: activated,
    });
  } catch (err) {
    handlePolicyError(err, res);
  }
}

export function deactivatePolicyHandler(req: Request, res: Response): void {
  try {
    const actor = requireTrustedActor(req);
    const id = Number(req.params.id);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    const deactivated = deactivateMaskingPolicy({
      id,
      changeReason: typeof body.changeReason === 'string' ? body.changeReason : undefined,
      actor,
    });

    res.status(200).json({
      success: true,
      message: 'Masking policy deactivated',
      data: deactivated,
    });
  } catch (err) {
    handlePolicyError(err, res);
  }
}

export function getPolicyVersionsHandler(req: Request, res: Response): void {
  try {
    const id = Number(req.params.id);
    const versions = getPolicyVersionHistory(id);
    res.status(200).json({
      success: true,
      count: versions.length,
      data: versions,
    });
  } catch (err) {
    handlePolicyError(err, res);
  }
}

export function listPolicyAuditEventsHandler(req: Request, res: Response): void {
  try {
    const rawLimit = req.query.limit ? Number(req.query.limit) : undefined;
    const events = listPolicyAuditEvents(rawLimit);
    res.status(200).json({
      success: true,
      count: events.length,
      data: events,
    });
  } catch (err) {
    handlePolicyError(err, res);
  }
}

export function evaluatePolicyHandler(req: Request, res: Response): void {
  try {
    const actor = requireTrustedActor(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    // Never trust userId, roleId, or roles in req.body; always evaluate authenticated server identity.
    const columnClassificationId = parseOptionalPositiveInt(
      body.columnClassificationId,
      'columnClassificationId'
    );

    const result = evaluateAuthenticatedPolicyAccess({
      authenticatedUserId: actor.userId,
      columnClassificationId,
      sourceId: typeof body.sourceId === 'string' ? body.sourceId : undefined,
      schemaName: typeof body.schemaName === 'string' ? body.schemaName : undefined,
      tableName: typeof body.tableName === 'string' ? body.tableName : undefined,
      columnName: typeof body.columnName === 'string' ? body.columnName : undefined,
    });

    res.status(200).json({
      success: true,
      data: result.decision,
      explain: result.explain,
    });
  } catch (err) {
    handlePolicyError(err, res);
  }
}
