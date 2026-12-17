# MaskLens — Stage 9 Dynamic Data Masking Engine

## 1. Stage 9 Objectives

Stage 9 implements the application-level **Dynamic Data Masking Execution Engine** integrated with Stage 8's Universal Policy Engine. Whereas Stage 8 determines `ALLOW` / `MASK` / `DENY` decisions and selects validated masking strategies, Stage 9 transforms result values, omits denied fields, preserves non-mutated row objects, and returns sanitized responses plus matched `Explain My Mask` metadata.

> **Important Scope Boundary:** Stage 9 performs application-level result transformation only. SQL parsing, query rewriting, and real SQL query interception belong to **Stage 10**, and database-specific SQL generation belongs to later adapter work.

---

## 2. Architecture Diagram

```text
Trusted Result Rows + Field Metadata
                 │
                 ▼
  Column Classification Lookup (masklens_metadata.db)
                 │
                 ▼
  Stage 8 Policy Evaluation (policy-evaluation.engine.ts)
                 │
     ┌───────────┼───────────┐
     ▼           ▼           ▼
   ALLOW       MASK        DENY / FAIL CLOSED
     │           │           │
     ▼           ▼           ▼
 Original    Stage 8      Field Omitted
  Value    Strategy Fn   (never returned)
     │           │           │
     └───────────┼───────────┘
                 ▼
   New Sanitized Row Objects + Summary + Explain My Mask
                 │
                 ▼
    POST /api/masking/execute (Synthetic Fixture API)
```

---

## 3. Stage 8 Integration

- Reuses Stage 8 types (`PolicyDecision`, `ExplainMyMaskResponse`, `MaskingStrategyType`, `PolicyColumnContext`) without duplication.
- Calls Stage 8 `evaluatePolicyDecision` and `buildExplainMyMaskResponse` once per distinct field within each execution context (never reconstructing policy precedence in Stage 9 and never caching across different users or requests).
- Reuses Stage 8 `applyMaskingStrategy` (`masking-strategy.engine.ts`) for all value transformations.

---

## 4. Masking Execution Flow

1. Authenticate caller via Stage 6 `authenticateToken` and authorize via Stage 7 `requirePermission('QUERY_EXECUTE')`.
2. Reload active user identity (`findAuthUserById`) and effective DB roles (`findEffectiveRolesForUser`).
3. Resolve each requested field against `column_classifications` in `masklens_metadata.db` (`findColumnContextByIdentity`). Unmapped or ambiguous fields receive no permissive decision and fail closed.
4. Evaluate Stage 8 policy once per column (`ALLOW` / `MASK` / `DENY`).
5. Execute `executeMaskingBatch` (`masking-execution.engine.ts`), building new output objects without mutating input rows, transforming `MASK` fields, omitting `DENY` / fail-closed fields, and assembling non-sensitive summary & explanation metadata.

---

## 5. Decision Handling (`ALLOW` / `MASK` / `DENY` / Fail-Closed)

- **`ALLOW`:** Returns original value only after verifying classification metadata is neither `QUARANTINED`/`UNKNOWN` nor unapproved.
- **`MASK`:** Applies validated Stage 8 strategy configuration inside `try/catch`; missing strategies, oversized cells, invalid configs, or unsupported types fail closed cleanly (`FAILED_CLOSED_OMITTED`) and never fall back to raw values.
- **`DENY`:** Omits the field (`FIELD_OMITTED`) so its key and raw value never appear in output rows or error messages.
- **Missing / Invalid Decision:** Fails closed (`MISSING_POLICY_DECISION` / `INVALID_POLICY_DECISION`) and omits the field.

---

## 6. Masking Strategy Reuse

Reuses all 6 Stage 8 strategies in `masking-strategy.engine.ts`:
- `FULL_MASK` (`SYS_FULL_MASK`)
- `PARTIAL_MASK` (`SYS_PARTIAL_2_2`)
- `LAST4` (`SYS_LAST4`)
- `FIRST4` (`SYS_FIRST4`)
- `EMAIL_MASK` (`SYS_EMAIL_MASK`)
- `CUSTOM_PATTERN` (`SYS_CUSTOM_DIGITS_KEEP4`)

No regex execution, dynamic code evaluation, or duplicate masking implementations exist in Stage 9.

---

## 7. Column Metadata Mapping & Alias Limitations

- Resolves `(sourceId, schemaName, tableName, columnName)` strictly from backend `column_classifications` metadata.
- Client-supplied classification IDs, strategy IDs, or policy decisions are rejected.
- **Unsupported Alias Case (Stage 10 Scope):** Arbitrary SQL query aliases (`SELECT col AS alias`) and multi-table `JOIN` column disambiguation are not resolved from SQL ASTs in Stage 9 (`ambiguous: true` fails closed cleanly); full SQL alias resolution belongs to Stage 10.

---

## 8. Row & Batch Execution Helpers

Exported from `src/modules/masking/masking-execution.engine.ts`:
- `executeMaskingForValue(value, decision)` — single value transformation.
- `executeMaskingForColumn(values, decision)` — single column array transformation.
- `executeMaskingForRow(row, decisionsByField, fieldOrder?)` — immutable row construction.
- `executeMaskingBatch(params)` — multi-row, multi-column batch execution + statistics + explanations.

And from `src/modules/masking/masking-execution.service.ts`:
- `maskResolvedDataset(input)` — reusable internal backend pipeline ready for Stage 10 integration.
- `executeControlledFixtureMasking(input)` — synthetic fixture preview harness backing `POST /api/masking/execute`.

---

## 9. API Contract (`POST /api/masking/execute`)

- **Authentication & RBAC:** `authenticateToken` + `requirePermission('QUERY_EXECUTE')` (`ADMIN`, `SUPPORT`, `ANALYST`, `DEVELOPER` allowed; `AUDITOR` and `SECURITY_OFFICER` receive `403`; unauthenticated receives `401`).
- **Allowed Request Body:** `{ "tableName": string, "sourceId"?: string, "schemaName"?: string, "fields"?: string[], "rowCount"?: number (1..25) }`.
- **Forbidden Body Fields (rejected `400`):** `rows`, `rawRows`, `data`, `decisions`, `policies`, `policyDecisions`, `roles`, `roleId`, `permissions`, `userId`, `classificationId`, `classifications`, `strategyId`, `maskingStrategy`, `sql`, `query`, `actor`.
- **Response (`200 OK`):** Includes `success`, `fixtureMode: "SYNTHETIC_FIXTURE_PREVIEW"`, `summary`, sanitized `rows`, and `explainMyMask`.

---

## 10. Explain My Mask Integration

Each field entry in `explainMyMask` pairs Stage 8 policy provenance (`decision`, `strategyName`, `reasonCode`, `policyVersion`, `explain`) with Stage 9 execution outcome (`ORIGINAL_ALLOWED`, `MASKED`, `FIELD_OMITTED`, `FAILED_CLOSED_OMITTED`) without revealing omitted or restricted raw values.

---

## 11. Security Controls

- Original `saffron_bank.db` remains strictly `READ_ONLY`; `POST /api/masking/execute` operates exclusively on synthetic non-real fixtures keyed to discovered schema columns.
- Zero raw PII logged or stored in `masklens_metadata.db`.
- Mass-assignment / client override fields blocked (`400`).
- Fail-closed behavior on unmapped, quarantined, unapproved, drift-disabled, missing-decision, or failing-strategy fields.
- Non-mutating output construction (`Object.defineProperty` on fresh `{}` objects, guarding `__proto__`/`constructor`/`prototype` keys).

---

## 12. Performance Limits (`MASKING_EXECUTION_LIMITS`)

- `MAX_ROWS`: `500` rows per internal `executeMaskingBatch` / `maskResolvedDataset` invocation.
- `MAX_FIXTURE_API_ROWS`: `25` rows per `POST /api/masking/execute` fixture call.
- `MAX_COLUMNS`: `50` fields per execution batch.
- `MAX_CELL_LENGTH`: `4096` characters per masked string value (larger cells fail closed).
- Policy lookups are evaluated once per distinct column per request (no cross-user stale decision cache).

---

## 13. Test Results (`npm test`)

- **Command:** `npm test` (`tsx --test --test-concurrency=1 tests/*.test.ts`)
- **Total:** `20` | **Passed:** `20` | **Failed:** `0` | **Skipped:** `0`
  - **Stage 9 (`3/3` passed):**
    1. Value & decision execution (`ALLOW`/`MASK`/`DENY`, all 6 strategies, `null`/`undefined`/`""`/`0`/short strings/Unicode, missing/invalid decisions, missing/invalid strategy configs, invalid runtime types failing closed).
    2. Row & batch execution (mixed `ALLOW`/`MASK`/`DENY`, column helper, immutability, empty rows, unmapped fields).
    3. End-to-end integration (`401`/`403`, forbidden override rejection `400`, live DB Stage 8 policies, quarantine & unknown-field omission, `maskResolvedDataset`, deactivation & schema-drift immediate denial, `explainMyMask` agreement).
  - **Stages 1–8 Regressions (`17/17` passed):** `auth.test.ts` (`3`), `classification.test.ts` (`4`), `pii-detection.test.ts` (`5`), `policies.test.ts` (`3`), `rbac.test.ts` (`2`).
- **`npm run typecheck`:** Passed (`0` errors).
- **`npm run build`:** Passed (`0` errors).
- **Database Integrity:** `PRAGMA integrity_check = ok`, `PRAGMA foreign_key_check = []`, `saffron_bank.db` SHA-256 = `8E7434D09B2CAFB974499FA64121AD1BD6B6EE5000D587A6EA8CF488AFA68DCE`, ZIP SHA-256 = `5289E1F606EA6EC76093F19C9C497E8260BC9BAB2E5BAE2D26E48DB2A9207081`.

---

## 14. Known Limitations

1. `POST /api/masking/execute` uses synthetic non-real fixtures keyed to discovered schema columns rather than executing queries against `saffron_bank.db`.
2. SQL AST parsing, query-level inference blocking (`WHERE` / `JOIN` / `GROUP BY` / `ORDER BY` on restricted/masked columns), and SQL alias resolution are not implemented yet.

---

## 15. Stage 10 Integration Requirements

Stage 10 (SQL Interception & Security Gateway) will:
1. Parse incoming read-only SQL queries, resolve table/column aliases unambiguously, and enforce `WHERE`/`JOIN`/`GROUP BY`/`ORDER BY` safety checks against Stage 8 policies.
2. Execute bounded read-only queries against `saffron_bank.db` (never exposing raw rows directly).
3. Pass resolved rows and unambiguous alias mappings directly into Stage 9 `maskResolvedDataset(...)` before returning API responses.
