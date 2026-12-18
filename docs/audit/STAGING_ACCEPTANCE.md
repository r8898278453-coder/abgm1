# ABGM Staging Acceptance & Release Recommendation

Updated: `2026-12-18`

## Release Recommendation
**HOLD FOR STAGING VERIFICATION (Conditional Go Once External Checks Pass)**

All code-level defects and risks requested (`DEF-001`, `DEF-002`, `RISK-001`, `RISK-002`, `RISK-003`, `package-lock.json`, and regression tests) are implemented and verified locally (`tsc --noEmit`, `npm run build`, `npm ci --dry-run`, all 33 `npm test` suites, and `npm run deploy:validate` exit `0`). Do **not** promote directly to production until the staging checklist below is executed against a real MySQL database and git-connected CI pipeline.

## Pre-Production Staging Acceptance Checklist
- [ ] **Git & CI**: Apply/commit these changes onto an isolated implementation branch in the GitHub repository, push, and verify green CI run link.
- [ ] **Clean Install**: Run `npm ci` in CI / staging build environment using the committed `package-lock.json`.
- [ ] **MySQL Migration `018_google_oauth_states`**: Run `npm run db:migrate && npm run db:verify` against staging MySQL (verify `STATUS: READY`, 34 canonical tables, `google_oauth_states` primary key & indexes present).
- [ ] **Emergency Stop Durability (Multi-Instance / Restart)**:
  - Toggle global emergency stop ON via `POST /api/autonomous/kill-switch` as `platform_admin`.
  - Confirm `system_settings` row `global_emergency_stop` equals `true` and survives process restart.
  - Confirm `POST /api/scheduler/tick` and autonomous execution skip all work while ON.
  - Confirm DB interruption fails closed (`503` on toggle, paused execution).
- [ ] **Google OAuth State Flow (Live Staging)**:
  - Set `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, and `APP_URL` in staging.
  - Confirm `GET /api/google/oauth/url` writes SHA-256 `state_hash` row to `google_oauth_states`.
  - Complete callback once; verify token stored under the initiating tenant only.
  - Replay callback URL with same `state` and confirm rejection.
  - Verify expired row (>10m) and mismatched `redirect_uri`/nonce rejection.
- [ ] **Scheduler Authorization**:
  - Set `CRON_SECRET` in staging.
  - Confirm unauthenticated `POST /api/scheduler/tick` and `/api/cron/tick` return `403` in both staging and production.
  - Confirm valid `x-cron-secret` header returns `200` and triggers queue/publish recovery.
- [ ] **Public Lead Capture & WebMCP**:
  - Submit inquiry using valid workspace `public_form_token` and `publicFormToken` against staging `POST /api/public/leads`; confirm tenant-scoped DB insert and `400` on invalid/missing token.
- [ ] **Google Review Reconciliation**:
  - Test readback verification against a connected staging GBP location (`GOOGLE_PUBLISHED` / `DISPATCH_RESERVED` reconciliation).
- [ ] **Dependency Audit Review**:
  - Review the 5 moderate advisories reported by `npm audit --omit=dev` (0 high, 0 critical) during release triage.
