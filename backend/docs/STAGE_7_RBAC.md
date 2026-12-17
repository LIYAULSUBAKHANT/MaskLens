# MaskLens — Stage 7 Role-Based Access Control (RBAC)

## 1. Overview & Architecture

Stage 7 introduces a centralized, deny-by-default Role-Based Access Control (RBAC) engine integrated directly with Stage 6 `authenticateToken` and Stage 5 classification review governance. Authorization decisions read roles and permissions exclusively from `backend/data/masklens_metadata.db` and never trust client-supplied roles, permissions, or actor headers.

```text
Bearer JWT ──► authenticateToken (Stage 6)
                 ├── Verifies signature, issuer, audience, expiry & ACTIVE status
                 └── Loads DB roles & permissions via evaluateUserRoles()
                       │
                       ▼
                 requirePermission(...) / requireRole(...) (Stage 7)
                   ├── Calls centralized RBAC Permission Engine
                   ├── Denies by default on missing/inactive account (401)
                   ├── Denies by default on missing role/permission (403)
                   └── Allows authorized controller execution
```

---

## 2. Database Schema Changes (`masklens_metadata.db`)

Added idempotently in `src/config/metadata.ts`:

- **`rbac_roles`** (`id`, `name UNIQUE COLLATE NOCASE`, `description`, `is_system`, `created_at`, `updated_at`)
- **`rbac_permissions`** (`id`, `code UNIQUE COLLATE NOCASE`, `description`, `category`, `created_at`)
- **`rbac_user_roles`** (`user_id`, `role_id`, `assigned_by`, `assigned_at`, composite `PRIMARY KEY (user_id, role_id)`) — supports multiple roles per user
- **`rbac_role_permissions`** (`role_id`, `permission_id`, `assigned_by`, `assigned_at`, composite `PRIMARY KEY (role_id, permission_id)`) — supports multiple permissions per role
- **`rbac_audit_events`** (`id`, `event_type`, `actor_user_id`, `actor_username`, `target_type`, `target_id`, `target_name`, `details`, `created_at`) — records all role/permission mutations

---

## 3. Default Roles & Permissions Matrix

### Default Seeded Roles (6 System Roles)

| Role | Default Assigned Permissions |
|---|---|
| `ADMIN` | `USER_MANAGE`, `ROLE_MANAGE`, `DATASOURCE_MANAGE`, `SCHEMA_SCAN`, `CLASSIFICATION_REVIEW`, `POLICY_VIEW`, `POLICY_MANAGE`, `QUERY_EXECUTE`, `AUDIT_VIEW`, `AUDIT_VERIFY` |
| `SECURITY_OFFICER` | `SCHEMA_SCAN`, `CLASSIFICATION_REVIEW`, `POLICY_VIEW`, `POLICY_MANAGE`, `AUDIT_VIEW`, `AUDIT_VERIFY` |
| `SUPPORT` | `POLICY_VIEW`, `QUERY_EXECUTE` |
| `ANALYST` | `POLICY_VIEW`, `QUERY_EXECUTE` |
| `AUDITOR` | `POLICY_VIEW`, `AUDIT_VIEW`, `AUDIT_VERIFY` |
| `DEVELOPER` | `SCHEMA_SCAN`, `POLICY_VIEW`, `QUERY_EXECUTE` |

Custom roles (`is_system = 0`) can be created dynamically and bound to any subset of the 10 permissions.

---

## 4. Middleware & Permission Engine

- **Centralized Engine (`src/modules/rbac/rbac-permission.engine.ts`):**
  - `evaluateUserPermissions(userId, requiredPermissions, mode = 'ALL')`
  - `evaluateUserRoles(userId, requiredRoles, mode = 'ANY')`
- **Express Middleware (`src/middleware/auth.middleware.ts`):**
  - `requirePermission(required, options?)`
  - `requireRole(required, options?)`
  - `requireAdminIdentity` now delegates directly to `requireRole('ADMIN')`.
- **Stage 5 & Stage 6 Integrations:**
  - `POST /api/auth/users` requires `authenticateToken` + `requirePermission('USER_MANAGE')`, and additionally enforces `ROLE_MANAGE` when assigning elevated `roles` / `isAdmin: true`.
  - `POST /api/classification/:id/review` requires `authenticateToken` + `requirePermission('CLASSIFICATION_REVIEW')` (allowing `SECURITY_OFFICER` and `ADMIN`, rejecting `AUDITOR`/`ANALYST` with `403`).

---

## 5. Administrative RBAC API Endpoints (`/api/rbac`)

| Method | Endpoint | Required Permission | Purpose |
|---|---|---|---|
| `GET` | `/api/rbac/roles` | `ROLE_MANAGE` | List all system & custom roles with permissions |
| `GET` | `/api/rbac/roles/:roleId` | `ROLE_MANAGE` | Inspect a role and its permissions |
| `POST` | `/api/rbac/roles` | `ROLE_MANAGE` | Create a custom role (`201`) |
| `PATCH` | `/api/rbac/roles/:roleId` | `ROLE_MANAGE` | Update role description (or rename custom roles) |
| `PUT` | `/api/rbac/roles/:roleId/permissions` | `ROLE_MANAGE` | Replace permissions assigned to a role |
| `POST` | `/api/rbac/roles/:roleId/permissions` | `ROLE_MANAGE` | Add permissions to a role |
| `GET` | `/api/rbac/permissions` | `ROLE_MANAGE` | List all RBAC permission codes |
| `GET` | `/api/rbac/users/:userId/roles` | `ROLE_MANAGE` | View assigned roles and effective permissions for a user |
| `POST` | `/api/rbac/users/:userId/roles` | `ROLE_MANAGE` | Assign a role (`roleId` or `roleName`) to a user |
| `DELETE` | `/api/rbac/users/:userId/roles/:roleId` | `ROLE_MANAGE` | Remove a role from a user (enforces last-admin guard) |
| `GET` | `/api/rbac/audit-events` | `AUDIT_VIEW` | List RBAC role/permission change audit events |

---

## 6. Security Controls

- **Deny by default:** Empty requirements, unauthenticated requests (`401`), inactive users (`401`), and unauthorized users (`403`) are always rejected.
- **Zero client trust:** Roles and permissions are fetched fresh from `masklens_metadata.db`; forged headers (`x-roles`) or body flags are ignored.
- **Privilege escalation prevention:** Only callers holding `ROLE_MANAGE` can create/modify roles, assign permissions, or assign `ADMIN`/custom roles during user provisioning. System `ADMIN` role cannot lose `USER_MANAGE` or `ROLE_MANAGE`, and system role names cannot be renamed.
- **Last-admin protection:** Removing the `ADMIN` role from the last active administrator fails with `409 Conflict`.
- **Auditability:** All role creation, updates, permission bindings, and user role assignments/removals are recorded transactionally in `rbac_audit_events`.

---

## 7. Verification Summary

- **`npm test` (`tsx --test --test-concurrency=1 tests/*.test.ts`):** `14` tests, `14` passed, `0` failed, `0` skipped (covering Stage 7 RBAC unit & API tests + Stage 4/5/6 suites).
- **`npm run typecheck`:** Passed (`0` errors).
- **`npm run build`:** Passed (`0` errors).
- **Metadata DB integrity:** `PRAGMA integrity_check` = `ok`; `PRAGMA foreign_key_check` = `[]`.
- **Original Bank DB SHA-256 (`saffron_bank.db`):** `8E7434D09B2CAFB974499FA64121AD1BD6B6EE5000D587A6EA8CF488AFA68DCE` (exact match before & after).
