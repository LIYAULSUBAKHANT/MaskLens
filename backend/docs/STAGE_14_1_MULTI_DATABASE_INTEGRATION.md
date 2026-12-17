# MaskLens — Stage 14.1 Multi-Database Live Integration & Security Verification

## 1. Environment & Database Provisioning

- **SQLite (Baseline):** Existing read-only `dataset/saffron_bank.db` (`saffron_bank`) + isolated disposable SQLite schema (`sqlite_drift_*`) for cross-connection isolation tests.
- **MySQL 8.0.41 (Live Disposable Instance):** Booted locally via `C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqld.exe` on an ephemeral localhost port (`127.0.0.1`) with an isolated temporary `datadir` (`backend/data/_tmp_mysql_*`) torn down cleanly on exit.
  - Provisioned synthetic BFSI schema (`customers`, `accounts`, `transactions`, `cards`) containing clearly synthetic emails, phones, names, account numbers, Luhn test card numbers, primary keys, foreign keys, and indexes.
  - Provisioned dedicated least-privilege read-only user `'masklens_ro'` with `GRANT SELECT, SHOW VIEW ON <test_db>.*` ONLY and pinned `serverPublicKey` (`public_key.pem`) for `caching_sha2_password` verification without weakening TLS or `allowPublicKeyRetrieval`.
- **PostgreSQL:** `psql` / `postgres` / `pg_ctl` are not installed on this Windows host, and the Docker Desktop daemon is stopped; therefore **live PostgreSQL server integration tests remain NOT RUN** (no results fabricated).

---

## 2. Database Privilege Requirements

### MySQL (Verified Live Against MySQL 8.0.41)
```sql
CREATE USER 'masklens_ro'@'127.0.0.1' IDENTIFIED BY '<strong-secret>';
GRANT SELECT, SHOW VIEW ON masklens_bank_ro.* TO 'masklens_ro'@'127.0.0.1';
FLUSH PRIVILEGES;
```
Verified under live MySQL permissions that `INSERT`, `UPDATE`, `DELETE`, `CREATE`, `ALTER`, and `DROP` are rejected at database level (`ADAPTER_QUERY_FAILED`), and `multipleStatements: false` blocks batched multi-statements at driver level.

### PostgreSQL (Documented Target Setup — Live Server Not Available Locally)
```sql
CREATE ROLE masklens_ro WITH LOGIN PASSWORD '<strong-secret>';
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE masklens_bank_ro TO masklens_ro;
GRANT USAGE ON SCHEMA public TO masklens_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO masklens_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO masklens_ro;
```

---

## 3. Connection-Scoped Metadata, Scanning & Classification

### Idempotent Metadata Extensions (`src/config/metadata.ts`)
- `schema_scans`: `connection_id`, `database_type`, `schema_name`, `schema_fingerprint` (SHA-256 over canonical normalized tables/columns/PKs/FKs) + index `idx_schema_scans_conn_status`.
- `pii_detection_runs`: `connection_id`, `schema_name` + index `idx_pii_runs_conn`.
- `classification_runs`: `connection_id`, `schema_name` + index `idx_cls_runs_conn`.
- `column_classifications`: composite uniqueness `(connection_id, schema_name, table_name COLLATE NOCASE, column_name COLLATE NOCASE)` + index `idx_col_cls_conn_schema`.

### API Extensions (Backward-Compatible)
- `POST /api/schema/scan` accepts optional `{ connectionId }`; `GET /api/schema/latest`, `/tables`, `/tables/:tableName/columns`, `/relationships`, `/indexes` accept optional `?connectionId=`.
- `POST /api/pii-detection/scan` accepts optional `{ connectionId }` using dialect-aware read-only bounded sampling (`inspectColumnSampleForConnection`: `CAST(... AS CHAR)` on MySQL vs `TEXT` on PostgreSQL/SQLite, quoted identifiers per dialect, immediate memory release).
- `POST /api/classification/run` & `GET /api/classification/results|quarantined|pending-review|latest` scope cleanly by `connectionId` & `schemaName`.

---

## 4. Policy Isolation, Gateway Execution, Masking, Inference & Schema Drift Verification

Verified live against SQLite + MySQL 8.0.41:
- **Zero Cross-Connection Leakage:** `loadLatestDiscoveredSchemaCatalog(connectionId)` queries `schema_scans` strictly by `connection_id`. A policy on `sqlite_drift_*` or `saffron_bank` never grants access on `mysql_live_*` (`403 POLICY_DENIED`).
- **Gateway & Dynamic Masking:** Queries on `mysql_live_*` execute via `MysqlDatabaseAdapter.executeReadOnlySelect` inside `START TRANSACTION READ ONLY`, returning unmasked `ALLOW` columns (`full_name`) and masked `MASK` columns (`email` via `SYS_EMAIL_MASK`, `phone` via `SYS_LAST4`).
- **Inference Protection & Dry-Run Proof:** Using `t.mock.method(mysqlAdapter, 'executeReadOnlySelect')`, verified `POST /api/query/validate` and rejected inference queries (`MASK` in `WHERE`/`JOIN ON`/`ORDER BY`, `QUARANTINED`, unapproved, explicit `DENY`) have `callCount === 0` against MySQL.
- **Temporary Access Grants:** Approved `ALLOW` temporary grant on `mysql_live_*.customers.email` permitted `WHERE email = ?` and unmasked projection; revoking the grant and timestamp-expiring a `phone` grant immediately restored `MASK` and `403 INFERENCE_PROTECTION_REJECTED`; approving a grant on explicit `DENY` (`cards.card_number`) never overrode `DENY` (`403 POLICY_DENIED`).
- **Schema Drift:** Executing `ALTER TABLE ... ADD COLUMN loyalty_tier` on live MySQL rejected queries prior to rescan (`400 UNKNOWN_COLUMN`), incremented `schema_version` (`1 -> 2`) and altered `schemaFingerprint` on rescan, quarantined `loyalty_tier` as `QUARANTINED / PENDING_REVIEW`, and rejected access (`403 QUARANTINED_COLUMN`).

---

## 5. Known Limitations & Security Assumptions

- **Live PostgreSQL Verification:** PostgreSQL adapter code, configuration validation, dialect AST parsing (`PostgreSQL` + `$1..$N`), and fail-safe health handling passed unit/contract tests; live PostgreSQL DB server integration was **NOT RUN** because neither PostgreSQL nor Docker daemon is running on the test host.
- **Audit Failure Enforcement:** Verified via Stage 12/13 fail-closed atomic transaction tests (`recordCriticalAuditEvent` throws -> protected data withheld).
- **Non-Production Environment:** All MySQL integration checks run exclusively on ephemeral disposable local directories with purely synthetic records and least-privilege test accounts.
