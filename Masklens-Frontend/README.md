> **Note (Historical Document):** This README reflects the original standalone frontend prototype prior to backend integration (`VITE_USE_MOCK_FALLBACK` is no longer used in the integrated application). For the current full-stack, live-API MaskLens submission, see [../README.md](../README.md) and [../docs/DEMO_GUIDE.md](../docs/DEMO_GUIDE.md).

# MaskLens — Smart Data Masking System for PII Protection

Production-ready React + Vite frontend reproducing the finalized MaskLens banking-security UI across all 7 banking roles and all operational workflows.

## Prerequisites

- Node.js 18+ (tested with Node 22)
- npm 9+

## Quick Start

```bash
npm install
npm run dev
```

Open `http://localhost:5173` in your browser.

## Production Build

```bash
npm run build
npm run preview
```

## Environment Variables

Copy `.env.example` to `.env` if connecting to a live MaskLens backend:

```bash
VITE_API_BASE_URL=http://localhost:8080/api/v1
VITE_USE_MOCK_FALLBACK=true
```

When no live API server is reachable, the Axios service layer cleanly uses realistic in-memory demo data with full interactive state persistence during your session (and clearly marks simulated operations).

## Seven Supported Banking Roles

You can sign in directly as any role on the Login page or switch roles at any time using the **Preview as another role** switcher at the bottom-left of the sidebar:

1. **Teller** (`AK` — Arun Kumar, Chennai Main Branch) — Masked customer lookup, access requests, Explain My Mask
2. **Customer Service Officer** (`MJ` — Meera Joshi, Chennai Main Branch) — Customer profiles, complaints workbench, Explain My Mask
3. **Branch Manager** (`SB` — Suresh B, Chennai Main Branch) — Branch dashboard, locked branch reports, staff activity, out-of-branch guard
4. **Data Analyst** (`NR` — Nikhil Rao) — Approved datasets, SQL Query Workspace with dynamic role masking & syntax/policy guards
5. **Auditor / Compliance Officer** (`MI` — Meena Iyer) — Read-only Audit & Verification, baseline verification checks, access history, compliance reports
6. **DBA / IT Administrator** (`RM` — Rohan Mehta) — Database Connections, Data Discovery scanner, Database Health monitoring (metadata only, no raw customer PII)
7. **Security Administrator** (`PN` — Priya Nair) — Classification Review approvals, Role-by-Data-Type Masking Policies, Security Monitoring, Access Requests, User & Role Management

