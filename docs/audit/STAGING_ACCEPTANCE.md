# ABGM Staging Acceptance & Release Recommendation

Verified GitHub `main` commit (push-triggered CI green): `804d97c9d6517a8e7a2ae346f5cd269110c9942f`  
Updated: `2026-12-18T23:20:00Z`

## Production Release Recommendation
**NO-GO (Hold for Isolated MySQL & Real Google Provider Staging Acceptance)**

Production readiness must remain **NO-GO** until isolated MySQL staging acceptance (fresh + upgrade migrations, real two-process emergency stop, independent-connection OAuth atomic consume, persistent two-tenant lead capture, and MySQL scheduler recovery) and controlled real Google provider acceptance pass with recorded evidence.

---

## 1. Hostinger Reverse-Proxy & `Host` Header Review
- `server.ts` configures `app.set('trust proxy', trustProxyHops)` with `TRUST_PROXY_HOPS` defaulting to `1`, matching Hostinger's single LiteSpeed/Nginx reverse-proxy hop.
- Express derives `req.hostname` from trusted proxy forwarding only up to `trustProxyHops` hops; external clients cannot prepend arbitrary extra hops to spoof `X-Forwarded-Host` or `X-Forwarded-For`.
- **Deployment prerequisite:**
  - If an additional CDN/proxy (e.g., Cloudflare) sits in front of Hostinger (`Client → Cloudflare → Hostinger Proxy → Node`), set `TRUST_PROXY_HOPS=2` (exact hop count; never `true`).
  - Ensure the Node.js process port is reachable only via the reverse proxy so untrusted clients cannot send spoofed `Host` / `X-Forwarded-Host` headers directly to Node.
  - Keep `STOREFRONT_ROOT_DOMAIN` aligned with the production root domain (`bga.aaditechs.in`).

## 2. Isolated Real MySQL Staging Acceptance (`DEF-003`, `DEF-004`, `DEF-005`, `DEF-006`, `DEF-007`)
Run **only** against an explicitly allowlisted, disposable **non-production** MySQL database (never production, never `root` unless explicitly overridden):
```bash
# Required environment variables in staging shell (never commit or paste secrets):
export STAGING_ACCEPTANCE_ALLOWED=true
export NODE_ENV=test
export STAGING_DB_ALLOWLIST=abgm_staging_test
export STAGING_EXPECTED_DB_NAME=abgm_staging_test
export STAGING_ALLOWED_DB_HOSTS=127.0.0.1
export STAGING_EXPECTED_DB_USER=abgm_stg_user
# Plus DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD (or DATABASE_URL)
```

Execute separately:
- [ ] **Fresh Migration Run:** On an empty disposable database (`abgm_staging_fresh`), run `npm run db:migrate && npm run db:verify` and confirm `001`–`018` (`018_google_oauth_states`) apply cleanly and all **34 canonical tables** report `STATUS: READY`.
- [ ] **Upgrade Migration Run:** Restore a sanitized pre-`018` schema snapshot into a second disposable database (`abgm_staging_upgrade`), run `npm run db:migrate && npm run db:verify`, and confirm existing rows survive intact while `018_google_oauth_states` and all 34 canonical tables report `STATUS: READY`.
- [ ] **Full Guarded Staging Acceptance Suite:** Run `npm run db:staging:acceptance` and verify PASS for:
  - `DEF-003`: `SELECT DATABASE()`, `@@hostname`, and `CURRENT_USER()` match the allowlisted disposable database before any migration or write.
  - **OAuth Atomic Consumption:** Two **independent** `mysql.createConnection()` connections race `SELECT ... FOR UPDATE` + conditional `UPDATE`; strictly 1 succeeds, replay returns `null`, expired row returns `null`.
  - `DEF-004`: Two **independent** Node.js child processes with separate `EMERGENCY_STOP_RUNTIME_DIR` directories (`tmpDirA`, `tmpDirB` seeded with stale local `false`) share the same isolated MySQL DB; stopping Instance A blocks Instance B scheduler/autonomous actions, survives restart, fails closed on DB outage, blocks stale resume over newer DB stop, handles concurrent stop/resume, and recovers cleanly.
  - `DEF-005`: Cleanup restores originally absent or originally stopped `global_emergency_stop` DB setting, local file, and in-memory state with read-back verification; removes all synthetic companies, domains, website configs, leads, OAuth states, and temp directories; exits `1` on any cleanup error.
  - `DEF-001` & `DEF-007`: Two-tenant persistent lead capture via active custom domain auto-routing, unverified domain `403`, host/token mismatch `403`, root-domain token + cross-tenant `Origin` `403`, root-domain token + unverified `Origin` `403`, API no-`Origin` `201`, and zero cross-tenant leakage in MySQL `leads`.
  - `DEF-006`: Real HTTP checks against `POST /api/scheduler/tick` and `POST /api/cron/tick` confirm `403` with zero side effects for missing creds, wrong secret, and non-admin user; `200` for valid `x-cron-secret` and `platform_admin`.

## 3. Separate Real Google Provider Staging Acceptance (Never Substituted by Mocks)
*Mock/unit coverage (PASS locally):* `googleReviewReadback.test.ts`, `reviewDispatchReservation.test.ts`, `defectRemediation.test.ts` (OAuth state cookie flags, nonce burn, replay, expiration, redirect URI mismatch).

*Live provider checks (configure staging secrets only in staging environment; never share credentials in chat):*
- Authorized OAuth callback URLs:
  - Dev runtime: `https://ais-dev-dpbqd7mmvpks7bbvaaezu5-169793351113.asia-southeast1.run.app/api/google/oauth/callback`
  - Shared/preview runtime: `https://ais-pre-dpbqd7mmvpks7bbvaaezu5-169793351113.asia-southeast1.run.app/api/google/oauth/callback`
  - Staging domain: `https://<staging-host>/api/google/oauth/callback`
- [ ] Google OAuth authorization & callback round-trip binds token solely to initiating `company_id` + `user_id` and stores only SHA-256 `state_hash` in `google_oauth_states`.
- [ ] Replaying the exact callback URL fails with no token overwrite.
- [ ] GBP tenant/location binding rejects cross-tenant location access.
- [ ] Review dispatch reservation prevents duplicate concurrent outbound replies.
- [ ] Actual provider readback reconciles only when matching comment, valid `updateTime`, and `APPROVED` state are returned by Google.
- [ ] Upstream timeout, revoked token, and retry scenarios fail honestly without fabricated success or duplicate sends.

## 4. Rollback Instructions
- Revert application code to verified commit `804d97c9d6517a8e7a2ae346f5cd269110c9942f` (or earlier `bd1548157730a4dfaeedae02eadf067323583e2f` / `d1c222ade6e28920e6bd402c1c362223485ef519`) and rebuild via `npm ci && npm run build`.
- Migration `018_google_oauth_states` is additive — keep the table intact during rollback.
- Never clear `system_settings.global_emergency_stop` or `.runtime-state/emergency_stop.json` blindly during rollback; confirm operator intent first.
