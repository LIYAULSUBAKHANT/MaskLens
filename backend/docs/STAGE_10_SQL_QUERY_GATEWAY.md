# MaskLens — Stage 10 SQL Query Gateway

## 1. Objectives

Stage 10 implements the real **SQL Query Gateway** executing read-only SQLite queries against `dataset/saffron_bank.db` through an AST-validated, parameter-bound, metadata-resolved pipeline integrated with Stage 8 (Universal Policy Engine) and Stage 9 (Dynamic Data Masking Engine).

---

## 2. Architecture

```text
Authenticated User (Stage 6) + QUERY_EXECUTE RBAC (Stage 7)
                          │
                          ▼
             POST /api/query/execute (allowlist: sql, parameters)
                          │
                          ▼
         SQL AST Parser (node-sql-parser, SQLite grammar)
                          │
                          ▼
         AST Allowlist Validator & Bind Parameter Checker
                          │
                          ▼
       Metadata Resolver (Stage 3 schema_tables / schema_columns)
                          │
                          ▼
     Read-Only SQLite Execution (Stage 2 bankDb.readonly === true)
                          │
                          ▼
      Stage 8 Policy Evaluation + Stage 9 maskResolvedDataset()
                          │
                          ▼
       Sanitized Rows + Summary + Explain My Mask Response
```

---

## 3. SQL Parser Selection

- **Library:** `node-sql-parser` (`v5.4.0`, Apache-2.0, built-in TypeScript types) configured with `{ database: 'SQLite' }`.
- **Rationale:** Full lexical/grammar parsing of comments, string literals, table/column qualifiers, aliases, JOINs, and positional `?` placeholders without relying on regex or string splitting. Parsed ASTs are canonicalized back to SQL via `parser.sqlify` and re-verified before execution.

---

## 4. Supported SQL Subset

- **Supported:** Single `SELECT` statement over `main` schema base tables discovered in `schema_scans`, optional `INNER JOIN` / `LEFT JOIN` with explicit `ON` comparison expressions, explicit `column_ref` projections (with or without `AS` aliases, qualified or unambiguous unqualified identifiers), safe `WHERE` boolean/comparison expressions (`=`, `!=`, `<>`, `<`, `<=`, `>`, `>=`, `LIKE`, `NOT LIKE`, `IN`, `NOT IN`, `IS`, `IS NOT`, `BETWEEN`, `AND`, `OR`, `NOT`), direct-column `ORDER BY`, positional `?` placeholders, and positive integer `LIMIT` (`1..500`).
- **Rejected (Fail Closed):** Multiple statements, non-`SELECT` statements (`INSERT`, `UPDATE`, `DELETE`, `REPLACE`, `CREATE`, `ALTER`, `DROP`, `ATTACH`, `DETACH`, `PRAGMA`, `VACUUM`, transactions), CTEs (`WITH`), set operations (`UNION`/`INTERSECT`/`EXCEPT`), subqueries, aggregates (`COUNT`, `SUM`, etc.), function calls, wildcard `*` projections, literal/arithmetic projections, `GROUP BY`, `HAVING`, `ORDER BY` expressions/ordinals, named parameters (`:x`/`$x`), `sqlite_*` system tables, and unmapped/ambiguous identifiers.

---

## 5. AST Validation

Implemented in `query-validator.service.ts`:
- Statement type strictly `'select'`.
- Recursive AST node traversal up to `MAX_AST_DEPTH = 20` against an explicit operator/node allowlist.
- Rejects nested `ast` subqueries, derived tables, and duplicate output aliases.

---

## 6. Read-Only Execution

Implemented in `query-execution.service.ts`:
- Enforces `bankDb.open && bankDb.readonly` on the Stage 2 singleton `getBankDatabase()` connection.
- Iterates `bankDb.prepare(canonicalSql).iterate(...boundParams)` stopping at `rowLimitApplied` (injecting `LIMIT rowLimitApplied + 1` into the cloned AST when omitted to bound SQLite work and detect truncation).

---

## 7. Parameter Binding

- Accepts only positional `?` placeholders counted directly from validated AST `{ type: 'origin', value: '?' }` nodes.
- Rejects parameter count mismatches (`INVALID_PARAMETERS`), non-array `parameters`, oversized strings (`> 1000` chars), `NaN`/`Infinity`, or objects/arrays.
- Binds values exclusively via SQLite prepared statements (`iterate(...boundParameters)`), never string interpolation.

---

## 8. Metadata Resolution & 9. Alias Handling

Implemented in `query-metadata-resolver.service.ts`:
- Loads latest completed Stage 3 `schema_tables` and `schema_columns` catalog from `masklens_metadata.db`.
- Disambiguates unqualified columns across all `FROM`/`JOIN` tables (`UNKNOWN_TABLE`, `UNKNOWN_COLUMN`, `AMBIGUOUS_COLUMN`).
- Preserves original canonical `(tableName, columnName)` metadata on aliased projections (e.g., `c.emailid AS customer_email` maps back to `customers.emailid` with `PII_HIGH`), preventing alias bypasses.

---

## 10. Stage 8 & 11. Stage 9 Integration

- Builds explicit `fieldAliases` (`outputField -> { tableName, columnName }`) and invokes Stage 9 `maskResolvedDataset(...)`, which evaluates Stage 8 policies (`ALLOW`/`MASK`/`DENY`, quarantine, drift deactivation, `DENY > MASK > ALLOW`) against canonical source columns and applies `executeMaskingBatch` before any data reaches the HTTP response.

---

## 12. API Request & Response (`POST /api/query/execute`)

- **Middleware:** `authenticateToken`, `requirePermission('QUERY_EXECUTE')`.
- **Request:** `{ "sql": string, "parameters"?: Array<string | number | boolean | null> }` (unexpected keys like `roles`, `decisions`, `rows`, `classifications`, `userId`, `maskingStrategy` are rejected `400`).
- **Response (`200 OK`):** `{ success, queryMetadata, summary, rows, explainMyMask }`.
- **Sanitized Error Codes (`400`/`401`/`403`/`500`):** `INVALID_SQL`, `UNSUPPORTED_QUERY`, `MULTIPLE_STATEMENTS_NOT_ALLOWED`, `READ_ONLY_OPERATION_REQUIRED`, `UNKNOWN_TABLE`, `UNKNOWN_COLUMN`, `AMBIGUOUS_COLUMN`, `UNRESOLVED_PROJECTION`, `INVALID_PARAMETERS`, `QUERY_LIMIT_EXCEEDED`, `QUERY_EXECUTION_FAILED`, `MASKING_FAILED`.

---

## 13. Security Boundaries & 14. Execution Limits

- `MAX_SQL_LENGTH`: `4000` chars
- `MAX_PARAMETERS`: `25` positional `?` values
- `DEFAULT_RESULT_ROWS`: `100` (`MAX_RESULT_ROWS = 500`)
- `MAX_PROJECTION_COLUMNS`: `50`
- `MAX_JOIN_TABLES`: `4`
- `MAX_ORDER_BY_ITEMS`: `5`
- `MAX_AST_DEPTH`: `20`
- Note: `better-sqlite3` executes synchronously without a statement-level CPU wall-clock interrupt; bounding relies on strict `LIMIT <= 500`, AST depth, join count, and `iterate()` row capping.

---

## 15. Test Results (`npm test`)

- **Command:** `npm test` (`tsx --test --test-concurrency=1 tests/*.test.ts`)
- **Total:** `23` | **Passed:** `23` | **Failed:** `0` | **Skipped:** `0`
  - **Stage 10 (`3/3` passed):** Parser/validator & read-only rejection tests; metadata & alias/join ambiguity tests; live `/api/query/execute` API tests (`401`/`403`, forbidden body fields `400`, SQLite JOIN with alias `ALLOW`/`MASK`/quarantined `DENY`, SQLi via parameter neutralization, policy deactivation & schema drift fail-closed verification).
  - **Stages 1–9 Regressions (`20/20` passed):** `auth.test.ts` (`3`), `classification.test.ts` (`4`), `masking-execution.test.ts` (`3`), `pii-detection.test.ts` (`5`), `policies.test.ts` (`3`), `rbac.test.ts` (`2`).
- **`npm run typecheck`:** Passed (`0` errors).
- **`npm run build`:** Passed (`0` errors).
- **Database Integrity:** `PRAGMA integrity_check = ok`, `PRAGMA foreign_key_check = []`, `saffron_bank.db` SHA-256 = `8E7434D09B2CAFB974499FA64121AD1BD6B6EE5000D587A6EA8CF488AFA68DCE`, ZIP SHA-256 = `5289E1F606EA6EC76093F19C9C497E8260BC9BAB2E5BAE2D26E48DB2A9207081`, Frontend `git status -s` clean.

---

## 16. Known Limitations, 17. Stage 11 & 18. Stage 14 Requirements

- **Stage 10 Limitations:** Currently supports SQLite only (`getBankDatabase()`); does not guard against inferential probing of `DENY`/quarantined/masked columns inside `WHERE`, `JOIN ON`, or `ORDER BY` predicates (`WHERE pan_no = '...'` can still filter SQLite rows prior to projection omission!).
- **Stage 11 (Inference & Side-Channel Protection):** Must add predicate/clause inspection to block restricted or masked columns from leaking information via `WHERE` probing, `JOIN` conditions, `ORDER BY` sorting side channels, `GROUP BY`, `HAVING`, and aggregate functions.
- **Stage 14 (Database Adapters):** Will abstract the dialect-specific AST target and connection layer (`PostgreSQL`, `MySQL`, `SQLite`) behind a unified adapter interface.

---

## 19. Dry-Run Query Validation (`POST /api/query/validate`)

- **Middleware:** `authenticateToken`, `requirePermission('QUERY_EXECUTE')`.
- **Behavior:** Runs AST parsing (`node-sql-parser`), AST allowlist validation, positional `?` parameter validation, Stage 3 metadata resolution, Stage 8 + Stage 13 policy evaluation (`SELECT` and non-projection clauses), Stage 11 inference protection (`WHERE`, `JOIN_ON`, `ORDER_BY`), and Stage 12 audit recording **without executing SQL against `saffron_bank.db`** (`dryRun: true`, `executedAgainstDatabase: false`).
- **Rejection Enforcement:** Returns structured rejection JSON (`valid: false, status: 'REJECTED', rejection: { errorCode, reason, clause, decisionReasonCode }`) on syntax/DML/DDL/multi-stmt/unknown/ambiguous failures (`400`), inference protection violations (`403 INFERENCE_PROTECTION_REJECTED`), quarantined columns in `SELECT` (`403 QUARANTINED_COLUMN`), or denied `SELECT` columns (`403 POLICY_DENIED`).

