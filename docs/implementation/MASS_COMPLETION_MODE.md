# Mass Completion Mode

Active from 26 November 2026 IST. The requested batch size is 50–100 independent development tasks where the backlog supports it. The original tracker has 27 open tasks, including dependent gates and work requiring outside evidence. The milestone started with all 27. The table shows work still open after the local baseline decision. Count each original task once and count its tests as evidence. Keep historical execution and regression records intact.

## Workspace and publication

Use the persistent checkout at `/workspace/abgm1` on `implementation/agency-foundation-20261109`. Start each session by checking the branch, worktree and current tracker. Continue from local changes and commits across sessions. Hold remote pushes and CI-triggering publication until the consolidated milestone meets its local exit criteria. Use local commits as recovery checkpoints when needed.

Freeze feature expansion. Implementation should satisfy an original acceptance criterion or remove a concrete blocker to one. Stop isolated hardening batches. Where tasks share files or entry points, sequence those edits together. Move independent work forward while external evidence is pending. Report the missing dependency and the affected task IDs.

## Milestone backlog

| Workstream | Open tracker IDs | Completion dependency |
| --- | --- | --- |
| Local foundations | P01-05, P01-06, P01-08, P01-10, P02-02, P02-03, P02-07, P02-08, P03-02, P04-06 | Work from baseline decisions through reliability and architecture acceptance. Reuse canonical routes, workers and credentials. Activated OAuth adapters require their provider configuration. |
| Daily accountability and data lifecycle | P09-01, P10-01 | Finish planned-work and outcome reconciliation before closing the report task. Follow existing outbound dependencies for whole-task acceptance. Verify retention, export and key recovery within the original review scope. |
| Hosting and channel acceptance | P00-02, P05-01, P05-04, P05-05, P05-06, P10-02 | Obtain authorized hosting or representative staging evidence, Google account and business permissions, and approved Meta test identities for the applicable gates. |
| Pilot and outbound | P07-08, P08-02, P08-03, P08-04, P08-10 | Verify the isolated inquiry-to-booking pilot with authorized provider identities. Select a permitted discovery source and approve enrichment spend before live use. LinkedIn activation requires supported access. |
| Release and handover | P10-04, P10-07, P10-08 | Use the dedicated staging database and authorized provider identities for the acceptance matrix. Canary execution requires its own explicit production authorization. Final handover requires the recorded canary results. |

The tracker governs the exact dependency order. A workstream groups related delivery and does not change any acceptance criterion or dependency. Address the local foundations first and include independent accountability and data lifecycle work in the same verified milestone where feasible. Keep provider-dependent implementation and live acceptance evidence visible in the original tracker.

## Milestone exit

Run TypeScript, the production build, applicable browser and default regression suites, the disposable MariaDB matrix for persistence changes, and tracker and capability documentation checks. Record the exact commands, outcomes, unresolved acceptance criteria and exercised environment in the execution log. Review the consolidated diff, update the original tracker only for criteria supported by evidence, and push the verified group once. Production readiness requires complete original acceptance evidence, including applicable live provider checks and separately authorized rollout evidence.

[Original task tracker](TASKS.csv) · [Current status](STATUS.md) · [Execution and regression evidence](EXECUTION.md)
