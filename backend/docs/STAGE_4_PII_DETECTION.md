# Stage 4 — Automatic PII Detection Engine

## 1. Overview & Architecture
Stage 4 adds deterministic, explainable PII candidate detection on top of Stage 3's discovered schema metadata without modifying the original banking SQLite database (`saffron_bank.db`) or storing raw PII values anywhere.

```text
Stage 3 Schema Metadata (schema_tables, schema_columns, schema_foreign_keys)
      |
      v
PII Candidate Selector (pii-candidate-selector.service.ts)
      |
      v
Safe Bounded Sampling Engine (pii-sampling.service.ts -> readonly bankDb)
      |
      v
Regex Detection Engine (pii-regex.service.ts) + Format Validator Engine (validators/*.ts)
      |
      v
Evidence Aggregator (pii-evidence.service.ts)
      |
      v
Confidence Scoring Engine (pii-confidence.service.ts)
      |
      v
Metadata Repository (pii-detection.repository.ts -> masklens_metadata.db)
```

---

## 2. Detection Pipeline
1. Validate request parameters (`sampleLimit` 1–500, optional `schemaScanId`, optional `tables` whitelist).
2. Load column & foreign-key context from the latest `COMPLETED` Stage 3 scan in `masklens_metadata.db`.
3. Verify the original bank DB connection is open and strictly `readonly: true`.
4. Select candidate columns using normalized column-name signals, declared SQL type compatibility, and table/FK context (plus safe probing of generic placeholder string columns such as `col_*` / `extra_*` / `meta_*` against structural validators).
5. Sample up to `sampleLimit` (default `100`, max `500`) distinct non-null, non-empty values per candidate column inside a bounded subquery (`LIMIT min(sampleLimit * 3, 1500)`).
6. Run regex & deterministic format/checksum validators in temporary local memory, then clear the sample array (`values.length = 0`) immediately.
7. Aggregate non-duplicated evidence and compute a normalized `0–100` confidence score (`HIGH`, `MEDIUM`, `LOW`).
8. Persist the detection run and aggregate candidate results transactionally in `masklens_metadata.db` with `review_status = 'PENDING_REVIEW'`.

---

## 3. Supported Candidate PII Types
- **Personal:** `PERSON_NAME`, `EMAIL`, `PHONE`, `DATE_OF_BIRTH`, `ADDRESS`
- **Government ID:** `AADHAAR`, `PAN`
- **Banking:** `CARD_NUMBER`, `BANK_ACCOUNT_NUMBER`, `IFSC`
- **Identifiers:** `CUSTOMER_IDENTIFIER`, `ACCOUNT_IDENTIFIER`

---

## 4. Regex & Deterministic Validators
- **`EMAIL` (`email.validator.ts`):** RFC-style local/domain checks, length `<= 254`, no consecutive dots, valid non-numeric TLD.
- **`PHONE` (`phone.validator.ts`):** Normalizes `+91`, `91`, `0`, spaces, hyphens; validates 10-digit Indian mobile (`[6-9]\d{9}`) or international E.164 (`+[1-9]\d{7,14}`), rejecting repeated digits.
- **`PAN` (`pan.validator.ts`):** Normalizes uppercase; validates `[A-Z]{5}[0-9]{4}[A-Z]` and rejects repeated prefixes.
- **`AADHAAR` (`aadhaar.validator.ts`):** Strips spaces/hyphens; requires 12 digits starting with `2–9`, rejects repeated digits, and enforces **Verhoeff checksum** validation.
- **`CARD_NUMBER` (`card.validator.ts`):** Strips spaces/hyphens; requires 13–19 digits, rejects repeated digits, and enforces **Luhn checksum** validation.
- **`IFSC` (`ifsc.validator.ts`):** Validates `[A-Z]{4}0[A-Z0-9]{6}`.
- **`DATE_OF_BIRTH` (`date.validator.ts`):** Parses ISO/DMY dates, validates calendar/leap-year accuracy and DOB year bounds (`1900..currentYear`). Requires DOB column-name metadata so operational dates (`open_dt`, `last_txn_dt`) are excluded.
- **`PERSON_NAME` & `ADDRESS` (`text.validator.ts`):** Conservative heuristic checks excluding status literals (`ACTIVE`, `SAVINGS`, etc.) and numeric-only strings.

---

## 5. Sampling Strategy & Limitations
- Uses a bounded inner subquery (`LIMIT min(sampleLimit * 3, 1500)`) followed by `SELECT DISTINCT` capped at `sampleLimit` (default `100`, max `500`), selecting only the single candidate column (never `SELECT *`).
- Excludes `NULL` and empty/whitespace-only strings.
- Deduplicates sampled strings so repeated values do not inflate confidence.
- **Limitation:** Confidence scores reflect **sampled evidence only**, not an exhaustive database-wide proof. False positives (e.g., internal numeric codes matching Luhn) and false negatives (e.g., PII stored in unprobed free-text columns or masked historical values) remain possible.
- **Detection results are candidates only**, not final Stage 5 security classifications (`PII_HIGH`, `FINANCIAL_CONFIDENTIAL`, `PUBLIC`) and never grant data access.

---

## 6. Confidence Scoring Formula (`pii-confidence.service.ts`)
| Evidence Signal | Weight |
|---|---:|
| Column-name match (`STRONG` = 25, `MODERATE` = 15, `NONE` = 0) | 25 |
| Compatible declared SQL type | 10 |
| Regex pattern match ratio (`round(ratio * 15)`) | 15 |
| Validator success ratio (`round(ratio * 35)`) | 35 |
| Sample sufficiency (`>=20`: 10, `>=5`: 6, `>=1`: 3, `0`: 0) | 10 |
| Relevant schema / FK context | 5 |
| **Total Normalized Score** | **0–100** |

**Confidence Levels:** `HIGH` (`85–100`), `MEDIUM` (`60–84`), `LOW` (`0–59`).

**Safety Caps:**
- `sampleCount === 0` or `validatedMatchCount === 0` -> capped at `45` (`LOW`).
- Checksum types (`AADHAAR`, `CARD_NUMBER`) with `validatorSuccessRatio < 0.5` -> capped at `55` (`LOW`).
- Heuristic text types (`PERSON_NAME`, `ADDRESS`) -> capped at `78` (`MEDIUM`).
- Internal identifiers (`CUSTOMER_IDENTIFIER`, `ACCOUNT_IDENTIFIER`) -> capped at `80` (`MEDIUM`).
- Low sample count (`< 5`) -> capped at `75` (`MEDIUM`).

---

## 7. API Documentation (`/api/pii-detection`)
- `POST /api/pii-detection/scan` — Body (optional): `{ "sampleLimit": 100, "schemaScanId": 2, "tables": ["customers"] }`
- `GET /api/pii-detection/latest` — Returns latest completed run, aggregate summary, and candidate results.
- `GET /api/pii-detection/runs` — Lists all detection runs (newest first).
- `GET /api/pii-detection/runs/:runId` — Returns one run and its aggregate results (`404` if missing, `400` if invalid).
- `GET /api/pii-detection/results` — Query filters: `runId`, `tableName`, `candidatePiiType`, `confidenceLevel`, `reviewStatus`.
- `GET /api/pii-detection/summary` — Returns aggregate counts by PII type, confidence level, and error count.

### Example Request & Response
```bash
curl -X POST http://localhost:5000/api/pii-detection/scan -H "Content-Type: application/json" -d '{"sampleLimit":100}'
```
```json
{
  "success": true,
  "message": "PII detection completed",
  "data": {
    "runId": 1,
    "schemaScanId": 2,
    "status": "COMPLETED",
    "sampleLimit": 100,
    "totalTables": 9,
    "totalColumns": 120,
    "analyzedColumns": 34,
    "candidateColumns": 31,
    "detectionErrors": []
  }
}
```

---

## 8. Metadata Database Schema (`masklens_metadata.db`)
- `pii_detection_runs` (`id`, `schema_scan_id`, `status`, `sample_limit`, `started_at`, `completed_at`, `total_tables`, `total_columns`, `analyzed_columns`, `candidate_columns`, `detection_errors`, `created_at`)
- `pii_detection_results` (`id`, `detection_run_id`, `table_name`, `column_name`, `candidate_pii_type`, `sample_count`, `regex_match_count`, `validated_match_count`, `match_ratio`, `confidence_score`, `confidence_level`, `detection_methods`, `evidence_summary`, `review_status`, `created_at`, `updated_at`)

---

## 9. Security Guarantees
1. Original banking SQLite DB (`saffron_bank.db`) is accessed strictly via `{ readonly: true, fileMustExist: true }`.
2. **Raw PII is never persisted** — no `raw_value`, `sample_value`, or `example_value` columns exist anywhere in `masklens_metadata.db`.
3. **Raw PII is never logged or returned** — API responses and logs contain only aggregate counts, ratios, confidence scores, and method tags.

---

## 10. Running Tests & Verification
```bash
cd backend
npm run typecheck
npm run build
npm run dev
npm test
```
