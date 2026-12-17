# MaskLens — Stage 14 Multi-Database Adapter Architecture

## 1. Architecture & Adapter Interface

Stage 14 decouples MaskLens query execution and schema inspection from raw SQLite driver calls by introducing a unified, strictly read-only **Database Adapter Layer** under `src/modules/database-adapters/`.

```text
Authenticated User (Stage 6) + RBAC (Stage 7)
                   │
                   ▼
   POST /api/query/validate  |  POST /api/query/execute
                   │
                   ▼
 Server-Side Allowlisted Adapter Registry (SSRF-safe connectionId)
                   │
      ┌────────────┼────────────┐
      ▼            ▼            ▼
  SQLite      PostgreSQL     MySQL
 (SQLite)    (PostgreSQL)   (MySQL)
      │            │            │
      ▼            ▼            ▼
 Dialect-Aware AST Parser (node-sql-parser v5.4.0) & AST Validator
                   │
                   ▼
    Metadata Resolver (Stage 3) & Inference Guard (Stage 11)
                   │
                   ▼
  adapter.executeReadOnlySelect()  [Skipped on /validate dry-run]
                   │
                   ▼
 Stage 8 + 13 Policy Engine -> Stage 9 Masking -> Stage 12 Audit
```

Core contract (`src/modules/database-adapters/database-adapter.interface.ts`):
- `getConnectionId()`, `getType()`, `getDefaultSchema()`
- `connect()`, `disconnect()`, `close()`
- `healthCheck()`, `getCapabilities()`
- `discoverSchemas()`, `discoverTables(schemaName?)`, `discoverColumns(tableName, schemaName?)`, `discoverForeignKeys(schemaName?)`, `discoverIndexes(schemaName?)`
- `beginReadOnlyTransaction()`, `executeReadOnlySelect(request)`

No driver-specific pool or connection handle (`better-sqlite3`, `pg.Pool`, `mysql2/promise.Pool`) is ever leaked outside the adapter implementation.

---

## 2. Adapter Implementations

### A. SQLite Adapter (`adapters/sqlite/sqlite.adapter.ts`)
- Preserves Stage 2 `getBankDatabase()` (`readonly: true`, `fileMustExist: true`) for default `saffron_bank` without altering business tables or copying `dataset/saffron_bank.db`.
- Supports synchronous `executeReadOnlySelectSync` alongside async `executeReadOnlySelect` so existing Stages 10–13 synchronous callers remain unaffected.
- `beginReadOnlyTransaction()` returns `null` (`supportsReadOnlyTransactions: false`) because SQLite enforces read-only at the file-descriptor level.
- Uses Stage 3 SQLite metadata pragmas (`PRAGMA database_list`, `PRAGMA table_list`, `PRAGMA table_xinfo`, `PRAGMA foreign_key_list`, `PRAGMA index_list`, `PRAGMA index_xinfo`), excluding internal `sqlite_*` tables.

### B. PostgreSQL Adapter (`adapters/postgres/postgres.adapter.ts`)
- Uses `pg.Pool` (`pg`) with pool bounds (`1..50`), connect/idle timeouts, optional TLS (`ssl`), and per-transaction `SET LOCAL statement_timeout`.
- Executes queries inside `BEGIN READ ONLY` and always runs `ROLLBACK` + `client.release()` in cleanup.
- Introspects `pg_roles` (`rolsuper`) and `information_schema.table_privileges` to report `privilegesVerifiedReadOnly`.
- Discovers schemas, tables, columns, primary keys, foreign keys, and indexes (`pg_index` + `pg_class` + `information_schema`), isolating system schemas (`pg_catalog`, `information_schema`, `pg_toast`).

### C. MySQL Adapter (`adapters/mysql/mysql.adapter.ts`)
- Uses `mysql2/promise` `createPool` with `multipleStatements: false` enabled at driver level.
- Executes queries inside `START TRANSACTION READ ONLY` and releases pooled connections cleanly after `ROLLBACK`.
- Checks `SHOW GRANTS FOR CURRENT_USER()` for `ALL PRIVILEGES` / write grants (`INSERT`, `UPDATE`, `DELETE`, `ALTER`, `DROP`, `CREATE`).
- Discovers metadata from `INFORMATION_SCHEMA` (`SCHEMATA`, `TABLES`, `COLUMNS`, `KEY_COLUMN_USAGE`, `REFERENTIAL_CONSTRAINTS`, `STATISTICS`), excluding `mysql`, `information_schema`, `performance_schema`, `sys`.

---

## 3. Connection Configuration & SSRF Prevention

Managed by `database-adapter.registry.ts` and `database-adapter.factory.ts`:
- Factory refuses any configuration where `readOnly !== true`.
- Registry accepts ONLY trusted server-side environment variables and validates strict `connectionId` syntax (`/^[a-zA-Z0-9_-]{1,64}$/`).
- HTTP clients cannot supply hostnames, ports, passwords, connection strings, file paths, or driver options; unknown or URL-shaped `connectionId` values fail closed (`400 UNKNOWN_CONNECTION`).

### Environment Variables (`.env.example`, no secrets stored)
```env
BANK_DB_PATH=../dataset/saffron_bank.db
METADATA_DB_PATH=./data/masklens_metadata.db

# Optional PostgreSQL Adapter
MASKLENS_PG_ENABLED=false
PG_CONNECTION_ID=postgres_bank
PG_HOST=localhost
PG_PORT=5432
PG_DATABASE=masklens_bank_ro
PG_USER=masklens_readonly
PG_PASSWORD=replace-with-pg-readonly-password
PG_SCHEMA=public
PG_SSL=false
PG_POOL_MAX=5
PG_CONNECT_TIMEOUT_MS=5000
PG_IDLE_TIMEOUT_MS=30000
PG_STATEMENT_TIMEOUT_MS=10000

# Optional MySQL Adapter
MASKLENS_MYSQL_ENABLED=false
MYSQL_CONNECTION_ID=mysql_bank
MYSQL_HOST=localhost
MYSQL_PORT=3306
MYSQL_DATABASE=masklens_bank_ro
MYSQL_USER=masklens_readonly
MYSQL_PASSWORD=replace-with-mysql-readonly-password
MYSQL_SCHEMA=masklens_bank_ro
MYSQL_SSL=false
MYSQL_POOL_MAX=5
MYSQL_CONNECT_TIMEOUT_MS=5000
```

---

## 4. Database Privilege Requirements (DBA Setup)

Application-layer validation is **defense-in-depth**, not a substitute for least-privilege DB accounts.

- **PostgreSQL Manual Setup:**
  ```sql
  CREATE ROLE masklens_readonly WITH LOGIN PASSWORD 'strong-secret';
  REVOKE ALL ON SCHEMA public FROM PUBLIC;
  GRANT CONNECT ON DATABASE masklens_bank_ro TO masklens_readonly;
  GRANT USAGE ON SCHEMA public TO masklens_readonly;
  GRANT SELECT ON ALL TABLES IN SCHEMA public TO masklens_readonly;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO masklens_readonly;
  ```
- **MySQL Manual Setup:**
  ```sql
  CREATE USER 'masklens_readonly'@'%' IDENTIFIED BY 'strong-secret';
  GRANT SELECT, SHOW VIEW ON masklens_bank_ro.* TO 'masklens_readonly'@'%';
  FLUSH PRIVILEGES;
  ```

---

## 5. SQL Dialect Handling & Normalization

- **Parser (`node-sql-parser` v5.4.0):** Selects `SQLite`, `PostgreSQL`, or `MySQL` grammar dynamically from the resolved adapter's `getCapabilities().parserDialect`.
- **Parameter Binding Contract:**
  - `SQLite` and `MySQL`: strictly positional `?` (`QUESTION_MARK`). Booleans normalize to `1`/`0` on SQLite and remain native booleans on PG/MySQL.
  - `PostgreSQL`: strictly sequential positional `$1, $2, ...` (`DOLLAR_NUMBERED`), rejecting `?`, named parameters, or sequence gaps (`$1, $3`).
- **PostgreSQL AST Sentinel:** Handles PostgreSQL parser's empty limit object (`{ seperator: '', value: [] }`) safely while preserving strict `LIMIT 1..500` bounds.
- **Schema Normalization (`schema-normalizer.service.ts`):** Normalizes engine column types into `STRING | INTEGER | DECIMAL | BOOLEAN | DATE | DATETIME | JSON | BINARY | UUID | UNKNOWN` while retaining `nativeDataType`, key positions, nullability, and system-schema flags.

---

## 6. API Endpoints (`POST/GET` Changes)

- Preserved `GET /api/database/health` (Stage 2 contract).
- Added RBAC-protected adapter endpoints (`authenticateToken`, `requirePermission('DATASOURCE_MANAGE')`):
  - `GET /api/database/adapters` — safe adapter summaries (never exposes paths, hosts, or credentials).
  - `GET /api/database/adapters/health` — aggregate safe adapter health statuses.
  - `GET /api/database/adapters/:connectionId/health` — connection-specific health check + DB version + `privilegesVerifiedReadOnly`.
  - `GET /api/database/adapters/:connectionId/capabilities` — dialect & feature capability metadata.
- Updated `POST /api/query/validate` and `POST /api/query/execute` to accept optional allowlisted `connectionId` (default `'saffron_bank'`).

---

## 7. Security Assumptions, Capabilities & Limitations

- **Supported:** Single read-only `SELECT` over allowlisted application schema tables/views, explicit projections/aliases, `INNER JOIN` / `LEFT JOIN ... ON`, `WHERE`, direct-column `ORDER BY`, integer `LIMIT 1..500`, driver-native parameterized queries, dry-run validation (`POST /api/query/validate`), dynamic masking, inference protection, temporary grants, and tamper-evident audit logging.
- **Unsupported / Fail-Closed:** DDL, DML, multiple statements, CTEs (`WITH`), subqueries, `GROUP BY`, `HAVING`, aggregates, `UNION`, `SELECT *`, named parameters (`:name`), system schemas (`sqlite_*`, `pg_catalog`, `information_schema`, `performance_schema`, `sys`), and arbitrary user-supplied connection targets.
- **Known Limitations:**
  - `schema-scanner.service.ts` Stage 3 persistence currently scans `saffron_bank.db`; PG/MySQL normalized metadata discovery is implemented directly on the adapters (`discoverNormalizedSchema`), while querying a non-SQLite source via the gateway still requires completed scan metadata matching `connectionId` in `schema_scans`.
  - `statementTimeoutMs` uses `SET LOCAL statement_timeout` on PostgreSQL; MySQL query timeout and SQLite synchronous interrupt are bounded primarily via `LIMIT <= 500` and AST complexity limits.

---

## 8. Verification Results

- **Unit & Regression Tests (`npm test`):** All local/contract/SQLite/security/regression tests pass.
- **PostgreSQL & MySQL Live Service Integration:** Gated behind `PG_TEST_ENABLED=true` / `MYSQL_TEST_ENABLED=true`; marked **NOT RUN** when local PostgreSQL / MySQL servers are unavailable (never fabricated).
