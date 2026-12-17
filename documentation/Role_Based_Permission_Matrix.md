# MaskLens — Role-Based Permission Matrix

> **Important Distinction (UI Visibility vs. Backend Authorization):**
> All permissions marked below reflect **actual frontend UI & `ProtectedRoute` enforcement** observed in `src/permissions/rbac.js` (`ROUTE_PERMISSIONS`, `ACTION_CAPABILITIES`), `src/routes/AppRoutes.jsx`, and the page components. **Zero backend authorization exists yet**—every route and API endpoint must be re-enforced server-side with JWT + role + branch scope checks when the backend is built.

## Legend
- **View**: Can open screen / read records (always masked per policy; **no role can view raw PII**).
- **Create**: Can create new entities in UI state.
- **Update**: Can edit/update entities in UI state.
- **Delete**: Can remove/delete/deactivate entities in UI state.
- **Approve**: Can approve workflows (classifications / access requests).
- **Reject**: Can reject/deny/revoke workflows.
- **Execute**: Can run operational actions (SQL queries, scans, tests, integrity checks).
- **Restricted**: Blocked by `ProtectedRoute` (`AccessDeniedView`) and hidden from sidebar navigation.

---

## 1. Module / Page Permission Matrix

| Module / Page | Teller | Customer Service | Branch Manager | Data Analyst | Auditor | DBA | Security Admin |
|---|---|---|---|---|---|---|---|
| **Login / 2FA (`/login`)** | View, Execute | View, Execute | View, Execute | View, Execute | View, Execute | View, Execute | View, Execute |
| **Overview Dashboard (`/overview`)** | View | View | View | View | View | View | View, Approve, Reject |
| **Customer Lookup (`/customer-lookup`)** | View, Create *(access req)* | Restricted | Restricted | Restricted | Restricted | Restricted | Restricted |
| **Customer Profiles (`/customer-profiles`)** | Restricted | View | Restricted | Restricted | Restricted | Restricted | Restricted |
| **Complaints (`/complaints`)** | Restricted | View, Create, Update | Restricted | Restricted | Restricted | Restricted | Restricted |
| **Branch Reports (`/branch-reports`)** | Restricted | Restricted | View | Restricted | Restricted | Restricted | Restricted |
| **Staff Activity (`/staff-activity`)** | Restricted | Restricted | View | Restricted | Restricted | Restricted | Restricted |
| **Out-of-Branch Blocked (`/out-of-branch-blocked`)** | View *(guard)* | View *(guard)* | View *(guard)* | Restricted | Restricted | Restricted | Restricted |
| **Approved Datasets (`/datasets`, `/datasets/:id`)** | Restricted | Restricted | Restricted | View | Restricted | Restricted | Restricted |
| **Query Workspace (`/query`)** | Restricted | Restricted | Restricted | View, Create *(saved query, access req)*, Execute *(SELECT)* | Restricted | Restricted | Restricted |
| **Explain My Mask (`/explain`)** | View | View | View | View | Restricted | Restricted | View |
| **Audit & Verification (`/audit`, `/audit/:id`)** | Restricted | Restricted | Restricted | Restricted | View, Execute *(verify)* | Restricted | View, Execute *(verify)* |
| **Access History (`/access-history`)** | Restricted | Restricted | Restricted | Restricted | View | Restricted | Restricted |
| **Compliance Reports (`/compliance-reports`)** | Restricted | Restricted | Restricted | Restricted | View, Create *(mock report)* | Restricted | Restricted |
| **Database Connections (`/connections*`)** | Restricted | Restricted | Restricted | Restricted | Restricted | View, Create, Update, Delete *(remove/restore)*, Execute *(test/scan)* | Restricted |
| **Data Discovery (`/discovery`)** | Restricted | Restricted | Restricted | Restricted | Restricted | View *(metadata only)*, Execute *(scan)* | Restricted |
| **Database Health (`/database-health`)** | Restricted | Restricted | Restricted | Restricted | Restricted | View, Execute *(health toast)* | Restricted |
| **Classification Review (`/classification`)** | Restricted | Restricted | Restricted | Restricted | Restricted | Restricted | View, Update, Approve, Reject |
| **Masking Policies (`/policies*`)** | Restricted | Restricted | Restricted | Restricted | Restricted | Restricted | View, Create, Update, Delete |
| **Security Monitoring (`/security-monitoring`)** | Restricted | Restricted | Restricted | Restricted | Restricted | Restricted | View |
| **Access Requests (`/access-requests`)** | Restricted | Restricted | Restricted | Restricted | Restricted | Restricted | View, Approve, Reject *(Deny)* |
| **User Management (`/users*`)** | Restricted | Restricted | Restricted | Restricted | Restricted | Restricted | View, Create, Update, Delete *(deactivate)* |
| **Navigation Matrix (`/navigation-matrix`)** | Restricted | Restricted | Restricted | Restricted | View | Restricted | View |
| **Notifications (`/notifications`)** | View, Update *(mark read)* | View, Update *(mark read)* | View, Update *(mark read)* | View, Update *(mark read)* | View, Update *(mark read)* | View, Update *(mark read)* | View, Update *(mark read)* |
| **Help Center (`/help`)** | View | View | View | View | View | View | View |
| **Settings (`/settings`)** | View, Update *(except DB limits)* | View, Update *(except DB limits)* | View, Update *(except DB limits)* | View, Update *(except DB limits)* | View, Update *(except DB limits)* | View, Update | View, Update |

---

## 2. Discrepancies Found Between UI, `rbac.js`, and `mockUsers.js`

1. **`SettingsPage.jsx` vs `ACTION_CAPABILITIES.canEditAuditSettings`:**
   - `rbac.js` states `canEditAuditSettings: (role) => role === ROLES.SECURITY_ADMIN`.
   - However, `SettingsPage.jsx` only disables `Database configuration` for non-DBA/non-Security-Admin roles; **every role** (including Teller) can currently toggle and click `Save` on `Security` and `Audit configuration` tabs!
2. **`NavMatrixPage.jsx` vs `ROLE_PERMISSION_MATRIX` (`mockUsers.js`):**
   - `ROLE_PERMISSION_MATRIX` says Security Admin can `View branch reports` (`roles[6] = true`), whereas `ROUTE_PERMISSIONS['/branch-reports']` only allows `[ROLES.BRANCH_MANAGER]`.
   - `ROLE_PERMISSION_MATRIX` says Branch Manager can `Handle customer complaints` (`roles[2] = true`), whereas `ROUTE_PERMISSIONS['/complaints']` only allows `[ROLES.CSO]`.
3. **`ACTION_CAPABILITIES.canRequestAccess`:**
   - Includes `BRANCH_MANAGER` alongside `TELLER`, `CSO`, and `DATA_ANALYST`, but only `TellerLookupPage` and `QueryWorkspacePage` actually provide a Request Access modal.
4. **Hardcoded `canViewRawPii: () => false`:**
   - Enforced in UI only because mock data itself is pre-masked (and DBA sample tab is locked). Backend enforcement is required so raw DB rows never leave the server unmasked.
