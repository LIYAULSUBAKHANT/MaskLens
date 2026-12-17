import { AdapterBindValue, DatabaseType } from '../database-adapters/database-adapter.types';
import { AstParseResult } from './sql-parser.service';
import {
  LikePatternCheck,
  ParsedColumnProjection,
  ParsedColumnReference,
  ParsedSelectQuery,
  ParsedTableReference,
  QUERY_GATEWAY_LIMITS,
  QueryGatewayError,
} from './query-gateway.types';

const ALLOWED_BINARY_OPERATORS = new Set([
  'AND',
  'OR',
  '=',
  '!=',
  '<>',
  '<',
  '<=',
  '>',
  '>=',
  'LIKE',
  'NOT LIKE',
  'IN',
  'NOT IN',
  'IS',
  'IS NOT',
  'BETWEEN',
]);

const ALLOWED_JOIN_TYPES = new Set(['INNER JOIN', 'LEFT JOIN', 'JOIN']);

const ALLOWED_LITERAL_TYPES = new Set([
  'number',
  'single_quote_string',
  'double_quote_string',
  'bool',
  'null',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractColumnName(rawColumn: unknown): string {
  if (typeof rawColumn === 'string') {
    return rawColumn;
  }
  if (isRecord(rawColumn) && isRecord(rawColumn.expr) && typeof rawColumn.expr.value === 'string') {
    return rawColumn.expr.value;
  }
  throw new QueryGatewayError(
    'UNRESOLVED_PROJECTION',
    'Unsupported or dynamic column identifier in SQL query.',
    400
  );
}

interface WalkCounters {
  placeholderCount: number;
  maxDollarIndex: number;
  dollarIndices: Set<number>;
  parameterStyle: 'QUESTION_MARK' | 'DOLLAR_NUMBERED';
  referencedColumns: ParsedColumnReference[];
  whereOperators: string[];
  likePatterns: LikePatternCheck[];
}

export interface AstValidationOptions {
  defaultSchema?: string;
  parameterStyle?: 'QUESTION_MARK' | 'DOLLAR_NUMBERED';
  systemSchemas?: readonly string[];
}

function validateExpressionNode(
  node: unknown,
  clause: 'WHERE' | 'JOIN_ON',
  depth: number,
  counters: WalkCounters
): void {
  if (depth > QUERY_GATEWAY_LIMITS.MAX_AST_DEPTH) {
    throw new QueryGatewayError(
      'QUERY_LIMIT_EXCEEDED',
      `Query expression nesting exceeds maximum AST depth (${QUERY_GATEWAY_LIMITS.MAX_AST_DEPTH}).`,
      400
    );
  }

  if (!isRecord(node)) {
    throw new QueryGatewayError('UNSUPPORTED_QUERY', `Unsupported expression in ${clause} clause.`, 400);
  }

  // Reject any nested SELECT / subquery AST nodes
  if (node.ast !== undefined || node.type === 'select') {
    throw new QueryGatewayError(
      'UNSUPPORTED_QUERY',
      'Subqueries and nested SELECT expressions are not supported in Stage 10.',
      400
    );
  }

  const nodeType = typeof node.type === 'string' ? node.type : '';

  if (nodeType === 'origin') {
    if (counters.parameterStyle === 'DOLLAR_NUMBERED') {
      throw new QueryGatewayError(
        'INVALID_PARAMETERS',
        'PostgreSQL dialect requires positional "$1", "$2", ... placeholders instead of "?".',
        400
      );
    }
    if (node.value !== '?') {
      throw new QueryGatewayError(
        'INVALID_PARAMETERS',
        'Only positional "?" parameter placeholders are supported.',
        400
      );
    }
    counters.placeholderCount += 1;
    return;
  }

  if (nodeType === 'var' || nodeType === 'param') {
    if (
      counters.parameterStyle === 'DOLLAR_NUMBERED' &&
      nodeType === 'var' &&
      node.prefix === '$' &&
      typeof node.name === 'number' &&
      Number.isInteger(node.name) &&
      node.name >= 1 &&
      node.name <= QUERY_GATEWAY_LIMITS.MAX_PARAMETERS &&
      (!Array.isArray(node.members) || node.members.length === 0)
    ) {
      counters.dollarIndices.add(node.name);
      if (node.name > counters.maxDollarIndex) {
        counters.maxDollarIndex = node.name;
      }
      return;
    }

    throw new QueryGatewayError(
      'INVALID_PARAMETERS',
      counters.parameterStyle === 'DOLLAR_NUMBERED'
        ? 'PostgreSQL parameters must be sequential positional "$1", "$2", ... placeholders.'
        : 'Named or prefixed parameters are not supported; use positional "?" placeholders.',
      400
    );
  }

  if (ALLOWED_LITERAL_TYPES.has(nodeType)) {
    return;
  }

  if (nodeType === 'column_ref') {
    const colName = extractColumnName(node.column);
    if (colName === '*') {
      throw new QueryGatewayError(
        'UNSUPPORTED_QUERY',
        `Wildcard "*" is not permitted in ${clause} clause.`,
        400
      );
    }
    const tableQual = typeof node.table === 'string' && node.table.trim() !== '' ? node.table.trim() : null;
    counters.referencedColumns.push({
      clause,
      tableQualifier: tableQual,
      columnName: colName,
    });
    return;
  }

  if (nodeType === 'unary_expr') {
    const op = typeof node.operator === 'string' ? node.operator.toUpperCase() : '';
    if (op !== 'NOT' && op !== '-') {
      throw new QueryGatewayError(
        'UNSUPPORTED_QUERY',
        `Unsupported unary operator "${op}" in ${clause}.`,
        400
      );
    }
    if (clause === 'WHERE') {
      counters.whereOperators.push(`UNARY_${op}`);
    }
    validateExpressionNode(node.expr, clause, depth + 1, counters);
    return;
  }

  if (nodeType === 'expr_list') {
    if (!Array.isArray(node.value) || node.value.length === 0) {
      throw new QueryGatewayError('UNSUPPORTED_QUERY', `Empty expression list in ${clause}.`, 400);
    }
    if (node.value.length > QUERY_GATEWAY_LIMITS.MAX_PARAMETERS) {
      throw new QueryGatewayError(
        'QUERY_LIMIT_EXCEEDED',
        `Expression list length exceeds limit (${QUERY_GATEWAY_LIMITS.MAX_PARAMETERS}).`,
        400
      );
    }
    for (const item of node.value) {
      validateExpressionNode(item, clause, depth + 1, counters);
    }
    return;
  }

  if (nodeType === 'binary_expr') {
    const op = typeof node.operator === 'string' ? node.operator.toUpperCase().trim() : '';
    if (!ALLOWED_BINARY_OPERATORS.has(op)) {
      throw new QueryGatewayError(
        'UNSUPPORTED_QUERY',
        `Unsupported SQL operator "${op}" in ${clause} clause.`,
        400
      );
    }
    if (clause === 'WHERE') {
      counters.whereOperators.push(op);
    }
    validateExpressionNode(node.left, clause, depth + 1, counters);
    if (op === 'LIKE' || op === 'NOT LIKE') {
      if (isRecord(node.right) && node.right.type === 'origin' && node.right.value === '?') {
        counters.likePatterns.push({
          clause,
          paramIndex: counters.placeholderCount,
          literalPattern: null,
        });
      } else if (
        isRecord(node.right) &&
        node.right.type === 'var' &&
        node.right.prefix === '$' &&
        typeof node.right.name === 'number'
      ) {
        counters.likePatterns.push({
          clause,
          paramIndex: node.right.name - 1,
          literalPattern: null,
        });
      } else if (isRecord(node.right) && ALLOWED_LITERAL_TYPES.has(String(node.right.type))) {
        counters.likePatterns.push({
          clause,
          paramIndex: null,
          literalPattern:
            typeof node.right.value === 'string'
              ? node.right.value
              : String(node.right.value ?? ''),
        });
      } else {
        counters.likePatterns.push({
          clause,
          paramIndex: null,
          literalPattern: '',
        });
      }
    }
    validateExpressionNode(node.right, clause, depth + 1, counters);
    return;
  }

  throw new QueryGatewayError(
    'UNSUPPORTED_QUERY',
    `Unsupported SQL AST node type "${nodeType || 'unknown'}" in ${clause} clause.`,
    400
  );
}

/**
 * Validates that a parsed SQL AST strictly adheres to Stage 10's read-only SELECT allowlist.
 */
export function validateParsedSelectAst(
  parseResult: AstParseResult,
  options: AstValidationOptions = {}
): ParsedSelectQuery {
  const defaultSchema = (options.defaultSchema?.trim() || 'main');
  const parameterStyle = options.parameterStyle ?? 'QUESTION_MARK';
  const systemSchemas = new Set(
    (options.systemSchemas ?? ['pg_catalog', 'information_schema', 'pg_toast', 'mysql', 'performance_schema', 'sys', 'temp']).map(
      (s) => s.toLowerCase()
    )
  );
  if (parseResult.statementType !== 'select') {
    throw new QueryGatewayError(
      'READ_ONLY_OPERATION_REQUIRED',
      `Only read-only SELECT queries are permitted; "${parseResult.statementType.toUpperCase()}" statements are rejected.`,
      400
    );
  }

  const ast = parseResult.statementAst;

  // Reject CTEs, set operations (UNION/INTERSECT/EXCEPT), locking clauses, GROUP BY, HAVING, WINDOW
  if (ast.with !== null && ast.with !== undefined) {
    throw new QueryGatewayError('UNSUPPORTED_QUERY', 'WITH / CTE clauses are not supported.', 400);
  }
  if (ast._next !== undefined && ast._next !== null) {
    throw new QueryGatewayError('UNSUPPORTED_QUERY', 'Compound set operations (UNION/INTERSECT/EXCEPT) are not supported.', 400);
  }
  if (ast.set_op !== undefined && ast.set_op !== null) {
    throw new QueryGatewayError('UNSUPPORTED_QUERY', 'Compound set operations are not supported.', 400);
  }
  if (ast.groupby !== null && ast.groupby !== undefined) {
    throw new QueryGatewayError('UNSUPPORTED_QUERY', 'GROUP BY clauses are not supported in Stage 10.', 400);
  }
  if (ast.having !== null && ast.having !== undefined) {
    throw new QueryGatewayError('UNSUPPORTED_QUERY', 'HAVING clauses are not supported in Stage 10.', 400);
  }
  if (ast.for_update !== null && ast.for_update !== undefined) {
    throw new QueryGatewayError('READ_ONLY_OPERATION_REQUIRED', 'Row locking clauses are not supported.', 400);
  }

  // Validate FROM tables
  if (!Array.isArray(ast.from) || ast.from.length === 0) {
    throw new QueryGatewayError(
      'UNSUPPORTED_QUERY',
      'SELECT query must reference at least one table in a FROM clause.',
      400
    );
  }
  if (ast.from.length > QUERY_GATEWAY_LIMITS.MAX_JOIN_TABLES) {
    throw new QueryGatewayError(
      'QUERY_LIMIT_EXCEEDED',
      `Number of tables in FROM/JOIN (${ast.from.length}) exceeds limit (${QUERY_GATEWAY_LIMITS.MAX_JOIN_TABLES}).`,
      400
    );
  }

  const counters: WalkCounters = {
    placeholderCount: 0,
    maxDollarIndex: 0,
    dollarIndices: new Set<number>(),
    parameterStyle,
    referencedColumns: [],
    whereOperators: [],
    likePatterns: [],
  };

  const tables: ParsedTableReference[] = [];
  const seenRefs = new Set<string>();

  for (let i = 0; i < ast.from.length; i += 1) {
    const entry = ast.from[i];
    if (!isRecord(entry) || typeof entry.table !== 'string' || !entry.table.trim()) {
      throw new QueryGatewayError(
        'UNSUPPORTED_QUERY',
        'Derived tables, subqueries, and table-valued functions are not supported in FROM.',
        400
      );
    }

    const dbQual = typeof entry.db === 'string' && entry.db.trim() !== '' ? entry.db.trim() : defaultSchema;
    const dbQualLower = dbQual.toLowerCase();
    if (
      systemSchemas.has(dbQualLower) ||
      dbQualLower.startsWith('sqlite_') ||
      dbQualLower !== defaultSchema.toLowerCase()
    ) {
      throw new QueryGatewayError(
        'UNKNOWN_TABLE',
        `Database schema qualifier "${dbQual}" is not permitted.`,
        400
      );
    }

    const tableName = entry.table.trim();
    if (tableName.toLowerCase().startsWith('sqlite_')) {
      throw new QueryGatewayError(
        'UNKNOWN_TABLE',
        'Access to internal SQLite system tables is not permitted.',
        400
      );
    }

    const alias = typeof entry.as === 'string' && entry.as.trim() !== '' ? entry.as.trim() : null;
    const effectiveRef = (alias ?? tableName).toLowerCase();
    if (seenRefs.has(effectiveRef)) {
      throw new QueryGatewayError(
        'AMBIGUOUS_COLUMN',
        `Duplicate table reference or alias "${alias ?? tableName}" in FROM clause.`,
        400
      );
    }
    seenRefs.add(effectiveRef);

    let joinType: string | null = null;
    if (i > 0) {
      const rawJoin = typeof entry.join === 'string' ? entry.join.toUpperCase().trim() : '';
      if (!ALLOWED_JOIN_TYPES.has(rawJoin)) {
        throw new QueryGatewayError(
          'UNSUPPORTED_QUERY',
          `Unsupported JOIN type "${rawJoin || 'IMPLICIT/CROSS'}". Use INNER JOIN or LEFT JOIN with ON.`,
          400
        );
      }
      joinType = rawJoin;
      if (!entry.on) {
        throw new QueryGatewayError('UNSUPPORTED_QUERY', 'JOIN requires an explicit ON condition.', 400);
      }
      validateExpressionNode(entry.on, 'JOIN_ON', 0, counters);
    }

    tables.push({
      schemaName: dbQual,
      tableName,
      alias,
      effectiveRef: alias ?? tableName,
      joinType,
    });
  }

  // Validate SELECT projection columns (explicit column_ref only; reject *, expressions, aggregates, subqueries)
  if (!Array.isArray(ast.columns) || ast.columns.length === 0) {
    throw new QueryGatewayError('UNRESOLVED_PROJECTION', 'SELECT must specify projection columns.', 400);
  }
  if (ast.columns.length > QUERY_GATEWAY_LIMITS.MAX_PROJECTION_COLUMNS) {
    throw new QueryGatewayError(
      'QUERY_LIMIT_EXCEEDED',
      `Projection column count (${ast.columns.length}) exceeds limit (${QUERY_GATEWAY_LIMITS.MAX_PROJECTION_COLUMNS}).`,
      400
    );
  }

  const projections: ParsedColumnProjection[] = [];
  const seenOutputFields = new Set<string>();

  for (const colItem of ast.columns) {
    if (!isRecord(colItem) || !isRecord(colItem.expr)) {
      throw new QueryGatewayError('UNRESOLVED_PROJECTION', 'Invalid SELECT projection item.', 400);
    }

    if (colItem.expr.type !== 'column_ref') {
      throw new QueryGatewayError(
        'UNRESOLVED_PROJECTION',
        `Unsupported projection expression type "${String(colItem.expr.type)}"; only direct column references are allowed.`,
        400
      );
    }

    const colName = extractColumnName(colItem.expr.column);
    if (colName === '*') {
      throw new QueryGatewayError(
        'UNRESOLVED_PROJECTION',
        'Wildcard "*" projection is not allowed; specify explicit columns.',
        400
      );
    }

    const tableQualifier =
      typeof colItem.expr.table === 'string' && colItem.expr.table.trim() !== ''
        ? colItem.expr.table.trim()
        : null;

    const alias =
      typeof colItem.as === 'string' && colItem.as.trim() !== '' ? colItem.as.trim() : null;
    const outputField = alias ?? colName;
    const normalizedOut = outputField.toLowerCase();

    if (seenOutputFields.has(normalizedOut)) {
      throw new QueryGatewayError(
        'AMBIGUOUS_COLUMN',
        `Duplicate output column or alias "${outputField}" in SELECT projection.`,
        400
      );
    }
    seenOutputFields.add(normalizedOut);

    projections.push({
      tableQualifier,
      columnName: colName,
      alias,
      outputField,
    });
  }

  // Validate WHERE clause
  if (ast.where !== null && ast.where !== undefined) {
    validateExpressionNode(ast.where, 'WHERE', 0, counters);
  }

  // Validate ORDER BY clause (direct column references only)
  if (ast.orderby !== null && ast.orderby !== undefined) {
    if (!Array.isArray(ast.orderby)) {
      throw new QueryGatewayError('UNSUPPORTED_QUERY', 'Invalid ORDER BY clause.', 400);
    }
    if (ast.orderby.length > QUERY_GATEWAY_LIMITS.MAX_ORDER_BY_ITEMS) {
      throw new QueryGatewayError(
        'QUERY_LIMIT_EXCEEDED',
        `ORDER BY count (${ast.orderby.length}) exceeds limit (${QUERY_GATEWAY_LIMITS.MAX_ORDER_BY_ITEMS}).`,
        400
      );
    }
    for (const orderItem of ast.orderby) {
      if (!isRecord(orderItem) || !isRecord(orderItem.expr) || orderItem.expr.type !== 'column_ref') {
        throw new QueryGatewayError(
          'UNSUPPORTED_QUERY',
          'ORDER BY only supports direct column references.',
          400
        );
      }
      const colName = extractColumnName(orderItem.expr.column);
      if (colName === '*') {
        throw new QueryGatewayError('UNSUPPORTED_QUERY', 'ORDER BY cannot use "*".', 400);
      }
      const tableQual =
        typeof orderItem.expr.table === 'string' && orderItem.expr.table.trim() !== ''
          ? orderItem.expr.table.trim()
          : null;
      counters.referencedColumns.push({
        clause: 'ORDER_BY',
        tableQualifier: tableQual,
        columnName: colName,
      });
    }
  }

  // Validate LIMIT clause (note: PostgreSQL AST represents absent LIMIT as { seperator: '', value: [] })
  let requestedLimit: number | null = null;
  if (ast.limit !== null && ast.limit !== undefined) {
    if (!isRecord(ast.limit) || !Array.isArray(ast.limit.value)) {
      throw new QueryGatewayError('UNSUPPORTED_QUERY', 'Invalid LIMIT clause.', 400);
    }
    if (ast.limit.value.length === 0) {
      if (ast.limit.seperator !== '') {
        throw new QueryGatewayError('UNSUPPORTED_QUERY', 'Invalid LIMIT clause.', 400);
      }
    } else {
      if (ast.limit.value.length > 1) {
        throw new QueryGatewayError(
          'UNSUPPORTED_QUERY',
          'LIMIT with multiple/OFFSET expressions is not supported; pass simple integer LIMIT N.',
          400
        );
      }
      const limitExpr = ast.limit.value[0];
      if (!isRecord(limitExpr) || limitExpr.type !== 'number' || typeof limitExpr.value !== 'number') {
        throw new QueryGatewayError('UNSUPPORTED_QUERY', 'LIMIT must be a positive integer constant.', 400);
      }
      if (
        !Number.isInteger(limitExpr.value) ||
        limitExpr.value < 1 ||
        limitExpr.value > QUERY_GATEWAY_LIMITS.MAX_RESULT_ROWS
      ) {
        throw new QueryGatewayError(
          'QUERY_LIMIT_EXCEEDED',
          `Requested LIMIT (${limitExpr.value}) must be between 1 and ${QUERY_GATEWAY_LIMITS.MAX_RESULT_ROWS}.`,
          400
        );
      }
      requestedLimit = limitExpr.value;
    }
  }

  if (parameterStyle === 'DOLLAR_NUMBERED') {
    for (let idx = 1; idx <= counters.maxDollarIndex; idx += 1) {
      if (!counters.dollarIndices.has(idx)) {
        throw new QueryGatewayError(
          'INVALID_PARAMETERS',
          `PostgreSQL parameter placeholder "$${idx}" is missing from sequential "$1..$${counters.maxDollarIndex}" binding sequence.`,
          400
        );
      }
    }
    counters.placeholderCount = counters.maxDollarIndex;
  }

  return {
    statementType: 'select',
    ast,
    tables,
    projections,
    referencedColumns: counters.referencedColumns,
    placeholderCount: counters.placeholderCount,
    requestedLimit,
    whereOperators: counters.whereOperators,
    likePatterns: counters.likePatterns,
  };
}

/**
 * Validates and normalizes positional parameters before driver-native binding.
 */
export function validateBindParameters(
  rawParameters: unknown,
  expectedCount: number,
  databaseType: DatabaseType = 'sqlite'
): AdapterBindValue[] {
  if (rawParameters === undefined) {
    if (expectedCount !== 0) {
      throw new QueryGatewayError(
        'INVALID_PARAMETERS',
        `Missing parameters: query requires ${expectedCount} positional parameter(s).`,
        400
      );
    }
    return [];
  }

  if (!Array.isArray(rawParameters)) {
    throw new QueryGatewayError(
      'INVALID_PARAMETERS',
      'parameters must be an array.',
      400
    );
  }

  if (rawParameters.length > QUERY_GATEWAY_LIMITS.MAX_PARAMETERS) {
    throw new QueryGatewayError(
      'QUERY_LIMIT_EXCEEDED',
      `Parameter count (${rawParameters.length}) exceeds maximum limit (${QUERY_GATEWAY_LIMITS.MAX_PARAMETERS}).`,
      400
    );
  }

  if (rawParameters.length !== expectedCount) {
    throw new QueryGatewayError(
      'INVALID_PARAMETERS',
      `Parameter count mismatch: query has ${expectedCount} placeholder(s), received ${rawParameters.length}.`,
      400
    );
  }

  return rawParameters.map((param, idx): AdapterBindValue => {
    if (param === null) {
      return null;
    }
    if (typeof param === 'string') {
      if (param.length > 1000) {
        throw new QueryGatewayError(
          'INVALID_PARAMETERS',
          `String parameter at index ${idx} exceeds maximum length (1000).`,
          400
        );
      }
      return param;
    }
    if (typeof param === 'number') {
      if (!Number.isFinite(param)) {
        throw new QueryGatewayError(
          'INVALID_PARAMETERS',
          `Numeric parameter at index ${idx} must be finite.`,
          400
        );
      }
      return param;
    }
    if (typeof param === 'boolean') {
      return databaseType === 'sqlite' ? (param ? 1 : 0) : param;
    }
    throw new QueryGatewayError(
      'INVALID_PARAMETERS',
      `Invalid parameter type at index ${idx}: expected string, number, boolean, or null.`,
      400
    );
  });
}
