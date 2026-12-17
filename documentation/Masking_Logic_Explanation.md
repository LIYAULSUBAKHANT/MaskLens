# MaskLens — Masking Logic Explanation

This document explains every privacy and masking concept represented in the MaskLens portal, where it appears in the UI, what the frontend currently demonstrates, and what the backend still needs to implement.

---

## 1. PII Discovery
- **Purpose:** Automatically scan connected bank databases (`PostgreSQL`, `MySQL`, `SQLite`) using read-only metadata credentials to locate columns containing sensitive personal or financial data without copying raw customer records into MaskLens.
- **Where it appears in UI:** `DiscoveryPage.jsx` (`/discovery`), `ConnectionDetailPage.jsx` (`/connections/:id`).
- **Frontend Today:** Displays pre-built metadata in `DISCOVERY_TABLES` and `SCAN_NEW_COLUMNS` (`src/data/mockDiscovery.js`) with detection evidence strings (e.g., *"99.8% of non-null values match 12-digit Aadhaar format + Verhoeff checksum"*, *"16-digit PAN passes Luhn checksum validation"*, *"Matches PAN regex `[A-Z]{5}[0-9]{4}[A-Z]`"*). `Scan now` runs a timer-based progress animation (`24% -> 100%`).
- **Backend Needed:** Real metadata inspector (`information_schema.columns`, `sqlite_master`) + bounded in-memory sample evaluator using regex, Verhoeff (Aadhaar), Luhn (Card), RFC 5322 (Email), and column-name heuristics, discarding raw sampled values immediately after scoring confidence.

## 2. PII Classification
- **Purpose:** Require a human Security Administrator to confirm, override, or reject the scanner's suggested PII category (`Name`, `Email`, `Phone`, `Address`, `Date of birth`, `Aadhaar`, `PAN`, `Card number`, `Account number`, `Financial balance`, `Not sensitive`) and sensitivity level (`Critical`, `High`, `Medium`, `Low`, `None`).
- **Where it appears in UI:** `ClassificationPage.jsx` (`/classification`) and `OverviewPage.jsx` (Security Admin Approval Queue).
- **Frontend Today:** Full interactive in-memory queue (`Pending`, `Approved`, `Rejected`), bulk selection, `Edit` modal (`D2`), `Reject` modal (`D3`), and full-page `Classify` flow (`D4`) for `Unclassified` columns like `dob`.
- **Fail-Closed Rule:** As shown in `IMMUTABLE_SYSTEM_RULES`, `ClassificationPage.jsx`, and `ExplainMaskPage.jsx`, any column with `status !== 'Approved'` or `suggestedType === 'Unclassified'` is **Redacted for all roles** until approved.
- **Backend Needed:** Persist column classifications in DB and bind them directly to the SQL/lookup masking engine.

## 3. Masking Policies
- **Purpose:** Define a centralized matrix mapping **8 PII Data Types × 7 Banking Roles** to a masking mode (`Full`, `Partial`, `Hashed`, `Redacted`), plus named policy overrides with scope and change history.
- **Where it appears in UI:** `PoliciesPage.jsx` (`/policies`, `/policies/new`, `/policies/:id`) and `src/data/mockPolicies.js`.
- **Frontend Today:** Interactive 8×7 matrix where clicking a cell updates `policyMatrix` in `AppStateContext` and shows live preview from `DATA_TYPE_SAMPLES`.
- **Backend Needed:** Store policy matrix & scoped overrides in DB, version changes in audit log, and enforce them on every query/lookup API response.

## 4. Masking Modes Observed in `DATA_TYPE_SAMPLES` (`src/data/mockPolicies.js`)

| Mode | Purpose | Examples from `DATA_TYPE_SAMPLES` | Typical Roles |
|---|---|---|---|
| **Full** | Unmasked readable value (still governed by branch scope & `canViewRawPii` rules in UI) | Name: `Rajeshwari Subramanian` | Teller, CSO, Branch Manager (for `Name` only) |
| **Partial** | Reveals only non-critical portions (last 4 digits, domain/city, birth year) for customer verification | Aadhaar: `XXXX-XXXX-9012`<br>PAN: `XXXXX1234F`<br>Card: `XXXX-XXXX-XXXX-4412`<br>Phone: `+91 ••••• •4821`<br>Email: `r***@fnbmail.in`<br>Address: `Chennai · 600086`<br>DOB: `1986-••-••` | Teller, CSO, Branch Manager, Analyst (Address/DOB), Auditor (Name) |
| **Hashed** | Deterministic one-way SHA-256 token so Data Analysts can join/group cohorts without knowing identity | `sha256:8f2e…91c4` or `ref_98a1c4f0` (`customer_analytics`) | Data Analyst (`Name`, `Email`, `Aadhaar`, `PAN`) |
| **Redacted** | Completely hides value with `••••••••` | `••••••••` | DBA (all PII), Auditor (most PII), CSO (Aadhaar, Card), Analyst (Phone, Card) |

## 5. Role-Based Masking
- **Purpose:** Ensure the exact same database column produces different outputs depending on who requests it.
- **Where it appears in UI:** `PoliciesPage.jsx`, `ExplainMaskPage.jsx` (`Same value, other roles`), `TellerLookupPage.jsx`, `CsoPages.jsx`, `QueryWorkspacePage.jsx`.
- **Frontend Today:** `ExplainMaskPage.jsx` dynamically reads `policyMatrix` and shows how all 7 roles view the chosen column. However, `TellerLookupPage`, `CustomerProfilesPage`, and `QueryWorkspacePage` display pre-masked static mock datasets (`TELLER_CUSTOMERS`, `APPROVED_DATASETS`) and do not dynamically recompute masking when `policyMatrix` changes.
- **Backend Needed:** Central `MaskingTransformer` service driven by `user.role`, `column.classification`, `policyMatrix`, and active `access_grants`.

## 6. Query Interception
- **Purpose:** Intercept SQL queries before they touch banking databases: enforce read-only `SELECT`/`WITH` statements, validate syntax, block restricted PII columns for the caller's role, enforce row limits/timeouts, and mask output rows.
- **Where it appears in UI:** `QueryWorkspacePage.jsx` (`/query`) and `src/data/mockQueries.js` (`simulateSqlExecution`).
- **Frontend Today:** Calls `maskLensService.executeSqlQuery(sql, roleId, simulateSqlExecution)`. In simulated mode:
  - Blocks `UPDATE|DELETE|DROP|INSERT|ALTER|TRUNCATE|CREATE|GRANT` (`E4`).
  - Rejects non-`SELECT`/`WITH` or missing `FROM` (`E3`).
  - Blocks regex-matched columns `\b(aadhaar_no|pan_no|card_number|full_name|phone|dob)\b` (`E6`).
  - Returns static `sampleRows` from `APPROVED_DATASETS`.
- **Backend Needed:** Real SQL AST parser (e.g., `pg-query` / `sqlglot` / `JSqlParser`), table/column whitelist against `approved_datasets`, parameterized read-only execution with timeout (`dbQueryTimeoutSec`) & `LIMIT` cap (`dbMaxRows`), and column-level masking on the result stream.

## 7. Explain My Mask
- **Purpose:** Give staff a self-service 3-step trace explaining *why* a column is masked or blocked for their role without exposing the underlying secret.
- **Where it appears in UI:** `ExplainMaskPage.jsx` (`/explain`).
- **Frontend Today:** Evaluates `classifications` (`Unclassified` fallback vs approved type) + `policyMatrix` + `DATA_TYPE_SAMPLES`.
- **Backend Needed:** Serve live classification metadata, active policy rule (including any temporary grant), and non-sensitive sample pattern.

## 8. Audit Logging & Integrity Verification
- **Purpose:**
  - **Audit Logging:** Maintain an append-only trail of every allowed lookup/query, blocked attempt, policy change, classification decision, and access grant (`INITIAL_AUDIT_EVENTS`).
  - **Integrity Verification:** Prove that MaskLens masking is read-only and has not altered underlying core banking tables by comparing live table row counts/checksums against signed baselines (`VERIFICATION_BASELINE_TABLES`).
- **Where it appears in UI:** `AuditPage.jsx` (`/audit`, `/audit/:id`), `AccessHistoryPage` (`/access-history`), `SecurityMonitoringPage.jsx`.
- **Frontend Today:** `appendAudit` prepends in-memory events on select actions; `verifyDatabaseIntegrity(simulateDiff)` toggles between matching baseline rows (`F3`) and 2 simulated mismatched tables (`F4`).
- **Backend Needed:** Write-once/append-only audit table (with cryptographic hash chaining or WORM storage) and scheduled/on-demand checksum & `COUNT(*)` verification jobs against target databases.
