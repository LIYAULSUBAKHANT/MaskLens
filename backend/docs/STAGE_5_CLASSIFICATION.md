# Stage 5 — Automatic Data Classification & Quarantine Engine

## 1. Architecture
Stage 5 builds on Stage 3 (`schema_tables`, `schema_columns`, `schema_foreign_keys`) and Stage 4 (`pii_detection_runs`, `pii_detection_results`) to assign security classifications to every discovered column while enforcing **Quarantine-by-Default** inside `masklens_metadata.db`.

```text
Stage 3 Schema + Stage 4 PII Detection Results
      |
      v
Classification Rule Engine (classification-rule.engine.ts)
      |
      v
Quarantine-by-Default & Schema Drift Guard (classification.service.ts)
      |
      v
Metadata Persistence + Immutable History (classification.repository.ts)
      |
      v
Admin Review Workflow + Authorizer Boundary (classification-authorizer.ts)
```

---

## 2. Classification Categories
| Category | Security Level | Default Access Restriction | Review Requirement |
|---|---|---|---|
| `PII_HIGH` | `HIGH` | `MASKED_BY_ROLE_POLICY` | Auto-approved on `HIGH` confidence rules or explicit Admin approval |
| `FINANCIAL_CONFIDENTIAL` | `HIGH` | `RESTRICTED_PARTIAL_OR_HASHED` | Auto-approved on `HIGH` confidence non-ambiguous rules or Admin review |
| `PUBLIC` | `LOW` | `UNRESTRICTED` | Mandatory explicit Admin approval (never auto-assigned) |
| `QUARANTINED` | `CRITICAL_RESTRICTED` | `BLOCKED_DENY_ALL` | Mandatory Admin review before any operational exposure |

---

## 3. Classification Rules & Confidence Handling
Seeded idempotently in `classification_rules`:
- **`PII_HIGH`:** `PAN`, `AADHAAR`, `CARD_NUMBER`, `EMAIL`, `PHONE`, `DATE_OF_BIRTH` (`requires_review = 0`); `PERSON_NAME`, `ADDRESS` (`requires_review = 1`).
- **`FINANCIAL_CONFIDENTIAL`:** `BANK_ACCOUNT_NUMBER`, `IFSC` (`requires_review = 0`); `ACCOUNT_IDENTIFIER`, `CUSTOMER_IDENTIFIER` (`requires_review = 1`).
- **Confidence Rules:**
  - `HIGH` (`>= minimum_confidence` and `requires_review = 0`): auto-classified (`APPROVED` by `AUTO_RULE_ENGINE`).
  - `MEDIUM` or `requires_review = 1`: provisional `suggested_classification` set, held in `QUARANTINED` (`is_quarantined = 1`, `PENDING_REVIEW`) until Admin approval.
  - `LOW` (`< 60`) or unrecognized/undetected columns: `QUARANTINED` (`is_quarantined = 1`, `PENDING_REVIEW`).
  - `PUBLIC`: never assigned automatically.

---

## 4. Quarantine-by-Default & Schema Drift
- Stable column identity is enforced by `UNIQUE (connection_id, schema_name, table_name COLLATE NOCASE, column_name COLLATE NOCASE)`.
- Every new or unrecognized column enters `column_classifications` as `QUARANTINED` (`is_quarantined = 1`).
- If an existing column's `declared_type` changes across scans, schema drift is flagged and the column is automatically reset to `QUARANTINED` (`PENDING_REVIEW`) with a `SCHEMA_DRIFT_QUARANTINE` entry written to `classification_history`.
- Existing manual Admin decisions (`APPROVED`, `CHANGED`, `REJECTED`) without schema drift are preserved across repeated classification runs.

---

## 5. Admin Review Workflow & Security Limitations
- Review statuses: `PENDING_REVIEW`, `APPROVED`, `REJECTED`, `CHANGED`.
- Actions via `POST /api/classification/:id/review`:
  - `APPROVE` (promotes `suggested_classification` or explicit target, clears quarantine unless `QUARANTINED`).
  - `CHANGE` (requires target `classification`, sets `CHANGED`).
  - `REJECT` (re-locks column in `QUARANTINED` with `REJECTED`).
- A mandatory `reason` (minimum 3 characters) is required for every review action, and every change appends an immutable row to `classification_history`.
- **Stage 5 Authorization Limitation:** Production JWT authentication and RBAC role checks are not yet implemented (planned for Stage 6). Review operations are isolated behind the `ClassificationReviewAuthorizer` interface (`PendingStage6AdminAuthorizer`), which currently validates non-empty non-system actor strings and will be replaced by Stage 6 JWT/RBAC verification.

---

## 6. Metadata Database Tables (`masklens_metadata.db`)
- `classification_rules`
- `classification_runs`
- `column_classifications`
- `classification_history`

*(Original `saffron_bank.db` remains untouched and strictly `READ_ONLY`; zero raw PII values are persisted.)*

---

## 7. API Endpoints (`/api/classification`)
- `POST /api/classification/run` — Run classification from latest completed schema & PII detection runs.
- `GET /api/classification/latest` — Latest classification run summary & category distribution.
- `GET /api/classification/results` — Filter by `classification`, `piiType`, `confidenceLevel`, `reviewStatus`, `tableName`.
- `GET /api/classification/quarantined` — List all quarantined columns.
- `GET /api/classification/pending-review` — List all `PENDING_REVIEW` columns.
- `GET /api/classification/:id` — Classification details, category metadata, and aggregate detection evidence.
- `POST /api/classification/:id/review` — Body: `{ "action": "APPROVE|REJECT|CHANGE", "classification"?: "...", "reason": "...", "actor"?: "..." }`.
- `GET /api/classification/:id/history` — Immutable classification change trail.

---

## 8. Verification Commands
```bash
cd backend
npm run typecheck
npm run build
npm test
```
