# ABGM Regression & Verification Evidence

Verified GitHub `main` baseline commit (push-triggered CI green): `804d97c9d6517a8e7a2ae346f5cd269110c9942f`  
Turn 3 execution date: `2026-12-18` (UTC window `23:18:05Z` – `23:20:35Z`, Node `v22.24.0`, npm `10.9.9`).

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
