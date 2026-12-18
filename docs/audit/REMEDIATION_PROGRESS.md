# ABGM Remediation Progress

Original baseline commit: `d1c222ade6e28920e6bd402c1c362223485ef519`  
Turn 1 GitHub `main` HEAD: `bd1548157730a4dfaeedae02eadf067323583e2f`  
Verified GitHub `main` HEAD (push-triggered CI green): `804d97c9d6517a8e7a2ae346f5cd269110c9942f`  
Updated: `2026-12-18T23:20:00Z`

## Turn 3 Completed Work — Final Staging Safety Corrections (DEF-003..007)
1. **DEF-003 — Database Isolation Guard (`server/scripts/stagingAcceptance.ts`)**
   - Added `validateStagingDatabaseConfig()`, `verifyConnectedDatabaseIdentity()`, and `validateStagingDatabaseTarget()`.
   - Verifies actual connected DB identity via `SELECT DATABASE()`, `@@hostname`, `CURRENT_USER()` before any migration or write.
   - Requires explicit `STAGING_DB_ALLOWLIST`, `STAGING_EXPECTED_DB_NAME`, and `STAGING_ALLOWED_DB_HOSTS`, rejects system/prod DB patterns, rejects matches against `PROD_DB_NAME` / `PRODUCTION_DATABASE_URL`, and blocks `root` unless explicitly overridden.
   - Added negative and positive unit tests in `test/defectRemediation.test.ts`.
2. **DEF-004 — Actual Multi-Instance Emergency Stop Verification (`server/autonomousEngine.ts`, `server/scripts/stagingAcceptance.ts`)**
   - Added `EMERGENCY_STOP_RUNTIME_DIR` support so independent Node.js processes use truly separate runtime state directories.
   - Added cross-instance stale-resume protection so an older/stale resume never overwrites a newer emergency stop in DB.
   - Upgraded `stagingAcceptance.ts` to spawn independent child processes (`tmpDirA`, `tmpDirB` seeded with stale `false`) verifying cross-process stop propagation, scheduler/action blocking, restart, DB outage fail-closed, stale-stop protection, concurrent stop/resume, and recovery.
3. **DEF-005 — Complete Emergency Stop Cleanup (`server/db.ts`, `server/autonomousEngine.ts`, `server/scripts/stagingAcceptance.ts`)**
   - Added `deleteSystemSetting()` in `server/db.ts` plus `getEmergencyStopMemorySnapshot()` and `restoreEmergencyStopMemorySnapshot()` in `server/autonomousEngine.ts`.
   - `stagingAcceptance.ts` snapshots exact original DB setting presence/value, local file presence/content, and in-memory state; restores and reads back all state in `finally` on both success and failure; and exits non-zero on ANY cleanup failure (never warns-and-passes, never resumes a previously stopped environment).
4. **DEF-006 — Real HTTP Scheduler Verification (`server/scheduler.ts`, `server.ts`, `test/defectRemediation.test.ts`, `server/scripts/stagingAcceptance.ts`)**
   - Extracted shared `createSchedulerTickHandler()` in `server/scheduler.ts` and mounted it on both `POST /api/scheduler/tick` and `POST /api/cron/tick` in `server.ts`.
   - Added real Express HTTP tests covering missing credentials, wrong secret, unauthorized user, valid secret, `platform_admin`, zero side effects on rejected calls, concurrent duplicate prevention, queue recovery (`enqueueJob`), and emergency stop enforcement.
5. **DEF-007 — Unified Public Lead `Origin` Validation (`server/publicLeads.ts`, `test/defectRemediation.test.ts`, `server/scripts/stagingAcceptance.ts`)**
   - Enforced `Origin`-vs-`targetCompany` validation for **both** host-routed and token-routed root-domain submissions: blocks cross-tenant active `Origin` (`403 ORIGIN_TENANT_MISMATCH`) and registered unverified `Origin` (`403 ORIGIN_DOMAIN_NOT_VERIFIED`) while preserving API clients (no `Origin`), platform root `Origin`, matching tenant `Origin`, and unregistered external static-export `Origin` with valid token.
6. **Independent-Connection OAuth Race & Reverse-Proxy Review**
   - Upgraded `stagingAcceptance.ts` OAuth atomic consume check to open two separate `mysql.createConnection()` connections.
   - Documented Hostinger 1-hop `trust proxy` / `Host` / `X-Forwarded-Host` guidance and fresh-vs-upgrade MySQL verification steps in `docs/audit/STAGING_ACCEPTANCE.md`.

## Turn 3 Changed Files
- `server/db.ts`
- `server/autonomousEngine.ts`
- `server/publicLeads.ts`
- `server/scheduler.ts`
- `server.ts`
- `server/scripts/stagingAcceptance.ts`
- `test/defectRemediation.test.ts`
- `docs/audit/DEFECT_REGISTER.md`
- `docs/audit/REMEDIATION_PROGRESS.md`
- `docs/audit/REGRESSION_EVIDENCE.md`
- `docs/audit/STAGING_ACCEPTANCE.md`

*(Previous Turn 1–2 files retained: `index.html`, `src/main.tsx`, `public/.well-known/mcp/server-card.json`, `server/googleOAuth.ts`, `server/migrator.ts`, `server/security.ts`, `schema.sql`, `.github/workflows/ci.yml`, `package.json`, `package-lock.json`, `test/phase8SourceTruthAndFailClosed.test.ts`.)*

## Remaining External Blockers
- **Isolated Real MySQL Database:** No MySQL server or staging DB credentials exist in this container (`npm run db:verify` unavailable). Required to execute fresh migrations, upgrade migration from pre-`018` schema, `018_google_oauth_states` + 34 canonical tables, independent-connection OAuth race, two-process emergency stop (`DEF-004`), persistent two-tenant lead creation (`DEF-001`), and MySQL-backed scheduler queue recovery (`DEF-006`).
- **Live Google Provider Staging Credentials:** Required for live OAuth authorization/callback, replay prevention, GBP location binding, dispatch reservation, real review readback, and timeout/auth failure retry handling.
- **Successor Commit SHA (Turn 3):** Previous GitHub commit `804d97c9d6517a8e7a2ae346f5cd269110c9942f` and push-triggered CI are confirmed green; this container has no `.git` directory, so committing/pushing Turn 3's edits must be run from the git-connected repository checkout.
- **Production Readiness:** Remains **NO-GO** until isolated MySQL and real Google provider acceptance are verified.
