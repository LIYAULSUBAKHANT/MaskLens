# Stage 13 — Access Request Workflow

## 1. Overview
Stage 13 implements a database-backed **Access Request Workflow** in the MaskLens backend so authenticated banking personnel can request time-bound access to a specific discovered column, authorized approvers (`POLICY_MANAGE`) can approve or reject those requests, and approved temporary grants safely elevate eligible `MASK` policies without weakening existing Stage 5/7/8/11/12 security controls.

---

## 2. Architecture

Module location: `backend/src/modules/access-requests/`

- `access-requests.types.ts`: Domain records (`AccessRequestRecord`, `AccessRequestDecisionRecord`, `TemporaryAccessGrantRecord`, `AccessRequestDetail`, `AccessRequestActor`) and strict bounds (`ACCESS_REQUEST_LIMITS`).
- `access-requests.repository.ts`: Atomic SQLite metadata transactions (`BEGIN IMMEDIATE` via `db.transaction(...).immediate()`) for submitting requests, approving/rejecting/revoking requests, checking column eligibility against `schema_columns` and `column_classifications`, syncing expired grants, and embedding Stage 12 audit writes in the same commit boundary.
- `access-requests.service.ts`: Input validation, requester/approver active account & DB-backed RBAC verification (`POLICY_MANAGE`), self-approval/self-rejection guards, IDOR scope filtering (`requesterUserId === principal.userId` unless `POLICY_MANAGE` or `AUDIT_VIEW`), and conflict handling.
- `access-requests.controller.ts`: Express route handlers extracting trusted actor identity solely from `req.authUser` (`authenticateToken`) and safe audit metadata (`requestId`, `sourceIp`), returning safe error codes (`400`, `401`, `403`, `404`, `409`, `500`).
- `access-requests.routes.ts`: Mounted at `/api/access-requests` in `src/server.ts`.

### Stage 8, 9, and 11 Integration
`applyTemporaryAccessGrantIfEligible` in `src/modules/policies/policy.service.ts` is called after `evaluateAuthenticatedPolicyAccess` in:
1. **Stage 8 Policy Evaluation (`evaluateAuthenticatedPolicyAccess`)** — `policy.service.ts`
2. **Stage 9 Dynamic Masking Execution (`maskResolvedDataset`)** — `src/modules/masking/masking-execution.service.ts`
3. **Stage 11 SQL Inference Protection (`enforceQueryInferenceProtection`)** — `src/modules/inference-protection/inference-protection.service.ts`

Integration guarantees:
- **No Override of Blocks or Denies:** Temporary grants ONLY elevate a baseline `MASK` decision when the column is approved (`APPROVED` or `CHANGED`) and not `QUARANTINED`, and the active grant's `accessLevel === 'ALLOW'` with `expires_at > nowIso`.
- **Never Overrides:** `DENY`, `QUARANTINED`, `UNAPPROVED_CLASSIFICATION`, inactive/missing users, or `NO_ACTIVE_POLICY_DEFAULT_DENY` / missing policies.
- **Zero-Delay Expiry Enforcement:** Every policy/query/masking check calls `syncExpiredGrantsTransaction(nowIso)` and checks `expires_at > nowIso` directly against timestamps rather than relying on background timers.
- **Stage 11 Alignment:** While an active `ALLOW` temporary grant is valid on an eligible column, `enforceQueryInferenceProtection` sees the elevated `ALLOW` decision (`ACTIVE_ALLOW_POLICY`) and permits SQL execution; immediately upon expiry or revocation, evaluation reverts to `MASK` and Stage 11 resumes blocking non-projection inference usage (`WHERE`, `JOIN ON`, `ORDER BY`).

---

## 3. Database Schema (`masklens_metadata.db`)

Defined idempotently in `src/config/metadata.ts`:

1. **`access_requests`**
   - Columns: `id`, `requester_user_id` (FK `auth_users`), `resource_type` (`'COLUMN'`), `source_id`, `schema_name`, `table_name`, `column_name`, `column_classification_id` (FK `column_classifications` `ON DELETE RESTRICT`), `requested_access_level` (`'ALLOW' | 'MASK'`), `justification`, `supporting_context`, `requested_duration_minutes`, `status` (`'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'REVOKED'`), `created_at`, `updated_at`.
   - Partial unique index `idx_unique_pending_access_req` on `(requester_user_id, column_classification_id) WHERE status = 'PENDING'` prevents duplicate pending requests.
   - Secondary indexes: `idx_access_requests_status`, `idx_access_requests_requester`.

2. **`access_request_decisions`**
   - Columns: `id`, `access_request_id` (UNIQUE FK `access_requests`), `approver_user_id` (FK `auth_users`), `decision` (`'APPROVED' | 'REJECTED'`), `approval_reason`, `approved_scope_json`, `decided_at`.

3. **`temporary_access_grants`**
   - Columns: `id`, `access_request_id` (UNIQUE FK `access_requests`), `user_id` (FK `auth_users`), `column_classification_id` (FK `column_classifications`), `resource_scope_json`, `access_level` (`'ALLOW' | 'MASK'`), `granted_by` (FK `auth_users`), `starts_at`, `expires_at`, `revoked_at`, `revoked_by` (FK `auth_users`), `revocation_reason`, `status` (`'ACTIVE' | 'EXPIRED' | 'REVOKED'`), `created_at`.
   - Partial unique index `idx_unique_active_temp_grant` on `(user_id, column_classification_id) WHERE status = 'ACTIVE'` enforces at most one active grant per `(user_id, column_classification_id)`.
   - Lookup index `idx_temp_grants_lookup` on `(user_id, column_classification_id, status, expires_at)`.

`saffron_bank.db` remains strictly read-only (`readonly: true`) and untouched.

---

## 4. API Endpoints

| Method | Path | Middleware | Purpose |
|---|---|---|---|
| `POST` | `/api/access-requests` | `authenticateToken` | Submit an access request for a discovered column (`5..1440` min, justification `5..500` chars). |
| `GET` | `/api/access-requests` | `authenticateToken` | List requests (`status`, `requesterUserId` filters; ordinary users see only their own requests). |
| `GET` | `/api/access-requests/:id` | `authenticateToken` | Fetch request + decision + grant detail (`requester` or `POLICY_MANAGE`/`AUDIT_VIEW` only). |
| `POST` | `/api/access-requests/:id/approve` | `authenticateToken`, `requirePermission('POLICY_MANAGE')` | Approve a `PENDING` request atomically, issuing a time-bound `temporary_access_grants` row. |
| `POST` | `/api/access-requests/:id/reject` | `authenticateToken`, `requirePermission('POLICY_MANAGE')` | Reject a `PENDING` request atomically with mandatory reason (`3..500` chars). |
| `POST` | `/api/access-requests/:id/revoke` | `authenticateToken`, `requirePermission('POLICY_MANAGE')` | Revoke an `APPROVED` request's active grant atomically with mandatory reason. |

---

## 5. Authorization & Concurrency Controls

- **Trusted Identity:** Requester, approver, and revoker identities are derived exclusively from `req.authUser.userId` (never from request body).
- **Self-Approval / Self-Rejection Prevention:** Enforced inside atomic transactions before commit (`403 ForbiddenError`).
- **Active Account Enforcement:** Both requesters and approvers must have `account_status === 'ACTIVE'` in `auth_users`.
- **RBAC Enforcement:** Approve, reject, and revoke endpoints require DB-backed `POLICY_MANAGE`; viewing other users' requests requires `POLICY_MANAGE` or `AUDIT_VIEW`.
- **Concurrent Approval / Decision Protection:** `BEGIN IMMEDIATE` transactions re-verify `status === 'PENDING'`, column classification/quarantine status, and partial unique indexes (`409 ScanConflictError` on stale or concurrent decisions).
- **Bounded Parameters (`ACCESS_REQUEST_LIMITS`):**
  - `requestedDurationMinutes` / `approvedDurationMinutes`: integer `5..1440`
  - `justification`: `5..500` chars
  - `approvalReason` / rejection `reason` / revocation `reason`: `3..500` chars

---

## 6. Request Lifecycle, Expiry & Revocation

1. **PENDING**: Created by `POST /api/access-requests`. Cannot duplicate an existing `PENDING` request for the same `(user_id, column_classification_id)`.
2. **APPROVED -> ACTIVE Grant**: Created atomically by `POST /api/access-requests/:id/approve` with `starts_at` and `expires_at = starts_at + approvedDurationMinutes`.
3. **REJECTED**: Finalized atomically by `POST /api/access-requests/:id/reject` (`access_request_decisions` row recorded, no grant created).
4. **EXPIRED**: Automatically transitioned when `expires_at <= nowIso` during read/evaluation (`syncExpiredGrantsTransaction`), setting `temporary_access_grants.status = 'EXPIRED'`, `access_requests.status = 'EXPIRED'`, and recording `ACCESS_REQUEST_EXPIRED` in the audit chain.
5. **REVOKED**: Immediately transitions active grant and request to `REVOKED` (`revoked_at`, `revoked_by`, `revocation_reason`), preventing any subsequent grant elevation.

---

## 7. Stage 12 Audit Integration

All workflow transitions record tamper-evident SHA-256 hash-chained audit events atomically via `recordCriticalAuditEvent` on the same SQLite transaction handle:
- `ACCESS_REQUEST_CREATED`
- `ACCESS_REQUEST_APPROVED`
- `ACCESS_REQUEST_REJECTED`
- `ACCESS_REQUEST_EXPIRED`
- `ACCESS_REQUEST_REVOKED`

Only safe metadata (`accessRequestId`, `grantId`, `tableName`, `columnName`, `requestedAccessLevel`, `approvedAccessLevel`, `expiresAt`, `reasonCode`, etc.) is recorded — never raw PII values, SQL parameters, passwords, or tokens. If audit insertion fails, the entire workflow transaction rolls back cleanly.

---

## 8. Security Assumptions & Known Limitations

- **Single-Column Granularity:** Stage 13 models `resource_type = 'COLUMN'` access requests. Multi-column or table-wide bundle requests require separate per-column requests.
- **No Unsolicited Policy Elevation:** Temporary grants intentionally never elevate `DENY`, `QUARANTINED`, unapproved classifications, or columns with no active `MASK` baseline policy; persistent policy changes must go through Stage 8 Policy Management.
- **Frontend Untouched:** UI workflows for submitting and reviewing access requests are reserved for future frontend integration (Stage 15+).

---

## 9. Verification Results

- **Unit & Integration Test Suite (`npm test`):** Verified Stages 1–13 (`tests/access-requests.test.ts` + all prior stage suites) via `tsx --test --test-concurrency=1 tests/*.test.ts`.
- **Stage 8/9/10/11 Integration Verified:** Active temporary `ALLOW` grant verified to elevate masked `customers.cust_nm` to unmasked `ALLOW` across policy evaluation (`evaluateAuthenticatedPolicyAccess`), masking (`maskResolvedDataset`), and SQL gateway execution + Stage 11 inference protection (`WHERE cust_nm = ?`), then immediately revert upon revocation and timestamp expiry (`WHERE cust_nm = ?` blocked as `403`, audit events logged cleanly).
- **TypeScript & Build:** `npm run typecheck` (`tsc --noEmit`) and `npm run build` (`tsc`) pass with zero errors.
- **Database Integrity & Chain Verification:** `PRAGMA integrity_check` (`ok`), `PRAGMA foreign_key_check` (`[]`), live `verifyAuditChain()` (`VALID`), and `saffron_bank.db` + `B1_Smart_Data_Masking_PII.zip` SHA-256 hashes verified unchanged.
