# Open milestone acceptance checklist

9 December 2026 IST — [controlling closure plan](REMAINING_IMPLEMENTATION.md) maps every one of the 24 open rows to original acceptance, coding/local acceptance and external evidence. Use that plan and TASKS.csv for the current sequence and decisions. The November checklist and local evidence below are historical and retained. The latest source has 7/8 acceptance gates passing; SQL requires diagnosis. Do not mark any original row complete based on a historical passing checkpoint.


28 November 2026 IST. This checklist collects the remaining original acceptance criteria from [TASKS.csv](TASKS.csv). The original tracker remains authoritative. Open dependencies below come directly from the tracker.

The configured Hostinger MySQL endpoint returned `ECONNREFUSED` before authentication on the read-only status check. The deployed artifact, live migration ledger and current backup remain unverified. An authenticated Hostinger connector was unavailable in this session.

The candidate and the reconstructed previous Git checkpoint both started on the disposable schema 065 database. The migration ledger matched across the switch and switchback. P10-04 still requires a restore rehearsal in dedicated staging, compatibility with the actual deployed artifact and authorized provider evidence.

## Local development and acceptance

| Task | Open direct dependencies | Acceptance evidence | External prerequisite |
| --- | --- | --- | --- |
| P01-06 | — | Intent/state changes and outbox atomic; attempts link action/provider evidence; crash/retry reconciles; no secret content | — |
| P01-08 | — | Global/agency/client/channel stops checked by all send/publish workers; atomic quota reservation and fair bounded batches | — |
| P01-10 | — | Real SQL concurrent/restart tests pass; no reproduced false-success path; action events reconcile; negative tenant cases pass | — |
| P02-02 | P01-10 | Existing routes/methods/auth behavior preserved; business logic not rewritten; pool transaction APIs centralized | — |
| P02-03 | P01-10, P02-02 | One scoped request/session layer; versioned writes and cancellation; no independent global feature autosave | — |
| P02-07 | P01-10 | Tenant-bound one-use state; refresh locking; revoked tokens block work; SSRF/redirect tests; encrypted key rotation path | Provider client configuration only for activated adapters |
| P02-08 | P01-10, P02-07 | Existing endpoints pass contracts; single owner per operation; no side-effect bypass; auth and migration compatibility accepted | — |
| P03-02 | P02-08 | Cross-agency/client/role tests cover read/write/report/download and jobs; legacy user_id no bypass | — |
| P04-06 | — | All AI entry points load authorized server facts; uploaded brochure prices not omitted or fabricated; body data not verified authority | — |
| P09-01 | P08-10 | Plan vs done/partial/failed/blocked/skipped/recovery totals reconcile; fixed IST cutoff and late amendments | — |

## Hosting and provider evidence

| Task | Open direct dependencies | Acceptance evidence | External prerequisite |
| --- | --- | --- | --- |
| P00-02 | — | Record Node/DB versions cron limits disk process/render capabilities and staging access; missing evidence stays blocked | Authorized Hostinger read access or supplied safe configuration metadata |
| P05-01 | — | Actual account/location scopes verified; Places not confused with owner access; token expiry/reconnect tested | Google project permissions and authorized test business |
| P05-04 | — | Local draft distinct; provider reply and verified status evidence; deduped reviews; null ratings and safe complaint handoff | Authorized GBP review access |
| P05-05 | P05-04 | Approved post reaches correct location; provider post ID/evidence; expired token blocked; partial/unknown tracked | Current Google publishing permissions |
| P05-06 | P05-05 | FB/IG permissions verified; successful platform not resent on partial retry; timeout reconcile and media reachability | Approved Facebook Page/Instagram test accounts |
| P08-02 | P07-08 | Source/time/confidence recorded; fresh vs stale; no access bypass; budget/relevance limits | Selected permitted data/source provider |
| P08-03 | P07-08, P08-02 | Provider/result/cost audit; verified email freshness; lookalike seed quality; no contact without eligibility | Zero additional provider spend; authorized free source and credentials if required; lookalikes only with eligible tenant seeds |
| P10-02 | — | Representative measured clients/load; documented DB/process/browser/disk limits; worker/storage addition only if justified | Actual hosting or representative authorized staging environment |

## Pilot, integrated acceptance and handover

| Task | Open direct dependencies | Acceptance evidence | External prerequisite |
| --- | --- | --- | --- |
| P07-08 | — | One isolated real approved inquiry-to-booking journey; failure and no-reply cases; no claim of autonomous contractual closing | — |
| P08-04 | P07-08, P08-03 | Email source-to-reply reuses sales workflow; LinkedIn supported access explicitly verified or blocked; no alternate send engine | Permitted LinkedIn access if activated |
| P08-10 | P07-08 | Authorized target-to-reply test and reporting if enabled; costs bounded; blocked LinkedIn/data capabilities visible; no unsupported learning claims | — |
| P10-04 | — | All planned tests executed; fresh/upgrade/restore/previous binary compatibility; required live gates separate from mocks | Dedicated staging DB and authorized provider test identities |
| P10-07 | — | One client first; real error/queue/delivery/cost/outcome observation; rollback triggers; expansion separately controlled | Explicit production/provider action authorization and operational readiness |
| P10-08 | P10-07 | Coverage signed off with real evidence; retained limitations explicit; no world-best or guaranteed-growth claim without comparative data | — |

## Local implementation evidence

- P04-06. Chat, review and marketing prompt handlers read branding fields directly from the authorized workspace record. The existing middleware also normalizes the request for compatibility with the request schema. Approved facts still govern business claims.
- P05-04. The review draft API accepts an explicit unknown rating, the prompt tells the model to leave it unknown, and the UI excludes these reviews from both star-based filters. Missing fields and out-of-range ratings are still refused. Google review permissions and provider reply verification remain open.
- P03-02. Executive summaries now use the canonical workspace authorization check. Read-only assignees receive the deterministic evidence summary. Model generation additionally requires write access. The response is marked private from HTTP caching.
- P01-06 and P05-04. An observed Google reply that differs from an approved autonomous draft now blocks dispatch and records a conflict event. The existing Google and local reply records are preserved. A matching provider reply remains eligible for read-only reconciliation.
- P01-06 and P01-10. The autonomous review reply record now commits with the executing action, linked recommendation and audit event. If the reply text or verification status changed during dispatch, the transaction preserves the newer local record and leaves the action for reconciliation. A provider write remains outside this transaction. A new armed review write records an opaque fingerprint before dispatch. An in-flight retry can verify that exact Google reply with a GET and settle against the original local snapshot. Older actions without a recorded fingerprint, changed targets, and outcomes without matching provider evidence still require operator reconciliation.
- P03-02. Seven additional endpoints now use canonical workspace authorization across brand assets, Google profile, publishing history and leads. Publishing history filters by both post and client. Lead listing validates both workspace aliases and reads only authorized owned workspaces for the non-admin fallback. Google cache reads and chargeable refreshes use separate permissions. Full route and job role acceptance remains open.
- P03-02. Implicit workspace selection now performs the same operation-level check as explicit selection. CRM lead creation uses write access and rejects conflicting body and query scope. Telegram alerts use execute access, independently of the lead save.
- P01-08 and P03-02. Autonomous cycles read saved approval settings. Changing an effective automatic approval rule or the holiday pause through a workspace profile save requires management access. Previously auto-approved actions return to manual approval if their saved rule no longer allows automatic execution. Whole-worker policy coverage and the job-level role matrix remain open.
- P01-06 and P01-10. Each autonomous cycle now commits its recommendations, linked actions and audit event as one SQL transaction. The real SQL fixture verifies rollback of all three records on an audit fault and successful replay of that rolled-back transaction. Repeat cycles now skip matching recommendation evidence in the same workspace, source and action type. This includes legacy recommendation rows. The transaction locks the workspace so a concurrent cycle sees the previously committed recommendation. Historical orphaned recommendations still require reconciliation before reconsidering the same evidence.
- P01-08 and P03-02. Autonomous cycles refuse inactive workspaces before observation. The SQL cycle and new-action claim paths check current client status and autopilot settings at admission. Outbound provider controls and read-only reconciliation retain their separate gates. Full agency-level stop coverage and the cross-tenant worker role matrix remain open.
- P03-02. Autonomous action decisions explicitly require approve access and action execution requires execute access. Route classification and the database decision check use the same permissions. The full worker role matrix remains open.
- P04-06. Executive-summary model generation now uses shared workspace knowledge admission, the approved-fact snapshot, model audit and strict structured output validation. Evidence-only summaries remain available if generation fails or policy blocks it.
- P01-06, P01-08 and P01-10. Before dispatching a Google reply, the action re-reads the exact review and compares the dispatch fingerprint. The binding now also covers rating, review text and reply state. A mismatch prevents the provider write.
- P01-08. Saved holiday pause now blocks autonomous cycles and auto-approved actions. The Google review dispatch path checks it again before writing.
- P04-06. Sales qualification, handoff freshness and workflow fact references now share the governed approved-fact selection. Conflicting proposals are excluded and approved manual facts retain precedence. Earlier records whose fact references differ from the current selection can require review.
- P04-06. Matching chat pricing questions now return approved price excerpts verbatim without invoking the model. This covers exact chat pricing; the broader generated-output acceptance remains open.
- P04-06. Generated chat, review and marketing drafts now reject recognized currency amounts unsupported by approved workspace facts. This covers explicit currency expressions. Price context and other business claims still require review.
- P04-06. A pricing-focused marketing request with matched approved facts now rejects a caption that omits their recognized currency amounts. The check does not establish that every pricing term or generated claim is correct.
- P04-06. Pricing-focused captions now check that matching saved price statements and their terms appear together. Currency formatting can vary. This checks the matched statement and does not verify unrelated prose in the draft.
- P09-01. The private dashboard, CSV and digest now agree on saved calendar slots with published claims, missing posts or linked drafts without a published claim. Frozen snapshot fields retain their existing contract. Other workstreams still need plan versus outcome reconciliation.
- P09-01. The live dashboard and private CSV reconcile distinct queue admissions for the selected IST date to current retained states. The report distinguishes an unknown or missing state from known failures and successes. Frozen snapshots retain their existing metric coverage.
- P09-01. New manual and scheduled frozen reports record queue outcomes at capture in V20. Earlier revisions retain their original metric coverage.

## Consolidated Git checkpoint

5 December 2026 IST. This checkpoint includes the accumulated local implementation and its regression evidence. The original tracker remains at 69 locally validated and 24 open. Pricing and subscription remain deferred for further implementation. Production acceptance still requires the deployed Hostinger baseline and rollback artifact, a dedicated staging restore and authorized provider checks.
