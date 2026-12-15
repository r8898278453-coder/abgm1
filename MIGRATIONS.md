# Database Migration System & Versioning Guide

## 2026-12-16 IST — ABGM-01 verification and release gates

ABGM-01 final isolated verification: updated reservation fixture 32/32, updated Google readback fixture 25/25, ABGM-01 identity fixture 24/24, existing atomic finalizer with serialized mock SQL pool 22/22, migration 017 planner 6/6 (109 assertions total, no real database/provider, not full imported npm suites). Extracted committed helper bodies and fixture logic were executed in an isolated JS runner after TypeScript annotation removal; transient adapter syntax error corrected before final pass. Added permanent migration planner regression to existing migration suite. Local working-tree check: fatal: not a git repository; git ls-remote: Could not resolve host: github.com; npm run build and npm test attempts: npm error code ENOENT, path /package.json. No IPC test launcher was reached in this environment; Dot baseline IPC restriction is distinct. Release gates remain full build, complete npm regression on branch, actual isolated MySQL migration/transaction/concurrency and browser/API acceptance, and approved sandbox provider readback. Main remains baseline 35bdacd9466f06340473c5de6143fdf1ecd1b04b; work on implementation/abgm-01 only. No Hostinger changes or production deployment. No task closure claimed.

## 2026-12-16 IST — ABGM-01 reservation identity and atomic audit reconciliation (acceptance pending)

ABGM-01: baseline 35bdacd9466f06340473c5de6143fdf1ecd1b04b. Existing reservation row now stores canonical resource, manual/autonomous kind and exact action ID as immutable dispatch_identity (017 additive nullable VARCHAR). Claim locks matching autonomous action; provider readback rejects current-config account/location changes and legacy unbound reservations. Existing finalizeAutonomousExecution commits review, matching action/recommendation and audit in one transaction; reconciliation permits executing/failed-unavailable actions only, manual reservations never update autonomous audit. 24/24 isolated mocked identity/readback/CAS assertions passed (TS annotations removed). Local git checkout unavailable (DNS Could not resolve host github.com); build/full npm test and real MySQL concurrency not executed; prior Dot baseline results are user-reported, not this patch. No real Google reply or production deploy. Rollback: retain identity column and reservations; do not deploy pre-017 writer/readback while bound or legacy reservations exist; no destructive down migration. Three existing gaps remain acceptance pending, historical E5 status is not ABGM-01 acceptance. Original tracker 69/93 unchanged. Development branch implementation/abgm-01 selected to isolate from main.

## 2026-12-15 IST — Review evidence schema and persistence (acceptance pending)

Migration 016 adds nullable review evidence columns and corrects legacy NOT NULL date without deleting rows; verifier checks live column shape. Fresh schema and runtime bootstrap aligned. Google transaction persists supplied provider identity, retrieval timestamp and verified provenance; exact provider ID takes precedence over anonymous tuple fallback. Missing provider IDs remain null (no fabricated author/time identity). Generic review creation persists USER_ENTERED by default. 70/70 isolated assertions passed (migration planner and mocked transaction fixtures, TypeScript annotations removed). Full imported suites, build, real migration/MySQL/browser/provider acceptance not run. Google Places legacy endpoint usually lacks explicit review ID, so tuple fallback remains approximate; no historical reconciliation or provider edit updates. Migration is coded, not applied to production. Original tracker remains 69/93 validated, 24 remaining; no original task closure claimed.

This document explains the versioned migration lifecycle, distributed locking, and upgrade procedures for **Aaditech BGA / LocalPulse**.

---

## 1. Migration System Architecture

Migrations are defined in `server/migrator.ts` and managed via the `schema_migrations` tracking table:

```sql
CREATE TABLE schema_migrations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  migration_name VARCHAR(191) NOT NULL UNIQUE,
  checksum VARCHAR(64) NOT NULL,
  applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  execution_time_ms INT NOT NULL DEFAULT 0,
  success TINYINT(1) NOT NULL DEFAULT 1
);
```

---

## 2. Distributed Concurrency Lock

To prevent race conditions during multi-instance or parallel deployments:
1. The migrator attempts to acquire a MySQL distributed lock via `SELECT GET_LOCK("localpulse_migration_lock", 15)`.
2. It simultaneously sets `is_locked = 1` in `schema_migrations_lock`.
3. If another process is running migrations, subsequent instances wait up to 15 seconds before failing gracefully.
4. Upon completion or error, the lock is released in a `finally` block.

---

## 3. Migration Registry

| Migration Name | Scope |
|---|---|
| `001_core_multi_tenant_schema` | Core authentication, password reset, companies, profile data, leads, reviews, posts, business profile |
| `002_integrations_and_billing_schema` | Company integrations, Google cache, assets, theme history, invoices, subscriptions, webhook deduplication |
| `003_websites_and_seo_telemetry_schema` | Custom domains, website configs, rank observations (3x3 grid), competitor observations |
| `004_publishing_campaigns_and_autonomous_schema` | Publishing records, internal campaigns, external ad telemetry, recommendations, autonomous actions, audit logs |
| `005_system_settings_and_metadata_schema` | Production system settings key-value registry |

---

## 4. How Migrations Run

### Fresh Database (Clean Install)
```bash
npm run db:migrate
```
- Creates `schema_migrations` and `schema_migrations_lock`
- Executes migrations `001` through `005` in sequential order
- Records timestamps and checksums
- Total tables created: 27

### Existing Database Upgrade
```bash
npm run db:migrate
```
- Reads existing records from `schema_migrations`
- Skips already executed migrations (`001` - `004`)
- Applies only new migrations (`005`)
- Preserves all existing tenant data without drops or truncations

---

## 5. Verification & Schema Drift Detection

Run anytime to verify schema health:
```bash
npm run db:verify
```

Expected Output:
```
DATABASE VERIFICATION
--------------------
Connection: PASS
Engine: 10.11.8-MariaDB-log
Migration table: PASS
Applied migrations: 5
Pending migrations: 0
Required tables: PASS
Required indexes: PASS
Schema version: 5
STATUS: READY
```

If pending migrations exist, it returns `DATABASE_SCHEMA_OUTDATED` and exits with code 1.
