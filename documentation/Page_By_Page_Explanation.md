# MaskLens — Detailed Page-by-Page Explanation

Every page below was inspected directly from `src/pages/*.jsx`, `src/components/ui/SharedUI.jsx`, `src/layouts/AppLayout.jsx`, and `src/routes/AppRoutes.jsx`. All 16 aspects requested in Task 3 are documented for each page, including authentication screens, empty states, modals, drawers, error screens, and secondary views.

---

## 1. Login Page (`LoginPage.jsx`)
1. **Page Name:** Login / Forgot Password / Two-Factor Authentication
2. **Route URL:** `/login` (also redirects here from `/` and `*` when unauthenticated)
3. **Accessible Role:** Unauthenticated (all 7 roles selectable via demo dropdown)
4. **Purpose:** Authenticate bank staff via email/password + 6-digit 2FA OTP, or quick demo bypass.
5. **Why Required:** Entry gate to establish role context and protect all portal routes via `AuthGate`.
6. **Visible Sections:** Centered card with MaskLens logo, form section (`login`, `forgot`, or `2fa` mode), footer links (`Privacy`, `Terms`, `Help`).
7. **Cards:** Single elevated `.bx` card (`maxWidth: 420px`).
8. **Tables & Columns:** None.
9. **Buttons & Purposes:**
   - `Sign in`: Validates non-empty credentials and transitions to `2fa` mode.
   - `Quick demo sign in (skip 2FA)`: Immediately sets authenticated session and navigates to `/overview`.
   - `Forgot password?`: Switches to `forgot` mode.
   - `Show/Hide password` (eye icon): Toggles password field visibility.
   - `Send reset link`: Validates email contains `@` and shows green confirmation banner + toast.
   - `Back to sign in`: Returns to `login` mode.
   - `Resend code` / `Use another method`: Resets OTP inputs & 30s timer, shows toast noting default OTP `123456`.
   - `Verify and sign in`: Calls `verifyTwoFactor(code)`.
   - Footer `Privacy`, `Terms`, `Help`: Show informational toasts.
10. **Forms & Inputs:** Demo role `<select>`, Username/email `<input>`, Password `<input>`, `Remember me` checkbox; Forgot mode email `<input>`; 2FA mode 6 individual single-digit numeric `<input>` boxes (`otp-0`..`otp-5` with paste support).
11. **Dropdowns & Filters:** `Demo role` dropdown (7 roles; selecting updates email to `ROLE_META[roleId].email`).
12. **Click Behavior:** Updates `mode` state or calls `AuthContext.beginSignIn` / `verifyTwoFactor` -> navigates to `/overview` on success; shows red `.ml-banner-red` on invalid input/OTP.
13. **Displayed Data:** Pre-filled demo credentials (`priya.nair@bank.com`, `BankSec@2026`), countdown timer (`Code expires in 0:XX`).
14. **Expected Backend Data:** `POST /auth/login` (credential check + 2FA challenge token), `POST /auth/verify-2fa` (returns JWT stored in `masklens_token` + user profile/role/branch), `POST /auth/forgot-password`.
15. **Next Page:** `/overview` after login/2FA.
16. **Implementation Status:** **Mock / Simulated** — Any non-empty password works; `verifyTwoFactor` checks hardcoded `'123456'`; no JWT token is issued (`masklens_token` is never set).

---

## 2. Overview Dashboard (`OverviewPage.jsx`)
1. **Page Name:** Overview Dashboard (7 Role-Specific Views)
2. **Route URL:** `/overview`
3. **Accessible Role:** All 7 roles
4. **Purpose:** Provide each role a tailored summary of metrics, pending actions, and quick links.
5. **Why Required:** Landing screen after sign-in (`defaultRoute: '/overview'`).
6. **Visible Sections:** Greeting header (`Good morning, <FirstName>`) + role CTA, Role Scope Info Banner, 4-card KPI strip (`.ml-kpi-4`), role-specific tables/charts/alerts.
7. **Cards by Role:**
   - *Security Admin:* `Pending approvals` (dynamic), `Active policies` (`10 + customPolicies.length`), `Rejected attempts` (`13` hardcoded), `Access requests` (dynamic), `Security alerts` card.
   - *Teller:* `Customers in Chennai Main` (`14,820`), `Your lookups today` (`42`), `Masked fields` (`7`), `Access requests` (dynamic), `Quick customer lookup` search card.
   - *CSO:* `Open complaints` (dynamic), `Profiles viewed today` (`29`), `SLA on track` (`96%`), `Redacted fields` (`2`).
   - *Branch Manager:* `Branch staff active` (`14`), `Lookups this week` (`412`), `Needs attention` (`1`), `Branch compliance` (`99.4%`), `Daily masked access volume` CSS bar chart, `Needs attention` alert card.
   - *Data Analyst:* `Approved datasets` (`3`), `Queries this week` (`18`), `Hashed join keys` (`4`), `Blocked fields` (`6`).
   - *Auditor:* `Logged events (24h)` (`1,284`), `Verification status` (`Passed`), `Rejected attempts (7d)` (`13`), `Compliance reports` (`3`).
   - *DBA:* `Connected databases` (dynamic), `Tables scanned` (dynamic sum), `Sensitive columns` (dynamic sum), `Waiting Security Admin` (dynamic).
8. **Tables & Columns:**
   - *Security Admin:* `Approval queue` (`Column`, `Suggested as`, `Confidence`, `Action`); `Recent policy and access changes` (`When`, `Who`, `Change`, `Status`).
   - *Teller:* `Recent customer lookups` (`Customer`, `Account`, `Aadhaar (Masked)`, `Phone (Masked)`, `Action`).
   - *CSO:* `Assigned customer complaints` (`Ticket`, `Customer`, `Subject`, `Priority`, `Status`).
   - *Data Analyst:* `Approved analytical datasets` (`Dataset`, `Source DB`, `Rows`, `Updated`, `Action`).
   - *Auditor:* `Latest audit events` (`Event ID`, `Actor`, `Summary`, `Status`, `When`).
   - *DBA:* `Connected databases` (`Connection`, `Type`, `Tables`, `Status`, `Last scan`, `Action`).
9. **Buttons & Purposes:** Role CTAs (`Create policy`, `Review pending`, `Open Customer Lookup`, `Open Complaints`, `Open Branch Reports`, `Open Query Workspace`, `Run Verification Check`, `Add connection`), Security Admin inline `Approve`/`Reject` and `Review access requests`, Teller `Search`, Branch Manager `Review staff activity`/`Test boundary guard`, Analyst `Query`, DBA `Scan`.
10. **Forms & Inputs:** Teller `Quick customer lookup` text input.
11. **Dropdowns & Filters:** None.
12. **Click Behavior:** Navigates to respective workspaces or (for Security Admin `Approve`/`Reject`) mutates `classifications` and appends to `auditEvents` with toast.
13. **Displayed Data:** Mix of live `AppStateContext` counts/lists and hardcoded KPI numbers.
14. **Expected Backend Data:** `GET /dashboard/summary` scoped by authenticated user's role and branch.
15. **Next Page:** Role workspaces (`/classification`, `/policies/new`, `/customer-lookup`, `/complaints`, `/branch-reports`, `/query`, `/audit`, `/connections/new`, `/discovery`, `/navigation-matrix`).
16. **Implementation Status:** **Mock / Simulated** (inline approval mutations work in-memory; several KPIs are hardcoded).

---

## 3. Notifications (`NotificationsPage.jsx`)
1. **Page Name:** Notifications
2. **Route URL:** `/notifications`
3. **Accessible Role:** All 7 roles
4. **Purpose:** View security and system alerts and jump to relevant screens.
5. **Why Required:** Bell icon destination in top bar.
6. **Visible Sections:** Header with action buttons, category tabs, notification list (or empty state `"No notifications in this view."`).
7. **Cards:** Container `.bx` holding list rows.
8. **Tables & Columns:** Row-based list (Icon, Title + unread blue dot, Detail, Timestamp, Category badge, `Open` button).
9. **Buttons:** `Mark all as read`, `Notification settings` (navigates to `/settings?tab=Notifications`), `Open` (marks item read and navigates to `n.link`), tab buttons (`All`, `Unread`, `Security`, `System`).
10. **Forms & Inputs:** None.
11. **Dropdowns & Filters:** Tab filter (`All`, `Unread`, `Security`, `System`).
12. **Click Behavior:** Clicking row marks read; clicking `Open` marks read and routes to `n.link` (note: non-Security Admin / non-DBA clicking `/security-monitoring` or `/discovery` will hit `AccessDeniedView`).
13. **Displayed Data:** `INITIAL_NOTIFICATIONS` (5 items in `AppStateContext`).
14. **Expected Backend Data:** `GET /notifications`, `PATCH /notifications/:id/read`, `PATCH /notifications/read-all`.
15. **Next Page:** `/settings?tab=Notifications`, `/security-monitoring`, `/access-requests`, `/classification`, `/discovery`, `/policies`.
16. **Implementation Status:** **Mock / Simulated** (in-memory read state; notifications are not role-filtered).

---

## 4. Help Center (`HelpCenterPage.jsx`)
1. **Page Name:** Help Center
2. **Route URL:** `/help`
3. **Accessible Role:** All 7 roles
4. **Purpose:** Provide role/feature guides and support contact triggers.
5. **Why Required:** Destination for topbar `?` icon and `Request access` button on `AccessDeniedView`.
6. **Visible Sections:** Page header, search bar, 3-column guide cards grid, `Still need help?` info banner.
7. **Cards:** 6 guide cards (`Approve a sensitive column`, `Connect a read-only database`, `How automatic discovery works`, `Run queries with dynamic masking`, `Understand Explain My Mask`, `Verify baseline audit logs`).
8. **Tables:** None.
9. **Buttons:** `Clear`, `Read guide →` (on each card), `Email support`, `Start the product tour`.
10. **Forms & Inputs:** Search `<input>` pre-filled with `'approve a column'`.
11. **Dropdowns & Filters:** Client-side search filter; falls back to showing all 6 cards if no match.
12. **Click Behavior:** `Read guide →` navigates directly to `/classification`, `/connections`, `/discovery`, `/query`, `/explain`, or `/audit` (will trigger `AccessDeniedView` if current role lacks permission); `Email support` shows toast; `Start the product tour` shows toast and navigates to `/overview`.
13. **Displayed Data:** Hardcoded `GUIDES` array.
14. **Expected Backend Data:** Optional CMS/help docs or support ticket endpoint (`POST /support/tickets`).
15. **Next Page:** Target module routes or `/overview`.
16. **Implementation Status:** **UI Only / Mock** (no actual email/ticket submission or guided tour overlay).

---

## 5. Role-Based Navigation Matrix (`NavMatrixPage.jsx`)
1. **Page Name:** Role-Based Navigation Matrix
2. **Route URL:** `/navigation-matrix`
3. **Accessible Role:** `security_admin`, `auditor`
4. **Purpose:** Reference table showing which modules each of the 7 roles can see.
5. **Why Required:** Audit/admin visibility into RBAC screen mapping (`R1`).
6. **Visible Sections:** Header + 12-row × 7-column matrix card.
7. **Cards:** Single `.bx` table card.
8. **Tables & Columns:** `Screen / Module`, `Teller`, `CSO`, `Branch Manager`, `Data Analyst`, `Auditor`, `DBA`, `Security Admin` (green check icon or `—`).
9. **Buttons / Forms / Filters:** None (purely static read-only table).
10. **Displayed Data:** Hardcoded `NAV_ROWS` array (note: omits `/notifications`, `/help`, `/navigation-matrix`, `/access-requests`, `/out-of-branch-blocked`).
11. **Expected Backend Data:** `GET /rbac/matrix` (optional).
12. **Next Page:** None.
13. **Implementation Status:** **UI Only** (static display).

---

## 6. Settings (`SettingsPage.jsx`)
1. **Page Name:** Settings
2. **Route URL:** `/settings` (supports `?tab=Notifications`)
3. **Accessible Role:** All 7 roles
4. **Purpose:** Manage profile timezone, organization security rules, UI preferences, DB limits, audit retention, and notification toggles.
5. **Why Required:** Standard account & admin configuration screen.
6. **Visible Sections:** Header, 6 tabs, tab-specific form card.
7. **Cards:** Single `.bx` card per active tab.
8. **Tables:** None.
9. **Buttons:** 6 tab buttons; 6 Save buttons (`Save profile`, `Save security rules`, `Save preferences`, `Save database limits`, `Save audit rules`, `Save notification preferences`).
10. **Forms & Inputs:**
    - *Profile:* `Full name` (readOnly), `Bank email` (readOnly), `Role` (readOnly), `Timezone` select.
    - *Security:* `Require 2FA` Toggle, `Restrict to bank office IP / VPN` Toggle, `Idle session timeout` select.
    - *Preferences:* `Compact table density` Toggle, `Default landing page` select.
    - *Database configuration:* `Max rows per query` input, `Query timeout (seconds)` input, `Auto-scan newly added tables` Toggle. (Disabled save button + amber warning if not `dba` or `security_admin`.)
    - *Audit configuration:* `Record every masked customer & SQL read` Toggle, `Record rejected & out-of-branch attempts` Toggle, `Audit retention period` select.
    - *Notifications:* 4 Toggles (`High-severity security alerts`, `Schema discovery scan completed`, `New access request notifications`, `Weekly summary digest`).
11. **Click Behavior:** Toggles/inputs update `AppStateContext.settings`; Save buttons only trigger `showToast('Saved ... settings')`.
12. **Displayed Data:** `currentUser` from `AuthContext` + `settings` from `AppStateContext`.
13. **Expected Backend Data:** `GET /settings`, `PUT /settings/preferences`, `PUT /settings/security`, `PUT /settings/database`, `PUT /settings/audit`, `PUT /settings/notifications`.
14. **Next Page:** Stays on `/settings`.
15. **Implementation Status:** **Mock / UI Only** — Settings are stored in React state only, `compactTables` & `defaultLanding` & `requireTwoFactor` do not alter app behavior, and Security/Audit tabs lack role guards despite `ACTION_CAPABILITIES.canEditAuditSettings`.

---

## 7. Database Connections (`ConnectionsPage.jsx`)
1. **Page Name:** Database Connections
2. **Route URL:** `/connections`
3. **Accessible Role:** `dba`
4. **Purpose:** List, filter, quick-add, edit, remove, and restore read-only database connections.
5. **Why Required:** Core DBA inventory screen (`Connections`, `B0`, `B1`, `B4`, `B8`).
6. **Visible Sections:** Header, read-only info banner, filter bar, Connections table (or `B1` Empty State), `Recently removed` card (`B8`, visible when `removedConnections.length > 0`), Quick Add Slide-over `Drawer`, Remove Confirmation `Modal` (`B4`).
7. **Cards / Tables:**
   - Connections table: `Connection` (links to `/connections/:id`), `Database type`, `Tables`, `Sensitive`, `Status`, `Last scan`, `Actions` (`Edit`, `Remove`).
   - Empty state: `No databases connected yet` + `Add your first connection`.
   - Recently removed: Name, host, `Restore` button.
8. **Buttons:** `Quick drawer`, `Add connection`, `Edit`, `Remove`, `Restore`, Drawer `Test connection` & `Save connection`, Modal `Cancel` & `Remove connection`.
9. **Forms & Inputs:** Search input; Drawer form: 3 engine selector cards (`PostgreSQL`, `MySQL`, `SQLite`), `Connection name`, `Host or file path`, `Port`, `Database name`, `Read-only username`, `Password`.
10. **Dropdowns & Filters:** `typeFilter` (`All`, `PostgreSQL`, `MySQL`, `SQLite`), `statusFilter` (`All`, `Healthy`, `Slow`).
11. **Click Behavior:** `Test connection` calls `maskLensService.testDatabaseConnection()` (real API if configured, else simulated pass/fail); `Save connection` adds connection to `AppStateContext`; `Remove` moves connection to `removedConnections` and offers toast `Undo`.
12. **Displayed Data:** `INITIAL_CONNECTIONS` (Core Banking, Loans, Branch Local).
13. **Expected Backend Data:** `GET /connections`, `POST /connections`, `POST /connections/test` (already in `api.js`), `DELETE /connections/:id`, `POST /connections/:id/restore`.
14. **Next Page:** `/connections/new`, `/connections/:id`, `/connections/:id/edit`, `/discovery`.
15. **Implementation Status:** **Partial / Mock** (`POST /connections/test` is wired in `api.js` with fallback; CRUD is in-memory).

---

## 8. Add / Edit Connection Wizard (`ConnectionWizardPage.jsx`)
1. **Page Name:** Add Database Connection / Edit Connection
2. **Route URL:** `/connections/new` (`mode="add"`), `/connections/:id/edit` (`mode="edit"`)
3. **Accessible Role:** `dba`
4. **Purpose:** Step-by-step form to configure and test a database connection before saving.
5. **Why Required:** Full-page wizard with advanced SSL/read-only toggles and connection troubleshooting card (`AddConnection`, `B2`, `B3`).
6. **Visible Sections:** `Back` button, header, 3-column layout (left step summary, center form, right status/checklist cards).
7. **Cards:** Step checklist card, form card, right `Ready to save` (green) or error (red `B2`) card, `What you will need` card.
8. **Tables:** None.
9. **Buttons:** `Back`, 3 engine selector cards, `Test connection`, `Simulate timeout error`, `Save connection` / `Save changes`.
10. **Forms & Inputs:** `Display name`, `Host or file path`, `Port`, `Database name`, `Username`, `Password`, `Require SSL / TLS` Toggle, `Enforce read-only mode` Toggle, `Scan right after saving` Toggle (add mode only).
11. **Dropdowns & Filters:** None.
12. **Click Behavior:** `Test connection` / `Simulate timeout error` call `maskLensService.testDatabaseConnection()`. Form submit validates non-empty name/host/database and creates/updates connection, then navigates to `/connections/:id`.
13. **Displayed Data:** Connection fields + latency/serverVersion test feedback.
14. **Expected Backend Data:** `POST /connections/test`, `POST /connections`, `PUT /connections/:id`.
15. **Next Page:** `/connections/:id`.
16. **Implementation Status:** **Partial / Mock**.

---

## 9. Connection Detail (`ConnectionDetailPage.jsx`)
1. **Page Name:** Connection Detail
2. **Route URL:** `/connections/:id`
3. **Accessible Role:** `dba`
4. **Purpose:** Inspect connection metrics, schemas/tables, scan history, and SSL/schedule/removal settings.
5. **Why Required:** Drill-down view for any database connection (`ConnDetail`, `B5`, `B6`, `B7`).
6. **Visible Sections:** Back button, header (`Edit`, `Scan now`), 4 tabs (`Overview`, `Schemas and tables`, `Scan history`, `Settings`), Remove Modal.
7. **Cards:** 5-KPI strip (`Tables`, `Sensitive columns`, `Needs review`, `Avg response`, `Last scan`), `Sensitive data found` progress bars, `Connection details` key-value card, `Scan schedule` card, `General & SSL` card, `Danger zone` card.
8. **Tables & Columns:**
   - `Recent scans` / `Scan history`: `Scan ID`, `When`, `Trigger`, `Duration`, `Findings/Result`, `Status`.
   - `Schemas and tables`: Left schema tree (`public`, `reporting`, `archive`), right table grid (`Table`, `Rows`, `Columns`, `Sensitive`, `Action` -> `Inspect`).
9. **Buttons:** `Connections` back, `Edit`, `Scan now`, 4 tab buttons, `View history`, schema buttons, `Inspect`, `Remove <name>`, Modal `Cancel` & `Remove connection`.
10. **Forms & Inputs:** `Automatic scheduled scans` Toggle, `Frequency` select (`Daily at 02:00`, `Daily at 03:00`, `Weekly (Sunday)`, `Manual only`), `Enforce SSL encryption` Toggle.
11. **Click Behavior:** `Scan now` prepends a mock `SCN-*` scan record (`36s`) and sets `lastScan: 'Just now'`; `Inspect` navigates to `/discovery?conn=<id>`; `Remove` removes connection and goes to `/connections`.
12. **Displayed Data:** Selected connection object from `connections` (falls back to `connections[0]` if ID not found).
13. **Expected Backend Data:** `GET /connections/:id`, `POST /connections/:id/scan`, `PATCH /connections/:id`, `DELETE /connections/:id`.
14. **Next Page:** `/connections`, `/connections/:id/edit`, `/discovery?conn=<id>`.
15. **Implementation Status:** **Mock / Simulated**.

---

## 10. Database Health (`DatabaseHealthPage.jsx`)
1. **Page Name:** Database Health
2. **Route URL:** `/database-health`
3. **Accessible Role:** `dba`
4. **Purpose:** Monitor connectivity latency, uptime, and recent database incidents.
5. **Why Required:** DBA operational monitoring (`X2`).
6. **Visible Sections:** Header (`Run health check`), 3 clickable DB cards, 24-hour SVG polyline latency chart, `Recent connectivity incidents` table.
7. **Cards:** One card per connection showing status dot, host, latency, and uptime.
8. **Tables & Columns:** `Recent connectivity incidents`: `ID`, `Database`, `Details`, `When`, `Severity`, `Status`.
9. **Buttons:** `Run health check` (shows toast only), 3 DB selector cards, `View connections` link.
10. **Forms / Dropdowns:** None.
11. **Click Behavior:** Selecting a DB card updates the SVG polyline chart using `DB_HEALTH_SERIES[selectedDb]`. `Run health check` only displays a toast without changing latency numbers.
12. **Displayed Data:** `connections` + `DB_HEALTH_SERIES` + `DB_INCIDENTS`.
13. **Expected Backend Data:** `GET /connections/health`, `POST /connections/health-check`.
14. **Next Page:** `/connections`.
15. **Implementation Status:** **Mock / UI Only** (`Run health check` does not perform real pings).

---

## 11. Data Discovery (`DiscoveryPage.jsx`)
1. **Page Name:** Data Discovery (includes Tree, Empty `C1`, Scanning `C2`, Summary `C3`, Table Detail, Column Detail `C4`)
2. **Route URL:** `/discovery` (supports `?conn=<id>`)
3. **Accessible Role:** `dba`
4. **Purpose:** Trigger automated PII scans and inspect detected metadata/confidence without viewing raw customer values.
5. **Why Required:** Core discovery workflow (`Discovery`, `C1`–`C4`, `TableDetail`).
6. **Visible Sections (by `viewMode`):**
   - `tree`: Header + green scan banner + 4-KPI bar + left table list + right column metadata table.
   - `empty` (`C1`): Empty card with `Start initial scan`.
   - `scanning` (`C2`): Animated progress bar (24% -> 100% over ~4s), 6-step checklist, `Found so far` card.
   - `summary` (`C3`): Amber banner, 4 KPIs, `New since the last scan` table (`SCAN_NEW_COLUMNS`).
   - `table`: `Columns` / `Masked sample` (locked for DBA) / `Policies that apply` tabs + right sidecards.
   - `column` (`C4`): Detection evidence list + `How each role sees it` table + `Column history` card.
7. **Tables & Columns:**
   - Column table: `Column` (clickable), `SQL Type`, `Detected as`, `Confidence`, `Status`.
   - `SCAN_NEW_COLUMNS`: `Database`, `Table`, `Column`, `Detected as`, `Confidence`, `Status`.
   - `How each role sees it`: `Role`, `Rule`, `Preview format`.
8. **Buttons:** `Preview unscanned state` / `Show scanned view`, `Scan now`, `Start initial scan`, `View scan summary`, `Browse all tables`, `Open table details`, `Rescan table`, column name buttons, back buttons.
9. **Forms & Dropdowns:** Connection `<select>` (`Core Banking`, `Loans`, `Branch Local`).
10. **Click Behavior:** `Scan now` runs a timer-driven progress animation (`C2`) and auto-switches to `summary` (`C3`). *Note: does not push new scans into `AppStateContext`.*
11. **Displayed Data:** `DISCOVERY_TABLES` & `SCAN_NEW_COLUMNS` (`mockDiscovery.js`). *Note: left table list shows all `DISCOVERY_TABLES` regardless of selected connection, and Column Detail previews are hardcoded to Aadhaar examples.*
12. **Expected Backend Data:** `POST /discovery/:connId/scan`, `GET /discovery/:connId/status`, `GET /discovery/:connId/tables`, `GET /discovery/columns/:colId`.
13. **Next Page:** Stays within `/discovery` sub-views.
14. **Implementation Status:** **Mock / Simulated**.

---

## 12. Classification Review (`ClassificationPage.jsx`)
1. **Page Name:** Classification Review (includes Edit Modal `D2`, Reject Modal `D3`, Classify Full-Page `D4`)
2. **Route URL:** `/classification`
3. **Accessible Role:** `security_admin`
4. **Purpose:** Review, bulk-approve, edit, reject, revoke, or manually classify unknown (`dob`) PII columns.
5. **Why Required:** Human-in-the-loop gate before masking rules apply to newly scanned columns.
6. **Visible Sections:** Header (`Approve selected`), 3 tabs (`Pending`, `Approved`, `Rejected`), amber alert banner for unclassified `dob`, search & DB filter bar, classification table, `D2` Edit modal, `D3` Reject modal, `D4` Classify full-page view.
7. **Tables & Columns:** Checkbox (Pending only), `Column`, `Suggested type`, `Confidence` (progress bar + %), `Sensitivity`, `Actions`.
8. **Buttons:** `Approve selected (N)`, 3 tab buttons, `Classify now`, per-row `Approve` / `Classify` / `Edit` / `Reject` / `Revoke` / `Reopen`; `D4` category chips + `Save classification` + `Cancel`; Modal `Save and approve` / `Confirm reject` / `Cancel`.
9. **Forms & Inputs:** Search input, `D2` Edit modal (`PII category` select, `Sensitivity level` select, `Review note` textarea), `D3` Reject modal (3 radio options + conditional `textarea`).
10. **Dropdowns & Filters:** `dbFilter` (`All`, `Core Banking`, `Loans`).
11. **Click Behavior:** Approving/editing/rejecting/revoking updates `AppStateContext.classifications` (and `Approve` / `Approve selected` append to `auditEvents`, while `Reject` & `Revoke` do not append audit events).
12. **Displayed Data:** `INITIAL_CLASSIFICATIONS` (9 Pending, 6 Approved, 2 Rejected; tab labels add hardcoded offsets `+47` Approved and `+2` Rejected).
13. **Expected Backend Data:** `GET /classifications`, `POST /classifications/:id/approve`, `POST /classifications/bulk-approve`, `PATCH /classifications/:id`, `POST /classifications/:id/reject`, `POST /classifications/:id/revoke`.
14. **Next Page:** Stays on `/classification` (`D4` renders inline).
15. **Implementation Status:** **Mock / Simulated** (in-memory state mutations).

---

## 13. Masking Policies (`PoliciesPage.jsx`)
1. **Page Name:** Masking Policies (Matrix, Create `/policies/new`, Detail `/policies/:id`, Delete Modal `E2`)
2. **Route URL:** `/policies`, `/policies/new`, `/policies/:id`
3. **Accessible Role:** `security_admin`
4. **Purpose:** Configure masking modes (`Full`, `Partial`, `Hashed`, `Redacted`) for every Role × PII Data Type pair, and manage named policy records.
5. **Why Required:** Central policy engine rulebook (`Policies`, `PolicyCreate`, `E1`, `E2`).
6. **Visible Sections:**
   - `matrix`: Header (`New policy`), 8×7 clickable matrix table, bottom 2-col (`Edit policy` cell editor + `Rules that always apply`).
   - `create`: 3-step form (`1. Who`, `2. Data type`, `3. How`) + right `Policy preview` card.
   - `detail`: Header (`Delete policy`), `Before & after masking` card, `Covered columns` table, `Policy details` & `Change history` sidecards, Delete Modal.
7. **Tables & Columns:**
   - Matrix: `Data type` + 7 role columns (`Teller`, `CSO`, `Branch Manager`, `Data Analyst`, `Auditor`, `DBA`, `Security Admin`).
   - Detail Covered columns: `Database`, `Table`, `Column`.
8. **Buttons:** `New policy`, 56 matrix cell buttons, 4 mode buttons (`Full`, `Partial`, `Hashed`, `Redacted`), named policy links; Create page data-type chips, 4 mode cards, `Save policy`, `Cancel`; Detail page `Back`, `Delete policy`, Modal `Delete policy` & `Cancel`.
9. **Forms & Inputs:** Create view: Role `<select>`, `Pattern note` input, `Scope` input.
10. **Click Behavior:** Clicking a mode button on Matrix immediately calls `updatePolicyCell` (updates matrix + appends `Policy` event to `auditEvents`). Creating a policy adds to `customPolicies`, updates the corresponding matrix cell, and navigates to `/policies/:id`.
11. **Displayed Data:** `policyMatrix`, `customPolicies`, `DATA_TYPE_SAMPLES`, `IMMUTABLE_SYSTEM_RULES`.
12. **Expected Backend Data:** `GET /policies/matrix`, `PUT /policies/matrix`, `GET /policies`, `POST /policies`, `GET /policies/:id`, `DELETE /policies/:id`.
13. **Next Page:** `/policies/new` -> `/policies/:id` -> `/policies`.
14. **Implementation Status:** **Mock / Simulated**.

---

## 14. Security Monitoring (`SecurityMonitoringPage.jsx`)
1. **Page Name:** Security Monitoring
2. **Route URL:** `/security-monitoring`
3. **Accessible Role:** `security_admin`
4. **Purpose:** Monitor rejected query spikes, out-of-branch attempts, role status changes, and pending access requests.
5. **Why Required:** Security operations visibility (`S1`).
6. **Visible Sections:** Header (`Open Audit & Verification`, `Access requests (N)`), 4 KPI cards (`13` Rejected, `2` Policy changes, `1` Role changes, dynamic Access requests), `Alerts` table + `Rejected attempts, last 7 days` SVG bar chart.
7. **Tables & Columns:** `Alerts`: `Level`, `Alert`, `Who`, `When`.
8. **Buttons:** `Open Audit & Verification`, `Access requests (N)`, `View all` link, `Waiting` link.
9. **Forms / Dropdowns / Filters:** None.
10. **Click Behavior:** Navigates to `/audit` or `/access-requests`.
11. **Displayed Data:** Hardcoded `alerts` and `bars` arrays + dynamic `waitingCount` from `accessRequests`.
12. **Expected Backend Data:** `GET /security/monitoring/summary`, `GET /security/alerts`.
13. **Next Page:** `/audit`, `/access-requests`.
14. **Implementation Status:** **UI Only / Mock** (alerts & chart do not reflect new blocked queries run during the session).

---

## 15. Access Requests (`AccessRequestsPage.jsx`)
1. **Page Name:** Access Requests
2. **Route URL:** `/access-requests`
3. **Accessible Role:** `security_admin`
4. **Purpose:** Review and approve/deny time-limited unmasked access requests submitted by Tellers or Data Analysts.
5. **Why Required:** Exception handling workflow (`S2`).
6. **Visible Sections:** Header, `Waiting for a decision` table + `If you approve` policy reminder card.
7. **Tables & Columns:** `Requested by` (name + role), `What they want`, `Reason`, `Asked`, `Decision`.
8. **Buttons:** `Approve` (disabled if `req.requestedBy === currentUser.userName`), `Deny`.
9. **Forms / Dropdowns:** None.
10. **Click Behavior:** Calls `decideAccessRequest(id, 'Approved'|'Denied', currentUser.userName)`, updates badge status, and appends an `Access` audit event. *Note: approving does not actually unlock masked fields in `TellerLookupPage` or `QueryWorkspacePage`.*
11. **Displayed Data:** `accessRequests` (`REQ-301`, `REQ-300` + newly submitted ones).
12. **Expected Backend Data:** `GET /access-requests`, `POST /access-requests/:id/approve`, `POST /access-requests/:id/deny`.
13. **Next Page:** Stays on `/access-requests`.
14. **Implementation Status:** **Mock / Partial** (workflow status updates and logs audit event, but doesn't enforce time-limited grants).

---

## 16. User Management (`UsersPage.jsx`)
1. **Page Name:** User Management (`/users`), Add New User (`/users/new`), User Detail (`/users/:id`)
2. **Route URL:** `/users`, `/users/new`, `/users/:id`
3. **Accessible Role:** `security_admin`
4. **Purpose:** View staff accounts, change user roles, activate/deactivate accounts, provision new users, and review the capability matrix.
5. **Why Required:** Staff lifecycle & RBAC governance (`Users`, `G1`, `UserDetail`, `G2`, `G3`).
6. **Visible Sections:**
   - `list`: Header (`New role` on Roles tab, `Add user`), 2 tabs (`Users`, `Roles & Permissions`), search bar, Users table + `Quick add user` card (or `Roles & Permissions` 12×7 table), Deactivate Modal (`G3`), New Role Modal (`G2`).
   - `new` (`G1`): Full-page Add New User form with role radio cards and active toggle.
   - `detail`: User avatar header (`Activate`/`Deactivate`), `Account status & role` card, `Recent activity` table, `Role masking summary` card, Deactivate Modal.
7. **Tables & Columns:**
   - Users: `User`, `Role` (inline `<select>`), `Branch`, `Active` (Toggle), `Actions` (`View`).
   - Roles & Permissions: `Capability` + 7 role columns.
   - User Detail Recent Activity: `When`, `Action`, `Result`.
8. **Buttons:** `Add user`, `New role`, tabs, `View`, `Deactivate user`/`Activate user`, `Create user`, `Cancel`, Modal buttons.
9. **Forms & Inputs:** Search input; Quick add form (`Full name`, `Bank email`, `Role` select, `Branch` select); Full add form (`Full name`, `Bank email`, 7 role radio cards, `Branch scope` select, `Activate account immediately` Toggle); New role modal (`Role name` input).
10. **Click Behavior:** Role dropdown & active toggle mutate `users` in `AppStateContext`; `New role` modal only triggers a toast and does not create a role.
11. **Displayed Data:** `INITIAL_USERS` (9 users), `ROLE_PERMISSION_MATRIX` (12 capabilities).
12. **Expected Backend Data:** `GET /users`, `POST /users`, `GET /users/:id`, `PATCH /users/:id`, `GET /rbac/capabilities`.
13. **Next Page:** `/users/new` -> `/users/:id` -> `/users`.
14. **Implementation Status:** **Mock / Simulated** (`New role` is UI-only toast).

---

## 17. Approved Datasets (`AnalystDatasetsPage.jsx`)
1. **Page Name:** Approved Datasets (`/datasets`) & Dataset Detail (`/datasets/:id`)
2. **Route URL:** `/datasets`, `/datasets/:id`
3. **Accessible Role:** `data_analyst`
4. **Purpose:** Show Data Analysts which datasets are cleared for SQL querying and which columns are Visible, Hashed, Partial, or Blocked.
5. **Why Required:** Self-service data catalog for analysts (`A2x`, `A3x`).
6. **Visible Sections:**
   - `list`: Header (`Open Query Workspace`), 3-column dataset cards grid.
   - `detail`: `Back` button, dataset header (`Open in Query Workspace`), `Schema & analyst masking rules` table.
7. **Tables & Columns (`detail`):** `Column`, `SQL Type`, `Analyst access`, `Notes`.
8. **Buttons:** `Open Query Workspace`, `Columns (N)`, `Query`, `Back to Approved Datasets`, `Open in Query Workspace`.
9. **Forms / Dropdowns:** None.
10. **Click Behavior:** Navigates to `/datasets/:id` or `/query?dataset=<name>`.
11. **Displayed Data:** `APPROVED_DATASETS` (3 static datasets).
12. **Expected Backend Data:** `GET /datasets`, `GET /datasets/:id`.
13. **Next Page:** `/datasets/:id`, `/query?dataset=<name>`.
14. **Implementation Status:** **Mock / Static Data**.

---

## 18. Query Workspace (`QueryWorkspacePage.jsx`)
1. **Page Name:** Query Workspace
2. **Route URL:** `/query` (supports `?dataset=<name>`)
3. **Accessible Role:** `data_analyst`
4. **Purpose:** Write and run read-only SQL queries against approved datasets with automatic dynamic masking, syntax checks, write-blocking, and access requests.
5. **Why Required:** Core Data Analyst workspace (`Query`, `E3`, `E4`, `E5`, `E6`).
6. **Visible Sections:** Header (`Save query`, `Run query`), simulated runner info banner, 3 tabs (`Editor`, `History`, `Saved queries`), split explorer + SQL editor + error banners (`E3`/`E4`/`E6`) + results table, `Request Access` modal, `Save Query` modal.
7. **Tables & Columns:**
   - Results table: dynamic columns from query result (`customer_ref` styled purple monospace).
   - History: `ID`, `SQL`, `Rows`, `Time`, `Status`, `Action` (`Open`).
   - Saved queries: `Name`, `SQL`, `Updated`, `Action` (`Load`).
8. **Buttons:** `Save query`, `Run query`, 3 tabs, column insert buttons, 3 guardrail test buttons (`Test blocked column (E6)`, `Test syntax error (E3)`, `Test write statement block (E4)`), `Clear`, `Run`, `Request access` (on E6 error), History `Open`, Saved `Load`, Modal buttons.
9. **Forms & Inputs:** Dataset selector `<select>`, SQL `<textarea>` with line numbers, `Filter results...` input, Request Access `Business justification` textarea, Save Query `Query title` input.
10. **Click Behavior:** `Run` calls `maskLensService.executeSqlQuery(sql, roleId, simulateSqlExecution)`, updates `execState`, prepends to `queryHistory`, and appends to `auditEvents`.
11. **Displayed Data:** `APPROVED_DATASETS`, `queryHistory`, `savedQueries`.
12. **Expected Backend Data:** `POST /queries/execute` (already in `api.js` with fallback), `GET /queries/history`, `GET /queries/saved`, `POST /queries/saved`, `POST /access-requests`.
13. **Next Page:** Stays on `/query`.
14. **Implementation Status:** **Partial / Simulated** (`POST /queries/execute` wired in `api.js`, falls back to `simulateSqlExecution`).

---

## 19. Explain My Mask (`ExplainMaskPage.jsx`)
1. **Page Name:** Explain My Mask
2. **Route URL:** `/explain`
3. **Accessible Role:** `teller`, `cso`, `branch_manager`, `data_analyst`, `security_admin`
4. **Purpose:** Transparency diagnostic explaining why a given column appears as Full, Partial, Hashed, or Redacted for any role.
5. **Why Required:** Helps staff understand masking rules and verify unclassified-column protection (`Explain`, `F1`, `F2`).
6. **Visible Sections:** Header, 4-selector control bar, conditional amber banner when column is `Unclassified`, `What <Role> sees` before/after card, `Why it was masked` 3-step explainer, `Same value, other roles` sidecard.
7. **Tables / Lists:** 7-role comparison list showing output format + badge for every role.
8. **Buttons:** None (only `<Link to="/classification">` shown to `security_admin` when unclassified).
9. **Dropdowns:** `Database` (`Core Banking`, `Loans`), `Table` (`public.customers`, `public.loan_applications`), `Column` (8 columns), `Viewing as` (7 roles).
10. **Click Behavior:** Changing dropdowns dynamically reads `classifications` and `policyMatrix` from `AppStateContext` + `DATA_TYPE_SAMPLES` to show live masking preview. *(Note: `Database` and `Table` dropdowns are cosmetic labels—they do not filter the `Column` list.)*
11. **Displayed Data:** Live `policyMatrix` & `classifications` + illustrative `DATA_TYPE_SAMPLES`.
12. **Expected Backend Data:** `GET /explain?db=&table=&column=&role=` (or computed from policies + classifications).
13. **Next Page:** `/classification` (Security Admin only when column is unclassified).
14. **Implementation Status:** **Simulated / Reactive** (reads live in-memory policy matrix).

---

## 20. Audit & Verification (`AuditPage.jsx`)
1. **Page Name:** Audit & Verification (`/audit`) & Event Detail (`/audit/:id`)
2. **Route URL:** `/audit`, `/audit/:id`
3. **Accessible Role:** `auditor`, `security_admin`
4. **Purpose:** Search/filter immutable audit logs, inspect individual query/policy trails, and run baseline vs current row-count integrity verification.
5. **Why Required:** Core compliance & tamper-detection screen (`Audit`, `AuditEvent`, `F3`, `F4`, `F5`).
6. **Visible Sections:**
   - `main`: Header (`Run verification`, `Export CSV`), 4 KPIs, 2 tabs (`Audit log`, `Verification`).
     - `Audit log` tab: search + 4 status filter pills + events table + selected event preview card + `Verify original records` card (`Check now`, `Simulate mismatch (F4)`).
     - `Verification` tab: Green `Passed` (`F3`) or Red `Differences found` (`F4`) banner + `Baseline vs. current record counts` table.
   - `detail` (`/audit/:id`): Back button, header, 5-KPI bar (`Type`, `Actor`, `Rows returned`, `Duration`, `Branch`), `Statement / Action payload`, `Masking applied` table, `Event trail` timeline.
7. **Tables & Columns:**
   - Audit log: `ID`, `Who`, `Summary`, `Status`, `When`.
   - Verification: `Database`, `Table`, `Baseline rows`, `Current rows`, `Result`.
   - Detail Masking applied: `Column`, `Data type`, `Rule enforced`.
8. **Buttons:** `Run verification`, `Export CSV` (toast only), tabs, status filter pills (`All`, `Allowed`, `Rejected`, `Updated`), `Check now`, `Simulate mismatch (F4)`, `Test difference alert (F4)`, `Report incident` (toast only), `Back to Audit & Verification`.
9. **Forms & Inputs:** Search input.
10. **Click Behavior:** Clicking `Run verification` / `Check now` / `Simulate mismatch` calls `maskLensService.verifyDatabaseIntegrity(diffMode)` and switches to `Verification` tab.
11. **Displayed Data:** `auditEvents`, `VERIFICATION_BASELINE_TABLES`, `VERIFICATION_DIFF_TABLES`.
12. **Expected Backend Data:** `GET /audit/events`, `GET /audit/events/:id`, `GET /audit/events/export`, `POST /audit/verify` (wired in `api.js` with fallback), `POST /audit/incidents`.
13. **Next Page:** `/audit/:id` <-> `/audit`.
14. **Implementation Status:** **Partial / Simulated** (`POST /audit/verify` wired with fallback; `Export CSV` & `Report incident` are toast-only).

---

## 21. Access History (`AccessHistoryPage` in `AuditorPages.jsx`)
1. **Page Name:** Access History
2. **Route URL:** `/access-history`
3. **Accessible Role:** `auditor`
4. **Purpose:** Dedicated searchable log of who accessed which target and when.
5. **Why Required:** Auditor view focused on user-target access traceability (`U2`).
6. **Visible Sections:** Header, search bar, access history table.
7. **Tables & Columns:** `Event` (links to `/audit/:id`), `User`, `Role`, `Target`, `Status`, `When`.
8. **Buttons / Dropdowns:** None (search input only).
9. **Click Behavior:** Typing filters `auditEvents`; clicking Event ID opens `/audit/:id`.
10. **Displayed Data:** `auditEvents` from `AppStateContext`.
11. **Expected Backend Data:** `GET /audit/access-history`.
12. **Next Page:** `/audit/:id`.
13. **Implementation Status:** **Mock / Simulated** (reads in-memory `auditEvents`).

---

## 22. Compliance Reports (`ComplianceReportsPage` in `AuditorPages.jsx`)
1. **Page Name:** Compliance Reports
2. **Route URL:** `/compliance-reports`
3. **Accessible Role:** `auditor`
4. **Purpose:** Generate and download regulatory compliance PDF reports.
5. **Why Required:** Regulatory evidence packaging (`U3`).
6. **Visible Sections:** Header, 2-column layout (`Generated reports` table + `Generate report` form).
7. **Tables & Columns:** `ID`, `Title`, `Period`, `Generated`, `Download`.
8. **Buttons:** `PDF` download button per row (toast only), `Generate signed PDF`.
9. **Forms & Inputs:** `Report name` text input, `Period` select (`Dec 2026`, `Q4 2026`, `FY 2026`).
10. **Click Behavior:** Submitting adds a mock `RPT-2026-XX` entry to `reports` in `AppStateContext`. Clicking `PDF` shows a toast (`Downloaded ...pdf`) without downloading an actual file.
11. **Displayed Data:** `COMPLIANCE_REPORTS` (3 initial reports).
12. **Expected Backend Data:** `GET /compliance/reports`, `POST /compliance/reports`, `GET /compliance/reports/:id/download`.
13. **Next Page:** Stays on `/compliance-reports`.
14. **Implementation Status:** **Mock / Simulated**.

---

## 23. Customer Lookup (`TellerLookupPage.jsx`)
1. **Page Name:** Customer Lookup
2. **Route URL:** `/customer-lookup` (supports `?q=<search>`)
3. **Accessible Role:** `teller`
4. **Purpose:** Search Chennai Main branch customers, inspect masked fields, and request temporary full view of Aadhaar or Card number.
5. **Why Required:** Teller front-desk workspace (`T2`, `T3`).
6. **Visible Sections:** Header (`Explain My Mask`), search + branch selector bar, split left `Matches` list + right masked customer record, `Request Access` Modal (`T3`).
7. **Tables / Lists:** 9-field masked profile list (`Account number`, `Available balance`, `Aadhaar`, `PAN`, `Card number`, `Phone`, `Email`, `Date of birth`, `Address`).
8. **Buttons:** `Explain My Mask`, match list buttons, `Request full view` (on `Aadhaar` and `Card number`), Modal `Cancel` & `Send request`.
9. **Forms & Inputs:** Search `<input>`, Branch `<select>` (`Chennai Main`, `Mumbai Fort (Restricted)`), Modal `Duration` select (`15 minutes`, `1 hour`, `End of shift`) and `Reason` textarea.
10. **Click Behavior:** Switching branch to `Mumbai Fort` immediately navigates to `/out-of-branch-blocked`. Submitting `Send request` creates a pending request in `accessRequests`.
11. **Displayed Data:** `TELLER_CUSTOMERS` (3 hardcoded Chennai Main customers).
12. **Expected Backend Data:** `GET /customers/lookup?q=&branch=`, `POST /access-requests`.
13. **Next Page:** `/explain`, `/out-of-branch-blocked`.
14. **Implementation Status:** **Mock / Simulated**.

---

## 24. Customer Profiles (`CustomerProfilesPage` in `CsoPages.jsx`)
1. **Page Name:** Customer Profiles
2. **Route URL:** `/customer-profiles`
3. **Accessible Role:** `cso`
4. **Purpose:** View customer contact and KYC details with Aadhaar & Card number permanently redacted.
5. **Why Required:** CSO verification screen (`CS2`).
6. **Visible Sections:** Header, search bar, left customer selector list + right 6-card grid (`Phone`, `Email`, `PAN`, `Aadhaar`, `Card number`, `Address`).
7. **Buttons:** Customer selector buttons.
8. **Forms & Inputs:** Search `<input>`.
9. **Click Behavior:** Filters and switches selected customer card.
10. **Displayed Data:** `TELLER_CUSTOMERS` with Aadhaar & Card hardcoded as `•••••••• (Redacted)`.
11. **Expected Backend Data:** `GET /customers/profiles?q=`.
12. **Next Page:** Stays on `/customer-profiles`.
13. **Implementation Status:** **Mock / Static Data**.

---

## 25. Complaints (`ComplaintsPage` in `CsoPages.jsx`)
1. **Page Name:** Complaints
2. **Route URL:** `/complaints`
3. **Accessible Role:** `cso`
4. **Purpose:** Manage customer service tickets, update ticket status, log new complaints, and add case notes.
5. **Why Required:** CSO ticket workbench (`CS3`).
6. **Visible Sections:** Header (`New complaint`), split left ticket list + right ticket detail/notes panel, `Log customer complaint` Modal.
7. **Buttons:** `New complaint`, ticket selector buttons, `Add note`, Modal `Cancel` & `Create ticket`.
8. **Forms & Inputs:** Status `<select>` (`Open`, `In Progress`, `Resolved`), `Add case note` textarea; Modal `Customer` select & `Subject` input.
9. **Click Behavior:** Updates `complaints` in `AppStateContext`. *(Note: note attribution hardcodes `[Meera Joshi]` rather than `currentUser.userName`.)*
10. **Displayed Data:** `INITIAL_COMPLAINTS` (3 tickets).
11. **Expected Backend Data:** `GET /complaints`, `POST /complaints`, `PATCH /complaints/:id`.
12. **Next Page:** Stays on `/complaints`.
13. **Implementation Status:** **Mock / Simulated**.

---

## 26. Branch Reports (`BranchReportsPage` in `BranchManagerPages.jsx`)
1. **Page Name:** Branch Reports
2. **Route URL:** `/branch-reports`
3. **Accessible Role:** `branch_manager`
4. **Purpose:** View Chennai Main compliance metrics and export branch report CSV.
5. **Why Required:** Branch Manager reporting (`M2`).
6. **Visible Sections:** Header (Branch selector + `Export CSV`), branch-scope info banner, metrics table.
7. **Tables & Columns:** `Metric`, `Today`, `Last 7 days`, `Status`.
8. **Buttons:** `Export CSV` (toast only).
9. **Dropdowns:** `Branch selector` (`Chennai Main (Assigned)`, `Bengaluru South (Other branch)`).
10. **Click Behavior:** Selecting `Bengaluru South` navigates to `/out-of-branch-blocked`.
11. **Displayed Data:** Hardcoded `reportRows` (4 rows).
12. **Expected Backend Data:** `GET /branches/:branchId/reports`, `GET /branches/:branchId/reports/export`.
13. **Next Page:** `/out-of-branch-blocked`.
14. **Implementation Status:** **Mock / UI Only**.

---

## 27. Staff Activity (`StaffActivityPage` in `BranchManagerPages.jsx`)
1. **Page Name:** Staff Activity
2. **Route URL:** `/staff-activity`
3. **Accessible Role:** `branch_manager`
4. **Purpose:** Monitor lookup counts and blocked attempts for staff in Chennai Main.
5. **Why Required:** Branch Manager oversight (`M3`).
6. **Visible Sections:** Header (status filter `<select>`), Staff Activity table.
7. **Tables & Columns:** `Staff member`, `Role`, `Lookups`, `Blocked`, `Last active`, `Status`.
8. **Dropdowns:** Status filter (`All`, `Active`, `Flagged`, `Inactive`).
9. **Displayed Data:** `BRANCH_STAFF_ACTIVITY` (4 rows).
10. **Expected Backend Data:** `GET /branches/:branchId/staff-activity`.
11. **Next Page:** Stays on `/staff-activity`.
12. **Implementation Status:** **Mock / Static Data**.

---

## 28. Out-of-Branch Blocked (`OutOfBranchBlockedPage` in `BranchManagerPages.jsx`) & Access Denied (`AccessDeniedView` in `SharedUI.jsx`)
1. **Page Names:**
   - `OutOfBranchBlockedPage` (`/out-of-branch-blocked`) — Accessible to `branch_manager`, `teller`, `cso`.
   - `AccessDeniedView` (rendered dynamically by `ProtectedRoute` on any unauthorized route) — Shown to any role lacking route permission.
2. **Purpose:** Enforce branch scope boundaries (`M4`) and RBAC route boundaries (`A5`).
3. **Visible Sections:** Centered card with red Shield icon, explanation text, and recovery CTA buttons (`Return to Chennai Main Overview` on `M4`; `Go to Overview` + `Request access` -> `/help` on `A5`).
4. **Expected Backend Data:** Server-side `403 Forbidden` enforcement + automatic audit log entry (`ACC-*`) whenever a user attempts cross-branch or unauthorized endpoint access. *(Currently, visiting `/out-of-branch-blocked` does NOT append an audit event in `AppStateContext`.)*
5. **Implementation Status:** **UI Only / Client-Side Guard**.
