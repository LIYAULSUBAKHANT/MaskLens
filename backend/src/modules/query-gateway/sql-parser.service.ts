import { Parser } from 'node-sql-parser';
import { SqlParserDialect } from '../database-adapters/database-adapter.types';
import {
  QUERY_GATEWAY_LIMITS,
  QueryGatewayError,
} from './query-gateway.types';

const parser = new Parser();

export interface AstParseResult {
  statementAst: Record<string, unknown>;
  statementType: string;
  dialect: SqlParserDialect;
}

function stripEmptyTrailingStatements(rawStatements: unknown[]): Record<string, unknown>[] {
  return rawStatements.filter(
    (item): item is Record<string, unknown> =>
      typeof item === 'object' && item !== null && !Array.isArray(item)
  );
}

/**
 * Parses SQL into a single AST for the selected server-configured SQL dialect using node-sql-parser.
 * Never treats comments or string literals as executable keywords and rejects multi-statement inputs.
 */
export function parseSqlToAst(
  rawSql: string,
  dialect: SqlParserDialect = 'SQLite'
): AstParseResult {
  if (typeof rawSql !== 'string') {
    throw new QueryGatewayError('INVALID_SQL', 'SQL query must be a string.', 400);
  }

  const trimmed = rawSql.trim();
  if (!trimmed) {
    throw new QueryGatewayError('INVALID_SQL', 'SQL query cannot be empty.', 400);
  }

  if (trimmed.includes('\0')) {
    throw new QueryGatewayError('INVALID_SQL', 'SQL query contains invalid null bytes.', 400);
  }

  if (trimmed.length > QUERY_GATEWAY_LIMITS.MAX_SQL_LENGTH) {
    throw new QueryGatewayError(
      'QUERY_LIMIT_EXCEEDED',
      `SQL query length (${trimmed.length}) exceeds maximum allowed limit (${QUERY_GATEWAY_LIMITS.MAX_SQL_LENGTH}).`,
      400
    );
  }

  let parsed: unknown;
  try {
    parsed = parser.astify(trimmed, { database: dialect });
  } catch {
    throw new QueryGatewayError(
      'INVALID_SQL',
      `Malformed or unsupported ${dialect} SQL query syntax.`,
      400
    );
  }

  if (Array.isArray(parsed)) {
    const statements = stripEmptyTrailingStatements(parsed);
    if (statements.length === 0) {
      throw new QueryGatewayError('INVALID_SQL', 'SQL query contains no valid statements.', 400);
    }
    if (statements.length > 1) {
      throw new QueryGatewayError(
        'MULTIPLE_STATEMENTS_NOT_ALLOWED',
        'Multiple SQL statements are not permitted in a single request.',
        400
      );
    }
    const single = statements[0];
    const stmtType = typeof single.type === 'string' ? single.type.toLowerCase() : 'unknown';
    return { statementAst: single, statementType: stmtType, dialect };
  }

  if (typeof parsed !== 'object' || parsed === null) {
    throw new QueryGatewayError('INVALID_SQL', 'Unable to parse SQL statement into AST.', 400);
  }

  const record = parsed as Record<string, unknown>;
  const stmtType = typeof record.type === 'string' ? record.type.toLowerCase() : 'unknown';
  return { statementAst: record, statementType: stmtType, dialect };
}

/**
 * Serializes a validated single AST back into canonical dialect SQL for execution.
 */
export function astToSql(
  ast: Record<string, unknown>,
  dialect: SqlParserDialect = 'SQLite'
): string {
  return parser.sqlify(ast as unknown as Parameters<typeof parser.sqlify>[0], {
    database: dialect,
  });
}
