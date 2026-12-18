# ABGM Regression & Verification Evidence

Executed on `2026-12-18` (Node `v22.24.0`, npm `10.9.9`).

## Commands & Actual Outcomes

| Command | Exit Code | Result |
| :--- | :--- | :--- |
| `npm install --package-lock-only --no-audit --no-fund` | `0` | Generated `package-lock.json` (126,593 bytes); `bun.lock` retained (149,399 bytes). |
| `npm ci --dry-run --no-audit --no-fund` | `0` | `up to date in 788ms` — lockfile consistent with `package.json`. |
| `npm run lint` (`tsc --noEmit`) | `0` | Passed with zero TypeScript errors. |
| `npm run build` (`compile_applet`) | `0` | Vite client build + esbuild `dist/server.cjs` bundle succeeded. |
| `npm test` (33 test scripts including `test/defectRemediation.test.ts`) | `0` | All 33 regression scripts passed. |
| `npm run deploy:validate` | `0` | Node `v22.24.0` PASS, build artifacts PASS, non-prod in-memory mode notice. |
| `npm run db:verify` | `1` (expected blocker) | `Connection: FAIL`, `STATUS: UNAVAILABLE` (no MySQL host/credentials in container). |
| `npm audit --omit=dev --json` | `0` | `critical: 0`, `high: 0`, `moderate: 5`, `low: 0`, `info: 0`. |

## Defect-Wise Test Coverage (`test/defectRemediation.test.ts`)
- **DEF-001**: Verified `index.html` form `action="/api/public/leads"`, `method="POST"`, required `phone` & `publicFormToken`, optional `email`, `server.ts` `public_form_token` alias resolution, `server-card.json` required schema `["name", "phone", "publicFormToken"]`, and tenant-isolated token routing (`findCompanyByPublicFormToken` + zero cross-tenant lead leakage).
- **DEF-002**: Executed `index.html` inline WebMCP script in a sandboxed VM — confirmed exactly 3 registered tools, idempotent re-run guard (no duplicate registration), client-side missing-field 400 rejection, `public_form_token` -> `publicFormToken` normalization, Bearer token forwarding for `scan_local_seo_ranks`, and safe error handling on non-JSON 500 and 401 responses.
- **RISK-001**: Confirmed atomic write cleans up `.tmp` files, scheduler tick/auto-publish/daily-digest/hourly-reminder all skip when emergency stop is active, production mode blocks unawaited sync `setGlobalEmergencyStop(false)`, corrupt `.runtime-state/emergency_stop.json` fails closed on sync/async checks and is not overwritten by hydration, and `server.ts` awaits `persistGlobalEmergencyStop()` without swallowing startup hydration errors.
- **RISK-002**: Confirmed `HttpOnly; SameSite=None; Secure` (no `Partitioned`) nonce cookie, mismatched nonce rejection with single-use state burn, happy-path state consumption, replay rejection, concurrent race single-use guarantee (`Promise.all` succeeds strictly once), expiration rejection, redirect URI mismatch rejection, migration `018_google_oauth_states` and `schema.sql` registration, and `server.ts` callback `user.id` + `company.id` binding assertions.
- **RISK-003**: Confirmed `evaluateSchedulerAuthorization()` rejects missing secret, empty secret, wrong secret, and non-admin callers unconditionally; accepts matching `CRON_SECRET` and `isPlatformAdmin: true`; and verified `server.ts` removed `if (isProductionEnvironment() || expectedSecret)`.
- **Google Review Reconciliation**: Confirmed `approvedReplyMatches()` accepts only matching approved replies with valid timestamps and rejects pending or mismatched replies (full suite also ran `test/googleReviewReadback.test.ts` and `test/reviewDispatchReservation.test.ts`).

## Existing Suites Re-Verified in `npm test`
- `googleReviewReadback.test.ts` (PASS)
- `reviewDispatchReservation.test.ts` (PASS)
- `hostingerDatabaseMigration.test.ts` (PASS, mock MySQL including `018_google_oauth_states`!)
- `phase8SourceTruthAndFailClosed.test.ts` (PASS, 34 canonical tables)
- `autonomousGovernance.test.ts` (PASS, 10/10)
- `e2eUserJourneyAudit.test.ts` (PASS, 9/9)
- `agentHttpProtocols.test.ts` (PASS, 8/8)
- `agentReadiness.test.ts` (PASS, 19/19)
- Plus all remaining 24 domain & security suites (PASS).

## Gaps Not Verified Locally
- Real MySQL execution of migrations `001`–`018` (`db:migrate` / `db:verify`).
- Live Google Business Profile OAuth callback round-trip and live review readback.
- GitHub Actions CI run (no `.git` repo in container).
