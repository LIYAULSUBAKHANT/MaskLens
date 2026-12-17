import { applyMaskingStrategy } from '../policies/masking-strategy.engine';
import {
  ExplainMyMaskResponse,
  PolicyDecision,
} from '../policies/policy.types';
import {
  ColumnMetadataMapping,
  MASKING_EXECUTION_LIMITS,
  MaskedRowResult,
  MaskedValueResult,
  MaskingExecutionError,
  MaskingExecutionResult,
  MaskingFieldExplanation,
  MaskingFieldOutcome,
} from './masking-execution.types';

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isSafeFieldKey(fieldName: string): boolean {
  return (
    typeof fieldName === 'string' &&
    fieldName.length > 0 &&
    fieldName.length <= 128 &&
    !FORBIDDEN_OBJECT_KEYS.has(fieldName)
  );
}

function isValidDecisionObject(decision: PolicyDecision | undefined | null): decision is PolicyDecision {
  if (!decision || typeof decision !== 'object') {
    return false;
  }
  return (
    decision.decision === 'ALLOW' ||
    decision.decision === 'MASK' ||
    decision.decision === 'DENY'
  );
}

/**
 * Applies a single Stage 8 PolicyDecision to a single value, failing closed on any ambiguity or error.
 * Never returns the original value on DENY, missing decision, invalid strategy, or execution failure.
 */
export function executeMaskingForValue(
  value: unknown,
  decision: PolicyDecision | undefined | null
): MaskedValueResult {
  if (!isValidDecisionObject(decision)) {
    return {
      omit: true,
      outcome: 'FAILED_CLOSED_OMITTED',
      failureReason: decision ? 'INVALID_POLICY_DECISION' : 'MISSING_POLICY_DECISION',
    };
  }

  if (decision.decision === 'DENY') {
    return {
      omit: true,
      outcome: 'FIELD_OMITTED',
    };
  }

  if (decision.decision === 'ALLOW') {
    // Defense in depth: never permit ALLOW if decision metadata still indicates quarantine/unapproved
    if (
      decision.classification === 'QUARANTINED' ||
      decision.classification === 'UNKNOWN' ||
      decision.reasonCode === 'COLUMN_QUARANTINED' ||
      decision.reasonCode === 'UNAPPROVED_CLASSIFICATION' ||
      decision.reasonCode === 'UNKNOWN_OR_UNDISCOVERED_COLUMN'
    ) {
      return {
        omit: true,
        outcome: 'FAILED_CLOSED_OMITTED',
        failureReason: 'QUARANTINED_ALLOW_BLOCKED',
      };
    }

    return {
      omit: false,
      value,
      outcome: 'ORIGINAL_ALLOWED',
    };
  }

  // decision.decision === 'MASK'
  if (!decision.maskingStrategy || !decision.maskingStrategy.type || !decision.maskingStrategy.config) {
    return {
      omit: true,
      outcome: 'FAILED_CLOSED_OMITTED',
      failureReason: 'MASK_EXECUTION_FAILED_CLOSED',
    };
  }

  if (typeof value === 'string' && value.length > MASKING_EXECUTION_LIMITS.MAX_CELL_LENGTH) {
    return {
      omit: true,
      outcome: 'FAILED_CLOSED_OMITTED',
      failureReason: 'CELL_TOO_LARGE_FAIL_CLOSED',
    };
  }

  try {
    const maskedValue = applyMaskingStrategy(value, {
      type: decision.maskingStrategy.type,
      config: decision.maskingStrategy.config,
    });
    return {
      omit: false,
      value: maskedValue,
      outcome: 'MASKED',
    };
  } catch {
    // Fail closed cleanly without embedding original raw values in error messages or logs
    return {
      omit: true,
      outcome: 'FAILED_CLOSED_OMITTED',
      failureReason: 'MASK_EXECUTION_FAILED_CLOSED',
    };
  }
}

/**
 * Masks a column array across multiple rows using a single validated Stage 8 PolicyDecision.
 */
export function executeMaskingForColumn(
  values: readonly unknown[],
  decision: PolicyDecision | undefined | null
): MaskedValueResult[] {
  if (values.length > MASKING_EXECUTION_LIMITS.MAX_ROWS) {
    throw new MaskingExecutionError(
      `Row count ${values.length} exceeds maximum masking execution limit of ${MASKING_EXECUTION_LIMITS.MAX_ROWS}.`
    );
  }
  return values.map((val) => executeMaskingForValue(val, decision));
}

/**
 * Produces a new sanitized row object without mutating the input row.
 * Fields without a valid ALLOW/MASK decision are omitted.
 */
export function executeMaskingForRow(
  inputRow: Record<string, unknown>,
  decisionsByField: ReadonlyMap<string, PolicyDecision | undefined>,
  fieldOrder?: readonly string[]
): MaskedRowResult {
  if (!inputRow || typeof inputRow !== 'object' || Array.isArray(inputRow)) {
    throw new MaskingExecutionError('Each dataset row must be a plain object.');
  }

  const keys = fieldOrder ? [...fieldOrder] : Object.keys(inputRow);
  if (keys.length > MASKING_EXECUTION_LIMITS.MAX_COLUMNS) {
    throw new MaskingExecutionError(
      `Column count ${keys.length} exceeds maximum limit of ${MASKING_EXECUTION_LIMITS.MAX_COLUMNS}.`
    );
  }

  const safeRow: Record<string, unknown> = {};
  const fieldOutcomes: Record<string, MaskingFieldOutcome> = {};

  for (const field of keys) {
    if (!isSafeFieldKey(field)) {
      continue;
    }
    const rawValue = Object.prototype.hasOwnProperty.call(inputRow, field)
      ? inputRow[field]
      : undefined;
    const decision = decisionsByField.get(field);
    const result = executeMaskingForValue(rawValue, decision);
    fieldOutcomes[field] = result.outcome;

    if (!result.omit) {
      Object.defineProperty(safeRow, field, {
        value: result.value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
  }

  return { row: safeRow, fieldOutcomes };
}

/**
 * Executes Stage 9 dynamic masking across a bounded batch of rows and columns,
 * assembling non-sensitive execution statistics and matching Explain My Mask metadata.
 */
export function executeMaskingBatch(params: {
  rows: readonly Record<string, unknown>[];
  columns: readonly ColumnMetadataMapping[];
  decisionsByField: ReadonlyMap<string, PolicyDecision>;
  explainByField: ReadonlyMap<string, ExplainMyMaskResponse>;
}): MaskingExecutionResult {
  const startedAt = Date.now();

  if (params.rows.length > MASKING_EXECUTION_LIMITS.MAX_ROWS) {
    throw new MaskingExecutionError(
      `Input batch row count (${params.rows.length}) exceeds limit (${MASKING_EXECUTION_LIMITS.MAX_ROWS}).`
    );
  }
  if (params.columns.length > MASKING_EXECUTION_LIMITS.MAX_COLUMNS) {
    throw new MaskingExecutionError(
      `Input batch column count (${params.columns.length}) exceeds limit (${MASKING_EXECUTION_LIMITS.MAX_COLUMNS}).`
    );
  }

  const fieldOrder = params.columns
    .map((c) => c.fieldName)
    .filter((f) => isSafeFieldKey(f));

  // Ensure any extra keys present on input rows are also evaluated (will fail closed if unmapped)
  const knownFields = new Set(fieldOrder);
  for (const row of params.rows) {
    for (const key of Object.keys(row)) {
      if (isSafeFieldKey(key) && !knownFields.has(key)) {
        knownFields.add(key);
        fieldOrder.push(key);
      }
    }
  }

  if (fieldOrder.length > MASKING_EXECUTION_LIMITS.MAX_COLUMNS) {
    throw new MaskingExecutionError(
      `Total resolved fields (${fieldOrder.length}) exceeds limit (${MASKING_EXECUTION_LIMITS.MAX_COLUMNS}).`
    );
  }

  const columnMap = new Map<string, ColumnMetadataMapping>();
  for (const col of params.columns) {
    columnMap.set(col.fieldName, col);
  }

  const sanitizedRows: Record<string, unknown>[] = [];
  const fieldOutcomeTracker = new Map<string, MaskingFieldOutcome>();

  for (const inputRow of params.rows) {
    const maskedRowResult = executeMaskingForRow(
      inputRow,
      params.decisionsByField,
      fieldOrder
    );
    sanitizedRows.push(maskedRowResult.row);

    for (const field of fieldOrder) {
      const outcome = maskedRowResult.fieldOutcomes[field];
      const existing = fieldOutcomeTracker.get(field);
      if (!existing || outcome === 'FAILED_CLOSED_OMITTED') {
        fieldOutcomeTracker.set(field, outcome);
      }
    }
  }

  // When rows is empty, derive field outcomes directly from validated column decisions (fail-closed if missing)
  if (params.rows.length === 0) {
    for (const field of fieldOrder) {
      const decision = params.decisionsByField.get(field);
      const dryRun = executeMaskingForValue('sample', decision);
      fieldOutcomeTracker.set(field, dryRun.outcome);
    }
  }

  const permittedFields: string[] = [];
  const maskedFields: string[] = [];
  const deniedFields: string[] = [];
  let failClosedColumns = 0;

  const explainMyMask: MaskingFieldExplanation[] = [];

  for (const field of fieldOrder) {
    const colMeta = columnMap.get(field);
    const decision = params.decisionsByField.get(field);
    const stage8Explain = params.explainByField.get(field);
    const outcome = fieldOutcomeTracker.get(field) ?? 'FAILED_CLOSED_OMITTED';

    if (outcome === 'ORIGINAL_ALLOWED') {
      permittedFields.push(field);
    } else if (outcome === 'MASKED') {
      maskedFields.push(field);
    } else {
      deniedFields.push(field);
      if (outcome === 'FAILED_CLOSED_OMITTED') {
        failClosedColumns += 1;
      }
    }

    if (!decision) {
      explainMyMask.push({
        field,
        table: colMeta?.tableName ?? null,
        column: colMeta?.columnName ?? null,
        classification: colMeta?.classification ?? 'UNKNOWN',
        decision: 'DENY',
        strategy: null,
        strategyName: null,
        reasonCode: colMeta?.ambiguous ? 'UNMAPPED_FIELD_FAIL_CLOSED' : 'MISSING_POLICY_DECISION',
        execution: 'FAILED_CLOSED_OMITTED',
        explain:
          'Field omitted (fail closed): no resolved column classification or Stage 8 policy decision exists.',
      });
      continue;
    }

    explainMyMask.push({
      field,
      table: decision.tableName,
      column: decision.columnName,
      classification: decision.classification,
      decision: outcome === 'FAILED_CLOSED_OMITTED' ? 'DENY' : decision.decision,
      strategy: decision.maskingStrategy?.type ?? null,
      strategyName: decision.maskingStrategy?.name ?? null,
      reasonCode:
        outcome === 'FAILED_CLOSED_OMITTED'
          ? 'MASK_EXECUTION_FAILED_CLOSED'
          : decision.reasonCode,
      execution: outcome,
      policyId: decision.policyId,
      policyVersion: decision.policyVersion,
      explain:
        outcome === 'FAILED_CLOSED_OMITTED'
          ? 'Field omitted (fail closed): masking execution failed or violated policy invariants.'
          : decision.explanation,
      explainMyMask: stage8Explain,
    });
  }

  return {
    rows: sanitizedRows,
    summary: {
      totalRows: sanitizedRows.length,
      totalInputColumns: fieldOrder.length,
      allowedColumns: permittedFields.length,
      maskedColumns: maskedFields.length,
      deniedColumns: deniedFields.length,
      failClosedColumns,
      permittedFields,
      maskedFields,
      deniedFields,
      durationMs: Math.max(0, Date.now() - startedAt),
    },
    explainMyMask,
  };
}
