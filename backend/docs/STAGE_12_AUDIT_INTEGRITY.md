# MaskLens — Stage 12 Audit & Integrity Engine

## 1. Architecture & Components

Stage 12 adds a centralized, append-only, SHA-256 hash-chained audit ledger (`audit_events` + `audit_chain_head`) in `masklens_metadata.db` with canonical deterministic serialization, `BEGIN IMMEDIATE` concurrency serialization, read-only chain verification, and module integrations across Authentication, RBAC, Classification, Policies, Query Gateway, and Inference Protection.

- **Created:**
  - `backend/src/modules/audit/audit.types.ts`
  - `backend/src/modules/audit/audit-hash.engine.ts`
  - `backend/src/modules/audit/audit-verifier.engine.ts`
  - `backend/src/modules/audit/audit.repository.ts`
  - `backend/src/modules/audit/audit.service.ts`
  - `backend/src/modules/audit/audit.controller.ts`
  - `backend/src/modules/audit/audit.routes.ts`
  - `backend/tests/audit.test.ts`
  - `backend/docs/STAGE_12_AUDIT_INTEGRITY.md`
- **Modified:**
  - `backend/src/config/database.ts`, `backend/src/config/metadata.ts`, `backend/src/server.ts`
  - `backend/src/modules/auth/auth.controller.ts`
  - `backend/src/modules/rbac/rbac.repository.ts`
  - `backend/src/modules/classification/classification.repository.ts`, `classification.service.ts`
  - `backend/src/modules/policies/policy.repository.ts`
  - `backend/src/modules/inference-protection/inference-protection.service.ts`
  - `backend/src/modules/query-gateway/query-gateway.service.ts`, `query-gateway.controller.ts`

## 2. Canonical Hash Chain & Concurrency Strategy

- **Genesis Hash (`AUDIT_GENESIS_HASH`):** 64 zeros (`'0'.repeat(64)`), `AUDIT_CHAIN_VERSION = '1.0'`.
- **Canonical Serialization (`serializeCanonicalAuditPayload`):** Deterministic JSON tuple encoding `[chainVersion, chainSeq, eventId, actorUserId ?? null, eventType, action, resourceType, resourceId ?? null, outcome, reasonCode ?? null, requestId ?? null, sourceIp ?? null, sortedMetadata, normalizedIsoTimestamp, previousHash]` encoded as UTF-8 and hashed with SHA-256.
- **Concurrency:** `appendAuditEvent` runs inside `db.transaction(...).immediate()` (`BEGIN IMMEDIATE`, with `busy_timeout = 5000`) when standalone, or joins the caller's active write transaction inside `SAVEPOINT` for atomic rollback of critical security mutations.
- **Immutability:** Append-only repository API (zero `UPDATE`/`DELETE` methods) backed by SQLite triggers `trg_audit_events_no_update` and `trg_audit_events_no_delete`. *(Note: A hash chain is tamper-evident, not cryptographically tamper-proof against an attacker with full offline filesystem/database write access who drops triggers and rewrites all hashes.)*

## 3. Failure Strategy

- **Critical Security Mutations** (Classification reviews, Policy mutations, RBAC mutations, Admin user creation, Audit chain verification logs) and **Query Execution output release** use `recordCriticalAuditEvent` — failing closed (rolling back transaction or blocking result emission) if audit persistence fails.
- **Rejection & Auth Telemetry** (`LOGIN_SUCCESS`, `LOGIN_FAILED`, `TOKEN_REFRESHED`, `LOGOUT`, `QUERY_REJECTED`, `INFERENCE_REJECTED`) use `recordBestEffortAuditEvent` (or fail-closed rejection after logging) so security blocks never convert into accidental allows.

## 4. API Endpoints (`/api/audit`)

- `GET /api/audit/events` (`authenticateToken`, `requirePermission('AUDIT_VIEW')`) — Paginated (`page`, `limit <= 100`) and filterable (`eventType`, `action`, `actorUserId`, `outcome`, `from`, `to`).
- `GET /api/audit/events/:id` (`authenticateToken`, `requirePermission('AUDIT_VIEW')`)
- `GET /api/audit/verify` (`authenticateToken`, `requirePermission('AUDIT_VIEW')`) — Returns `VALID`, `INVALID`, or `EMPTY` and records `CHAIN_VERIFIED`.

## 5. Verification

- **`npm test`:** `28` passed, `0` failed, `0` skipped.
- **`npm run typecheck` & `npm run build`:** Passed (`0` errors).
- **Hashes & Integrity:** `saffron_bank.db` SHA-256 = `8E7434D09B2CAFB974499FA64121AD1BD6B6EE5000D587A6EA8CF488AFA68DCE`; ZIP SHA-256 = `5289E1F606EA6EC76093F19C9C497E8260BC9BAB2E5BAE2D26E48DB2A9207081`; Frontend untouched.
- **Stage 13:** Has NOT started.
