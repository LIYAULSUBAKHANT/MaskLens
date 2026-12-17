import {
  InvalidInputError,
  ResourceNotFoundError,
} from '../../services/schema-scanner.service';
import { findAuthUserById } from '../auth/auth.repository';
import { findColumnClassifications } from '../classification/classification.repository';
import { ColumnClassificationRecord } from '../classification/classification.types';
import {
  buildExplainMyMaskResponse,
  evaluatePolicyDecision,
} from '../policies/policy-evaluation.engine';
import { applyTemporaryAccessGrantIfEligible } from '../policies/policy.service';
import {
  findColumnContextByIdentity,
  findEffectiveRolesForUser,
  findPolicies,
} from '../policies/policy.repository';
import {
  ExplainMyMaskResponse,
  PolicyColumnContext,
  PolicyDecision,
} from '../policies/policy.types';
import { executeMaskingBatch } from './masking-execution.engine';
import {
  ColumnMetadataMapping,
  MASKING_EXECUTION_LIMITS,
  MaskingExecutionResult,
} from './masking-execution.types';

const FIELD_NAME_REGEX = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

function toColumnMapping(
  fieldName: string,
  sourceId: string,
  schemaName: string,
  tableName: string,
  columnName: string,
  context: PolicyColumnContext | null,
  piiType: string | null = null,
  ambiguous = false
): ColumnMetadataMapping {
  return {
    fieldName,
    sourceId: context?.connectionId ?? sourceId,
    schemaName: context?.schemaName ?? schemaName,
    tableName: context?.tableName ?? tableName,
    columnName: context?.columnName ?? columnName,
    classificationId: context?.id ?? null,
    piiType,
    classification: context?.currentClassification ?? 'UNKNOWN',
    reviewStatus: context?.reviewStatus ?? 'UNKNOWN',
    isQuarantined: context ? context.isQuarantined : true,
    ambiguous,
  };
}

function buildSyntheticFixtureValue(
  piiType: string | null,
  columnName: string,
  declaredType: string,
  rowIndex: number
): string | number {
  const idx = rowIndex + 1;
  const colLower = columnName.toLowerCase();

  switch (piiType) {
    case 'PERSON_NAME':
      return idx === 1 ? 'Arun Kumar' : `Sample Customer ${idx}`;
    case 'EMAIL':
      return idx === 1 ? 'arun@example.com' : `customer${idx}@example.org`;
    case 'PHONE':
      return idx === 1 ? '9876543210' : `987654321${idx % 10}`;
    case 'PAN':
      return `ABCDE123${idx % 10}F`;
    case 'AADHAAR':
      return `23456789012${idx % 10}`;
    case 'CARD_NUMBER':
      return `411111111111123${idx % 10}`;
    case 'BANK_ACCOUNT_NUMBER':
    case 'ACCOUNT_IDENTIFIER':
      return `10002000300${idx}`;
    case 'IFSC':
      return `SAFF000102${idx % 10}`;
    case 'DATE_OF_BIRTH':
      return `199${idx % 10}-04-15`;
    case 'ADDRESS':
      return `${idx * 10} Sample Bank Road, Chennai`;
    default:
      if (colLower.includes('bal') || declaredType.toUpperCase().includes('DECIMAL')) {
        return idx * 1000;
      }
      return `SYNTH_${columnName.toUpperCase()}_${idx}`;
  }
}

/**
 * Reusable Stage 9 Dynamic Masking Execution Service.
 *
 * Accepts resolved result rows alongside trusted column metadata mappings (from internal
 * callers or future Stage 10 SQL query gateway), evaluates Stage 8 policies once per distinct
 * field for the authenticated user, and applies deterministic masking without modifying input rows.
 */
export function maskResolvedDataset(input: {
  authenticatedUserId: number;
  sourceId?: string;
  schemaName?: string;
  tableName: string;
  rows: readonly Record<string, unknown>[];
  fieldNames?: readonly string[];
  fieldAliases?: ReadonlyMap<string, { tableName: string; columnName: string; ambiguous?: boolean }>;
}): MaskingExecutionResult {
  const sourceId = (input.sourceId ?? 'saffron_bank').trim() || 'saffron_bank';
  const schemaName = (input.schemaName ?? 'main').trim() || 'main';
  const tableName = input.tableName.trim();

  if (!tableName) {
    throw new InvalidInputError('tableName is required.');
  }

  if (input.rows.length > MASKING_EXECUTION_LIMITS.MAX_ROWS) {
    throw new InvalidInputError(
      `Result row count (${input.rows.length}) exceeds maximum limit (${MASKING_EXECUTION_LIMITS.MAX_ROWS}).`
    );
  }

  // Resolve requested fields deterministically across explicit fields + row keys
  const orderedFields: string[] = [];
  const seenFields = new Set<string>();

  for (const field of input.fieldNames ?? []) {
    if (!seenFields.has(field)) {
      seenFields.add(field);
      orderedFields.push(field);
    }
  }
  for (const row of input.rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw new InvalidInputError('Every result row must be a plain object.');
    }
    for (const key of Object.keys(row)) {
      if (!seenFields.has(key)) {
        seenFields.add(key);
        orderedFields.push(key);
      }
    }
  }

  if (orderedFields.length > MASKING_EXECUTION_LIMITS.MAX_COLUMNS) {
    throw new InvalidInputError(
      `Column count (${orderedFields.length}) exceeds maximum limit (${MASKING_EXECUTION_LIMITS.MAX_COLUMNS}).`
    );
  }

  // Reload authenticated principal & RBAC roles directly from metadata DB
  const userRow = findAuthUserById(input.authenticatedUserId);
  const effectiveRoles = userRow ? findEffectiveRolesForUser(userRow.id) : [];

  const columnMappings: ColumnMetadataMapping[] = [];
  const decisionsByField = new Map<string, PolicyDecision>();
  const explainByField = new Map<string, ExplainMyMaskResponse>();

  // Evaluate policy decisions once per distinct column within this request context (no cross-user cache)
  const classificationCache = new Map<string, PolicyColumnContext | null>();

  for (const fieldName of orderedFields) {
    const aliasTarget = input.fieldAliases?.get(fieldName);
    const targetTable = aliasTarget ? aliasTarget.tableName : tableName;
    const targetColumn = aliasTarget ? aliasTarget.columnName : fieldName;
    const isAmbiguous = aliasTarget?.ambiguous === true;

    const lookupKey = `${sourceId}::${schemaName}::${targetTable.toLowerCase()}::${targetColumn.toLowerCase()}`;
    let columnCtx: PolicyColumnContext | null = null;

    if (!isAmbiguous) {
      if (classificationCache.has(lookupKey)) {
        columnCtx = classificationCache.get(lookupKey) ?? null;
      } else {
        columnCtx = findColumnContextByIdentity({
          sourceId,
          schemaName,
          tableName: targetTable,
          columnName: targetColumn,
        });
        classificationCache.set(lookupKey, columnCtx);
      }
    }

    columnMappings.push(
      toColumnMapping(
        fieldName,
        sourceId,
        schemaName,
        targetTable,
        targetColumn,
        columnCtx,
        null,
        isAmbiguous
      )
    );

    const candidatePolicies =
      columnCtx && !isAmbiguous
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
      sourceId,
      schemaName,
      tableName: targetTable,
      columnName: targetColumn,
      column: isAmbiguous ? null : columnCtx,
      effectiveRoles,
      candidatePolicies,
    });

    const decision = applyTemporaryAccessGrantIfEligible(
      baseDecision,
      userRow ? userRow.id : null,
      isAmbiguous ? null : columnCtx
    );

    decisionsByField.set(fieldName, decision);
    explainByField.set(fieldName, buildExplainMyMaskResponse(decision));
  }

  return executeMaskingBatch({
    rows: input.rows,
    columns: columnMappings,
    decisionsByField,
    explainByField,
  });
}

/**
 * Controlled Stage 9 endpoint execution harness:
 * Operates exclusively on synthetic fixtures matching discovered metadata columns so
 * real banking data from saffron_bank.db is never exposed or modified before Stage 10.
 */
export function executeControlledFixtureMasking(input: {
  authenticatedUserId: number;
  sourceId?: string;
  schemaName?: string;
  tableName: string;
  fields?: readonly string[];
  rowCount?: number;
}): MaskingExecutionResult & { fixtureMode: 'SYNTHETIC_FIXTURE_PREVIEW' } {
  const sourceId = (input.sourceId ?? 'saffron_bank').trim() || 'saffron_bank';
  const schemaName = (input.schemaName ?? 'main').trim() || 'main';
  const tableName = input.tableName.trim();

  if (!tableName || !FIELD_NAME_REGEX.test(tableName)) {
    throw new InvalidInputError('Valid tableName identifier is required.');
  }

  const rowCount = input.rowCount ?? 2;
  if (
    !Number.isInteger(rowCount) ||
    rowCount < 1 ||
    rowCount > MASKING_EXECUTION_LIMITS.MAX_FIXTURE_API_ROWS
  ) {
    throw new InvalidInputError(
      `rowCount must be an integer between 1 and ${MASKING_EXECUTION_LIMITS.MAX_FIXTURE_API_ROWS}.`
    );
  }

  const discoveredTableCols = findColumnClassifications({ tableName }).filter(
    (c) =>
      c.connectionId.toLowerCase() === sourceId.toLowerCase() &&
      c.schemaName.toLowerCase() === schemaName.toLowerCase()
  );

  if (discoveredTableCols.length === 0 && (!input.fields || input.fields.length === 0)) {
    throw new ResourceNotFoundError(
      `No discovered column metadata found for table "${tableName}".`
    );
  }

  let selectedFieldNames: string[];
  const colMetaMap = new Map<string, ColumnClassificationRecord>();
  for (const rec of discoveredTableCols) {
    colMetaMap.set(rec.columnName.toLowerCase(), rec);
  }

  if (input.fields && input.fields.length > 0) {
    if (input.fields.length > MASKING_EXECUTION_LIMITS.MAX_COLUMNS) {
      throw new InvalidInputError(
        `Requested field count (${input.fields.length}) exceeds maximum limit (${MASKING_EXECUTION_LIMITS.MAX_COLUMNS}).`
      );
    }
    selectedFieldNames = [];
    const seen = new Set<string>();
    for (const rawField of input.fields) {
      const trimmed = rawField.trim();
      if (!FIELD_NAME_REGEX.test(trimmed)) {
        throw new InvalidInputError(`Invalid column field name "${rawField}".`);
      }
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        selectedFieldNames.push(trimmed);
      }
    }
  } else {
    selectedFieldNames = discoveredTableCols
      .slice(0, MASKING_EXECUTION_LIMITS.MAX_COLUMNS)
      .map((c) => c.columnName);
  }

  // Generate bounded synthetic fixture rows (never reads real bank records)
  const syntheticRows: Record<string, unknown>[] = [];
  for (let i = 0; i < rowCount; i += 1) {
    const row: Record<string, unknown> = {};
    for (const fieldName of selectedFieldNames) {
      const rec = colMetaMap.get(fieldName.toLowerCase());
      row[fieldName] = buildSyntheticFixtureValue(
        rec?.piiType ?? null,
        fieldName,
        rec?.declaredType ?? 'TEXT',
        i
      );
    }
    syntheticRows.push(row);
  }

  const execution = maskResolvedDataset({
    authenticatedUserId: input.authenticatedUserId,
    sourceId,
    schemaName,
    tableName,
    rows: syntheticRows,
    fieldNames: selectedFieldNames,
  });

  return {
    ...execution,
    fixtureMode: 'SYNTHETIC_FIXTURE_PREVIEW',
  };
}
