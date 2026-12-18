# ABGM Staging Acceptance & Release Recommendation

Updated: `2026-12-18T23:06:00Z`

## Staging Readiness Verdict
**HOLD FOR ISOLATED STAGING VERIFICATION (Do Not Promote to Production Yet)**

Code-level remediation, clean dependency install (`npm ci`), zero-vulnerability production audit (`npm audit --omit=dev`), TypeScript typecheck, production build, deployment pre-flight validation, all 33 behavioral/regression suites, minimal GitHub CI workflow (`.github/workflows/ci.yml`), and opt-in real-MySQL acceptance script (`server/scripts/stagingAcceptance.ts`) are complete and passing locally.

`DEF-001` and operational risks (`RISK-001`, `RISK-002`, `RISK-003`) remain **OPEN** until executed against an authorized isolated MySQL staging database, live GitHub CI pipeline, and controlled external provider sandbox/staging accounts. Mock/in-memory tests do **not** substitute for real database or live provider verification.

---

## 1. Git & CI Verification (External Blocker in Container)
Because this container has no `.git` directory, run from the git-connected repository checkout:
- [ ] Create isolated branch from `bd1548157730a4dfaeedae02eadf067323583e2f` (e.g. `git checkout -b remediation/task-001-007-staging-prep`).
- [ ] Commit changed files and push branch to `origin`.
- [ ] Confirm GitHub Actions workflow `.github/workflows/ci.yml` runs on push and passes (`npm ci`, `npm run lint`, `npm run build`, `npm test`, `npm run deploy:validate`, `npm audit --omit=dev --audit-level=high`).
- [ ] Record exact branch name, successor commit SHA, and green CI run URL in `docs/audit/REGRESSION_EVIDENCE.md`.

## 2. Isolated Real MySQL Staging Acceptance (TASK-005)
Run strictly against an authorized, isolated **non-production** MySQL database (never production):
```bash
# Required env vars in staging shell (never commit or paste secrets):
# DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD (or DATABASE_URL)
# STAGING_ACCEPTANCE_ALLOWED=true
# NODE_ENV=test

npm run db:migrate
npm run db:verify
npm run db:staging:acceptance
```
Checklist (all must execute against **real MySQL**, not mock/in-memory):
- [ ] Fresh database migration (`001`–`018`) passes cleanly.
- [ ] Upgrade migration from previous pre-`018` schema passes cleanly without data loss.
- [ ] Migration `018_google_oauth_states` exists with `state_hash` PK and `idx_gos_company_user`, `idx_gos_expires`.
- [ ] All 34 canonical tables verified (`STATUS: READY`).
- [ ] Concurrent OAuth state consumption (`Promise.all` against MySQL `SELECT ... FOR UPDATE` + conditional `UPDATE`) succeeds strictly once; replay and expired rows return `null`.
- [ ] Multi-instance emergency stop persistence: toggle ON on Instance A -> confirm Instance B reads `true` via `system_settings.global_emergency_stop` -> confirm restart preserves `true` -> confirm DB outage fails closed (`503` on toggle, paused execution/scheduler) -> confirm legacy `uploads/.emergency_stop.json` with `true` is never reset during upgrade.
- [ ] Public lead capture persistence with >=2 tenants: verified custom domain and subdomain auto-route without manual token entry; unverified domain (`403`), disabled inquiry form (`403`), cross-tenant host/token mismatch (`403`), and root host without token (`400`) all rejected; zero cross-tenant leakage in MySQL `leads` table.
- [ ] Scheduler authorization & queue recovery: unauthenticated `POST /api/scheduler/tick` and `/api/cron/tick` return `403`; valid `x-cron-secret` returns `200` and recovers pending jobs cleanly once emergency stop is `false`.

## 3. Controlled External Provider Staging Tests (TASK-006)
*Mock/unit verification (already PASS in `npm test`):* `googleReviewReadback.test.ts`, `reviewDispatchReservation.test.ts`, `defectRemediation.test.ts` (OAuth state cookie flags, nonce mismatch burn, replay, expiration, redirect URI mismatch).

*Live provider verification (must be executed in staging with staging credentials configured as environment variables — **do not share or paste credentials in chat**):*
- Configure authorized Google OAuth redirect URIs in Google Cloud Console:
  - Dev runtime: `https://ais-dev-dpbqd7mmvpks7bbvaaezu5-169793351113.asia-southeast1.run.app/api/google/oauth/callback`
  - Shared/preview runtime: `https://ais-pre-dpbqd7mmvpks7bbvaaezu5-169793351113.asia-southeast1.run.app/api/google/oauth/callback`
  - Staging domain: `https://<staging-host>/api/google/oauth/callback`
- [ ] Google OAuth authorization & callback: initiate `GET /api/google/oauth/url`, verify `google_oauth_states` stores SHA-256 `state_hash` (not raw state), complete callback, verify encrypted token binding matches initiating `company_id` and `user_id` only.
- [ ] OAuth replay prevention: replay exact callback URL (`state` + `code`) and confirm rejection with no token overwrite.
- [ ] Google Business Profile tenant/location binding: confirm Tenant A cannot link or query Tenant B's GBP location resource.
- [ ] Google review dispatch reservation: confirm `reserveGoogleReviewDispatch` blocks duplicate concurrent outbound reply dispatches for the same review.
- [ ] Actual provider readback & reconciliation: post a controlled reply on a test/staging GBP location, confirm provider readback transitions state only after `updateTime` + matching comment + `APPROVED` state are observed.
- [ ] Provider timeout, auth failure, and retry handling: simulate expired/revoked access token and upstream timeout; confirm honest failure/unavailable state (never fabricated success) and safe retry behavior without duplicate replies.

## 4. Rollback Instructions
1. **Application Rollback**:
   - Revert deployment artifact / git branch back to `bd1548157730a4dfaeedae02eadf067323583e2f` (or baseline `d1c222ade6e28920e6bd402c1c362223485ef519` if reverting Turn 1 + Turn 2 together).
   - Rebuild cleanly with `npm ci && npm run build`.
2. **Database Rollback (Non-Destructive)**:
   - Migration `018_google_oauth_states` is strictly additive (`CREATE TABLE google_oauth_states`). Previous application versions ignore this table safely; **do not drop** it during rollback to preserve auditability unless running a planned cleanup.
   - Before any emergency stop rollback, inspect `system_settings` (`setting_key = 'global_emergency_stop'`) and `.runtime-state/emergency_stop.json` so an active emergency stop is **never** accidentally cleared during rollback.
3. **Dependency Rollback**:
   - Removing `"overrides"` in `package.json` and regenerating `package-lock.json` restores prior transitive versions (reintroducing the 5 moderate advisories) if any unforeseen runtime incompatibility ever appears in `satori` or `@remotion/studio`.
4. **Verification After Rollback**:
   - Run `npm run deploy:validate` and confirm `/api/health` returns `200`, `POST /api/scheduler/tick` enforces auth (`403` unauthenticated), and emergency stop state matches operator intent.
