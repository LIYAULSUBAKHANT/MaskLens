# MaskLens — Application Overview

## 1. What Is MaskLens?
**MaskLens** is a banking data-privacy and **Smart Data Masking System for PII (Personally Identifiable Information) Protection** built for a fictional bank (**First National Bank**).

Its core goal is simple: **let bank staff do their daily work without ever exposing raw, unmasked sensitive customer data** (such as Aadhaar numbers, PAN numbers, payment card numbers, phone numbers, email addresses, dates of birth, and home addresses) inside the MaskLens web portal.

The frontend is built with **React 18 + Vite 6 + React Router 6 + Axios** (`Masklens-Frontend/`). Currently, it runs as a **self-contained frontend prototype/demo** with rich interactive in-memory state (`AppStateContext`) and an optional Axios service layer (`src/services/api.js`) designed to connect to a backend at `http://localhost:8080/api/v1`.

---

## 2. Core Design Principles Observed in the Code

1. **Zero Raw PII Exposure (`canViewRawPii: () => false`)**
   - Declared in `src/permissions/rbac.js` (`ACTION_CAPABILITIES.canViewRawPii`).
   - Even **DBA / IT Administrators** and **Security Administrators** cannot view raw customer PII in the UI.
   - DBAs only inspect schema metadata (table names, column names, SQL data types, row counts, confidence scores) — sample customer values are explicitly hidden (`DiscoveryPage.jsx`).
2. **Strict Role-Based Access Control (RBAC)**
   - Supports **7 distinct banking roles**, each with its own sidebar navigation (`getRoleNavigation`), role-specific Overview dashboard (`OverviewPage.jsx`), and route protection (`ProtectedRoute.jsx` + `ROUTE_PERMISSIONS`).
   - Unauthorized navigation attempts render `AccessDeniedView` (`src/components/ui/SharedUI.jsx`).
3. **Fail-Closed Default Protection**
   - Any newly discovered column whose type is `"Unclassified"` (such as `dob` in `mockClassifications.js`) is automatically treated as `Redacted` (`••••••••`) for all roles until a Security Administrator classifies and approves it (`ExplainMaskPage.jsx`, `ClassificationPage.jsx`, `IMMUTABLE_SYSTEM_RULES`).
4. **Branch Boundary Enforcement**
   - Operational branch staff (`Teller`, `Customer Service Officer`, `Branch Manager`) are scoped to their assigned branch (`Chennai Main`). Attempting to switch to another branch (`Mumbai Fort`, `Bengaluru South`) navigates to `/out-of-branch-blocked` (`OutOfBranchBlockedPage`).
5. **Read-Only Query Guardrails**
   - Data Analysts can only run read-only `SELECT` / `WITH` queries on approved reporting datasets (`APPROVED_DATASETS`). Write/DDL statements (`UPDATE`, `DELETE`, `DROP`, `INSERT`, `ALTER`, `TRUNCATE`, `CREATE`, `GRANT`) and restricted raw PII columns (`aadhaar_no`, `pan_no`, `card_number`, `full_name`, `phone`, `dob`) are blocked (`simulateSqlExecution` in `src/data/mockQueries.js`).
6. **Immutable Auditability & Integrity Verification**
   - Actions (queries, blocked attempts, classification approvals, policy edits, access request decisions) append records to `auditEvents` in `AppStateContext` (in-memory during the session). Auditors and Security Admins can inspect event trails and compare table row counts against baselines.

---

## 3. High-Level Architecture (Frontend Today vs. Future Backend)

```text
+-------------------------------------------------------------------+
|                        Browser (React SPA)                        |
|                                                                   |
|  App.jsx                                                          |
|   ├── ToastProvider        (toast notifications)                  |
|   ├── AuthProvider         (sessionStorage login & active role)   |
|   ├── AppStateProvider     (in-memory mock data + mutations)      |
|   └── BrowserRouter                                               |
|        └── AppRoutes       (37 routes + ProtectedRoute RBAC)      |
|             └── AppLayout  (Sidebar, Topbar, Ctrl+K Search Modal) |
|                  └── 24 Page Files (28 Page Components)           |
|                                                                   |
|  src/services/api.js (Axios + executeWithDemoFallback)            |
|   ├── POST /connections/test   (live if backend up, else mock)    |
|   ├── POST /queries/execute    (live if backend up, else mock)    |
|   └── POST /audit/verify       (live if backend up, else mock)    |
+-------------------------------------------------------------------+
                                 |
          (Not yet built — planned at http://localhost:8080/api/v1)
                                 v
+-------------------------------------------------------------------+
|                     MaskLens Backend (Planned)                    |
|  Auth & 2FA · RBAC · DB Metadata Scanner · Policy Engine ·        |
|  SQL Interceptor/Masking Proxy · Immutable Audit · Target DBs     |
+-------------------------------------------------------------------+
```

---

## 4. What Is Currently Live vs. Simulated

- **Implemented in Frontend (Session State & UI):**
  - Full multi-screen UI across 7 roles, 37 `<Route>` entries, modals, drawers, tabs, search/filters, and toast feedback.
  - Client-side 2FA flow (accepts hardcoded OTP `123456`) and "Quick demo sign in (skip 2FA)" persisted in `sessionStorage` (`masklens_auth_session`).
  - In-memory state mutations in `AppStateContext`: adding/editing/removing/restoring DB connections, approving/editing/rejecting/revoking classifications, editing policy matrix cells and creating/deleting named policies, adding/deactivating/activating users, creating/deciding access requests, creating/updating complaints, generating mock reports, toggling settings, and appending audit events.
  - Deterministic SQL simulator (`simulateSqlExecution`) and connection test mock (`maskLensService`).
- **Simulated / Mocked (No Backend Persistence):**
  - Refreshing the browser resets all `AppStateContext` data back to `src/data/mock*.js` (only auth session survives in `sessionStorage`, and even that lacks a real JWT token).
  - Only **3 endpoints** exist in `src/services/api.js`, and **all 3 default to simulated mode** whenever `VITE_API_BASE_URL` is empty OR `VITE_USE_MOCK_FALLBACK !== 'false'`.
  - No real database connection driver, PII pattern scanner, SQL parser/proxy on real tables, PDF/CSV file download generator, or server-side authorization exists yet.
