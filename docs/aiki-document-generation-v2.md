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

## V2 execution

```mermaid
sequenceDiagram
    participant Browser
    participant API as NestJS
    participant Aiki as Aiki worker
    participant State as Application PostgreSQL
    participant Model as Model provider
    participant Files as Persistent storage
    Browser->>API: Request generation with an operation ID
    API->>State: Create scoped operation and pin V1 or V2
    API->>Aiki: Start run using generation ID and attempt
    Aiki-->>API: Return run ID
    API-->>Browser: Return accepted receipt
    Aiki->>API: Prepare, snapshot, resolve obligations, and plan
    API->>State: Reserve quota and pin sources
    loop Bounded batches of independent sections
        Aiki->>API: Retrieve context and generate each section
        API->>Model: Request a section when needed
        API->>State: Save the section before replying
        API-->>Aiki: Return a section result ID
    end
    Aiki->>API: Validate, assemble, and render
    API->>State: Store findings, canonical draft, and render receipt
    API->>Files: Write staged PDF and DOCX
    Aiki->>API: Finalize each document
    API->>State: Publish immutable version and commit quota
    Browser->>API: Poll generation status
    API-->>Browser: Return phase, counts, and completion
```

All V2 callback paths start with `POST /api/internal/aiki/report-generation/v2/`. Each body contains `generationId`, `projectId`, `operationId`, and `attempt`. NestJS resolves the stored actor and company, checks scope, and validates dependencies. The worker sends `Authorization: Bearer <AIKI_SERVICE_TOKEN>` and `X-Generation-Id`. Aiki records references and status. Inputs, evidence passages, prompts, claim text, and file paths remain in the application.

| Callback | Additional input | Output |
|---|---|---|
| `prepare` | Stored request supplies selected documents and actor | `generationId` |
| `snapshot` | Prepared operation | `snapshotId` |
| `obligations` | `snapshotId` | `obligationSetId` |
| `plan` | `snapshotId`, `obligationSetId` | Document types and ordered section IDs |
| `section-context` | `snapshotId`, `documentType`, `sectionId` | `contextId` |
| `generate-section` | Same scope as context, plus `contextId` | `sectionResultId` |
| `validate` | `snapshotId` | `validationId` |
| `assemble` | `snapshotId`, `validationId`, `documentType` | `contentId` |
| `render` | `contentId`, `documentType`, `revision` | `renderId` |
| `finalize` | Render input plus `renderId` | Completed document ID and version, or a stale render status |
| `fail` | A safe failure code | `recorded` acknowledgment |

### Retries, cancellation, and recovery

| Operation | Retry behavior |
|---|---|
| Prepare, snapshot, obligations, plan, context, and validation | Up to three attempts on transient failures. Invalid scope, readiness, quota, and invalid checkpoints stop the run. |
| Generate section | Exponential retries, three attempts by default and at most three. Each attempt can make one provider request. Invalid model output can retry within this budget. Saved sections satisfy duplicate requests immediately. |
| Assemble | Up to two attempts using the saved sections. |
| Render and finalize | Up to three attempts per task. A stale file set or version allocation can trigger a new render revision up to four revisions. The same canonical draft supplies every revision. |
| Record failure | Up to five attempts. The application also reconciles terminal worker state on later progress reads and releases outstanding quota. |

Native retry delays start at one second and cap at eight seconds. Internal HTTP requests have a deadline. Provider rate limits can add a wait of up to 30 seconds. A longer provider delay surfaces an actionable failure. Section and render leases are 75 and 120 seconds respectively. When an old attempt still holds a lease, the worker honors its retry delay up to the configured HTTP timeout. A lease token and application attempt fence late results. An interrupted worker can reuse the persisted artifact even when it never received the response.

The private worker routes `/jobs/report-generation`, `/jobs/report-generation/status`, and `/jobs/report-generation/cancel` require the service token. The V2 start, status, and cancellation use the same scoped generation reference. Duplicate starts keep their original policy even if the environment changes. Cancelling locally fences writes and releases quota before requesting worker cancellation. A failed dispatch acknowledgement leaves a provisional operation receipt. After 30 seconds, an authorized progress read can recover the accepted run ID or resubmit the same reference if the worker confirms it never saved it. Accepted workflows run independently of the browser.

### Progress and configuration

The owner can read `GET /api/projects/:projectId/generate/runs` with the active company context. It returns the operation ID, Aiki run ID when acknowledged, version, stage, per-section states, completed documents, and progress. The frontend polls while a run is active and uses the same server record after a refresh. Progress remains below 100 until the final document version is committed.

| Setting | Service | Default or requirement |
|---|---|---|
| `AIKI_REPORT_GENERATION_VERSION` | API | `1.0.0`. Set `2.0.0` to opt in for new operations. |
| `AIKI_WORKER_URL` | API | Private worker URL when generation is enabled. |
| `API_INTERNAL_URL` | Worker | Private NestJS HTTP or HTTPS origin. |
| `AIKI_DATABASE_URL` | Worker | Dedicated PostgreSQL database for Aiki workflow and task state. |
| `AIKI_SERVICE_TOKEN` | Both | Matching runtime secret. Generate 32 random bytes and keep the resulting value in secret settings. |
| `AIKI_HOST`, `AIKI_PORT` | Worker | `0.0.0.0` and `9850`. Bind loopback in local development and use a private container network in deployment. |
| `AIKI_SECTION_CONCURRENCY` | Worker | 3 per workflow, configurable from 1 to 8. |
| `AIKI_SECTION_TASK_ATTEMPTS` | Worker | 3, configurable from 1 to 3. |
| `AIKI_INTERNAL_HTTP_TIMEOUT_MS` | Worker | 120000, configurable from 65000 to 180000. |

### Migrate and roll back

1. Back up application PostgreSQL, the Aiki database, and the application's file volume. Apply application migrations with `pnpm --filter api exec prisma migrate deploy`. Run `DATABASE_PROVIDER=pg DATABASE_URL="$AIKI_DATABASE_URL" pnpm --filter worker aiki:migrate` for Aiki's own schema.
2. Deploy the worker with both versions registered and keep its HTTP port private. Deploy the API and frontend with the default V1 routing. Check private worker liveness at `/health` and complete a V1 generation against the deployed API and storage.
3. Opt in by setting `AIKI_REPORT_GENERATION_VERSION=2.0.0` on the API. Verify generation progress, downloads, and quota on a test system before using V2 for normal work.
4. To stop routing new runs to V2, set `AIKI_REPORT_GENERATION_VERSION=1.0.0`. Keep both versions and the new schema in place while existing V2 operations finish or remain eligible for manual resume. Leave the original migrations applied.

See [the deployment guide](operations/deployment.md) for the current service topology.

## Milestone 4 rollout verification

- The [worker entry point](../apps/worker/src/index.ts), [private job routes](../apps/worker/src/report-generation-jobs.ts), [API run service](../apps/api/src/domains/reporting/application/report-generation/document-generation-runs.service.ts), and [progress UI](../apps/web/src/domains/ai-systems/components/DocumentGenerationProgress.tsx) connect versioned job dispatch, cancellation, reconciliation, and server-backed progress. The [additive migration](../apps/api/prisma/migrations/20261128210000_aiki_generation_rollout/migration.sql) records worker reconciliation timestamps.
- `pnpm verify` passed build, lint, 215 API tests, 81 web tests, and six worker unit tests. Prisma migration status and validation passed on a populated fixture database. All 27 application PostgreSQL tests, 13 NestJS HTTP tests, three Aiki PostgreSQL tests, and 12 Chromium tests passed.
- Local V1 and V2 runs both completed five Model Card sections and produced downloadable PDF and DOCX files. The worker Docker image built and ran V2 against the local NestJS API and PostgreSQL. A one-section edit published a new version with zero provider calls and preserved the prior version. Chrome submitted a new V2 run, showed progress after reload, and downloaded the finished PDF.
- The model responses and evidence for these checks were synthetic. Production deployment and live-provider behavior remain unverified. New operations still default to V1.
- The Prisma drift comparison reported existing index and foreign-key differences in `AiSystemObligation`, `AuditEvent`, `ComplianceAction`, and `Finding`. A fresh database migrated from the pre-V2 commit produced the same differences. The comparison reported no drift in the V2 tables.
