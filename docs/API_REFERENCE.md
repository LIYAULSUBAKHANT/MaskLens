# MaskLens — API Reference

This reference lists the implemented HTTP API endpoints mounted by `backend/src/server.ts`. All protected endpoints require a valid `Authorization: Bearer <accessToken>` header and enforce database-backed RBAC permissions on the backend.

For architecture and setup, see [README.md](../README.md) and [docs/ARCHITECTURE.md](ARCHITECTURE.md).

---

## Health & Authentication

| Method | Endpoint | Auth / Permission | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Minimal backend liveness check |
| `POST` | `/api/auth/login` | Rate-limited | Authenticate user and issue JWT + refresh token |
| `POST` | `/api/auth/refresh` | Rate-limited | Rotate refresh token and issue new access token |
| `POST` | `/api/auth/logout` | Optional | Revoke active refresh session |
| `GET` | `/api/auth/me` | Authenticated | Return authenticated principal, roles, and permissions |
| `POST` | `/api/auth/users` | `USER_MANAGE` | Provision a new user account (Admin workflow) |

## RBAC Administration (`/api/rbac`)

| Method | Endpoint | Permission | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/rbac/roles` | `ROLE_MANAGE` | List roles |
| `GET` | `/api/rbac/roles/:roleId` | `ROLE_MANAGE` | Get role details |
| `POST` | `/api/rbac/roles` | `ROLE_MANAGE` | Create custom role |
| `PATCH` | `/api/rbac/roles/:roleId` | `ROLE_MANAGE` | Update role |
| `PUT` | `/api/rbac/roles/:roleId/permissions` | `ROLE_MANAGE` | Replace permissions assigned to a role |
| `POST` | `/api/rbac/roles/:roleId/permissions` | `ROLE_MANAGE` | Assign permission(s) to a role |
| `GET` | `/api/rbac/permissions` | `ROLE_MANAGE` | List all permissions |
| `GET` | `/api/rbac/users/:userId/roles` | `ROLE_MANAGE` | List roles assigned to a user |
| `POST` | `/api/rbac/users/:userId/roles` | `ROLE_MANAGE` | Assign role to a user |
| `DELETE` | `/api/rbac/users/:userId/roles/:roleId` | `ROLE_MANAGE` | Remove role from a user |
| `GET` | `/api/rbac/audit-events` | `AUDIT_VIEW` | List RBAC change audit events |

## Database Adapters & Schema Discovery (`/api/database`, `/api/schema`)

| Method | Endpoint | Permission | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/database/health` | Authenticated + scoped | Safe database health summary (no credentials/hosts) |
| `GET` | `/api/database/adapters` | `DATASOURCE_MANAGE` | List allowlisted adapters |
| `GET` | `/api/database/adapters/:connectionId/health` | `DATASOURCE_MANAGE` | Adapter health & read-only privilege status |
| `GET` | `/api/database/adapters/:connectionId/schema` | `DATASOURCE_MANAGE` | Live normalized schema metadata |
| `GET` | `/api/database/adapters/:connectionId/tables/:tableName` | `DATASOURCE_MANAGE` | Table metadata |
| `POST` | `/api/schema/scan` | `SCHEMA_SCAN` | Trigger read-only schema scan for a datasource |
| `GET` | `/api/schema/latest` | `SCHEMA_SCAN` | Latest scan summary |
| `GET` | `/api/schema/tables` | `SCHEMA_SCAN` | Discovered tables |
| `GET` | `/api/schema/tables/:tableName/columns` | `SCHEMA_SCAN` | Discovered column metadata |
| `GET` | `/api/schema/relationships` | `SCHEMA_SCAN` | Discovered foreign key relationships |
| `GET` | `/api/schema/indexes` | `SCHEMA_SCAN` | Discovered indexes |

## PII Detection & Classification (`/api/pii-detection`, `/api/classification`)

| Method | Endpoint | Permission | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/pii-detection/scan` | `SCHEMA_SCAN` | Run multi-signal PII scan |
| `GET` | `/api/pii-detection/latest` | `SCHEMA_SCAN` | Latest PII detection run |
| `GET` | `/api/pii-detection/runs` | `SCHEMA_SCAN` | List PII scan runs |
| `GET` | `/api/pii-detection/runs/:runId` | `SCHEMA_SCAN` | PII scan run detail |
| `GET` | `/api/pii-detection/results` | `SCHEMA_SCAN` | Column PII detection evidence |
| `GET` | `/api/pii-detection/summary` | `SCHEMA_SCAN` | Aggregated detection summary |
| `POST` | `/api/classification/run` | `SCHEMA_SCAN` | Run classification & quarantine engine |
| `GET` | `/api/classification/latest` | `POLICY_VIEW` | Latest classification summary |
| `GET` | `/api/classification/results` | `POLICY_VIEW` | List column classifications |
| `GET` | `/api/classification/quarantined` | `POLICY_VIEW` | List quarantined columns |
| `GET` | `/api/classification/pending-review` | `POLICY_VIEW` | List columns awaiting review |
| `GET` | `/api/classification/:id` | `POLICY_VIEW` | Classification evidence detail |
| `POST` | `/api/classification/:id/review` | `CLASSIFICATION_REVIEW` | Approve or change classification |
| `GET` | `/api/classification/:id/history` | `AUDIT_VIEW` | Classification review history |

## Masking Policies, Execution & SQL Gateway (`/api/policies`, `/api/masking`, `/api/query`)

| Method | Endpoint | Permission | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/policies/strategies` | `POLICY_VIEW` | List masking strategies |
| `GET` | `/api/policies/strategies/:id` | `POLICY_VIEW` | Strategy detail |
| `POST` | `/api/policies/strategies` | `POLICY_MANAGE` | Create custom strategy |
| `PATCH` | `/api/policies/strategies/:id` | `POLICY_MANAGE` | Update custom strategy |
| `GET` | `/api/policies/audit-events` | `AUDIT_VIEW` | Policy change audit events |
| `POST` | `/api/policies/evaluate` | `POLICY_VIEW` | Evaluate / explain current policy decision |
| `GET` | `/api/policies` | `POLICY_VIEW` | List policies (connection-scoped) |
| `GET` | `/api/policies/:id` | `POLICY_VIEW` | Policy detail |
| `GET` | `/api/policies/:id/versions` | `POLICY_VIEW` | Immutable policy version history |
| `POST` | `/api/policies` | `POLICY_MANAGE` | Create masking policy |
| `PATCH` | `/api/policies/:id` | `POLICY_MANAGE` | Update masking policy |
| `POST` | `/api/policies/:id/activate` | `POLICY_MANAGE` | Activate policy |
| `POST` | `/api/policies/:id/deactivate` | `POLICY_MANAGE` | Deactivate policy |
| `POST` | `/api/masking/execute` | `QUERY_EXECUTE` | Apply dynamic masking to synthetic payload |
| `POST` | `/api/query/validate` | `QUERY_EXECUTE` | Rate-limited SQL AST dry-run validation |
| `POST` | `/api/query/execute` | `QUERY_EXECUTE` | Rate-limited read-only masked SQL execution |

## Access Requests & Audit (`/api/access-requests`, `/api/audit`)

| Method | Endpoint | Permission | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/access-requests` | Authenticated | Request time-bound temporary access for eligible `MASK` columns |
| `GET` | `/api/access-requests` | Authenticated | List authorized access requests |
| `GET` | `/api/access-requests/:id` | Authenticated | Access request detail |
| `POST` | `/api/access-requests/:id/approve` | `POLICY_MANAGE` | Approve request |
| `POST` | `/api/access-requests/:id/reject` | `POLICY_MANAGE` | Reject request |
| `POST` | `/api/access-requests/:id/revoke` | `POLICY_MANAGE` | Revoke active grant |
| `GET` | `/api/audit/events` | `AUDIT_VIEW` | List paginated audit events (filterable by `outcome`, `eventType`) |
| `GET` | `/api/audit/events/:id` | `AUDIT_VIEW` | Single audit record detail |
| `GET` | `/api/audit/verify` | `AUDIT_VERIFY` | Verify SHA-256 hash chain integrity |

## Privacy Intelligence: NER & SentinelAI (`/api/ner`, `/api/sentinel`)

| Method | Endpoint | Permission | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/ner/health` | `POLICY_VIEW` | Internal spaCy NER service health |
| `POST` | `/api/ner/redact` | `QUERY_EXECUTE` | Redact sensitive entities in plain text (max 10,000 chars); fails closed `503` |
| `GET` | `/api/sentinel/health` | `POLICY_VIEW` | Live Ollama runtime & model availability (`qwen3.5:4b`) |
| `POST` | `/api/sentinel/analyze` | `POLICY_VIEW` | Metadata-only privacy risk analysis (`{ connectionId, focusTable? }`) |
| `POST` | `/api/sentinel/redteam/generate` | `POLICY_MANAGE` | Generate synthetic SQL test scenarios |
| `POST` | `/api/sentinel/redteam/execute` | `POLICY_MANAGE` | Execute scenarios in disposable `:memory:` SQLite sandbox |
| `POST` | `/api/sentinel/defense/draft` | `POLICY_MANAGE` | Create non-mutating simulated defense draft (`PENDING_APPROVAL`) |
| `POST` | `/api/sentinel/validation-plan` | `POLICY_VIEW` | Generate structured validation plan |
| `GET` | `/api/sentinel/drafts` | `POLICY_VIEW` | List persisted defense drafts |
| `POST` | `/api/sentinel/drafts/:id/approve` | `POLICY_MANAGE` | Approve draft, apply via Policy Engine, run replay verification |
| `POST` | `/api/sentinel/drafts/:id/reject` | `POLICY_MANAGE` | Reject defense draft with reason |

---

## Standard Error Status Codes

- `400` / `422` — Invalid request payload or schema limit exceeded
- `401` — Missing, expired, or invalid JWT access token
- `403` — Authenticated user lacks required permission or query violated policy/inference guards
- `404` — Resource not found
- `409` — Conflict with quarantine lock, active `DENY`, or review state
- `502` — Local LLM returned malformed JSON or failed Zod schema validation (`SENTINEL_INVALID_LLM_OUTPUT`)
- `503` — Local NER or Ollama runtime unavailable, fail-closed (`NER_SERVICE_UNAVAILABLE`, `SENTINEL_LLM_UNAVAILABLE`)
- `504` — Synchronous local LLM inference exceeded timeout (`SENTINEL_LLM_TIMEOUT`)
