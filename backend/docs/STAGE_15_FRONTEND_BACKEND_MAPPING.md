# MaskLens Stage 15 — Frontend-to-Backend Integration Mapping

## 1. Environment & API Base Architecture
- **Frontend origin:** `http://localhost:5173` (React 18 + Vite 6 + React Router 6 + Axios 1.7.9)
- **Backend origin:** `http://localhost:5000` (Express + TypeScript + SQLite `better-sqlite3`, `helmet`, `cors({ origin: FRONTEND_URL, credentials: true })`)
- **Vite proxy & env configuration:**
  - `.env` / `.env.example` in `Masklens-Frontend`: `VITE_API_BASE_URL=/api`, `VITE_USE_MOCK_FALLBACK=false`
  - `vite.config.js`: proxies `/api` -> `http://localhost:5000` so dev browser traffic avoids origin mismatches between `localhost` and `127.0.0.1` while also supporting explicit `VITE_API_BASE_URL`.
- **Token handling:**
  - Access tokens (`accessToken`) and refresh tokens (`refreshToken`) are kept strictly in in-memory JS module state (`src/services/api.js`), never persisted in `localStorage` or logged.
  - Refresh-token rotation uses a single-flight mutex (`refreshPromise`) on `401` responses against `POST /api/auth/refresh`, with automatic retry once and clean session termination if refresh fails.

## 2. Backend RBAC to Frontend Persona & Route Mapping

### Backend Seeded Roles & Permissions (`D:/MaskLens/backend/src/config/metadata.ts`)
- `ADMIN`: All 10 permissions (`USER_MANAGE`, `ROLE_MANAGE`, `DATASOURCE_MANAGE`, `SCHEMA_SCAN`, `CLASSIFICATION_REVIEW`, `POLICY_VIEW`, `POLICY_MANAGE`, `QUERY_EXECUTE`, `AUDIT_VIEW`, `AUDIT_VERIFY`)
- `SECURITY_OFFICER`: `SCHEMA_SCAN`, `CLASSIFICATION_REVIEW`, `POLICY_VIEW`, `POLICY_MANAGE`, `AUDIT_VIEW`, `AUDIT_VERIFY`
- `ANALYST`: `POLICY_VIEW`, `QUERY_EXECUTE`
- `SUPPORT`: `POLICY_VIEW`, `QUERY_EXECUTE`
- `AUDITOR`: `POLICY_VIEW`, `AUDIT_VIEW`, `AUDIT_VERIFY`
- `DEVELOPER`: `SCHEMA_SCAN`, `POLICY_VIEW`, `QUERY_EXECUTE`
- Custom roles: resolved dynamically from `user.permissions[]` returned by `POST /api/auth/login` and `GET /api/auth/me`.

### Role-Based Portal Behavior (Permission-Driven, No Client Role Spoofing)
| Backend Role / Permission Profile | Frontend Persona Mapping | Exposed Workspace | Strict Restrictions |
|---|---|---|---|
| `ANALYST` (`QUERY_EXECUTE`, `POLICY_VIEW`) | `data_analyst` | `/overview`, `/datasets`, `/datasets/:id`, `/query`, `/explain`, `/access-requests`, `/notifications`, `/settings`, `/help` | Only persona with SQL Query Workspace (`/query`); cannot view raw PII or manage policies/users |
| `ADMIN` (`USER_MANAGE`, `ROLE_MANAGE`, `DATASOURCE_MANAGE`, ...) | `security_admin` | `/overview`, `/classification`, `/policies*`, `/connections*`, `/discovery`, `/database-health`, `/security-monitoring`, `/access-requests`, `/users*`, `/audit*`, `/explain`, `/navigation-matrix`, `/notifications`, `/settings`, `/help` | SQL Query Editor (`/query`) is NOT exposed automatically to `ADMIN` |
| `SECURITY_OFFICER` (`CLASSIFICATION_REVIEW`, `POLICY_MANAGE`, `SCHEMA_SCAN`, `AUDIT_VIEW`) | `security_admin` | `/overview`, `/classification`, `/policies*`, `/discovery`, `/security-monitoring`, `/access-requests`, `/audit*`, `/explain`, `/notifications`, `/settings`, `/help` | Cannot manage users/roles (`USER_MANAGE`/`ROLE_MANAGE`) or datasource adapters (`DATASOURCE_MANAGE`); no SQL Editor |
| `SUPPORT` (`POLICY_VIEW`, `QUERY_EXECUTE`) | `teller` / `cso` | `/overview`, `/customer-lookup`, `/customer-profiles`, `/complaints`, `/explain`, `/access-requests`, `/out-of-branch-blocked`, `/notifications`, `/settings`, `/help` | SQL Query Editor (`/query`) is NEVER exposed; customer lookup uses fixed backend-authorized parameterized workflows displaying masked values only |
| `AUDITOR` (`AUDIT_VIEW`, `AUDIT_VERIFY`, `POLICY_VIEW`) | `auditor` | `/overview`, `/audit`, `/audit/:id`, `/access-history`, `/compliance-reports`, `/security-monitoring`, `/notifications`, `/settings`, `/help` | Read-only audit & chain verification; no SQL Editor, no policy mutations |
| `DEVELOPER` (`SCHEMA_SCAN`, `POLICY_VIEW`, `QUERY_EXECUTE`) | `dba` | `/overview`, `/discovery`, `/database-health`, `/explain`, `/access-requests`, `/notifications`, `/settings`, `/help` | Schema & discovery visibility; DB connection list requires `DATASOURCE_MANAGE` if granted |
| Preserved legacy persona (`branch_manager`) | `branch_manager` | `/overview`, `/branch-reports`, `/staff-activity`, `/out-of-branch-blocked`, `/explain`, `/access-requests`, `/notifications`, `/settings`, `/help` | UI workflow preserved; unsupported branch-ops endpoints clearly marked as operational workflow views without fake backend bypass |

## 3. Complete Route-by-Route & Feature Integration Mapping

| Frontend Route(s) | Page Component | Backend API Endpoint(s) | Required Permission(s) | Integration Status |
|---|---|---|---|---|
| `/login` | `LoginPage.jsx` | `POST /api/auth/login` | Public | **Live Backend** |
| Logout action | `AppLayout.jsx` | `POST /api/auth/logout` | Authenticated | **Live Backend** |
| Session hydration | `AuthContext.jsx` | `GET /api/auth/me`, `POST /api/auth/refresh` | Authenticated | **Live Backend** |
| `/overview` | `OverviewPage.jsx` | Composed from permitted endpoints (`/database/health`, `/classification/latest`, `/policies`, `/access-requests`, `/audit/events`, `/audit/verify`) | Authenticated + per-card permissions | **Live Backend** (permission-scoped) |
| `/query` | `QueryWorkspacePage.jsx` | `POST /api/query/validate`, `POST /api/query/execute`, `GET /api/classification/results`, `GET /api/policies`, optional `GET /api/database/adapters` | `QUERY_EXECUTE` (`ANALYST` only in UI) | **Live Backend** |
| `/datasets`, `/datasets/:id` | `AnalystDatasetsPage.jsx` | `GET /api/classification/results`, `GET /api/policies` | `POLICY_VIEW` | **Live Backend** |
| `/explain` | `ExplainMaskPage.jsx` | `POST /api/policies/evaluate`, `GET /api/classification/results` | `POLICY_VIEW` | **Live Backend** (live principal evaluation) |
| `/connections`, `/connections/:id` | `ConnectionsPage.jsx`, `ConnectionDetailPage.jsx` | `GET /api/database/adapters`, `GET /api/database/adapters/health`, `GET /api/database/adapters/:id/health`, `GET /api/database/adapters/:id/capabilities`, `GET /api/database/health` | `DATASOURCE_MANAGE` (health/summary `/database/health` public) | **Live Backend** |
| `/connections/new`, `/connections/:id/edit` | `ConnectionWizardPage.jsx` | Server-allowlisted adapter info (`GET /api/database/adapters`) | `DATASOURCE_MANAGE` | **Read-only Guidance Preserved** (backend forbids client-supplied DB credentials) |
| `/database-health` | `DatabaseHealthPage.jsx` | `GET /api/database/health`, `GET /api/database/adapters/health`, `GET /api/database/adapters/:id/capabilities` | `DATASOURCE_MANAGE` / authenticated | **Live Backend** |
| `/discovery` | `DiscoveryPage.jsx` | `POST /api/schema/scan`, `GET /api/schema/latest`, `GET /api/schema/tables`, `GET /api/schema/tables/:tableName/columns`, `GET /api/schema/relationships`, `GET /api/schema/indexes`, `POST /api/pii-detection/scan`, `GET /api/pii-detection/latest`, `/summary`, `/results`, `/runs` | `SCHEMA_SCAN` | **Live Backend** |
| `/classification` | `ClassificationPage.jsx` | `POST /api/classification/run`, `GET /api/classification/latest`, `GET /api/classification/results`, `GET /api/classification/pending-review`, `GET /api/classification/quarantined`, `GET /api/classification/:id`, `POST /api/classification/:id/review`, `GET /api/classification/:id/history` | `POLICY_VIEW`, `SCHEMA_SCAN` (run), `CLASSIFICATION_REVIEW` (approve/reject/change), `AUDIT_VIEW` (history) | **Live Backend** |
| `/policies`, `/policies/new`, `/policies/:id` | `PoliciesPage.jsx` | `GET /api/policies`, `GET /api/policies/strategies`, `GET /api/policies/:id`, `GET /api/policies/:id/versions`, `POST /api/policies`, `PATCH /api/policies/:id`, `POST /api/policies/:id/activate`, `POST /api/policies/:id/deactivate`, `POST /api/policies/strategies` | `POLICY_VIEW`, `POLICY_MANAGE`, optional `ROLE_MANAGE` | **Live Backend** |
| `/access-requests` | `AccessRequestsPage.jsx` | `GET /api/access-requests`, `GET /api/access-requests/:id`, `POST /api/access-requests`, `POST /api/access-requests/:id/approve`, `POST /api/access-requests/:id/reject`, `POST /api/access-requests/:id/revoke` | Authenticated (create/view own), `POLICY_MANAGE` (approve/reject/revoke) | **Live Backend** |
| `/audit`, `/audit/:id` | `AuditPage.jsx` | `GET /api/audit/events`, `GET /api/audit/events/:id`, `GET /api/audit/verify`, `GET /api/policies/audit-events`, `GET /api/rbac/audit-events` | `AUDIT_VIEW` | **Live Backend** |
| `/access-history` | `AuditorPages.jsx` (`AccessHistoryPage`) | `GET /api/audit/events` | `AUDIT_VIEW` | **Live Backend** |
| `/security-monitoring` | `SecurityMonitoringPage.jsx` | `GET /api/audit/events` (filtered `REJECTED`/`FAILURE`/`INFERENCE_PROTECTION`), `GET /api/access-requests`, `GET /api/audit/verify` | `AUDIT_VIEW` | **Live Backend** |
| `/users`, `/users/new`, `/users/:id` | `UsersPage.jsx` | `POST /api/auth/users` (`USER_MANAGE`), `GET/POST/PATCH /api/rbac/roles`, `PUT/POST /api/rbac/roles/:roleId/permissions`, `GET /api/rbac/permissions`, `GET/POST/DELETE /api/rbac/users/:userId/roles` | `USER_MANAGE` / `ROLE_MANAGE` | **Live Backend** (Note: backend has no `GET /users` directory list endpoint; supports user ID lookup + provisioning + full Role/Permission matrix) |
| `/customer-lookup`, `/customer-profiles` | `TellerLookupPage.jsx`, `CsoPages.jsx` | Parameterized fixed lookup via `POST /api/query/execute` (`saffron_bank` `customers` allowed/masked columns) when authorized, with clean status feedback | `QUERY_EXECUTE` (`SUPPORT`) | **Live Backend** (masked query lookup; SQL never editable/exposed) |
| `/complaints`, `/branch-reports`, `/staff-activity`, `/out-of-branch-blocked`, `/compliance-reports`, `/notifications`, `/settings`, `/help`, `/navigation-matrix` | Preserved pages | Live audit/preferences where available; otherwise preserved UI-only workflows clearly labeled without fake security claims | Role/Permission guarded | **Preserved UI / Partial Live** |

## 4. Honest Gaps & Unimplemented Backend Features
1. **User Directory Listing:** Backend provides `POST /api/auth/users` and `GET /api/rbac/users/:userId/roles`, but no `GET /api/auth/users` list endpoint; `/users` provides direct lookup by User ID + provisioning + full RBAC Role/Permission CRUD.
2. **Client-Side Database Credential Provisioning:** Intentionally blocked by Stage 14/15 security rules; connections are read-only and environment-allowlisted server-side.
3. **Banking Branch Operations / Ticketing (`complaints`, `branch-reports`, `staff-activity`, `compliance-reports` PDF export):** Preserved from original React UI because backend is a PII Protection & Masking Gateway rather than a ticketing/HRM backend.
4. **Settings Persistence:** Backend has no `/api/settings` endpoint; profile displays live `/api/auth/me` identity & roles while UI preferences stay local/informational.
