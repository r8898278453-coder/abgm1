# ABGM Staging Acceptance & Release Recommendation

Verified GitHub `main` commit (push-triggered CI green): `e66ad08c3cf57f1b14f07c504ff41ee26d3987e2`  
GitHub CI run: https://github.com/r8898278453-coder/abgm1/actions/runs/50409766606 (SUCCESS)  
Updated: `2026-12-18T23:35:12Z`  
Freeze Status: **CODE FREEZE ACTIVE — awaiting GitHub sync & authorized staging infrastructure**

## Readiness Verdicts
- **Staging Readiness:** **READY TO PROVISION** (code, `DEF-008` database safety guards, fresh-DB handling, `.env.example` staging keys, and staging runbook are ready; isolated staging infrastructure and credentials are not yet provisioned).
- **Production Readiness:** **NO-GO (Hold for Isolated Real MySQL & Authorized Staging Google Provider Acceptance)**

Production readiness must remain **NO-GO** until isolated real MySQL acceptance (fresh `001`–`018`, pre-`018` upgrade, 34 canonical tables, two-process emergency stop, independent-connection OAuth atomic consume, persistent two-tenant lead capture, both scheduler HTTP endpoints, queue recovery, and verified cleanup) and controlled staging Google Business Profile acceptance pass with captured evidence.

---

## 1. Consolidated Staging Infrastructure Requirements (TASK-002)
Provide the following isolated non-production resources **without modifying production, live databases, hosting, or cron jobs**:

1. **Isolated Staging Application**
   - Non-production Node.js `v22.x` runtime reachable over HTTPS on a dedicated staging hostname (not `bga.aaditechs.in`).
   - Environment flags: `NODE_ENV=test` (or non-prod staging mode), `IS_PRODUCTION=false`, `STOREFRONT_ROOT_DOMAIN=<staging-root-domain>`, `TRUST_PROXY_HOPS=<exact hop count: 1 on Hostinger, 2 behind CDN+Hostinger, never true>`.
   - Node port firewalled so only the reverse proxy can forward `Host` / `X-Forwarded-Host` / `X-Forwarded-For`.
   - External publishing and outreach **disabled by default** (no live Google review replies or outbound customer outreach without explicit approval).
2. **Disposable MySQL Database #1 — Fresh Migration Verification**
   - Empty MySQL 8.x schema (e.g., `abgm_staging_fresh`) with no production data, hosted on a non-production server.
3. **Disposable MySQL Database #2 — Pre-`018` Schema Upgrade Verification**
   - Separate MySQL 8.x schema (e.g., `abgm_staging_upgrade`) restored with a **sanitized** pre-`018` schema snapshot (no real customer PII or secrets).
4. **Dedicated Least-Privilege Database Users (No `root`, No Global Privileges)**
   - Separate non-root user per disposable database (e.g., `abgm_stg_fresh_user`, `abgm_stg_upg_user`), distinct from `PROD_DB_USER`.
   - Grants strictly scoped to the single disposable database (no `ALL PRIVILEGES ON *.*`, no `SUPER`, no `WITH GRANT OPTION`, no wildcard DB names, no access to other schemas):
     ```sql
     GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, DROP, REFERENCES
       ON `abgm_staging_fresh`.* TO 'abgm_stg_fresh_user'@'<runner-ip-or-cidr>';
     GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, DROP, REFERENCES
       ON `abgm_staging_upgrade`.* TO 'abgm_stg_upg_user'@'<runner-ip-or-cidr>';
     ```
   - Provide exact connection hostname (`DB_HOST`) **and** the actual MySQL server hostname (`SELECT @@hostname`) separately.
5. **Independent Runtime Directories**
   - Writable, isolated temp/runtime directories per app instance (configured via `EMERGENCY_STOP_RUNTIME_DIR`) so two-process emergency stop testing never shares local state files.
6. **Staging-Only Google OAuth Credentials & Redirect URIs**
   - Dedicated non-production Google Cloud OAuth 2.0 client (never production client secrets) configured strictly via staging environment variables (`GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `APP_URL`)—never pasted in chat.
   - Authorized staging Google Business Profile test location (**no public review replies published without explicit approval**).
   - Exact OAuth redirect URIs to allowlist:
     - `https://ais-dev-dpbqd7mmvpks7bbvaaezu5-169793351113.asia-southeast1.run.app/api/google/oauth/callback`
     - `https://ais-pre-dpbqd7mmvpks7bbvaaezu5-169793351113.asia-southeast1.run.app/api/google/oauth/callback`
     - `https://<staging-host>/api/google/oauth/callback`
7. **Staging-Only `CRON_SECRET`**
   - Fresh random secret stored only in staging environment variables for testing `POST /api/scheduler/tick` and `POST /api/cron/tick` (no live cron jobs configured).

---

## 2. Consolidated Credential-Free Staging Deployment Config & `.env` Template
*(Mirrors `.env.example` section 10; supply actual secrets only in your isolated staging environment—never commit or paste real credentials in chat.)*

```env
# --- Runtime & Proxy Isolation ---
NODE_ENV="test"
IS_PRODUCTION="false"
PORT="3000"
APP_URL="https://<staging-host>"
STOREFRONT_ROOT_DOMAIN="<staging-root-domain>"
TRUST_PROXY_HOPS="1"                      # 1 on Hostinger; 2 behind CDN + Hostinger; never true
EMERGENCY_STOP_RUNTIME_DIR="/var/lib/abgm-staging/runtime-a"

# --- Auth & Scheduler (Staging-Only Values) ---
AUTH_SECRET="<generate-staging-32plus-char-secret>"
CREDENTIAL_ENCRYPTION_KEY=""
CRON_SECRET="<generate-staging-only-cron-secret>"
ALLOWED_ORIGINS=""

# --- Isolated Disposable MySQL Target (Least-Privilege User Only, Never root) ---
DB_HOST="<staging-db-connection-host>"
DB_PORT="3306"
DB_NAME="abgm_staging_fresh"              # Switch to abgm_staging_upgrade for upgrade run
DB_USER="abgm_stg_fresh_user"             # Switch to abgm_stg_upg_user for upgrade run
DB_PASSWORD="<staging-only-db-password>"

# --- DEF-003 / DEF-008 Mandatory Acceptance Guards ---
STAGING_ACCEPTANCE_ALLOWED="true"
STAGING_DB_ALLOWLIST="abgm_staging_fresh" # Or abgm_staging_upgrade for upgrade run
STAGING_EXPECTED_DB_NAME="abgm_staging_fresh"
STAGING_ALLOWED_DB_HOSTS="<staging-db-connection-host>"
STAGING_ALLOWED_SERVER_HOSTS="<actual-mysql-@@hostname>"
STAGING_EXPECTED_DB_USER="abgm_stg_fresh_user"
PROD_DB_NAME="<optional-prod-db-name-for-collision-guard>"
PROD_DB_USER="<optional-prod-db-user-for-collision-guard>"
PRODUCTION_DATABASE_URL=""

# --- Staging-Only Google OAuth (Leave Empty Until Authorized Staging Client Ready) ---
GOOGLE_OAUTH_CLIENT_ID=""
GOOGLE_OAUTH_CLIENT_SECRET=""

# --- External Publishing & Outreach Disabled by Default ---
GEMINI_API_KEY=""
SMTP_HOST=""
SMTP_USER=""
SMTP_PASS=""
RESEND_API_KEY=""
SENDGRID_API_KEY=""
POSTMARK_SERVER_TOKEN=""
TELEGRAM_BOT_TOKEN=""
TELEGRAM_CHAT_ID=""
RAZORPAY_KEY_ID=""
RAZORPAY_KEY_SECRET=""
RAZORPAY_WEBHOOK_SECRET=""
WHATSAPP_PHONE_NUMBER_ID=""
WHATSAPP_ACCESS_TOKEN=""
WHATSAPP_BUSINESS_ACCOUNT_ID=""
WHATSAPP_APP_SECRET=""
META_PAGE_ID=""
META_PAGE_ACCESS_TOKEN=""
META_INSTAGRAM_ACCOUNT_ID=""
META_APP_SECRET=""
```

## 3. Guarded Real MySQL Acceptance Checklist (TASK-003 — `DEF-003`..`DEF-008`)
Execute using the isolated staging `.env` above and record actual `database`, `configuredHost`, `serverHost`, `user`, timestamps, and exit codes:
- [ ] **1. Fresh migrations `001`–`018`:** Run `npm run db:staging:acceptance` against empty `abgm_staging_fresh` (confirms missing `system_settings` table is handled safely before schema creation, `001`–`018` apply cleanly, and `DEF-008` identity + `SHOW GRANTS` checks pass).
- [ ] **2. Pre-`018` schema upgrade:** Point at `abgm_staging_upgrade` with matching `STAGING_DB_ALLOWLIST` / `STAGING_EXPECTED_DB_NAME` / `STAGING_EXPECTED_DB_USER`, run `npm run db:migrate && npm run db:verify`, and confirm existing rows survive intact.
- [ ] **3. All 34 canonical tables:** Confirm `verifySchema` reports `READY` and `018_google_oauth_states` is present.
- [ ] **4–5. Persistent two-tenant public leads & cross-tenant rejection (`DEF-001`, `DEF-007`):** Active custom domain auto-routing (`201`), unverified domain (`403`), host/token mismatch (`403`), root-domain token + cross-tenant `Origin` (`403 ORIGIN_TENANT_MISMATCH`), root-domain token + unverified `Origin` (`403 ORIGIN_DOMAIN_NOT_VERIFIED`), API no-`Origin` (`201`), zero cross-tenant leakage in MySQL `leads`.
- [ ] **6–7. Two independent Node.js processes (`DEF-004`, `RISK-001`):** Separate `EMERGENCY_STOP_RUNTIME_DIR` dirs sharing MySQL; stop propagation, scheduler/action `BLOCKED`, restart persistence, DB outage fail-closed, stale-resume overwrite protection, concurrent stop/resume, and explicit recovery.
- [ ] **8. Atomic OAuth state consumption (`RISK-002`):** Two independent `mysql.createConnection()` connections racing `SELECT ... FOR UPDATE` + conditional `UPDATE`; exactly 1 succeeds, replay returns `null`, expired row returns `null`.
- [ ] **9–10. Scheduler HTTP endpoints, queue recovery & dedup (`DEF-006`, `RISK-003`):** Both `POST /api/scheduler/tick` and `POST /api/cron/tick` return `403` with zero side effects for missing creds, wrong secret, and non-admin users; `200` for valid `x-cron-secret` and `platform_admin`; duplicate prevention & queue recovery verified.
- [ ] **11–12. Complete synthetic cleanup & emergency stop restoration (`DEF-005`):** All synthetic rows/domains/configs/leads/OAuth states/temp dirs removed; original DB setting presence/value (including originally absent row or originally stopped state), local file, and in-memory state restored and read back; any cleanup failure exits `1`.

---

## 3. Live Google Provider Acceptance Checklist (TASK-004 — Never Substituted by Mocks)
Execute only against an authorized staging Google Business Profile test location. **Do not publish public review replies without explicit approval.**
- [ ] OAuth authorization & callback round-trip binds token strictly to initiating `company_id` + `user_id` and persists only SHA-256 `state_hash`.
- [ ] Replaying the exact callback URL fails with no token overwrite.
- [ ] GBP tenant/location binding rejects cross-tenant location access.
- [ ] Review dispatch reservation prevents duplicate concurrent outbound calls (dry-run / reservation verification unless public reply approval is granted).
- [ ] Provider readback reconciles only when matching comment, valid `updateTime`, and `APPROVED` state are returned by Google.
- [ ] Upstream timeout, revoked token/auth failure, and retry paths fail honestly without fabricated success or duplicate sends.

---

## 4. Rollback Procedure
- Revert application code to verified commit `e66ad08c3cf57f1b14f07c504ff41ee26d3987e2` (or earlier `804d97c9d6517a8e7a2ae346f5cd269110c9942f` / `bd1548157730a4dfaeedae02eadf067323583e2f` / `d1c222ade6e28920e6bd402c1c362223485ef519`) and rebuild via `npm ci && npm run build`.
- Migration `018_google_oauth_states` is additive — retain the table during rollback.
- Never delete or reset `system_settings.global_emergency_stop` or `.runtime-state/emergency_stop.json` blindly during rollback; confirm operator intent first.
- Drop disposable staging databases (`abgm_staging_fresh`, `abgm_staging_upgrade`) and revoke staging DB users after sign-off if no longer needed.
