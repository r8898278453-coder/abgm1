# ABGM Regression & Verification Evidence

Verified GitHub `main` baseline commit (push-triggered CI green): `e66ad08c3cf57f1b14f07c504ff41ee26d3987e2` (CI run: https://github.com/r8898278453-coder/abgm1/actions/runs/50409766606, SUCCESS)  
Turn 5 execution date: `2026-12-18` (CODE FREEZE — full 33-suite regression verification, Node `v22.24.0`, npm `10.9.9`).

## Turn 3 Commands, Timestamps & Exact Exit Codes

| Command | Timestamp (UTC) | Exit Code | Result |
| :--- | :--- | :--- | :--- |
| `npm ci --no-audit --no-fund` | `2026-12-18T23:18:05Z`–`23:18:22Z` | `0` | Clean install: `added 476 packages in 17s`. |
| `npm run lint` (`tsc --noEmit`) | `2026-12-18T23:18:23Z` | `0` | Zero TypeScript errors. |
| `npm run build` (`vite build && esbuild server.ts`) | `2026-12-18T23:18:30Z` | `0` | Client built in `6.92s` (`dist/client/index.html` `28.02 kB`, `assets/index-BSUDMB_n.js` `1,590.53 kB`); server `dist/server.cjs` `1.0mb` in `150ms`. |
| `npm run deploy:validate` | `2026-12-18T23:18:46Z` | `0` | Node `v22.24.0` PASS, Build Output Artifacts PASS, dev in-memory mode notice. |
| `npm audit --omit=dev` | `2026-12-18T23:18:48Z` | `0` | **`found 0 vulnerabilities`**. |
| `npm test` (run 1) | `2026-12-18T23:18:53Z`–`23:19:26Z` | `1` | 32 suites + DEF-001/002/RISK-001/002 passed; caught stale string assertion `serverTs.includes('evaluateSchedulerAuthorization(')` after moving shared handler into `server/scheduler.ts`. Fixed assertion. |
| `npx tsx test/defectRemediation.test.ts` | `2026-12-18T23:19:40Z`–`23:19:43Z` | `0` | Passed all DEF-001, DEF-002, RISK-001..003, Reconciliation, DEF-003, DEF-005, DEF-006, and DEF-007 checks. |
| `npm test` (final 33 suites) | `2026-12-18T23:19:50Z`–`23:20:35Z` | `0` | All 33 regression suites passed after test assertion fix. |

## Turn 4 Targeted Commands (DEF-008 — NOT Real MySQL)

| Command | Timestamp (UTC) | Exit Code | Result |
| :--- | :--- | :--- | :--- |
| `npx tsx test/defectRemediation.test.ts` | `2026-12-18T23:29:39Z`–`23:29:43Z` | `0` | PASS: DEF-001, DEF-002, RISK-001..003, Reconciliation, DEF-003, **DEF-008** (`@@hostname`, required non-root user, least-privilege grants, fresh-DB missing-table handling), DEF-005, DEF-006, and DEF-007. |
| `compile_applet` & `lint_applet` (`tsc --noEmit`) | `2026-12-18` (Turn 4 final check) | `0` | Build and TypeScript check passed after DEF-008 edits. |

## Turn 5 Code Freeze — Complete Regression Suite (NOT Real MySQL)

| Command | Timestamp (UTC) | Exit Code | Result |
| :--- | :--- | :--- | :--- |
| `npm test` (all 33 suites) | `2026-12-18T23:34:38Z`–`23:35:12Z` | `0` | All 33 configured regression suites passed on final frozen DEF-008 code (including `googleReviewReadback`, `reviewDispatchReservation`, `hostingerDatabaseMigration`, `e2eUserJourneyAudit`, `agentHttpProtocols`, `agentReadiness`, and `defectRemediation` covering `DEF-001`..`DEF-008` & `RISK-001`..`RISK-003`). |
| `compile_applet` & `lint_applet` (`tsc --noEmit`) | `2026-12-18` (Turn 5 final check) | `0` (verified in tool output) | Final code-freeze build and TypeScript check. |

## Behavioral Coverage Added in Turn 4 (Unit / Mock Pool — NOT Real MySQL)
- **DEF-008:** Verified `STAGING_ALLOWED_SERVER_HOSTS` checks actual `@@hostname` separately from `STAGING_ALLOWED_DB_HOSTS` (configured connection host); verified `STAGING_EXPECTED_DB_USER` is mandatory and matches configured `DB_USER`/URL user and `CURRENT_USER()` without `PROD_DB_USER` collision; verified `root` and `mysql.sys` are always rejected even when `STAGING_ALLOW_ROOT_USER=true` is passed; verified `assertLeastPrivilegeGrants()` allows database-scoped grants + `USAGE ON *.*` while rejecting empty grants, global privileges, `WITH GRANT OPTION`, cross-database grants, and wildcard DB scopes; verified `readOriginalEmergencyStopSettingSafely()` handles `ER_NO_SUCH_TABLE` (errno `1146`) on fresh DBs while re-throwing `ER_ACCESS_DENIED_ERROR` (errno `1045`).

## Behavioral Coverage Added in Turn 3 (Mock/In-Memory vs Real HTTP)
- **DEF-003 (Unit / Mock Pool — NOT real MySQL):** Verified `validateStagingDatabaseConfig`, `verifyConnectedDatabaseIdentity`, and `validateStagingDatabaseTarget` reject missing `STAGING_ACCEPTANCE_ALLOWED`, `NODE_ENV=production`, `IS_PRODUCTION=true`, empty allowlists, disallowed hosts, mismatched `STAGING_EXPECTED_DB_NAME`, forbidden/prod DB names (`abgm_prod`, `mysql`), `PROD_DB_NAME` collisions, `NULL` `SELECT DATABASE()`, disallowed `root` user, and mismatched `CURRENT_USER()` — strictly before any migration or write query executes.
- **DEF-005 (Unit / In-Memory — NOT real MySQL):** Verified `deleteSystemSetting('global_emergency_stop')` restores an originally absent setting cleanly to `null` and `restoreEmergencyStopMemorySnapshot()` preserves an originally stopped state (`globalEmergencyStop: true`) without accidentally resuming.
- **DEF-006 (Real Express HTTP Server + In-Memory Queue — NOT real MySQL):** Mounted shared `createSchedulerTickHandler` on both `POST /api/scheduler/tick` and `POST /api/cron/tick`. Verified missing credentials (`403`), wrong `x-cron-secret` (`403`), and unauthorized authenticated user (`403`) produce zero tick executions; verified valid `x-cron-secret` (`200`) and `platform_admin` (`200`) execute ticks; verified duplicate `idempotency_key` deduplicates and concurrent authorized HTTP ticks process a due job exactly once; verified emergency stop returns `200` with `processedCount: 0` and `processed: 0`.
- **DEF-007 (Real Express HTTP Server + In-Memory DB — NOT real MySQL):** Verified token-routed root-domain submissions reject cross-tenant active `Origin` (`403 ORIGIN_TENANT_MISMATCH`) and registered unverified `Origin` (`403 ORIGIN_DOMAIN_NOT_VERIFIED`), while allowing matching tenant `Origin` (`201`), platform root `Origin` (`201`), unregistered external static-export `Origin` (`201`), and API requests without `Origin` (`201`).

## Not Yet Verified Locally (Requires Isolated Staging Infrastructure)
- Real MySQL execution of fresh migration (`001`–`018`) and upgrade migration from previous pre-`018` schema.
- Real MySQL independent-connection `FOR UPDATE` OAuth state atomic consumption race.
- True two-process (`tmpDirA` + `tmpDirB`) emergency stop propagation against shared isolated MySQL (`DEF-004`).
- Real MySQL persistent two-tenant lead creation (`DEF-001`) and scheduler queue recovery (`DEF-006`).
- Real Google Business Profile OAuth callback, replay rejection, location binding, dispatch reservation, and live review readback.
