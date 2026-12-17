# MaskLens — Database Requirements

This document defines the metadata and governance database entities required by the MaskLens backend (separate from the external bank databases that MaskLens scans and queries). **No actual database has been created yet.**

---

## 1. Core Entity Relationship Overview

```text
roles 1---* users 1---* access_requests *---1 users (decided_by)
  |           |                                   |
  |           +---* query_logs                    +---1 access_grants (time-limited)
  |           +---* audit_events
  |           +---* notifications
  |
  +---* permissions (role_permissions)
  +---* masking_policies (role x pii_data_type)

database_connections 1---* scan_jobs
        |
        +---* database_schemas 1---* database_tables 1---* database_columns
        |                                                       |
        +---* db_health_metrics / db_incidents                  +---1 pii_classifications
                                                                +---* verification_baselines
```

---

## 2. Detailed Entity Specifications

### 1. `roles` & `permissions`
- **Purpose:** Store the 7 banking roles (`teller`, `cso`, `branch_manager`, `data_analyst`, `auditor`, `dba`, `security_admin`) and granular capability flags (`ROLE_PERMISSION_MATRIX` & `ACTION_CAPABILITIES`).
- **Key Fields:** `id` (PK), `code` (unique), `label`, `full_label`, `description`. `permissions(id, code, description)` + `role_permissions(role_id, permission_id)`.
- **Frontend Pages:** `UsersPage` (`Roles & Permissions`), `NavMatrixPage`, `ProtectedRoute`.

### 2. `users`
- **Purpose:** Bank staff accounts, credentials, branch scope, 2FA secret, and active status.
- **Key Fields:** `id` (PK), `name`, `initials`, `email` (unique), `username` (unique), `password_hash`, `role_id` (FK -> `roles`), `branch_code` (e.g. `CHN001` or `ALL`), `branch_name`, `active` (bool), `two_factor_enabled`, `totp_secret_encrypted`, `last_sign_in_at`, `created_at`.
- **Frontend Pages:** `LoginPage`, `AppLayout`, `UsersPage` (`/users`, `/users/new`, `/users/:id`), `StaffActivityPage`.

### 3. `database_connections`
- **Purpose:** Metadata and encrypted read-only credentials for target bank databases.
- **Key Fields:** `id` (PK), `name`, `engine_type` (`PostgreSQL|MySQL|SQLite`), `host`, `port`, `database_name`, `ro_username`, `ro_password_encrypted`, `ssl_enabled`, `read_only_enforced`, `status` (`Healthy|Slow|Error`), `response_ms`, `uptime_pct`, `auto_scan`, `scan_schedule`, `last_scan_at`, `removed_at` (soft-delete for 90-day retention), `created_by`.
- **Frontend Pages:** `ConnectionsPage`, `ConnectionWizardPage`, `ConnectionDetailPage`, `DatabaseHealthPage`, `OverviewPage` (DBA).

### 4. `database_schemas`, `database_tables`, `database_columns`
- **Purpose:** Structural catalog discovered from connected databases (never stores raw customer row values).
- **Key Fields:**
  - `database_schemas(id, connection_id FK, name)`
  - `database_tables(id, schema_id FK, name, estimated_rows, column_count, sensitive_count, is_approved_dataset, dataset_description)`
  - `database_columns(id, table_id FK, name, sql_data_type, is_nullable)`
- **Frontend Pages:** `ConnectionDetailPage` (`Schemas and tables`), `DiscoveryPage`, `AnalystDatasetsPage`, `QueryWorkspacePage`.

### 5. `scan_jobs`
- **Purpose:** History and progress of manual/scheduled PII discovery scans.
- **Key Fields:** `id` (PK, e.g., `SCN-409`), `connection_id` (FK), `triggered_by` (FK -> `users` or `System`), `trigger_type` (`Manual|Scheduled`), `status` (`Running|Completed|Slow|Failed`), `progress_pct`, `duration_sec`, `tables_scanned`, `sensitive_found`, `new_columns_found`, `started_at`, `completed_at`.
- **Frontend Pages:** `ConnectionDetailPage` (`Scan history`), `DiscoveryPage` (`C2` progress, `C3` summary).

### 6. `pii_classifications`
- **Purpose:** Automated detection results + Security Admin approval workflow for each `database_columns` entry.
- **Key Fields:** `id` (PK), `column_id` (FK unique -> `database_columns`), `suggested_type` (`Name|Email|Phone|Address|Date of birth|Aadhaar|PAN|Card number|Account number|Financial balance|Not sensitive|Unclassified`), `approved_type`, `confidence_pct` (0–100), `sensitivity` (`Critical|High|Medium|Low|None`), `status` (`Pending|Approved|Rejected`), `evidence_json` (array of non-PII detection reasons), `review_note`, `rejected_reason`, `reviewed_by` (FK -> `users`), `reviewed_at`, `scan_id` (FK).
- **Frontend Pages:** `ClassificationPage`, `DiscoveryPage` (`ColumnDetail`), `ExplainMaskPage`, `OverviewPage` (Security Admin & DBA).

### 7. `masking_policies` & `policy_change_history`
- **Purpose:** Role-by-Data-Type matrix rules + custom scoped policy definitions.
- **Key Fields:**
  - `masking_policies(id, name, role_id FK, data_type, mode [Full|Partial|Hashed|Redacted], pattern_note, scope_description, is_matrix_default, updated_by, updated_at)`
  - `policy_change_history(id, policy_id FK, changed_by FK, change_summary, previous_mode, new_mode, created_at)`
- **Frontend Pages:** `PoliciesPage` (`/policies`, `/policies/new`, `/policies/:id`), `ExplainMaskPage`, `QueryWorkspacePage`.

### 8. `query_logs` & `saved_queries`
- **Purpose:** Store Data Analyst SQL history (allowed & blocked) and reusable saved queries.
- **Key Fields:**
  - `query_logs(id, user_id FK, dataset_table_id FK, sql_text, status [Masked|Blocked], error_type, error_message, rows_returned, duration_ms, masked_columns_json, created_at)`
  - `saved_queries(id, user_id FK, name, sql_text, updated_at)`
- **Frontend Pages:** `QueryWorkspacePage` (`Editor`, `History`, `Saved queries`).

### 9. `audit_events` (Immutable / Append-Only)
- **Purpose:** Central tamper-evident log of queries, logins, rejected/out-of-branch attempts, classification approvals, policy edits, and access request decisions.
- **Key Fields:** `id` (PK, e.g., `Q-20481`), `event_type` (`Query|Rejected|Policy|Classification|Access|Auth`), `actor_id` (FK), `actor_name`, `actor_role`, `branch_name`, `target_resource`, `summary`, `masking_applied`, `status` (`Allowed|Rejected|Updated`), `sql_or_payload`, `rows_returned`, `duration_ms`, `columns_masked_json`, `trail_json`, `prev_hash` / `event_hash` (for tamper-evidence), `created_at`.
- **Frontend Pages:** `AuditPage` (`/audit`, `/audit/:id`), `AccessHistoryPage`, `SecurityMonitoringPage`, `OverviewPage`, `UsersPage` (`/users/:id`).

### 10. `verification_baselines` & `verification_runs`
- **Purpose:** Store signed baseline row counts and table checksums to prove MaskLens never altered core banking tables.
- **Key Fields:**
  - `verification_baselines(id, table_id FK, baseline_row_count, baseline_checksum, signed_at, signed_by)`
  - `verification_runs(id, triggered_by FK, passed bool, checked_at, results_json)`
- **Frontend Pages:** `AuditPage` (`Verification` tab `F3`/`F4`).

### 11. `access_requests` & `access_grants`
- **Purpose:** Track time-limited exception requests and active temporary unmasked/elevated permissions.
- **Key Fields:**
  - `access_requests(id, requester_id FK, role_id FK, target_table, target_column, target_customer_id, reason, duration_label, duration_minutes, status [Pending|Approved|Denied], decided_by FK, decided_at, created_at)`
  - `access_grants(id, request_id FK, user_id FK, target_table, target_column, target_customer_id, expires_at, revoked_at)`
- **Frontend Pages:** `TellerLookupPage`, `QueryWorkspacePage`, `AccessRequestsPage`, `OverviewPage`, `SecurityMonitoringPage`.

### 12. `complaints` (CSO Workbench)
- **Purpose:** Customer grievance tickets handled by CSOs.
- **Key Fields:** `id` (PK), `customer_id`, `customer_name`, `branch_code`, `subject`, `channel`, `priority` (`High|Medium|Low`), `status` (`Open|In Progress|Resolved`), `assigned_to` (FK -> `users`), `notes_json` (author + timestamp + body), `opened_at`, `updated_at`.
- **Frontend Pages:** `ComplaintsPage`, `OverviewPage` (CSO).

### 13. `notifications`, `compliance_reports`, `db_health_metrics`, `db_incidents`, `system_settings`
- **`notifications`:** `(id, target_role_id, target_user_id, category [Security|System], title, detail, link_path, unread, created_at)` -> `NotificationsPage`, `AppLayout`.
- **`compliance_reports`:** `(id, title, period_label, generated_by, status, file_size_bytes, storage_path, created_at)` -> `ComplianceReportsPage`, `OverviewPage` (Auditor).
- **`db_health_metrics` & `db_incidents`:** Time-series probe latency and incident log -> `DatabaseHealthPage`.
- **`system_settings` & `user_preferences`:** Org-wide security/DB/audit retention rules vs per-user UI/notification preferences -> `SettingsPage`.
