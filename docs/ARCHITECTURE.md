# MaskLens — System Architecture

This document details the architecture, security boundaries, component responsibilities, and data flows of **MaskLens**. For project overview, test results, and setup instructions, see [README.md](../README.md). For the interactive portal walkthrough, see [docs/DEMO_GUIDE.md](DEMO_GUIDE.md).

---

## High-Level Architecture

```mermaid
flowchart TB
    Browser["Browser Client<br/>(In-Memory JWT)"] -->|"HTTPS :443"| Nginx["masklens-nginx<br/>(TLS Termination, Headers)"]

    Nginx -->|"/"| FE["masklens-frontend<br/>(React 18 + Vite Static SPA)"]
    Nginx -->|"/api/* (30s timeout)<br/>/api/sentinel/* (180s timeout)"| BE["masklens-backend<br/>(Node.js 22 + Express 5 + TS)"]

    subgraph Core["Backend Governance & Security Pipeline"]
        MW["Helmet, CORS, Rate Limit,<br/>Auth & RBAC Middleware"]
        AD["Database Adapter Registry<br/>(Allowlisted Connections)"]
        SD["Schema Scanner, PII Detector<br/>& Classification/Quarantine"]
        QG["SQL Parser (node-sql-parser),<br/>Validator & Inference Guard"]
        PE["Universal Policy Engine &<br/>Dynamic Masking Engine"]
        AR["Access Request Workflow<br/>(Time-Bound MASK -> ALLOW)"]
        AE["Append-Only SHA-256<br/>Audit Engine"]
        SN["SentinelAI Orchestrator,<br/>Allowlisted Tools & Red-Team Sandbox"]
        NC["NER HTTP Client<br/>(Fail-Closed 503)"]
    end

    BE --- Core

    AD -->|"better-sqlite3 readonly<br/>(:ro volume mount)"| SDB["saffron_bank.db"]
    AD -->|"pg (masklens_pg_ro)"| PG["masklens-postgres<br/>(PostgreSQL 16)"]
    AD -->|"mysql2 (masklens_mysql_ro)"| MY["masklens-mysql<br/>(MySQL 8.0.41)"]
    BE -->|"Read/Write"| MDB["masklens_metadata.db"]

    NC -->|"http://masklens-ner:8001<br/>(masklens_internal only)"| NER["masklens-ner<br/>(Python 3.11 + FastAPI + spaCy)"]
    SN -->|"http://host.docker.internal:11434<br/>(Host Loopback 127.0.0.1)"| OL["Ollama Daemon<br/>(qwen3.5:4b)"]
```

---

## Core Component Responsibilities

### 1. Reverse Proxy (`masklens-nginx`)
- Terminates local TLS (self-signed certificate generated on startup for `https://localhost`).
- Applies security headers (`Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Content-Security-Policy`).
- Proxies `/` to `masklens-frontend:8080`, `/api/` to `masklens-backend:5000` (`proxy_read_timeout 30s`), and `/api/sentinel/` to `masklens-backend:5000` (`proxy_read_timeout 180s` for synchronous local LLM inference).
- Never proxies Ollama or the internal NER service.

### 2. Frontend Portal (`masklens-frontend`)
- Single-page React 18 application built with Vite 6 and React Router 7.
- Stores JWT access tokens strictly in memory (`AuthContext` + Axios refresh queue in `src/services/api.js`), never in `localStorage`.
- Renders permission-driven navigation (`src/permissions/rbac.js`) using the longest-matching active route path so nested routes highlight only their specific sidebar entry.
- Includes 37 original routes plus 4 native **Privacy Intelligence** routes (`/privacy-intelligence`, `/privacy-intelligence/investigations`, `/privacy-intelligence/recommendations`, `/privacy-intelligence/redaction`).
- Integrates contextual SentinelAI drawers (`InvestigationPanel.jsx`) into `ClassificationPage`, `PoliciesPage`, and `SecurityMonitoringPage` while keeping all backend controls authoritative.

### 3. Backend Security Gateway (`masklens-backend`)
Organized by domain under `backend/src/`:

- **Authentication & RBAC (`modules/auth`, `modules/rbac`):** Argon2id password hashing, JWT issuer/audience validation, refresh-token rotation with reuse detection, account lockout, and DB-backed role/permission resolution (`USER_MANAGE`, `ROLE_MANAGE`, `DATASOURCE_MANAGE`, `SCHEMA_SCAN`, `CLASSIFICATION_REVIEW`, `POLICY_VIEW`, `POLICY_MANAGE`, `QUERY_EXECUTE`, `AUDIT_VIEW`, `AUDIT_VERIFY`).
- **Database Adapters (`modules/database-adapters`):** Registry pattern with allowlisted connection IDs (`saffron_bank`, `postgres_bank`, `mysql_bank`). Enforces read-only queries and connection-scoped metadata isolation.
- **Schema Scanner & PII Detection (`services/schema-scanner.service.ts`, `modules/pii-detection`):** Programmatically discovers tables, columns, primary keys, foreign keys, and indexes. Evaluates column names, regex patterns, Verhoeff Aadhaar checksums, and Luhn card checksums without storing raw sample values.
- **Classification & Quarantine (`modules/classification`):** Assigns `PII_HIGH`, `FINANCIAL_CONFIDENTIAL`, `PUBLIC`, or `QUARANTINED`. Schema drift and newly discovered columns enter quarantine automatically until reviewed by an authorized admin.
- **Universal Policy & Masking Engines (`modules/policies`, `modules/masking`):** Evaluates decisions independently of database engine with strict `DENY > MASK > ALLOW` precedence, default-deny behavior, versioning, and strategies (`FULL_MASK`, `PARTIAL_MASK`, `LAST4`, `FIRST4`, `EMAIL_MASK`, `CUSTOM_PATTERN`).
- **SQL Query Gateway & Inference Protection (`modules/query-gateway`, `modules/inference-protection`):** Parses incoming SQL into an AST via `node-sql-parser`. Accepts only explicit-projection parameterized `SELECT` statements; rejects DML/DDL, multi-statements, CTEs, subqueries, aggregates, and `SELECT *`. Blocks restricted column references in `WHERE`, `JOIN ON`, and `ORDER BY` clauses.
- **Access Requests (`modules/access-requests`):** Manages time-bound temporary access grants strictly for approved `MASK`-policy columns, rejecting `DENY` and quarantined targets.
- **Audit & Integrity (`modules/audit`):** Appends SHA-256 hash-chained records to `audit_events` with SQLite triggers preventing updates/deletes, plus `/api/audit/verify` verification.

### 4. SentinelAI Layer (`backend/src/sentinel/`)
- **`ollama.client.ts`:** Connects to local Ollama `/api/tags` and `/api/chat` with `think: false`, bounded tool rounds (`MAX_TOOL_ROUNDS = 4`), `num_predict: 900`, JSON Schema structured output (`format`), and strict Zod response validation. Omits `format` during tool-calling rounds so `qwen3.5:4b` emits `tool_calls` cleanly, then enforces `format` for the final JSON output. Fails closed with `502`, `503`, or `504`.
- **`sentinel.tools.ts`:** Exposes exactly 5 read-only, metadata-only tools (`list_allowlisted_datasources`, `get_discovered_schema_summary`, `list_classification_summary`, `list_active_masking_policies`, `get_audit_chain_status`). Supports optional `tableName` filtering to keep context compact.
- **`redteam.engine.ts`:** Validates generated attack queries via the existing AST parser and inference guard and executes them strictly against a disposable `:memory:` SQLite synthetic fixture.
- **`defense-approval.service.ts`:** Validates recommendations against existing classification, quarantine, and policy invariants, runs non-mutating before/after simulations, persists `PENDING_APPROVAL` drafts, blocks AI self-approval, requires `POLICY_MANAGE` admin approval, applies via the Universal Policy Engine, and runs post-remediation replay verification.

### 5. NER Microservice (`ner_service/`)
- Standalone Python 3.11 FastAPI container (`masklens-ner`) running as non-root `neruser` on internal port `8001` (not exposed on the host).
- Combines spaCy `en_core_web_sm`, `EntityRuler`, banking-acronym `ORG` suppression (`PAN`, `IFSC`, `KYC`, `AADHAAR`, etc.), generic role-labeled `PERSON` detection (no hardcoded demo names), and deterministic extractors/validators (`AADHAAR` Verhoeff, `CARD_NUMBER` Luhn, `PAN`, `IFSC`, `EMAIL`, `PHONE`).
- Resolves overlapping spans by source priority (`deterministic_validator > entity_ruler_verified > spacy_ner`) and redacts in reverse offset order.
- Never logs raw input text. Fails closed (`503`) if the spaCy model is unavailable; backend client (`modules/ner/ner.client.ts`) propagates `503` without returning unredacted input.

---

## Security & Trust Boundaries

| Boundary | Enforcement Mechanism |
| --- | --- |
| Browser -> Backend | TLS termination via Nginx, JWT in memory, backend RBAC checks on every route |
| Backend -> Original Banking DBs | `:ro` filesystem mount + SQLite read-only mode; dedicated SELECT-only PG/MySQL accounts |
| Backend -> Metadata DB | Separate SQLite file (`masklens_metadata.db`) on dedicated Docker volume |
| Backend -> NER Service | Internal Docker bridge (`masklens_internal`), no host port published, fail-closed `503` |
| Backend -> Ollama (SentinelAI) | Host loopback binding (`127.0.0.1:11434`) accessed via `host.docker.internal`; metadata-only allowlisted tools |
| AI -> Policy State | Draft-only persistence; human `POLICY_MANAGE` approval mandatory before Policy Engine mutation |
| Red-Team -> Data | Disposable `:memory:` synthetic fixture only; zero queries against live customer tables |

---

## Mounted Backend API Surface

All protected routes live under `/api/` in `backend/src/server.ts`:

- `/api/health` — Public minimal liveness check
- `/api/auth` — Login, refresh rotation, logout, `/me`
- `/api/rbac` — Roles, permissions, user-role bindings
- `/api/database` — Datasource adapter health and safe summaries
- `/api/schema` — Connection-scoped schema discovery
- `/api/pii-detection` — Multi-signal PII scan execution and metadata results
- `/api/classification` — Classification results, quarantine queue, review actions, history
- `/api/policies` — Masking policies, strategies, versions, `/evaluate` simulation
- `/api/masking` — Dynamic masking execution endpoint
- `/api/query` — Rate-limited dry-run validation and read-only SQL execution
- `/api/access-requests` — Time-bound temporary access workflow
- `/api/audit` — Paginated audit trail and SHA-256 `/verify`
- `/api/ner` — `/health` (`POLICY_VIEW`) and `/redact` (`QUERY_EXECUTE`)
- `/api/sentinel` — `/health`, `/analyze`, `/validation-plan`, `/drafts` (`POLICY_VIEW`); `/redteam/generate`, `/redteam/execute`, `/defense/draft`, `/drafts/:id/approve`, `/drafts/:id/reject` (`POLICY_MANAGE`)
