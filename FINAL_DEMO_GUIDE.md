> **Note (Historical Document):** This document reflects an earlier 3-container deployment milestone prior to `masklens-ner`, PostgreSQL/MySQL Compose services, and native Privacy Intelligence integration. For the current 6-container deployment and demonstration walkthrough, see [README.md](README.md) and [docs/DEMO_GUIDE.md](docs/DEMO_GUIDE.md).

# MaskLens — Final Docker Deployment & Live Demo Guide

## 1. Docker Containers & Endpoints
MaskLens runs independently across 3 dedicated non-root containers on an isolated internal Docker bridge network (`docker_masklens_internal`), leaving unrelated Docker containers (such as `agentic-itsm` on ports `80` / `5000`) untouched:

| Container | Image | Internal Port | Host Port | Role |
|---|---|---|---|---|
| `masklens-nginx` | `docker-masklens-nginx` | `8443` / `8080` | `127.0.0.1:443`, `127.0.0.1:8080` | Non-root HTTPS reverse proxy (`/*` -> frontend, `/api/*` -> backend; HTTP `:8080` redirects `301` to HTTPS) |
| `masklens-frontend` | `docker-masklens-frontend` | `8080` | *(Internal only)* | Non-root Nginx serving production React 18 + Vite 6 + React Router 7.18.8 SPA |
| `masklens-backend` | `docker-masklens-backend` | `5000` | *(Internal only)* | Non-root Node 22 Express API Gateway (`NODE_ENV=production`) |

- **Portal URL:** `https://localhost` (`https://localhost/login`)
- **Note on Local Self-Signed TLS:** `masklens-nginx` generates a local self-signed X.509 certificate for `localhost` / `127.0.0.1` inside the `docker_masklens_nginx_certs` volume on first start. When opening `https://localhost` in Chrome for the first time, choose **Advanced → Proceed to localhost (unsafe)** (expected for local self-signed demo certificates; do not treat as a public CA certificate).

---

## 2. Provision Your Admin Account (No Hardcoded Credentials)
Run the built-in Stage 6 provisioning script inside the running `masklens-backend` container using your own chosen credentials (replace the example values before running):

```powershell
docker exec `
  -e MASKLENS_ADMIN_USERNAME="your_admin" `
  -e MASKLENS_ADMIN_EMAIL="admin@bank.local" `
  -e MASKLENS_ADMIN_PASSWORD="ChooseAStrongPassword!2026" `
  masklens-backend node dist/modules/auth/provision-admin.js
```

Then sign in at **`https://localhost/login`** with that username and password.

---

## 3. Logging In as Analyst, Support & Auditor
Once signed in as Admin:
1. Open **User & RBAC Admin → Provision user** (`/users/new`).
2. Create users assigned to:
   - **ANALYST** (e.g., `analyst_demo`) — unlocks **Query Workspace** (`/query`), **Approved Datasets** (`/datasets`), **Explain My Mask** (`/explain`), and **Access Requests** (`/access-requests`).
   - **SUPPORT** (e.g., `support_demo`) — unlocks **Customer Lookup** (`/customer-lookup`) and **Customer Profiles** (`/customer-profiles`) with masked PII and **no SQL editor**.
   - **AUDITOR** (e.g., `auditor_demo`) — unlocks **Audit & Verification** (`/audit`) with tamper-evident SHA-256 chain checks and read-only audit inspection.

The container's metadata volume already contains:
- Discovered `saffron_bank` schema (`9` tables, `120` columns).
- PII detection evidence & classification states (`customers.cust_nm` reviewed to `PII_HIGH`).
- Active sample policies (`DEMO_ANALYST_CUST_NM_ALLOW`, `DEMO_ANALYST_EMAIL_MASK`, `DEMO_ANALYST_MOB_LAST4`, `DEMO_SUPPORT_CUST_NM_ALLOW`, `DEMO_SUPPORT_DOB_FULL_MASK`, `DEMO_SUPPORT_EMAIL_MASK`, `DEMO_SUPPORT_MOB_LAST4`) ready for immediate demonstration.

---

## 4. Safe Stop, Start & Container Logs Commands

- **Check running status & health:**
  ```powershell
  docker compose -f D:/MaskLens/deploy/docker/docker-compose.yml ps
  ```
- **Inspect container logs:**
  ```powershell
  docker compose -f D:/MaskLens/deploy/docker/docker-compose.yml logs -f
  # Or per service:
  docker logs masklens-backend --tail 100
  docker logs masklens-frontend --tail 100
  docker logs masklens-nginx --tail 100
  ```
- **Stop containers safely (preserves all database volumes):**
  ```powershell
  docker compose -f D:/MaskLens/deploy/docker/docker-compose.yml stop
  ```
- **Start / Restart containers safely (preserves metadata DB, audit logs, users, and TLS cert):**
  ```powershell
  docker compose -f D:/MaskLens/deploy/docker/docker-compose.yml up -d
  ```
- **Never run `docker compose down -v`** unless you explicitly want to erase the `masklens_metadata_data` and `masklens_nginx_certs` volumes.

---

## 5. Volume & Database Persistence Details
- **`../../dataset:/app/dataset:ro` (Bind Mount, Read-Only):** Mounts `D:/MaskLens/dataset/saffron_bank.db` read-only at the container filesystem level (`EROFS` verified on write attempts) AND opened in SQLite `readonly: true` mode. Original bank tables are never altered.
- **`docker_masklens_metadata_data:/app/backend/data` (Named Persistent Volume):** Stores `masklens_metadata.db` separately from the business database and persists users, RBAC roles, classifications, masking policies, access requests, and the SHA-256 `audit_events` hash chain across container restarts/recreations.
- **`docker_masklens_nginx_certs:/etc/nginx/certs` (Named Persistent Volume):** Stores the generated self-signed TLS key (`0600`, owned by non-root UID `101`) and certificate across restarts.

---

## 6. Verified Live Demo Flows & Security Summary
- **Backend Regression Suite:** `37 / 37` tests passed (`npm test`), including live PostgreSQL 16 and MySQL 8.0 Docker integration tests.
- **Dependency Audits (`npm audit`):** `0` vulnerabilities in `Masklens-Frontend` (`react-router-dom@7.18.8`) and `0` vulnerabilities in `backend`.
- **Docker Portal Live QA (`https://localhost` in Chrome):**
  - HTTPS termination + HTTP `:8080` → `https://localhost/` (`301`) redirect verified.
  - Admin, Analyst, Support, and Auditor portals verified end-to-end with `0` HTTP `5xx` errors, `0` persistent tokens in `localStorage`/`sessionStorage`, masked `emailid` / `mob_no` / `dob_dt` results, `WHERE` inference-protection rejection (`403 INFERENCE_PROTECTION_REJECTED`), `AccessDeniedView` on unauthorized routes, and `VALID` SHA-256 audit chain verification across restarts.
- **Dataset & Metadata Integrity:** `saffron_bank.db` and `B1_Smart_Data_Masking_PII.zip` SHA-256 hashes unchanged; metadata `integrity_check = ok`, `foreign_key_check = []`, and SHA-256 audit chain verified `VALID`.
