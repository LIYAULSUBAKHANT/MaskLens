# MaskLens — Originality and AI Usage Declaration

This document provides a transparent declaration of project-specific engineering, third-party dependencies, runtime AI models, and AI-assisted development tools used in **MaskLens**. For technical architecture and setup, see [README.md](../README.md) and [docs/ARCHITECTURE.md](ARCHITECTURE.md).

---

## 1. Distinction Between Development AI and Runtime AI

MaskLens uses AI in two distinct contexts:

- **AI-Assisted Development:** Coding assistants (including Google Antigravity) were used during engineering to help draft boilerplate, refactor modules, generate documentation, design test cases, and debug configuration issues. All architecture decisions, security invariants, database boundaries, integration steps, and runtime verifications were reviewed, executed, and validated against the actual codebase and running containers.
- **Runtime AI & NLP Functionality (Product Features):**
  - **SentinelAI (Local Ollama + `qwen3.5:4b`):** Runs locally on the host machine behind `masklens-backend` to perform metadata-only privacy risk analysis, generate synthetic red-team SQL scenarios, draft least-privilege defense recommendations, and produce validation plans. It is restricted to 5 allowlisted metadata tools and never receives raw customer PII or database credentials.
  - **NER Redaction Service (`ner_service` + spaCy `en_core_web_sm`):** Runs as an internal-only Python FastAPI container to redact unstructured plain text using spaCy NER, `EntityRuler`, contextual role-label `PERSON` detection, banking-acronym suppression, and deterministic validators.

---

## 2. Project-Specific Engineering Contributions

The following integration and workflow design are implemented specifically for MaskLens:

- Unified database-agnostic gateway pipeline combining schema discovery, multi-signal PII detection, automatic quarantine-by-default classification, DB-backed RBAC, `DENY > MASK > ALLOW` policy evaluation, SQL AST validation, inference-protection blocking, dynamic masking, and time-bound temporary access requests.
- Connection-scoped isolation across SQLite (`saffron_bank.db` read-only), PostgreSQL 16 (`masklens_pg_ro`), and MySQL 8.0.41 (`masklens_mysql_ro`) with separate metadata persistence in `masklens_metadata.db`.
- Append-only SHA-256 hash-chained audit logging with SQLite immutability triggers and cryptographic verification (`/api/audit/verify`).
- Metadata-only SentinelAI orchestration with strict JSON Schema output, Zod validation, disposable `:memory:` SQLite red-team execution, non-mutating policy simulation, and mandatory human `POLICY_MANAGE` approval prior to any Policy Engine mutation.
- Native **Privacy Intelligence** React workflows integrated into the existing MaskLens light enterprise portal, including contextual `Investigate` actions on `Classification Review` and `Security Monitoring`, `Explain Current Decision` and `Recommend Least-Privilege Draft` on `Masking Policies`, and fail-closed spaCy NER text redaction.

---

## 3. Third-Party Open-Source Libraries and Models

MaskLens relies on standard open-source libraries, frameworks, and pretrained models under their respective upstream licenses:

| Component | Package / Model | Purpose |
| --- | --- | --- |
| Backend runtime | `express`, `cors`, `helmet`, `dotenv`, `zod` | HTTP gateway, security headers, configuration, schema validation |
| Auth & Crypto | `argon2`, `jsonwebtoken`, Node `crypto` (SHA-256) | Password hashing, JWT signing/verification, audit hash chaining |
| Database drivers | `better-sqlite3`, `pg`, `mysql2` | Read-only SQLite, PostgreSQL, and MySQL connectivity |
| SQL AST parsing | `node-sql-parser` | Dialect-aware SELECT AST parsing and validation |
| Frontend UI | `react`, `react-dom`, `react-router-dom`, `axios`, `vite` | Single-page portal, routing, API client with in-memory refresh queue |
| NER microservice | `fastapi`, `uvicorn`, `pydantic`, `spacy`, `en_core_web_sm` | Internal HTTP API, schema validation, English NER model |
| Local LLM runtime | Ollama + `qwen3.5:4b` (Apache License 2.0) | Local structured-output model for metadata-only SentinelAI tasks |
| Infrastructure | Docker, Docker Compose, Nginx (`nginx-unprivileged`) | Multi-container isolation and local TLS termination |
| Testing & Quality | `tsx`, `vitest`, `@testing-library/react`, `pytest`, `eslint`, `prettier` | Automated unit, integration, UI, and formatting verification |

---

## 4. Datasets and Attribution

- The original banking SQLite database (`dataset/saffron_bank.db`, provided in the hackathon dataset archive) is preserved strictly unmodified and read-only. It is excluded from Git via `.gitignore`.
- PostgreSQL (`masklens_pg_bank`) and MySQL (`masklens_mysql_bank`) contain synthetic banking records generated solely for multi-database integration and read-only privilege verification.
- Red-team execution uses an isolated in-memory SQLite fixture populated solely with synthetic test values.
- The frontend portal builds upon the existing `Masklens-Frontend` repository cloned into the workspace and extended with live backend API integration, Privacy Intelligence workflows, and Vitest regression coverage.

*Note on verification:* Any third-party code or asset whose upstream license text needs formal legal review should be verified against its corresponding package metadata / lockfile prior to commercial redistribution.
