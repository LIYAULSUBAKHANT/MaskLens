import { SqliteDatabaseAdapter } from '../database-adapters/adapters/sqlite/sqlite.adapter';
import { DatabaseAdapter } from '../database-adapters/database-adapter.interface';
import {
  DEFAULT_BANK_CONNECTION_ID,
  resolveAllowlistedAdapter,
} from '../database-adapters/database-adapter.registry';
import {
  AdapterBindValue,
  DatabaseAdapterError,
  SqlParserDialect,
} from '../database-adapters/database-adapter.types';
import {
  ParsedSelectQuery,
  QUERY_GATEWAY_LIMITS,
  QueryGatewayError,
} from './query-gateway.types';
import { astToSql, parseSqlToAst } from './sql-parser.service';

export interface ReadOnlySqlExecutionOutput {
  rawRows: Record<string, unknown>[];
  rowLimitApplied: number;
  truncatedByLimit: boolean;
  executionMs: number;
}

function compileValidatedSelectSql(
  parsed: ParsedSelectQuery,
  dialect: SqlParserDialect
): { canonicalSql: string; rowLimitApplied: number } {
  const rowLimitApplied =
    parsed.requestedLimit ?? QUERY_GATEWAY_LIMITS.DEFAULT_RESULT_ROWS;

  const executionAst: Record<string, unknown> = { ...parsed.ast };
  if (parsed.requestedLimit === null) {
    executionAst.limit = {
      seperator: '',
      value: [{ type: 'number', value: rowLimitApplied + 1 }],
    };
  }

  let canonicalSql: string;
  try {
    canonicalSql = astToSql(executionAst, dialect);
    const reVerified = parseSqlToAst(canonicalSql, dialect);
    if (reVerified.statementType !== 'select') {
      throw new Error('Re-verification produced non-SELECT statement.');
    }
  } catch {
    throw new QueryGatewayError(
      'INVALID_SQL',
      'Failed to canonicalize validated SQL statement.',
      400
    );
  }

  return { canonicalSql, rowLimitApplied };
}

/**
 * Multi-database adapter execution entrypoint (SQLite, PostgreSQL, MySQL):
 * Compiles validated SELECT AST in the adapter's dialect and executes strictly read-only.
 */
export async function executeReadOnlySelectViaAdapter(
  adapter: DatabaseAdapter,
  parsed: ParsedSelectQuery,
  boundParameters: readonly AdapterBindValue[]
): Promise<ReadOnlySqlExecutionOutput> {
  const capabilities = adapter.getCapabilities();
  const { canonicalSql, rowLimitApplied } = compileValidatedSelectSql(
    parsed,
    capabilities.parserDialect
  );

  try {
    return await adapter.executeReadOnlySelect({
      canonicalSql,
      parameters: boundParameters,
      rowLimitApplied,
      enforceTruncationProbe: parsed.requestedLimit === null,
    });
  } catch (err) {
    if (err instanceof DatabaseAdapterError) {
      throw new QueryGatewayError(
        err.code === 'ADAPTER_READ_ONLY_VIOLATION'
          ? 'READ_ONLY_OPERATION_REQUIRED'
          : 'QUERY_EXECUTION_FAILED',
        err.message,
        err.statusCode
      );
    }
    throw new QueryGatewayError(
      'QUERY_EXECUTION_FAILED',
      'Read-only SQL execution failed against target data source.',
      400
    );
  }
}

/**
 * Synchronous read-only execution preserved for Stage 10-13 synchronous callers via SqliteDatabaseAdapter.
 */
export function executeReadOnlySelectQuery(
  parsed: ParsedSelectQuery,
  boundParameters: readonly AdapterBindValue[]
): ReadOnlySqlExecutionOutput {
  const adapter = resolveAllowlistedAdapter(DEFAULT_BANK_CONNECTION_ID);
  if (!(adapter instanceof SqliteDatabaseAdapter)) {
    throw new QueryGatewayError(
      'READ_ONLY_OPERATION_REQUIRED',
      'Synchronous query execution only supports the SQLite adapter.',
      500
    );
  }

  const { canonicalSql, rowLimitApplied } = compileValidatedSelectSql(parsed, 'SQLite');
  try {
    return adapter.executeReadOnlySelectSync({
      canonicalSql,
      parameters: boundParameters,
      rowLimitApplied,
      enforceTruncationProbe: parsed.requestedLimit === null,
    });
  } catch (err) {
    if (err instanceof DatabaseAdapterError) {
      throw new QueryGatewayError(
        err.code === 'ADAPTER_READ_ONLY_VIOLATION'
          ? 'READ_ONLY_OPERATION_REQUIRED'
          : 'QUERY_EXECUTION_FAILED',
        err.message,
        err.statusCode
      );
    }
    throw new QueryGatewayError(
      'QUERY_EXECUTION_FAILED',
      'Read-only SQL execution failed against target data source.',
      400
    );
  }
}
