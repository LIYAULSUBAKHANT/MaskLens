# MaskLens — Backend API Requirements

> **Important Note:**
> Only **3 endpoints** currently exist in `src/services/api.js` (`POST /connections/test`, `POST /queries/execute`, `POST /audit/verify`). All other endpoints listed below are **proposed REST APIs** (`/api/v1/...`) derived from inspecting every page, form, and state mutation in the frontend.

---

## 1. Existing Wired Endpoints in `src/services/api.js`

| Name | Method & Endpoint | Request Body (Observed) | Expected Response (Observed) | Auth / Role |
|---|---|---|---|---|
| Test DB Connection | `POST /api/v1/connections/test` | `{ type, host, port, database, username, password? }` | `{ ok: true, latencyMs, serverVersion, readOnlyVerified }` or `{ ok: false, error, detail }` | `dba` |
| Execute SQL Query | `POST /api/v1/queries/execute` | `{ sql, roleId }` *(Note: backend should derive `roleId` from JWT, not trust body)* | `{ ok: true, dataset, columns, rows, durationMs, maskedColumns }` or `{ ok: false, errorType, title, message, column?, auditNote? }` | `data_analyst` |
| Verify DB Integrity | `POST /api/v1/audit/verify` | `{ simulateDiff }` *(remove `simulateDiff` in prod or restrict to dev)* | `{ checkedAt, passed, tables?: [...] }` | `auditor`, `security_admin` |

---

## 2. Proposed Backend APIs by Module

### A. Authentication & Session (`/auth`)
- **`POST /api/v1/auth/login`** (Public)
  - Body: `{ emailOrUsername, password }`
  - Response: `{ requiresTwoFactor: true, challengeToken, expiresInSec }`
  - Tables: `users`, `roles`, `audit_events`
  - Validation: Rate limit, non-empty credentials, user `active === true`, password hash check.
  - Errors: `401 Invalid credentials`, `403 Account deactivated`, `429 Too many attempts`.
- **`POST /api/v1/auth/verify-2fa`** (Public with `challengeToken`)
  - Body: `{ challengeToken, code }`
  - Response: `{ token (JWT), user: { id, name, email, role, branch, initials } }`
  - Validation: 6-digit TOTP/OTP match, unexpired challenge.
  - Errors: `400 Invalid OTP format`, `401 Incorrect or expired OTP`.
- **`POST /api/v1/auth/forgot-password`** (Public) — Body: `{ email }` -> `200 { message }` (always generic to avoid email enumeration).
- **`POST /api/v1/auth/logout`** (Authenticated) — Revokes JWT/session.
- **`GET /api/v1/auth/me`** (Authenticated) — Returns current user, role, branch, and unread counts.

### B. Dashboard & Global Search (`/dashboard`, `/search`)
- **`GET /api/v1/dashboard/summary`** (All 7 roles)
  - Response: Role-specific KPIs, recent tables/alerts scoped to `user.role` and `user.branch`.
- **`GET /api/v1/search?q=`** (All 7 roles)
  - Response: Role-filtered matches across screens, connections (DBA/SecAdmin), columns (DBA/SecAdmin), users (SecAdmin).

### C. Database Connections, Discovery & Health (`dba` only)
- **`GET /api/v1/connections?q=&type=&status=`** — List active & recently removed connections (excluding passwords).
- **`POST /api/v1/connections`** — Body: `{ name, type, host, port, database, username, password, sslEnabled, readOnly, scanAfterSave }`. Encrypts credential, verifies read-only grant, returns `201` connection object. Errors: `400`, `409 Duplicate name`, `422 Unreachable`.
- **`GET /api/v1/connections/:id`** — Returns connection details, schemas, `piiBreakdown`, and `scans`.
- **`PUT /api/v1/connections/:id` / `PATCH /api/v1/connections/:id`** — Updates credentials, SSL, or `autoScan`/`schedule`.
- **`DELETE /api/v1/connections/:id`** — Soft-deletes connection (`removed_at`, 90-day retention).
- **`POST /api/v1/connections/:id/restore`** — Restores soft-deleted connection.
- **`POST /api/v1/connections/:id/scan`** — Triggers async schema + PII pattern scan; returns `202 { scanId }`.
- **`GET /api/v1/discovery?connId=`** — Returns discovered tables & columns (metadata + evidence only; **never sample customer values**).
- **`GET /api/v1/discovery/columns/:columnId`** — Returns detection evidence, role visibility rules (without raw PII), and scan history.
- **`GET /api/v1/connections/health`** & **`POST /api/v1/connections/health-check`** — Live latency series & connectivity incidents (`db_health_metrics`, `db_incidents`).

### D. PII Classifications (`security_admin` only)
- **`GET /api/v1/classifications?status=&db=&q=`** — Returns classification queue + true counts (`Pending`, `Approved`, `Rejected`).
- **`POST /api/v1/classifications/:id/approve`** — Marks column `Approved`, writes `audit_events`.
- **`POST /api/v1/classifications/bulk-approve`** — Body: `{ ids: [...] }`.
- **`PATCH /api/v1/classifications/:id`** — Body: `{ piiType, sensitivity, note, approve?: boolean }`.
- **`POST /api/v1/classifications/:id/reject`** — Body: `{ reason }` (`Not sensitive`, `Wrong category`, or custom text); writes `audit_events`.
- **`POST /api/v1/classifications/:id/revoke`** — Reverts status to `Pending` (auto-redacts column again); writes `audit_events`.

### E. Masking Policies & Explain (`security_admin` for CRUD; 5 roles for `/explain`)
- **`GET /api/v1/policies/matrix`** (`security_admin`) — Returns 8×7 Role × PII Type matrix + `immutableRules`.
- **`PUT /api/v1/policies/matrix`** (`security_admin`) — Body: `{ dataType, roleId, mode }` (`Full|Partial|Hashed|Redacted`). Writes `audit_events`.
- **`GET /api/v1/policies` / `POST /api/v1/policies` / `GET /api/v1/policies/:id` / `DELETE /api/v1/policies/:id`** (`security_admin`) — Manage named custom policies (`custom_policies`, `policy_history`).
- **`GET /api/v1/explain?db=&table=&column=&role=`** (`teller`, `cso`, `branch_manager`, `data_analyst`, `security_admin`) — Returns synthetic sample, active mode, classification status, 3-step explanation, and cross-role comparison.

### F. Data Analyst Datasets & SQL Query Workspace (`data_analyst` only)
- **`GET /api/v1/datasets`** & **`GET /api/v1/datasets/:id`** — Lists approved reporting datasets and per-column analyst masking modes.
- **`POST /api/v1/queries/execute`** *(wired in `api.js`)* — Validates read-only `SELECT`/`WITH`, enforces dataset/column policy + active `access_grants`, executes with timeout & row cap, masks output rows, logs `query_logs` & `audit_events`. Errors: `400 Syntax error`, `403 Write statement / Restricted column blocked`.
- **`GET /api/v1/queries/history`** — Analyst's own past executions.
- **`GET /api/v1/queries/saved` / `POST /api/v1/queries/saved` / `DELETE /api/v1/queries/saved/:id`** — Manage saved SQL queries.

### G. Frontline Banking & Branch Operations
- **`GET /api/v1/customers/lookup?q=&branch=`** (`teller`) — Enforces `branch === user.branch`; returns `403 Out-of-branch blocked` + logs `ACC-*` audit event if mismatched; masks fields per `teller` policy + active `access_grants`.
- **`GET /api/v1/customers/profiles?q=`** (`cso`) — Enforces `user.branch`; returns CSO-masked profiles (Aadhaar & Card `Redacted`).
- **`GET /api/v1/complaints` / `POST /api/v1/complaints` / `PATCH /api/v1/complaints/:id`** (`cso`) — Create tickets, update status, append attributed notes (`currentUser.id`).
- **`GET /api/v1/branches/:branchId/reports` & `/reports/export`** (`branch_manager`) — `403` if `branchId !== user.branch` (logs out-of-branch attempt); returns metrics or `text/csv` stream.
- **`GET /api/v1/branches/:branchId/staff-activity?status=`** (`branch_manager`) — Returns branch staff lookup & block counts.

### H. Temporary Access Requests (`teller`, `cso`, `branch_manager`, `data_analyst` create; `security_admin` decide)
- **`GET /api/v1/access-requests`** (`security_admin`, or own requests for requesters)
- **`POST /api/v1/access-requests`** — Body: `{ targetTable, targetColumn, customerId?, durationMinutes, reason }`. Validation: cannot request prohibited system fields if policy forbids; returns `201`.
- **`POST /api/v1/access-requests/:id/decide`** (`security_admin`) — Body: `{ decision: 'Approved'|'Denied' }`. Validation: `requester_id !== currentUser.id` for BOTH Approve and Deny (`403 Self-decision forbidden`). Creates time-limited `access_grants` row on approval.

### I. Security Monitoring, Audit, Compliance & Users
- **`GET /api/v1/security/monitoring`** (`security_admin`) — Aggregates rejected query counts, alerts, 7-day chart series.
- **`GET /api/v1/audit/events?q=&status=` / `GET /api/v1/audit/events/:id` / `GET /api/v1/audit/events/export`** (`auditor`, `security_admin`) — Returns paginated immutable events or downloadable CSV.
- **`POST /api/v1/audit/verify`** *(wired in `api.js`)* & **`POST /api/v1/audit/incidents`** (`auditor`, `security_admin`).
- **`GET /api/v1/audit/access-history`** (`auditor`) — Paginated access trail.
- **`GET /api/v1/compliance/reports` / `POST /api/v1/compliance/reports` / `GET /api/v1/compliance/reports/:id/download`** (`auditor`) — Generates & streams real signed PDF.
- **`GET /api/v1/users` / `POST /api/v1/users` / `GET /api/v1/users/:id` / `PATCH /api/v1/users/:id`** (`security_admin`) — User CRUD, role/branch assignment, deactivation (revokes active JWTs).
- **`GET /api/v1/notifications` / `PATCH /api/v1/notifications/:id/read` / `PATCH /api/v1/notifications/read-all`** (All 7 roles, filtered by role/user).
- **`GET /api/v1/settings` / `PUT /api/v1/settings/profile` / `PUT /api/v1/settings/preferences` / `PUT /api/v1/settings/notifications`** (All 7 roles).
- **`PUT /api/v1/settings/database`** (`dba`, `security_admin`) & **`PUT /api/v1/settings/security` / `PUT /api/v1/settings/audit`** (`security_admin` only).
