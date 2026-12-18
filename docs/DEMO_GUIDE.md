# MaskLens — Portal Demonstration Guide

This guide provides a practical, click-by-click walkthrough for evaluating **MaskLens** through the live web portal at `https://localhost`. For architecture, setup, and test evidence, return to the root [README.md](../README.md).

## Prerequisites for the Demo

1. All 6 Docker containers running and healthy (`masklens-nginx`, `masklens-frontend`, `masklens-backend`, `masklens-ner`, `masklens-postgres`, `masklens-mysql`).
2. Host Ollama daemon running on `127.0.0.1:11434` with `qwen3.5:4b` pulled.
3. Valid user accounts provisioned for the roles you want to demonstrate (`ADMIN`, `ANALYST`, and `SUPPORT`).

Do not commit or hardcode demo passwords. Use the accounts provisioned via `provision-admin.js` or the **User & RBAC Admin** screen.

---

## Recommended End-to-End Sequence

### Part 1 — Administrator Governance Workflow

#### 1. Sign In (`/login`)
- Open `https://localhost/login` and accept the local self-signed TLS certificate prompt if shown.
- Sign in with an `ADMIN` account.
- **Observe:** Sidebar groups reflect backend-issued permissions (`Protect`, `Databases`, `Govern`, `Privacy Intelligence`, `Account`). SQL Query Workspace is intentionally hidden from `ADMIN` by persona separation rules.

#### 2. System Overview (`/overview`)
- Check the top KPI cards:
  - `Bank Core Status`: `Connected (READ_ONLY)`
  - `Masking Policies`: live count from `masklens_metadata.db`
  - `Audit Chain Integrity`: `VALID` with exact total event count
- Check the **Privacy Intelligence** strip:
  - Displays live SentinelAI status (`SentinelAI ready (qwen3.5:4b)` only when `/api/sentinel/health` confirms availability)
  - Displays live count of pending defense approvals.

#### 3. Database Connections & Health (`/connections`, `/database-health`)
- Open **Database Connections** and **Database Health**.
- **Observe:** Three allowlisted datasources (`saffron_bank` SQLite, `postgres_bank` PostgreSQL 16, `mysql_bank` MySQL 8.0.41) operating in `READ_ONLY` mode without exposing credentials or internal hostnames.

#### 4. Data Discovery (`/discovery`)
- Select a datasource from the dropdown (`saffron_bank`, `postgres_bank`, or `mysql_bank`).
- **Observe:** Discovered tables, columns, primary keys, foreign keys, and indexes isolated per `connectionId`.

#### 5. Classification Review & Contextual Investigation (`/classification`)
- Switch between `All Columns`, `Pending Review`, and `Quarantined` tabs.
- Click `Review` on a column to inspect detection confidence, PII type, classification history, and admin review controls.
- Click `Investigate` on any row to open the contextual **InvestigationPanel** modal.
- **What it proves:** Metadata-only SentinelAI investigation runs alongside authoritative backend facts. AI never automatically approves classifications or releases quarantined columns.

#### 6. Masking Policies & Decision Simulation (`/policies`, `/policies/new`)
- Open **Masking Policies** and switch the datasource selector to observe connection-scoped policies.
- Open **Create policy** (`/policies/new`), select a target role and column, and click:
  - `Explain Current Decision` — calls `POST /api/policies/evaluate` and shows the authoritative Policy Engine decision (`ALLOW` / `MASK` / `DENY`) and reason code.
  - `Recommend Least-Privilege Draft` — invokes SentinelAI to create a persisted `PENDING_APPROVAL` draft without altering the real active policy.

#### 7. Privacy Intelligence Hub (`/privacy-intelligence`)
- **Observe:** Live status of **SentinelAI Runtime** (`qwen3.5:4b`), **NER Redaction Service** (`en_core_web_sm`), **Pending Approvals**, **Verified Remediations**, and allowlisted datasource count.

#### 8. Investigation Workspace (`/privacy-intelligence/investigations`)
- **Tab 1 — Privacy Risk Analysis:** Keep `Datasource = saffron_bank`, `Focus Table = customers`, and click `Run Risk Analysis`.
  - Expect an elapsed-time processing state while local `qwen3.5:4b` runs synchronously (typically 30–120 seconds).
  - Verify the completed result displays `Model: qwen3.5:4b`, allowlisted tools invoked, `overallRiskLevel`, and real findings on `saffron_bank.customers`.
- **Tab 2 — Red-Team Testing (`POLICY_MANAGE` only):** Select a target role and max cases (1–5), click `Generate Scenarios`, then click `Execute in Sandbox`.
  - **What it proves:** Generated SQL scenarios execute strictly in a disposable `:memory:` SQLite sandbox, never against live banking tables.
- **Tab 3 — Validation Plan:** Click `Generate Validation Plan` to produce structured checks across `POLICY`, `INFERENCE`, `MASKING`, `QUARANTINE`, and `AUDIT`.

#### 9. Recommendations & Human Approval (`/privacy-intelligence/recommendations`)
- Review persisted defense drafts created from Masking Policies or the backend API.
- If no drafts exist yet, confirm the clean empty state is displayed.
- For a `PENDING_APPROVAL` draft, click `Review`, verify `Current -> Proposed` decision, evidence, and strategy, enter a review reason (minimum 5 characters), and click `Approve & Apply Policy` or `Reject`.
- **What it proves:** Approvals run through backend RBAC (`POLICY_MANAGE`), apply through the Universal Policy Engine, and record post-remediation replay verification.

#### 10. Security Monitoring (`/security-monitoring`)
- Inspect deduplicated `INFERENCE_PROTECTION` and `REJECTED` audit events (each event appears once by ID/sequence).
- Click `Investigate` on an event row to open **InvestigationPanel** separating **Verified Facts** from **AI-Generated Interpretation**. Note the explicit warning that a rejected query is not necessarily a malicious attack.

#### 11. Audit & Verification (`/audit`)
- Inspect append-only audit records and trigger cryptographic SHA-256 chain verification.
- **Observe:** Chain status (`VALID`), total event count, head sequence, and head hash.

---

### Part 2 — Data Analyst Workflow

Sign out and sign in with an `ANALYST` account (`POLICY_VIEW`, `QUERY_EXECUTE`).

#### 12. SQL Query Workspace (`/query`)
- Enter an explicit-projection `SELECT` query (no `SELECT *`) and run dry-run validation.
- Execute the permitted query and observe dynamic masking applied by the backend.
- Attempt a query filtering on a restricted/quarantined column in `WHERE` and confirm inference protection blocks it.

#### 13. Text Redaction with spaCy NER (`/privacy-intelligence/redaction`)
- Submit synthetic text such as:
  ```text
  Customer Priya Nair phone 9876543210 PAN ABCDE1234F email priya@example.com
  ```
- Click `Redact Sensitive Entities`.
- **Observe:** Redacted output displays `[REDACTED_PERSON]`, `[REDACTED_PHONE]`, `PAN [REDACTED_PAN]` (label `PAN` preserved, not misclassified as `ORG`), and `[REDACTED_EMAIL]`, along with entity offsets and detector sources (`entity_ruler_verified`, `deterministic_validator`).
- Test `Copy Redacted Text` and `Download .txt`.

#### 14. Least-Privilege Enforcement Check
- Navigate to `/privacy-intelligence/recommendations` as `ANALYST`.
- **Observe:** Drafts are read-only; `Approve & Apply Policy` is hidden, and backend `POST /api/sentinel/drafts/:id/approve` enforces `403`.

---

### Part 3 — Support Workflow

Sign out and sign in with a `SUPPORT` account.

#### 15. Customer Lookup (`/customer-lookup`) & Profiles (`/customer-profiles`)
- Open **Customer Lookup** and observe the empty search-first state (`Search for a customer to view authorized records.`).
- Search with at least 2 characters, select a match, and observe dynamically masked fields.
- Confirm SQL Query Workspace and Privacy Intelligence are not shown in the sidebar.
- Verify temporary access requests are only offered for eligible approved `MASK`-policy columns (never `DENY` or quarantined columns).

---

## Final Judge Verification Checklist

- [ ] All 6 Docker containers report `healthy` (`masklens-nginx`, `masklens-frontend`, `masklens-backend`, `masklens-ner`, `masklens-postgres`, `masklens-mysql`).
- [ ] Portal loads over HTTPS at `https://localhost` with zero unexpected HTTP `5xx` errors.
- [ ] `Overview` displays `Bank Core Status: Connected (READ_ONLY)`, `Audit Chain Integrity: VALID`, and live `SentinelAI ready (qwen3.5:4b)`.
- [ ] `Classification Review` shows `All Columns`, `Pending Review`, `Quarantined`, and contextual `Investigate` action per row.
- [ ] `Masking Policies` evaluates `Explain Current Decision` via `/api/policies/evaluate` and keeps AI changes inside `PENDING_APPROVAL` drafts.
- [ ] `Privacy Intelligence -> Investigations` runs real `qwen3.5:4b` Risk Analysis with allowlisted tool trace and findings.
- [ ] `Privacy Intelligence -> Recommendations` requires `POLICY_MANAGE` to approve/reject drafts (`ANALYST` receives `403`).
- [ ] `Privacy Intelligence -> Text Redaction` redacts `PERSON`, `PHONE`, `PAN`, and `EMAIL` while preserving literal `PAN` (not tagged as `ORG`).
- [ ] `Security Monitoring` displays each audit event once (no duplicate `#496` across combined filters) and separates verified facts from AI interpretation.
- [ ] `Audit & Verification` verifies the SHA-256 hash chain as `VALID`.
- [ ] Support users see masked search-first lookups with no SQL editor and no Privacy Intelligence navigation.
- [ ] Original `saffron_bank.db`, PostgreSQL, and MySQL datasets reject write/DDL operations.
