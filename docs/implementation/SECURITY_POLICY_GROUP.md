# Ten-package security, policy and grounding continuation

Latest local acceptance (18 November2026 IST): [ORIGINAL_TASK_CLOSURE_REVIEW.md](ORIGINAL_TASK_CLOSURE_REVIEW.md) validates P03-03/P03-05 against the original criterion after the full grouped matrix. Older in-progress/status counts below are historical. Other explicit gaps and all phase/live gates remain open; no automatic activation.

12 November2026 IST. Targets P02-02/03/05/06/07, P03-02/03/05 and P04-05/06. P02-05/P02-06/P04-05 meet their original local criteria and are now validated; the other seven remain in progress. This is not a claim that all ten parent scopes or their prerequisite/phase gates are accepted. Source target035_security_policy /63 canonical tables; historical001–034 unchanged; next036. No production migration, deployment, provider OAuth exchange, customer send, subscription billing or environment-setting change.

| Parent | Delivered in this group | Remaining parent acceptance |
| --- | --- | --- |
| P02-02 | Register/login handlers and integration-metadata route/catalog have injected canonical modules; existing paths, validation, PBKDF/password behavior and successful bearer DTOs preserved | Remaining inline routes and full database seam extraction |
| P02-03 | One session-transport owner supplies bearer or cookie/CSRF headers to JSON, AI, document/media uploads and website downloads; AI replies also fence actor changes; goal form uses scoped revision acknowledgements | Full workspace-state extraction and automatic synchronization of all independent manual feature writes |
| P02-05 | Opt-in HttpOnly Secure cookie sessions with exact-origin CSRF, compatible explicit bearer mode, current/logout-all revocation, persistent hashed account/IP admission limits and bounded retention helper | Original local criteria accepted after the final14-step matrix; actual HTTPS/proxy rollout and broader privacy canary remain external gates |
| P02-06 | All11 metadata providers share purpose registry; Places/GBP/Search Console remain separate; canonical/legacy read/save/delete/global-provider lookups preserve one actual row and refuse collisions; global lookup emits canonical company IDs | Original local criteria accepted after the final14-step matrix; provider readiness is still unverified, not advertised connected |
| P02-07 | Encrypted session/user/client/provider-bound PKCE states, one-use consumption, expiry, refresh leases and stale encrypted-snapshot fencing; refresh preserves account/location fields; bounded previous-key credential decryption | Actual authorization/callback/token exchange adapters, revoked/expiry work gates for each provider and complete rotation operations remain open; framework alone is not an OAuth connection |
| P03-02 | New goal commands independently check SQL roles; malformed/missing CSRF fails closed; cookie login grants no browser/JWT role authority; provider-refresh scope fields cannot be changed by token results | Complete legacy endpoint/download/job/provider role parity and revocation-race review |
| P03-03 | Manual/automatic canonical publishing checks archive; model-draft and durable-message admissions check archive; prior queue archive pause/autopilot-off retained | Remaining direct legacy Ads/render/reel/notification paths and in-flight reconciliation |
| P03-05 | Persisted client goal/monthly planning target; pack-compatible appointment/pipeline goals; optional shared IST admission limit for AI drafts, durable messages and publishing posts; real agency form | Complete pack-based navigation/strategy and coverage of every action family/cost budget |
| P04-05 | Extractive saved-source query returns tenant/query/profile/source/fact-revision fingerprint and explicit zero-model-call metadata, retaining citations/abstention/inert quotes | Original local criteria accepted after the final14-step matrix; no semantic/vector answer cache is asserted |
| P04-06 | Existing three reviewed draft consumers now have shared admission/archive limits and recorded policy blocks before model calls; browser AI responses reject late actor changes | Other autonomous/sales/render/creative consumers and automated reviewed-fact extraction remain open |

## Cookie transport and revocation

Cookie transport is opt-in: server AUTH_COOKIE_ENABLED=true, frontend VITE_AUTH_SESSION_MODE=cookie, canonical HTTPS PUBLIC_APP_URL and correctly trusted proxy hops must be verified together. No flag or hosting setting was enabled here. Existing bearer clients remain compatible and intentionally send no ambient cookies. Actual Hostinger/HTTPS/proxy/canary acceptance remains P00/P10 work.

The server issues __Host-abgm1_session with HttpOnly, Secure, SameSite=Strict, path=/ and no Domain. A negotiated cookie response returns only session metadata/CSRF, not the JWT. Browser storage retains an actor/session-change marker and CSRF token, not that cookie JWT. JSON/AI/file/download transports share the mode. Session change/logout purges existing private browser state; late responses refuse. Without a local cookie-mode marker requests omit cookies, including after an offline local logout. GET auth/me can recover CSRF for a marked current cookie session. Public login/register with a residual cookie require the canonical Origin, allowing intentional re-login after local state was cleared; other unsafe cookie requests additionally require a session-bound HMAC CSRF token. Duplicate cookie names and malformed Unicode/header values refuse safely. Explicit bearer authority takes precedence and never falls back to a cookie.

POST auth/logout revokes the current jti before acknowledging. POST auth/logout-all accepts exactly {} and increments a persistent user epoch. Every authenticated token checks current password material, jti revocation and epoch; old tokens without an epoch mean0 and stop working after a revocation increment. Fresh login loads the current epoch. JWT role claims never establish platform-admin or agency grants; SQL user/membership/assignment policies remain authoritative.

DB-clock limits allow25 IP admissions/15 minutes and10 normalized-account admissions/15 minutes. Scopes are SHA256; blocked IPs stop before account admission. These count login attempts, not just failures. The existing process-local five-failure lockout remains an additional separate rule. Bounded pruneSecurityState removes at most100 expired revocation/state rows and old32-day limit rows per table/call; it does not delete user epochs. It is an explicit maintenance helper, not a claimed deployed cleanup cron.

## Goals, shared limits and archive behavior

GET/PUT companies/:id/objective uses the existing workspace revision. Commands permit a goal, optional monthly planning target and enforceDailyLimit. Appointment goals require local_appointments; qualified-pipeline goals require b2b. Operations refuse an incompatible pack change until the goal is changed. Targets are owner-entered plans, not verified conversions or forecast revenue. Saving a goal does not authorize providers or start campaigns.

By default the existing numeric daily limit remains a planning value. Only explicit enforcement enables the shared admission cap, where zero blocks new covered actions. Coverage is AI draft requests, durable message intents and publication posts. SQL company locking serializes the shared counter; opaque scope/intent hashes in security_limits reuse its existing storage without a second scheduler or usage table. Budget scopes use canonical database company IDs, so differently cased IDs cannot create separate buckets. Day is calculated from UTC database time plus330 minutes, independent of host/session timezones. Stable same-day intent replay consumes one logical action, not another slot. This is not a count of provider retries, delivered messages, SDK tokens or money spent. Existing publishing/channel quotas and stops also remain active.

Quota/archive admission occurs before the covered provider call. A denied message attempt is PAUSED and can be deliberately retried after policy recovery; no provider call is made. Publishing admission failure settles the unattempted claim definitely FAILED; an unconfirmed settlement remains UNKNOWN rather than enabling an unsafe retry. AI policy denial records a private BLOCKED event and returns a fixed policy code before generation. In-flight external requests cannot be recalled. Other action families and complete cross-worker eligibility races remain open.

Goal writes share the workspace revision with profile data. A concurrent older writer conflicts and pauses instead of overwriting; full automatic workspace-version coordination remains P02-03 work. Goal forms retain uncertainty and require reload. The new form does not claim real ROI/delivery or silently configure unsupported channels.

## OAuth and encryption boundaries

OAuth lifecycle helpers are internal building blocks, with no public authorization/callback route in this group. PKCE state uses a random43-character nonce, only its SHA256 in SQL, encrypted verifier and exact actor/company/provider/session binding with10-minute DB expiry. Consumption locks the state, checks current management/active-client policy and clears verifier material on the single successful consume. Eight concurrent consumes have one winner. No code/token exchange occurs in these tests or helpers.

Refresh acquisition grants one60-second lease per client/provider. A refresh result can commit only under the current unexpired lease and an unchanged sealed credential snapshot. Only bounded token-related fields are accepted; account/location and unrelated stored fields survive. Values are encrypted; caller ciphertext is rejected. Lease loss/manual credential changes refuse. Status remains saved/unverified. Provider adapters must still authorize their caller, perform bounded provider-network requests and handle revoked/expired tokens before enabling work.

CREDENTIAL_ENCRYPTION_PREVIOUS_KEYS optionally supplies a JSON array of at most3 previous secrets for bounded legacy AES-GCM decryption after an operator key change. New encryption uses the active startup key. Malformed ciphertext returns unavailable; raw crypto errors/secrets are not logged. No keys were configured or rotated here; full operational re-encryption/key recovery remains a separate gated task.

## Schema and verification

035 adds auth_user_security, oauth_states and oauth_refresh_locks. Preflight/readiness reject missing columns, wrong key identity/type, short hashes/IDs and incompatible engine; runtime paths perform no DDL. Existing business tables and historical manifests stay unchanged. Matching server/client/workers and migration must be coordinated for any future rollout.

Final verification is recorded in evidence/security-policy-group.json:101 isolated regressions, TypeScript/build/source identities, restricted MariaDB fresh/upgrade/replay, actual copied-export preservation/replay, session/agency/real-PWA/knowledge/fact/onboarding/workspace browsers and route/doc guards. Browser transport fixtures use local synthetic HttpOnly cookies; server Secure/__Host issuance attributes and real JWT/CSRF/epoch behavior are separately tested. These are not claims of a live HTTPS/provider canary. Existing bundle-size warning remains.

Current93-task totals:21 locally validated/15 in progress/1 blocked/56 planned. No phase accepted. The final code digest/per-step results are recorded in the machine evidence; no original task scope was weakened.

## Restore and key recovery checkpoint

27 November 2026 IST. A disposable MariaDB restore of the supplied export reached schema 065 and 108 canonical tables. Original rows and ledger identities were preserved. Source and bundled migration replay each applied zero additional changes. The rehearsal transferred synthetic suppression and encrypted credential rows into a fresh schema. A suppressed contact remained blocked within its workspace. The same hash in another workspace did not inherit that suppression.

Credential recovery verified the sequence of a missing old key, a configured previous key, and re-encryption under the active key. The recovered ciphertext remained readable after removing the synthetic previous key. Unrecognized encrypted credential envelopes fail closed. Legacy plaintext credential reads and non-secret metadata remain compatible.

Operational rules for this scope:

- Keep encryption keys separate from the SQL export. A backup encrypted under a prior key requires that key in authorized recovery storage for the duration of the backup's retention.
- Verify restored suppressions before enabling any outbound worker. Export evidence through existing scoped projections and keep routing credentials and raw provider payloads private.
- Use the existing versioned delete command for knowledge sources and its source-dependent fact invalidation. Expired inbound email recovery clears the encrypted body. Do not extend those behaviors into a cross-store destructive purge without an agreed data lifecycle policy.
- Full P10-01 acceptance still needs tenant-wide retention periods and deletion/export coverage. A live staging restore and provider verification belong to P10-04.
