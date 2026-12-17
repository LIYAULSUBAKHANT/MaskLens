# MaskLens — Stage 16 Deployment & Production Hardening Report

## 1. Initial Production-Readiness Audit Findings

### High Risk
1. **Frontend `react-router-dom` Advisories (`npm audit`):** `react-router` `6.x` carries 2 advisories (`1` high, `1` moderate: ReDoS in `matchPath`/`matchRoutes`, backslash/tab open-redirect in `<Link>`/`useNavigate`, SSR `deserializeErrors`). MaskLens runs client-only SPA routing (no SSR); upgrading to `react-router-dom` v7 is a breaking major change tracked for a future dependency upgrade window.
2. **Permissive Production Env Defaults (`auth.config.ts`, `server.ts`):**
   - `server.ts` allowed fallback to `http://localhost:5173` if `FRONTEND_URL` was omitted, lacked multi-origin allowlisting (`ALLOWED_ORIGINS`), and lacked `TRUST_PROXY` configuration (causing `req.ip` rate limits behind reverse proxies to collapse to `127.0.0.1`).
   - `auth.config.ts` checked `JWT_SECRET.length >= 32` in `production` without rejecting known `.env.example` placeholder strings (`replace-with-...`).
3. **Plaintext Remote DB Credentials Risk (`database-adapter.registry.ts`):** No startup guard prevented enabling remote PostgreSQL/MySQL adapters in `production` with `SSL=false`.

### Medium Risk
1. **Unbounded Rate-Limiter Bucket Growth & Missing Query Rate Cap:** `createAuthRateLimiter()` in `auth.middleware.ts` never pruned expired IP buckets, and `/api/query/*` lacked rate limiting.
2. **Missing HTTP Server Timeouts & Shutdown Timer (`server.ts`):** `requestTimeout`, `headersTimeout`, `keepAliveTimeout`, and forced-exit timeout on hung keep-alive connections were unset.
3. **Unused Mock Context Seeding in Frontend (`AppStateContext.jsx`, `AppLayout.jsx`):** Mock arrays (`INITIAL_CONNECTIONS`, `INITIAL_CLASSIFICATIONS`, `INITIAL_USERS`, `INITIAL_QUERY_HISTORY`, `INITIAL_AUDIT_EVENTS`) were still imported and surfaced inside `Ctrl+K` `SearchCommandModal`.

### Low Risk
1. **`/favicon.ico` 404** in browser dev mode (cosmetic only).

### Already Implemented Controls
- Backend `npm audit`: `0` vulnerabilities.
- Argon2id password hashing + timing-safe unknown-user verification + login lockout.
- Rotating refresh tokens with SHA-256 hashing and reuse-family revocation.
- Live DB-backed RBAC (`requirePermission`, `requireRole`) on every protected endpoint.
- Read-only `better-sqlite3` (`readonly: true`) on `saffron_bank.db`, separate `masklens_metadata.db`, append-only `audit_events` triggers + SHA-256 chain.
- Frontend zero `localStorage`/`sessionStorage` token storage and zero direct DB imports.

---

## 2. Security Changes Implemented (`IMPLEMENTED` & `VERIFIED`)

1. **Startup Fail-Closed Environment Validation ([auth.config.ts](file:///D:/MaskLens/backend/src/config/auth.config.ts)):**
   - Added `getRuntimeSecurityConfig()` rejecting wildcard `*` CORS origins, invalid origin URLs, non-HTTPS non-loopback CORS origins in `production`, and weak/placeholder `JWT_SECRET` values in `production`.
   - Enforces `PG_SSL=true` / `MYSQL_SSL=true` for non-loopback database hosts in `production` (unless `ALLOW_PLAINTEXT_DB_INTERNAL=true`).
   - Validates `TRUST_PROXY` (`false`, `loopback`, or bounded hop count `0..10`) and non-empty `JWT_ISSUER` / `JWT_AUDIENCE`.
2. **HTTP & Middleware Hardening ([server.ts](file:///D:/MaskLens/backend/src/server.ts), [auth.middleware.ts](file:///D:/MaskLens/backend/src/middleware/auth.middleware.ts)):**
   - Disabled `x-powered-by`, applied `trust proxy`, tightened `helmet` (`CSP default-src 'none'; frame-ancestors 'none'`, `frameguard: deny`, `referrerPolicy: no-referrer`, production `hsts`).
   - Replaced single-origin CORS string with explicit `allowedOriginSet` callback returning HTTP `403` (`Origin not permitted by CORS policy`) for disallowed origins.
   - Bounded rate-limiter memory via expired-bucket pruning and added `createApiRateLimiter()` on `/api/query/*` (`180/min` default).
   - Configured HTTP timeouts (`requestTimeout: 30s`, `headersTimeout: 35s`, `keepAliveTimeout: 65s`) and a `10s` forced-exit timer inside graceful `SIGINT`/`SIGTERM` shutdown.
3. **Frontend Production Cleanup ([AppStateContext.jsx](file:///D:/MaskLens/Masklens-Frontend/src/context/AppStateContext.jsx), [AppLayout.jsx](file:///D:/MaskLens/Masklens-Frontend/src/layouts/AppLayout.jsx)):**
   - Removed unused mock banking initializers from `AppStateContext` and `SearchCommandModal`, reducing the Vite production bundle from `130` to `126` modules (`0` mock banking records in `Ctrl+K` search).
4. **Deployment Artifacts (`D:/MaskLens/deploy/`):**
   - [masklens.conf](file:///D:/MaskLens/deploy/nginx/masklens.conf): Production HTTPS TLS 1.2/1.3 reverse proxy + SPA static hosting.
   - [backend.Dockerfile](file:///D:/MaskLens/deploy/docker/backend.Dockerfile), [frontend.Dockerfile](file:///D:/MaskLens/deploy/docker/frontend.Dockerfile), [docker-compose.yml](file:///D:/MaskLens/deploy/docker/docker-compose.yml): Multi-stage non-root builds, `:ro` filesystem mount for `dataset/`, loopback port bindings, and `/api/health` healthcheck.

---

## 3. Required Production Environment Variables

| Variable | Required in Prod | Safe Example / Constraints |
|---|---|---|
| `NODE_ENV` | Yes | `production` |
| `PORT` | Yes | `5000` (internal bind behind Nginx) |
| `ALLOWED_ORIGINS` | Yes | Comma-separated HTTPS URL(s), no `*` |
| `TRUST_PROXY` | Behind proxy | `1` or `loopback` |
| `BANK_DB_PATH` | Yes | Path to read-only `saffron_bank.db` |
| `METADATA_DB_PATH` | Yes | Separate writable path for `masklens_metadata.db` |
| `JWT_SECRET` | Yes | Random >=64-char hex secret (no placeholders) |
| `JWT_ISSUER` / `JWT_AUDIENCE` | Yes | `masklens-auth` / `masklens-api` |
| `JWT_ACCESS_EXPIRES_IN` | Recommended | `15m` (`60s`–`3600s`) |
| `REFRESH_TOKEN_TTL_DAYS` | Recommended | `7` |
| `PG_*` / `MYSQL_*` | Only if enabled | Dedicated least-privilege `SELECT`-only DB user + `SSL=true` |
| `VITE_API_BASE_URL` | Frontend build | `/api` (behind same-origin Nginx reverse proxy) |
| `VITE_USE_MOCK_FALLBACK` | Frontend build | `false` |

---

## 4. Production Startup Architecture & Commands (Internal / Non-Public)

```text
Browser (HTTPS) ──▶ Nginx (:443 TLS 1.2/1.3, HSTS, CSP, /var/www/masklens/dist)
                        │
                        └── /api/* ──▶ Express Backend (127.0.0.1:5000, trust proxy=1)
                                           ├── dataset/saffron_bank.db (READ_ONLY / :ro)
                                           └── backend/data/masklens_metadata.db (READ_WRITE)
```

1. **Build Frontend Static Bundle:** `cd D:\MaskLens\Masklens-Frontend; npm ci; npm run build` -> serve `dist/` via Nginx.
2. **Build & Provision Backend:** `cd D:\MaskLens\backend; npm ci; npm run typecheck; npm run build`
3. **Provision First Admin (env-injected, no hardcoded credentials):** `npm run provision-admin`
4. **Start Backend Service:** `npm start` (`node dist/server.js`) behind Nginx (`deploy/nginx/masklens.conf`) or `docker compose -f deploy/docker/docker-compose.yml up -d` once bank TLS certs & env vars are configured.

---

## 5. Verification Status Summary
- **Frontend `npm run build`:** VERIFIED (`126` modules, `0` errors).
- **Backend `npm run typecheck` & `npm run build`:** VERIFIED (`exit 0`).
- **Production Config Fail-Closed Checks:** VERIFIED (weak secret rejected, wildcard CORS rejected, plaintext remote PG rejected, valid prod config accepted).
- **Live HTTP Security Headers & CORS:** VERIFIED (`x-powered-by: null`, `x-frame-options: DENY`, `x-content-type-options: nosniff`, `referrer-policy: no-referrer`, disallowed Origin rejected with HTTP `403`).
- **Backend Regression Suite (`npm test`):** `37 / 37` VERIFIED (`0` failures, `0` skipped — including live PostgreSQL 16 `#31` and live MySQL 8.0 `#22` containers via Docker Desktop).
- **Database & Artifact Integrity:** `saffron_bank.db` & ZIP SHA-256 unchanged; `masklens_metadata.db` `integrity_check = ok`, `foreign_key_check = []`, Audit Chain verified `VALID`.
