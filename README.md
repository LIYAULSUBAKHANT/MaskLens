# MaskLens

MaskLens is a database-agnostic privacy and dynamic data-masking gateway for Banking, Financial Services, and Insurance (BFSI) environments. It sits between internal applications and existing relational databases to discover sensitive schema metadata, classify Personally Identifiable Information (PII), enforce role-based masking policies, block query-level inference leakage, redact unstructured text locally, and coordinate human-approved privacy remediation with a tamper-evident SHA-256 audit log.

Original banking databases remain strictly read-only. Governance metadata—including discovered schemas, classifications, masking policies, Role-Based Access Control (RBAC) bindings, defense drafts, and audit records—lives in a separate metadata database.

Quick links: [Portal Demo Guide](docs/DEMO_GUIDE.md) · [System Architecture](docs/ARCHITECTURE.md) · [API Reference](docs/API_REFERENCE.md)

## Problem Statement

Banking teams manage sensitive customer and financial data across interconnected tables and multiple database engines. In practice, three risks recur across internal tooling:

- **Fragmented sensitive attributes:** Customer names, phone numbers, email addresses, Permanent Account Number (PAN) identifiers, Aadhaar numbers, card numbers, and account balances are spread across multiple schemas, making manual governance brittle.
- **Excessive raw-data access:** Support staff, analysts, and administrators frequently need scoped operational views rather than unrestricted access to raw customer PII.
- **Inference and cross-database drift:** Masking query output alone does not stop users from probing hidden values via `WHERE`, `JOIN ON`, or `ORDER BY` clauses. Maintaining separate masking logic across SQLite, PostgreSQL, and MySQL leads to inconsistent enforcement when schemas evolve.

## Proposed Solution

MaskLens centralizes privacy enforcement inside a single gateway deployed in front of existing banking databases. Every request is authenticated, authorized against backend RBAC permissions, parsed into an Abstract Syntax Tree (AST), checked for inference risk, executed via a read-only database adapter, masked according to active policies, and recorded in a hash-chained audit trail.

Because enforcement happens at the gateway layer against read-only connections, existing banking schemas and records are never modified.

## System Overview

The deployed stack runs as six isolated containers on a single internal Docker bridge network (`masklens_internal`), with an optional local Ollama daemon on the host machine for SentinelAI inference:

- **`masklens-nginx`:** Terminates local HTTPS on port `443` and proxies static assets and API traffic.
- **`masklens-frontend`:** Serves the React portal (`41` total routes: `37` core + `4` Privacy Intelligence).
- **`masklens-backend`:** Express and TypeScript gateway enforcing authentication, RBAC, policy evaluation, SQL validation, dynamic masking, audit chaining, and AI/NER orchestration.
- **`masklens-ner`:** Internal-only Python FastAPI microservice running spaCy (`en_core_web_sm`), `EntityRuler`, and checksum validators.
- **`masklens-postgres` & `masklens-mysql`:** Synthetic read-only PostgreSQL 16 and MySQL 8.0.41 banking databases, alongside the read-only mounted SQLite file (`dataset/saffron_bank.db`).

## Core Features and Capabilities

### A. Data Discovery and Classification

#### Multi-Database Discovery
- **Problem:** Privacy controls often assume a single database engine.
- **Implementation:** Allowlisted adapters connect to SQLite (`better-sqlite3`), PostgreSQL (`pg`), and MySQL (`mysql2`) in read-only mode with metadata strictly isolated by `connectionId`.
- **Portal:** `Database Connections` (`/connections`), `Database Health` (`/database-health`), and `Data Discovery` (`/discovery`).

#### Multi-Signal PII Detection
- **Problem:** Column names alone miss abbreviated or poorly named sensitive fields.
- **Implementation:** Combines column-name heuristics, regex patterns, Verhoeff Aadhaar checksum verification, and Luhn card checksum verification without persisting raw customer sample values.
- **Portal:** `Data Discovery` (`/discovery`) and `Classification Review` (`/classification`).

#### Automatic Classification and Schema Drift Quarantine
- **Problem:** Newly added or unreviewed columns can leak sensitive data if exposed by default.
- **Implementation:** Assigns `PII_HIGH`, `FINANCIAL_CONFIDENTIAL`, `PUBLIC`, or `QUARANTINED`. Newly discovered or drifted columns enter quarantine automatically until an administrator reviews them.
- **Portal:** `Classification Review` (`/classification`) with `All Columns`, `Pending Review`, and `Quarantined` tabs.

### B. Access Control and Dynamic Masking

#### Authentication and DB-Backed RBAC
- **Problem:** Frontend-only role checks cannot protect backend data APIs.
- **Implementation:** Uses Argon2id password hashing, short-lived JWT access tokens held only in browser memory, rotating refresh tokens with reuse detection, and account lockout. Six default roles (`ADMIN`, `SECURITY_OFFICER`, `SUPPORT`, `ANALYST`, `AUDITOR`, `DEVELOPER`) plus custom roles resolve to 10 granular permissions enforced on every backend route.
- **Portal:** `/login` and `User & RBAC Admin` (`/users`).

#### Universal Policy Engine
- **Problem:** Conflicting masking rules across roles and databases create unpredictable exposure.
- **Implementation:** Evaluates `ALLOW`, `MASK`, and `DENY` independently of database engine with strict `DENY > MASK > ALLOW` precedence, default-deny for unmapped columns, immutable version history, and quarantine lock protection.
- **Portal:** `Masking Policies` (`/policies`, `/policies/new`) including `Explain Current Decision`.

#### Dynamic Data Masking
- **Problem:** Storing static masked copies duplicates sensitive data and breaks operational consistency.
- **Implementation:** Applies `FULL_MASK`, `PARTIAL_MASK`, `LAST4`, `FIRST4`, `EMAIL_MASK`, or `CUSTOM_PATTERN` transformations at query time. Columns resolved to `DENY` are omitted from responses.
- **Portal:** `Query Workspace` (`/query`), `Customer Lookup` (`/customer-lookup`), `Customer Profiles` (`/customer-profiles`), and `Explain My Mask` (`/explain`).

#### Temporary Access Requests
- **Problem:** Support and analytics users occasionally need brief access to masked fields without permanent privilege escalation.
- **Implementation:** Supports time-bound access grants strictly for approved `MASK`-policy columns (rejecting `DENY` and quarantined targets), with admin approval, expiry, and revocation.
- **Portal:** `Access Requests` (`/access-requests`).

### C. Query Security

#### SQL AST Validation and Explicit Projection Enforcement
- **Problem:** Regex filters fail to catch multi-statements, DML/DDL injection, and `SELECT *` bypasses.
- **Implementation:** Parses SQL into an AST with `node-sql-parser`. Accepts only parameterized, explicit-projection `SELECT` queries; rejects multi-statements, DDL/DML, CTEs, subqueries, aggregates, and `SELECT *`.
- **Portal:** `Query Workspace` (`/query`) dry-run validation and execution (available to `ANALYST` only).

#### Inference Protection
- **Problem:** Filtering or sorting on masked columns enables value guessing and inference attacks.
- **Implementation:** Evaluates non-projection references (`WHERE`, `JOIN ON`, `ORDER BY`) against policy and classification metadata and blocks restricted predicates.
- **Portal:** Rejected queries appear directly in `Query Workspace` and as `INFERENCE_PROTECTION` events in `Security Monitoring` (`/security-monitoring`).

#### Read-Only Execution
- **Problem:** Application bugs should never alter production banking records.
- **Implementation:** SQLite runs from a `:ro` container mount opened in read-only mode; PostgreSQL (`masklens_pg_ro`) and MySQL (`masklens_mysql_ro`) use SELECT-only database accounts verified to reject writes and DDL.
- **Portal:** `Database Health` (`/database-health`) and `Overview` (`/overview`).

### D. Privacy Intelligence

#### NER-Based Text Redaction
- **Problem:** Unstructured banking notes contain PII outside structured SQL columns.
- **Implementation:** Internal FastAPI service (`ner_service`) combining spaCy (`en_core_web_sm`), `EntityRuler`, contextual role-label `PERSON` matching (no hardcoded demo names), banking-acronym `ORG` suppression (`PAN`, `IFSC`, `KYC`, `AADHAAR`, and related labels), and deterministic validators (`PAN`, `IFSC`, `PHONE`, `EMAIL`, Verhoeff Aadhaar, Luhn card). Fails closed with HTTP `503` if unavailable.
- **Portal:** `Privacy Intelligence -> Text Redaction` (`/privacy-intelligence/redaction`) with entity offsets, detector sources, clipboard copy, and `.txt` export.

#### SentinelAI Privacy Investigations
- **Problem:** Triaging governance gaps across dozens of columns and policies is time-consuming.
- **Implementation:** Connects to a local Ollama `qwen3.5:4b` model restricted to 5 allowlisted metadata-only tools, JSON Schema structured output (`format`), and Zod validation. Raw customer PII and credentials are never sent to the model.
- **Portal:** `Privacy Intelligence` hub (`/privacy-intelligence`), `Investigations` (`/privacy-intelligence/investigations`), and contextual `Investigate` actions on `Classification Review` and `Security Monitoring`.

#### Synthetic Red-Team Testing
- **Problem:** Teams need to test whether masking rules block leaks without querying real customer rows.
- **Implementation:** Generates read-only synthetic attack scenarios via SentinelAI and runs them against a disposable in-memory SQLite fixture (`:memory:`).
- **Portal:** `Privacy Intelligence -> Investigations -> Red-Team Testing`.

#### Defense Recommendation and Human Approval
- **Problem:** Autonomous AI policy edits risk unintended outages or weakened security.
- **Implementation:** Persists recommendations as `PENDING_APPROVAL` drafts with non-mutating before/after simulations. AI cannot approve its own drafts or weaken `DENY` / `QUARANTINED` states. Authenticated `POLICY_MANAGE` approval applies the change through the Universal Policy Engine and runs post-remediation replay verification.
- **Portal:** `Privacy Intelligence -> Recommendations` (`/privacy-intelligence/recommendations`) and `Recommend Least-Privilege Draft` inside `Masking Policies`.

### E. Audit and Verification

#### Tamper-Evident SHA-256 Audit Chain
- **Problem:** Standard application logs can be altered without detection.
- **Implementation:** Appends security-relevant events to `audit_events` with sequential SHA-256 hash chaining (`chainSeq`, `headHash`) protected by SQLite triggers that block updates and deletes.
- **Portal:** `Audit & Verification` (`/audit`).

#### Security Monitoring
- **Problem:** Operators need a focused view of blocked queries and inference rejections.
- **Implementation:** Combines `INFERENCE_PROTECTION` and `REJECTED` audit events, deduplicated by event ID/sequence, with contextual SentinelAI investigation that separates verified event facts from AI interpretation.
- **Portal:** `Security Monitoring` (`/security-monitoring`).

## Security Architecture

MaskLens enforces defense in depth across every boundary:

- **Transport & headers:** Nginx terminates TLS and applies `Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and `Content-Security-Policy`.
- **Fail-closed defaults:** Missing policies deny access, drifted columns quarantine automatically, unavailable NER returns `503` without echoing unredacted text, and unreachable or invalid LLM responses return explicit `502`, `503`, or `504` errors.
- **Token hygiene:** Access tokens stay strictly in memory inside the React app and are never persisted to `localStorage` or `sessionStorage`.
- **Database isolation:** Banking data and MaskLens governance metadata are kept in separate databases with no cross-writes.

## SentinelAI and Privacy Intelligence

SentinelAI is designed as an operational assistant inside MaskLens rather than a standalone chatbot. It invokes only 5 registered read-only tools in `backend/src/sentinel/sentinel.tools.ts`:

1. `list_allowlisted_datasources`
2. `get_discovered_schema_summary`
3. `list_classification_summary`
4. `list_active_masking_policies`
5. `get_audit_chain_status`

During tool-calling rounds, Ollama omits the `format` grammar constraint so `qwen3.5:4b` emits structured tool calls cleanly. Once tool summaries return (optionally scoped by `tableName` to stay within the 4096-token context window), the final pass enforces strict JSON Schema output validated by Zod. All calls run locally with `think: false` and `num_predict: 900`.

## Technology Stack

| Layer | Technologies |
| --- | --- |
| Frontend | React 18, React Router 7, Vite 6, Axios |
| Backend | Node.js 22, Express 5, TypeScript 5.9, Zod 4 |
| Databases | SQLite (`better-sqlite3`), PostgreSQL 16 (`pg`), MySQL 8.0.41 (`mysql2`) |
| AI & NLP | Ollama (`qwen3.5:4b`), Python 3.11, FastAPI, Uvicorn, spaCy 3.8 (`en_core_web_sm`), `EntityRuler`, Pydantic 2 |
| Security | Argon2id (`argon2`), JWT (`jsonwebtoken`), Helmet, CORS, rate limiting, `node-sql-parser` 5.4, SHA-256 hash chaining, Verhoeff & Luhn validators |
| Deployment | Docker, Docker Compose, Nginx (`nginx-unprivileged:1.27-alpine`) |
| Testing & Quality | Node test runner (`tsx --test`), Vitest 5, Testing Library, Pytest 9, ESLint, Prettier, `sonar-project.properties` |

## System Architecture Diagram

```mermaid
flowchart LR
    U["Bank User Browser"] -->|"HTTPS :443"| NX["masklens-nginx"]
    NX -->|"Static SPA"| FE["masklens-frontend<br/>React + Vite"]
    NX -->|"/api/* (30s)<br/>/api/sentinel/* (180s)"| BE["masklens-backend<br/>Express + TypeScript"]

    subgraph Core["Backend Gateway Pipeline"]
        AUTH["Auth & DB-Backed RBAC"]
        SQL["SQL AST & Inference Guard"]
        POL["Policy & Dynamic Masking"]
        RT["In-Memory Red-Team Sandbox"]
        AUD["SHA-256 Audit Chain"]
    end

    BE --- Core

    BE -->|"Read-Only :ro"| SDB["saffron_bank.db<br/>SQLite"]
    BE -->|"SELECT-only user"| PG["masklens-postgres<br/>PostgreSQL 16"]
    BE -->|"SELECT-only user"| MY["masklens-mysql<br/>MySQL 8.0.41"]
    BE -->|"Read/Write"| MDB["masklens_metadata.db<br/>Persistent Volume"]

    BE -->|"Internal HTTP :8001"| NER["masklens-ner<br/>FastAPI + spaCy"]
    BE -->|"host.docker.internal:11434<br/>Metadata Only"| OL["Host Ollama Daemon<br/>qwen3.5:4b"]
```

For component responsibilities and mounted endpoints, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/API_REFERENCE.md](docs/API_REFERENCE.md).

## Data Flow and Request Lifecycle

A typical `ANALYST` SQL query follows this sequence:

1. **Authenticate & authorize:** Verify JWT signature, issuer, audience, and `QUERY_EXECUTE` permission.
2. **Parse & validate AST:** Reject invalid SQL, multi-statements, DDL/DML, CTEs, subqueries, aggregates, and `SELECT *`.
3. **Resolve metadata:** Map referenced tables and columns to connection-scoped schema and classification records.
4. **Check inference risk:** Block restricted or quarantined columns referenced in `WHERE`, `JOIN ON`, or `ORDER BY`.
5. **Execute read-only:** Run the parameterized query against the selected allowlisted adapter.
6. **Evaluate & mask:** Compute `DENY > MASK > ALLOW` per projected column, transform `MASK` values, and omit `DENY` columns.
7. **Audit & respond:** Append a SHA-256 chained audit event and return only the sanitized payload.

## Installation and Setup

### Prerequisites

- Docker Desktop with Compose v2
- Node.js 20+ (only for running host test suites or local development)
- Python 3.11+ (only for running `ner_service` tests locally)
- Ollama installed on the host machine (for live SentinelAI features)

### 1. Environment Configuration

Copy the environment templates and replace placeholders with strong local values:

```bash
cp deploy/docker/.env.example deploy/docker/.env
cp backend/.env.example backend/.env
```

All `.env` files are excluded from Git by `.gitignore`.

### 2. Start Host Ollama and Pull the Model

Ollama must run on the host machine so `masklens-backend` can reach it via `http://host.docker.internal:11434`:

```bash
ollama serve
ollama pull qwen3.5:4b
ollama list
```

`qwen3.5:4b` was selected to run reliably on 4 GiB VRAM laptop hardware where `qwen3.5:9b` exceeds available memory alongside Docker Desktop.

### 3. Build and Start the Docker Stack

```bash
docker compose -f deploy/docker/docker-compose.yml up -d --build
```

### 4. Provision an Administrator Account

On first run, provision an `ADMIN` account interactively inside `masklens-backend`:

```bash
docker exec -it masklens-backend node dist/modules/auth/provision-admin.js
```

No default passwords are stored in this repository.

## Running the Application

1. Check that all 6 containers are healthy:

   ```bash
   docker ps --filter "name=masklens"
   ```

2. Verify backend liveness through Nginx TLS:

   ```bash
   curl -k https://localhost/api/health
   ```

3. Open `https://localhost` in your browser and accept the local self-signed TLS certificate prompt.

### Common Troubleshooting

- **`503 SENTINEL_LLM_UNAVAILABLE`:** Ensure `ollama serve` is running on host `127.0.0.1:11434` and `qwen3.5:4b` is installed.
- **`504` on `/api/sentinel/analyze`:** Verify `masklens-nginx` includes `location /api/sentinel/` with `proxy_read_timeout 180s;` and `SENTINEL_AI_TIMEOUT_MS=120000` is set in `deploy/docker/.env`.
- **`503 NER_SERVICE_UNAVAILABLE`:** Check `docker logs masklens-ner` and confirm `NER_SERVICE_URL=http://masklens-ner:8001` in `masklens-backend`.
- **Database connection failure:** Inspect `docker logs masklens-postgres` or `docker logs masklens-mysql` and confirm credentials match `deploy/docker/.env`.

## User Roles and Demo Workflow

MaskLens preserves 7 frontend personas mapped to backend RBAC roles: **Security Administrator** (`ADMIN` / `SECURITY_OFFICER`), **Data Analyst** (`ANALYST`), **Auditor** (`AUDITOR`), **Developer / DBA** (`DEVELOPER`), and **Customer Support / Teller**, **Customer Service Officer**, and **Branch Manager** (`SUPPORT`).

A recommended judge walkthrough follows three passes:

1. **Admin:** Inspect `/overview` live status, `/connections`, `/discovery`, `/classification` (review + contextual `Investigate`), `/policies/new` (`Explain Current Decision` + `Recommend Least-Privilege Draft`), `/privacy-intelligence/investigations` (Risk Analysis, Red-Team Testing, Validation Plan), `/privacy-intelligence/recommendations` (approval workflow), `/security-monitoring`, and `/audit`.
2. **Analyst:** Validate and run masked SQL queries in `/query`, redact synthetic banking notes in `/privacy-intelligence/redaction`, and confirm `/privacy-intelligence/recommendations` is read-only (`403` on approve).
3. **Support:** Verify search-first masked records on `/customer-lookup` and confirm SQL editing and Privacy Intelligence are hidden.

See [docs/DEMO_GUIDE.md](docs/DEMO_GUIDE.md) for step-by-step instructions and the judge verification checklist.

## Testing and Verification

### Automated Test Suites

| Suite | Command | Verified Result |
| --- | --- | --- |
| Backend typecheck, lint & build | `npm --prefix backend run typecheck && npm --prefix backend run lint && npm --prefix backend run build` | Passed (0 errors) |
| Backend regression suite (incl. live PG 16 & MySQL 8.0) | `npm --prefix backend test` | 49 passed, 0 failed, 1 skipped (`sentinel-live.test.ts` requires `OLLAMA_TEST_ENABLED=true`) |
| Live SentinelAI E2E (`qwen3.5:4b`) | `OLLAMA_TEST_ENABLED=true npx tsx --test tests/sentinel-live.test.ts` (in `backend/`) | 1 passed, 0 failed (`382.9s`) |
| Frontend ESLint | `npm --prefix Masklens-Frontend run lint` | Passed (0 errors) |
| Frontend Vitest suite | `npm --prefix Masklens-Frontend test` | 4 files passed, 11 tests passed |
| Frontend production build | `npm --prefix Masklens-Frontend run build` | Passed (`547.00 kB` raw / `150.30 kB` gzip) |
| Python NER tests | `python -m pytest -v` (in `ner_service/`) | 6 passed, 0 failed |
| Prettier formatting | `npm run format:check` (+ Privacy Intelligence UI files) | Passed |
| Production dependency audit | `npm --prefix backend audit --omit=dev` and `Masklens-Frontend` | 0 vulnerabilities (moderate+) |

*Note on NER evaluation:* The 6 passing Pytest cases include a 5-case labeled synthetic corpus on which `precision=1.000` and `recall=1.000` were measured. That result validates those test cases and acronym-suppression rules; it does not imply universal 100% accuracy across arbitrary real-world text.

### Live Stack, Database, and Security Checks

- **Docker health:** All 6 containers (`masklens-nginx`, `masklens-frontend`, `masklens-backend`, `masklens-ner`, `masklens-postgres`, `masklens-mysql`) verified `healthy`.
- **Read-only enforcement:**
  - SQLite (`saffron_bank`, 9 tables): `DELETE`, `CREATE TABLE`, `DROP TABLE` blocked with `SQLITE_READONLY`.
  - PostgreSQL (`postgres_bank`, 16.16, 4 tables): `INSERT`, `UPDATE`, `DELETE`, `CREATE`, `ALTER`, `DROP` blocked with SQLSTATE `25006`.
  - MySQL (`mysql_bank`, 8.0.41, 4 tables): `INSERT`, `UPDATE`, `DELETE`, `CREATE`, `ALTER`, `DROP` blocked with `ER_TABLEACCESS_DENIED_ERROR`.
- **Metadata & audit snapshot:** `integrity_check = ok`, `foreign_key_check = []`, SHA-256 audit chain `VALID` (`589` events, `headSequence: 589`).
- **Live browser & Docker checks:** Authenticated `POST /api/sentinel/analyze` (`200`, `qwen3.5:4b`, `HIGH`, 5 findings, 3 allowlisted tools), live `POST /api/ner/redact` (`[REDACTED_PERSON]`, `[REDACTED_PHONE]`, `PAN [REDACTED_PAN]`, `[REDACTED_EMAIL]`), and temporary `ANALYST` RBAC verification (`403` on draft approval and audit verification; temp account disabled after testing).
- **Network isolation:** Host port `8001` unreachable (`masklens-ner` internal only); Ollama bound strictly to `127.0.0.1:11434`.
- **Checks not run locally:** `sonar-scanner` (SonarQube Cloud), `trufflehog`, and `gitleaks` are not installed in this environment, so no external Quality Gate pass is claimed. A static regex secret scan over tracked files returned 0 matches.

## Security Boundaries and Design Decisions

- **Internal-only NER:** `masklens-ner` publishes no host ports and is reachable only by `masklens-backend` on `masklens_internal`.
- **Loopback-only Ollama:** Ollama listens on `127.0.0.1:11434` on the host, never on `0.0.0.0`, LAN interfaces, or Nginx routes.
- **Scoped proxy timeout:** Only `/api/sentinel/` raises Nginx `proxy_read_timeout` to `180s`; all other `/api/` routes remain at `30s`.
- **Metadata-only LLM tooling:** SentinelAI cannot run arbitrary SQL, access customer rows, read credentials, or approve policies.
- **Disposable red-team sandbox:** Generated SQL tests run exclusively against an in-memory synthetic SQLite fixture.

## Known Limitations

- **Synchronous LLM latency:** Local `qwen3.5:4b` inference typically takes 30–120 seconds per multi-tool request on laptop hardware.
- **Plain-text NER only:** `POST /api/ner/redact` accepts plain text up to 10,000 characters; document upload and PDF parsing are not implemented.
- **Session-scoped analysis output:** Defense drafts persist in `masklens_metadata.db`, while ad-hoc Risk Analysis and Validation Plan outputs live in frontend session state.
- **Single-node local setup:** Self-signed TLS and single-file SQLite metadata storage suit evaluation and local deployment rather than multi-region banking production.
- **Single JS bundle:** Route-level `React.lazy` code splitting is not yet enabled (`150.30 kB` gzipped).

## Future Improvements

- Asynchronous job queues and streaming status updates for long-running SentinelAI investigations.
- Persistent storage for historical Risk Analysis and Validation Plan runs.
- Document ingestion and batch redaction pipelines for the NER microservice.
- External secrets management, CA-issued TLS certificates, and replicated metadata storage for enterprise deployment.
- Automated SonarQube Cloud, TruffleHog, and route-level code splitting integration in CI.

## Documentation References

Authoritative current documentation:

- [docs/DEMO_GUIDE.md](docs/DEMO_GUIDE.md) — Step-by-step Admin, Analyst, and Support demonstration guide and judge checklist.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Detailed component responsibilities, trust boundaries, and design details.
- [docs/API_REFERENCE.md](docs/API_REFERENCE.md) — Complete implemented HTTP endpoint reference and RBAC permissions.
- [docs/ORIGINALITY_AND_AI_USAGE.md](docs/ORIGINALITY_AND_AI_USAGE.md) — Originality declaration, third-party dependencies, and runtime/development AI transparency.

Earlier milestone records remain archived under `backend/docs/`, `documentation/`, and `FINAL_DEMO_GUIDE.md` for historical traceability.

## Conclusion

MaskLens provides a practical, verifiable privacy gateway for protecting sensitive banking data across SQLite, PostgreSQL, and MySQL without altering original banking schemas. By unifying automatic discovery, quarantine-by-default classification, role-aware dynamic masking, SQL inference protection, local NER text redaction, human-approved SentinelAI remediation, and SHA-256 tamper-evident auditing inside a single Dockerized portal, it turns fragmented privacy controls into one coherent operational workflow.
