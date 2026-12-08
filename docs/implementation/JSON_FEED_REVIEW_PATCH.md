# JSON Feed discovery — partial implementation review

Baseline: `64998ce169d85a9dd1fa7ac543497425989568d7`, branch `implementation/agency-foundation-20261109`. Original tracker: 69 validated, 10 in progress, 13 planned, 1 blocked. Remote comparison identical. This is a patch, not a new remote commit or whole-milestone acceptance.

## Scope

P08-02: bounded single-page adapter and normalized company declarations. P02-07: shared transport reuse and connection pinning improvement only; no OAuth changes or task promotion. No new dependencies, tables, queue, routes or sends. Atom and GLEIF deferred. Fixture data only.

## Verification

The pre-change blobs of `server/websiteImportFetch.ts` and `server/websiteImportPolicy.ts` matched GitHub IDs `e797f7b65aae61414783c3b10b7e02b3e3b350fc` and `9009e5e3f619033e67405c5edee3c1bbe3a5c501`. In a temporary partial checkout, strict TypeScript 5.8.3 compilation (ES2022/CommonJS, global Node types, only these two files and the new module and regression) and Node 22.16.0 execution of the emitted fixture passed. The first compile failed on an overly narrow fixture header type and was corrected. Mocked HTTP only, not real DNS or provider egress. Full checkout, installed project dependencies and MariaDB were unavailable. Do not equate this with repository-level local validation.

Codex: before applying, verify branch/HEAD and worktree; preserve all newer work. Run `git apply --check` on the supplied patch, then `git apply` only if clean. Inspect `git diff`; do not use `--index` or force apply. Run `node --import tsx test/jsonFeedDiscovery.test.ts`, `node --import tsx test/websiteImportPolicy.test.ts`, `npm run lint`, `npm run build`, `npm test`, `npm run docs:status`, `npm run docs:check`, `npm run docs:capabilities:check`, and applicable SQL/browser tests. Recompute generated docs if necessary and review the diff. The new fixture is registered in the default suite. Do not publish before consolidated exit criteria.

## Remaining acceptance

- P08-02: actual approved source grant and durable ownership/version/revocation, scheduler, global and tenant rate/capacity bounds, cursor, transactional history and CRM projections; preserve first observation and expiry on replay. The `429` delay is evidence only; the queue must enforce it. Reject unsupported page/credential contracts until supported. No authorization is derived from input JSON. Do not trust a feed's declared company identity as a verified company match.
- P08-03: separate company match, mailbox proof and consent, verification expiry and suppression; no eligibility granted by this adapter.
- P08-04: existing Sales workflow and dispatch integration, all stop rules and uncertain-send reconciliation; tenant and shared provider-account quotas. Do not enable Resend until free-only account status and caps are independently verified. No paid fallback.
- P09-01: reconcile persisted outcomes and reasons in the fixed IST report and immutable snapshot; no invented counters.
- P07-08/P08-10: authorized staging/pilot evidence remains pending; other independent core tasks were not modified in this patch.

The actual checkout must be supplied/mounted to continue integrated implementation; the GitHub connector provides selected file reads, not the local checkout. Do not push this partial patch directly to the implementation branch. No production deployment or outreach authorized by this work.
