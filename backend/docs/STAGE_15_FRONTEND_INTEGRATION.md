# MaskLens — Stage 15 Frontend Integration & QA Closure Report

## 1. Executive Integration Summary
Integrated the React 18 + Vite 6 frontend (`D:/MaskLens/Masklens-Frontend/`, port `5173`) with the completed Stages 1–14.2 Node.js + Express + TypeScript backend (`D:/MaskLens/backend/`, port `5000`), replacing client-side mock authentication, unrestricted role switching, and simulated SQL runners with live JWT authentication, refresh-token rotation, permission-driven RBAC, dry-run and live SQL query gateway execution, schema/PII discovery, quarantine review, masking policy workflows, access requests, and tamper-evident SHA-256 audit verification.

## 2. Environment & Proxy Configuration
- `D:/MaskLens/Masklens-Frontend/.env` & `.env.example`: `VITE_API_BASE_URL=/api`, `VITE_USE_MOCK_FALLBACK=false`
- `D:/MaskLens/Masklens-Frontend/vite.config.js`: added Vite dev proxy forwarding `/api` -> `http://localhost:5000`.
- `D:/MaskLens/Masklens-Frontend/src/services/api.js`:
  - Stores `accessToken` and `refreshToken` strictly in module memory (`tokenStore`)—never persisted to `localStorage` or `sessionStorage` or console logs.
  - Uses a single-flight `refreshSessionSingleFlight()` mutex (`POST /api/auth/refresh`) on `401` responses before failing or clearing session state cleanly.
  - Normalizes structured backend rejections via `extractApiError()`.

## 3. Authentication & Permission-Driven RBAC
- `src/context/AuthContext.jsx` & `src/pages/LoginPage.jsx`: Wired `POST /api/auth/login`, `GET /api/auth/me`, and `POST /api/auth/logout`; removed hardcoded demo passwords and fake client-only 2FA bypasses.
- `src/permissions/rbac.js`, `src/components/ProtectedRoute.jsx`, `src/layouts/AppLayout.jsx`: Navigation and route guards derive dynamically from backend-issued `user.permissions` and `user.roles`.
- All 37 `<Route>` elements (including `/`, `*`, and all role screens) and all 7 UI personas (`teller`, `cso`, `branch_manager`, `data_analyst`, `auditor`, `dba`, `security_admin`) are preserved.

## 4. Verification Results

### Backend & Frontend Builds / Tests
- **Frontend Production Build (`npm run build` in `Masklens-Frontend`):** Passed (`130 modules transformed`, `0` errors).
- **Backend Typecheck & Build (`npm run typecheck`, `npm run build`):** Passed (`exit 0`).
- **Backend Test Suite (`npm test`):** `36 / 37` passed. `postgres-live.test.ts` failed / **NOT RUN** because the Docker Desktop Engine (`dockerDesktopLinuxEngine` named pipe) did not start in this session and no local PostgreSQL binary (`psql`/`pg_ctl`) is installed.

### Interactive Browser QA (Headless Chrome at `http://localhost:5173`)
Executed using active provisioned accounts (`qa_admin`, `qa_analyst`, `qa_support`, `qa_auditor`) and real active policies on `saffron_bank.customers` (later cleaned up cleanly prior to final backend regression run):
- **Login & Token Security:** Inputs start empty; wrong password returns `401` ("Invalid username or password."); `localStorage` and `sessionStorage` keys remain `[]`; full reload on `/query` redirects to `/login`; `132` API requests completed with `0` HTTP `5xx` errors and `0` console JS exceptions (only `404` was `/favicon.ico`); `POST /api/auth/refresh` rotation, reuse rejection (`401`), and `POST /api/auth/logout` revocation (`401` post-logout) verified live.
- **ADMIN (`qa_admin`):** Overview shows `Connected (READ_ONLY)`; `/classification`, `/policies`, `/connections`, `/discovery`, `/users` load live data; `/query` absent from sidebar and blocked by `AccessDeniedView`; responsive check at `390x844` has `scrollWidth === 390` (`innerWidth: 390`) with `.ml-mobile-menu-btn` visible.
- **ANALYST (`qa_analyst`):** Sidebar exposes `/query`, `/datasets`, `/explain`, `/access-requests`; unauthorized `/users` returns `AccessDeniedView`; `Validate (Dry-Run)` returns `ACCEPTED` (`dryRun: true`, `executedAgainstDatabase: false`); `Execute query` returns `10` rows with masked `emailid` and `mob_no` plus `Explain My Mask` breakdown; `WHERE emailid = ?` inference test blocked (`403 INFERENCE_PROTECTION_REJECTED`); `UPDATE` write blocked (`400 READ_ONLY_OPERATION_REQUIRED`); `/explain` shows `ACTIVE_MASK_POLICY`; `/datasets` shows `main.customers`.
- **SUPPORT (`qa_support`):** `/query` hidden in sidebar and blocked on SPA navigation; `/customer-lookup` loads masked customer records (`emailid`, `mob_no`, `dob_dt`) with zero SQL editor textarea.
- **AUDITOR (`qa_auditor`):** `/query` blocked; `/audit` loads live audit trail; `Verify SHA-256 chain` displays `Chain Status: VALID` + head hash; clicking event `#...` opens `/audit/:id` detail view.

### Database & Artifact Integrity (Post-QA Final State)
- `D:\MaskLens\dataset\saffron_bank.db` SHA-256 unchanged: `8E7434D09B2CAFB974499FA64121AD1BD6B6EE5000D587A6EA8CF488AFA68DCE`
- `D:\MaskLens\B1_Smart_Data_Masking_PII.zip` SHA-256 unchanged: `5289E1F606EA6EC76093F19C9C497E8260BC9BAB2E5BAE2D26E48DB2A9207081`
- `D:\MaskLens\backend\data\masklens_metadata.db`: `PRAGMA integrity_check` = `ok`, `PRAGMA foreign_key_check` = `[]`, audit chain = `VALID` (`2662` events, head hash `a912f0435d4298ad3ba405c9979b9b2bf5180d3e35035ffc7e1c16d6d9bfc443`).
- Temporary QA users (`qa_*`) and test policies cleaned up / disabled cleanly after verification.
