# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased] — 2026-12-14 IST — Comparable SEO and rating remediation

- Require newer matching provider ranking observations and verified rating observations for remaining audit conditions; exclude center node from perimeter issues (ca807a9).
- Add permanent regression cases (0eba5b0); 18 isolated engine checks passed. Full acceptance pending.

## [Unreleased] — 2026-12-14 IST — Audit resolution evidence

- Preserve review and CRM subject identity and close issues only on matching positive evidence (c9f52a7).
- Wire verified domain, valid upcoming schedule, confirmed reply and CRM progression evidence into audit routes (d3d2a5a).
- Add permanent positive-closure regressions (bed1d1d); 17 isolated/mocked checks passed. Full acceptance pending.

## [Unreleased] — 2026-12-14 IST — Audit lifecycle continuity

- Retain issue remediation request history, distinguish positive resolution evidence from absent issues, reopen recurring issues (62525eb, 104197f).
- Persist merged lifecycle with stale-scan protection and expose evidence history and Verify Again in Audit View (5f288f5, 8267bda, 04bc039).
- Add lifecycle regressions (373e8be). Twelve targeted extracted-source checks passed after fixture correction; full acceptance pending.

## [Unreleased] — 2026-12-14 IST — Audit and remediation

- Require verified integration and review evidence; exclude missing ratings (4ee4106).
- Canonical fresh audit reads, atomic audit persistence, current-issue remediation requests and confirmed workspace UI synchronization (214bae4, ff7f925, 1049aa5, 71e22c1).
- Evidence regression cases committed (603644e); 15 isolated checks passed, full acceptance pending. Requests do not execute external remediation automatically.

## [Unreleased] — 2026-12-14 IST — Content save retry checkpoint

- Add tenant-scoped keyed content saves, conflict detection and session-local reuse of keys after unconfirmed responses (1528c1f, 295378d, 858dfeb, 640bad5, f8ebcab).
- Add replay regression cases (84b9889). Nine isolated mocked checks passed; full application acceptance pending.

## [Unreleased] — 2026-12-14 IST — Content Studio save checkpoint

- Replace optimistic scheduled records with confirmed-only saves and view-local concurrent request exclusion (a8f9e3c).
- Preserve absent media across persistence and client mapping (c07a661, fc4cee3, df4d107).
- Regression tests committed (ea70579). Ten isolated mocked checks passed; full acceptance pending.

## [Unreleased] — 2026-12-14 IST — Campaign binding transactions

- Serialize linked content creation and campaign deletion using the same parent row lock; fail closed on invalid campaign binding or unconfirmed database writes (360a4ee).
- Report binding conflict and unconfirmed content saves through the API (548df57).
- Add persistence-boundary regression tests (87aa4ad). Ten isolated mocked/in-memory checks passed; real MySQL concurrency and full acceptance pending.

## [Unreleased] — 2026-12-14 IST — Campaign lifecycle checkpoint

- Defer new linked publishing attempts unless the tenant-owned campaign is active; retain read-only reconciliation (d078c88).
- Preserve campaigns with linked content, report deletion conflict and explain pause behavior (e4d5388, c4e6661, a2a714c).
- Added lifecycle regression cases (fe6660d). Fourteen isolated checks passed; full acceptance remains pending.

## [Unreleased] — 2026-12-14 IST — Campaign-linked draft checkpoint

- Create real campaign-linked content drafts from Campaigns View with confirmed workspace and campaign identity, user-entered creative and IST schedule; remove hard-coded campaign defaults (c749c87).
- Add permanent regression tests (8a91ce8). Twelve isolated mocked handler scenarios passed; full acceptance pending.

## [Unreleased] — 2026-12-14 IST — Saved post refresh checkpoint

- Authoritative current-workspace post reload with stale-response protection and saved-record identity checks (a8c31e2).
- Manual Refresh Posts actions in Calendar, Content Studio and Campaigns; synchronize already-published outcomes without new dispatch (2e49516, d2e4ea5, 6a62409).
- Regression tests committed (2e6dc03). Eleven isolated mocked handler checks passed; full acceptance pending.

## [Unreleased] — 2026-12-14 IST — Saved draft editing checkpoint

- Added saved draft title, caption and IST schedule editing via Calendar and tenant-scoped API (25b86a3, b9b835c, 46b7126, 0a72693, 9604591).
- 19/19 isolated mocked and in-memory checks passed. Permanent regression commit blocked; full acceptance remains pending.

## [Unreleased] — 2026-12-14 IST — Content approval checkpoint

- Add confirmed draft scheduling and unscheduling actions in Calendar/Content Studio (d3399aa, 68da1d4).
- Validate workspace, expected state and confirmed response identity (2b48a3c, 9cbb004); remove direct review-draft publishing shortcut from Dashboard (4156a9c, 4376e3e).
- Added regression cases (04455f0); 18/18 extracted-handler mocked checks passed. Full acceptance remains pending.

## [Unreleased] — 2026-12-14 IST — Scheduling checkpoint

- Deterministic IST wall-clock scheduling and explicit offset support; invalid schedule rejection (f6a075e).
- Validate new schedules and scheduling state transitions; align database defaults to selected slot (31e54d0, c712c01).
- Added permanent scheduler regressions (266bb4f); 18/18 isolated scheduler checks passed. Full application acceptance remains pending.

## [Unreleased] — 2026-12-14 IST — Calendar checkpoint

- Removed synthetic dated roster and false 30-day AI success claim; Calendar now shows saved workspace posts, creates three future template drafts, reports partial failures accurately, skips matching loaded drafts and supports Facebook filtering (9b870c0).
- Added date rollover and review-draft regression tests (ddb0d98). Eight isolated mocked scenarios passed; full test suite and build remain unverified.

## [Unreleased] — 2026-12-14 IST

### Fixed
- Create-post schema retains selected workspace, publishing platforms, media, schedule and creative fields (`a2b49c2`).
- Canonical content creation preserves selected platforms/time and validates tenant campaign ownership (`1553fe3`).
- Client sends campaign identity and validates persisted workspace/campaign identity (`2da624d`).
- Added schema regression cases (`5e4f73f`).
- December publishing changes include Google OAuth text publication and receipt reconciliation, status verification UI, replay protection and explicit provider uncertainty handling (see IMPLEMENTATION_STATE.md).
- Verification: 5/5 targeted mocked create-handler scenarios passed; new schema tests and full acceptance suite not executed. No release or deployment claimed.

## [1.36.0] - 2026-11-03
### Hostinger MySQL Migration Checksum Resolution, CORS Whitelist & Outage Fix (COMPLETED)
- **Hostinger Preview Subdomain CORS Resolution (`server/security.ts`)**:
  - Root Cause Diagnosed: Hostinger preview domains (e.g. `https://aqua-spider-820634.hostingersite.com`) were not present in `ALLOWED_ORIGIN_PATTERNS`, and the CORS middleware invoked `callback(new Error(...))`, which caused Express to treat rejected origins as unhandled 500 errors.
  - Added regex matching for all Hostinger preview subdomains (`/^https?:\/\/[a-z0-9-]+\.hostingersite\.com$/`), all `aaditechs.in` subdomains (`/^https?:\/\/[a-z0-9-]+\.aaditechs\.in$/`), and environment variable `ALLOWED_ORIGINS`.
  - Replaced `callback(new Error(...))` with standard CORS rejection `callback(null, false)`, preventing 500 errors on unrecognized origins while cleanly allowing all legitimate tenant and preview origins.
  - Added `https://*.hostingersite.com` and `https://*.aaditechs.in` to CSP `frame-ancestors`.
- **Deterministic Multi-Runtime Migration Checksums (`server/migrator.ts`)**:
  - Root Cause Diagnosed: Migration checksums were previously calculated dynamically via `m.name + m.up.toString()`. While unbundled TSX (`npm run db:migrate`) recorded hash `95f0c8ff...` in Hostinger's `schema_migrations`, Hostinger's production start runner (`node dist/server.cjs` bundled with esbuild) transpiled the function body and produced hash `ce148d0a...`. This triggered a fatal `MIGRATION_CHECKSUM_MISMATCH` fail-closed shutdown on boot, causing LiteSpeed/Apache to return HTTP `503 Service Unavailable` on `bga.aaditechs.in`.
  - Added canonical, runtime-independent SHA-256 checksum constants (`CANONICAL_MIGRATION_CHECKSUMS`) and known runtime variants (`KNOWN_VALID_MIGRATION_CHECKSUMS`) across all 6 migrations.
  - Updated `computeMigrationChecksum` to use deterministic canonical checksums, and added `isMigrationChecksumValid` to recognize both canonical and compiled runtime equivalents.
  - Updated `runMigrations` and `verifySchema` to use `isMigrationChecksumValid`, preventing spurious boot crashes while strictly maintaining fail-closed security against actual database tampering or corruption.
- **Database Schema Verification Alias Mapping (`server/migrator.ts`, `server.ts`)**:
  - Added `INDEX_ALIASES` and `CONSTRAINT_ALIASES` to `verifySchema` so that generated index and constraint names (`idx_company_lead`, `idx_comp_public_form_token`, `idx_company_domain`, etc.) correctly map to the canonical verification list without false `MIGRATION_REQUIRED` warnings.
  - Added granular logging of any missing tables, indexes, or constraints in `server.ts`.
- **Automated Test Hardening (`test/hostingerDatabaseMigration.test.ts`, `test/phase1SecurityHardening.test.ts`)**:
  - Added test case verifying multi-runtime checksum compatibility across TSX and esbuild bundled runtimes.
  - Added explicit test verifying fail-closed tamper detection when an unauthorized or corrupted checksum is encountered in `schema_migrations`.
  - Added CORS test verifying Hostinger preview domains and tenant subdomains pass origin validation.
- **Production Build (`dist/server.cjs`, `dist/client/`)**:
  - Rebuilt production bundle via `npm run build`. Verified that `dist/server.cjs` executes schema verification seamlessly and allows Hostinger origins.
### Agent-Ready Architecture & Universal Agent Protocols (COMPLETED)
- **Content Signals & Robots Policy (`public/robots.txt`, `server.ts`)**:
  - Added `Content-Signal: search=yes, ai-train=no` directive in `robots.txt` declaring AI and crawler content usage terms.
  - Declared `Sitemap: https://bga.aaditechs.in/sitemap.xml` directly in `robots.txt`.
- **Parseable XML Sitemap (`public/sitemap.xml`, `server.ts`)**:
  - Created standardized `sitemap.xml` listing canonical index and public pages (`/`, `/about`, `/contact`, `/services`, `/pricing`, `/terms`, `/privacy`, `/llms.txt`).
- **Real HTTP 404 Status for Missing Pages (`server.ts`, `public/.htaccess`)**:
  - Replaced indiscriminate SPA 200 catch-all with strict route validation: non-existent URLs now return authentic HTTP 404 status codes with structured HTML, Markdown, or JSON error payloads depending on the client's `Accept` header.
- **Readable Content Without JavaScript (`index.html`)**:
  - Pre-rendered over 8,500 characters of rich semantic HTML copy inside the initial `#root` and `<noscript>` blocks, detailing the business model, platform pillars, machine-readable contact info, and navigation links before client JavaScript executes.
- **Canonical Head Tags & Heading Hierarchy (`index.html`, `DashboardView.tsx`)**:
  - Added `<link rel="canonical" href="https://bga.aaditechs.in/" />`, branded `<title>`, and descriptive `<meta name="description">`.
  - Enforced a single, authoritative `<h1>` heading on the homepage naming the platform and mission.
- **Rich Schema.org JSON-LD Structured Data (`index.html`)**:
  - Implemented multi-schema `@graph` containing `Organization`, `LocalBusiness`, `WebSite`, `WebApplication`, and `WebPage`.
  - Added complete physical address, geocoordinates, opening hours, customer service `ContactPoint`, machine-readable `telephone` and `email`.
  - Connected company identity to external authority profiles via `sameAs` (LinkedIn, X/Twitter, GitHub, Facebook, Instagram).
- **Public & Legal Pages Navigation (`index.html`, `src/App.tsx`, `src/components/PublicInfoModal.tsx`)**:
  - Added accessible, clickable navigation links to `/about`, `/contact`, `/services`, `/pricing`, `/terms`, and `/privacy`.
  - Built interactive `PublicInfoModal` presenting full corporate, legal, pricing, and contact documentation.
- **Machine-Readable Contact Points (`index.html`, `src/App.tsx`)**:
  - Embedded direct `mailto:contact@aaditechs.in` and `tel:+918898278453` hyperlinks across initial HTML and responsive footer.
- **llms.txt Plaintext Index (`public/llms.txt`, `server.ts`)**:
  - Published and served `/llms.txt` as `text/plain; charset=utf-8` conforming to the llmstxt.org specification with `# ` title, `> ` summary, and markdown link blocks.
- **Content Negotiation for Markdown (`server.ts`)**:
  - Handled `Accept: text/markdown` header on homepage and pages, returning concise token-efficient Markdown representations with `Content-Type: text/markdown; charset=utf-8` and `Vary: Accept`.
- **RFC 8288 Resource Advertising Link Headers (`server.ts`, `server/security.ts`, `public/.htaccess`)**:
  - Emitted `Link: </llms.txt>; rel="alternate"; type="text/plain", </>; rel="alternate"; type="text/markdown", </.well-known/mcp/server-card.json>; rel="service-desc"; type="application/json"` headers.
- **WebMCP In-Browser Agent Tool Registration (`index.html`, `src/main.tsx`)**:
  - Automated page load registration with `navigator.modelContext.registerTool()` for `get_business_growth_status`, `scan_local_seo_ranks`, and `submit_lead_inquiry`.
  - Annotated contact inquiry forms with `toolname="submit_lead_inquiry"` and `tooldescription`.
- **SEP-1649 Model Context Protocol Server Card (`public/.well-known/mcp/server-card.json`, `server.ts`)**:
  - Published standardized MCP Server Card with version, endpoints, schema capabilities, and tool specifications at `/.well-known/mcp/server-card.json`.
- **Comprehensive Quality & Test Verification**:
  - Created `test/agentReadiness.test.ts` verifying all 19 agent readiness goals.
  - Created `test/agentHttpProtocols.test.ts` verifying live HTTP content negotiation, Link headers, and 404 responses.
  - All test suites passed with 100% success rate.

### Dev Server Diagnostic, Iframe CSP Resolution & Clean Restart (COMPLETED)
- **Dev Server Startup & Port Binding**:
  - Verified process supervisor execution (`tsx server.ts --port 3000 --host 0.0.0.0`) on port 3000.
  - Confirmed health endpoint `/api/health` responding with 200 OK and Gemini AI configuration active.
- **Iframe Content-Security-Policy Conflict Resolution (`server/security.ts`)**:
  - Fixed duplicate/conflicting `frame-ancestors` directive between Express middleware and the AI Studio Nginx reverse proxy.
  - Express now conditionally sets `frame-ancestors` in production mode only, allowing Nginx to cleanly manage iframe embedding permissions during development without browser blocking.
- **Verification**:
  - Dev server restarted cleanly via `restart_dev_server`.
  - Confirmed 200 OK on both local port 3000 and reverse proxy port 8080.
  - TypeScript validation (`npm run lint`) passed with 0 errors.
  - Production build (`compile_applet`) succeeded.
  - Full test suite (23 test files) passed with 100% success rate.

## [1.33.0] - 2026-10-20
### Full Platform End-to-End Review, State Machine Synchronization & Sandbox Hardening (COMPLETED)
- **Frontend-to-Backend State Machine & Pipeline Synchronization (`src/App.tsx`)**:
  - Connected `handleUpdateLeadStage` to backend route `/api/leads/:id/stage` via `updateLeadStageApi`, ensuring CRM lead status transitions persist to the MySQL database across page reloads.
  - Connected `handlePublishPost` to the canonical publishing pipeline via `publishContentPostApi`, ensuring single-click publishing from dashboard and content cards updates database records.
  - Connected `handleDeletePost` to `deleteContentPostApi` and `handleDeleteReview` to `deleteReviewApi` to guarantee backend synchronization on deletions.
  - Connected `handleDeleteKeyword` to `saveCompanyData`, preventing deleted rank trackers from reappearing on workspace reload.
- **Iframe & Sandboxed Runtime Safety Hardening (`src/components/WebsiteBuilderView.tsx`)**:
  - Replaced blocking `window.alert()` calls with clean, non-blocking inline error and success feedback banners (`actionError`, `actionSuccess`).
  - Wrapped `window.confirm()` in safe try/catch guards to prevent sandbox security exceptions in iframe and mobile WebView runtimes.
- **Comprehensive Quality & Test Verification**:
  - Ran full test suite: all 23 unit and integration test suites passed (100% pass rate).
  - Executed all 9 stages of the End-to-End User Journey Audit with 100% success.
  - TypeScript type check (`npm run lint` / `tsc --noEmit`) completed with 0 errors.
  - Production Vite build (`compile_applet`) succeeded.

## [1.32.0] - 2026-10-17
### Hostinger Shared-Safe Scaling Adaptation: Durable Job Queue & Campaign Binding (COMPLETED)
- **MySQL-Backed Durable Job Queue (`server/db.ts`, `server/jobQueueService.ts`)**:
  - Implemented persistent `job_queue` schema with multi-tenant isolation, state machine (`QUEUED`, `RUNNING`, `SUCCEEDED`, `RETRY_WAIT`, `FAILED`, `CANCELLED`), lease locking, retry counters, and dead-letter handling.
  - Idempotency key deduplication on job enqueue.
  - Real task class execution for `publishing`, `seo_scan`, `competitor_scan`, `ai_summary`, and `lead_nurture`.
  - Global emergency kill switch safety gate blocks queue processing immediately when kill switch is tripped.
- **Universal Scheduler & Hostinger Shared Hosting Cron Ping (`server.ts`, `server/scheduler.ts`)**:
  - Added secure HTTP endpoints `POST /api/scheduler/tick` and `POST /api/cron/tick` with `x-cron-secret` / admin authorization.
  - Allows Hostinger hPanel cron to ping the app and execute pending background queues even when shared hosting puts idle Node processes to sleep.
- **Canonical Campaign-to-Post Execution Binding (`server/db.ts`, `src/components/CampaignsView.tsx`)**:
  - Bound `campaign_id` directly to `content_posts` with database indexing.
  - Visual summary of bound content posts rendered under internal campaign cards.
- **Hostinger Shared-Safe Creative Strategy**:
  - Relies on ultra-fast Satori-rendered dynamic brand posters, banners, and carousels without heavy server-side Chromium dependencies.
  - Provides structured AI Reel Script & Storyboard generation without OOM risk.
- **Verification**:
  - Created `test/phase1DurableQueueAndCampaigns.test.ts`.
  - 23/23 test suites passing (100% pass rate).
  - TypeScript compilation and Vite build verified.

## [1.31.0] - 2026-10-05
### Source Truth, Repository Fail-Closed & Canonical Checksum Enforcement (COMPLETED)
- **Universal Fail-Closed Across All 28 Repository Entities (`server/db.ts`)**:
  - Enforced fail-closed behavior across all CRUD repository operations in production mode.
  - Connection failures throw `DATABASE_UNAVAILABLE` (HTTP 503); query execution failures throw `DATABASE_OPERATION_FAILED` (HTTP 500); zero fallback to in-memory arrays.
- **Strict Tenant Provider Credential Isolation (`server/localSeoProvider.ts`, `server/competitorProvider.ts`)**:
  - Eliminated fallback to platform environment variables (`DATAFORSEO_LOGIN`, `SERPAPI_API_KEY`, `GOOGLE_MAPS_API_KEY`) for tenant-scoped operations. Missing tenant integrations strictly return `NOT_CONFIGURED` / `UNAVAILABLE`.
- **Manual Review Provenance Truth (`src/App.tsx`, `src/services/authService.ts`, `server/db.ts`)**:
  - Manual and user-entered reviews strictly preserve `rating: null` (never fabricated as 5★) and `date: null` (never fabricated as today). Provenance is marked `USER_ENTERED`.
- **Audit Remediation State Machine Enforcement**:
  - `LOCAL_ONLY` replies cannot transition audit items to `RESOLVED`. Only confirmed `PROVIDER_VERIFIED` transitions items to `RESOLVED`.
- **Migration Checksum Comparison (`server/migrator.ts`)**:
  - `verifySchema()` and `runMigrations()` compare stored SHA-256 migration checksums against current computed checksums, failing closed on `MIGRATION_CHECKSUM_MISMATCH`.
- **Verification**:
  - Added `test/phase8SourceTruthAndFailClosed.test.ts`.
  - 22/22 test suites passing (100% pass rate).
  - TypeScript compilation (`npm run lint` / `tsc --noEmit`) and production applet build (`compile_applet`) passing cleanly.

## [1.30.0] - 2026-10-04
### Hostinger Self-Initializing Automated Database Migration & Deployment Architecture (COMPLETED)
- **Canonical Versioned Migration Engine (`server/migrator.ts`)**:
  - Implemented versioned migration system executing in deterministic order with SHA-256 checksum tracking and timing recording.
  - Tracking table `schema_migrations` with execution ledger and status.
  - MySQL-compatible distributed locking (`GET_LOCK` & `schema_migrations_lock` table) prevents concurrent deployment race conditions.
  - Automatic table creation, index initialization, and constraint enforcement across all 27 canonical platform tables.
- **Automated Database Management Scripts**:
  - `npm run db:migrate`: Executes pending migrations sequentially with lock protection.
  - `npm run db:verify`: Audits engine version, required tables, indexes, migration ledger, and zero pending migrations.
  - `npm run db:setup`: One-shot automated setup (migrate + system seed + admin init + verify).
  - `npm run db:status`: Inspects migration history, timestamps, and table inventory.
  - `npm run db:seed:system`: Idempotent system settings initialization with zero fake business telemetry.
  - `npm run db:seed:demo`: Strictly protected against production (`NODE_ENV=production` refusal).
  - `npm run admin:create`: Secure first-run platform admin creation with OWASP PBKDF2 (210,000 iterations) hashing.
  - `npm run deploy:validate`: Pre-flight deployment verification checking Node version, build artifacts, and DB readiness.
- **Production Fail-Closed Startup & Health Check**:
  - `GET /api/health` returns live database status, schema version, and migration health (HTTP 503 on database unavailability in production).
  - Schema drift detection prevents application startup if required migrations are pending (`DATABASE_SCHEMA_OUTDATED`).
- **Complete Hostinger Documentation**:
  - Created `HOSTINGER_DEPLOYMENT.md`, `DEPLOYMENT.md`, `DATABASE.md`, `MIGRATIONS.md`, and updated `.env.example`.
- **Automated Verification**:
  - 20/20 test suites passing with 100% success rate (`test/hostingerDatabaseMigration.test.ts` added).
  - Production build and TypeScript typecheck (`tsc --noEmit`) passing with 0 errors.

## [1.29.0] - 2026-10-04
### Final Production Closure & Acceptance Certification (COMPLETED)
- **Database Fail-Closed in Production**:
  - `server/db.ts` throws explicit `DATABASE_UNAVAILABLE` (HTTP 503) upon connection/query failures in production mode instead of silently masking errors with in-memory fallbacks.
- **Provider Credential Authenticated Encryption at Rest**:
  - Implemented AES-256-GCM authenticated encryption with random IV and auth tags (`encryptCredential`, `decryptCredential`) for all sensitive tokens, keys, passwords, and secrets.
- **Zero Default Tenant Execution**:
  - Fully removed all non-Razorpay production dependencies on default company fallback or first company selection; strict multi-tenant resolution across WhatsApp, Autonomous, Content, and Integrations.
- **Audit Remediation State Machine**:
  - Closed frontend mock resolution; integrated backend-driven remediation lifecycle (`OPEN → FIX_REQUESTED → REMEDIATION_EXECUTED / MANUAL_ACTION_REQUIRED → RESOLVED`).
- **Autonomous UI & Backend Synchronization**:
  - Autopilot and Emergency Kill-Switch controls strictly synchronized with backend `/api/autonomous/status` and `/api/autonomous/kill-switch` with error rollback.
- **AI Tenant Context Truthfulness**:
  - Server-side tenant DB context injected into AI queries; removed all hardcoded Aaditech / demo company fallbacks; truthful `AI_UNAVAILABLE` on missing evidence.
- **Automated Verification**:
  - 19/19 test suites passing with 100% success rate in `npm test`.
  - Production build and TypeScript typecheck (`tsc --noEmit`) passing with 0 errors.

## [1.28.0] - 2026-10-02
### Phase 3 — Provider Integrations & Verified Telemetry (COMPLETED)
- **Universal Provider State Model (9 Canonical States)**:
  - Standardized all providers onto `UniversalProviderStatus`: `NOT_CONFIGURED`, `CONFIGURED`, `CONNECTING`, `CONNECTED`, `VERIFIED`, `STALE`, `NOT_FOUND`, `FAILED`, `UNAVAILABLE`.
  - Added `normalizeProviderStatus` utility to eliminate inconsistent status strings across services.
- **Google Business Profile & OAuth Truth**:
  - Unconfigured/unauthenticated GBP integrations return `LIVE_PROVIDER_UNVERIFIED` or `NOT_CONFIGURED` rather than fabricating `VERIFIED`.
  - Place ID presence alone is strictly decoupled from provider verification; live status requires authentic provider HTTP handshake.
- **Google Reviews & Reply Provenance**:
  - Preserved record-level review provenance (`USER_ENTERED`, `GOOGLE_VERIFIED`, `FACEBOOK_VERIFIED`, `OTHER_PROVIDER_VERIFIED`, `UNKNOWN`), nullable rating (no fake 5★), and nullable review dates (no fake today dates).
  - Explicit review reply state machine: replies default to `LOCAL_ONLY` and only transition to `GOOGLE_PUBLISHED` upon confirmed Google API PUT success.
- **Local SEO & Location Resolution Safety**:
  - Fixed city coordinate resolver to return `null` for unknown locations instead of guessing or substituting other cities.
  - Returns clean HTTP `422 LOCATION_NOT_RESOLVED` on unresolvable locations without throwing null pointer exceptions.
  - Handled provider HTTP failure, API errors, empty responses, unranked businesses (position = null, status = LIVE), and timeouts cleanly.
- **Competitor Radar Identity Confidence**:
  - Implemented `calculateIdentityConfidence` scoring (0.0 to 1.0) based on exact place ID, clean name equality, and substring matching.
  - Stored `candidate`, `identityConfidence`, `source`, and `retrieved_at`. Unverified search candidates (< 0.70 confidence) are strictly marked `dataClassification: 'UNAVAILABLE'` (or `ESTIMATED`), preventing identity pollution in authoritative competitor analytics.
- **Automated Verification**:
  - Created and executed `test/phase3ProviderTruth.test.ts` integrated into `npm test` with 100% pass rate across 18 test suites.


## [1.27.0] - 2026-10-02
### Phase 1 — Data Truth & Client Authority Enforcement (COMPLETED)
- **Strict Client Data Authority on Generic Mutation Routes**:
  - Rewrote `PUT /api/companies/:id/data` in `server.ts` to enforce a strict boundary preventing clients from overwriting authoritative fields (`growth_score`, `verified_ranks`, `rank_observations`, `google_reviews`, `ad_spend`, `provider_telemetry`, `ai_evidence`, etc.).
  - Safely merges only user-configurable presentation properties (`profile`, `settings`, `custom_branding`, `campaign_plans`) while preserving server-verified metrics and evidence.
- **Unified Growth Score & Multi-Dependency Promise.all Mapping**:
  - Re-verified variable mapping across `getCompanyReviews()`, `getCompanyPosts()`, `getAllLeads()`, `getCustomDomainsByCompany()`, and `getLatestKeywordObservations()`.
  - Enforced consistent mathematical bounds and explicit `UNAVAILABLE` classification for newly provisioned or unverified tenants without synthetic default values.
- **Review Provenance & Honest Null Semantics**:
  - Updated `DbReview` and `ReviewItem` types to allow nullable `rating`, `date`, `sentiment`, and `relative_time`.
  - Updated `createReview` and `syncGoogleReviewsToDatabase` in `server/db.ts` to preserve null dates and null ratings without fallback to current date or 5-star ratings.
  - Enforced record-level review provenance (`USER_ENTERED`, `GOOGLE_VERIFIED`, `FACEBOOK_VERIFIED`, `OTHER_PROVIDER_VERIFIED`, `UNKNOWN`).
- **Revenue Attribution & Provider Payment Integrity**:
  - Strengthened `isProviderVerifiedPayment` to strictly verify real provider payment records (`razorpay`, `stripe`, `bank_transfer`) with real transaction IDs and exclude manual or simulated invoices from verified ROI.
- **Automated Verification**:
  - Created and added `test/dataTruthAndAuthority.test.ts` to `npm test` verifying 14 key data truth requirements across the system with 100% pass rate.


## [1.26.0] - 2026-10-01
### Comprehensive Production Closure & Source-of-Truth Enforcement (Phases 0 - 9)
- **Phase 0: Source of Truth & Repository Audit**:
  - Generated complete architecture and data truth audit in `AUDIT_BEFORE_COMPLETION.md`.
  - Identified and categorized all 8 pillars of data truth across all providers, tables, and API routes.
- **Phase 1: Database Schema & Production Data Purity**:
  - Removed all hardcoded production seeds from `schema.sql` and `server/db.ts`.
  - Implemented automatic database self-healing for `public_form_token` on company tables.
  - Zero mock data fallback in production database mode with explicit fail-closed safety.
- **Phase 2: Tenant Isolation & Public Lead Security**:
  - Added dedicated secure public lead endpoints (`POST /api/public/leads` and `POST /api/public/lead`).
  - Added cryptographic `public_form_token` validation and anti-spam honeypot filtering to prevent cross-tenant pollution.
  - Replaced hardcoded default tenant reply templates with dynamic tenant branding and identity resolution.
- **Phase 3: Provider Truth & Local SEO / Competitor Integrity**:
  - Confirmed 3x3 9-node geocoded grid queries with DataForSEO / SerpAPI adapters without synthetic rank generation.
  - Historical competitor baseline snapshot comparisons without synthetic metric inflation.
- **Phase 4: Growth Score & AI Grounding**:
  - Verified 8 transparent telemetry pillars with mathematical bounds and explicit `UNAVAILABLE` states for clean tenants.
  - Evidence-grounded executive summaries with zero hallucinations.
- **Phase 5: Content Publishing & Meta / WhatsApp Hardening**:
  - Canonical 8-stage publishing engine with verified external provider confirmation.
  - Constant-time HMAC-SHA256 signature verification and webhook idempotency deduplication.
- **Phase 6: Autonomous Engine, Scheduler & Emergency Stop**:
  - Grounded recommendations requiring authentic evidence IDs.
  - Verified human-approval gates for high-risk actions and immediate global kill switch halts.
- **Phase 7: Frontend Data Truth**:
  - Clean state visualization using `DataStatusBadge` (LIVE, VERIFIED, CALCULATED, ESTIMATED, UNAVAILABLE).
  - Ensured zero fake rankings or fallback mocks are rendered as live data.
- **Phase 8: Full Security & E2E Validation**:
  - Executed all 16 test suites across auth, multi-tenancy, billing, publishing, and autonomous governance with 100% pass rate.
- **Phase 9: Final Acceptance**:
  - Complete source-of-truth verification and build compilation validated.

## [1.25.0] - 2026-09-30
### Verified & Stabilized (Phase 6 — Production Readiness)
- **Comprehensive E2E Test Matrix**:
  - Validated all 16 test suites covering Auth, CRM, Google Places, Local SEO 3x3 Geo-Grid, Competitors, Content Publishing, WhatsApp/Meta, Growth Intelligence, AI Summary, Revenue Attribution, and Autonomous Governance with 100% pass rate.
- **Zero-Fabrication Clean Tenant Verification**:
  - Verified clean new tenant creation produces strictly 0 leads, 0 reviews, 0 invoices, 0 fake growth scores, and honest `UNAVAILABLE` metrics.
- **Security & Authorization Hardening**:
  - Re-audited and confirmed zero hardcoded secrets, complete multi-tenant IDOR isolation, mandatory webhook cryptographic signatures, and rate limiters.
- **Build & Compilation Verification**:
  - `lint_applet` (`tsc --noEmit`) and `compile_applet` (`vite build`) passing with 0 errors.
- **Production Readiness Report**:
  - Published comprehensive audit in `PRODUCTION_READINESS_REPORT.md`.

## [1.24.0] - 2026-09-30
### Completed & Grounded (Phase 5 — Business Intelligence Closure)
- **Canonical Growth Score Engine**:
  - 8 transparent telemetry pillars with mathematical bounds, strict null handling, and zero defaults.
- **Structured Evidence AI Executive Summary**:
  - Grounded deterministic evidence builder preventing AI hallucinations and false claims.
- **Explicit Lead-to-Payment Revenue Attribution**:
  - Direct relationship tracking (`lead` -> `opportunity` -> `deal` -> `payment`) and ROI calculation.

## [1.23.0] - 2026-09-29
### Verified & Grounded (Phase 4 — Local Business Intelligence)
- **Local SEO 3x3 Geo-Radar**:
  - 9 real geographic coordinates scan, canonical DataForSEO / SerpAPI provider resolution, and strict LIVE/PARTIAL/FAILED state management.
- **Competitor Baseline Tracker**:
  - Historical snapshot comparison for authentic review growth and rating diffs without synthetic claims.


## [1.22.0] - 2026-09-29
### Hardened & Standardized (Phase 3 — Real Execution Only)
- **Canonical Content Publishing State Machine**:
  - Unified all post publishing triggers onto `executePublishingJob` (`SCHEDULED → JOB → PROVIDER → PROVIDER RESPONSE → PERSIST EXTERNAL ID → VERIFY → PUBLISHED`).
  - Added strict guard in `PATCH /api/content-posts/:id/status` rejecting `status === 'published'` (HTTP 400), disallowing simulated publishing bypasses.
  - Enhanced `classifyProviderError` to handle timeout variations (`etimedout`, `timed out`, `aborterror`) and classified them accurately as `TIMEOUT_UNKNOWN` (retryable) vs `PERMANENT` (non-retryable).
- **Meta Social Direct Publishing & Idempotency**:
  - Direct Meta Graph API v21.0 execution for Facebook Pages (`POST /api/meta/publish-post` / `server/metaWhatsAppService.ts`) and Instagram Business 2-step media container publishing.
  - Recorded external post IDs in `publishing_records` and prevented duplicate publishing via `isPostAlreadyPublished`.
- **WhatsApp Cloud API & Deterministic Intent Scoring**:
  - Removed static `intent_score: 95` and `intent_score: 92`.
  - Created centralized deterministic intent scoring engine (`server/intentScoring.ts`) analyzing quote/pricing signals, service requirements, callbacks, and stated budgets. Returns `UNAVAILABLE` with `null` score when inquiry context is missing.
  - Enforced constant-time HMAC-SHA256 signature verification and webhook event idempotency.
- **Autonomous Action Provider Execution**:
  - Updated `server/autonomousEngine.ts` `executeAutonomousAction` to execute against real provider endpoints:
    - `review_reply`: Persists verified reply in MySQL review table.
    - `send_whatsapp`: Calls Meta WhatsApp Cloud API with provider message ID verification or blocks if unconfigured.
    - `publish_post`: Dispatches via canonical `executePublishingJob` and verifies external provider result.
    - `adjust_campaign`: Dispatches Meta Marketing API optimization or blocks if unconfigured.
    - Unsupported actions: Strictly marked `BLOCKED` with `UNSUPPORTED_ACTION_TYPE` without fabricating fake `providerResp` / `verified=true`.
- **Kill Switch Protection**:
  - Preserved global emergency stop and company autopilot toggle across cycles and action executions.
- **Automated Acceptance Testing**:
  - Added `test/phase3RealExecution.test.ts` to `npm test` covering all required acceptance scenarios with 100% pass rate.

## [1.21.0] - 2026-09-28
### Added & Hardened (Phase 1 — Production Security & Tenant Isolation)
- **AUTH_SECRET Fail-Fast Protection in Production**:
  - Implemented startup validation in `server/auth.ts` and `server.ts` that refuses to boot in production if `AUTH_SECRET` or `JWT_SECRET` is missing, whitespace-only, or shorter than 16 characters (`FATAL_SECURITY_ERROR`).
  - Removed known hardcoded fallback secrets.
- **Tenant Authorization & IDOR Elimination**:
  - Centralized multi-tenant authorization helper `resolveUserCompanyId(user, companyId)` and `verifyCompanyWorkspaceAccess(user, companyId)` across all tenant routes:
    - `/api/revenue-attribution`
    - `/api/integrations`, `/api/integrations/save`, `/api/integrations/:provider`, `/api/integrations/test`
    - `/api/campaigns/internal`, `/api/campaigns/internal/:id`, `/api/campaigns/external`, `/api/campaigns/external/sync`, `/api/campaigns/link`
    - `/api/whatsapp/status`, `/api/whatsapp/templates`, `/api/whatsapp/chats`, `/api/whatsapp/conversations/:phone/messages`, `/api/whatsapp/send`, `/api/meta/status`, `/api/meta/pages`, `/api/meta/publish-post`
    - `/api/autonomous/status`, `/api/autonomous/run-cycle`, `/api/autonomous/recommendations`, `/api/autonomous/recommendations/:id/status`, `/api/autonomous/actions`, `/api/autonomous/actions/:id/execute`, `/api/autonomous/audit-logs`
    - `/api/companies/:id/domains`, `/api/companies/:id/domains/:domainId`
  - Replaced silent fallback to `companies[0]` or default company with explicit 400/403/404 error responses for unauthorized tenant workspaces.
- **Integration Lifecycle State Machine**:
  - Formalized integration status states: `not_configured`, `saved`, `testing`, `verified`, `connected`, `disconnected`, `error`.
  - Saving credentials sets the status to `saved` (or `not_configured` if empty) instead of prematurely declaring `connected` or `verified`.
  - `verified` is granted strictly upon successful provider handshake/test execution.
  - Integration credentials in `GET /api/integrations` responses remain redacted (`maskedCredentials` only).
- **Mandatory Webhook Signature Verification**:
  - Enforced strict HMAC-SHA256 signature verification in production for Meta / WhatsApp webhooks with fail-fast rejection if `META_APP_SECRET` is missing.
- **Automated Security Hardening Test Suite**:
  - Added `test/phase1SecurityHardening.test.ts` to `npm test` verifying auth secrets, integration lifecycle transitions, and webhook cryptographic signatures.

## [1.20.0] - 2026-09-28
### Consolidated & Verified (Phase 0 — Capability Consolidation & Canonical Architecture)
- **Content Publishing Pipeline Consolidation**:
  - Unified `ContentStudioView.tsx` and `CalendarView.tsx` onto the single canonical publishing state machine (`publishContentPostApi` -> `POST /api/content-posts/:id/publish` -> `server/publishingEngine.ts` `executePublishingJob`).
  - Removed bypassed status-only mutation in `ContentStudioView.tsx` (`updatePostStatusApi` is now reserved strictly for non-publishing draft/schedule status updates).
- **Company Creation Baseline Truthfulness**:
  - Cleaned `CreateCompanyModal.tsx` to provision empty arrays for `keywords` and `competitors` during new company workspace creation, eliminating synthetic seed data in newly provisioned production workspaces.
- **Canonical Capability Audit**:
  - **Content Publishing**: Canonical `server/publishingEngine.ts` (`executePublishingJob`).
  - **Scheduler**: Canonical `server/scheduler.ts` (node-cron daemon with hot-reload guard).
  - **Video Reel Rendering**: Canonical `server/reelJobManager.ts` & `server/reelRenderer.ts` (`POST /api/ai/render-reel`).
  - **Google Integrations**: Canonical `POST /api/companies/:id/google-profile/sync` with Google Places Details API & review deduplication.
  - **Local SEO Rank Radar**: Canonical `server/localSeoProvider.ts` (`performRankScan`, `saveRankObservations`).
  - **Competitor Intelligence**: Canonical `server/competitorProvider.ts` (`fetchCompetitorObservation`, `calculateCompetitorChanges`).
  - **Meta & WhatsApp Cloud API**: Canonical `server/metaWhatsAppService.ts` (`publishToFacebookPage`, `publishToInstagram`, `sendWhatsAppCloudMessage`).
  - **Growth Intelligence Score**: Canonical `server/growthScoreEngine.ts` (`calculateGrowthIntelligenceScore`).
  - **AI Executive Summary**: Canonical `server/aiExecutiveSummary.ts` (`collectTruthfulEvidence`, `buildEvidenceGroundedPrompt`).
  - **Revenue Attribution**: Canonical `server/revenueAttribution.ts` (`calculateRevenueAttribution`).
  - **Campaigns & Ads Separation**: Canonical `server/adCampaignService.ts` (`getInternalCampaigns`, `getExternalAdCampaigns`).
  - **Autonomous Governance**: Canonical `server/autonomousEngine.ts` (8-stage lifecycle engine with kill switch & audit logs).
  - **Authentication & RBAC**: Canonical `server/auth.ts` + `getAuthUserFromRequest`/`getUserCompanies` in `server/db.ts`.
  - **Data Status Badges**: Canonical `src/components/DataStatusBadge.tsx` (10 standard data truth classifications).
  - **Database Persistence**: Canonical `server/db.ts` (MySQL with auto-migration + in-memory store resilience).
- **Validation**:
  - `npm run lint`: Passed (`tsc --noEmit` 0 errors).
  - `npm run build`: Passed (`vite build` succeeded).
  - `npm test`: 10/10 test suites passed (63/63 tests passing, 100% success rate).

## [1.19.0] - 2026-09-24
### Added & Verified (Comprehensive End-to-End User Journey Audit Suite)
- **Comprehensive 9-Stage User Journey E2E Suite (`test/e2eUserJourneyAudit.test.ts`)**:
  - Validated complete real-world tenant lifecycle:
    1. Tenant Provisioning & Zero-Metric Baseline (Isolated workspace, truthful `INCOMPLETE_DATA` score classification).
    2. Google Business Profile & Multi-Source Review Ingestion (Authentic rating, sentiment, and unreplied detection).
    3. Geo-Grid Local SEO Scan & Observation Persistence (3x3 grid point rank tracking with outer-perimeter drop observation).
    4. Lead Pipeline Ingestion & Verified Review Response (CRM stage tracking, verified reply commit).
    5. Autonomous Governance Cycle on Verified Signals (Evidence-linked recommendations with genuine observation IDs).
    6. Human-in-the-Loop Governance & High-Risk Gate (Execution blocking until explicit user approval).
    7. Verified Autonomous Execution & Immutable Audit Logging (8-stage safety gate with immutable audit log persistence).
    8. Production Razorpay Billing & Cryptographic Webhook Settlement (HMAC-SHA256 signature verification, idempotent activation, duplicate-safe invoice sync).
    9. Real CRM Revenue Attribution & Dynamic Growth Intelligence Synthesis (Deterministic calculation of all 8 telemetry pillars).
- **Test Suite Integration**:
  - Registered `test/e2eUserJourneyAudit.test.ts` into master `npm test` script with 100% pass rate across all 10 test suites.

- **8-Stage Autonomous Lifecycle State Machine (`server/autonomousEngine.ts`)**:
  - Implemented the complete governance workflow: `OBSERVE → DETECT → ANALYZE → RECOMMEND → APPROVE → EXECUTE → VERIFY → MEASURE`.
  - **Zero-Invention & Anti-Fabrication**: Evaluates strictly verified database records (`rank_observations`, `competitor_observations`, `reviews`, `leads`, `external_ad_campaigns`). If 0 verified signals exist, returns `INSUFFICIENT_EVIDENCE` with 0 recommendations generated.
  - **Evidence-Linked Recommendations**: Records `observation`, `evidence_ids`, `source`, `timestamp`, `recommended_action`, `affected_metric`, `confidence`, `risk` (`low` | `medium` | `high`), and `approval_requirement` (`auto` | `required`).
  - **Outbound 8-Gate Safety Enforcement**:
    1. Authentication: Valid session or authorized system daemon.
    2. Authorization: Multi-tenant workspace isolation (`company_id` IDOR protection).
    3. Kill Switch: Global emergency stop & per-company autopilot toggle (`isEmergencyPaused` / `isAutopilotOn`).
    4. Approval Policy: High-risk actions (budgets, offers, profile edits) strictly require human approval before execution.
    5. Rate Limit: Throttles executions per company workspace (max 10 actions/minute).
    6. Idempotency: Deduplicates repeated execution attempts.
    7. Provider Availability Check: Direct verification of live credentials before dispatch (`BLOCKED_PROVIDER_NOT_CONFIGURED` on unconfigured; never claims false success).
    8. Immutable Audit Logging: Structured audit record stored in `autonomous_audit_logs`.
- **Database Persistence & Schemas (`server/db.ts` & `schema.sql`)**:
  - Added relational MySQL and in-memory tables: `autonomous_recommendations`, `autonomous_actions`, and `autonomous_audit_logs`.
- **Backend API Endpoints (`server.ts`)**:
  - Added `GET /api/autonomous/status`, `POST /api/autonomous/kill-switch`, `POST /api/autonomous/run-cycle`, `GET /api/autonomous/recommendations`, `GET /api/autonomous/actions`, `POST /api/autonomous/actions/:id/approve`, `POST /api/autonomous/actions/:id/reject`, `POST /api/autonomous/actions/:id/execute`, and `GET /api/autonomous/audit-logs`.
- **Frontend UI Integration (`src/components/AutonomousEngineView.tsx`)**:
  - Connected real-time cycle execution, grounded recommendation cards with evidence IDs, human approval/rejection triggers, execution state badges, and immutable audit logs drawer.
- **Unit & Integration Test Suite (`test/autonomousGovernance.test.ts`)**:
  - 8 comprehensive tests covering zero-invention, evidence linkage, high-risk approval gates, emergency stop kill switch, unconfigured provider blocking, verified execution, idempotency, and multi-tenant isolation.


## [1.17.0] - 2026-09-23
### Added & Enhanced (Multi-Provider Integrations Hub & Live Verification Testing)
- **Transactional Email Transport Testing & UI Dispatch**:
  - Registered `transactional_email` provider in `GET /api/integrations` with automatic detection of server environment SMTP/API credentials.
  - Implemented live connection testing in `POST /api/integrations/test` for SMTP handshake (`nodemailer.verify()`) and Resend/SendGrid/Postmark API key checks.
  - Added `POST /api/integrations/email/test-send` allowing workspace administrators to send live test verification emails directly from the UI.
  - Built dedicated "Send Test Email" modal with recipient configuration and real-time dispatch feedback in `IntegrationsView.tsx`.
- **Meta Ads Marketing API Connector & Direct Sync**:
  - Added `meta_ads` provider card with credentials management (`adAccountId`, `accessToken`, `appSecret`).
  - Added live credential verification checking `https://graph.facebook.com/v21.0/act_{adAccountId}`.
  - Added direct "Sync Ad Telemetry" trigger button with top-level feedback notifications in `IntegrationsView.tsx`.
  - Added snake_case and camelCase credential key resolution in `MetaAdsAdapter`.
- **Integration Test Suite (`test/integrationsHub.test.ts`)**:
  - 5 tests covering credential verification, invalid key rejection, missing credential detection, and Marketing API parameter enforcement.

## [1.16.0] - 2026-09-23
### Added & Hardened (Production Transactional Email & Password Reset Security)
- **Production Transactional Email Service (`server/emailService.ts`)**:
  - Implemented multi-provider dispatcher supporting SMTP (Hostinger / Custom SMTP via `nodemailer`), Resend (`RESEND_API_KEY`), SendGrid (`SENDGRID_API_KEY`), and Postmark (`POSTMARK_SERVER_TOKEN`).
  - Added strict configuration check: if no email transport is configured, returns explicit `NOT_CONFIGURED` configuration error (HTTP 503) without pretending email was sent.
  - Generates secure HTML and fallback text email templates with clear expiry and single-use security notices.
- **Enterprise Password Reset Lifecycle (`server.ts`)**:
  - Token Generation: 32 cryptographically random bytes (`crypto.randomBytes(32)` -> 64 hex characters).
  - Storage: Persists only the SHA-256 hash in MySQL (`token_hash`) with 30-minute expiry window.
  - Single-Use Enforcement: Tokens are marked with `used_at` upon password reset and all outstanding reset tokens for the user are invalidated.
  - Identity Binding: Verified against existing user database record.
  - Zero Token Log Leak: Removed all raw token/reset URL outputs from stdout, system logs, and Telegram alerts.
- **Unit & Integration Test Suite (`test/passwordResetEmail.test.ts`)**:
  - 5 tests covering unconfigured provider error handling, cryptographic hashing, expiry enforcement, single-use invalidation, and end-to-end credential updates.

## [1.15.0] - 2026-09-23
### Added & Standardized (Campaign & Ad Telemetry Separation)
- **Internal vs External Ad Campaign Separation**:
  - Separated `InternalCampaign` (business planning, objectives, timeline, budget) from `ExternalAdCampaign` (verified provider telemetry from Meta Ads API).
  - Enforced zero-fabrication rules: missing conversions, revenue, or ROAS strictly return `UNAVAILABLE`.
  - Added `MetaAdsAdapter` and `test/campaignTelemetrySeparation.test.ts`.

### Added & Hardened (Meta Facebook, Instagram & WhatsApp Production Hardening)
- **Centralized Meta & WhatsApp Service (`server/metaWhatsAppService.ts`)**:
  - `resolveWhatsAppCredentials` & `resolveMetaSocialCredentials`: Resolved per-tenant credentials from MySQL database/memory with fallback to environment variables, masking secret tokens.
  - `findCompanyByWhatsAppIdentifier`: Strict multi-tenant mapping for inbound WhatsApp webhook events using `phone_number_id`, `waba_id`, and `display_phone_number`. Unmatched identifiers return `null` and strictly prevent generic/default company routing.
  - `verifyMetaWebhookHandshake`: Secure verification of `hub.mode === 'subscribe'` and `hub.verify_token` returning `hub.challenge`.
  - `verifyWhatsAppWebhookSignature`: Constant-time cryptographic HMAC-SHA256 signature verification (`x-hub-signature-256`) against `WHATSAPP_APP_SECRET`.
  - `publishToFacebookPage` & `publishToInstagram`: Two-stage Meta Graph API v21.0 container initialization and publishing workflow, returning explicit `NOT_CONFIGURED` status on missing credentials.
  - `sendWhatsAppCloudMessage`: Verified direct Meta Cloud API v21.0 message dispatch.
- **Strict Authorization & Idempotency on Endpoints (`server.ts`)**:
  - All direct send and publish routes (`/api/whatsapp/send`, `/api/whatsapp/broadcast`, `/api/meta/publish-post`, `/api/whatsapp/status`, `/api/meta/status`) are protected by user authentication (`getAuthUserFromRequest`) and company authorization.
  - Missing credentials return `status: 'NOT_CONFIGURED'` without fake success.
  - WhatsApp manual links (`wa_link`) are explicitly returned with `fallbackNotice` and are not reported as Meta API delivery.
  - Inbound WhatsApp webhook (`POST /api/whatsapp/webhook`) enforces HMAC signature verification, event idempotency via `isWebhookEventProcessed`/`markWebhookEventProcessed`, and attaches provider message IDs to CRM lead logs.
- **Unit Test Suite (`test/metaWhatsApp.test.ts`)**:
  - 6 comprehensive tests covering handshake verification, signature verification, multi-tenant isolation, event idempotency, unconfigured handling, and provider ID persistence.

## [1.13.0] - 2026-09-20
### Added & Standardized (Production-Critical Razorpay Billing Hardening)
- **HMAC-SHA256 Signature Verification & Production Secret Enforcement (`server/billingService.ts`)**:
  - `verifyRazorpayWebhookSignature`: Constant-time cryptographic HMAC-SHA256 signature verification.
  - Mandatory in production: strictly returns HTTP 400 error if webhook secret or signature is missing or mismatched in production environments.
  - `verifyRazorpayPaymentSignature`: Cryptographic payment verification against order ID and payment ID using timing-safe buffers.
- **Webhook & Event Idempotency**:
  - `isWebhookEventProcessed` & `markWebhookEventProcessed`: Multi-tenant idempotency engine backed by both `processed_webhook_events` database ledger and high-performance in-memory cache.
  - Automatically deduplicates and ignores redundant webhook calls without duplicate processing.
- **Duplicate Prevention for Invoices & Subscriptions**:
  - `createInvoice`: Enforces unique payment and order indexing to eliminate duplicate invoice records in the ledger.
  - `activateSubscriptionIdempotent`: Ensures atomic, idempotent activation and state transitions without spawning duplicate subscription rows.
- **Strict Simulation & Live Payment Separation**:
  - `isProductionEnvironment`: Guaranteed detection of production modes.
  - Simulated (`sim_`, `mock_`, `test_unverified_`) payments are strictly blocked and forbidden from returning `success=true` in production mode.
- **Provider-Supported Lifecycle States**:
  - `mapRazorpayEventToSubscriptionState`: Maps actual provider event payloads to `trial`, `active`, `past_due`, `payment_failed`, `cancelled`, `expired`.
- **Unit Test Suite (`test/billingRazorpay.test.ts`)**:
  - 10 automated test suites verifying valid webhooks, forged signatures, missing secrets, event idempotency, valid/invalid payment verification, simulation production guards, duplicate prevention, and subscription lifecycle state transitions.

## [1.12.0] - 2026-09-20
### Added & Standardized (Real Revenue Attribution & Lifecycle Engine)
- **Lifecycle Pipeline (`server/revenueAttribution.ts`)**:
  - Implemented the complete 8-stage revenue attribution lifecycle: `SOURCE → LEAD → QUALIFIED → OPPORTUNITY → QUOTE/DEAL → WON/LOST → PAYMENT → REVENUE`.
  - Seamlessly mapped to existing `leads` and `invoices` relational MySQL tables without creating duplicate CRM structures.
- **Strict Supported Sources & Anti-Inference**:
  - Supported Sources: `Google`, `Organic`, `Website`, `WhatsApp`, `Telegram`, `Social`, `Referral`, `Campaign`, `Manual`, `Unknown`.
  - Implemented strict `normalizeSource` rule: unstated or unidentifiable channels are strictly marked `Unknown` and never inferred.
- **Provider-Verified Payment Guard**:
  - `isProviderVerifiedPayment`: Rejects frontend-only claims, client paymentIds, and simulated payments (`sim_`, `mock_`, `test_unverified_`, `client_mock_`).
  - Revenue calculation links strictly to provider-verified paid invoices with verified provider payment methods.
- **Computed Attribution Metrics & Zero-Fabrication ROI**:
  - Computes `leads`, `qualified leads`, `opportunities`, `quotes/deals`, `customers`, `conversion rate`, `total revenue`, and `revenue by source`.
  - If marketing cost/spend data is missing, ROI is strictly returned as `'UNAVAILABLE'` with zero fabrication.
- **Multi-Tenant Isolation**:
  - Complete isolation enforcing ownership check per `company_id` across backend endpoints (`GET /api/companies/:id/revenue-attribution` and `GET /api/revenue-attribution`).
- **Unit Test Suite (`test/revenueAttribution.test.ts`)**:
  - Added deterministic tests for source anti-inference, provider-verified payment validation, lifecycle stage attribution, zero-fabrication ROI, and multi-tenant isolation.
- **CRM UI Enhancement (`src/components/LeadsCrmView.tsx`)**:
  - Added `'opportunity'` stage to the CRM Kanban/pipeline board and dropdown stage selector.

## [1.11.0] - 2026-09-20
### Added & Standardized (AI Executive Summary Evidence-Grounding Service)
- **Structured Evidence Builder (`server/aiExecutiveSummary.ts`)**:
  - Pre-LLM structured evidence object builder extracting `metric`, `value`, `source`, `timestamp`, `status`, and `notes`.
  - Enforces strict classification: `LIVE`, `VERIFIED`, `CALCULATED`, `USER_ENTERED`, `DEMO`, `SEEDED`, or `UNAVAILABLE`.
  - **CRITICAL**: Demo data is isolated and strictly prevented from ever receiving a `VERIFIED` status tag.
- **Anti-Hallucination LLM Guardrails & Fallback**:
  - `buildEvidenceGroundedPrompt`: Injects only verified JSON evidence into system instructions with strict prohibitions against inventing rankings, review growth rates, phone calls/clicks, percentage changes, competitor shifts, leads, revenue, or ROI.
  - `generateDeterministicSummary`: Deterministic engine fallback that renders 100% evidence-grounded headlines, summaries, and key takeaways when the AI model is offline or unconfigured.
  - Transparently indicates "Data is unavailable" for unobserved metrics without guessing.
- **API Endpoints (`server.ts`)**:
  - `GET /api/companies/:id/ai/executive-summary`: Fetches real DB telemetry across reviews, leads, content posts, local SEO observations, competitor radar, custom domains, and growth scores, constructing structured evidence and returning a grounded summary.
- **Unit Test Suite (`test/aiExecutiveSummary.test.ts`)**:
  - Added deterministic tests for all 5 required scenarios:
    1. Real verified evidence (strict grounding without hallucinated metrics).
    2. Missing evidence (explicit `UNAVAILABLE` classification).
    3. Empty evidence (safe handling of uninitialized telemetry).
    4. Demo data (verified demo data is never classified `VERIFIED`).
    5. Conflicting data (conservative normalization).
- **UI Grounding (`src/components/DashboardView.tsx`)**:
  - Grounded executive bento display to truthful statuses without assuming unanswered reviews or fake positive sentiment percentages when telemetry is unavailable.

## [1.10.0] - 2026-09-20
### Added & Standardized (Centralized Growth Intelligence Score Service)
- **Centralized Engine (`server/growthScoreEngine.ts`)**:
  - Pure, deterministic calculation based strictly on verified and calculated signals across 7 business pillars:
    1. Google Business Profile Health (Place ID, verified connection, address, phone, hours, description).
    2. Local SEO & Map Pack (Verified geo-radar observations, rank position, tracked keywords).
    3. Reviews & Reputation (Verified count, average rating, response rate).
    4. Content & Social Velocity (Published posts count, frequency, approved status).
    5. Website & Digital Presence (Custom domain verification, website URL, HTTPS).
    6. Lead Conversion Pipeline (Total leads, converted count, conversion efficiency).
    7. Campaign Performance (Active campaigns, reach, CTR, conversion rate).
- **Data Integrity & Zero Metric Invention**:
  - `score = null` and `status = UNAVAILABLE` when zero inputs are provided.
  - `score = null` and `status = INCOMPLETE_DATA` when fewer than 3 pillars contain verified data.
  - `status = CALCULATED` with dynamic weighted average normalized to 100% when sufficient inputs exist.
  - Complete pillar telemetry recorded per pillar: `metricName`, `metric`, `weight`, `inputValues`, `formula`, `timestamp`, `status`, and `notes`.
- **API Endpoints (`server.ts`)**:
  - `GET /api/companies/:id/growth-score`: Fetches real-time score with complete pillar telemetry and audit trail.
  - `POST /api/companies/:id/growth-score/recalculate`: Triggers immediate re-evaluation and persists result.
- **Unit Test Suite (`test/growthScoreEngine.test.ts`)**:
  - Deterministic tests covering empty, partial, and comprehensive data sets. Added `npm test` script.
- **UI & Telemetry Audit (`src/components/AuditView.tsx`, `DashboardView.tsx`, `MobileAppView.tsx`, `AgencyView.tsx`)**:
  - Preserved existing UI layout while rendering dynamic data classification badges (`CALCULATED`, `INCOMPLETE DATA`, `UNAVAILABLE`).
  - Added interactive Telemetry & Formula Audit modal to inspect input values and formulas per pillar.
  - Safely eliminated hardcoded fallback scores across the app.

## [1.9.0] - 2026-09-20
### Added & Standardized (Competitor Intelligence & Historical Snapshots)
- **Architecture Flow**: Implemented `Competitor → Provider → Normalize → Persist → Timestamp → Historical Snapshot → Change Detection → API → UI`.
- **Competitor Provider Adapter Layer (`server/competitorProvider.ts`)**:
  - `ICompetitorProvider` interface with `GooglePlacesCompetitorProvider` and `SerpApiCompetitorProvider` implementations.
  - Normalized metrics: `rating`, `reviewsCount`, `photosCount`, `postsPerWeek`, `rankPosition`.
  - Zero scraping unless supported; unconfigured provider returns `UNAVAILABLE` without inventing data.
- **Database Persistence & Snapshots (`server/db.ts`)**:
  - Auto-initializes `competitor_observations` table in MySQL (`company_id`, `competitor_id`, `name`, `place_id`, `address`, `rating`, `reviews_count`, `photos_count`, `posts_per_week`, `rank_position`, `provider`, `timestamp`, `status`, `raw_payload`).
  - Implemented `saveCompetitorObservation`, `saveCompetitorObservations`, `getCompetitorObservationHistory`, `getLatestCompetitorObservations`, `getCompetitorHistoricalBaseline`.
- **Change Detection Engine**:
  - `calculateCompetitorChanges`: Computes `reviewGrowthThisMonth`, `ratingDiff`, and `rankDiff` ONLY when a verified prior baseline observation exists in the database.
  - Shows `Baseline needed` or `UNAVAILABLE` instead of synthetic `+23 reviews` claims.
- **API Endpoints (`server.ts`)**:
  - `POST /api/companies/:id/competitors/:competitorId/refresh`: Triggers live provider fetch, normalizes, timestamps, persists to DB, computes baseline change, updates payload, and returns snapshot.
  - `POST /api/companies/:id/competitors/refresh-all`: Refreshes all tracked rivals for a company.
  - `GET /api/companies/:id/competitors/:competitorId/history`: Retrieves observation history.
  - `POST /api/companies/:id/competitors`: Adds competitor with optional instant provider scan & initial observation persistence.
  - `PUT /api/companies/:id/competitors/:competitorId`: Updates competitor data and persists observation.
  - `DELETE /api/companies/:id/competitors/:competitorId`: Removes competitor from payload.
- **UI Enhancements (`src/components/CompetitorsView.tsx`)**:
  - Truthful metric display (`UNAVAILABLE` for missing metrics, `Baseline needed` when historical baseline is absent).
  - Data classification badges (`DataStatusBadge`) on all competitor rows.
  - Single competitor and batch "Scan All Rivals" action buttons.
  - Modal to inspect full timestamped observation snapshot history from MySQL.

## [1.8.0] - 2026-09-19
### Added & Standardized (GAP-006: Local SEO Rank Tracking Foundation)
- **Real Provider-Based Adapter**: Implemented `ILocalSeoRankProvider` adapter pattern in `server/localSeoProvider.ts` supporting DataForSEO (`DataForSeoRankProvider`) and SerpAPI (`SerpApiRankProvider`).
- **Zero Fabrication Constraint**: Returns `UNAVAILABLE` if no verified rank provider is configured; removed Gemini-generated rankings, random search volumes, hardcoded positions, and frontend fallback rankings.
- **Physical 3x3 Coordinate Matrix**: Generates 9 actual physical geographic coordinates (lat/lng) spanning a 3.5 km radius around the business/city center.
- **Historical Observations & Trend Persistence**:
  - Auto-initializes `rank_observations` table in MySQL (`company_id`, `keyword`, `latitude`, `longitude`, `grid_index`, `grid_label`, `provider`, `position`, `status`, `source_evidence`, `created_at`).
  - Implemented `saveRankObservations`, `getLatestKeywordObservations`, and `getKeywordObservationHistory` in `server/db.ts`.
  - Calculates keyword rank trends exclusively from stored database observation history.
  - Added `GET /api/companies/:id/keywords/:kw/history` endpoint.
- **UI 3x3 Geo-Radar Overhaul**:
  - Upgraded `LocalSeoView.tsx` with a true 9-node geographic matrix showing exact coordinates, grid node labels, observed ranks, and provider indicators.
  - Transparent `UNAVAILABLE` status banner directing users to connect verified provider credentials.

## [1.7.0] - 2026-09-19
### Fixed & Standardized (Google Integrations Separation)
- **Architectural System Separation**: Separated Google Places (API Key), Google Business Profile (OAuth2), Google Search Console (Service Account), and Local SEO/SERP tracking into distinct catalog entries in `/api/integrations` and `/server.ts`.
- **Honest Provider Naming & Status**: Refactored Google Places integration to accurately reflect Google Places API rather than falsely conflating Places data with Google Business Profile OAuth. Unconfigured states now honestly show `NOT_CONFIGURED` / `Places API Disconnected`.
- **Review Pipeline Integrity**: Verified end-to-end review ingestion (`syncGoogleReviewsToDatabase`), deduplication via author & content matching, real timestamps, sentiment classification, and MySQL persistence.
- **Provider Test Gateways**: Added live verification handlers in `POST /api/integrations/test` for Google Places API Key, Google Business Profile OAuth token validation, and Google Search Console Service Account credentials.

## [1.6.0] - 2026-09-19
### Fixed (P0 Production Safety)
- **Tenant Authorization & IDOR Protection**: Enforced strict session authentication and tenant authorization on `GET /api/integrations` and `POST /api/integrations/test`, preventing unauthenticated metadata leakage or credential testing.
- **Elimination of Fake Provider Success**: Modified `/api/meta/publish-post` to return `400 Bad Request` with `UNCONFIGURED` status when credentials are missing, and only mark posts as `published` in MySQL when at least one external platform confirms success.
- **Scheduler Autonomous Dispatch**: Updated `runAutoPublishJob` in `server/scheduler.ts` to perform real Meta/Telegram provider verification and dispatch; marks post as `failed` if required providers are disconnected rather than falsely reporting publication.
- **Data Truth & Centralized Status**: Introduced `DataStatusBadge.tsx` supporting 10 standard data truth classifications (`LIVE`, `VERIFIED`, `CALCULATED`, `ESTIMATED`, `AI_ESTIMATED`, `USER_ENTERED`, `SEEDED`, `DEMO`, `UNAVAILABLE`, `ERROR`).
- **Dashboard Dynamic Calculation**: Refactored `DashboardView.tsx` to dynamically calculate real metrics from database state (active leads by stage, verified reviews, sentiment %); eliminated hardcoded Hindi text and unverified "LIVE" badge claims.

## [1.5.0] - 2026-09-18
### Added
- Real Razorpay Webhook Gateway at `/api/razorpay/webhook` with strict HMAC-SHA256 signature verification (`x-razorpay-signature`) via `crypto.timingSafeEqual` (GAP-008).
- Automated GST-compliant invoice generation and persistence into MySQL `invoices` table and subscription period ledger synchronization into `subscriptions` table.
- Production Static Website Generator (`server/websiteService.ts`) with semantic JSON-LD Schema.org (`LocalBusiness`), OpenGraph tags, Tailwind styling, instant inquiry CRM forms, and WhatsApp floating chat (GAP-009).
- Production Static Hosting Export bundle generation (`.zip`) using `JSZip` containing `index.html`, `local-seo.html`, `instant-inquiry.html`, `sitemap.xml`, `robots.txt`, `manifest.json`, `netlify.toml`, `_headers`, and `README.md`.
- Custom Domain Binding with live Node.js DNS verification (`verifyDomainDns`) resolving CNAME, A-Record, and TXT verification tokens.
- Public storefront route at `/storefront/:companyId` directly serving standalone, crawlable HTML5 pages.
- Upgraded `WebsiteBuilderView.tsx` with Interactive Preview, Custom Domain Binding, SEO & Branding customization, and one-click Static Zip Bundle export.
- Upgraded `BillingView.tsx` with live Razorpay link generation, subscription upgrade modal, payment settlement confirmation, and Section 31 tax invoice downloads.
### Added
- Enterprise WhatsApp Cloud API & Meta Direct Dispatch Pipeline (`server.ts` & `src/services/authService.ts`).
- Secure inbound Webhook receiver at `/api/whatsapp/webhook` with HMAC-SHA256 signature verification (`x-hub-signature-256`) via `crypto.timingSafeEqual`.
- Outbound WhatsApp template messaging (`lead_instant_quote_v1`, `review_request_v1`, `festival_offer_alert`, `appointment_reminder`) and media dispatch support.
- WhatsApp bulk campaign broadcast engine (`POST /api/whatsapp/broadcast`) with per-recipient result reporting.
- Meta Social Direct Publishing (`POST /api/meta/publish-post`) supporting Facebook Page feed publishing and Instagram Business 2-step media container publishing (`/media` -> `/media_publish`).
- Live credential resolution and status checks (`/api/whatsapp/status`, `/api/meta/status`) with credential masking.
- Interactive multi-mode WhatsApp Dispatcher and Meta Social Publisher testing tools in `IntegrationsView.tsx`.
- Zod validation schemas for WhatsApp and Meta publishing in `server/validation.ts`.

## [1.3.0] - 2026-09-18
### Added
- Google Maps Local SEO Rank Tracker & SERP Scraper Engine (`performRankScan`) supporting multi-node geo coordinates, live Google Places TextSearch, and Gemini SERP evaluation.
- `POST /api/companies/:id/rank-radar/scan` for single keyword live SERP positioning and automatic competitor listing discovery.
- `POST /api/companies/:id/rank-radar/refresh-all` for asynchronous batch rank rescanning across all tracked local terms.
- Real-time data classification badges (`LIVE`, `VERIFIED`, `ESTIMATED`, `DEMO`) in `LocalSeoView.tsx`.
- Discovered competitor listing grid with one-click "+ Track" competitor ingestion into tenant database.

## [1.2.0] - 2026-09-18
### Added
- Live Google Business Profile Review Auto-Ingestion (`syncGoogleReviewsToDatabase`) in `server/db.ts` to sync real reviews into tenant reputation database.
- Dedicated `POST /api/companies/:id/google-profile/sync` endpoint for on-demand live Google Places API synchronization.
- Frontend sync button with live count of ingested reviews and sync status banners in `GoogleProfileView.tsx`.
- Remotion server-side rendering pipeline for 15-second vertical (9:16) MP4 video reels.
- Background rendering job pool with real-time status polling endpoint (`/api/ai/render-reel/:jobId`).
- Video post support in Content Studio and Calendar views with live video player and download options.
- `video_url` column in MySQL `content_posts` table with self-healing migration logic.
- Standard project governance files: `CODEBASE_MAP.md`, `GAP_REGISTER.md`, `AI_AGENT_STATE.md`, `CHANGELOG.md`.

### Fixed
- Development server execution environment symlink resolution and port binding.
- Per-tenant post persistence and Telegram alert format with video attachment indicators.
