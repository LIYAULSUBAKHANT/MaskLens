# MaskLens — Pre-Stage 8 Security Hardening Report

## 1. Objective
Eliminate all unauthenticated and unprotected Stage 3–5 discovery, PII detection, and classification endpoints prior to beginning **Stage 8 — Universal Policy Engine**.

## 2. Modified Routes & Enforcement Matrix

| Route Group / Endpoint | Method(s) | Applied Middleware / Permission | Roles Permitted by Default |
|---|---|---|---|
| `/api/schema/scan` | `POST` | `authenticateToken`, `requirePermission('SCHEMA_SCAN')` | `ADMIN`, `SECURITY_OFFICER`, `DEVELOPER` |
| `/api/schema/latest` | `GET` | `authenticateToken`, `requirePermission('SCHEMA_SCAN')` | `ADMIN`, `SECURITY_OFFICER`, `DEVELOPER` |
| `/api/schema/tables` | `GET` | `authenticateToken`, `requirePermission('SCHEMA_SCAN')` | `ADMIN`, `SECURITY_OFFICER`, `DEVELOPER` |
| `/api/schema/tables/:tableName/columns` | `GET` | `authenticateToken`, `requirePermission('SCHEMA_SCAN')` | `ADMIN`, `SECURITY_OFFICER`, `DEVELOPER` |
| `/api/schema/relationships` | `GET` | `authenticateToken`, `requirePermission('SCHEMA_SCAN')` | `ADMIN`, `SECURITY_OFFICER`, `DEVELOPER` |
| `/api/schema/indexes` | `GET` | `authenticateToken`, `requirePermission('SCHEMA_SCAN')` | `ADMIN`, `SECURITY_OFFICER`, `DEVELOPER` |
| `/api/pii-detection/scan` | `POST` | `authenticateToken`, `requirePermission('SCHEMA_SCAN')` | `ADMIN`, `SECURITY_OFFICER`, `DEVELOPER` |
| `/api/pii-detection/latest` | `GET` | `authenticateToken`, `requirePermission('SCHEMA_SCAN')` | `ADMIN`, `SECURITY_OFFICER`, `DEVELOPER` |
| `/api/pii-detection/runs` | `GET` | `authenticateToken`, `requirePermission('SCHEMA_SCAN')` | `ADMIN`, `SECURITY_OFFICER`, `DEVELOPER` |
| `/api/pii-detection/runs/:runId` | `GET` | `authenticateToken`, `requirePermission('SCHEMA_SCAN')` | `ADMIN`, `SECURITY_OFFICER`, `DEVELOPER` |
| `/api/pii-detection/results` | `GET` | `authenticateToken`, `requirePermission('SCHEMA_SCAN')` | `ADMIN`, `SECURITY_OFFICER`, `DEVELOPER` |
| `/api/pii-detection/summary` | `GET` | `authenticateToken`, `requirePermission('SCHEMA_SCAN')` | `ADMIN`, `SECURITY_OFFICER`, `DEVELOPER` |
| `/api/classification/run` | `POST` | `authenticateToken`, `requirePermission('SCHEMA_SCAN')` | `ADMIN`, `SECURITY_OFFICER`, `DEVELOPER` |
| `/api/classification/latest` | `GET` | `authenticateToken`, `requirePermission('POLICY_VIEW')` | `ADMIN`, `SECURITY_OFFICER`, `SUPPORT`, `ANALYST`, `AUDITOR`, `DEVELOPER` |
| `/api/classification/results` | `GET` | `authenticateToken`, `requirePermission('POLICY_VIEW')` | `ADMIN`, `SECURITY_OFFICER`, `SUPPORT`, `ANALYST`, `AUDITOR`, `DEVELOPER` |
| `/api/classification/quarantined` | `GET` | `authenticateToken`, `requirePermission('POLICY_VIEW')` | `ADMIN`, `SECURITY_OFFICER`, `SUPPORT`, `ANALYST`, `AUDITOR`, `DEVELOPER` |
| `/api/classification/pending-review` | `GET` | `authenticateToken`, `requirePermission('POLICY_VIEW')` | `ADMIN`, `SECURITY_OFFICER`, `SUPPORT`, `ANALYST`, `AUDITOR`, `DEVELOPER` |
| `/api/classification/:id` | `GET` | `authenticateToken`, `requirePermission('POLICY_VIEW')` | `ADMIN`, `SECURITY_OFFICER`, `SUPPORT`, `ANALYST`, `AUDITOR`, `DEVELOPER` |
| `/api/classification/:id/review` | `POST` | `authenticateToken`, `requirePermission('CLASSIFICATION_REVIEW')` | `ADMIN`, `SECURITY_OFFICER` |
| `/api/classification/:id/history` | `GET` | `authenticateToken`, `requirePermission('AUDIT_VIEW')` | `ADMIN`, `SECURITY_OFFICER`, `AUDITOR` |

### Intentionally Public Endpoints
- `GET /api/health` — Application liveness check (no sensitive data).
- `GET /api/database/health` — Database mode liveness check (`READ_ONLY` / `READ_WRITE` only; no schema or PII).
- `POST /api/auth/login`, `POST /api/auth/refresh`, `POST /api/auth/logout` — Credential authentication & session rotation/revocation (protected by rate limiting and temporary account lockout).

## 3. Verification Results

- **`npm test` (`tsx --test --test-concurrency=1 tests/*.test.ts`):** `14` passed, `0` failed, `0` skipped.
  - Verified `401` on unauthenticated calls across `/api/schema/*`, `/api/pii-detection/*`, `/api/classification/*`, and `/api/rbac/*`.
  - Verified `403` when authenticated users lack the required permission (`ANALYST` on `SCHEMA_SCAN`, `SUPPORT` on `SCHEMA_SCAN`/`CLASSIFICATION_REVIEW`/`AUDIT_VIEW`, no-role user on `POLICY_VIEW`).
  - Verified `200` for properly authorized principals (`DEVELOPER`, `SECURITY_OFFICER`, `SUPPORT`, `AUDITOR`, `ADMIN`), preserving Stages 1–7 end-to-end flows.
- **`npm run typecheck`:** Passed (`0` errors).
- **`npm run build`:** Passed (`0` errors).
- **Metadata DB Integrity:** `PRAGMA integrity_check` = `ok`; `PRAGMA foreign_key_check` = `[]`.
- **Original Bank DB (`saffron_bank.db`) SHA-256:** `8E7434D09B2CAFB974499FA64121AD1BD6B6EE5000D587A6EA8CF488AFA68DCE` (exact match before & after).
- **Original ZIP (`B1_Smart_Data_Masking_PII.zip`) SHA-256:** `5289E1F606EA6EC76093F19C9C497E8260BC9BAB2E5BAE2D26E48DB2A9207081` (exact match).
- **Frontend (`Masklens-Frontend`):** Untouched (`git status -s` clean).
- **Stage 8 Status:** Not started (ready to begin upon authorization).
