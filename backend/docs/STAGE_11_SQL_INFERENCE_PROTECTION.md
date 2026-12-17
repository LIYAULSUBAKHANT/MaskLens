# MaskLens — Stage 11 SQL Inference Protection

## 1. Architecture & Pre-Execution Enforcement Flow

Stage 11 integrates before-execution SQL inference protection into the Stage 10 query gateway:

```text
Authenticated User (Stage 6) + QUERY_EXECUTE (Stage 7)
                          │
                          ▼
             SQL Parser (node-sql-parser)
                          │
                          ▼
      Stage 10 AST Allowlist & Parameter Validator
                          │
                          ▼
   Stage 10 Metadata Resolver (Projections + WHERE/JOIN ON/ORDER BY)
                          │
                          ▼
     Stage 11 Inference Protection (BEFORE DB Execution!)
       ├── Reject (403 INFERENCE_PROTECTION_REJECTED) if ANY non-projection column
       │   is MASK, DENY, QUARANTINED, UNAPPROVED, UNKNOWN, or lacks ALLOW
       │   (Zero SQLite execution on rejected queries)
       └── ALLOW_QUERY
             │
             ▼
    Read-Only SQLite Execution (saffron_bank.db)
             │
             ▼
   Stage 8 Policy Evaluation + Stage 9 Dynamic Masking
```

## 2. Files Created & Modified

- **Created:**
  - `backend/src/modules/inference-protection/inference-protection.types.ts`
  - `backend/src/modules/inference-protection/inference-protection.engine.ts`
  - `backend/src/modules/inference-protection/inference-protection.service.ts`
  - `backend/tests/inference-protection.test.ts`
  - `backend/docs/STAGE_11_SQL_INFERENCE_PROTECTION.md`
- **Modified:**
  - `backend/src/modules/query-gateway/query-gateway.types.ts`
  - `backend/src/modules/query-gateway/query-metadata-resolver.service.ts`
  - `backend/src/modules/query-gateway/query-gateway.service.ts`
  - `backend/tests/query-gateway.test.ts`

## 3. Non-Projection Security Rules

Evaluated via `evaluateSingleNonProjectionUsage` and `evaluateInferenceProtection` consuming authoritative Stage 8 `PolicyDecision` objects:
- `ALLOW` (approved, non-quarantined, active user): **Permitted** in `WHERE`, `JOIN_ON`, `ORDER_BY`.
- `MASK`: **Rejected** (`RESTRICTED_WHERE_COLUMN`, `RESTRICTED_JOIN_COLUMN`, `RESTRICTED_ORDER_BY_COLUMN`).
- `DENY` / Missing Policy: **Rejected** (`RESTRICTED_*_COLUMN` / `POLICY_DENIED`).
- `QUARANTINED` / `UNAPPROVED` / `UNKNOWN` / Missing Decision: **Rejected fail-closed** (`QUARANTINED_COLUMN`, `UNAPPROVED_CLASSIFICATION`, `UNKNOWN_COLUMN`, `POLICY_UNAVAILABLE`).
- No `ADMIN` implicit bypass; every decision comes from Stage 8 `evaluatePolicyDecision`.

## 4. Verification Summary

- **`npm test`:** `25` tests, `25` passed, `0` failed, `0` skipped (`tests/inference-protection.test.ts`: `2/2`, plus all Stage 1–10 suites). Verified with `t.mock.fn` spy that rejected inference queries never invoke DB execution (`callCount === 0`).
- **`npm run typecheck` & `npm run build`:** Passed (`0` errors).
- **Database & Repo Integrity:** `bank.readonly: true`, `PRAGMA integrity_check: ok`, `PRAGMA foreign_key_check: []`, `saffron_bank.db` SHA-256 = `8E7434D09B2CAFB974499FA64121AD1BD6B6EE5000D587A6EA8CF488AFA68DCE`, ZIP SHA-256 = `5289E1F606EA6EC76093F19C9C497E8260BC9BAB2E5BAE2D26E48DB2A9207081`, Frontend `git status -s` clean.

## 5. Known Limitations & Stage 12 Boundary

- `GROUP BY`, `HAVING`, aggregates, subqueries, and CTEs remain rejected by Stage 10's strict AST allowlist.
- **Stage 12 has NOT started.**
