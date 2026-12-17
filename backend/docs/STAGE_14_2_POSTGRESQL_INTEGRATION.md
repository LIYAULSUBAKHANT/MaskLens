# MaskLens — Stage 14.2 PostgreSQL Live Integration & Security Verification

## 1. Environment Setup

- **PostgreSQL Engine:** Ephemeral `postgres:16-alpine` Docker container (`PostgreSQL 16.x`, image `postgres:16-alpine`, `sha256:32d89e53fae4...`) mapped exclusively to `127.0.0.1:<ephemeral_port>` during live test execution and removed immediately via `docker rm -f` in cleanup.
- **Synthetic Schema (`masklens_pg_test` / `public`):**
  - Tables: `customers`, `accounts`, `transactions`, `cards`
  - Primary keys (`SERIAL PRIMARY KEY`), 3 foreign key relationships, indexes (`idx_pg_customers_email`, `idx_pg_accounts_branch`)
  - Strictly synthetic customer/financial/card test records (no real PII).

---

## 2. Read-Only Privileges & Adapter Behavior

### Least-Privilege Database Role
```sql
CREATE ROLE masklens_ro WITH LOGIN PASSWORD '<strong-secret>'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON DATABASE masklens_pg_test FROM PUBLIC;
GRANT CONNECT ON DATABASE masklens_pg_test TO masklens_ro;
GRANT USAGE ON SCHEMA public TO masklens_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO masklens_ro;
```

### Key Adapter Findings & Hardening (`postgres.adapter.ts`)
- Switched `discoverColumns` PK detection and `discoverForeignKeys` from `information_schema.table_constraints` / `referential_constraints` (which hide constraints on tables not owned by `current_user` in PostgreSQL) to **`pg_catalog` (`pg_index`, `pg_constraint`, `pg_attribute`, `pg_attrdef`)** so a non-owner `SELECT`-only role accurately discovers columns, primary keys, foreign keys, and indexes.
- Strengthened `verifyReadOnlyPrivileges` to verify:
  1. `pg_roles.rolsuper === false`
  2. `has_schema_privilege(current_user, defaultSchema, 'CREATE') === false`
  3. Zero owned tables in `pg_tables`
  4. Zero `INSERT | UPDATE | DELETE | TRUNCATE | REFERENCES | TRIGGER` privileges in `information_schema.table_privileges`.
- Enforced `BEGIN READ ONLY` + `SET LOCAL statement_timeout` + guaranteed `ROLLBACK` and `client.release()` on every execution.
- Verified at database permission level that `INSERT`, `UPDATE`, `DELETE`, `CREATE TABLE`, `ALTER TABLE`, and `DROP TABLE` all fail under `masklens_ro` (`ADAPTER_QUERY_FAILED`).

---

## 3. Configuration & Dialect Enforcement

- Parameterized PostgreSQL SQL validated with `node-sql-parser` (`database: 'PostgreSQL'`) requiring sequential `$1..$N` placeholders (`DOLLAR_NUMBERED`).
- Rejects `?`, non-sequential `$1, $3` gaps, `GROUP BY`, CTEs (`WITH`), `SELECT *`, DDL/DML, and PostgreSQL system schemas (`pg_catalog`, `information_schema`, `pg_toast`).

---

## 4. Security, Isolation, Masking & Drift Verification

All checks ran live against **PostgreSQL 16**:
1. **Connection & Security:** Connect, `healthCheck()` (`connected: true`, `privilegesVerifiedReadOnly: true`, version `PostgreSQL 16...`), wrong password auth failure without leaking credentials, invalid config rejection, and pool cleanup (`close()`).
2. **Schema Scan, PII Detection & Classification:** Independent connection-scoped `schema_scans`, `pii_detection_runs`, `classification_runs`, and `column_classifications` under `(pg_live_*, public)`; zero raw PII persisted; unknown columns (`cards.card_status`) quarantined (`QUARANTINED / PENDING_REVIEW`).
3. **Cross-Database Isolation:** Confirmed active `ALLOW` policies on both isolated SQLite (`pg_sqliso_*`) and isolated MySQL (`pg_myiso_*`) fixtures never authorized PostgreSQL `customers.full_name` (`403 POLICY_DENIED`).
4. **Query Gateway & Masking:** Dry-run `POST /api/query/validate` (`executedAgainstDatabase: false`) and live `POST /api/query/execute` returned unmasked `full_name` (`ALLOW`), masked `email` (`SYS_EMAIL_MASK`), and masked `phone` (`SYS_LAST4`) while enforcing `DENY` on `cards.card_number`.
5. **Inference Protection Spy Check:** `t.mock.method(pgAdapter, 'executeReadOnlySelect')` proved dry-run validation and rejected inference queries (`WHERE`, `JOIN ON`, `ORDER BY`, `GROUP BY`, `QUARANTINED`, `DENY`) invoked `executeReadOnlySelect` `0` times.
6. **Temporary Access Grants:** Approved `ALLOW` grant permitted `WHERE email = $1` and unmasked projection; `revoke` restored `403` block; timestamp-expired grant automatically expired (`403`); explicit `DENY` (`cards.card_number`) was never overridden.
7. **Schema Drift:** Live `ALTER TABLE public.customers ADD COLUMN pg_loyalty_tier` failed pre-rescan (`400 UNKNOWN_COLUMN`), incremented `schemaVersion` (`1 -> 2`) and altered `schemaFingerprint` on rescan, quarantined `pg_loyalty_tier`, and blocked queries (`403 QUARANTINED_COLUMN`).

---

## 5. Known Limitations

- Stage 14.2 live PostgreSQL container tests require Docker Desktop running to spawn an ephemeral `postgres:16-alpine` container (`tests/postgres-live.test.ts`).
- Application-level query execution does not replace least-privilege DBA configuration (`REVOKE ALL ON SCHEMA public FROM PUBLIC`, non-superuser/non-owner `SELECT` grants).
