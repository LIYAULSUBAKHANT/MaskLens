# MaskLens — Stage 8 Universal Policy Engine

## 1. Architecture Overview

Stage 8 introduces a database-independent Universal Policy Engine that determines how authenticated roles may access discovered, classified database columns without generating database-specific SQL. Future SQL adapters and query rewriters will consume normalized `PolicyDecision` objects produced by this engine.

```text
Authenticated Principal (Stage 6) + DB RBAC Roles (Stage 7) + Classification & Quarantine Metadata (Stage 5) + Active Policies
                                                │
                                                ▼
                                 Universal Policy Engine
                             (policy-evaluation.engine.ts)
                                                │
                     ┌──────────────────────────┼──────────────────────────┐
                     ▼                          ▼                          ▼
                   ALLOW                      MASK                       DENY
       (approved column + policy)   (validated strategy metadata)  (default / quarantine / explicit DENY)
                     │                          │                          │
                     └──────────────────────────┼──────────────────────────┘
                                                ▼
                           Normalized PolicyDecision + Explain My Mask
                                                │
                                                ▼
                              Future Stage 9 SQL Rewriter / Adapter
```

---

## 2. Files Created

- `backend/src/modules/policies/policy.types.ts` — Domain models (`AccessType`, `PolicyStatus`, `MaskingStrategyType`, `PolicyDecision`, `ExplainMyMaskResponse`, `PolicyEvaluationInput`).
- `backend/src/modules/policies/masking-strategy.engine.ts` — Pure deterministic application-level masking engine (`FULL_MASK`, `PARTIAL_MASK`, `LAST4`, `FIRST4`, `EMAIL_MASK`, `CUSTOM_PATTERN`) + strict config validator.
- `backend/src/modules/policies/policy-evaluation.engine.ts` — Pure database-agnostic evaluation engine (`evaluatePolicyDecision`) & `Explain My Mask` formatter (`buildExplainMyMaskResponse`).
- `backend/src/modules/policies/policy.repository.ts` — Transactional SQLite metadata persistence for strategies, policies, immutable versions, policy audit events, and automatic schema-drift deactivation.
- `backend/src/modules/policies/policy.service.ts` — Validation, quarantine/approval enforcement, versioning, audit orchestration, and authenticated evaluation entry point.
- `backend/src/modules/policies/policy.controller.ts` — HTTP request parsing and error mapping.
- `backend/src/modules/policies/policy.routes.ts` — Express router mounted at `/api/policies`.
- `backend/tests/policies.test.ts` — Unit and API integration tests (`3` subtests covering masking, policy evaluation, quarantine, versioning, audit, and drift).
- `backend/docs/STAGE_8_UNIVERSAL_POLICY_ENGINE.md` — Stage 8 documentation and verification report.

---

## 3. Files Modified

- `backend/src/config/metadata.ts` — Added `masking_strategies`, `masking_policies`, `policy_versions`, `policy_audit_events`, partial unique index `idx_unique_active_policy_role_col`, lookup indexes, and idempotent seeding of `6` default system strategies.
- `backend/src/modules/classification/classification.repository.ts` — Hooked `disablePermissivePoliciesOnDrift` into `saveClassificationRunBatch` so schema drift automatically disables active `ALLOW`/`MASK` policies atomically.
- `backend/src/server.ts` — Mounted `/api/policies`.

---

## 4. Database Schema Changes (`masklens_metadata.db`)

- **`masking_strategies`**: Stores reusable strategy definitions (`id`, `strategy_name`, `strategy_type`, `configuration_json`, `description`, `is_system`, `created_by`, `created_at`, `updated_at`). Seeded with `SYS_FULL_MASK`, `SYS_PARTIAL_2_2`, `SYS_LAST4`, `SYS_FIRST4`, `SYS_EMAIL_MASK`, `SYS_CUSTOM_ALPHANUM` (`SYS_CUSTOM_DIGITS_KEEP4`).
- **`masking_policies`**: Stores role-to-column policies (`id`, `policy_name`, `description`, `role_id` FK -> `rbac_roles`, `column_classification_id` FK -> `column_classifications`, `access_type` `ALLOW|MASK|DENY`, `masking_strategy_id` FK -> `masking_strategies`, `policy_status` `DRAFT|ACTIVE|DISABLED`, `priority`, `version`, `created_by`, `updated_by`, `created_at`, `updated_at`) with unique partial index `idx_unique_active_policy_role_col` on `(role_id, column_classification_id) WHERE policy_status = 'ACTIVE'`.
- **`policy_versions`**: Immutable snapshots (`id`, `policy_id`, `version_number`, `previous_configuration`, `new_configuration`, `changed_by`, `change_reason`, `created_at`) with `UNIQUE (policy_id, version_number)`.
- **`policy_audit_events`**: Dedicated Stage 8 audit log (`id`, `actor_id`, `actor_username`, `action`, `policy_id`, `resource_type`, `resource_id`, `event_data`, `created_at`), separate from `rbac_audit_events`.

---

## 5. API Endpoint List (`/api/policies`)

| Method | Endpoint | Auth / Permission | Purpose |
|---|---|---|---|
| `GET` | `/api/policies/strategies` | `authenticateToken`, `POLICY_VIEW` | List masking strategies |
| `GET` | `/api/policies/strategies/:id` | `authenticateToken`, `POLICY_VIEW` | Get strategy detail |
| `POST` | `/api/policies/strategies` | `authenticateToken`, `POLICY_MANAGE` | Create custom validated masking strategy |
| `PATCH` | `/api/policies/strategies/:id` | `authenticateToken`, `POLICY_MANAGE` | Update strategy configuration/description |
| `GET` | `/api/policies/audit-events` | `authenticateToken`, `AUDIT_VIEW` | List Stage 8 policy audit events |
| `POST` | `/api/policies/evaluate` | `authenticateToken`, `POLICY_VIEW` | Evaluate & explain policy access for caller's trusted DB roles |
| `GET` | `/api/policies` | `authenticateToken`, `POLICY_VIEW` | Filter & list policies |
| `GET` | `/api/policies/:id` | `authenticateToken`, `POLICY_VIEW` | Get policy detail |
| `GET` | `/api/policies/:id/versions` | `authenticateToken`, `POLICY_VIEW` | Get immutable policy version history |
| `POST` | `/api/policies` | `authenticateToken`, `POLICY_MANAGE` | Create new policy (`v1`) |
| `PATCH` | `/api/policies/:id` | `authenticateToken`, `POLICY_MANAGE` | Update policy (`version + 1` + `changeReason`) |
| `POST` | `/api/policies/:id/activate` | `authenticateToken`, `POLICY_MANAGE` | Activate policy (enforces quarantine/approval/conflict guards) |
| `POST` | `/api/policies/:id/deactivate` | `authenticateToken`, `POLICY_MANAGE` | Deactivate policy (`DISABLED`) |

---

## 6. Policy Evaluation Logic & Multi-Role Precedence Rules

`evaluatePolicyDecision` enforces strict deterministic gates in order:
1. **User check:** Missing or non-`ACTIVE` user -> `DENY` (`INACTIVE_OR_MISSING_USER`).
2. **Column discovery check:** Undiscovered/unknown column -> `DENY` (`UNKNOWN_OR_UNDISCOVERED_COLUMN`).
3. **Quarantine check:** `isQuarantined` or `QUARANTINED` classification -> `DENY` (`COLUMN_QUARANTINED`).
4. **Approval check:** `reviewStatus` not in `['APPROVED', 'CHANGED']` -> `DENY` (`UNAPPROVED_CLASSIFICATION`).
5. **Role check:** Zero DB-assigned roles -> `DENY` (`NO_ASSIGNED_ROLES`).
6. **Default deny:** Zero active policies matching user's role IDs on that column -> `DENY` (`NO_ACTIVE_POLICY_DEFAULT_DENY`).
7. **Multi-role precedence:** `DENY > MASK > ALLOW`, then `priority DESC`, then `id ASC`. Explicit `DENY` cannot be overridden by `MASK`/`ALLOW` on another role, and `ADMIN` has no implicit column bypass without an explicit policy.
8. **Fail-closed strategy verification:** Winning `MASK` policy with missing or invalid masking strategy -> `DENY` (`INVALID_MASKING_STRATEGY`).

---

## 7. Masking Strategy Implementations

Implemented as pure deterministic functions in `masking-strategy.engine.ts`:
- `FULL_MASK` (`9876543210` -> `XXXXXXXXXX`)
- `PARTIAL_MASK` (`9876543210` -> `98XXXXXX10`, fail-safe full mask if length `<= prefix + suffix`)
- `LAST4` (`123456789012` -> `XXXXXXXX9012`)
- `FIRST4` (`123456789012` -> `1234XXXXXXXX`)
- `EMAIL_MASK` (`arun@example.com` -> `a***@example.com`)
- `CUSTOM_PATTERN` (`KEEP_LAST_N_ALNUM`, `KEEP_FIRST_N_ALNUM`, `KEEP_RANGES` without regex or code eval)
- Edge handling: `null`/`undefined` -> `null`, `""` -> `""`, numeric `0` -> `'X'` (never confused with empty), multi-byte Unicode handled per code point via `Array.from`, invalid objects/`NaN`/bad configs throw `InvalidInputError`.

---

## 8. Quarantine Integration, Versioning & Audit

- **Quarantine & approval protection:** `ALLOW` policies cannot be created or activated on quarantined/unapproved columns (`409 Conflict`); `MASK` policies cannot be activated on quarantined/unapproved columns (`409 Conflict`).
- **Schema drift:** `saveClassificationRunBatch` invokes `disablePermissivePoliciesOnDrift` inside the drift transaction, transitioning active `ALLOW`/`MASK` policies to `DISABLED` with immutable `policy_versions` and `POLICY_DRIFT_DISABLED` audit entries.
- **Versioning & Audit:** Every policy mutation atomically updates `masking_policies`, inserts an immutable `policy_versions` snapshot (`previous_configuration` + `new_configuration` + `changed_by` + `change_reason`), and appends to `policy_audit_events`. (No cryptographic hash-chain is claimed in Stage 8.)

---

## 9. Security Controls

- Deny by default (`evaluatePolicyDecision` & RBAC routes).
- Zero role-name hardcoding in policy decisions.
- Client-supplied `userId`, `roleId`, `roles`, and `permissions` in `POST /api/policies/evaluate` are ignored; principal identity and roles come strictly from `req.authUser` + metadata DB.
- Strict config validation before persistence and before `MASK` decision issuance.
- Read-only `saffron_bank.db` never modified; no raw PII stored or logged.

---

## 10. Test Cases, Build, Integrity & Verification Results

- **`npm test` (`tsx --test --test-concurrency=1 tests/*.test.ts`):** **17 passed, 0 failed, 0 skipped** (`17/17`):
  - `tests/policies.test.ts` (`3/3` passed): Masking strategy unit tests (all 6 types, `null`, `""`, numeric `0`, Unicode, invalid configs); Policy engine unit tests (`ALLOW`/`MASK`/`DENY`, default deny, multi-role conflict `DENY > MASK > ALLOW`, quarantine override, unapproved classification, inactive user, unknown column, admin non-bypass, Explain My Mask); Live API integration tests (`401`/`403`, strategy CRUD, quarantine block, `v1->v2->v3->v4` immutable versions, duplicate conflict `409`, multi-role evaluation, drift deactivation, `policy_audit_events`).
  - `tests/rbac.test.ts` (`2/2` passed), `tests/auth.test.ts` (`3/3` passed), `tests/classification.test.ts` (`4/4` passed), `tests/pii-detection.test.ts` (`5/5` passed).
- **`npm run typecheck` (`tsc --noEmit`):** Passed (`0` errors).
- **`npm run build` (`tsc`):** Passed (`0` errors).
- **SQLite Integrity (`masklens_metadata.db`):** `PRAGMA integrity_check` = `ok`; `PRAGMA foreign_key_check` = `[]`. Preserved Stage 1–7 records (`schema_scans: 2`, `pii_runs: 9`, `cls_cols: 120`, `rbac_roles: 6`, `rbac_permissions: 10`, `masking_strategies: 6`).
- **Original Bank DB (`dataset/saffron_bank.db`):** `bank.readonly: true`; SHA-256 before Stage 8 = `8E7434D09B2CAFB974499FA64121AD1BD6B6EE5000D587A6EA8CF488AFA68DCE`; SHA-256 after Stage 8 = `8E7434D09B2CAFB974499FA64121AD1BD6B6EE5000D587A6EA8CF488AFA68DCE` (**exact match**).
- **Original Input ZIP (`B1_Smart_Data_Masking_PII.zip`):** SHA-256 = `5289E1F606EA6EC76093F19C9C497E8260BC9BAB2E5BAE2D26E48DB2A9207081` (**exact match**).
- **Frontend (`Masklens-Frontend`):** `git status -s` clean (untouched).

---

## 11. Known Limitations

1. Policies currently bind at `(role_id, column_classification_id)` scope and remain dialect-agnostic; SQL query interception, `WHERE`/`JOIN`/`GROUP BY`/`ORDER BY` inference controls, and SQLite/PostgreSQL/MySQL adapter translation belong to later stages.
2. `policy_audit_events` captures policy lifecycle actions in relational form without a cryptographic hash chain (which belongs to a later audit-tamper stage).

---

## 12. Stage 9 Confirmation

**Stage 9 has NOT started.** No SQL rewriter, query execution proxy, or database adapter SQL generation was implemented in Stage 8.
