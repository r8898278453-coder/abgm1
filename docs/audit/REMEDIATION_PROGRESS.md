# ABGM Remediation Progress

Baseline commit referenced: `d1c222ade6e28920e6bd402c1c362223485ef519`  
Updated: `2026-12-18`

## Completed Tasks
1. **DEF-001 & DEF-002 (Public Lead Capture & WebMCP)**
   - Updated `index.html`, `src/main.tsx`, `server.ts`, and `public/.well-known/mcp/server-card.json`.
   - Aligned form validation, `public_form_token` alias support, MCP schema, idempotency guard, safe response parsing, and honest error reporting.
2. **RISK-001 (Durable Fail-Closed Emergency Stop)**
   - Updated `server/autonomousEngine.ts`, `server/scheduler.ts`, and `server.ts`.
   - Implemented fsync atomic local writes with read-back, awaited `persistGlobalEmergencyStop()` with DB read-back verification, fail-closed `isGlobalEmergencyStopActiveAsync()`, corrupt-state protection, and production sync-resume denial.
   - Note: legacy `uploads/.emergency_stop.json` was removed externally prior to this run.
3. **RISK-002 (Durable Google OAuth State & Replay Prevention)**
   - Updated `server/migrator.ts` (`018_google_oauth_states`, 34 canonical tables), `schema.sql`, `server/db.ts`, `server/googleOAuth.ts`, `server.ts`, and `test/phase8SourceTruthAndFailClosed.test.ts`.
   - Replaced in-memory OAuth state `Map` with SHA-256 hashed durable storage, transactional single-use consumption, TTL expiration, redirect URI binding, constant-time nonce validation, and strict callback tenant/user verification.
4. **RISK-003 (Mandatory Scheduler Authorization)**
   - Added `evaluateSchedulerAuthorization()` to `server/security.ts` and enforced it unconditionally on `POST /api/scheduler/tick` and `POST /api/cron/tick` in `server.ts`.
5. **Lockfile Generation & Verification**
   - Generated `package-lock.json` (126,593 bytes) and confirmed `npm ci --dry-run` passes.
6. **Regression Tests**
   - Added `test/defectRemediation.test.ts` and wired it into `npm test`.
   - Verified `npm run lint`, `npm run build`, all 33 scripts in `npm test`, and `npm run deploy:validate` exit 0.

## Changed Files
- `index.html`
- `src/main.tsx`
- `server.ts`
- `server/autonomousEngine.ts`
- `server/db.ts`
- `server/googleOAuth.ts`
- `server/migrator.ts`
- `server/scheduler.ts`
- `server/security.ts`
- `schema.sql`
- `public/.well-known/mcp/server-card.json`
- `package.json`
- `package-lock.json` (new)
- `test/defectRemediation.test.ts` (new)
- `test/phase8SourceTruthAndFailClosed.test.ts`
- `docs/audit/DEFECT_REGISTER.md` (new)
- `docs/audit/REMEDIATION_PROGRESS.md` (new)
- `docs/audit/REGRESSION_EVIDENCE.md` (new)
- `docs/audit/STAGING_ACCEPTANCE.md` (new)

## External Blockers (Not Technically Achievable Inside Container)
1. **Git / GitHub Operations**: This workspace has no `.git` directory (`fatal: not a git repository`). Creating an isolated implementation branch, generating a successor commit SHA, pushing to GitHub, and retrieving a GitHub CI run URL require running in the git-connected repository checkout.
2. **Live MySQL / Staging Database**: No `mysql`/`mysqld` binary or database credentials exist in this container (`npm run db:verify` returns `Connection: FAIL / STATUS: UNAVAILABLE`). Migration `018_google_oauth_states` and DB-backed emergency stop / OAuth state behavior are verified via unit tests and mock MySQL migration tests, not against a live MySQL instance.
3. **Live External Providers**: Live Google Business Profile OAuth credentials and real review reconciliation endpoints require staging secrets (`GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `APP_URL`).
4. **Production / Hosting / Cron Changes**: Intentionally untouched per policy (no production DB, hosting, or cron modifications made).
