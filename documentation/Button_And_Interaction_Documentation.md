# MaskLens — Button & Interaction Documentation

This document catalogs the interactive controls observed across `src/layouts/AppLayout.jsx`, `src/components/ui/SharedUI.jsx`, and all 24 files in `src/pages/`.

> **Note on Verification:** All 324 JSX interactive element instances (`198 <button>`, `45 <input>`, `29 <select>`, `6 <textarea>`, `28 <Link>`, `17 <Toggle>`, `1 <Checkbox>`) were inspected in source code. Live browser click-execution was blocked because Chrome DevTools remote debugging was unavailable on the host.

---

## 1. Global Shell Interactions (`AppLayout.jsx` & `SharedUI.jsx`)

| Element | Location | Roles Visible | Purpose & Action | Backend Operation Needed | Current Status |
|---|---|---|---|---|---|
| MaskLens Logo `<Link>` | Top-left sidebar | All 7 | Navigates to `/overview`. | None | **Working (Client)** |
| Organization/Environment Button | Sidebar top | All 7 | Opens Production / UAT Staging popover; clicking switches `AuthContext.environment` + toast. | `PATCH /session/environment` or separate env endpoints | **Mock** |
| Sidebar Nav `<Link>`s | Left sidebar | Role-filtered | Navigates to role's allowed routes; Classification Review shows dynamic amber badge. | None | **Working (Client)** |
| `Sign out` Button | Sidebar nav bottom | All 7 | Calls `AuthContext.signOut()`, clears `sessionStorage`, navigates to `/login`. | `POST /auth/logout` | **Mock (Client)** |
| Mobile Menu Open / Close | Topbar / Sidebar (`<=1024px`) | All 7 | Opens/closes slide-over mobile drawer. | None | **Working (Client)** |
| `Search tables, columns, users` (`Ctrl+K`) | Topbar / Keyboard | All 7 | Opens `SearchCommandModal`; filters nav links + (for DBA/SecAdmin) connections, columns, users; clicking navigates & closes. | `GET /search?q=` | **Mock (Client)** |
| Notifications Bell Button | Topbar | All 7 | Shows unread red dot; navigates to `/notifications`. | `GET /notifications/unread-count` | **Working (Client)** |
| Help (`?`) Button | Topbar | All 7 | Navigates to `/help`. | None | **Working (Client)** |
| `AccessDeniedView`: `Go to Overview` / `Request access` | Any blocked route | Blocked role | Navigates to `/overview` or `/help`. | Log 403 / submit access request | **Working (Client)** |

---

## 2. Authentication Interactions (`LoginPage.jsx`)

| Element | Roles | Input Required | Action & Output | Backend Operation Needed | Status |
|---|---|---|---|---|---|
| `Demo role` `<select>` | Public | Role choice | Sets `selectedRole` and auto-fills `username` & `resetEmail`. | Remove in prod | **Mock** |
| `Forgot password?` | Public | None | Switches card to `forgot` mode. | None | **Working (UI)** |
| Eye / EyeOff icon | Public | None | Toggles password `type="text"` / `"password"`. | None | **Working (UI)** |
| `Remember me` checkbox | Public | Boolean | Toggles `rememberMe` state *(does not change storage behavior)*. | Refresh token / persistent cookie | **UI Only** |
| `Sign in` | Public | Non-empty username & password | Validates non-empty, starts 2FA mode + 24s countdown. | `POST /auth/login` | **Mock** |
| `Quick demo sign in (skip 2FA)` | Public | None | Logs in immediately for `selectedRole`, navigates to `/overview`. | Remove in prod | **Mock** |
| `Send reset link` | Public | Email containing `@` | Shows green confirmation banner + toast. | `POST /auth/forgot-password` | **Mock** |
| `otp-0`..`otp-5` inputs | Public | 6 digits (supports paste & arrow keys) | Fills 6-digit array, auto-advances focus. | None | **Working (UI)** |
| `Resend code` / `Use another method` | Public | None | Resets 30s timer & inputs; toast reveals `123456`. | `POST /auth/resend-otp` | **Mock** |
| `Verify and sign in` | Public | OTP === `'123456'` | Authenticates if `'123456'`, else shows red error banner. | `POST /auth/verify-2fa` | **Mock** |
| `Privacy` / `Terms` / `Help` | Public | None | Shows static toast message only. | Link to policy docs | **UI Only** |

---

## 3. Overview Dashboard Buttons (`OverviewPage.jsx`)

| Button / Control | Role | Action & Output | Backend Operation Needed | Status |
|---|---|---|---|---|
| Primary Header CTA | Role-specific | Navigates to primary workspace (`/classification`, `/customer-lookup`, `/complaints`, `/branch-reports`, `/query`, `/audit`, `/connections/new`). | None | **Working (Client)** |
| `Create policy` | Security Admin | Navigates to `/policies/new`. | None | **Working (Client)** |
| `View role permission map` | Security Admin | Navigates to `/navigation-matrix`. | None | **Working (Client)** |
| `Approve` (Approval queue row) | Security Admin | Marks classification `Approved`, logs audit event, shows toast. | `POST /classifications/:id/approve` | **Mock** |
| `Reject` (Approval queue row) | Security Admin | Marks classification `Rejected` with hardcoded reason `'Rejected from dashboard queue'` (does NOT log audit event). | `POST /classifications/:id/reject` | **Mock** |
| `Review access requests (N)` | Security Admin | Navigates to `/access-requests`. | None | **Working (Client)** |
| Quick Search `Search` | Teller | Navigates to `/customer-lookup?q=<tellerSearch>`. | None | **Working (Client)** |
| `Review staff activity` / `Test boundary guard` | Branch Manager | Navigates to `/staff-activity` or `/out-of-branch-blocked`. | None | **Working (Client)** |
| `Query` (Dataset row) | Data Analyst | Navigates to `/query?dataset=<name>`. | None | **Working (Client)** |
| `Scan` (Connection row) | DBA | Navigates to `/discovery?conn=<id>`. | None | **Working (Client)** |

---

## 4. DBA Modules (`ConnectionsPage`, `ConnectionWizardPage`, `ConnectionDetailPage`, `DiscoveryPage`, `DatabaseHealthPage`)

| Button / Control | Page | Action & Output | Backend Operation Needed | Status |
|---|---|---|---|---|
| Search / Type / Status filters | `ConnectionsPage` | Filters `connections` list in real time. | `GET /connections?q=&type=&status=` | **Working (Client)** |
| `Quick drawer` | `ConnectionsPage` | Opens slide-over `Drawer` to add & test a connection. | None | **Working (UI)** |
| `Add connection` / `Edit` | `ConnectionsPage`, `Detail` | Navigates to `/connections/new` or `/connections/:id/edit`. | None | **Working (Client)** |
| `Test connection` / `Simulate timeout error` | `ConnectionsPage` Drawer, `Wizard` | Calls `maskLensService.testDatabaseConnection()` -> green success or red timeout card. | `POST /connections/test` (wired in `api.js`) | **Partial / Mock** |
| `Save connection` / `Save changes` | `ConnectionsPage` Drawer, `Wizard` | Validates name/host/db, mutates `connections` in `AppStateContext`. | `POST /connections`, `PUT /connections/:id` | **Mock** |
| `Remove` -> Modal `Remove connection` | `ConnectionsPage`, `Detail` | Moves connection to `removedConnections`; shows toast with `Undo`. | `DELETE /connections/:id` | **Mock** |
| `Restore` (or Toast `Undo`) | `ConnectionsPage` | Moves connection back to `connections`. | `POST /connections/:id/restore` | **Mock** |
| `Scan now` / `Rescan table` / `Start initial scan` | `Detail`, `DiscoveryPage` | On `Detail`: prepends mock scan record. On `DiscoveryPage`: runs 24%->100% animation and switches to `summary`. | `POST /discovery/:connId/scan` | **Mock** |
| Schema buttons / `Inspect` / `Open table details` / Column links | `Detail`, `DiscoveryPage` | Switches local view state (`tree`, `table`, `column`) or navigates to `/discovery?conn=`. | `GET /discovery/:connId/tables` | **Mock** |
| `Preview unscanned state` / `View scan summary` / `Browse all tables` | `DiscoveryPage` | Switches local `viewMode` to preview `C1` empty or `C3` summary. | None (demo helper) | **UI Only / Demo** |
| `Auto-scan` Toggle / `Frequency` select / `SSL` Toggle | `Detail` | Updates `conn` object in `AppStateContext` + toast. | `PATCH /connections/:id` | **Mock** |
| `Run health check` / DB selector cards | `DatabaseHealthPage` | `Run health check` shows toast only; cards switch SVG polyline chart data. | `GET /connections/health` | **UI Only / Mock** |

---

## 5. Security Admin Modules (`ClassificationPage`, `PoliciesPage`, `SecurityMonitoringPage`, `AccessRequestsPage`, `UsersPage`)

| Button / Control | Page | Action & Output | Backend Operation Needed | Status |
|---|---|---|---|---|
| Tabs (`Pending`/`Approved`/`Rejected`), Search, DB filter, Checkboxes | `ClassificationPage` | Filters table and toggles `item.selected`. | `GET /classifications` | **Working (Client)** |
| `Approve` / `Approve selected (N)` | `ClassificationPage` | Marks selected/row `Approved`, appends audit event, updates sidebar badge. | `POST /classifications/:id/approve`, `/bulk-approve` | **Mock** |
| `Edit` -> Modal `Save and approve` | `ClassificationPage` | Updates `suggestedType`, `sensitivity`, `note` and approves. | `PATCH /classifications/:id` | **Mock** |
| `Reject` -> Modal `Confirm reject` | `ClassificationPage` | Marks `Rejected` with reason (does not log audit event). | `POST /classifications/:id/reject` | **Mock** |
| `Revoke` / `Reopen` | `ClassificationPage` | Sets status back to `Pending`. | `POST /classifications/:id/revoke` | **Mock** |
| `Classify` / `Classify now` -> Chips -> `Save classification` | `ClassificationPage` (`D4`) | Opens full-page classifier; saves chosen PII type & approves. | `POST /classifications/:id/classify` | **Mock** |
| Matrix Cell Buttons & Mode Buttons (`Full`/`Partial`/`Hashed`/`Redacted`) | `PoliciesPage` | Selects cell; mode button updates `policyMatrix` & appends audit event. | `PUT /policies/matrix` | **Mock** |
| `New policy` -> `Save policy` | `PoliciesPage` | Creates entry in `customPolicies`, updates matrix cell, navigates to `/policies/:id`. | `POST /policies` | **Mock** |
| `Delete policy` -> Modal `Delete policy` | `PoliciesPage` (`detail`) | Deletes from `customPolicies` (does not revert matrix cell), goes to `/policies`. | `DELETE /policies/:id` | **Mock** |
| `Access requests (N)` / `Open Audit & Verification` | `SecurityMonitoringPage` | Navigates to `/access-requests` or `/audit`. | `GET /security/alerts` | **Working (Client)** |
| `Approve` / `Deny` | `AccessRequestsPage` | Updates request status (`Approved`/`Denied`) & appends audit event. (`Approve` disabled if requester == currentUser; `Deny` lacks this check.) | `POST /access-requests/:id/approve`, `/deny` | **Mock** |
| User Search, Role `<select>`, Active `<Toggle>` -> Deactivate Modal | `UsersPage` | Filters users, updates role, activates/deactivates user in state. | `PATCH /users/:id` | **Mock** |
| `Quick add user` / `Add user` (`G1`) `Create user` | `UsersPage` | Validates name & email (`@`), appends user to `users`. | `POST /users` | **Mock** |
| `New role` -> Modal `Submit draft` | `UsersPage` (`Roles` tab) | Shows toast only; **does not add any role**. | `POST /rbac/roles` (if custom roles supported) | **UI Only / Dead** |

---

## 6. Analyst, Auditor, Frontline & Utility Modules

| Button / Control | Page | Action & Output | Backend Operation Needed | Status |
|---|---|---|---|---|
| `Columns (N)` / `Query` / `Open in Query Workspace` | `AnalystDatasetsPage` | Navigates to `/datasets/:id` or `/query?dataset=<name>`. | `GET /datasets` | **Working (Client)** |
| Dataset `<select>` / Column insert buttons | `QueryWorkspacePage` | Changes left explorer; clicking column inserts into `SELECT` clause. | None | **Working (Client)** |
| `Run` / `Run query` / 3 Guardrail test buttons | `QueryWorkspacePage` | Calls `maskLensService.executeSqlQuery()`, updates `execState`, `queryHistory`, `auditEvents`. | `POST /queries/execute` (wired in `api.js`) | **Partial / Mock** |
| `Clear` / `Filter results...` | `QueryWorkspacePage` | Clears SQL editor / filters result rows client-side. | None | **Working (Client)** |
| `Save query` -> Modal `Save` | `QueryWorkspacePage` | Prepends query to `savedQueries`. | `POST /queries/saved` | **Mock** |
| History `Open` / Saved `Load` | `QueryWorkspacePage` | Loads SQL into editor and runs immediately. | None | **Working (Client)** |
| `Request access` (on E6 error) -> `Submit request` | `QueryWorkspacePage` | Creates `Pending` item in `accessRequests`. | `POST /access-requests` | **Mock** |
| 4 Selectors (`Database`, `Table`, `Column`, `Viewing as`) | `ExplainMaskPage` | Updates live masking explanation from `policyMatrix` & `classifications` (`Database` & `Table` do not filter `Column`). | `GET /explain` | **Simulated** |
| Audit Search, Status pills (`All`/`Allowed`/`Rejected`/`Updated`), Row click | `AuditPage` | Filters `auditEvents` and updates right preview card. | `GET /audit/events` | **Working (Client)** |
| `Run verification` / `Check now` / `Simulate mismatch (F4)` / `Test difference alert (F4)` | `AuditPage` | Calls `maskLensService.verifyDatabaseIntegrity(diffMode)` & switches to `Verification` tab. | `POST /audit/verify` (wired in `api.js`) | **Partial / Mock** |
| `Export CSV` / `Report incident` | `AuditPage`, `BranchReportsPage` | Shows toast only — **no file is downloaded / no incident stored**. | `GET /audit/export`, `POST /audit/incidents` | **UI Only / Dead** |
| `Generate signed PDF` / `PDF` download | `ComplianceReportsPage` | `Generate` adds mock row to `reports`; `PDF` shows toast only (**no file download**). | `POST /compliance/reports`, `GET /.../download` | **Mock / UI Only** |
| Customer Search, Match buttons, `Branch` select, `Request full view` Modal | `TellerLookupPage` | Filters `TELLER_CUSTOMERS`; non-Chennai branch routes to `/out-of-branch-blocked`; Modal creates access request. | `GET /customers/lookup`, `POST /access-requests` | **Mock** |
| Customer Search / List buttons | `CustomerProfilesPage` | Filters & displays masked profile cards. | `GET /customers/profiles` | **Mock** |
| `New complaint` -> `Create ticket`, Status `<select>`, `Add note` | `ComplaintsPage` | Creates/updates tickets in `complaints` state. | `POST /complaints`, `PATCH /complaints/:id` | **Mock** |
| `Branch selector` / `Status` filter | `BranchReportsPage`, `StaffActivityPage` | `Bengaluru South` routes to `/out-of-branch-blocked`; filters `BRANCH_STAFF_ACTIVITY`. | `GET /branches/:id/...` | **Mock** |
| `Mark all as read`, Notification row click, `Open`, `Notification settings` | `NotificationsPage` | Updates `unread` flags and navigates. | `PATCH /notifications/...` | **Mock** |
| Help search, `Read guide →`, `Email support`, `Start the product tour` | `HelpCenterPage` | Filters 6 static cards; `Email support` & `Tour` are toast/redirect only. | `POST /support/tickets` | **UI Only** |
| 6 Settings Tabs, Toggles, Inputs, 6 `Save` buttons | `SettingsPage` | Updates `AppStateContext.settings` + toast (no backend persistence or runtime effect). | `PUT /settings/*` | **Mock / UI Only** |

---

## 7. Summary of Dead / UI-Only / Incomplete Interactions
1. **No real file downloads:** `Export CSV` (`AuditPage`, `BranchReportsPage`) and `PDF` (`ComplianceReportsPage`) only display toasts.
2. **Toast-only actions with no state change:** `Report incident` (`AuditPage`), `Run health check` (`DatabaseHealthPage`), `Email support` (`HelpCenterPage`), `Privacy`/`Terms`/`Help` (`LoginPage`), `New role -> Submit draft` (`UsersPage`), `Remember me` (`LoginPage`), and all 6 `Save` buttons on `SettingsPage`.
3. **Unused UI component:** `Pagination` in `src/components/ui/SharedUI.jsx` is implemented and exported, but **no page uses pagination or sorting** on tables.
4. **Missing Role Switcher mentioned in `README.md`:** `README.md` mentions a sidebar *"Preview as another role switcher at the bottom-left of the sidebar"*, which does **not exist** in `AppLayout.jsx` (users must sign out and pick a role on `/login`).
5. **Cosmetic dropdowns:** `Database` and `Table` dropdowns on `ExplainMaskPage` do not filter the `Column` dropdown; `selectedConnId` on `DiscoveryPage` does not filter `DISCOVERY_TABLES` on the left panel.
