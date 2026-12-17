# MaskLens — Project Structure Explanation

## 1. Repository Root (`Masklens-Frontend/`)

| File / Folder | Purpose |
|---|---|
| `.env.example` | Sample environment config (`VITE_API_BASE_URL=http://localhost:8080/api/v1`, `VITE_USE_MOCK_FALLBACK=true`). No `.env` file exists in the repo by default. |
| `.gitignore` | Ignores `node_modules/`, `dist/`, `dist-ssr/`, `.env*`, `*.zip`, `*.log`, OS files. |
| `README.md` | Project overview, prerequisites (Node 18+), quick start commands, env vars, and descriptions of the 7 roles. *(Note: mentions a sidebar "Preview as another role" switcher, which does not exist in `AppLayout.jsx`.)* |
| `index.html` | HTML entry template; loads Google Fonts (`IBM Plex Mono` & `Public Sans`) and mounts `/src/main.jsx` into `#root`. |
| `package.json` | Dependencies: `react` (`^18.3.1`), `react-dom` (`^18.3.1`), `react-router-dom` (`^6.28.0`), `axios` (`^1.7.9`), `lucide-react` (`^0.468.0` — installed though `Icons.jsx` defines custom SVGs instead). DevDependencies: `vite` (`^6.0.3`), `@vitejs/plugin-react` (`^4.3.4`). |
| `package-lock.json` | Locked npm dependency tree (94 packages installed). |
| `vite.config.js` | Configures `@vitejs/plugin-react` and dev server port `5173` (`open: false`). |
| `src/` | All application source code (43 `.js`/`.jsx` files + 1 CSS file). |

---

## 2. Complete `src/` Directory Inventory

### Entry & Root
- `src/main.jsx` — Imports `App` and `src/styles/masklens.css`, renders inside `<React.StrictMode>`.
- `src/App.jsx` — Wraps the app in `<BrowserRouter>`, `<ToastProvider>`, `<AuthProvider>`, `<AppStateProvider>`, and `<AppRoutes />`.

### Routing & RBAC
- `src/routes/AppRoutes.jsx` — Defines 37 `<Route>` entries, `AuthGate` (redirects unauthenticated users to `/login` and wraps authenticated pages in `AppLayout`), and `wrap(path, element)` (wraps with `ProtectedRoute`).
- `src/permissions/rbac.js` — Defines `ROLES`, `ROLE_META`, `ROLE_LIST`, `getRoleNavigation()`, `ROUTE_PERMISSIONS`, `ACTION_CAPABILITIES`, `canAccessRoute()`, and `getRouteDisplayName()`.

### Context & State Management (`src/context/`)
- `src/context/AuthContext.jsx` — Manages authentication state (`isAuthenticated`, `pendingTwoFactor`, `roleId`, `environment`, `orgName`, `currentUser`), `beginSignIn`, `verifyTwoFactor`, `switchRole`, `setEnvironment`, `signOut`. Persists session to `sessionStorage` under key `masklens_auth_session`.
- `src/context/AppStateContext.jsx` — Holds all mutable application domain state in React `useState` hooks initialized from `src/data/mock*.js`:
  - `connections`, `removedConnections` (`addConnection`, `updateConnection`, `removeConnection`, `restoreConnection`)
  - `classifications`, `pendingClassificationCount` (`toggleClassificationSelect`, `approveClassification`, `approveSelectedClassifications`, `updateClassification`, `rejectClassification`, `revokeClassification`)
  - `policyMatrix`, `customPolicies` (`updatePolicyCell`, `addCustomPolicy`, `deleteCustomPolicy`)
  - `users` (`addUser`, `updateUser`)
  - `notifications`, `unreadNotificationCount` (`markAllNotificationsRead`, `markNotificationRead`)
  - `queryHistory`, `savedQueries` (exposed with setters)
  - `auditEvents` (`appendAudit`)
  - `accessRequests` (`createAccessRequest`, `decideAccessRequest`)
  - `complaints` (`setComplaints`), `reports` (`setReports`), `settings` (`setSettings`)
- `src/context/ToastContext.jsx` — Global toast queue (`showToast(message, { type, actionLabel, onAction, duration })`, `removeToast`). Default duration is `4200ms`. Supports optional Undo action buttons.

### Layout & Reusable Components (`src/layouts/`, `src/components/`)
- `src/layouts/AppLayout.jsx` — Renders the persistent app shell:
  - Left 252px sidebar (MaskLens logo, `First National Bank` + `Production`/`UAT Staging` environment switcher, role-specific navigation links with pending badge on Classification Review, red `Sign out` button, bottom signed-in user card).
  - Top bar (mobile drawer toggle, breadcrumb `MaskLens / <Page Title>`, role pill, global `Search tables, columns, users` trigger (`Ctrl K`), Notifications bell with unread red dot, Help `?` button).
  - `<main className="ml-content">` and `<SearchCommandModal>`.
- `src/components/ProtectedRoute.jsx` — Calls `canAccessRoute(roleId, path)`. If false, renders `<AccessDeniedView />`.
- `src/components/Icons.jsx` — 29 custom inline SVG icon components (`MaskLensLogo`, `HomeIcon`, `ShieldIcon`, etc.) and `NAV_ICONS` lookup map. *(Note: `lucide-react` is listed in `package.json` but not imported anywhere.)*
- `src/components/ui/SharedUI.jsx` — 9 reusable UI primitives:
  - `Modal`, `Drawer`, `Toggle`, `Checkbox`, `StatusDot`, `MaskBadge`, `Pagination` *(defined but never imported/used on any page)*, `SearchCommandModal`, `AccessDeniedView`.

### API Service (`src/services/`)
- `src/services/api.js` — Creates `apiClient` (`axios.create` with `baseURL: API_BASE_URL || '/api/v1'`, `timeout: 4500`), attaches `Authorization: Bearer <masklens_token>` from `sessionStorage` if present, provides `executeWithDemoFallback()`, and exports `maskLensService` with 3 methods: `testDatabaseConnection`, `executeSqlQuery`, `verifyDatabaseIntegrity`.

### Mock Data (`src/data/`)
- `src/data/mockAudit.js` — `INITIAL_AUDIT_EVENTS` (5 events), `VERIFICATION_BASELINE_TABLES` (4 tables), `VERIFICATION_DIFF_TABLES` (4 tables with 2 mismatches), `INITIAL_ACCESS_REQUESTS` (2 pending), `TELLER_CUSTOMERS` (3 Chennai Main customers), `INITIAL_COMPLAINTS` (3 tickets), `BRANCH_STAFF_ACTIVITY` (4 staff), `COMPLIANCE_REPORTS` (3 reports).
- `src/data/mockClassifications.js` — `PII_CATEGORIES` (11 categories), `INITIAL_CLASSIFICATIONS` (17 items: 9 Pending, 6 Approved, 2 Rejected).
- `src/data/mockConnections.js` — `INITIAL_CONNECTIONS` (Core Banking PostgreSQL, Loans MySQL, Branch Local SQLite), `DB_HEALTH_SERIES` (12-point latency arrays), `DB_INCIDENTS` (3 incidents).
- `src/data/mockDiscovery.js` — `DISCOVERY_TABLES` (3 tables with column metadata & evidence), `SCAN_NEW_COLUMNS` (5 new columns).
- `src/data/mockPolicies.js` — `MATRIX_ROLES` (7 roles), `DATA_TYPE_SAMPLES` (8 PII types with `raw`, `Full`, `Partial`, `Hashed`, `Redacted`), `INITIAL_POLICY_MATRIX` (8 rows × 7 roles), `INITIAL_CUSTOM_POLICIES` (2 named policies), `IMMUTABLE_SYSTEM_RULES` (4 rules).
- `src/data/mockQueries.js` — `APPROVED_DATASETS` (3 datasets with columns & sampleRows), `INITIAL_QUERY_HISTORY` (3 queries), `SAVED_QUERIES` (3 saved queries), `simulateSqlExecution(rawSql)`.
- `src/data/mockUsers.js` — `INITIAL_USERS` (9 bank staff users across the 7 roles), `INITIAL_NOTIFICATIONS` (5 notifications), `ROLE_PERMISSION_MATRIX` (12 capability rows × 7 roles).

### Styling (`src/styles/`)
- `src/styles/masklens.css` — 751 lines of custom CSS variables (`--ml-navy: #0B1F4B`, `--ml-teal: #0E7C73`, etc.), utility classes (`.bx`, `.btn`, `.pri`, `.sec`, `.danger-btn`, `.nv`, `.row`, `.rh`, `.tech`, `.tg`, `.ck`, `.ml-banner-*`, `.ml-modal`, `.ml-drawer`, `.ml-toast`), and responsive breakpoints (`1220px`, `1024px`, `640px`).

### Pages (`src/pages/` — 24 files exporting 28 components)
1. `LoginPage.jsx`
2. `OverviewPage.jsx`
3. `NotificationsPage.jsx`
4. `HelpCenterPage.jsx`
5. `NavMatrixPage.jsx`
6. `SettingsPage.jsx`
7. `ConnectionsPage.jsx`
8. `ConnectionWizardPage.jsx`
9. `ConnectionDetailPage.jsx`
10. `DatabaseHealthPage.jsx`
11. `DiscoveryPage.jsx`
12. `ClassificationPage.jsx`
13. `PoliciesPage.jsx`
14. `SecurityMonitoringPage.jsx`
15. `AccessRequestsPage.jsx`
16. `UsersPage.jsx`
17. `AnalystDatasetsPage.jsx`
18. `QueryWorkspacePage.jsx`
19. `ExplainMaskPage.jsx`
20. `AuditPage.jsx`
21. `AuditorPages.jsx` (`AccessHistoryPage`, `ComplianceReportsPage`)
22. `TellerLookupPage.jsx`
23. `CsoPages.jsx` (`CustomerProfilesPage`, `ComplaintsPage`)
24. `BranchManagerPages.jsx` (`BranchReportsPage`, `StaffActivityPage`, `OutOfBranchBlockedPage`)

---

## 3. How Components Work Together
1. **Authentication Flow:** Unauthenticated visits hit `AuthGate` in `AppRoutes.jsx` and redirect to `/login`. `LoginPage` updates `AuthContext`, which unlocks `AppLayout`.
2. **Navigation & RBAC Flow:** `AppLayout` calls `getRoleNavigation(roleId, pendingClassificationCount)` to render only the sidebar links meant for the signed-in role. Even if a user types a URL manually, `ProtectedRoute` checks `ROUTE_PERMISSIONS` via `canAccessRoute(roleId, path)` and blocks unauthorized roles with `AccessDeniedView`.
3. **Shared Reactive State Flow:** Actions taken on one page update `AppStateContext`, which immediately updates other pages in the same session:
   - Approving/rejecting a column in `OverviewPage` or `ClassificationPage` decreases the sidebar badge (`pendingClassificationCount`) and appends an event to `auditEvents` (visible in `AuditPage`, `AccessHistoryPage`, and Security Admin `OverviewPage`).
   - Creating a temporary access request in `TellerLookupPage` or `QueryWorkspacePage` adds a `Pending` row to `accessRequests` (visible to Security Admin on `OverviewPage`, `SecurityMonitoringPage`, and `AccessRequestsPage`).
   - Editing a cell in `PoliciesPage` updates `policyMatrix`, which immediately changes the live masking preview in `ExplainMaskPage`.
   - Running a SQL query in `QueryWorkspacePage` updates `queryHistory` and appends to `auditEvents`.
