# Mass Completion Mode

## Mandatory completion directive — 9 December 2026 IST

The user's five priorities govern every subsequent `continue` request:
1. Complete remaining implementation for the original 24 open tasks, not a new backlog.
2. Finish frontend, backend and database integration end to end, including actual persisted outcomes and applicable UI flows.
3. Freeze optional features and unrelated enhancements. Add only code needed for an original acceptance criterion or a demonstrated blocker.
4. Close original tasks only when their acceptance criteria and applicable dependencies are supported by real evidence. Passing a test, a patch, a commit, or a subtask alone is not original-task completion.
5. Track application coding/local acceptance separately from hosting, staging, live provider permissions, canary and release prerequisites; work on independent code while outside evidence is unavailable.

**Continue = actual application coding and original-task closure.** Complete coherent work packages, reuse existing owners and contracts, and consolidate acceptance at module boundaries. No repeated planning, installation instructions, deployment preparation, arbitrary 50–100 item quotas, isolated hardening loops, or progress claims based on commits, lines or invented percentages. A defect fix or regression test is in scope only when needed for the original acceptance. Do not repeatedly ask the user to continue for tiny slices. Use the available repository tools to perform actual work in the current turn; state any access or execution limitation truthfully. Never promise background work or claim unexecuted tests.

The original 93-row tracker, dependency graph, acceptance criteria, historical evidence, explicit scope decisions (billing/pricing deferral, zero extra provider spend, optional features default off) and safety controls remain authoritative. No status promotion without evidence. Full development completion is not production readiness, and no live provider action, credential activation, main-branch merge or production rollout is authorized by this document. Record code-complete separately when its application criteria are implemented and locally accepted but external evidence or dependencies remain.

See [remaining implementation closure plan](REMAINING_IMPLEMENTATION.md) for all 24 exact IDs, original acceptance text, workstreams and external prerequisites.

This directive supersedes the historical 50–100 task target and fixed checkout assumption below. Use the actual available source checkout or authorized GitHub acceptance branch; do not claim a missing checkout. Consolidate milestone acceptance rather than count micro-batches.


Active from 26 November 2026 IST. The requested batch size is 50–100 independent development tasks where the backlog supports it. The milestone started with 27 open tasks. The original tracker now has 69 locally validated tasks and 24 open, including dependent gates and work requiring outside evidence. The table shows the remaining original tasks. Count each original task once and count its tests as evidence. Keep historical execution and regression records intact.

## Workspace and publication

Use the persistent checkout at `/workspace/abgm1` on `implementation/agency-foundation-20261109`. Start each session by checking the branch, worktree and current tracker. Continue from local changes and commits across sessions. Hold remote pushes and CI-triggering publication until the consolidated milestone meets its local exit criteria. Use local commits as recovery checkpoints when needed.

Freeze feature expansion. Implementation should satisfy an original acceptance criterion or remove a concrete blocker to one. Stop isolated hardening batches. Where tasks share files or entry points, sequence those edits together. Move independent work forward while external evidence is pending. Report the missing dependency and the affected task IDs.

## Milestone backlog

| Workstream | Open tracker IDs | Completion dependency |
| --- | --- | --- |
| Local foundations | P01-06, P01-08, P01-10, P02-02, P02-03, P02-07, P02-08, P03-02, P04-06 | Work from baseline decisions through reliability and architecture acceptance. Reuse canonical routes, workers and credentials. Activated OAuth adapters require their provider configuration. |
| Daily accountability and data lifecycle | P09-01 | Finish planned-work and outcome reconciliation before closing the report task. Follow existing outbound dependencies for whole-task acceptance. Follow the completed local data lifecycle review for handling report copies. |
| Hosting and channel acceptance | P00-02, P05-01, P05-04, P05-05, P05-06, P10-02 | Obtain authorized hosting or representative staging evidence, Google account and business permissions, and approved Meta test identities for the applicable gates. |
| Pilot and outbound | P07-08, P08-02, P08-03, P08-04, P08-10 | Verify the isolated inquiry-to-booking pilot with authorized provider identities. Use the [free and open-source lead generation and conversion handoff](LEAD_GENERATION_AND_CONVERSION.md) and enforce zero additional provider spend before live use. LinkedIn activation requires supported access. |
| Release and handover | P10-04, P10-07, P10-08 | Use the dedicated staging database and authorized provider identities for the acceptance matrix. Canary execution requires its own explicit production authorization. Final handover requires the recorded canary results. |

The tracker governs the exact dependency order. A workstream groups related delivery and does not change any acceptance criterion or dependency. Address the local foundations first and include independent accountability and data lifecycle work in the same verified milestone where feasible. Keep provider-dependent implementation and live acceptance evidence visible in the original tracker.

## Milestone exit

Run TypeScript, the production build, applicable browser and default regression suites, the disposable MariaDB matrix for persistence changes, and tracker and capability documentation checks. Record the exact commands, outcomes, unresolved acceptance criteria and exercised environment in the execution log. Review the consolidated diff, update the original tracker only for criteria supported by evidence, and push the verified group once. Production readiness requires complete original acceptance evidence, including applicable live provider checks and separately authorized rollout evidence.

[Original task tracker](TASKS.csv) · [Current status](STATUS.md) · [Execution and regression evidence](EXECUTION.md)

### Local rollback rehearsal

The compiled `cc89ced` candidate, a fresh build of the previously pushed `f156d0a` checkpoint, and the restored candidate each passed HTTP liveness, database readiness on schema 065, and compiled client serving against the same disposable MariaDB database. The migration ledger hash matched after each switch. The historical build reused the candidate's runtime dependencies after confirming identical lockfiles. The Hostinger baseline and its restore and provider acceptance remain open under P10-04.

[Open milestone acceptance checklist](MILESTONE_ACCEPTANCE.md)

## Five-task implementation batch

The current batch targets P01-06, P01-08, P01-10, P02-02 and P04-06. P01-10 supplies the reliability evidence required before P02-02 can close. Use the original acceptance checklist to record completed criteria. A shared code change or a passing regression does not change a task's tracker status on its own.

## Ten-task implementation batch

The batch covers the ten tasks in the local development and acceptance section of the [open checklist](MILESTONE_ACCEPTANCE.md). P01-06 and P01-08 supply evidence for P01-10. Follow the checklist for the downstream architecture and role gates. P04-06 can advance independently, and P09-01 can advance locally while its outbound dependency remains open.

## Core priorities

Pricing and subscription work are deferred at the user's direction. Prioritize agency workspaces, lead-to-booking operations, publishing and delivery, and daily client accountability. Continue to record the original acceptance criteria and external dependencies for each active task.


The original tracker still contains 93 tasks, with 69 locally validated and 24 open. Subscription billing has no standalone row in the original tracker. Client pricing is one acceptance criterion inside P04-06, which also covers core shared knowledge for review, content, chat and sales. Deferring pricing removes that criterion from current implementation scope and leaves the original task and its completion history visible. P04-06 remains open for its core work and its original acceptance evidence.
