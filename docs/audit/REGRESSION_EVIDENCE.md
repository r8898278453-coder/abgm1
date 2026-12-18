# ABGM Regression & Verification Evidence

Executed on `2026-12-18` (UTC window `23:01:31Z` – `23:05:52Z`, Node `v22.24.0`, npm `10.9.9`).

## Turn 2 Commands, Timestamps & Exact Exit Codes

| Command | Timestamp (UTC) | Exit Code | Result |
| :--- | :--- | :--- | :--- |
| `npm install --package-lock-only --no-audit --no-fund` | `2026-12-18T23:01:31Z` | `0` | Updated lockfile metadata (`up to date in 826ms`). |
| `npm ci --no-audit --no-fund` (first pass) | `2026-12-18T23:01:31Z`–`23:02:14Z` | `0` | Genuine clean install: `added 479 packages in 42s`. |
| `npm ls fflate semver --omit=dev` (detected stale nested `semver@7.5.3`) | `2026-12-18T23:02:20Z` | `1` | Caught stale lockfile pin `node_modules/@remotion/studio/node_modules/semver@7.5.3` despite override; `fflate@0.7.5` already resolved. |
| Lockfile prune of stale nested `semver` + `npm install --no-audit --no-fund` | `2026-12-18T23:02:39Z` | `0` | `removed 3 packages in 946ms`; override cleanly took effect. |
| `npm ci --no-audit --no-fund` (final clean install) | `2026-12-18T23:02:40Z`–`23:03:03Z` | `0` | `added 476 packages in 15s`. |
| `npm ls fflate semver --omit=dev` (final) | `2026-12-18T23:03:03Z` | `0` | `fflate@0.7.5` (deduped), `semver@7.8.6` (deduped); `@babel/core` keeps `semver@6.3.2` untouched. |
| `npm audit --omit=dev` (initial before override) | prior check | `1` | 5 moderate (`fflate`, `satori`, `semver`, `@remotion/studio`, `@remotion/bundler`), 0 high, 0 critical. |
| `npm audit --omit=dev` (final after override) | `2026-12-18T23:04:22Z` | `0` | **`found 0 vulnerabilities`**. |
| `npm run lint` (`tsc --noEmit`) — run 1 | `2026-12-18T23:03:08Z` | `2` | Caught union narrowing on `server/publicLeads.ts(343)` (`strictNullChecks: false`) and `.success` vs `.status === 'BLOCKED'` in `test/defectRemediation.test.ts(473)`. Fixed both. |
| `npm run lint` (`tsc --noEmit`) — final | `2026-12-18T23:03:54Z` | `0` | Zero TypeScript errors. |
| `npm run build` (`vite build && esbuild server.ts`) — final | `2026-12-18T23:04:00Z` | `0` | Client built in `6.93s` (`dist/client/index.html` `28.02 kB`, `assets/index-BSUDMB_n.js` `1,590.53 kB`); server bundle `dist/server.cjs` `1.0mb` in `107ms`. |
| `npm run deploy:validate` | `2026-12-18T23:04:20Z` | `0` | Node `v22.24.0` PASS, Build Output Artifacts PASS, dev in-memory mode notice. |
| `npm run db:verify` | `2026-12-18T23:04:21Z` | `1` (expected blocker) | `Connection: FAIL`, `STATUS: UNAVAILABLE` (no MySQL host/credentials in container). |
| `npm test` (33 suites) — run 1 | `2026-12-18T23:04:26Z`–`23:04:58Z` | `1` | Caught real sequential-after-stop resume bug caused by wall-clock `requestedAtMs < effectiveMs + 1` in `server/autonomousEngine.ts`. Fixed with monotonic `requestSeq` / `lastStopRequestSeq`. |
| `npm test` (33 suites) — final | `2026-12-18T23:05:19Z`–`23:05:52Z` | `0` | **All 33 regression test suites passed.** |

## Dependency Advisory Resolution Detail (5 Moderate -> 0 Vulnerabilities)
Prior moderate advisories (no high/critical):
1. `fflate` (`0.7.0 - 0.7.4`, GHSA-px8p-9vwx-vf98, ZIP64 infinite loop in `unzipSync`) & direct parent `satori` (`0.33.0 - 0.64.0`) — npm audit proposed breaking major `satori@0.67.1`. Resolved non-breakingly via scoped override `fflate@0.7.5` (same minor line).
2. `semver` (`7.0.0 - 7.8.5`, GHSA-rfgr-cjwv-66j6, ReDoS in range parsing) & parents `@remotion/studio`, `@remotion/bundler` (`4.0.90 - 4.0.550`) — npm audit proposed breaking downgrade `@remotion/bundler@4.0.89`. Resolved non-breakingly via scoped override `@remotion/studio > semver@7.8.6` (already used by `css-loader@7.1.4` in this dependency tree).

## Behavioral Evidence (`test/defectRemediation.test.ts` — Mock/In-Memory vs Real HTTP)
- **DEF-001 (Real Express HTTP Server + In-Memory DB — NOT real MySQL)**:
  - Verified `index.html` has NO `lead-form-token` / `publicFormToken` input for ordinary customers.
  - Verified `GET /api/public/forms/context` on verified custom domain returns `routed: true`, business name, and `inquiryEnabled: true` without exposing `company_id` or `publicFormToken`.
  - Verified `POST /api/public/leads` without token on active custom domain -> `201` (`custom_domain`), Tenant A only.
  - Verified `POST /api/public/leads` without token on tenant subdomain -> `201` (`subdomain`), Tenant B only.
  - Verified `POST /api/public/leads` on root host with `public_form_token` alias -> `201` (`public_form_token`), matching tenant only.
  - Verified rejections: root host with no token (`400 MISSING_TENANT_ROUTE`), unverified pending domain (`403 DOMAIN_NOT_VERIFIED`), host/token mismatch (`403 TENANT_ROUTING_MISMATCH`), cross-tenant `Origin` mismatch (`403 ORIGIN_TENANT_MISMATCH`), conflicting token aliases (`400`), invalid token (`400 UNKNOWN_OR_REVOKED_TOKEN`), disabled inquiry form for BOTH domain and token (`403 INQUIRY_FORM_DISABLED`).
  - Verified zero cross-tenant CRM leakage (`Tenant A: 2 leads`, `Tenant B: 1 lead`).
- **DEF-002 (Sandboxed VM Execution)**:
  - Verified idempotent WebMCP registration (3 tools, no duplicates on re-run), host-routed submit without token, `public_form_token` normalization, Bearer forwarding for `scan_local_seo_ranks`, and safe error handling on non-JSON `500`/`401`.
- **RISK-001 (Local FS + Child Process Restart + Mock DB Outage)**:
  - Existing stopped state in legacy `uploads/.emergency_stop.json` migrated safely into `.runtime-state/emergency_stop.json`, kept `true`, and cleaned up only after durable write.
  - Real Node/tsx **child process restart** immediately observed `STOPPED=true`.
  - Corrupt legacy file stayed fail-closed and was NOT deleted.
  - Corrupt local `.runtime-state/emergency_stop.json` stayed fail-closed across sync, async, and hydration.
  - Production DB outage rejected `setGlobalEmergencyStop(false)` and `persistGlobalEmergencyStop(false)` (`503`), returned `true` from `isGlobalEmergencyStopActiveAsync()`, and threw `DATABASE_UNAVAILABLE` on hydration.
  - Concurrent `Promise.all([persistGlobalEmergencyStop(false), persistGlobalEmergencyStop(true)])` left system stopped (`true`); subsequent sequential `await persistGlobalEmergencyStop(false)` resumed cleanly (`false`).
  - Scheduler (`runSchedulerTick`, `runAutoPublishJob`, `runDailyDigestJob`, `runHourlyReviewReminderJob`) and `executeAutonomousAction` halted (`BLOCKED`) when active.
- **RISK-002 (In-Memory & Mock MySQL — NOT real MySQL/Google)**:
  - Nonce cookie flags (`HttpOnly; SameSite=None; Secure`, no `Partitioned`), mismatched nonce single-use burn, happy-path consume, replay rejection, `Promise.all` concurrent race single-use guarantee, expiration rejection, redirect URI mismatch rejection, migration `018_google_oauth_states` and 34 canonical tables check, callback tenant/user binding check.
- **RISK-003 (Unit)**:
  - Mandatory scheduler auth across all environments (`evaluateSchedulerAuthorization`).
- **Google Review Reconciliation (Unit/Mock — NOT live Google)**:
  - `approvedReplyMatches` positive/negative checks + `googleReviewReadback.test.ts` + `reviewDispatchReservation.test.ts`.

## Verification Gaps (Not Covered by Local/Mock Runs)
- Real MySQL execution of migrations `001`–`018`, 34 canonical tables, `018_google_oauth_states` `FOR UPDATE` locking, multi-instance emergency stop persistence, persistent CRM leads, and queue recovery.
- Live Google OAuth popup/callback round-trip and real GBP review dispatch/readback reconciliation.
- Live GitHub Actions CI run (`ci.yml` committed/pushed on isolated branch).
