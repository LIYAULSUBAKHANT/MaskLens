import { computeQueryFingerprint } from '../audit/audit-hash.engine';
import {
  recordBestEffortAuditEvent,
  recordCriticalAuditEvent,
} from '../audit/audit.service';
import { evaluateSingleNonProjectionUsage } from '../inference-protection/inference-protection.engine';
import { enforceQueryInferenceProtection } from '../inference-protection/inference-protection.service';
import { maskResolvedDataset } from '../masking/masking-execution.service';
import { DatabaseAdapter } from '../database-adapters/database-adapter.interface';
import {
  DEFAULT_BANK_CONNECTION_ID,
  resolveAllowlistedAdapter,
} from '../database-adapters/database-adapter.registry';
import {
  AdapterBindValue,
  DatabaseAdapterError,
} from '../database-adapters/database-adapter.types';
import { evaluateAuthenticatedPolicyAccess } from '../policies/policy.service';
import { ExplainMyMaskResponse, PolicyDecision } from '../policies/policy.types';
import { getUserRolesAndPermissions } from '../rbac/rbac.repository';
import {
  executeReadOnlySelectQuery,
  executeReadOnlySelectViaAdapter,
  ReadOnlySqlExecutionOutput,
} from './query-execution.service';
import {
  ParsedSelectQuery,
  QueryGatewayError,
  QueryGatewayResult,
  QueryValidationPolicyEntry,
  QueryValidationResult,
} from './query-gateway.types';
import { resolveQueryMetadata } from './query-metadata-resolver.service';
import {
  validateBindParameters,
  validateParsedSelectAst,
} from './query-validator.service';
import { parseSqlToAst } from './sql-parser.service';

export interface QueryGatewayDependencies {
  executeQuery?: typeof executeReadOnlySelectQuery;
}

function resolveTrustedGatewayAdapter(connectionId?: string): DatabaseAdapter {
  try {
    return resolveAllowlistedAdapter(connectionId);
  } catch (err) {
    if (err instanceof DatabaseAdapterError) {
      throw new QueryGatewayError('UNKNOWN_CONNECTION', err.message, 400);
    }
    throw err;
  }
}

const FULL_SQL_WORKSPACE_ROLES = new Set([
  'ADMIN',
  'ANALYST',
  'DEVELOPER',
  'SECURITY_OFFICER',
]);
const ALLOWED_SUPPORT_WHERE_OPERATORS = new Set(['=', 'LIKE', 'IN', 'AND', 'OR']);
const SUPPORT_MAX_LOOKUP_ROWS = 25;
const MIN_SEARCH_MEANINGFUL_CHARS = 2;

function countMeaningfulSearchChars(value: string): number {
  return value.replace(/[%_]/g, '').trim().length;
}

function validateLikeSearchPatterns(
  parsedSelect: ParsedSelectQuery,
  boundParams: readonly AdapterBindValue[]
): void {
  const likePatterns = parsedSelect.likePatterns ?? [];
  for (const check of likePatterns) {
    const rawPattern =
      check.paramIndex !== null ? boundParams[check.paramIndex] : check.literalPattern;
    if (typeof rawPattern !== 'string' || countMeaningfulSearchChars(rawPattern) < MIN_SEARCH_MEANINGFUL_CHARS) {
      throw new QueryGatewayError(
        'INVALID_PARAMETERS',
        `Search term must contain at least ${MIN_SEARCH_MEANINGFUL_CHARS} non-wildcard characters.`,
        400,
        { clause: check.clause, reasonCode: 'SEARCH_TERM_TOO_SHORT' }
      );
    }
  }
}

function enforceSupportSearchConstraints(
  authenticatedUserId: number,
  parsedSelect: ParsedSelectQuery,
  boundParams: readonly AdapterBindValue[]
): void {
  const { roles } = getUserRolesAndPermissions(authenticatedUserId);
  const normalizedRoles = roles.map((r) => r.trim().toUpperCase());
  const isSupportScoped =
    normalizedRoles.includes('SUPPORT') &&
    !normalizedRoles.some((r) => FULL_SQL_WORKSPACE_ROLES.has(r));

  if (!isSupportScoped) {
    return;
  }

  const hasWhereColumnFilter = parsedSelect.referencedColumns.some((ref) => ref.clause === 'WHERE');
  if (!hasWhereColumnFilter) {
    throw new QueryGatewayError(
      'INVALID_PARAMETERS',
      'Customer lookup requires an explicit WHERE search filter (minimum 2 characters).',
      400,
      { clause: 'WHERE', reasonCode: 'CUSTOMER_SEARCH_REQUIRED' }
    );
  }

  const whereOperators = parsedSelect.whereOperators ?? [];
  if (whereOperators.length === 0) {
    throw new QueryGatewayError(
      'INVALID_PARAMETERS',
      'Customer lookup requires a valid search predicate.',
      400,
      { clause: 'WHERE', reasonCode: 'CUSTOMER_SEARCH_REQUIRED' }
    );
  }

  for (const op of whereOperators) {
    if (!ALLOWED_SUPPORT_WHERE_OPERATORS.has(op)) {
      throw new QueryGatewayError(
        'POLICY_DENIED',
        `Operator "${op}" is not permitted for scoped customer lookup.`,
        403,
        { clause: 'WHERE', reasonCode: 'LOOKUP_OPERATOR_RESTRICTED' }
      );
    }
  }

  if (parsedSelect.requestedLimit === null || parsedSelect.requestedLimit > SUPPORT_MAX_LOOKUP_ROWS) {
    throw new QueryGatewayError(
      'QUERY_LIMIT_EXCEEDED',
      `Customer lookup queries must specify LIMIT between 1 and ${SUPPORT_MAX_LOOKUP_ROWS}.`,
      400,
      { reasonCode: 'LOOKUP_LIMIT_REQUIRED' }
    );
  }

  for (const param of boundParams) {
    if (typeof param === 'string' && countMeaningfulSearchChars(param) < MIN_SEARCH_MEANINGFUL_CHARS) {
      throw new QueryGatewayError(
        'INVALID_PARAMETERS',
        `Search term must contain at least ${MIN_SEARCH_MEANINGFUL_CHARS} non-wildcard characters.`,
        400,
        { clause: 'WHERE', reasonCode: 'SEARCH_TERM_TOO_SHORT' }
      );
    }
  }
}

function prepareAndResolveSelectQuery(
  sql: string,
  parameters?: unknown[],
  connectionId?: string,
  authenticatedUserId?: number
): {
  adapter: DatabaseAdapter;
  parsedSelect: ParsedSelectQuery;
  boundParams: AdapterBindValue[];
  resolvedMeta: ReturnType<typeof resolveQueryMetadata>;
} {
  const adapter = resolveTrustedGatewayAdapter(connectionId);
  const capabilities = adapter.getCapabilities();
  const astResult = parseSqlToAst(sql, capabilities.parserDialect);
  const parsedSelect = validateParsedSelectAst(astResult, {
    defaultSchema: capabilities.defaultSchema,
    parameterStyle: capabilities.parameterStyle,
    systemSchemas: capabilities.systemSchemas,
  });
  const boundParams = validateBindParameters(
    parameters,
    parsedSelect.placeholderCount,
    adapter.getType()
  );
  validateLikeSearchPatterns(parsedSelect, boundParams);
  if (typeof authenticatedUserId === 'number' && authenticatedUserId > 0) {
    enforceSupportSearchConstraints(authenticatedUserId, parsedSelect, boundParams);
  }
  const resolvedMeta = resolveQueryMetadata(parsedSelect, {
    connectionId: adapter.getConnectionId(),
    defaultSchema: capabilities.defaultSchema,
  });
  return { adapter, parsedSelect, boundParams, resolvedMeta };
}

/**
 * Dry-run SQL Query Gateway validator (no SQLite bank database execution):
 * Parses AST -> Validates read-only SELECT -> Checks bind parameters -> Resolves schema metadata
 * -> Evaluates Stage 8 + Stage 13 policies on projections and non-projection clauses
 * -> Enforces Stage 11 inference protection and quarantine/DENY guards.
 */
export function validateQueryThroughGateway(input: {
  authenticatedUserId: number;
  sql: string;
  parameters?: unknown[];
  connectionId?: string;
  auditContext?: { requestId?: string | null; sourceIp?: string | null };
}): QueryValidationResult {
  const { adapter, resolvedMeta } = prepareAndResolveSelectQuery(
    input.sql,
    input.parameters,
    input.connectionId,
    input.authenticatedUserId
  );

  const policyCache = new Map<
    string,
    { decision: PolicyDecision; explain: ExplainMyMaskResponse }
  >();

  const getCachedPolicyDecision = (target: {
    sourceId: string;
    schemaName: string;
    tableName: string;
    columnName: string;
  }) => {
    const key = `${target.sourceId.toLowerCase()}::${target.schemaName.toLowerCase()}::${target.tableName.toLowerCase()}::${target.columnName.toLowerCase()}`;
    const cached = policyCache.get(key);
    if (cached) {
      return cached;
    }
    const evaluated = evaluateAuthenticatedPolicyAccess({
      authenticatedUserId: input.authenticatedUserId,
      sourceId: target.sourceId,
      schemaName: target.schemaName,
      tableName: target.tableName,
      columnName: target.columnName,
    });
    policyCache.set(key, evaluated);
    return evaluated;
  };

  const policyDecisions: QueryValidationPolicyEntry[] = [];
  const explainMyMask: ExplainMyMaskResponse[] = [];

  for (const proj of resolvedMeta.resolvedProjections) {
    const evaluated = getCachedPolicyDecision(proj);
    const { decision, explain } = evaluated;
    const isQuarantined =
      decision.reasonCode === 'COLUMN_QUARANTINED' || decision.classification === 'QUARANTINED';

    policyDecisions.push({
      clause: 'SELECT',
      outputField: proj.outputField,
      tableName: proj.tableName,
      columnName: proj.columnName,
      classification: decision.classification,
      decision: decision.decision,
      reasonCode: decision.reasonCode,
      quarantined: isQuarantined,
      temporaryGrantApplied: Boolean(decision.temporaryGrantId),
      explain,
    });
    explainMyMask.push(explain);
  }

  for (const usage of resolvedMeta.resolvedNonProjectionReferences) {
    const evaluated = getCachedPolicyDecision(usage);
    const { decision, explain } = evaluated;
    const isQuarantined =
      decision.reasonCode === 'COLUMN_QUARANTINED' || decision.classification === 'QUARANTINED';

    policyDecisions.push({
      clause: usage.clause,
      tableName: usage.tableName,
      columnName: usage.columnName,
      classification: decision.classification,
      decision: decision.decision,
      reasonCode: decision.reasonCode,
      quarantined: isQuarantined,
      temporaryGrantApplied: Boolean(decision.temporaryGrantId),
      explain,
    });

    const check = evaluateSingleNonProjectionUsage(usage, decision);
    if (!check.allowed) {
      const tables = Array.from(new Set(resolvedMeta.resolvedTables.map((t) => t.tableName)));
      recordBestEffortAuditEvent({
        actorUserId: input.authenticatedUserId,
        eventType: 'INFERENCE_PROTECTION',
        action: 'INFERENCE_VALIDATION_REJECTED',
        resourceType: 'SQL_QUERY',
        resourceId: tables[0] ?? null,
        outcome: 'REJECTED',
        reasonCode: check.reasonCode ?? 'POLICY_DENIED',
        requestId: input.auditContext?.requestId ?? null,
        sourceIp: input.auditContext?.sourceIp ?? null,
        metadata: {
          clause: usage.clause,
          tables,
          evaluatedNonProjectionColumns: resolvedMeta.resolvedNonProjectionReferences.length,
        },
      });
      throw new QueryGatewayError(
        'INFERENCE_PROTECTION_REJECTED',
        `Query rejected: column usage in ${usage.clause} is not permitted by active security policy.`,
        403,
        { clause: usage.clause, reasonCode: check.reasonCode }
      );
    }
  }

  const quarantinedProjection = policyDecisions.find(
    (entry) => entry.clause === 'SELECT' && entry.quarantined
  );
  if (quarantinedProjection) {
    throw new QueryGatewayError(
      'QUARANTINED_COLUMN',
      'Query rejected: SELECT references a quarantined column pending classification review.',
      403,
      { clause: 'SELECT', reasonCode: quarantinedProjection.reasonCode }
    );
  }

  const deniedProjection = policyDecisions.find(
    (entry) => entry.clause === 'SELECT' && entry.decision === 'DENY'
  );
  if (deniedProjection) {
    throw new QueryGatewayError(
      'POLICY_DENIED',
      'Query rejected: SELECT references a column denied by active policy or missing authorization.',
      403,
      { clause: 'SELECT', reasonCode: deniedProjection.reasonCode }
    );
  }

  const maskedProjections = policyDecisions.filter(
    (entry) => entry.clause === 'SELECT' && entry.decision === 'MASK'
  ).length;

  const queryFingerprint = computeQueryFingerprint(
    `${resolvedMeta.resolvedTables.map((t) => t.tableName).join(',')}::${resolvedMeta.resolvedProjections
      .map((p) => `${p.tableName}.${p.columnName}`)
      .join(',')}`
  );

  try {
    recordCriticalAuditEvent({
      actorUserId: input.authenticatedUserId,
      eventType: 'QUERY',
      action: 'QUERY_VALIDATED',
      resourceType: 'SQL_QUERY',
      resourceId: resolvedMeta.primaryTableName,
      outcome: 'ALLOW',
      requestId: input.auditContext?.requestId ?? null,
      sourceIp: input.auditContext?.sourceIp ?? null,
      metadata: {
        operation: 'SELECT_DRY_RUN',
        queryFingerprint,
        tables: resolvedMeta.resolvedTables.map((t) => t.tableName),
        projectionCount: resolvedMeta.resolvedProjections.length,
        maskedProjections,
        evaluatedNonProjectionColumns: resolvedMeta.resolvedNonProjectionReferences.length,
      },
    });
  } catch {
    throw new QueryGatewayError(
      'QUERY_EXECUTION_FAILED',
      'Audit trail recording failed; refusing to accept unaudited query validation.',
      500
    );
  }

  return {
    valid: true,
    status: 'ACCEPTED',
    dryRun: true,
    executedAgainstDatabase: false,
    connectionId: adapter.getConnectionId(),
    databaseType: adapter.getType(),
    statementType: 'SELECT',
    resolvedTables: resolvedMeta.resolvedTables,
    resolvedProjections: resolvedMeta.resolvedProjections,
    resolvedNonProjectionColumns: resolvedMeta.resolvedNonProjectionReferences,
    policyDecisions,
    securityValidation: {
      astValidated: true,
      metadataResolved: true,
      inferenceProtectionStatus: 'ALLOW_QUERY',
      evaluatedNonProjectionColumns: resolvedMeta.resolvedNonProjectionReferences.length,
      quarantinedColumns: 0,
      deniedProjections: 0,
      maskedProjections,
    },
    explainMyMask,
  };
}

/**
 * Stage 10 + Stage 11 SQL Query Gateway Orchestrator:
 * Parse AST -> Validate Read-Only SELECT -> Bind Parameters -> Resolve Schema Metadata
 * -> Enforce Stage 11 Inference Protection (BEFORE DB Execution)
 * -> Execute on READ_ONLY SQLite -> Evaluate Stage 8 Policies -> Apply Stage 9 Dynamic Masking.
 */
function finalizeMaskingAndAuditResponse(input: {
  authenticatedUserId: number;
  adapter: DatabaseAdapter;
  resolvedMeta: ReturnType<typeof resolveQueryMetadata>;
  executionOutput: ReadOnlySqlExecutionOutput;
  evaluatedColumnsCount: number;
  auditContext?: { requestId?: string | null; sourceIp?: string | null };
}): QueryGatewayResult {
  const { resolvedMeta, executionOutput } = input;
  const fieldAliases = new Map<
    string,
    { tableName: string; columnName: string; ambiguous?: boolean }
  >();
  const fieldNames: string[] = [];

  for (const proj of resolvedMeta.resolvedProjections) {
    fieldNames.push(proj.outputField);
    fieldAliases.set(proj.outputField, {
      tableName: proj.tableName,
      columnName: proj.columnName,
      ambiguous: false,
    });
  }

  let maskingResult;
  try {
    maskingResult = maskResolvedDataset({
      authenticatedUserId: input.authenticatedUserId,
      sourceId: resolvedMeta.sourceId,
      schemaName: resolvedMeta.schemaName,
      tableName: resolvedMeta.primaryTableName,
      rows: executionOutput.rawRows,
      fieldNames,
      fieldAliases,
    });
  } catch (err) {
    if (err instanceof QueryGatewayError) {
      throw err;
    }
    throw new QueryGatewayError(
      'MASKING_FAILED',
      'Failed to apply dynamic data masking to query results.',
      500
    );
  }

  const queryFingerprint = computeQueryFingerprint(
    `${resolvedMeta.resolvedTables.map((t) => t.tableName).join(',')}::${resolvedMeta.resolvedProjections
      .map((p) => `${p.tableName}.${p.columnName}`)
      .join(',')}`
  );
  try {
    recordCriticalAuditEvent({
      actorUserId: input.authenticatedUserId,
      eventType: 'QUERY',
      action: 'QUERY_EXECUTED',
      resourceType: 'SQL_QUERY',
      resourceId: resolvedMeta.primaryTableName,
      outcome: 'ALLOW',
      requestId: input.auditContext?.requestId ?? null,
      sourceIp: input.auditContext?.sourceIp ?? null,
      metadata: {
        operation: 'SELECT',
        connectionId: input.adapter.getConnectionId(),
        databaseType: input.adapter.getType(),
        queryFingerprint,
        tables: resolvedMeta.resolvedTables.map((t) => t.tableName),
        projectionCount: resolvedMeta.resolvedProjections.length,
        rowCount: maskingResult.rows.length,
        allowedColumns: maskingResult.summary.allowedColumns,
        maskedColumns: maskingResult.summary.maskedColumns,
        deniedColumns: maskingResult.summary.deniedColumns,
        evaluatedNonProjectionColumns: input.evaluatedColumnsCount,
      },
    });
  } catch {
    throw new QueryGatewayError(
      'QUERY_EXECUTION_FAILED',
      'Audit trail recording failed; refusing to return unaudited query output.',
      500
    );
  }

  return {
    rows: maskingResult.rows,
    summary: maskingResult.summary,
    explainMyMask: maskingResult.explainMyMask,
    queryMetadata: {
      statementType: 'SELECT',
      connectionId: input.adapter.getConnectionId(),
      databaseType: input.adapter.getType(),
      rowLimitApplied: executionOutput.rowLimitApplied,
      truncatedByLimit: executionOutput.truncatedByLimit,
      resolvedTables: resolvedMeta.resolvedTables,
      resolvedProjections: resolvedMeta.resolvedProjections,
      inferenceProtection: {
        status: 'ALLOW_QUERY',
        evaluatedNonProjectionColumns: input.evaluatedColumnsCount,
      },
      executionMs: executionOutput.executionMs,
    },
  };
}

/**
 * Multi-Database SQL Query Gateway Orchestrator (Async):
 * Resolves allowlisted DatabaseAdapter -> Parses dialect AST -> Validates AST & bind params
 * -> Resolves metadata -> Enforces Stage 11 Inference Protection BEFORE DB Execution
 * -> Executes via adapter.executeReadOnlySelect() -> Stage 8/9 Masking -> Stage 12 Audit.
 */
export async function executeQueryThroughGatewayAsync(input: {
  authenticatedUserId: number;
  sql: string;
  parameters?: unknown[];
  connectionId?: string;
  auditContext?: { requestId?: string | null; sourceIp?: string | null };
}): Promise<QueryGatewayResult> {
  const { adapter, parsedSelect, boundParams, resolvedMeta } = prepareAndResolveSelectQuery(
    input.sql,
    input.parameters,
    input.connectionId,
    input.authenticatedUserId
  );

  const inferenceDecision = enforceQueryInferenceProtection({
    authenticatedUserId: input.authenticatedUserId,
    nonProjectionUsages: resolvedMeta.resolvedNonProjectionReferences,
    auditContext: input.auditContext,
  });

  const executionOutput = await executeReadOnlySelectViaAdapter(
    adapter,
    parsedSelect,
    boundParams
  );

  return finalizeMaskingAndAuditResponse({
    authenticatedUserId: input.authenticatedUserId,
    adapter,
    resolvedMeta,
    executionOutput,
    evaluatedColumnsCount: inferenceDecision.evaluatedColumnsCount,
    auditContext: input.auditContext,
  });
}

/**
 * Stage 10 + Stage 11 Synchronous SQL Query Gateway Orchestrator (SQLite Adapter):
 * Preserved for synchronous unit/spy callers across Stages 10-13.
 */
export function executeQueryThroughGateway(
  input: {
    authenticatedUserId: number;
    sql: string;
    parameters?: unknown[];
    auditContext?: { requestId?: string | null; sourceIp?: string | null };
  },
  deps: QueryGatewayDependencies = {}
): QueryGatewayResult {
  const { adapter, parsedSelect, boundParams, resolvedMeta } = prepareAndResolveSelectQuery(
    input.sql,
    input.parameters,
    DEFAULT_BANK_CONNECTION_ID,
    input.authenticatedUserId
  );

  const inferenceDecision = enforceQueryInferenceProtection({
    authenticatedUserId: input.authenticatedUserId,
    nonProjectionUsages: resolvedMeta.resolvedNonProjectionReferences,
    auditContext: input.auditContext,
  });

  const executeFn = deps.executeQuery ?? executeReadOnlySelectQuery;
  const executionOutput = executeFn(parsedSelect, boundParams);

  return finalizeMaskingAndAuditResponse({
    authenticatedUserId: input.authenticatedUserId,
    adapter,
    resolvedMeta,
    executionOutput,
    evaluatedColumnsCount: inferenceDecision.evaluatedColumnsCount,
    auditContext: input.auditContext,
  });
}
