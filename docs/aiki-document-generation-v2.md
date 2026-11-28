# Aiki durable document generation V2

## Baseline

GitHub `main` at `aa60ebb` submits an Aiki run from NestJS. The registered `report-generation:1.0.0` workflow executes one `generate-report` task against the original internal callback. The API owns classification, model calls, files, and persistence. The local integrity branch at `0f7ba94` adds application snapshots, section checkpoints, document history, and quota protection. The V2 branch starts from that integration so it can use those records. A pre-change V1 run completed five Model Card sections and downloaded both formats using an isolated Aiki database and a synthetic model.

[Worker entry point](../apps/worker/src/index.ts) · [V1 workflow](../apps/worker/src/report-generation.workflow.ts) · [Application generation](../apps/api/src/domains/reporting/application/report-generation/generator.service.ts) · [Document integrity roadmap](document-generation-roadmap.md)

## Verified SDK

All five installed Aiki packages resolve to `0.45.1` in `pnpm-lock.yaml` and their installed manifests. The installed `workflow/dist/index.d.ts`, `worker/dist/index.d.ts`, `server/dist/index.d.ts`, and runtime were checked alongside the official guides.

| Capability | Verified interface and behavior |
|---|---|
| Definition and versioning | `workflow({ name }).v(version, { handler, retry? })`. A single worker registers both versions in `workflows`. A run stays pinned to its original version. |
| Tasks and return values | `task({ name, handler, retry? }).start(run, input)` accepts and returns JSON. Completed task results are recorded and matched by the task name and serialized input on replay. |
| Parallel execution | Independent `start` calls can run in `Promise.all`. The PostgreSQL fixture observed overlapping handlers and a failed section retry while successful siblings retained their recorded results. |
| Retry and errors | Tasks and workflows support `never`, `fixed`, `exponential`, and `jittered` policies. The SDK persists delayed task retries and throws `TaskFailedError` after exhaustion. The installed task API has no timeout or per-error retry predicate. V2 uses HTTP deadlines and a typed result for terminal application errors. |
| Duplicate starts and status | `.with('reference.id', value).start(client, input)` reuses a run started with the same reference and input. The version provides `getHandleById` and `getHandleByReferenceId`. Handles expose `run.state.status`, `refresh`, `wait`, and `cancel`. |
| Cancellation and recovery | Cancellation changes orchestrator state. The API must fence application writes from an HTTP request already in flight. The server recovers stale worker claims and replays persisted checkpoints from PostgreSQL. |
| Persistence and determinism | The deployment uses `server({ db: database({ provider: 'pg', url }), timerPriorityQueue })` and a dedicated Aiki database. I/O and time-dependent operations live in tasks. Start inputs carry the configuration needed to keep workflow replay stable. |

[Aiki workflows](https://aiki.run/docs/core-concepts/workflows/) · [Tasks](https://aiki.run/docs/core-concepts/tasks/) · [Retries](https://aiki.run/docs/guides/retry-strategies/) · [IDs](https://aiki.run/docs/guides/reference-ids/) · [Run recovery](https://aiki.run/docs/architecture/workflow-run-claims/) · [Task checkpoints](https://aiki.run/docs/architecture/cam/) · [PostgreSQL setup](https://aiki.run/docs/getting-started/installation/)

## Milestone 1 verification

The worker and API share the job and receipt types. The worker validates submissions and has a shared internal HTTP client for authenticated requests, response validation, deadlines, safe correlation, and transient or permanent failure classification. The V1 workflow name, version, task name, input, and callback path stay compatible. The worker image builds the workspace contracts.

- Files include [the shared contract](../packages/contracts/src/report-generation/index.ts), [the internal client](../apps/worker/src/clients/internal-api.client.ts), the worker entry point and Dockerfile, and the Nest queue type.
- `pnpm verify` passed. The suite ran 212 API tests, 80 web tests, and four worker unit tests. Build and lint passed.
- `pnpm --filter worker test:postgres` exercised version registration, duplicate references, concurrent tasks, retry, and persisted outputs with the installed SDK on local PostgreSQL.
- The next milestones add the application V2 stages, terminal cleanup, and rollout controls.

## Milestone 2 independent input and section steps

The V2 graph prepares a generation, pins an input snapshot, resolves a stable reference to the snapshot's deterministic obligations, and creates the section plan from the pinned template. Separate tasks persist each section's focused context and validated result. Aiki receives IDs and a section list. The API retains facts, passages, prompts, model outputs, and manually edited text. [V2 graph](../apps/worker/src/report-generation-v2.workflow.ts) · [API stages](../apps/api/src/domains/reporting/application/report-generation/staged-report-generation.service.ts) · [Protected callbacks](../apps/api/src/domains/reporting/presentation/controllers/aiki-staged-report-generation.controller.ts)

Preparation verifies ownership and readiness and reserves quota per requested document in the transaction that starts the attempt. Context and generation require a completed plan and the matching generation, project, operation, attempt, snapshot, and section. A lease fences repeated section requests while a model call is in flight. A completed section is returned by ID before a second model call can happen. Aiki owns the retry budget for V2, with one provider request per application task attempt.

The [additive migration](../apps/api/prisma/migrations/20261128190000_aiki_generation_steps/migration.sql) records workflow version, phase, context, section state, and lease metadata. Existing operations keep V1 and previously persisted sections keep their completed status. This milestone leaves V2 out of public job routing until validation, publication, and compensation are available.

- `pnpm verify` passed with 212 API tests, 80 web tests, four worker unit tests, and lint.
- The migration applied to a populated test database. Prisma validation, 24 application PostgreSQL tests, and 13 HTTP tests passed. Tests exercised frozen inputs, idempotent quota reservation, tenant and attempt checks, callback authentication, malformed requests, and duplicate section execution.
- Two Aiki PostgreSQL tests passed. The V2 graph produced five section results with a configured concurrency of two. The foundation test also exercised a durable retry and replay of successful sibling tasks.

## Milestone 3 publication and recovery

The [publication migration](../apps/api/prisma/migrations/20261128200000_aiki_generation_publication/migration.sql) adds validation receipts and a leased render record for each generation, document type, and revision. The API reuses the existing composition and versioning logic for both workflows. Checkpoint validation verifies the frozen section structure and source references. Claims still need human review.

Assembly stores canonical content once. Rendering produces staged PDF and DOCX files and records their sizes and checksums. Finalization verifies both files, then writes the document version, makes it current, records the audit event, and commits quota in one database transaction. An expired reservation can be renewed, including across a calendar month. If a file disappears or version allocation changes, a new render revision uses the existing draft. Repeated finalization returns the saved version. A terminal failure releases active quota and preserves usable checkpoints.

- Files include the [V2 graph](../apps/worker/src/report-generation-v2.workflow.ts), [checkpoint validator](../apps/api/src/domains/reporting/application/report-generation/section-checkpoint-validation.ts), [generator](../apps/api/src/domains/reporting/application/report-generation/generator.service.ts), and [quota service](../apps/api/src/domains/subscriptions/application/monetization.service.ts).
- The two [Aiki PostgreSQL tests](../apps/worker/test/aiki.postgres.ts) passed. A worker subprocess was killed after a fixture section was saved and before its response arrived. The replacement worker continued the same Aiki run. Completed siblings were replayed, peak section concurrency was two, one section was retried after a transient error, and rendering and finalization retried independently. A separate attempt recorded a permanent failure once.
- The [application integration tests](../apps/api/test/compliance/documents.integration-spec.ts) cover concurrent duplicate requests, a PDF failure, a missing staged file, manual resume, reservation expiry, duplicate finalization, and quota release on terminal failure. All 25 PostgreSQL tests and 13 HTTP tests passed. The migration applied to the populated fixture database and Prisma validation passed. Repository build, lint, and unit tests passed.
- A provider may bill for a model request whose response was lost before the API saved it. Aiki and the application deduplicate their durable results. They cannot deduplicate an unacknowledged operation at the model provider.
