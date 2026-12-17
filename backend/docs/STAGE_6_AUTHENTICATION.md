# MaskLens — Stage 6 Authentication Engine

## 1. Authentication Architecture

Stage 6 answers **who the user is** before Stage 7 implements the full Role-Based Access Control (RBAC) permission matrix. Authentication records are isolated in `backend/data/masklens_metadata.db`, while the banking SQLite database (`dataset/saffron_bank.db`) remains strictly `READ_ONLY`.

```text
Client Request
   │
   ├─► Public Auth Endpoints (rate-limited: /login, /refresh)
   │      ├── POST /api/auth/login   ──► Lockout check ─► Argon2id verify ─► Issue JWT (15m) + CSPRNG Refresh Token (SHA-256 stored)
   │      ├── POST /api/auth/refresh ──► SHA-256 lookup ─► Reuse detection (revokes family) ─► Rotate refresh token + new JWT
   │      └── POST /api/auth/logout  ──► SHA-256 lookup ─► Revoke token family
   │
   └─► Protected Endpoints (Bearer JWT in Authorization header)
          │
          ▼
     authenticateToken middleware
       ├── Verify HS256 signature, issuer, audience, expiration
       ├── Reload user from auth_users & verify account_status === 'ACTIVE'
       └── Attach trusted req.authUser (AuthenticatedPrincipal)
             │
             ├──► GET /api/auth/me
             │
             └──► requireAdminIdentity (Temporary Stage 6 gate -> Stage 7 RBAC)
                    ├──► POST /api/auth/users (Admin user provisioning)
                    └──► POST /api/classification/:id/review (Stage 5 Admin Review; actor = req.authUser.username)
```

---

## 2. Database Schema (`masklens_metadata.db`)

Stage 6 adds three idempotent tables in `src/config/metadata.ts` while preserving all Stage 1–5 tables:

### `auth_users`
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` |
| `username` | `TEXT` | `NOT NULL UNIQUE COLLATE NOCASE` |
| `email` | `TEXT` | `NOT NULL UNIQUE COLLATE NOCASE` |
| `password_hash` | `TEXT` | `NOT NULL` (Argon2id hash only; never returned by APIs) |
| `account_status` | `TEXT` | `NOT NULL DEFAULT 'ACTIVE'` (`ACTIVE`, `DISABLED`, `LOCKED`) |
| `is_admin` | `INTEGER` | `NOT NULL DEFAULT 0` (temporary Stage 6 flag until Stage 7 RBAC) |
| `created_at` | `TEXT` | `NOT NULL DEFAULT (datetime('now'))` |
| `updated_at` | `TEXT` | `NOT NULL DEFAULT (datetime('now'))` |
| `last_login_at` | `TEXT` | Nullable ISO timestamp |

### `auth_refresh_tokens`
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` |
| `user_id` | `INTEGER` | `NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE` |
| `token_family_id` | `TEXT` | `NOT NULL` (UUID identifying a login session family) |
| `token_hash` | `TEXT` | `NOT NULL UNIQUE` (SHA-256 hex digest of raw refresh token) |
| `expires_at` | `TEXT` | `NOT NULL` (ISO timestamp) |
| `revoked_at` | `TEXT` | Nullable ISO timestamp |
| `created_at` | `TEXT` | `NOT NULL DEFAULT (datetime('now'))` |
| `replaced_by_token_id` | `INTEGER` | Nullable self-FK `REFERENCES auth_refresh_tokens(id) ON DELETE SET NULL` |

### `auth_login_attempts`
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` |
| `normalized_username` | `TEXT` | `NOT NULL` (lowercased username/email identifier) |
| `attempted_at` | `TEXT` | `NOT NULL` |
| `success` | `INTEGER` | `NOT NULL CHECK (success IN (0, 1))` |
| `failure_reason_code` | `TEXT` | Nullable (`INVALID_CREDENTIALS`, `ACCOUNT_INACTIVE`, `TEMPORARILY_LOCKED`) |

Indexes:
- `idx_auth_users_username` on `auth_users (username COLLATE NOCASE)`
- `idx_auth_users_email` on `auth_users (email COLLATE NOCASE)`
- `idx_auth_refresh_user` on `auth_refresh_tokens (user_id, revoked_at)`
- `idx_auth_refresh_family` on `auth_refresh_tokens (token_family_id)`
- `idx_auth_attempts_user_time` on `auth_login_attempts (normalized_username, attempted_at)`

---

## 3. API Documentation

All authentication routes are mounted under `/api/auth` with an Express JSON body limit of `100kb`.

### `POST /api/auth/login`
- **Access:** Public (rate-limited + temporary lockout)
- **Request Body:** `{ "identifier": "<username or email>", "password": "..." }` (also accepts `username` or `email` field aliases)
- **Success (`200 OK`):** Returns `accessToken`, `refreshToken`, `tokenType: "Bearer"`, `expiresInSeconds`, and sanitized `user` (`SafeAuthUser`, excluding `password_hash`).
- **Errors:**
  - `400`: Missing identifier or password
  - `401`: Generic `"Invalid username or password."` for bad password, unknown user, or inactive account
  - `429`: Rate limit exceeded or temporary lockout threshold triggered

### `POST /api/auth/refresh`
- **Access:** Public (rate-limited)
- **Request Body:** `{ "refreshToken": "..." }`
- **Success (`200 OK`):** Rotates refresh token atomically inside a SQLite transaction, marks prior token `revoked_at` + `replaced_by_token_id`, and returns new `accessToken`, `refreshToken`, and `user`.
- **Errors:**
  - `400`: Missing `refreshToken`
  - `401`: Unknown token, expired token, revoked/reused token (revokes entire token family), or inactive account

### `POST /api/auth/logout`
- **Access:** Public (token-based revocation)
- **Request Body:** `{ "refreshToken": "..." }`
- **Success (`200 OK`):** Revokes the session's `token_family_id` (`revoked_at` set).
- **Errors:** `400` if `refreshToken` is empty.

### `GET /api/auth/me`
- **Access:** Authenticated (`authenticateToken`)
- **Headers:** `Authorization: Bearer <accessToken>`
- **Success (`200 OK`):** Returns current `SafeAuthUser` profile loaded from `auth_users`.
- **Errors:** `401` on missing, malformed, expired, invalid-signature, wrong-issuer/audience, or inactive-user tokens.

### `POST /api/auth/users`
- **Access:** Authenticated Admin (`authenticateToken` + `requireAdminIdentity`)
- **Request Body:** `{ "username": "...", "email": "...", "password": "...", "isAdmin": boolean, "accountStatus": "ACTIVE" | "DISABLED" | "LOCKED" }`
- **Success (`201 Created`):** Returns newly created `SafeAuthUser`.
- **Errors:** `400` validation error, `401` unauthenticated, `403` non-admin, `409` duplicate username or email.

### Secured Stage 5 Endpoint: `POST /api/classification/:id/review`
- **Access:** `authenticateToken` + `requireAdminIdentity`
- Derives audit `actor` solely from `req.authUser.username` and ignores client-supplied `actor` values.

---

## 4. Environment Variables

Defined in `.env` and documented in `.env.example`:

| Variable | Purpose | Default / Constraint |
|---|---|---|
| `JWT_SECRET` | HS256 signing key | Minimum 32 chars required in `production` (startup fails if missing in production; ephemeral key in non-prod if unset) |
| `JWT_ISSUER` | Expected JWT `iss` claim | `masklens-auth` |
| `JWT_AUDIENCE` | Expected JWT `aud` claim | `masklens-api` |
| `JWT_ACCESS_EXPIRES_IN` | Short access token TTL | `15m` (enforced range `60s`–`3600s`) |
| `REFRESH_TOKEN_TTL_DAYS` | Refresh token lifetime in days | `7` |
| `AUTH_LOCKOUT_THRESHOLD` | Failed attempts before temporary lockout | `5` |
| `AUTH_LOCKOUT_WINDOW_MINUTES` | Window for counting recent failed attempts | `15` |
| `AUTH_LOCKOUT_DURATION_MINUTES` | Temporary lockout duration | `15` |
| `AUTH_RATE_LIMIT_WINDOW_MS` | Per-IP rate-limit window on `/login` & `/refresh` | `60000` |
| `AUTH_RATE_LIMIT_MAX` | Max requests per IP per window | `20` |

Optional one-time bootstrap variables (not stored in `.env.example` as defaults; never overwrite existing admins):
- `BOOTSTRAP_ADMIN_USERNAME`
- `BOOTSTRAP_ADMIN_EMAIL`
- `BOOTSTRAP_ADMIN_PASSWORD`

---

## 5. First-Admin Provisioning Procedure

No public admin registration route and no hardcoded passwords exist. Provision the first admin using either method:

1. **One-time CLI script (`npm run provision-admin`):**
   ```powershell
   cd D:\MaskLens\backend
   $env:MASKLENS_ADMIN_USERNAME="sec_admin"
   $env:MASKLENS_ADMIN_EMAIL="sec_admin@saffronbank.local"
   $env:MASKLENS_ADMIN_PASSWORD="<strong-unique-password>"
   npm run provision-admin
   ```
2. **Startup Environment Bootstrap (`bootstrapInitialAdminFromEnv`):**
   If `BOOTSTRAP_ADMIN_USERNAME`, `BOOTSTRAP_ADMIN_EMAIL`, and `BOOTSTRAP_ADMIN_PASSWORD` are set at server startup **and** zero `is_admin = 1` users currently exist, MaskLens creates the initial active admin once. Existing admin accounts are never overwritten on subsequent restarts.

Once logged in, an admin can provision additional accounts via `POST /api/auth/users`.

---

## 6. Login and Refresh Flow

1. Client submits credentials to `POST /api/auth/login`.
2. `loginUser` checks `auth_login_attempts` for the normalized identifier; if failed attempts within `AUTH_LOCKOUT_WINDOW_MINUTES` meet `AUTH_LOCKOUT_THRESHOLD` and lockout has not expired, it records `TEMPORARILY_LOCKED` and throws `429`.
3. For unknown or inactive accounts, a dummy Argon2id verification executes to keep timing close to valid users, and a generic `401 Invalid username or password.` is returned.
4. On valid verification, `loginUser` records `success = 1`, updates `last_login_at`, signs a 15-minute JWT access token (`sub`, `username`, `jti`, `iss`, `aud`), generates a 48-byte CSPRNG refresh token (`base64url`), and persists only its SHA-256 digest with a new `token_family_id`.
5. On `POST /api/auth/refresh`, if the presented token's SHA-256 digest matches a record with `revoked_at !== null`, reuse is assumed and the entire `token_family_id` is revoked (`401`). Otherwise, a SQLite transaction issues a replacement refresh token and marks the previous row revoked (`replaced_by_token_id`).

---

## 7. Logout and Revocation Flow

1. Client submits `{ "refreshToken": "..." }` to `POST /api/auth/logout`.
2. `logoutUser` hashes the presented token with SHA-256 and revokes its entire `token_family_id` in `auth_refresh_tokens`.
3. Any subsequent attempt to refresh using that token (or prior rotated tokens in that family) fails with `401`.

---

## 8. Authentication Middleware Usage

Implemented in `src/middleware/auth.middleware.ts`:
- `authenticateToken`: Extracts `Bearer <token>`, verifies JWT signature/issuer/audience/expiration via `verifyAccessToken`, checks `findAuthUserById(userId)` for `account_status === 'ACTIVE'`, and populates `req.authUser` (`AuthenticatedPrincipal`). Rejects failures with `401`.
- `requireAdminIdentity`: Checks `req.authUser` (`401` if absent) and verifies `req.authUser.isAdmin === true && req.authUser.accountStatus === 'ACTIVE'` (`403` otherwise).
- `createAuthRateLimiter`: Fixed-window per-IP request cap protecting `/api/auth/login` and `/api/auth/refresh` (`429`).

---

## 9. Stage 5 Admin Integration

Stage 5's temporary `PendingStage6AdminAuthorizer` (which accepted unauthenticated client-supplied `actor` strings) was replaced in `src/modules/classification/classification-authorizer.ts` by `AuthenticatedAdminAuthorizer`:
- `POST /api/classification/:id/review` in `src/modules/classification/classification.routes.ts` runs `authenticateToken, requireAdminIdentity, reviewClassificationHandler`.
- `classification.service.ts` validates `input.principal` via `AuthenticatedAdminAuthorizer` and records `input.principal.username` as `reviewed_by` and audit `classification_history.actor`.
- Client-supplied `body.actor` values are ignored so impersonation is blocked.

---

## 10. Security Controls & Token Delivery Trade-offs

- **Password hashing:** Argon2id (`memoryCost: 65536`, `timeCost: 3`, `parallelism: 1`) with automatic per-password salt; minimum 10 chars and support for 14+ char multi-word passphrases.
- **No plaintext persistence:** `auth_users.password_hash` stores Argon2id hashes; `auth_refresh_tokens.token_hash` stores SHA-256 hashes; logs never print credentials or tokens.
- **Delivery trade-off:** Access and refresh tokens are returned as JSON for Bearer authorization. This avoids CSRF complexity on stateless API clients, while requiring future frontend/client layers to avoid persistent untrusted storage (keep access tokens in memory; use `HttpOnly; SameSite` cookies if web browser refresh persistence is added in a later frontend integration stage).

---

## 11. Test Results

Verified via `npm test` (`tsx --test tests/*.test.ts`) against live Express server + `masklens_metadata.db`:
- **Total tests:** `12`
- **Passed:** `12` (`0` failed, `0` skipped)
  - Stage 6 Password Security, JWT Claims/Refresh Hash unit checks, and full Stage 6 API Integration suite (`3` tests)
  - Stage 5 Rule Engine, Authorizer/Uniqueness, Schema Drift, and Stage 5 API + Stage 6 Admin Gate Integration (`4` tests)
  - Stage 4 Validators, Candidate Selector, Confidence Scoring, Sampling Engine, and Stage 1–4 API Integration (`5` tests)
- **TypeScript (`npm run typecheck`):** Passed (`0` errors)
- **Production Build (`npm run build`):** Passed (`0` errors)

---

## 12. Known Limitations

1. **In-memory rate limiting:** `createAuthRateLimiter` uses an in-process `Map`, which resets on server restart and does not coordinate across multiple instances.
2. **Short-lived JWT window before DB revocation takes effect on `/me`:** While `authenticateToken` checks `account_status` in `auth_users` on every request, individual `jti` revocations on logout do not use a JWT deny-list because access tokens expire in 15 minutes and refresh revocation blocks renewal.
3. **Coarse `is_admin` authorization:** Non-admin vs admin is a temporary binary boundary until Stage 7 replaces `requireAdminIdentity` with granular 7-role RBAC checks.

---

## 13. Stage 7 Integration Requirements

Stage 7 (RBAC & Role Permissions) should:
1. Introduce `roles`, `permissions`, `role_permissions`, and `user_roles` tables referencing `auth_users(id)`.
2. Preserve `authenticateToken` unchanged for identity (`req.authUser`) and attach/resolve the user's banking roles (`Teller`, `Customer Service Officer`, `Branch Manager`, `Data Analyst`, `Auditor / Compliance Officer`, `DBA / IT Administrator`, `Security Administrator`).
3. Replace `requireAdminIdentity` and `AuthenticatedAdminAuthorizer` with policy-aware permission middleware (e.g., `requirePermission('classification:review')`) without altering `auth_users` password/token flows.
