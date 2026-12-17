# MaskLens — Complete Page & Route Inventory

Verified directly against `src/routes/AppRoutes.jsx` (37 `<Route>` declarations), `src/permissions/rbac.js` (`ROUTE_PERMISSIONS` with 25 base route keys), and all 24 files (28 exported page components) inside `src/pages/`.

---

## 1. Complete Route Table (`src/routes/AppRoutes.jsx`)

| # | Route Path | Base Guard Key | Page Component (`File`) | Accessible Roles | Notes / Sub-Views |
|---|---|---|---|---|---|
| 1 | `/login` | Public (no AuthGate) | `LoginPage` (`LoginPage.jsx`) | Unauthenticated / All | 3 modes: `login`, `forgot`, `2fa`. Redirects to `/overview` if already authenticated. |
| 2 | `/` | Redirect | `<Navigate>` | All | Redirects to `/overview` if authenticated, else `/login`. |
| 3 | `/overview` | `/overview` | `OverviewPage` (`OverviewPage.jsx`) | All 7 roles | Renders 7 distinct role-specific dashboards inside one component. |
| 4 | `/notifications` | `/notifications` | `NotificationsPage` (`NotificationsPage.jsx`) | All 7 roles | Tabs: `All`, `Unread`, `Security`, `System`. |
| 5 | `/help` | `/help` | `HelpCenterPage` (`HelpCenterPage.jsx`) | All 7 roles | Searchable 6-card guide grid + Support/Tour banner. |
| 6 | `/settings` | `/settings` | `SettingsPage` (`SettingsPage.jsx`) | All 7 roles | 6 tabs: `Profile`, `Security`, `Preferences`, `Database configuration`, `Audit configuration`, `Notifications`. |
| 7 | `/navigation-matrix` | `/navigation-matrix` | `NavMatrixPage` (`NavMatrixPage.jsx`) | `security_admin`, `auditor` | Read-only 12×7 role-navigation visibility table. |
| 8 | `/explain` | `/explain` | `ExplainMaskPage` (`ExplainMaskPage.jsx`) | `teller`, `cso`, `branch_manager`, `data_analyst`, `security_admin` | Interactive 4-selector masking explainer + role comparison. |
| 9 | `/connections` | `/connections` | `ConnectionsPage` (`ConnectionsPage.jsx`) | `dba` | List + filters + Quick Add Drawer + Remove Modal + Empty state + Recently Removed. |
| 10 | `/connections/new` | `/connections` | `ConnectionWizardPage` (`mode="add"`) (`ConnectionWizardPage.jsx`) | `dba` | 3-column add-connection wizard with connection test & simulated timeout. |
| 11 | `/connections/:id` | `/connections` | `ConnectionDetailPage` (`ConnectionDetailPage.jsx`) | `dba` | 4 tabs: `Overview`, `Schemas and tables`, `Scan history`, `Settings` + Remove Modal. |
| 12 | `/connections/:id/edit` | `/connections` | `ConnectionWizardPage` (`mode="edit"`) (`ConnectionWizardPage.jsx`) | `dba` | Reuses wizard pre-populated with existing connection fields. |
| 13 | `/discovery` | `/discovery` | `DiscoveryPage` (`DiscoveryPage.jsx`) | `dba` | 6 internal `viewMode` states: `tree`, `empty` (C1), `scanning` (C2), `summary` (C3), `table`, `column` (C4). |
| 14 | `/database-health` | `/database-health` | `DatabaseHealthPage` (`DatabaseHealthPage.jsx`) | `dba` | 3 DB selector cards + 24h SVG polyline chart + Incidents table. |
| 15 | `/classification` | `/classification` | `ClassificationPage` (`ClassificationPage.jsx`) | `security_admin` | 3 tabs (`Pending`, `Approved`, `Rejected`), Edit Modal (D2), Reject Modal (D3), Classify Full-Page View (D4). |
| 16 | `/policies` | `/policies` | `PoliciesPage` (`view="matrix"`) (`PoliciesPage.jsx`) | `security_admin` | 8×7 Role-by-Data-Type matrix + inline cell editor + immutable rules. |
| 17 | `/policies/new` | `/policies` | `PoliciesPage` (`view="create"`) (`PoliciesPage.jsx`) | `security_admin` | 3-step policy creation form + live preview card. |
| 18 | `/policies/:id` | `/policies` | `PoliciesPage` (`view="detail"`) (`PoliciesPage.jsx`) | `security_admin` | Policy detail, before/after preview, covered columns, history, Delete Modal (E2). |
| 19 | `/security-monitoring` | `/security-monitoring` | `SecurityMonitoringPage` (`SecurityMonitoringPage.jsx`) | `security_admin` | 4 KPIs + Alerts table + 7-day rejected attempts SVG bar chart. |
| 20 | `/access-requests` | `/access-requests` | `AccessRequestsPage` (`AccessRequestsPage.jsx`) | `security_admin` | Pending/decided temporary access requests table + rules sidebar. |
| 21 | `/users` | `/users` | `UsersPage` (`view="list"`) (`UsersPage.jsx`) | `security_admin` | 2 tabs (`Users`, `Roles & Permissions`), Quick Add User form, Deactivate Modal, New Role Modal. |
| 22 | `/users/new` | `/users` | `UsersPage` (`view="new"`) (`UsersPage.jsx`) | `security_admin` | Full-page Add New User form (G1). |
| 23 | `/users/:id` | `/users` | `UsersPage` (`view="detail"`) (`UsersPage.jsx`) | `security_admin` | User detail card, recent activity, role masking summary, Deactivate Modal. |
| 24 | `/datasets` | `/datasets` | `AnalystDatasetsPage` (`mode="list"`) (`AnalystDatasetsPage.jsx`) | `data_analyst` | 3-card grid of approved datasets. |
| 25 | `/datasets/:id` | `/datasets` | `AnalystDatasetsPage` (`mode="detail"`) (`AnalystDatasetsPage.jsx`) | `data_analyst` | Dataset column schema and analyst access badges (`Visible`, `Hashed`, `Partial`, `Blocked`). |
| 26 | `/query` | `/query` | `QueryWorkspacePage` (`QueryWorkspacePage.jsx`) | `data_analyst` | 3 tabs (`Editor`, `History`, `Saved queries`), Request Access Modal, Save Query Modal, E3/E4/E6 error banners. |
| 27 | `/audit` | `/audit` | `AuditPage` (`mode="main"`) (`AuditPage.jsx`) | `auditor`, `security_admin` | 2 tabs (`Audit log`, `Verification` F3/F4) + event preview card. |
| 28 | `/audit/:id` | `/audit` | `AuditPage` (`mode="detail"`) (`AuditPage.jsx`) | `auditor`, `security_admin` | Event KPI strip, SQL/action payload, masked columns table, event trail. |
| 29 | `/access-history` | `/access-history` | `AccessHistoryPage` (`AuditorPages.jsx`) | `auditor` | Searchable table of all `auditEvents` linking to `/audit/:id`. |
| 30 | `/compliance-reports` | `/compliance-reports` | `ComplianceReportsPage` (`AuditorPages.jsx`) | `auditor` | Generated reports table + Generate Report form. |
| 31 | `/customer-lookup` | `/customer-lookup` | `TellerLookupPage` (`TellerLookupPage.jsx`) | `teller` | Split match list + masked customer details + Request Access Modal (T3). |
| 32 | `/customer-profiles` | `/customer-profiles` | `CustomerProfilesPage` (`CsoPages.jsx`) | `cso` | Split customer list + 6-card masked/redacted profile grid. |
| 33 | `/complaints` | `/complaints` | `ComplaintsPage` (`CsoPages.jsx`) | `cso` | Split complaint ticket list + status dropdown + case notes + New Complaint Modal. |
| 34 | `/branch-reports` | `/branch-reports` | `BranchReportsPage` (`BranchManagerPages.jsx`) | `branch_manager` | Branch selector (triggers out-of-branch guard) + CSV export + compliance table. |
| 35 | `/staff-activity` | `/staff-activity` | `StaffActivityPage` (`BranchManagerPages.jsx`) | `branch_manager` | Status filter + staff lookup/blocked counts table. |
| 36 | `/out-of-branch-blocked` | `/out-of-branch-blocked` | `OutOfBranchBlockedPage` (`BranchManagerPages.jsx`) | `branch_manager`, `teller`, `cso` | Branch boundary violation block screen (`M4`). |
| 37 | `*` | Fallback | `<Navigate>` | All | Wildcard catch-all redirecting to `/overview` (if authenticated) or `/login`. |

---

## 2. System-Level Special Views & Global Modals (Not Separate Routes)
- **`AccessDeniedView` (`src/components/ui/SharedUI.jsx`)** — Rendered by `ProtectedRoute` whenever `canAccessRoute(roleId, path)` returns `false` (matches artboard `A5`). Shows role name, `Go to Overview` button, and `Request access` button (navigates to `/help`).
- **`SearchCommandModal` (`src/components/ui/SharedUI.jsx`)** — Global `Ctrl+K` / `Cmd+K` or topbar search modal rendered inside `AppLayout.jsx`. Searches role navigation screens, and conditionally connections/columns/users for `dba` and `security_admin`.
- **Toast Container (`src/context/ToastContext.jsx`)** — Fixed top-right notification stack rendered globally at root level.
- **Note on `ProtectedRoute` Prefix Matching (`src/permissions/rbac.js`):** `canAccessRoute` checks only the first path segment (`'/' + path.split('/')[1]`). Therefore, sub-routes like `/connections/:id`, `/policies/:id`, `/users/:id`, `/datasets/:id`, and `/audit/:id` inherit their parent prefix permissions. Also note: if an unknown path were passed to `canAccessRoute`, line 263 returns `true` (`if (!allowed) return true;`), though `AppRoutes.jsx` catches unknown URLs with `*` before `ProtectedRoute` runs.
