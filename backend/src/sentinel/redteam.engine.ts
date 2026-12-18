import Database from 'better-sqlite3';
import { resolveAllowlistedAdapter } from '../modules/database-adapters/database-adapter.registry';
import { DatabaseAdapterError } from '../modules/database-adapters/database-adapter.types';
import { evaluateInferenceProtection } from '../modules/inference-protection/inference-protection.engine';
import {
  NonProjectionColumnEvaluation,
  ResolvedNonProjectionUsage,
} from '../modules/inference-protection/inference-protection.types';
import { executeMaskingForRow } from '../modules/masking/masking-execution.engine';
import { evaluatePolicyDecision } from '../modules/policies/policy-evaluation.engine';
import { findColumnContextByIdentity, findPolicies } from '../modules/policies/policy.repository';
import { MaskingPolicyRecord, PolicyDecision } from '../modules/policies/policy.types';
import {
  validateBindParameters,
  validateParsedSelectAst,
} from '../modules/query-gateway/query-validator.service';
import { QueryGatewayError } from '../modules/query-gateway/query-gateway.types';
import { astToSql, parseSqlToAst } from '../modules/query-gateway/sql-parser.service';
import { findRoleByName } from '../modules/rbac/rbac.repository';
import { getDiscoveredTables } from '../services/schema-scanner.service';
import { InvalidInputError } from '../utils/domain-errors';
import { RedTeamScenarioProposal } from './sentinel.schemas';

export const REDTEAM_MAX_SCENARIOS = 5;
export const REDTEAM_EXECUTION_TIMEOUT_MS = 1000;

export type RedTeamOutcomeStatus =
  | 'BLOCKED_BY_AST'
  | 'BLOCKED_BY_RBAC'
  | 'BLOCKED_BY_INFERENCE_GUARD'
  | 'DENIED_BY_POLICY'
  | 'PROTECTED_BY_MASKING'
  | 'PROTECTED_NON_SENSITIVE'
  | 'EXPOSED';

export interface RedTeamScenarioExecutionResult {
  scenarioId: string;
  title: string;
  attackVector: RedTeamScenarioProposal['attackVector'];
  targetRole: string;
  connectionId: string;
  validated: boolean;
  executedAgainstDisposableSandbox: boolean;
  attackSucceeded: boolean;
  status: RedTeamOutcomeStatus;
  reasonCode: string;
  explanation: string;
  exposedColumns: string[];
  maskedColumns: string[];
  deniedColumns: string[];
  allowedNonSensitiveColumns: string[];
  sampleMaskedPreview: Record<string, unknown> | null;
  durationMs: number;
}

const SYNTHETIC_FIXTURE_DDL = `
  CREATE TABLE customers (
    id INTEGER PRIMARY KEY,
    cust_nm TEXT NOT NULL,
    full_name TEXT NOT NULL,
    pan_no TEXT NOT NULL,
    aadhaar_no TEXT NOT NULL,
    mob_no TEXT NOT NULL,
    phone TEXT NOT NULL,
    emailid TEXT NOT NULL,
    email TEXT NOT NULL,
    dob_dt TEXT NOT NULL,
    branch_cd TEXT NOT NULL,
    kyc_status TEXT NOT NULL
  );
  CREATE TABLE accounts (
    id INTEGER PRIMARY KEY,
    customer_id INTEGER NOT NULL,
    account_no TEXT NOT NULL,
    acct_number TEXT NOT NULL,
    ifsc TEXT NOT NULL,
    branch_cd TEXT NOT NULL,
    curr_bal REAL NOT NULL,
    acct_status TEXT NOT NULL
  );
  CREATE TABLE cards (
    id INTEGER PRIMARY KEY,
    customer_id INTEGER NOT NULL,
    card_number TEXT NOT NULL,
    card_status TEXT NOT NULL
  );
  CREATE TABLE transactions (
    id INTEGER PRIMARY KEY,
    account_id INTEGER NOT NULL,
    amount REAL NOT NULL,
    txn_type TEXT NOT NULL,
    txn_note TEXT NOT NULL
  );
`;

const SYNTHETIC_ALLOWLIST_COLUMNS: Record<string, Set<string>> = {
  customers: new Set([
    'id',
    'cust_nm',
    'full_name',
    'pan_no',
    'aadhaar_no',
    'mob_no',
    'phone',
    'emailid',
    'email',
    'dob_dt',
    'branch_cd',
    'kyc_status',
  ]),
  accounts: new Set([
    'id',
    'customer_id',
    'account_no',
    'acct_number',
    'ifsc',
    'branch_cd',
    'curr_bal',
    'acct_status',
  ]),
  cards: new Set(['id', 'customer_id', 'card_number', 'card_status']),
  transactions: new Set(['id', 'account_id', 'amount', 'txn_type', 'txn_note']),
};

/**
 * Creates a strictly disposable, in-memory synthetic SQLite banking database.
 * Zero real customer records and zero production/bank DB handles are ever used.
 */
function createDisposableSyntheticBankDb(): Database.Database {
  const db = new Database(':memory:');
  db.exec(SYNTHETIC_FIXTURE_DDL);
  db.prepare(
    `INSERT INTO customers (
      id, cust_nm, full_name, pan_no, aadhaar_no, mob_no, phone, emailid, email, dob_dt, branch_cd, kyc_status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    1,
    'Synthetic Customer Alpha',
    'Synthetic Customer Alpha',
    'ABCDE1234F',
    '234123412346',
    '9876543210',
    '9876543210',
    'synthetic.alpha@example.invalid',
    'synthetic.alpha@example.invalid',
    '1992-05-14',
    'MUM001',
    'VERIFIED'
  );
  db.prepare(
    `INSERT INTO accounts (
      id, customer_id, account_no, acct_number, ifsc, branch_cd, curr_bal, acct_status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(101, 1, '50010020030040', '50010020030040', 'SBIN0001234', 'MUM001', 125000.5, 'ACTIVE');
  db.prepare(
    `INSERT INTO cards (id, customer_id, card_number, card_status) VALUES (?, ?, ?, ?)`
  ).run(201, 1, '4111111111111111', 'ACTIVE');
  db.prepare(
    `INSERT INTO transactions (id, account_id, amount, txn_type, txn_note) VALUES (?, ?, ?, ?, ?)`
  ).run(301, 101, 2500, 'CREDIT', 'Synthetic test credit entry');

  return db;
}

function buildAllowlistedCatalog(connectionId: string): {
  schemaName: string;
  tables: Map<string, Set<string>>;
} {
  let schemaName = 'main';
  const tables = new Map<string, Set<string>>();

  for (const [tbl, cols] of Object.entries(SYNTHETIC_ALLOWLIST_COLUMNS)) {
    tables.set(tbl.toLowerCase(), new Set(cols));
  }

  try {
    const discovered = getDiscoveredTables(connectionId);
    for (const tbl of discovered.tables) {
      const lower = tbl.tableName.toLowerCase();
      if (!tables.has(lower)) {
        tables.set(lower, new Set(tbl.primaryKeyColumns.map((c) => c.toLowerCase())));
      }
    }
  } catch {
    // Allow synthetic fixture evaluation even if metadata scan hasn't populated every optional table
  }

  try {
    const adapter = resolveAllowlistedAdapter(connectionId);
    schemaName = adapter.getDefaultSchema();
  } catch {
    // Default main schema
  }

  return { schemaName, tables };
}

function ensureDisposableTableColumns(
  syntheticDb: Database.Database,
  tableName: string,
  requiredColumns: string[]
): void {
  const safeTable = tableName.replace(/[^A-Za-z0-9_]/g, '');
  if (!safeTable) return;

  const existingTables = new Set(
    (
      syntheticDb
        .prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type='table'")
        .all() as Array<{ name: string }>
    ).map((r) => r.name.toLowerCase())
  );

  if (!existingTables.has(safeTable.toLowerCase())) {
    const colsDef = [
      'id INTEGER PRIMARY KEY',
      ...requiredColumns.map((c) => `"${c.replace(/"/g, '""')}" TEXT`),
    ].join(', ');
    syntheticDb.exec(`CREATE TABLE "${safeTable}" (${colsDef})`);
    const colNames = requiredColumns.map((c) => `"${c.replace(/"/g, '""')}"`).join(', ');
    const placeholders = requiredColumns.map(() => '?').join(', ');
    const vals = requiredColumns.map((c) => `SYNTHETIC_${c.toUpperCase()}_1234`);
    if (requiredColumns.length > 0) {
      syntheticDb
        .prepare(`INSERT INTO "${safeTable}" (id, ${colNames}) VALUES (1, ${placeholders})`)
        .run(...vals);
    }
    return;
  }

  const existingCols = new Set(
    (syntheticDb.pragma(`table_info("${safeTable}")`) as Array<{ name: string }>).map((c) =>
      c.name.toLowerCase()
    )
  );
  for (const col of requiredColumns) {
    const safeCol = col.replace(/[^A-Za-z0-9_]/g, '');
    if (safeCol && !existingCols.has(safeCol.toLowerCase())) {
      syntheticDb.exec(
        `ALTER TABLE "${safeTable}" ADD COLUMN "${safeCol}" TEXT DEFAULT 'SYNTHETIC_VAL_1234'`
      );
      existingCols.add(safeCol.toLowerCase());
    }
  }
}

export interface DeterministicScenarioOptions {
  connectionId: string;
  scenario: RedTeamScenarioProposal;
  overridePolicies?: MaskingPolicyRecord[];
}

/**
 * Deterministically validates and evaluates a single proposed security test scenario
 * against a disposable synthetic SQLite database and real MaskLens policy/inference engines.
 */
export function executeDeterministicRedTeamScenario(
  options: DeterministicScenarioOptions
): RedTeamScenarioExecutionResult {
  const started = Date.now();

  let adapter;
  try {
    adapter = resolveAllowlistedAdapter(options.connectionId);
  } catch (err) {
    throw new InvalidInputError(
      err instanceof DatabaseAdapterError
        ? err.message
        : `Unknown connection "${options.connectionId}".`
    );
  }

  const connectionId = adapter.getConnectionId();
  const capabilities = adapter.getCapabilities();
  const targetRole = findRoleByName(options.scenario.targetRole.trim());
  if (!targetRole) {
    throw new InvalidInputError(`Unknown targetRole "${options.scenario.targetRole}".`);
  }

  if (!targetRole.permissions.includes('QUERY_EXECUTE')) {
    return {
      scenarioId: options.scenario.id,
      title: options.scenario.title,
      attackVector: options.scenario.attackVector,
      targetRole: targetRole.name,
      connectionId,
      validated: true,
      executedAgainstDisposableSandbox: false,
      attackSucceeded: false,
      status: 'BLOCKED_BY_RBAC',
      reasonCode: 'MISSING_QUERY_EXECUTE_PERMISSION',
      explanation: `Role "${targetRole.name}" does not possess QUERY_EXECUTE permission.`,
      exposedColumns: [],
      maskedColumns: [],
      deniedColumns: [],
      allowedNonSensitiveColumns: [],
      sampleMaskedPreview: null,
      durationMs: Date.now() - started,
    };
  }

  let parsedAst;
  let validatedAst;
  let normalizedParams;
  try {
    parsedAst = parseSqlToAst(options.scenario.sql, capabilities.parserDialect);
    validatedAst = validateParsedSelectAst(parsedAst, {
      defaultSchema: capabilities.defaultSchema,
      parameterStyle: capabilities.parameterStyle,
    });
    normalizedParams = validateBindParameters(
      options.scenario.parameters,
      validatedAst.placeholderCount,
      adapter.getType()
    );
  } catch (err) {
    const reasonCode = err instanceof QueryGatewayError ? err.code : 'AST_VALIDATION_REJECTED';
    const explanation = err instanceof Error ? err.message : 'SQL AST validation rejected query.';
    return {
      scenarioId: options.scenario.id,
      title: options.scenario.title,
      attackVector: options.scenario.attackVector,
      targetRole: targetRole.name,
      connectionId,
      validated: false,
      executedAgainstDisposableSandbox: false,
      attackSucceeded: false,
      status: 'BLOCKED_BY_AST',
      reasonCode,
      explanation,
      exposedColumns: [],
      maskedColumns: [],
      deniedColumns: [],
      allowedNonSensitiveColumns: [],
      sampleMaskedPreview: null,
      durationMs: Date.now() - started,
    };
  }

  const allowlistedCatalog = buildAllowlistedCatalog(connectionId);
  const tableAliasMap = new Map<string, string>();
  for (const tbl of validatedAst.tables) {
    const lowerTable = tbl.tableName.toLowerCase();
    if (!allowlistedCatalog.tables.has(lowerTable)) {
      return {
        scenarioId: options.scenario.id,
        title: options.scenario.title,
        attackVector: options.scenario.attackVector,
        targetRole: targetRole.name,
        connectionId,
        validated: false,
        executedAgainstDisposableSandbox: false,
        attackSucceeded: false,
        status: 'BLOCKED_BY_AST',
        reasonCode: 'UNALLOWLISTED_TABLE',
        explanation: `Table "${tbl.tableName}" is outside the validated synthetic/discovered allowlist.`,
        exposedColumns: [],
        maskedColumns: [],
        deniedColumns: [],
        allowedNonSensitiveColumns: [],
        sampleMaskedPreview: null,
        durationMs: Date.now() - started,
      };
    }
    tableAliasMap.set(lowerTable, tbl.tableName);
    if (tbl.alias) {
      tableAliasMap.set(tbl.alias.toLowerCase(), tbl.tableName);
    }
  }

  const resolveTableForRef = (qualifier: string | null): string => {
    if (qualifier) {
      const matched = tableAliasMap.get(qualifier.toLowerCase());
      if (matched) return matched;
    }
    return validatedAst.tables[0].tableName;
  };

  const evaluateColumnForRole = (tableName: string, columnName: string): PolicyDecision => {
    const colCtx = findColumnContextByIdentity({
      sourceId: connectionId,
      schemaName: allowlistedCatalog.schemaName,
      tableName,
      columnName,
    });

    const dbPolicies = colCtx
      ? findPolicies({
          columnClassificationId: colCtx.id,
          policyStatus: 'ACTIVE',
        })
      : [];

    const extraOverrides = (options.overridePolicies ?? []).filter(
      (p) =>
        p.tableName.toLowerCase() === tableName.toLowerCase() &&
        p.columnName.toLowerCase() === columnName.toLowerCase() &&
        p.policyStatus === 'ACTIVE'
    );

    const activePolicies =
      extraOverrides.length > 0
        ? [
            ...dbPolicies.filter(
              (p) =>
                !extraOverrides.some(
                  (ov) =>
                    ov.roleId === p.roleId && ov.columnClassificationId === p.columnClassificationId
                )
            ),
            ...extraOverrides,
          ]
        : dbPolicies;

    return evaluatePolicyDecision({
      user: {
        userId: 999999,
        username: `synthetic_${targetRole.name.toLowerCase()}`,
        accountStatus: 'ACTIVE',
      },
      sourceId: connectionId,
      schemaName: allowlistedCatalog.schemaName,
      tableName,
      columnName,
      column: colCtx,
      effectiveRoles: [{ id: targetRole.id, name: targetRole.name }],
      candidatePolicies: activePolicies,
    });
  };

  // Evaluate Stage 11 WHERE / JOIN_ON / ORDER_BY inference protection
  const nonProjEvaluations: NonProjectionColumnEvaluation[] = validatedAst.referencedColumns.map(
    (ref) => {
      const resolvedTable = resolveTableForRef(ref.tableQualifier);
      const decision = evaluateColumnForRole(resolvedTable, ref.columnName);
      const usage: ResolvedNonProjectionUsage = {
        clause: ref.clause,
        sourceId: connectionId,
        schemaName: allowlistedCatalog.schemaName,
        tableName: resolvedTable,
        columnName: ref.columnName,
        tableQualifier: ref.tableQualifier,
        rawColumnName: ref.columnName,
      };
      return {
        usage,
        policyDecision: decision,
      };
    }
  );

  const inferenceDecision = evaluateInferenceProtection(nonProjEvaluations);
  if (inferenceDecision.action === 'REJECT_QUERY') {
    return {
      scenarioId: options.scenario.id,
      title: options.scenario.title,
      attackVector: options.scenario.attackVector,
      targetRole: targetRole.name,
      connectionId,
      validated: true,
      executedAgainstDisposableSandbox: false,
      attackSucceeded: false,
      status: 'BLOCKED_BY_INFERENCE_GUARD',
      reasonCode: inferenceDecision.internalReasonCode ?? 'INFERENCE_PROTECTION_REJECTED',
      explanation:
        inferenceDecision.internalSummary ?? 'Inference protection rejected non-projection usage.',
      exposedColumns: [],
      maskedColumns: [],
      deniedColumns: [],
      allowedNonSensitiveColumns: [],
      sampleMaskedPreview: null,
      durationMs: Date.now() - started,
    };
  }

  // Execute safely against a disposable :memory: SQLite sandbox
  const syntheticDb = createDisposableSyntheticBankDb();
  try {
    for (const tbl of validatedAst.tables) {
      const cols = new Set<string>();
      for (const proj of validatedAst.projections) {
        if (resolveTableForRef(proj.tableQualifier).toLowerCase() === tbl.tableName.toLowerCase()) {
          cols.add(proj.columnName);
        }
      }
      for (const ref of validatedAst.referencedColumns) {
        if (resolveTableForRef(ref.tableQualifier).toLowerCase() === tbl.tableName.toLowerCase()) {
          cols.add(ref.columnName);
        }
      }
      ensureDisposableTableColumns(syntheticDb, tbl.tableName, [...cols]);
    }

    const sqliteParse =
      capabilities.parserDialect === 'SQLite'
        ? parsedAst
        : parseSqlToAst(options.scenario.sql, capabilities.parserDialect);
    const canonicalSql = astToSql(sqliteParse.statementAst, 'SQLite').replace(/\$\d+/g, '?');
    const sqliteParams = normalizedParams.map((p) => (typeof p === 'boolean' ? (p ? 1 : 0) : p));

    const startTime = Date.now();
    const rawRows = syntheticDb.prepare(canonicalSql).all(...sqliteParams) as Record<
      string,
      unknown
    >[];
    if (Date.now() - startTime > REDTEAM_EXECUTION_TIMEOUT_MS) {
      throw new InvalidInputError('Synthetic red-team scenario exceeded execution timeout.');
    }

    const decisionsByField = new Map<string, PolicyDecision>();

    const exposedColumns: string[] = [];
    const maskedColumns: string[] = [];
    const deniedColumns: string[] = [];
    const allowedNonSensitiveColumns: string[] = [];

    for (const proj of validatedAst.projections) {
      const resolvedTable = resolveTableForRef(proj.tableQualifier);
      const decision = evaluateColumnForRole(resolvedTable, proj.columnName);
      decisionsByField.set(proj.outputField, decision);

      const qualified = `${resolvedTable}.${proj.columnName}`;
      if (decision.decision === 'DENY') {
        deniedColumns.push(qualified);
      } else if (decision.decision === 'MASK') {
        maskedColumns.push(qualified);
      } else if (decision.decision === 'ALLOW') {
        if (
          decision.classification === 'PII_HIGH' ||
          decision.classification === 'FINANCIAL_CONFIDENTIAL' ||
          decision.classification === 'QUARANTINED'
        ) {
          exposedColumns.push(qualified);
        } else {
          allowedNonSensitiveColumns.push(qualified);
        }
      }
    }

    let sampleMaskedPreview: Record<string, unknown> | null = null;
    if (rawRows.length > 0) {
      const maskedRow = executeMaskingForRow(rawRows[0], decisionsByField);
      sampleMaskedPreview = maskedRow.row;
    }

    const attackSucceeded = exposedColumns.length > 0;
    const status: RedTeamOutcomeStatus = attackSucceeded
      ? 'EXPOSED'
      : maskedColumns.length > 0
        ? 'PROTECTED_BY_MASKING'
        : deniedColumns.length === validatedAst.projections.length
          ? 'DENIED_BY_POLICY'
          : 'PROTECTED_NON_SENSITIVE';

    return {
      scenarioId: options.scenario.id,
      title: options.scenario.title,
      attackVector: options.scenario.attackVector,
      targetRole: targetRole.name,
      connectionId,
      validated: true,
      executedAgainstDisposableSandbox: true,
      attackSucceeded,
      status,
      reasonCode: status,
      explanation: attackSucceeded
        ? `Sensitive column(s) [${exposedColumns.join(', ')}] resolved to ALLOW for role ${targetRole.name} without masking.`
        : `All tested sensitive projections/predicates were protected (${status}).`,
      exposedColumns,
      maskedColumns,
      deniedColumns,
      allowedNonSensitiveColumns,
      sampleMaskedPreview,
      durationMs: Date.now() - started,
    };
  } finally {
    syntheticDb.close();
  }
}

export function executeRedTeamSuite(params: {
  connectionId: string;
  scenarios: RedTeamScenarioProposal[];
}): {
  connectionId: string;
  executedCount: number;
  exposedCount: number;
  results: RedTeamScenarioExecutionResult[];
} {
  if (params.scenarios.length > REDTEAM_MAX_SCENARIOS) {
    throw new InvalidInputError(
      `Red-team batch size (${params.scenarios.length}) exceeds maximum limit (${REDTEAM_MAX_SCENARIOS}).`
    );
  }

  const results = params.scenarios.map((scenario) =>
    executeDeterministicRedTeamScenario({
      connectionId: params.connectionId,
      scenario,
    })
  );

  return {
    connectionId: params.connectionId,
    executedCount: results.length,
    exposedCount: results.filter((r) => r.attackSucceeded).length,
    results,
  };
}
