# ABGM Remediation Progress

Original baseline commit: `d1c222ade6e28920e6bd402c1c362223485ef519`  
Turn 1 GitHub `main` HEAD: `bd1548157730a4dfaeedae02eadf067323583e2f`  
Updated: `2026-12-18T23:06:00Z`

## Turn 2 Completed Work (TASK-001 through TASK-007)
1. **TASK-001 — Automatic Tenant Routing for Public Lead Capture (`DEF-001`)**
   - Removed the manual `Workspace Public Form Token` input (`id="lead-form-token"`) from `index.html`.
   - Added non-sensitive `GET /api/public/forms/context` and shared `createPublicLeadHandler` in `server/publicLeads.ts`, mounted in `server.ts`.
   - Added `normalizeRoutingHostname`, `findCustomDomainByHost`, and `findCompanyByWebsiteSubdomain` in `server/db.ts` reusing existing `custom_domains`, `website_configs`, and `companies` tables (zero duplicate tables or workflows).
   - Enforced strict rejection of missing root-host routing (`400`), unverified/pending/failed custom domains (`403`), disabled inquiry forms (`403`), host/token mismatch (`403`), cross-tenant `Origin` mismatch (`403`), conflicting token aliases (`400`), and invalid/revoked tokens (`400`).
   - Preserved `publicFormToken` / `public_form_token` API and WebMCP compatibility in `index.html`, `src/main.tsx`, `server.ts`, and `public/.well-known/mcp/server-card.json`.
   - Kept `DEF-001` **OPEN** until persistent CRM lead creation is executed against real isolated MySQL staging.
2. **TASK-002 — Emergency Stop Deployment Safety (`RISK-001`)**
   - Hardened `server/autonomousEngine.ts` with serialized mutation queue (`enqueueEmergencyStopMutation`), monotonic `revision` and `requestSeq`/`lastStopRequestSeq` ordering (preventing a queued `resume` from overwriting a concurrent/newer `stop`, while allowing clean sequential operator resumes after a stop completes), and safe legacy `uploads/.emergency_stop.json` migration.
   - Note on `uploads/.emergency_stop.json`: confirmed the file is absent in the current workspace snapshot (deleted prior to Turn 1). Upgrade code safely migrates any existing deployment's legacy file into `.runtime-state/emergency_stop.json` (and mirrors `globalEmergencyStop: true` upward into `system_settings` if DB holds an empty or older `false`), only unlinking the legacy file after verified migration. Corrupt legacy files fail closed and are preserved for operator inspection.
3. **TASK-003 — Genuine Clean Install, Advisory Remediation & Behavioral Tests**
   - Added non-breaking scoped `overrides` in `package.json`: `satori` / `@shuding/opentype.js` -> `fflate@0.7.5`, `@remotion/studio` -> `semver@7.8.6`.
   - Executed genuine `npm ci --no-audit --no-fund` (exit `0`, 476 packages).
   - Confirmed `npm audit --omit=dev` reports **`found 0 vulnerabilities`** (down from 5 moderate advisories, zero breaking major upgrades).
   - Replaced string-only checks in `test/defectRemediation.test.ts` with real Express HTTP two-tenant tests, real Node child-process restart verification, legacy migration tests, concurrency tests, DB outage tests, and execution-halting checks.
   - Catch fixed during test run: replaced wall-clock `requestedAtMs` concurrency comparison with monotonic sequence counters after our behavioral test revealed that `effectiveMs = highestMs + 1` could cause a sequential `resume` in the same millisecond to be misinterpreted as concurrent with the prior `stop`.
4. **TASK-004 — Minimal GitHub Actions CI Workflow**
   - Created `.github/workflows/ci.yml` covering `push`/`pull_request`, Node 22, `npm ci`, `npm run lint`, `npm run build`, `npm test`, `npm run deploy:validate`, and `npm audit --omit=dev --audit-level=high`.
5. **TASK-005 — Isolated Real MySQL Staging Acceptance Tooling**
   - Created opt-in `server/scripts/stagingAcceptance.ts` (wired as `npm run db:staging:acceptance`). Refuses to run without `STAGING_ACCEPTANCE_ALLOWED=true` and refuses production mode or in-memory fallback.
6. **TASK-006 — Controlled External Provider Staging Acceptance**
   - Documented separated mock vs live provider checks in `docs/audit/STAGING_ACCEPTANCE.md` with exact callback URLs and no secret exposure.
7. **TASK-007 — Audit Documentation**
   - Updated all four files under `docs/audit/` with timestamps, commands, exit codes, changed files, remaining defects, external blockers, and rollback instructions.

## Turn 2 Changed Files
- `index.html`
- `src/main.tsx`
- `public/.well-known/mcp/server-card.json`
- `server.ts`
- `server/db.ts`
- `server/publicLeads.ts` (new single authoritative public lead routing & handler module)
- `server/autonomousEngine.ts`
- `server/scripts/stagingAcceptance.ts` (new explicit-opt-in real MySQL staging verifier)
- `.github/workflows/ci.yml` (new minimal GitHub Actions CI workflow)
- `package.json`
- `package-lock.json`
- `test/defectRemediation.test.ts`
- `docs/audit/DEFECT_REGISTER.md`
- `docs/audit/REMEDIATION_PROGRESS.md`
- `docs/audit/REGRESSION_EVIDENCE.md`
- `docs/audit/STAGING_ACCEPTANCE.md`

*(Turn 1 files remain in place: `server/googleOAuth.ts`, `server/migrator.ts`, `server/scheduler.ts`, `server/security.ts`, `schema.sql`, `test/phase8SourceTruthAndFailClosed.test.ts`.)*

## External Blockers (Genuine)
1. **Git / GitHub Operations**: No `.git` directory exists in this container (`fatal: not a git repository`). Creating an isolated implementation branch, committing, pushing, generating a new successor commit SHA, and obtaining a live GitHub CI run URL must be performed from the git-connected repository checkout.
2. **Real MySQL Staging Database**: `mysql`/`mysqld` binaries and DB env vars (`DB_HOST`, `DB_NAME`, `DB_USER`, `DATABASE_URL`, `MYSQL_URL`) are absent in this container (`npm run db:verify` exits `1`, `STATUS: UNAVAILABLE`). Real MySQL migrations, 34-table verification, atomic OAuth consume, multi-instance emergency stop persistence, and persistent CRM lead creation remain blocked pending an authorized isolated staging DB.
3. **External Provider Credentials**: `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, and live GBP/review staging bindings are unset.
4. **Production Untouched**: No production deployment, hosting, live database, or cron job changes were performed.
