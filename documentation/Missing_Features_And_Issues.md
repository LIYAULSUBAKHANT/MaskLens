# MaskLens — Missing Features, Bugs & Issues

This report lists every gap, discrepancy, hardcoded limitation, and missing backend/security feature discovered during the complete inspection of `Masklens-Frontend`.

---

## 1. Critical Security & Architecture Gaps (Must Address in Backend)

1. **No Real Authentication or JWT Issuance**
   - `LoginPage.jsx` accepts any non-empty password, verifies hardcoded OTP `'123456'`, and offers a `Quick demo sign in (skip 2FA)` button.
   - `src/services/api.js` reads `sessionStorage.getItem('masklens_token')`, which is **never set** anywhere in `AuthContext.jsx`.
2. **Client-Side-Only RBAC (`ProtectedRoute.jsx`)**
   - Permissions are enforced only in React UI via `sessionStorage['masklens_auth_session']` (easily editable in DevTools). Every backend API endpoint must enforce JWT authentication, role checks, and branch scoping server-side.
3. **Only 3 of ~35+ Needed API Endpoints Are Wired (`src/services/api.js`)**
   - Only `/connections/test`, `/queries/execute`, and `/audit/verify` exist in `api.js`.
   - Even those 3 default to simulated fallback unless `VITE_API_BASE_URL` is set AND `VITE_USE_MOCK_FALLBACK=false`.
   - If `VITE_USE_MOCK_FALLBACK=false` and the API throws an error, `ConnectionsPage`, `ConnectionWizardPage`, `QueryWorkspacePage`, and `AuditPage` do **not** have `try/catch` blocks around `await maskLensService.*()`, which would cause unhandled promise rejections!
4. **No Persistence Across Page Reload**
   - `AppStateContext` stores connections, classifications, policies, users, complaints, reports, access requests, and audit events purely in React memory—refreshing resets everything to `src/data/mock*.js`.

---

## 2. Functional Bugs & Discrepancies in Existing Frontend Code

1. **`README.md` vs. `AppLayout.jsx` Missing Role Switcher:**
   - `README.md` states: *"switch roles at any time using the Preview as another role switcher at the bottom-left of the sidebar"*. In `AppLayout.jsx`, the bottom-left card only displays the current signed-in user—there is no role switcher UI.
2. **`DiscoveryPage.jsx` Left Table List Ignores Selected Connection:**
   - Line 24 computes `tablesForDb = DISCOVERY_TABLES.filter((t) => t.connId === selectedConnId)`, but line 498 renders `DISCOVERY_TABLES.map(...)` instead of `tablesForDb`, so switching the database dropdown (`Core Banking` / `Loans` / `Branch Local`) does not filter the tables tree.
3. **`DiscoveryPage.jsx` Hardcoded Labels in Sub-Views:**
   - `TableDetail` view (line 292) always displays `"1 unclassified column (dob)"` regardless of which table is selected.
   - `ColumnDetail` view (lines 127–133) always shows Aadhaar preview strings (`XXXX-XXXX-9012`, `sha256:9b40…3e7c`) regardless of which column was clicked.
   - Running `Scan now` on `/discovery` does not update `connections` (`lastScan` / `scans`) in `AppStateContext`.
4. **`ClassificationPage.jsx` Hardcoded Counts & Category Mismatch:**
   - Line 41–42 adds hardcoded offsets (`47 + ...` for Approved, `2 + ...` for Rejected).
   - `D4` Classify view offers `'Credit card'` as a chip option, whereas `PII_CATEGORIES` and `INITIAL_POLICY_MATRIX` use `'Card number'`. Selecting `'Credit card'` creates a mismatch with the policy matrix!
   - Rejecting or revoking a classification does not call `appendAudit()` (unlike `approveClassification` and `approveSelectedClassifications`).
5. **`AccessRequestsPage.jsx` Incomplete Enforcement & Missing Self-Deny Guard:**
   - Approving an access request updates `status` and logs an audit event, but **never unlocks** `aadhaar_no` or `card_number` in `QueryWorkspacePage` or `TellerLookupPage`.
   - Line 57 disables `Approve` when `req.requestedBy === currentUser.userName`, but `Deny` has no such guard.
6. **`SettingsPage.jsx` Missing Role Guards:**
   - `rbac.js` defines `canEditAuditSettings: (role) => role === ROLES.SECURITY_ADMIN`, yet `SettingsPage.jsx` allows **any** role (including Teller) to toggle and click Save on `Security` and `Audit configuration` tabs.
   - Toggles like `compactTables`, `defaultLanding`, and `requireTwoFactor` have zero effect on the UI.
7. **`QueryWorkspacePage.jsx` Simulator Limitations:**
   - `simulateSqlExecution` ignores `roleId` and ignores edits made in `PoliciesPage` (`policyMatrix`).
   - Changing the left `Approved Datasets` `<select>` does not update the SQL editor text or run a new query.
8. **`ExplainMaskPage.jsx` Cosmetic Dropdowns & Static Map:**
   - `Database` and `Table` dropdowns do not filter the `Column` dropdown (`COLUMN_TO_TYPE` has a fixed list of 8 columns).
9. **`TellerLookupPage.jsx` DOB Badge Mismatch:**
   - `INITIAL_POLICY_MATRIX` assigns `Partial` to `Teller · Date of birth`, whereas `TellerLookupPage.jsx` line 133 hardcodes `mode: 'Redacted'` alongside `'1986-••-••'`.
10. **`ComplaintsPage` Hardcodes Author Name:**
    - Adding a complaint note (`CsoPages.jsx` line 187) hardcodes `[Meera Joshi]` instead of `currentUser.userName`.
11. **`OutOfBranchBlockedPage` Does Not Log Audit Event:**
    - Switching branch to `Mumbai Fort` (`TellerLookupPage`) or `Bengaluru South` (`BranchReportsPage`) navigates to `/out-of-branch-blocked`, but does not append a `Rejected` event to `auditEvents`.
12. **Dead / Toast-Only Interactions & Unused Code:**
    - `Export CSV` (`AuditPage`, `BranchReportsPage`), `PDF` download (`ComplianceReportsPage`), `Report incident` (`AuditPage`), `Run health check` (`DatabaseHealthPage`), `Email support` (`HelpCenterPage`), `New role -> Submit draft` (`UsersPage`), `Remember me` (`LoginPage`) do not perform real actions.
    - `Pagination` (`SharedUI.jsx`) and `lucide-react` (`package.json`) are unused.
    - `OverviewPage.jsx` line 23 destructures `showToast: _unused` from `useAppState()` (undefined property).
    - `NotificationsPage` and `HelpCenterPage` link to restricted routes regardless of the active user's role.
    - `ROLE_PERMISSION_MATRIX` (`mockUsers.js`) disagrees with `ROUTE_PERMISSIONS` (`rbac.js`) on whether Security Admin can view Branch Reports and whether Branch Manager can handle Complaints.

---

## 3. Missing Features Needed Before Production
1. **Live SQL Proxy & Masking Engine** connected to real PostgreSQL / MySQL / SQLite databases.
2. **Real PII Discovery Scanner** (schema crawler + regex/Verhoeff/Luhn sampling without raw data storage).
3. **Real Time-Limited Access Grants** (TTL expiry + scoped unmasked/partial override).
4. **Pagination, Server-Side Filtering, and Column Sorting** across large tables (Audit log, Classification queue, Users, Access history).
5. **Real CSV / Signed PDF Export** streaming from backend.
6. **Real Password Hashing, 2FA TOTP Verification, IP Allowlist, and Session Timeout Enforcement.**
7. **Live Role-Based Notification Filtering** (don't show Security Admin alerts to Tellers).
8. **Error Boundaries & Graceful API Error Banners** when `VITE_USE_MOCK_FALLBACK=false`.
