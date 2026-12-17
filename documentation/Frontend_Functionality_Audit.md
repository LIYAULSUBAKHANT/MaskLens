# MaskLens — Frontend Functionality Audit

## 1. Test & Inspection Methodology
- **Static & Code Audit:** Read all 43 files in `Masklens-Frontend/src/` plus `package.json`, `vite.config.js`, `.env.example`, `README.md`, `index.html`.
- **Build & Runtime Verification:**
  - `npm install` succeeded cleanly.
  - `npm run dev` serving at `http://localhost:5173/` returned HTTP `200 OK`.
  - Production build (`vite build`) transformed 131 modules and succeeded in `1.16s` with zero build errors.
  - Node ESM verification verified `RBAC` (`7` roles, `25` permission keys, `canAccessRoute('teller', '/users') === false`) and all 5 branches of `simulateSqlExecution`.
- **Limitation:** Interactive live browser click testing via Chrome DevTools could not execute because Chrome remote debugging (`DevToolsActivePort`) was unavailable on the host. Therefore, runtime behavior is classified from direct source inspection + build/module verification.

---

## 2. Page-by-Page Classification Table

| Page / Module | Route(s) | Classification | Details |
|---|---|---|---|
| **Router & RBAC Shell** (`AppRoutes`, `ProtectedRoute`, `AppLayout`) | All | **WORKING** (Client-side) | 37 routes, role sidebar filtering, `AccessDeniedView`, `Ctrl+K` command search, mobile drawer, toast stack. |
| **Login & 2FA** (`LoginPage`) | `/login` | **MOCK / SIMULATED** | Demo role dropdown, hardcoded `123456` OTP, `Quick demo sign in`, forgot-password toast. `Remember me` & footer buttons are **UI ONLY**. |
| **Overview Dashboard** (`OverviewPage`) | `/overview` | **MOCK / SIMULATED** | 7 role views render; Security Admin `Approve`/`Reject` mutate state; many KPIs are hardcoded numbers. |
| **Database Connections** (`ConnectionsPage`, `Wizard`, `Detail`) | `/connections*` | **PARTIALLY WORKING** (API wired) / **MOCK** | `testDatabaseConnection` calls `POST /connections/test` with fallback; add/edit/remove/restore/scan work in memory; added connections use synthetic schemas. |
| **Data Discovery** (`DiscoveryPage`) | `/discovery` | **MOCK / SIMULATED** | Animated 6-step scan; table/column drill-downs; `tablesForDb` bug ignores DB dropdown; column detail hardcodes Aadhaar previews. |
| **Database Health** (`DatabaseHealthPage`) | `/database-health` | **UI ONLY / MOCK** | DB cards switch static SVG series; `Run health check` is toast-only. |
| **Classification Review** (`ClassificationPage`) | `/classification` | **MOCK / SIMULATED** | Tabs, search, DB filter, bulk/single approve, edit modal, reject modal, `dob` classify flow work in memory; hardcoded `+47`/`+2` offsets; `Credit card` vs `Card number` mismatch. |
| **Masking Policies** (`PoliciesPage`) | `/policies*` | **MOCK / SIMULATED** | Interactive 8×7 matrix, live preview, create policy, detail view, delete modal work in memory; delete doesn't revert matrix cell. |
| **Security Monitoring** (`SecurityMonitoringPage`) | `/security-monitoring` | **UI ONLY / MOCK** | Only `waitingCount` is live; alerts, KPIs (`13`, `2`, `1`), and SVG chart are hardcoded. |
| **Access Requests** (`AccessRequestsPage`) | `/access-requests` | **PARTIALLY WORKING (Mock)** | Approve/Deny updates status & logs audit; **NOT IMPLEMENTED**: approval never unlocks masked data for requester. |
| **User Management** (`UsersPage`) | `/users*` | **MOCK / SIMULATED** | Search, add user, role change, activate/deactivate work in memory; `New role` modal is **UI ONLY** (toast only). |
| **Approved Datasets** (`AnalystDatasetsPage`) | `/datasets*` | **MOCK / SIMULATED** | Static `APPROVED_DATASETS` cards and schema detail table. |
| **Query Workspace** (`QueryWorkspacePage`) | `/query` | **PARTIALLY WORKING** (API wired) / **SIMULATED** | Calls `POST /queries/execute` with fallback to `simulateSqlExecution`; history/saved/request modal work in memory; dataset dropdown doesn't update SQL; ignores `policyMatrix`. |
| **Explain My Mask** (`ExplainMaskPage`) | `/explain` | **MOCK / SIMULATED** | Reads live `policyMatrix` & `classifications`, but `Database` and `Table` dropdowns are cosmetic. |
| **Audit & Verification** (`AuditPage`) | `/audit*` | **PARTIALLY WORKING** (API wired) / **MOCK** | Calls `POST /audit/verify` with fallback; search, status filters, detail trail work in memory; `Export CSV` & `Report incident` are **UI ONLY** (toast only). |
| **Access History** (`AccessHistoryPage`) | `/access-history` | **MOCK / SIMULATED** | Searches live in-memory `auditEvents`. |
| **Compliance Reports** (`ComplianceReportsPage`) | `/compliance-reports` | **MOCK / UI ONLY** | Generates mock report row in memory; `PDF` button is **UI ONLY** (toast, no download). |
| **Teller Lookup** (`TellerLookupPage`) | `/customer-lookup` | **MOCK / SIMULATED** | Searches 3 static Chennai customers; branch switch triggers block page; request modal submits to `accessRequests`. |
| **CSO Profiles & Complaints** (`CsoPages`) | `/customer-profiles`, `/complaints` | **MOCK / SIMULATED** | Profiles are static; Complaints CRUD & notes work in memory (hardcodes `[Meera Joshi]` on notes). |
| **Branch Manager Pages** (`BranchManagerPages`) | `/branch-reports`, `/staff-activity`, `/out-of-branch-blocked` | **UI ONLY / MOCK** | `Export CSV` is toast-only; branch switch triggers `/out-of-branch-blocked` without writing audit log. |
| **Notifications** (`NotificationsPage`) | `/notifications` | **MOCK / SIMULATED** | Filter tabs & mark-read work in memory; notifications aren't filtered by role. |
| **Help Center** (`HelpCenterPage`) | `/help` | **UI ONLY** | Static guide cards; `Email support` & `Start the product tour` are toast/navigation only. |
| **Navigation Matrix** (`NavMatrixPage`) | `/navigation-matrix` | **UI ONLY** | Static 12×7 table. |
| **Settings** (`SettingsPage`) | `/settings` | **UI ONLY / MOCK** | Saves to React state + toast; missing role guards on Security & Audit tabs; settings don't affect runtime behavior. |

---

## 3. Audit Findings Checklist
- **Broken / Unused Code:**
  - `Pagination` component in `SharedUI.jsx` is exported but never used anywhere.
  - `lucide-react` is in `package.json` but unused (`Icons.jsx` uses custom SVGs).
  - `OverviewPage.jsx` line 23 destructures `showToast: _unused` from `useAppState()` (which doesn't have `showToast`).
- **Missing Validation / Edge Cases:**
  - Login accepts any non-empty password.
  - `ConnectionWizardPage` and `ConnectionsPage` Drawer do not validate port numeric range (`1–65535`) or host format, and allow saving without passing `Test connection`.
  - `PoliciesPage` (`create`) allows duplicate named policies without conflict checks.
  - `UsersPage` only checks `email.includes('@')` (no duplicate email check, no proper email regex).
- **Missing Loading & Error States:**
  - Most pages assume synchronous in-memory data; only `ConnectionsPage` Drawer, `ConnectionWizardPage`, `QueryWorkspacePage`, and `AuditPage` Verification have loading (`testing`/`running`/`verifying`) states.
  - `executeWithDemoFallback` in `api.js` silently swallows API errors whenever `VITE_USE_MOCK_FALLBACK !== 'false'`, and `QueryWorkspacePage`/`ConnectionsPage`/`AuditPage` do not wrap `maskLensService` calls in `try/catch` if `VITE_USE_MOCK_FALLBACK=false`!
- **Inconsistent Navigation / Role Access:**
  - `README.md` describes a sidebar role switcher that is missing from `AppLayout.jsx`.
  - `NotificationsPage` and `HelpCenterPage` contain links to role-restricted pages (e.g., `/classification`, `/connections`, `/discovery`) even when viewed by a Teller or Analyst, leading to `AccessDeniedView`.
  - `SettingsPage` lets any role edit Security and Audit tabs despite `rbac.js` restricting `canEditAuditSettings` to `security_admin`.
