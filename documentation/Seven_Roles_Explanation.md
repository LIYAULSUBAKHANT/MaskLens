# MaskLens — Seven Banking Roles Explanation

Every role definition below is verified from `src/permissions/rbac.js` (`ROLES`, `ROLE_META`, `getRoleNavigation`, `ROUTE_PERMISSIONS`, `ACTION_CAPABILITIES`), `src/data/mockPolicies.js` (`INITIAL_POLICY_MATRIX`), `src/data/mockUsers.js` (`ROLE_PERMISSION_MATRIX`), and the corresponding page components.

---

## 1. Teller / Cashier (`teller`)
- **Persona in Demo:** **Arun Kumar** (`AK`, `arun.kumar@bank.com`), Branch: **Chennai Main**
- **Why this role exists in a banking system:** Tellers handle front-desk customer interactions (deposits, withdrawals, balance inquiries, basic identity verification) and need to confirm a customer's identity without memorizing or copying sensitive full IDs or card numbers.
- **Responsibility in MaskLens:** Perform quick masked customer lookups within their assigned branch (`Chennai Main`), verify last-4 digits of IDs/cards, and request short-term elevated visibility when needed (e.g., card dispute).
- **Dashboard seen (`/overview`):**
  - 4 KPI cards: `Customers in Chennai Main` (`14,820`), `Your lookups today` (`42`), `Masked fields` (`7`), `Access requests` (dynamic pending count).
  - Quick customer lookup search bar + `Recent customer lookups` table (`TELLER_CUSTOMERS`).
  - Header CTA: `Open Customer Lookup`.
- **Sidebar menu items (4 links):**
  - `Overview` (`/overview`)
  - *Group `Work`:* `Customer Lookup` (`/customer-lookup`), `Explain My Mask` (`/explain`)
  - *Group `Account`:* `Settings` (`/settings`)
- **Accessible routes:** `/overview`, `/customer-lookup`, `/explain`, `/out-of-branch-blocked`, `/notifications`, `/help`, `/settings`.
- **Restricted routes:** `/customer-profiles`, `/complaints`, `/branch-reports`, `/staff-activity`, `/datasets`, `/query`, `/audit`, `/access-history`, `/compliance-reports`, `/connections`, `/discovery`, `/database-health`, `/classification`, `/policies`, `/security-monitoring`, `/access-requests`, `/users`, `/navigation-matrix`.
- **What it can view:** Masked records of Chennai Main customers (`TELLER_CUSTOMERS` — name, masked account no, balance, masked Aadhaar/PAN/card/phone/email/DOB/address).
- **Actions it can perform:** Search customers in Chennai Main, select a customer, inspect masked fields, submit a time-limited temporary access request (`Request full view` modal), trigger out-of-branch block demo (`Mumbai Fort`), inspect masking explanations in `/explain`.
- **What is masked (per `INITIAL_POLICY_MATRIX` & `TellerLookupPage.jsx`):**
  - `Name`: `Full` (`Raj Kumar`)
  - `Available balance` (in TellerLookup UI): `Visible` (`₹2,48,910.00`)
  - `Email`, `Phone`, `Address`, `Aadhaar`, `PAN`, `Card number`: `Partial` (e.g., `XXXX-XXXX-9012`, `XXXXX1234F`, `XXXX-XXXX-XXXX-4412`, `+91 ••••• •4821`, `r***@fnbmail.in`)
  - `Date of birth`: Matrix says `Partial`, while `TellerLookupPage.jsx` hardcodes `Redacted` badge next to `1986-••-••` (a minor UI discrepancy).
- **Expected workflow:** Sign in -> Overview -> Search customer -> Open Customer Lookup -> Verify partial ID -> If customer has a card dispute, click `Request full view` -> Submit request to Security Admin -> Check `/explain` if unsure why a field is masked.

---

## 2. Customer Service Officer (`cso`)
- **Persona in Demo:** **Meera Joshi** (`MJ`, `meera.joshi@bank.com`), Branch: **Chennai Main**
- **Why this role exists in a banking system:** CSOs resolve customer grievances, KYC updates, and service tickets over branch desk, phone, and email. They need customer contact context without unnecessary exposure to Aadhaar or card PANs.
- **Responsibility in MaskLens:** View masked customer profiles and manage complaint tickets while sensitive government IDs and card numbers stay redacted.
- **Dashboard seen (`/overview`):**
  - 4 KPI cards: `Open complaints` (dynamic count of non-Resolved complaints), `Profiles viewed today` (`29`), `SLA on track` (`96%`), `Redacted fields` (`2`).
  - `Assigned customer complaints` table (`CMP-4821`, `CMP-4816`, `CMP-4809`).
  - Header CTA: `Open Complaints`.
- **Sidebar menu items (5 links):**
  - `Overview` (`/overview`)
  - *Group `Work`:* `Customer Profiles` (`/customer-profiles`), `Complaints` (`/complaints`), `Explain My Mask` (`/explain`)
  - *Group `Account`:* `Settings` (`/settings`)
- **Accessible routes:** `/overview`, `/customer-profiles`, `/complaints`, `/explain`, `/out-of-branch-blocked`, `/notifications`, `/help`, `/settings`.
- **Restricted routes:** `/customer-lookup`, `/branch-reports`, `/staff-activity`, `/datasets`, `/query`, `/audit`, `/access-history`, `/compliance-reports`, `/connections`, `/discovery`, `/database-health`, `/classification`, `/policies`, `/security-monitoring`, `/access-requests`, `/users`, `/navigation-matrix`.
- **What it can view:** Customer profile cards (Name, Phone, Email, PAN, Address masked; Aadhaar & Card redacted) and complaint tickets (`INITIAL_COMPLAINTS`).
- **Actions it can perform:** Search customer profiles, select/view complaints, change complaint status (`Open` / `In Progress` / `Resolved`), append case notes, create new complaints (`New complaint` modal), inspect `/explain`.
- **What is masked (per `INITIAL_POLICY_MATRIX` & `CsoPages.jsx`):**
  - `Name`: `Full`
  - `Email`, `Phone`, `Address`, `Date of birth`, `PAN`: `Partial`
  - `Aadhaar`, `Card number`: `Redacted` (`•••••••• (Redacted)`)
- **Expected workflow:** Sign in -> Overview -> Open Complaints -> Select ticket -> Review masked customer notes -> Update status & add case note -> Optionally verify customer contact details on Customer Profiles.

---

## 3. Branch Manager (`branch_manager`)
- **Persona in Demo:** **Suresh B** (`SB`, `suresh.b@bank.com`), Branch: **Chennai Main**
- **Why this role exists in a banking system:** Branch Managers supervise branch operations, monitor staff compliance, and review daily activity reports, strictly bounded to their own branch.
- **Responsibility in MaskLens:** Monitor Chennai Main branch compliance metrics, review staff lookup activity and blocked attempts, and export branch reports.
- **Dashboard seen (`/overview`):**
  - 4 KPI cards: `Branch staff active` (`14`), `Lookups this week` (`412`), `Needs attention` (`1`), `Branch compliance` (`99.4%`).
  - `Daily masked access volume — Chennai Main` horizontal bar chart (Mon–Fri) + `Needs attention` alert card (Divya N out-of-branch attempt) with buttons `Review staff activity` and `Test boundary guard`.
  - Header CTA: `Open Branch Reports`.
- **Sidebar menu items (5 links):**
  - `Overview` (`/overview`)
  - *Group `Branch`:* `Branch Reports` (`/branch-reports`), `Staff Activity` (`/staff-activity`), `Explain My Mask` (`/explain`)
  - *Group `Account`:* `Settings` (`/settings`)
- **Accessible routes:** `/overview`, `/branch-reports`, `/staff-activity`, `/out-of-branch-blocked`, `/explain`, `/notifications`, `/help`, `/settings`.
- **Restricted routes:** `/customer-lookup`, `/customer-profiles`, `/complaints`, `/datasets`, `/query`, `/audit`, `/access-history`, `/compliance-reports`, `/connections`, `/discovery`, `/database-health`, `/classification`, `/policies`, `/security-monitoring`, `/access-requests`, `/users`, `/navigation-matrix`.
- **What it can view:** Branch-level summary metrics (`BranchReportsPage`), staff activity table (`BRANCH_STAFF_ACTIVITY`), and masking explanations (`/explain`).
- **Actions it can perform:** Export branch CSV (toast simulated), filter staff by status (`All`, `Active`, `Flagged`, `Inactive`), test branch boundary guard (`Bengaluru South` -> `/out-of-branch-blocked`). *(Note: `ACTION_CAPABILITIES.canRequestAccess` includes `branch_manager`, though no Request Access button appears on Branch Manager pages.)*
- **What is masked (per `INITIAL_POLICY_MATRIX`):**
  - `Name`: `Full`
  - `Email`, `Phone`, `Address`, `Date of birth`: `Partial`
  - `Aadhaar`, `PAN`, `Card number`: `Redacted`
- **Expected workflow:** Sign in -> Overview -> Spot `Needs attention` alert -> Click `Review staff activity` -> Filter `Flagged` staff (`Divya N`) -> Open `Branch Reports` -> Export CSV.

---

## 4. Data Analyst (`data_analyst`)
- **Persona in Demo:** **Nikhil Rao** (`NR`, `nikhil.rao@bank.com`), Branch/Scope: **Head Office Analytics**
- **Why this role exists in a banking system:** Analysts study customer retention, loan pipelines, and branch transaction trends using SQL—without needing real names, Aadhaar, PAN, or card numbers.
- **Responsibility in MaskLens:** Browse approved datasets, write read-only SQL `SELECT` queries in the Query Workspace, analyze masked/hashed cohorts, and submit access requests if an analytical study temporarily requires an exact field.
- **Dashboard seen (`/overview`):**
  - 4 KPI cards: `Approved datasets` (`3`), `Queries this week` (`18`), `Hashed join keys` (`4`), `Blocked fields` (`6`).
  - `Approved analytical datasets` table with `Query` action buttons.
  - Header CTA: `Open Query Workspace`.
- **Sidebar menu items (5 links):**
  - `Overview` (`/overview`)
  - *Group `Work`:* `Approved Datasets` (`/datasets`), `Query Workspace` (`/query`), `Explain My Mask` (`/explain`)
  - *Group `Account`:* `Settings` (`/settings`)
- **Accessible routes:** `/overview`, `/datasets`, `/datasets/:id`, `/query`, `/explain`, `/notifications`, `/help`, `/settings`.
- **Restricted routes:** `/customer-lookup`, `/customer-profiles`, `/complaints`, `/branch-reports`, `/staff-activity`, `/out-of-branch-blocked`, `/audit`, `/access-history`, `/compliance-reports`, `/connections`, `/discovery`, `/database-health`, `/classification`, `/policies`, `/security-monitoring`, `/access-requests`, `/users`, `/navigation-matrix`.
- **What it can view:** 3 approved reporting datasets (`customer_analytics`, `loan_applications_masked`, `branch_daily_summary`), column access levels (`Visible`, `Hashed`, `Partial`, `Blocked`), masked query results, query history, saved queries.
- **Actions it can perform:** Inspect dataset schemas, insert columns into SQL editor, run `SELECT` queries, filter result rows, save queries, re-run history/saved queries, test guardrails (`E6` blocked column, `E3` syntax error, `E4` write block), submit access request modal from `E6` error banner.
- **What is masked (per `INITIAL_POLICY_MATRIX` & `APPROVED_DATASETS`):**
  - `Name`, `Email`, `Aadhaar`, `PAN`: `Hashed` (deterministic SHA-256 token like `ref_98a1c4f0` / `sha256:8f2e…91c4` for cohort joins)
  - `Address` (city only), `Date of birth` (age band): `Partial`
  - `Phone`, `Card number` (and raw `aadhaar_no` in `customer_analytics`): `Redacted` / `Blocked`
- **Expected workflow:** Sign in -> Overview -> Browse Approved Datasets -> Click `Query` -> Run `SELECT` query -> Observe hashed `customer_ref` and banded `age_band` -> If blocked column needed, click `Request access` -> Submit justification to Security Admin.

---

## 5. Auditor / Compliance Officer (`auditor`)
- **Persona in Demo:** **Meena Iyer** (`MI`, `meena.iyer@bank.com`), Branch/Scope: **Compliance & Audit**
- **Why this role exists in a banking system:** Regulators (such as RBI) and internal compliance teams require independent, read-only proof that masking policies are enforced, unauthorized queries are blocked, and original database records have not been tampered with.
- **Responsibility in MaskLens:** Inspect immutable audit logs, review individual query/policy event trails, run data-integrity baseline verifications, inspect user access history, and generate compliance reports.
- **Dashboard seen (`/overview`):**
  - 4 KPI cards: `Logged events (24h)` (`1,284`), `Verification status` (`Passed`), `Rejected attempts (7d)` (`13`), `Compliance reports` (`3`).
  - `Latest audit events` table linking to `/audit/:id`.
  - Header CTA: `Run Verification Check`.
- **Sidebar menu items (5 links):**
  - `Overview` (`/overview`)
  - *Group `Govern`:* `Audit & Verification` (`/audit`), `Access History` (`/access-history`), `Compliance Reports` (`/compliance-reports`)
  - *Group `Account`:* `Settings` (`/settings`)
  - *(Note: Auditor does NOT have `Explain My Mask` in sidebar or `ROUTE_PERMISSIONS`.)*
- **Accessible routes:** `/overview`, `/audit`, `/audit/:id`, `/access-history`, `/compliance-reports`, `/navigation-matrix`, `/notifications`, `/help`, `/settings`.
- **Restricted routes:** `/explain`, `/customer-lookup`, `/customer-profiles`, `/complaints`, `/branch-reports`, `/staff-activity`, `/out-of-branch-blocked`, `/datasets`, `/query`, `/connections`, `/discovery`, `/database-health`, `/classification`, `/policies`, `/security-monitoring`, `/access-requests`, `/users`.
- **What it can view:** Full audit event log, individual event details (SQL payload, columns masked, event trail), baseline vs current table row counts, access history, compliance reports list, navigation matrix (`/navigation-matrix`).
- **Actions it can perform:** Filter/search audit logs (`All`, `Allowed`, `Rejected`, `Updated`), run integrity verification (`Check now` / `Simulate mismatch (F4)`), report integrity incident (toast), export audit CSV (toast), generate & download compliance PDF reports (in-memory list + toast).
- **What is masked (per `INITIAL_POLICY_MATRIX`):**
  - `Name`: `Partial`
  - `Email`, `Phone`, `Address`, `Date of birth`, `Aadhaar`, `PAN`, `Card number`: `Redacted`
- **Expected workflow:** Sign in -> Overview -> Open Audit & Verification -> Filter `Rejected` events -> Inspect `/audit/:id` -> Switch to `Verification` tab -> Run baseline verification -> Open Compliance Reports -> Generate monthly PDF attestation.

---

## 6. DBA / IT Administrator (`dba`)
- **Persona in Demo:** **Rohan Mehta** (`RM`, `rohan.mehta@bank.com`), Branch/Scope: **Infrastructure Ops**
- **Why this role exists in a banking system:** DBAs manage database connectivity, credentials, performance/health, and schema scans, but separation-of-duties rules require that DBAs must **not** see actual customer PII values or define masking policies.
- **Responsibility in MaskLens:** Add/edit/remove read-only database connections, test network/SSL connectivity, trigger schema PII discovery scans, monitor database latency/uptime/incidents, and configure DB query limits.
- **Dashboard seen (`/overview`):**
  - 4 KPI cards: `Connected databases` (dynamic count), `Tables scanned` (sum of tables), `Sensitive columns` (sum of sensitive cols), `Waiting Security Admin` (`pendingClassificationCount`).
  - `Connected databases` table with `Scan` action buttons.
  - Header CTA: `Add connection`.
- **Sidebar menu items (5 links):**
  - `Overview` (`/overview`)
  - *Group `Databases`:* `Database Connections` (`/connections`), `Data Discovery` (`/discovery`), `Database Health` (`/database-health`)
  - *Group `Account`:* `Settings` (`/settings`)
  - *(Note: DBA does NOT have `Explain My Mask` in sidebar or `ROUTE_PERMISSIONS`.)*
- **Accessible routes:** `/overview`, `/connections`, `/connections/new`, `/connections/:id`, `/connections/:id/edit`, `/discovery`, `/database-health`, `/notifications`, `/help`, `/settings`.
- **Restricted routes:** `/explain`, `/classification`, `/policies`, `/security-monitoring`, `/access-requests`, `/users`, `/audit`, `/access-history`, `/compliance-reports`, `/datasets`, `/query`, `/customer-lookup`, `/customer-profiles`, `/complaints`, `/branch-reports`, `/staff-activity`, `/out-of-branch-blocked`, `/navigation-matrix`.
- **What it can view:** Connection configs (no plaintext passwords displayed), schema & table structure, column SQL types & detection confidence/evidence, scan history, 24h latency SVG chart, DB incidents. **Sample customer values are explicitly locked/hidden (`Masked sample` tab shows lock message).**
- **Actions it can perform:** Add connection (slide-over drawer or 3-step wizard), test connection (including simulated timeout failure), edit connection, remove/restore connection, toggle auto-scan/schedule/SSL, run discovery scan animation, inspect table & column metadata, run health check ping, edit DB limits in Settings.
- **What is masked (per `INITIAL_POLICY_MATRIX` & `IMMUTABLE_SYSTEM_RULES`):**
  - **All 8 PII types** (`Name`, `Email`, `Phone`, `Address`, `Date of birth`, `Aadhaar`, `PAN`, `Card number`): `Redacted` (and sample customer rows are hidden completely).
- **Expected workflow:** Sign in -> Overview -> Add Connection (`/connections/new`) -> Test connection -> Save -> Open Data Discovery (`/discovery`) -> Run scan -> Inspect detected columns -> Hand off pending detections to Security Admin for classification approval.

---

## 7. Security Administrator (`security_admin`)
- **Persona in Demo:** **Priya Nair** (`PN`, `priya.nair@bank.com`), Branch/Scope: **All branches**
- **Why this role exists in a banking system:** The Security Administrator governs data classification, masking policies, user access approvals, and security monitoring across the entire bank—while still being blocked from viewing raw customer PII values (`canViewRawPii: () => false`).
- **Responsibility in MaskLens:** Review and approve/edit/reject/classify PII detections from scans, configure the 8×7 Role-by-Data-Type masking policy matrix and custom policies, monitor security alerts, approve/deny temporary access requests, manage users/roles, and review audit logs.
- **Dashboard seen (`/overview`):**
  - 4 KPI cards: `Pending approvals` (dynamic), `Active policies` (`10 + customPolicies.length`), `Rejected attempts` (`13` hardcoded), `Access requests` (dynamic pending count).
  - `Approval queue` (inline Approve / Reject buttons) + `Security alerts` panel + `Recent policy and access changes` table.
  - Header CTAs: `Create policy`, `Review pending (N)`.
- **Sidebar menu items (8 links):**
  - `Overview` (`/overview`)
  - *Group `Protect`:* `Classification Review` (`/classification`, with amber pending count badge), `Masking Policies` (`/policies`)
  - *Group `Govern`:* `Security Monitoring` (`/security-monitoring`), `Audit & Verification` (`/audit`), `User Management` (`/users`), `Explain My Mask` (`/explain`)
  - *Group `Account`:* `Settings` (`/settings`)
  - *(Note: `/access-requests` and `/navigation-matrix` are accessible via links/buttons on Overview & Security Monitoring rather than top-level sidebar links.)*
- **Accessible routes:** `/overview`, `/classification`, `/policies`, `/policies/new`, `/policies/:id`, `/security-monitoring`, `/access-requests`, `/users`, `/users/new`, `/users/:id`, `/audit`, `/audit/:id`, `/explain`, `/navigation-matrix`, `/notifications`, `/help`, `/settings`.
- **Restricted routes:** `/connections`, `/discovery`, `/database-health` (DBA only), `/datasets`, `/query` (Analyst only), `/access-history`, `/compliance-reports` (Auditor only), `/customer-lookup` (Teller only), `/customer-profiles`, `/complaints` (CSO only), `/branch-reports`, `/staff-activity`, `/out-of-branch-blocked` (Branch/frontline only).
- **What it can view:** Pending/approved/rejected PII columns (metadata only, no raw rows), full policy matrix & custom policies, security alerts & 7-day bar chart, access request queue, all users & permission matrix, audit events & verification checks, Explain My Mask, Navigation Matrix.
- **Actions it can perform:** Approve/bulk-approve/edit/reject/revoke/classify columns; update policy matrix cells; create/delete custom policies; approve/deny temporary access requests (cannot approve own); add/activate/deactivate users & change user roles; run audit verification; edit DB/audit settings.
- **What is masked (per `INITIAL_POLICY_MATRIX`):**
  - `Name`, `Email`, `Phone`: `Partial`
  - `Address`, `Date of birth`, `Aadhaar`, `PAN`, `Card number`: `Redacted`
- **Expected workflow:** Sign in -> Overview -> Review Pending Classifications (`/classification`) -> Classify unknown columns (`dob`) & approve detections -> Set role rules in Masking Policies (`/policies`) -> Monitor alerts (`/security-monitoring`) -> Decide Access Requests (`/access-requests`) -> Provision/deactivate staff (`/users`).
