# MaskLens — Complete End-to-End System Workflows

This document traces all 16 core workflows across the MaskLens portal, citing the exact starting role, route, UI steps, state changes, and required backend operations.

---

## 1. User Login
- **Starting Role & Page:** Unauthenticated -> `/login` (`LoginPage.jsx`)
- **Step-by-Step:**
  1. Unauthenticated visit to `/` or any protected route redirects via `AuthGate` to `/login`.
  2. User selects a demo role (or enters email/password) and clicks `Sign in` (or `Quick demo sign in` to bypass 2FA).
  3. On `Sign in`, `beginSignIn` transitions UI to 6-digit OTP entry (`2fa` mode) with a 24s countdown.
  4. User enters `123456` and clicks `Verify and sign in`.
- **Data Involved:** `email`, `password`, `roleId`, 6-digit OTP; saved to `sessionStorage['masklens_auth_session']`.
- **Expected Output & Next Step:** `isAuthenticated = true`, redirects to `/overview`.
- **Backend Required:** `POST /auth/login` (bcrypt/argon2 password verify + OTP dispatch), `POST /auth/verify-2fa` (returns signed JWT + user profile/role/branch), `POST /auth/logout`.
- **Frontend Gap:** Accepts any non-empty password; OTP is hardcoded `123456`; no JWT is issued (`masklens_token` is never written).

## 2. Role-Based Dashboard Access
- **Starting Role & Page:** Any authenticated role -> `/overview` (`OverviewPage.jsx`)
- **Step-by-Step:**
  1. `AppLayout` calls `getRoleNavigation(roleId, pendingClassificationCount)` to build role-specific sidebar links.
  2. `OverviewPage` branches on `roleId` to render 1 of 7 dashboards.
  3. Direct URL navigation to another role's route hits `ProtectedRoute` -> `AccessDeniedView`.
- **Backend Required:** `GET /dashboard/summary` returning role-scoped metrics; server-side RBAC middleware returning `403 Forbidden` on unauthorized API routes.
- **Frontend Gap:** Several dashboard KPIs are hardcoded; `README.md` mentions a sidebar role-switcher that is not implemented.

## 3. Database Connection
- **Starting Role & Page:** DBA (`rohan.mehta@bank.com`) -> `/connections` or `/connections/new`
- **Step-by-Step:**
  1. DBA clicks `Quick drawer` (on `/connections`) or `Add connection` (navigates to `/connections/new`).
  2. Selects engine (`PostgreSQL`, `MySQL`, `SQLite`), enters display name, host/path, port, DB name, read-only username, password, and toggles SSL / Read-only / Scan-after-save.
  3. Clicks `Save connection`.
- **Data Involved:** Connection metadata & credentials.
- **Expected Output & Next Step:** Connection added to `connections` list; wizard redirects to `/connections/:id`.
- **Backend Required:** `POST /connections` (encrypt password at rest with KMS/AES-GCM, verify read-only privileges, store connection record).
- **Frontend Gap:** Passwords are not masked/vaulted; newly added connections get fabricated default `tables: 18, schemas: [...]` in `AppStateContext.addConnection`.

## 4. Database Connection Testing
- **Starting Role & Page:** DBA -> `/connections` (Drawer) or `/connections/new` (`ConnectionWizardPage.jsx`)
- **Step-by-Step:**
  1. DBA fills host/port/DB/username and clicks `Test connection` (or `Simulate timeout error`).
  2. Page calls `maskLensService.testDatabaseConnection(payload)`.
- **Expected Output & Next Step:** Green `Ready to save` card (with server version, latency ms, read-only verified) or red `Could not connect` troubleshooting card (`B2`).
- **Backend Required:** `POST /connections/test` (already wired in `src/services/api.js`) — backend opens short-timeout connection, checks `SELECT 1` & read-only role grants, returns latency & version.
- **Frontend Gap:** Uses `executeWithDemoFallback` which defaults to simulated response whenever `VITE_USE_MOCK_FALLBACK !== 'false'`.

## 5. Schema and Table Discovery
- **Starting Role & Page:** DBA -> `/connections/:id` (`Schemas and tables` tab) or `/discovery` (`DiscoveryPage.jsx`)
- **Step-by-Step:**
  1. DBA selects a connection and opens `Schemas and tables` or navigates to `/discovery`.
  2. Browses schemas (`public`, `reporting`, `archive`) and tables (`customers`, `accounts`, `loan_applications`, etc.).
  3. Clicks `Open table details` -> sees columns, SQL types, detection confidence, and locked `Masked sample` tab.
- **Backend Required:** `GET /connections/:id/schemas` reading `information_schema` / `sqlite_master` metadata without querying sensitive row values into the UI.
- **Frontend Gap:** `DiscoveryPage` does not filter `DISCOVERY_TABLES` by `selectedConnId` in the left tree.

## 6. Automatic PII Scanning
- **Starting Role & Page:** DBA -> `/discovery` or `/connections/:id` (`Scan now`)
- **Step-by-Step:**
  1. DBA clicks `Scan now` (on `/discovery` or `/connections/:id`).
  2. On `/discovery`, UI switches to `scanning` (`C2`) showing 6 steps progressing from 24% to 100%, then `summary` (`C3`) listing `SCAN_NEW_COLUMNS`.
- **Expected Output & Next Step:** Newly detected sensitive columns enter `Needs review` / `Pending` queue for Security Admin.
- **Backend Required:** `POST /connections/:id/scan` + `GET /scans/:scanId` (async background job inspecting column names + bounded regex/checksum sampling in memory without persisting raw values).
- **Frontend Gap:** `DiscoveryPage` scan does not update `AppStateContext.connections` or push new items into `AppStateContext.classifications`.

## 7. PII Classification
- **Starting Role & Page:** Automated Scanner -> DBA (`DiscoveryPage`) -> Security Admin (`/classification`)
- **Step-by-Step:**
  1. Columns detected during scanning appear in `DISCOVERY_TABLES` (`DiscoveryPage`) and `INITIAL_CLASSIFICATIONS` (`ClassificationPage`) with `suggestedType`, `confidence %`, `sensitivity`, and `evidence`/`note`.
  2. Low-confidence or ambiguous columns (e.g. `dob`, `64%`) are flagged `Unclassified` and auto-redacted.
- **Backend Required:** Rule/ML classifier service storing `detected_type`, `confidence_score`, `evidence_json`, `status = 'Pending'`.

## 8. Classification Review and Approval
- **Starting Role & Page:** Security Admin -> `/overview` (`Approval queue`) or `/classification` (`ClassificationPage.jsx`)
- **Step-by-Step:**
  1. Security Admin reviews `Pending` tab (9 initial items).
  2. Can single-click `Approve`, check multiple rows and click `Approve selected`, click `Edit` (`D2` modal) to change PII category/sensitivity, click `Reject` (`D3` modal) with reason, or click `Classify` (`D4` full-page) for `Unclassified` columns like `dob`.
  3. Can switch to `Approved` / `Rejected` tabs and `Revoke` / `Reopen`.
- **Expected Output & Next Step:** Updates `classifications` status, decrements sidebar badge, logs `Classification` audit event (on Approve/Bulk Approve), and enables Masking Policy enforcement on that column.
- **Backend Required:** `GET /classifications`, `POST /classifications/:id/approve`, `POST /classifications/bulk-approve`, `PATCH /classifications/:id`, `POST /classifications/:id/reject`, `POST /classifications/:id/revoke`.
- **Frontend Gap:** Reject and Revoke do not append audit events; `Approved` (+47) and `Rejected` (+2) tab counts have hardcoded offsets.

## 9. Masking Policy Creation
- **Starting Role & Page:** Security Admin -> `/policies` or `/policies/new` (`PoliciesPage.jsx`)
- **Step-by-Step:**
  1. In `/policies`, Security Admin clicks any cell in the 8×7 Role-by-Data-Type matrix and selects `Full`, `Partial`, `Hashed`, or `Redacted`.
  2. Or clicks `New policy` (`/policies/new`), picks Role, Data Type, Mode, Pattern note, and Scope, previews output, and clicks `Save policy`.
- **Expected Output & Next Step:** Updates `policyMatrix`, creates `customPolicies` entry, logs `Policy` audit event, redirects to `/policies/:id`.
- **Backend Required:** `PUT /policies/matrix`, `POST /policies`, `DELETE /policies/:id`.
- **Frontend Gap:** Deleting a custom policy on `/policies/:id` does not revert the cell in `policyMatrix`.

## 10. Query Execution
- **Starting Role & Page:** Data Analyst -> `/datasets` -> `/query` (`QueryWorkspacePage.jsx`)
- **Step-by-Step:**
  1. Analyst clicks `Query` on an approved dataset or opens `/query`.
  2. Writes SQL in the editor (or clicks columns on the left to insert), then clicks `Run` / `Run query`.
  3. Frontend calls `maskLensService.executeSqlQuery(sql, roleId, simulateSqlExecution)`.
- **Expected Output & Next Step:** Either displays masked result rows (`execState.ok = true`) or red guardrail banner (`E3` syntax error, `E4` non-SELECT blocked, `E6` restricted column blocked), logs to `queryHistory` and `auditEvents`.
- **Backend Required:** `POST /queries/execute` (already wired in `api.js`) — SQL AST parser (SELECT-only), dataset/column whitelist check, execution against DB, row-level/column-level masking before returning JSON.

## 11. Role-Based Data Masking
- **Starting Role & Page:** All operational/analytical queries & lookups (`/customer-lookup`, `/customer-profiles`, `/query`, `/explain`)
- **Step-by-Step:**
  1. Backend resolves caller's `roleId` + active temporary `access_grants` + branch scope (`branch_code`).
  2. Looks up each selected column's approved PII classification (`aadhaar_no` -> `Aadhaar`) and evaluates `policy_matrix[data_type][role]`.
  3. Applies transformation (`Full`, `Partial`, `Hashed`, `Redacted`) before serializing response.
- **Frontend Gap:** Currently `TELLER_CUSTOMERS` and `APPROVED_DATASETS` contain pre-masked static strings; changing `policyMatrix` as Security Admin does **not** change what Teller or Analyst sees in `/customer-lookup` or `/query` (only `/explain` reads `policyMatrix` dynamically).

## 12. Explain My Mask
- **Starting Role & Page:** Teller, CSO, Branch Manager, Data Analyst, or Security Admin -> `/explain` (`ExplainMaskPage.jsx`)
- **Step-by-Step:**
  1. User selects `Database`, `Table`, `Column`, and `Viewing as` role.
  2. Page checks `classifications` (whether approved or `Unclassified`) and `policyMatrix` to show before/after pattern, 3-step explanation, and comparison across all 7 roles.
- **Backend Required:** `GET /explain?db=&table=&column=&role=` returning real classification rule, active policy rule, and synthetic (non-PII) format example.

## 13. Audit Logging
- **Starting Role & Page:** Automatic across actions -> Viewed by Auditor & Security Admin at `/audit` (`AuditPage.jsx`) & `/access-history` (`AuditorPages.jsx`)
- **Step-by-Step:**
  1. Queries, classification approvals, policy updates, and access request decisions call `appendAudit()` in `AppStateContext`.
  2. Auditor/Security Admin searches or filters (`All`, `Allowed`, `Rejected`, `Updated`) on `/audit` and clicks any event ID to open `/audit/:id` for SQL payload, masked columns, and step-by-step `trail`.
- **Backend Required:** Append-only `audit_events` table written server-side on every query, lookup, auth event, policy/classification change, and blocked attempt.

## 14. Integrity Verification
- **Starting Role & Page:** Auditor or Security Admin -> `/audit` (`Verification` tab)
- **Step-by-Step:**
  1. User clicks `Run verification` / `Check now` (or `Simulate mismatch (F4)`).
  2. Calls `maskLensService.verifyDatabaseIntegrity(diffMode)`.
  3. Displays green `Verification passed` (`F3`) or red `Verification found differences in 2 tables` (`F4`) with table comparison (`Baseline rows` vs `Current rows`).
- **Backend Required:** `POST /audit/verify` (wired in `api.js`) — compares stored cryptographic checksums / baseline snapshots against live target DB read-only `COUNT(*)` / hash checks.

## 15. User Management
- **Starting Role & Page:** Security Admin -> `/users` (`UsersPage.jsx`)
- **Step-by-Step:**
  1. Security Admin searches users, changes a user's role via inline `<select>`, toggles active status (with `Deactivate` confirmation modal `G3`), or creates a new user via `Quick add user` or `/users/new` (`G1`).
  2. Clicks `View` -> `/users/:id` to inspect account status, recent activity, and role masking summary.
- **Backend Required:** `GET /users`, `POST /users`, `PATCH /users/:id` (with session invalidation on deactivation).

## 16. Access Request and Approval
- **Starting Role & Page:**
  - *Requester:* Teller (`/customer-lookup` -> `Request full view`) or Data Analyst (`/query` -> `E6` error -> `Request access`)
  - *Approver:* Security Admin (`/access-requests`)
- **Step-by-Step:**
  1. Teller/Analyst submits field/column, duration (`15 minutes`, `1 hour`, `End of shift`, `30 days`), and business justification.
  2. Request enters `accessRequests` as `Pending`, incrementing Security Admin KPI & badge.
  3. Security Admin opens `/access-requests` and clicks `Approve` or `Deny` (self-approval disabled).
  4. Audit event is appended.
- **Backend Required:** `POST /access-requests`, `GET /access-requests`, `POST /access-requests/:id/decide` creating time-bounded `access_grants` (`expires_at`) checked during query/lookup masking.
- **Frontend Gap:** Approval does not unlock the requested column in Teller Lookup or Query Workspace; `Deny` lacks the self-decision guard.
