# SonarQube Cloud Connection Guide for MaskLens

This repository includes [sonar-project.properties](../sonar-project.properties) configured for SonarQube Cloud static analysis across the TypeScript backend (`backend/src`), backend tests (`backend/tests`), and React frontend (`Masklens-Frontend/src`).

> **Note:** No SonarQube Cloud scan or Quality Gate has been executed locally yet. Run the first scan in SonarQube Cloud after connecting the private repository before claiming Quality Gate status.

## Included & Excluded Paths

- **Analyzed sources:** `backend/src`, `Masklens-Frontend/src`
- **Analyzed tests:** `backend/tests`
- **TypeScript config:** `backend/tsconfig.json`
- **LCOV coverage paths:** `backend/coverage/lcov.info`, `Masklens-Frontend/coverage/lcov.info`
- **Excluded paths:** `node_modules`, `dist`, `dist-ssr`, `coverage`, `dataset/`, `backend/data/`, `documentation/`, `deploy/docker/certs/`, `*.db*`, `*.sqlite*`, `*.zip`, `*.pdf`, `.env*`, `package-lock.json`

This ensures no banking datasets, metadata SQLite databases, local secrets, or certificates are uploaded for analysis.

## Steps to Connect Your Private GitHub Repository

1. Sign in to [SonarQube Cloud](https://sonarcloud.io/) with your GitHub account.
2. Click **+** -> **Analyze new project** and authorize SonarQube Cloud access to the private `MaskLens` GitHub repository (`LIYAULSUBAKHANT/MaskLens`).
3. Update `sonar.organization` and `sonar.projectKey` in [sonar-project.properties](../sonar-project.properties) to match the organization key and project key assigned by SonarQube Cloud.
4. Choose **With GitHub Actions** (recommended) or **Automatic Analysis** in SonarQube Cloud:
   - If using GitHub Actions, generate a project `SONAR_TOKEN` in SonarQube Cloud (**Administration -> Analysis Method**) and store it in GitHub repository **Settings -> Secrets and variables -> Actions** as `SONAR_TOKEN` (never commit tokens into `.env` or workflow files).
   - Add a SonarCloud scan step (e.g. `SonarSource/sonarqube-scan-action@v4`) using `${{ secrets.SONAR_TOKEN }}` in GitHub Actions after tests/coverage generation.
5. Verify the first scan in SonarQube Cloud and review the Quality Gate, Security Hotspots, and Coverage tabs.
