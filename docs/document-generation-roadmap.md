# Document generation roadmap

## Baseline audit

Inspected `main` at [`aa60ebb`](https://github.com/toluelemson/complianx/tree/aa60ebb76cef6d3d83b42e8e084477fb4d4b85e3).

| Finding | Baseline source |
| --- | --- |
| Preview and download share the same PDF endpoint. It regenerates known document types, updates the existing row, removes the previous file, and bypasses generation quota. | [Download and regeneration](https://github.com/toluelemson/complianx/blob/aa60ebb76cef6d3d83b42e8e084477fb4d4b85e3/apps/api/src/domains/evidence/application/documents/documents.service.ts#L158), [preview and download hook](../apps/web/src/domains/ai-systems/hooks/useProjectDocuments.ts) |
| Generation already reserves quota and allocates a version in a transaction. Version allocation lacks a project lock and a uniqueness constraint. Approval accepts historical rows. | [Generator](../apps/api/src/domains/reporting/application/report-generation/generator.service.ts), [approval](../apps/api/src/domains/evidence/application/documents/documents.service.ts), [Prisma](../apps/api/prisma/schema.prisma) |
| The technical report asks the LLM to determine risk level, casts parsed JSON to TypeScript types, and sets page and bullet targets. | [Baseline LLM generator](https://github.com/toluelemson/complianx/blob/aa60ebb76cef6d3d83b42e8e084477fb4d4b85e3/apps/api/src/platform/ai/llm.service.ts#L495) |
| Deterministic classification already persists the category, rules, review state and applicable obligations. Generation reads obligations for generic readiness and merges sections and evidence metadata without the classification result. | [Classifier](../apps/api/src/domains/regulatory-frameworks/application/classification/eu-ai-act-classification.service.ts), [assessment persistence](../apps/api/src/domains/assessments/application/classification/assessments.service.ts), [merged inputs](../apps/api/src/domains/reporting/application/report-generation/merge-sections.ts) |
| Evidence attachments have version, checksum, citation key and review state. Obligation linkage exists. Generation uses metadata, and no generation-time extraction or passage-level retrieval is wired in. | [Evidence linkage](../apps/api/src/domains/evidence/application/obligation-evidence/obligation-evidence.service.ts), [evidence appendix](../apps/api/src/domains/reporting/application/report-generation/generator.service.ts) |
| User templates describe editable sections. Regulatory document structure lives in prompts, and readiness is generic. | [Templates](../apps/api/src/domains/regulatory-frameworks/application/templates.service.ts), [readiness](../apps/api/src/domains/reporting/application/readiness/readiness.service.ts) |
| Markdown is the renderer input. The table of contents interpolates heading text. PDF rendering gives Chromium access to subresource requests. | [Composition](../apps/api/src/domains/reporting/application/report-generation/report-composition.service.ts), [renderer](../apps/api/src/domains/reporting/infrastructure/rendering/markdown-report-renderer.service.ts), [HTML template](../apps/api/src/domains/reporting/infrastructure/rendering/templates.ts), [PDF service](../apps/api/src/platform/pdf/pdf.service.ts) |
| Document lists, preview, approval and audit exports already exist. Generation acknowledges queueing and refreshes the list on timers. | [Library](../apps/web/src/domains/ai-systems/pages/DocumentsPage.tsx), [preview](../apps/web/src/domains/evidence/components/DocumentPreviewModal.tsx), [workspace hook](../apps/web/src/domains/ai-systems/hooks/useProjectDocuments.ts), [audit export](../apps/api/src/domains/reporting/application/readiness-report/readiness-report.service.ts) |

## Generation architecture

The authenticated web client calls `POST /api/projects/:projectId/generate`. The API checks ownership and readiness and sends an operation to the private Aiki worker. Aiki persists the run in PostgreSQL and calls the authenticated internal API endpoint. The API composes the input, reserves quota, renders and stores the PDF, and persists the document version. The library fetches the saved version from the API.

[Generation controller](../apps/api/src/domains/reporting/presentation/controllers/generator.controller.ts) · [Queue](../apps/api/src/domains/reporting/application/report-generation/report-generation-queue.service.ts) · [Worker task](../apps/worker/src/report-generation.workflow.ts) · [Callback](../apps/api/src/domains/reporting/presentation/controllers/aiki-report-generation.controller.ts)

### Milestone 1 implementation

1. The download and preview endpoint streams the file referenced by the requested document ID. A missing file returns HTTP 404. The documents ZIP also requires each referenced PDF to exist.
2. `POST /api/projects/:projectId/generate/:documentId/regenerate` takes an optional operation ID. It verifies ownership and that the source version belongs to the project. The usual generation route, quota, and Aiki worker create a new draft using the current project inputs. Both submission routes return HTTP 202 with the run and operation IDs.
3. Generation captures a project read snapshot, then commits the new draft and its quota increment under a project lock. A unique operation key handles replays. A unique version index and a partial index enforce distinct version numbers and one current version per project and type. Replaced versions remain in storage.
4. Each new version references a content-addressed source snapshot and carries the PDF and Markdown checksums, template version, model, prompt version, and regeneration lineage. Database triggers protect version content and source snapshots. Audit events record generation, supersession, and review decisions.
5. Only the current version can enter review or receive approval. Approval verifies the PDF checksum when available. Reviewers can reject a version under review and owners can archive a superseded version. Archived versions remain available for authorized downloads.
6. The latest assessment and its deterministic classification supply the category, rationale, legal references, operator roles, applicable obligations, and review state. The report calls out missing or stale results. The public demo directs readers to complete an assessment for a classification.
7. The model returns structured draft sections. Runtime validation checks types, allowed fields, limits, and references against the selected project. Each invalid section gets one correction attempt. The classification section uses the saved rationale directly. Generated claims carry an unverified label pending human review, with evidence metadata attached as leads for review.

The source snapshot captures the inputs actually used by the generator. It contains customer data and requires tenant-scoped access. The document list exposes the snapshot identifier and checksums. The evidence content and semantic support required for claim review are tracked in Milestone 2.

[Stored versions and review](../apps/api/src/domains/evidence/application/documents/documents.service.ts) · [Generation transaction](../apps/api/src/domains/reporting/application/report-generation/generator.service.ts) · [Regulatory context](../apps/api/src/domains/reporting/application/report-generation/document-regulatory-context.ts) · [Output validation](../apps/api/src/platform/ai/document-output.ts)

## Requirements and verification

| Milestone | Requirement | Status |
| --- | --- | --- |
| 1 | P0.1 Read-only downloads and explicit regeneration | VERIFIED |
| 1 | P0.2 Immutable versions and audit history | VERIFIED |
| 1 | P0.3 Authoritative classification and obligations | VERIFIED |
| 1 | P0.4 Runtime validation and bounded retries | VERIFIED |
| 1 | P0.5 Evidence-aware language and removal of arbitrary length targets | VERIFIED |
| 2 | P0.6 Bounded evidence extraction | VERIFIED |
| 2 | P0.7 Section-specific evidence retrieval | VERIFIED |
| 2 | P0.8 Claim-level support and review | VERIFIED |
| 2 | P0.9 Research-backed traceability | VERIFIED |
| 3 | P1.1 Versioned Annex IV templates | VERIFIED |
| 3 | P1.2 Document-specific readiness | VERIFIED |
| 3 | P1.3 Canonical structured sections | VERIFIED |
| 4 | P1.4 Durable generation pipeline | VERIFIED |
| 4 | P1.5 Section retries, progress, cancellation and usage | VERIFIED |
| 4 | P1.6 Selective regeneration and comparison | VERIFIED |
| 4 | P1.7 Document framework metadata and type validation | VERIFIED |
| 4 | P1.8 HTML and PDF rendering security | VERIFIED |
| 5 | P2.1 PDF layout and metadata | VERIFIED |
| 5 | P2.2 DOCX renderer | VERIFIED |
| 5 | P2.3 Version-specific audit exports | VERIFIED |
| 5 | P2.4 Document workspace | VERIFIED |
| 5 | P2.5 Evidence citation inspection | VERIFIED |

## Regulatory and evidence model

Article 11 ties the applicable technical documentation requirements for high-risk AI systems to Annex IV. Template work must map individual sub-requirements and their applicability to the regulatory pack, including provisions for simplified documentation where applicable. Human reviewers determine how the record can be relied on. [Regulation (EU) 2024/1689, consolidated text](https://eur-lex.europa.eu/eli/reg/2024/1689) · [European Commission Annex IV](https://ai-act-service-desk.ec.europa.eu/en/ai-act/annex-4)

Map the research traceability model onto `Project`, `SystemAsset`, `RequirementAsset`, `AiSystemObligation`, the obligation catalogue, `DocumentationItem`, `ObligationEvidence`, `SectionArtifact`, and `AssessmentRequirementRow`. The conceptual model informs those relationships. The regulatory pack and review workflow govern applicable requirements and review decisions. [Published paper](https://link.springer.com/chapter/10.1007/978-3-032-38498-0_10) · [Research repository](https://github.com/euaiact-model/trustworthiness-model)

## Migration and rollback

1. Take a matched backup of PostgreSQL and document storage. Validate the release on a restored copy and capture sample file checksums.
2. Pause document generation and download traffic while applying `pnpm --filter api exec prisma migrate deploy` and switching the API to the release. Deploy the matching web and Aiki worker builds. Give previously queued jobs time to finish before replacing the worker.
3. The migration keeps stored file references and disambiguates duplicate legacy version numbers within each project and type. The newest current record is selected when old data contains several current records. New generations populate the added provenance fields. Legacy content without a recorded checksum or snapshot retains unknown provenance.
4. Verify a current PDF, a historical PDF, an explicit regeneration, and the resulting draft in the document library. Confirm that repeated reads return the same checksums and that approval and generation events identify the exact version.
5. Roll back the API to a build with the read-only PDF handler. Keep the additive migration and immutability triggers applied. If an earlier API must be restored, suspend document download, preview, and generation during that rollback. Restore the matching database and storage backup together when data restoration is required.

[Migration](../apps/api/prisma/migrations/20261128140000_immutable_document_versions/migration.sql) · [Populated migration test](../apps/api/test/compliance/migrate-populated.sh)

## Milestone 1 verification

- `pnpm verify` passed with 193 API tests and 79 web tests. Lint reported 397 API warnings and 56 web warnings, with zero errors.
- The explicit API and web TypeScript checks and Prisma validation passed. The populated migration fixture retained both document filenames and assigned distinct versions.
- All 18 PostgreSQL integration tests passed. The document tests passed three additional runs covering document and quota concurrency. They verified identical approved PDF checksums after source edits and regeneration, tenant isolation, and missing-file errors.
- All 12 HTTP end-to-end tests passed using a 30-second per-test limit. The regeneration test verified project scoping and unchanged stored PDF bytes across repeat downloads. All 11 Chromium runs passed, including fixture login.
- Language-model responses and PDF bytes in the new generation tests were local fixtures. Live-provider execution remains a release check. Evidence passage extraction and semantic claim support belong to Milestone 2.

[Unit tests](../apps/api/src/platform/ai/llm.service.spec.ts) · [PostgreSQL integration tests](../apps/api/test/compliance/documents.integration-spec.ts) · [HTTP tests](../apps/api/test/app.e2e-spec.ts) · [Web regeneration test](../apps/web/src/domains/ai-systems/pages/ProjectPage.test.tsx)

## Milestone 2 evidence grounding

The queued generation job reads stored artifacts that passed upload validation and have current human approval. The extractor checks bytes against the stored checksum, caches passages per artifact version and parser version, and records extraction status and time. PDF uses page references, DOCX uses body paragraph positions, JSON uses JSON Pointers, and text, Markdown and CSV use source line numbers.

Each generation processes up to six eligible sources, with preference for artifacts linked to applicable obligations. Each input is limited to 8 MiB, each extracted file to 48 passages, and each external parser to six seconds and 384 KiB of output. PDF reads up to 40 pages. Extraction records partial, empty, unsupported, and failed sources so the draft can expose gaps. The release image includes Poppler and unzip.

Section retrieval ranks eligible passages by section and requirement relevance. Model citations must resolve to the supplied artifact ID, version, checksum-backed citation key, and passage ID. The generation snapshot preserves traceability through the existing system assets, requirement catalogue, obligations, documentation items, evidence links, and assessment rows.

The claim review endpoint records reviewer decisions alongside the immutable draft. A material claim needs a reviewer decision before document approval. Support decisions require a current approved source. Approval rechecks claims whose sources may have expired. The reviewer makes the semantic support decision.

- `GET /api/documents/:id/traceability` returns saved sections, cited passages, requirement links, and review decisions after project authorization.
- `PATCH /api/documents/:id/claims/:claimId/review` records a decision and rationale under the assigned reviewer, approver, or company administrator role.

Apply the additive [evidence migration](../apps/api/prisma/migrations/20261128150000_document_evidence_grounding/migration.sql) alongside the updated API image. Use the Milestone 1 rollback procedure and retain the grounding tables to preserve saved drafts and review decisions.

Verification passed with 202 API tests, 79 web tests and 19 PostgreSQL integration tests. The parser tests covered every format, including actual DOCX decompression and PDF page mapping. A disposable Alpine container verified the Poppler command against a synthetic PDF. PostgreSQL checks covered passage scoping, cross-company access, claim approval gates, and re-review after evidence expiry. Prisma validation and both explicit type checks passed. Lint completed with warnings.

## Milestone 3 regulatory templates and structured drafts

The Article 11 template identifies every Annex IV category and the subclauses within it. The template revision is pinned independently of the assessment's regulatory pack version. The plan records the classification and operator role that informed applicability. Where a system fact is conditional, the checklist records the condition and exposes any missing decision. Article 11 checks also capture the basis and Commission form reference for a recorded simplified route and any combined Section A product documentation. [Article 11](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-11) · [Annex IV](https://ai-act-service-desk.ec.europa.eu/en/ai-act/annex-4) · [Definitions](../apps/api/src/domains/reporting/application/report-generation/document-templates.ts)

The generation readiness response returns a checklist for each supported document type. The workspace displays the selected checklists and their evidence coverage. The API evaluates the requested types at queue time and again at execution. Drafts remain available when basic facts exist and detailed checks require review. Sections can report gaps deterministically. Recorded exclusions have an explicit status.

Generation captures the source snapshot with the full template definition and applicable checklist. Structured sections are persisted in an immutable staging record before PDF rendering. The record captures each stable section identifier, claims, references, missing information, generation and review states, model, prompt, timestamp, and source snapshot. A render retry on the same operation uses the saved draft even after project edits. The completed PDF version links to the same snapshot and structured content.

Apply the additive [draft migration](../apps/api/prisma/migrations/20261128160000_document_template_drafts/migration.sql) with the updated API. Retain staged drafts when rolling back and preserve the source snapshots and immutable document records.

Verification passed with 205 API tests, 79 web tests, 20 PostgreSQL integration tests, and 12 HTTP tests. The new tests cover the nine Annex IV categories and conditional subclauses, scope that still needs review, type-specific readiness, and reuse of a saved draft after a rendering error and project edit. Prisma validation, both TypeScript checks, and the build passed. Lint completed with warnings.

## Milestone 4 generation runs and secure rendering

The API authorizes the owner and validates the requested types before recording an idempotent project operation. The Aiki worker receives the durable run ID and attempt number. The callback matches that attempt and uses the stored request. Older accepted worker requests remain compatible. The worker reserves quota per document before preparing the immutable inputs and returns unused reservations on failure or cancellation.

Each run pins the input snapshot and saves validated sections as they finish. Batches run up to three sections. A provider call has a 60-second timeout and one bounded retry for transient or invalid output. A failed attempt keeps successful sections, usage receipts and any published versions. Resume uses the original inputs, skips completed sections and stages, and charges the document quota once per published version. Token counts reflect provider responses. Configure the optional USD input and output rates per million tokens to record estimated costs where the provider reports usage.

The project workspace fetches persisted progress on load and polls while runs are active. An owner can cancel or resume a stopped run. Cancellation blocks further writes and publication and releases unused quota. Provider requests already in flight can finish. A six-minute lease lets the next status or retry request recover a stopped worker. Publishing is serialized with cancellation through the project lock.

- `GET /api/projects/:projectId/generate/runs` lists the owner's recent operation statuses and counts.
- `POST /api/projects/:projectId/generate/runs/:id/retry` and `/cancel` transition a scoped run.
- `POST /api/projects/:projectId/generate/:documentId/regenerate` accepts a canonical `sectionId` for current-template documents. It creates a draft revision and carries over untouched section provenance.
- `GET /api/documents/:id/compare/:baseId` compares versions of the same project and type by substantive section changes, evidence, requirement links, recorded classification, and source fields.

Document definitions own framework metadata. The Annex IV template resolves the recorded assessment pack. The NIST template pins AI RMF 1.0. Model cards and independent risk assessments carry their own framework keys. [NIST AI RMF](https://www.nist.gov/itl/ai-risk-management-framework)

The Markdown renderer escapes headings and titles, uses unique fragment links, restricts external links to absolute HTTPS, and renders images as text. Public HTML previews run in a sandboxed frame. Chromium disables scripts, goes offline, and aborts page resource requests. Rendering has bounded input size and time. [Rendering tests](../apps/api/src/domains/reporting/infrastructure/rendering/templates.spec.ts) · [PDF isolation tests](../apps/api/src/platform/pdf/pdf.service.spec.ts)

Apply the additive [run migration](../apps/api/prisma/migrations/20261128170000_document_generation_runs/migration.sql) before rolling out the matched API and worker. Drain or record the state of active jobs before switching versions. Keep run rows, snapshots and reservations during rollback. A run left waiting after a rollback can be resumed once its tracked callback is available again.

Verification passed with 211 API tests, 80 web tests, 22 PostgreSQL integration tests, and 12 HTTP tests. Recovery tests resume the original snapshot after a project edit, save only one charged version per operation, preserve unaffected sections on regeneration, and block publication on cancellation. The populated migration, Prisma validation, API and web type checks, build and lint passed.

## Milestone 5 document workspace and exports

PDF and DOCX render the same saved Markdown assembled from structured sections, requirement links, evidence, review gaps, and version history. The cover takes the system, organization, responsible owner, framework, template revision, date, and version from server records. Both formats have numbered sections and pages. Print tables repeat headers across pages, and the PDF table of contents uses fragment links. The cover records approval status at generation. Later decisions appear alongside the saved files in the workspace and in the audit package.

The renderer writes each format under an exclusive storage key and records its checksum and size in `DocumentFile`. Publication selects a candidate version, renders outside the database transaction, and verifies the version under the project lock before committing both files and the quota. A concurrent publish can force a rerender from the saved draft. Quota charges once for the published version. The download endpoint reads exact stored bytes and verifies known checksums. Existing PDF-only versions continue to use their saved PDF. [Download and archive service](../apps/api/src/domains/evidence/application/documents/documents.service.ts) · [Format renderer](../apps/api/src/domains/reporting/application/report-generation/document-formats.service.ts)

The document library and project workspace open the existing preview with section navigation, gaps, evidence coverage, review actions, current status, version comparison, and file downloads. Citation details show the exact saved passage, location, file version, review status, source information, and linked requirements. Assigned reviewers and approvers can save a support decision and request corrections. The original review and approval gates still apply.

Owners can queue a selective regeneration or save a manual section edit from the current version. A manual edit creates a draft version without invoking the model and keeps the untouched sections with their original provenance. Replacement text is recorded as an unverified customer assertion. Edited versions use the normal document quota. A later approval requires a fresh review of the new version. The generation endpoint stores the edit in the project database. The Aiki payload carries the run identifier and attempt.

- `GET /api/documents/:id/download?format=docx` downloads the saved editable file. Omitting the format serves PDF.
- `POST /api/projects/:projectId/generate/:documentId/regenerate` accepts `sectionId` and optional `replacementText`. An edit requires the current version and checks that it remains current at publication.
- Audit manifest `neuraldocx-package-1.4.0` records format-specific hashes, source snapshot identifiers and hashes, regulatory traceability, assessment and classification records, exact-version approvals and claim decisions, and the evidence inventory. Relevant approved evidence is stored alongside the documents. The manifest identifies evidence withheld by review status. Export stops if an expected file, cited version, or checksum is missing or inconsistent. Previously saved packages retain their bytes and verification path. [Audit export](../apps/api/src/domains/reporting/application/readiness-report/readiness-report.service.ts)

### Rollout and rollback

Apply [the additive export migration](../apps/api/prisma/migrations/20261128180000_document_export_formats/migration.sql) and deploy matching API, web, and Aiki builds after draining active generation. Keep matched backups of the database and configured storage, including stored Word files and source snapshots. Confirm current and historic downloads before reopening traffic.

Drain pending section edits before rolling back to the Milestone 4 API. Keep the export migration, document files, source snapshots and approval history. The prior API continues to serve stored PDFs. Restore a matched database and storage backup together if a data restore is required.

### Verification and release checks

- The monorepo build, 212 API tests, 80 web tests, type checks, and lint passed. Lint reported 389 API warnings and 56 web warnings with zero errors.
- Prisma validated the schema. The migration applied to a populated database and all migrations applied to a fresh test database. All 23 PostgreSQL integration tests, 12 HTTP tests, and 12 Chromium checks passed.
- Synthetic fixtures exercised high-risk recruitment, incomplete evidence and classification, conflicting evidence, and edits after approval. The tests checked historical PDF and DOCX bytes, section checkpoints, approval transitions, and package integrity.
- A local Aiki worker completed generation through the Nest API using a synthetic model provider and approved text evidence. The resulting PDF and DOCX preserved the cited passage and the version metadata. Poppler and LibreOffice rendered both formats for visual review.
- Production approval, a restored-database migration rehearsal, configured live-provider generation, and production storage and memory measurements remain release checks.
